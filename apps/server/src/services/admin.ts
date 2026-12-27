import { PRESENCE_WINDOW_MS, todayWib, wibDateToUtcMs } from '@toram/core';
import type {
  AdminBackup,
  AdminDashboard,
  AdminUsersResponse,
  ItemImportPreview,
  ItemImportResult,
  User,
} from '@toram/core';
import type { Db } from '../db.js';
import { getMetaInt, withTransaction } from '../db.js';
import { HttpError } from '../errors.js';
import { countItems, getCatalogVersion, importGameData, importSeedItems, previewSeedImport, rowToCatalogItem } from '../seed.js';
import type { ItemRow } from '../seed.js';
import { addAudit, listAuditLogs } from './audit.js';
import { listAllAnnouncements, getGameSettings } from './settings.js';
import { rowToSubmission } from './submissions.js';
import type { SubmissionRow } from './submissions.js';
import { deleteUserSessions, getUserRowById, toUser } from './auth.js';
import type { UserRow } from './auth.js';

export async function listUsers(db: Db, now: number): Promise<AdminUsersResponse> {
  const nowIso = new Date(now).toISOString();
  const rows = (await db.prepare('SELECT * FROM users').all()) as unknown as UserRow[];
  const users: User[] = rows.map((row) => toUser(row, now));
  const activeNowIds = users.filter((u) => u.activeNow).map((u) => u.id);
  users.sort((a, b) => {
    if (Boolean(a.activeNow) !== Boolean(b.activeNow)) return a.activeNow ? -1 : 1;
    const aSeen = a.lastSeenAt ?? '';
    const bSeen = b.lastSeenAt ?? '';
    if (aSeen !== bSeen) return bSeen.localeCompare(aSeen);
    return b.createdAt.localeCompare(a.createdAt);
  });
  return { users, activeNowIds, serverTime: nowIso };
}

async function requireUser(db: Db, id: string): Promise<UserRow> {
  const row = await getUserRowById(db, id);
  if (!row) throw new HttpError(404, 'USER_NOT_FOUND', 'Pengguna tidak ditemukan.');
  return row;
}

export async function setUserBlocked(db: Db, id: string, blocked: boolean, actorEmail: string, nowIso: string): Promise<User> {
  const row = await requireUser(db, id);
  if (row.role === 'admin') {
    throw new HttpError(400, 'CANNOT_BLOCK_ADMIN', 'Akun admin tidak bisa diblokir.');
  }
  const status = blocked ? 'diblokir' : 'aktif';
  await withTransaction(db, async () => {
    await db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, id);
    if (blocked) await deleteUserSessions(db, id);
    await addAudit(db, {
      actorEmail,
      action: blocked ? 'user.block' : 'user.unblock',
      objectType: 'user',
      objectId: id,
      oldValue: { status: row.status },
      newValue: { status },
      detail: row.email,
      at: nowIso,
    });
  });
  return toUser((await getUserRowById(db, id))!);
}

export async function revokeUserSessions(db: Db, id: string, actorEmail: string, nowIso: string): Promise<number> {
  const row = await requireUser(db, id);
  let removed = 0;
  await withTransaction(db, async () => {
    removed = await deleteUserSessions(db, id);
    await addAudit(db, {
      actorEmail,
      action: 'user.revoke_sessions',
      objectType: 'user',
      objectId: id,
      detail: `${row.email} (${removed} sesi)`,
      at: nowIso,
    });
  });
  return removed;
}

