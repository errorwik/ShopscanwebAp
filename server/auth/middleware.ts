import type { NextFunction, Request, Response } from 'express';
import type { AppConfig } from '../config';
import type { DatabaseManager } from '../db/connection';
import { getSettings } from '../services/settingsService';
import { safeStringEqual } from './crypto';
import { getSessionByRawToken, SESSION_COOKIE_NAME, type SessionRecord } from './session';

declare global {
  namespace Express {
    interface Request {
      authSession?: SessionRecord;
    }
  }
}

export function isRequestSecure(req: Request, config: AppConfig): boolean {
  const fwdProto = req.headers['x-forwarded-proto'];
  return (
    config.forceSecureCookies ||
    req.secure ||
    (typeof fwdProto === 'string' && fwdProto.split(',')[0].trim() === 'https')
  );
}

export function setSessionCookie(
  req: Request,
  res: Response,
  rawToken: string,
  config: AppConfig
): void {
  const secure = isRequestSecure(req, config);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${24 * 3600}`,
  ];
  if (secure) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response, config: AppConfig): void {
  const secure = isRequestSecure(req, config);
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (secure) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function attachSession(dbManager: DatabaseManager, config: AppConfig) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
    if (typeof rawToken === 'string' && rawToken.length > 0) {
      const settings = getSettings(dbManager.db);
      const session = getSessionByRawToken(
        dbManager.db,
        rawToken,
        config.sessionSecret,
        settings.inactivity_lock_minutes
      );
      if (session) {
        req.authSession = session;
      }
    }
    next();
  };
}

export function verifyOriginOrRequestedWith(req: Request): boolean {
  const xRequestedWith = req.headers['x-requested-with'];
  if (xRequestedWith === 'ShopScan') return true;

  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser clients (curl/tests) without Origin header

  const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
  try {
    const originHost = new URL(origin).host;
    return originHost === host.split(',')[0].trim();
  } catch {
    return false;
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.authSession) {
    res.status(401).json({ error: 'UNAUTHENTICATED', message: 'PIN login required' });
    return;
  }

  const method = req.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    const csrfHeader = req.headers['x-csrf-token'];
    if (typeof csrfHeader !== 'string' || !safeStringEqual(csrfHeader, req.authSession.csrfToken)) {
      res.status(403).json({ error: 'CSRF_INVALID', message: 'Invalid or missing CSRF token' });
      return;
    }
  }

  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.authSession) {
    res.status(401).json({ error: 'UNAUTHENTICATED', message: 'PIN login required' });
    return;
  }
  if (req.authSession.user.role !== 'ADMIN') {
    res.status(403).json({ error: 'FORBIDDEN', message: 'Admin permission required' });
    return;
  }
  next();
}
