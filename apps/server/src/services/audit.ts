import type { AdminAuditResponse, AuditLogEntry } from '@toram/core';
import type { Db } from '../db.js';

export interface AuditInput {
  actorEmail: string | null;
  action: string;
  objectType: string;
  objectId?: string | number | null;
  oldValue?: unknown;
  newValue?: unknown;
  detail?: string | null;
  at?: string;
}

function serialize(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export async function addAudit(db: Db, input: AuditInput): Promise<void> {
  await db.prepare(
    `INSERT INTO audit_log (at, actor_email, action, object_type, object_id, old_value, new_value, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.at ?? new Date().toISOString(),
    input.actorEmail,
    input.action,
    input.objectType,
    input.objectId === undefined || input.objectId === null ? null : String(input.objectId),
    serialize(input.oldValue),
    serialize(input.newValue),
    input.detail ?? null,
  );
}

export interface AuditRow {
  id: number;
  at: string;
  actor_email: string | null;
  action: string;
  object_type: string;
  object_id: string | null;
  old_value: string | null;
  new_value: string | null;
  detail: string | null;
}

export function rowToAudit(row: AuditRow): AuditLogEntry {
  return {
    id: row.id,
    at: row.at,
    actorEmail: row.actor_email,
    action: row.action,
    objectType: row.object_type,
    objectId: row.object_id,
    oldValue: row.old_value,
    newValue: row.new_value,
    detail: row.detail,
  };
}

export async function listAuditLogs(
  db: Db,
  options: { limit?: number; offset?: number } = {},
): Promise<AdminAuditResponse> {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 100), 1), 500);
  const offset = Math.max(Math.trunc(options.offset ?? 0), 0);
  const total = ((await db.prepare('SELECT COUNT(*) AS c FROM audit_log').get()) as unknown as { c: number }).c;
  const rows = (await db
    .prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(limit, offset)) as unknown as AuditRow[];
  return { logs: rows.map(rowToAudit), total };
}