export async function getDashboard(db: Db, now: number): Promise<AdminDashboard> {
  const nowIso = new Date(now).toISOString();
  const activeCutoff = new Date(now - PRESENCE_WINDOW_MS).toISOString();
  const todayStartIso = new Date(wibDateToUtcMs(todayWib(now), 0, 0)).toISOString();

  const userCounts = (await db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status = 'diblokir' THEN 1 ELSE 0 END) AS blocked,
         SUM(CASE WHEN role = 'admin' THEN 1 ELSE 0 END) AS admins,
         SUM(CASE WHEN last_seen_at IS NOT NULL AND last_seen_at >= ? THEN 1 ELSE 0 END) AS active_now,
         SUM(CASE WHEN last_active_at IS NOT NULL AND last_active_at >= ? THEN 1 ELSE 0 END) AS active_today
       FROM users`,
    )
    .get(activeCutoff, todayStartIso)) as unknown as {
    total: number;
    blocked: number | null;
    admins: number | null;
    active_now: number | null;
    active_today: number | null;
  };

  const submissionCounts = (await db
    .prepare(
      `SELECT
         SUM(CASE WHEN status = 'menunggu' THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN status = 'menunggu' AND kind = 'baru' THEN 1 ELSE 0 END) AS pending_new,
         SUM(CASE WHEN status = 'menunggu' AND kind = 'perubahan' THEN 1 ELSE 0 END) AS pending_change
       FROM item_submissions`,
    )
    .get()) as unknown as { pending: number | null; pending_new: number | null; pending_change: number | null };

  const itemCounts = (await db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN stack_size IS NULL AND active = 1 THEN 1 ELSE 0 END) AS without_stack,
         SUM(CASE WHEN origin = 'community' THEN 1 ELSE 0 END) AS community,
         SUM(CASE WHEN active = 0 THEN 1 ELSE 0 END) AS inactive
       FROM items`,
    )
    .get()) as unknown as {
    total: number;
    without_stack: number | null;
    community: number | null;
    inactive: number | null;
  };

  const announcements = await getActiveAnnouncementCount(db, nowIso);

  return {
    users: {
      total: userCounts.total,
      activeNow: userCounts.active_now ?? 0,
      activeToday: userCounts.active_today ?? 0,
      blocked: userCounts.blocked ?? 0,
      admins: userCounts.admins ?? 0,
    },
    submissions: {
      pending: submissionCounts.pending ?? 0,
      pendingNew: submissionCounts.pending_new ?? 0,
      pendingChange: submissionCounts.pending_change ?? 0,
    },
    items: {
      total: itemCounts.total,
      withoutStack: itemCounts.without_stack ?? 0,
      community: itemCounts.community ?? 0,
      inactive: itemCounts.inactive ?? 0,
    },
    announcements: { active: announcements },
    serverTime: nowIso,
  };
}

async function getActiveAnnouncementCount(db: Db, nowIso: string): Promise<number> {
  const row = (await db
    .prepare(
      "SELECT COUNT(*) AS c FROM announcements WHERE active = 1 AND (expires_at IS NULL OR expires_at > ?)",
    )
    .get(nowIso)) as unknown as { c: number };
  return row.c;
}

export async function buildAdminBackup(db: Db, now: number): Promise<AdminBackup> {
  const nowIso = new Date(now).toISOString();
  const itemRows = (await db.prepare('SELECT * FROM items ORDER BY id ASC').all()) as unknown as ItemRow[];
  const submissionRows = (await db
    .prepare('SELECT * FROM item_submissions ORDER BY created_at DESC')
    .all()) as unknown as SubmissionRow[];
  const userRows = (await db.prepare('SELECT * FROM users ORDER BY created_at ASC').all()) as unknown as UserRow[];
  const [gameSettings, announcements, submissions, auditLogs] = await Promise.all([
    getGameSettings(db),
    listAllAnnouncements(db),
    Promise.all(submissionRows.map((row) => rowToSubmission(db, row))),
    listAuditLogs(db, { limit: 500 }),
  ]);
  return {
    format: 'toram-tracker-admin-backup',
    schemaVersion: 1,
    exportedAt: nowIso,
    items: itemRows.map(rowToCatalogItem),
    gameSettings,
    announcements,
    users: userRows.map((row) => toUser(row, now)),
    submissions,
    auditLogs: auditLogs.logs,
  };
}

export async function previewImport(db: Db, rawItems: unknown): Promise<ItemImportPreview> {
  return previewSeedImport(db, rawItems);
}

export async function commitImport(
  db: Db,
  rawItems: unknown,
  gameDataDir: string,
  actorEmail: string,
  nowIso: string,
): Promise<ItemImportResult> {
  const stats = await importSeedItems(db, rawItems, nowIso);
  await importGameData(db, gameDataDir, false);
  await addAudit(db, {
    actorEmail,
    action: 'items.import',
    objectType: 'item',
    newValue: {
      inserted: stats.inserted,
      updated: stats.updated,
      skipped: stats.skipped,
      invalid: stats.invalid,
      version: stats.version,
    },
    at: nowIso,
  });
  return {
    inserted: stats.inserted,
    updated: stats.updated,
    skipped: stats.skipped,
    invalid: stats.invalid,
    version: stats.version,
  };
}

export { getCatalogVersion, countItems, withTransaction, getMetaInt };
