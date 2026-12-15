import { Router } from 'express';
import { loginSchema, setupAdminSchema } from '../../shared/schemas';
import type { AuthSessionStatus, PublicUser, UserRole } from '../../shared/types';
import type { AppConfig } from '../config';
import { hashPin, verifyPin } from '../auth/crypto';
import {
  clearSessionCookie,
  requireAuth,
  setSessionCookie,
  verifyOriginOrRequestedWith,
} from '../auth/middleware';
import type { IpLockoutLimiter } from '../auth/rateLimit';
import { createSession, deleteSessionByRawToken, SESSION_COOKIE_NAME } from '../auth/session';
import { type DatabaseManager, withImmediateTransaction } from '../db/connection';
import { getSettings, updateSettings } from '../services/settingsService';
import { recordAudit } from '../util/audit';
import { AppError, nowIso } from '../util/errors';

export function createAuthRouter(
  dbManager: DatabaseManager,
  config: AppConfig,
  loginLimiter: IpLockoutLimiter
): Router {
  const router = Router();

  function hasAdmin(): boolean {
    const row = dbManager.db.prepare("SELECT 1 FROM users WHERE role = 'ADMIN' LIMIT 1").get();
    return Boolean(row);
  }

  router.get('/session', (req, res) => {
    const needsSetup = !hasAdmin();
    const settings = getSettings(dbManager.db);
    const { backup_mirror_dir: _m, last_backup_at: _lb, ...publicSettings } = settings;

    if (needsSetup) {
      const payload: AuthSessionStatus = {
        needsSetup: true,
        authenticated: false,
        user: null,
        csrfToken: null,
        settings: publicSettings,
      };
      res.json(payload);
      return;
    }

    if (!req.authSession) {
      const payload: AuthSessionStatus = {
        needsSetup: false,
        authenticated: false,
        user: null,
        csrfToken: null,
        settings: publicSettings,
      };
      res.json(payload);
      return;
    }

    const payload: AuthSessionStatus = {
      needsSetup: false,
      authenticated: true,
      user: req.authSession.user,
      csrfToken: req.authSession.csrfToken,
      settings: publicSettings,
    };
    res.json(payload);
  });

  router.get('/staff', (_req, res) => {
    if (!hasAdmin()) {
      res.json({ staff: [] });
      return;
    }
    const staff = dbManager.db
      .prepare('SELECT id, name, role FROM users WHERE is_active = 1 ORDER BY role ASC, name ASC')
      .all() as Array<{ id: number; name: string; role: UserRole }>;
    res.json({ staff });
  });

  router.post('/setup', (req, res, next) => {
    try {
      if (!verifyOriginOrRequestedWith(req)) {
        throw new AppError(403, 'ORIGIN_FORBIDDEN', 'Invalid request origin');
      }
      if (hasAdmin()) {
        throw new AppError(403, 'SETUP_COMPLETE', 'Initial setup has already been completed');
      }

      const parsed = setupAdminSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid input'
        );
      }

      const data = parsed.data;
      const { hash, salt } = hashPin(data.pin);
      const now = nowIso();

      const adminUser = withImmediateTransaction(dbManager.db, () => {
        if (hasAdmin()) {
          throw new AppError(403, 'SETUP_COMPLETE', 'Initial setup has already been completed');
        }
        const insertRes = dbManager.db
          .prepare(
            `INSERT INTO users (name, pin_hash, salt, role, is_active, created_at)
             VALUES (?, ?, ?, 'ADMIN', 1, ?)`
          )
          .run(data.adminName.trim(), hash, salt, now);

        const adminId = Number(insertRes.lastInsertRowid);

        updateSettings(dbManager.db, {
          shop_name: data.shopName.trim(),
          shop_address: data.shopAddress.trim(),
          shop_phone: data.shopPhone.trim(),
          currency_symbol: data.currencySymbol.trim(),
          currency_decimals: data.currencyDecimals,
        });

        recordAudit(dbManager.db, {
          userId: adminId,
          action: 'SETUP_ADMIN',
          entityType: 'user',
          entityId: adminId,
          ipAddress: req.ip,
        });

        return {
          id: adminId,
          name: data.adminName.trim(),
          role: 'ADMIN' as UserRole,
          is_active: true,
          created_at: now,
        } satisfies PublicUser;
      });

      const session = createSession(dbManager.db, adminUser.id, config.sessionSecret);
      setSessionCookie(req, res, session.rawToken, config);
      res.status(201).json({ user: adminUser, csrfToken: session.csrfToken });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', (req, res, next) => {
    try {
      if (!verifyOriginOrRequestedWith(req)) {
        throw new AppError(403, 'ORIGIN_FORBIDDEN', 'Invalid request origin');
      }

      const clientIp = req.ip || 'unknown';
      const ipCheck = loginLimiter.check(clientIp);
      if (!ipCheck.allowed) {
        throw new AppError(
          429,
          'RATE_LIMITED',
          `Too many wrong PIN attempts. Wait ${ipCheck.retryAfterSec}s before retrying.`,
          { retryAfterSec: ipCheck.retryAfterSec }
        );
      }

      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid login'
        );
      }

      const { userId, pin } = parsed.data;
      const userRow = dbManager.db
        .prepare(
          `SELECT id, name, pin_hash, salt, role, is_active, failed_attempts, locked_until, created_at
           FROM users WHERE id = ?`
        )
        .get(userId) as
        | {
            id: number;
            name: string;
            pin_hash: string;
            salt: string;
            role: UserRole;
            is_active: number;
            failed_attempts: number;
            locked_until: string | null;
            created_at: string;
          }
        | undefined;

      if (!userRow || !userRow.is_active) {
        loginLimiter.recordFailure(clientIp);
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid staff account or PIN');
      }

      if (userRow.locked_until) {
        const lockedUntilMs = Date.parse(userRow.locked_until);
        if (lockedUntilMs > Date.now()) {
          const retryAfterSec = Math.max(1, Math.ceil((lockedUntilMs - Date.now()) / 1000));
          throw new AppError(
            429,
            'USER_LOCKED',
            `Account temporarily locked. Try again in ${retryAfterSec}s.`,
            { retryAfterSec }
          );
        }
      }

      const valid = verifyPin(pin, userRow.salt, userRow.pin_hash);
      if (!valid) {
        const nextFailures = userRow.failed_attempts + 1;
        const lockUser = nextFailures >= 5;
        const lockedUntil = lockUser ? new Date(Date.now() + 30_000).toISOString() : null;
        dbManager.db
          .prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?')
          .run(lockUser ? 0 : nextFailures, lockedUntil, userRow.id);

        const ipRes = loginLimiter.recordFailure(clientIp);
        if (lockUser || ipRes.locked) {
          throw new AppError(
            429,
            'USER_LOCKED',
            'Too many incorrect PIN attempts. Locked for 30 seconds.',
            { retryAfterSec: 30 }
          );
        }
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect PIN');
      }

      // Reset failure counters on successful login
      loginLimiter.reset(clientIp);
      dbManager.db
        .prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?')
        .run(userRow.id);

      const session = createSession(dbManager.db, userRow.id, config.sessionSecret);
      setSessionCookie(req, res, session.rawToken, config);

      recordAudit(dbManager.db, {
        userId: userRow.id,
        action: 'LOGIN',
        entityType: 'user',
        entityId: userRow.id,
        ipAddress: clientIp,
      });

      const user: PublicUser = {
        id: userRow.id,
        name: userRow.name,
        role: userRow.role,
        is_active: Boolean(userRow.is_active),
        created_at: userRow.created_at,
      };
      res.json({ user, csrfToken: session.csrfToken });
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', requireAuth, (req, res) => {
    const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
    if (typeof rawToken === 'string' && rawToken) {
      deleteSessionByRawToken(dbManager.db, rawToken, config.sessionSecret);
    }
    clearSessionCookie(req, res, config);
    res.json({ ok: true });
  });

  return router;
}
