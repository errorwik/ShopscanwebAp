import { DatabaseSync } from 'node:sqlite';
import type { PublicUser, UserRole } from '../../shared/types';
import { generateOpaqueToken, hmacToken } from './crypto';

export const SESSION_COOKIE_NAME = 'shopscan_sid';
const SESSION_TTL_HOURS = 24;

export interface SessionRecord {
  sessionId: number;
  user: PublicUser;
  csrfToken: string;
  lastSeenAt: string;
  expiresAt: string;
}

export function createSession(
  db: DatabaseSync,
  userId: number,
  sessionSecret: string
): { rawToken: string; csrfToken: string; expiresAt: string } {
  const rawToken = generateOpaqueToken(32);
  const tokenHash = hmacToken(rawToken, sessionSecret);
  const csrfToken = generateOpaqueToken(24);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_HOURS * 3600_000).toISOString();
  const nowIso = now.toISOString();

  // Clean up expired sessions for hygiene
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowIso);

  db.prepare(
    `INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at, last_seen_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(userId, tokenHash, csrfToken, expiresAt, nowIso, nowIso);

  return { rawToken, csrfToken, expiresAt };
}

export function getSessionByRawToken(
  db: DatabaseSync,
  rawToken: string,
  sessionSecret: string,
  inactivityMinutes: number
): SessionRecord | null {
  const tokenHash = hmacToken(rawToken, sessionSecret);
  const row = db
    .prepare(
      `SELECT s.id AS session_id, s.csrf_token, s.expires_at, s.last_seen_at,
              u.id AS user_id, u.name, u.role, u.is_active, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as
    | {
        session_id: number;
        csrf_token: string;
        expires_at: string;
        last_seen_at: string;
        user_id: number;
        name: string;
        role: UserRole;
        is_active: number;
        created_at: string;
      }
    | undefined;

  if (!row) return null;

  const nowMs = Date.now();
  const expiresMs = Date.parse(row.expires_at);
  const lastSeenMs = Date.parse(row.last_seen_at);
  const inactivityLimitMs = Math.max(1, inactivityMinutes) * 60_000;

  if (
    !row.is_active ||
    Number.isNaN(expiresMs) ||
    expiresMs <= nowMs ||
    nowMs - lastSeenMs > inactivityLimitMs
  ) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
    return null;
  }

  const nowIso = new Date(nowMs).toISOString();
  db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(nowIso, row.session_id);

  return {
    sessionId: row.session_id,
    csrfToken: row.csrf_token,
    lastSeenAt: nowIso,
    expiresAt: row.expires_at,
    user: {
      id: row.user_id,
      name: row.name,
      role: row.role,
      is_active: Boolean(row.is_active),
      created_at: row.created_at,
    },
  };
}

export function deleteSessionByRawToken(
  db: DatabaseSync,
  rawToken: string,
  sessionSecret: string
): void {
  const tokenHash = hmacToken(rawToken, sessionSecret);
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function deleteUserSessions(db: DatabaseSync, userId: number): void {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}
