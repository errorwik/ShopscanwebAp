import { DatabaseSync } from 'node:sqlite';

export function recordAudit(
  db: DatabaseSync,
  params: {
    userId: number | null;
    action: string;
    entityType: string;
    entityId?: string | number | null;
    details?: Record<string, unknown>;
    ipAddress?: string;
  }
): void {
  db.prepare(
    `INSERT INTO audit_log (user_id, action, entity_type, entity_id, details_json, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.userId,
    params.action,
    params.entityType,
    params.entityId != null ? String(params.entityId) : null,
    JSON.stringify(params.details ?? {}),
    params.ipAddress ?? '',
    new Date().toISOString()
  );
}
