import { Router } from 'express';
import { createUserSchema, resetPinSchema, updateUserSchema } from '../../shared/schemas';
import type { PublicUser } from '../../shared/types';
import { hashPin } from '../auth/crypto';
import { requireAdmin, requireAuth } from '../auth/middleware';
import { deleteUserSessions } from '../auth/session';
import type { DatabaseManager } from '../db/connection';
import { recordAudit } from '../util/audit';
import { AppError, nowIso } from '../util/errors';

export function createUserRouter(dbManager: DatabaseManager): Router {
  const router = Router();
  router.use(requireAuth, requireAdmin);

  router.get('/', (_req, res) => {
    const users = dbManager.db
      .prepare(
        'SELECT id, name, role, is_active, created_at FROM users ORDER BY role ASC, name ASC'
      )
      .all() as Array<{
      id: number;
      name: string;
      role: 'ADMIN' | 'SALESPERSON';
      is_active: number;
      created_at: string;
    }>;

    const mapped: PublicUser[] = users.map((u) => ({
      ...u,
      is_active: Boolean(u.is_active),
    }));
    res.json({ users: mapped });
  });

  router.post('/', (req, res, next) => {
    try {
      const parsed = createUserSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid user'
        );
      }
      const { name, pin, role } = parsed.data;
      const { hash, salt } = hashPin(pin);
      const now = nowIso();

      const result = dbManager.db
        .prepare(
          `INSERT INTO users (name, pin_hash, salt, role, is_active, created_at)
           VALUES (?, ?, ?, ?, 1, ?)`
        )
        .run(name.trim(), hash, salt, role, now);

      const newId = Number(result.lastInsertRowid);
      recordAudit(dbManager.db, {
        userId: req.authSession!.user.id,
        action: 'USER_CREATE',
        entityType: 'user',
        entityId: newId,
        details: { name: name.trim(), role },
      });

      const created: PublicUser = {
        id: newId,
        name: name.trim(),
        role,
        is_active: true,
        created_at: now,
      };
      res.status(201).json({ user: created });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id', (req, res, next) => {
    try {
      const userId = Number.parseInt(req.params.id, 10);
      if (!Number.isFinite(userId)) throw new AppError(400, 'INVALID_ID', 'Invalid user ID');

      const parsed = updateUserSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid update'
        );
      }

      const existing = dbManager.db
        .prepare('SELECT id, name, role, is_active, created_at FROM users WHERE id = ?')
        .get(userId) as
        | {
            id: number;
            name: string;
            role: 'ADMIN' | 'SALESPERSON';
            is_active: number;
            created_at: string;
          }
        | undefined;
      if (!existing) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');

      const nextRole = parsed.data.role ?? existing.role;
      const nextActive =
        parsed.data.is_active !== undefined ? (parsed.data.is_active ? 1 : 0) : existing.is_active;

      if (existing.role === 'ADMIN' && (nextRole !== 'ADMIN' || nextActive === 0)) {
        const activeAdmins = dbManager.db
          .prepare(
            "SELECT COUNT(*) AS count FROM users WHERE role = 'ADMIN' AND is_active = 1 AND id != ?"
          )
          .get(userId) as { count: number };
        if (activeAdmins.count === 0) {
          throw new AppError(
            400,
            'LAST_ADMIN',
            'Cannot deactivate or demote the only active Admin'
          );
        }
      }

      const nextName = parsed.data.name ? parsed.data.name.trim() : existing.name;
      dbManager.db
        .prepare('UPDATE users SET name = ?, role = ?, is_active = ? WHERE id = ?')
        .run(nextName, nextRole, nextActive, userId);

      if (nextActive === 0) {
        deleteUserSessions(dbManager.db, userId);
      }

      recordAudit(dbManager.db, {
        userId: req.authSession!.user.id,
        action: 'USER_UPDATE',
        entityType: 'user',
        entityId: userId,
        details: { nextName, nextRole, is_active: Boolean(nextActive) },
      });

      res.json({
        user: {
          id: userId,
          name: nextName,
          role: nextRole,
          is_active: Boolean(nextActive),
          created_at: existing.created_at,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/reset-pin', (req, res, next) => {
    try {
      const userId = Number.parseInt(req.params.id, 10);
      if (!Number.isFinite(userId)) throw new AppError(400, 'INVALID_ID', 'Invalid user ID');

      const parsed = resetPinSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid PIN'
        );
      }

      const existing = dbManager.db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
      if (!existing) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');

      const { hash, salt } = hashPin(parsed.data.pin);
      dbManager.db
        .prepare(
          'UPDATE users SET pin_hash = ?, salt = ?, failed_attempts = 0, locked_until = NULL WHERE id = ?'
        )
        .run(hash, salt, userId);

      deleteUserSessions(dbManager.db, userId);

      recordAudit(dbManager.db, {
        userId: req.authSession!.user.id,
        action: 'USER_RESET_PIN',
        entityType: 'user',
        entityId: userId,
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
