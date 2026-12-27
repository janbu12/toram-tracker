import { randomUUID } from 'node:crypto';
import { DEFAULT_GAME_SETTINGS, gameSettingsPatchSchema, gameSettingsSchema } from '@toram/core';
import type { Announcement, GameSettings } from '@toram/core';
import type { Db } from '../db.js';
import { withTransaction } from '../db.js';
import type { AnnouncementInput, GameSettingsInput } from '@toram/core';
import { addAudit } from './audit.js';
import { HttpError } from '../errors.js';

const GAME_SETTINGS_KEY = 'game_settings';

export async function getGameSettings(db: Db): Promise<GameSettings> {
  const row = (await db.prepare('SELECT value FROM meta WHERE key = ?').get(GAME_SETTINGS_KEY)) as
    | { value: string }
    | undefined;
  const base: GameSettings = { ...DEFAULT_GAME_SETTINGS };
  if (!row) return base;
  try {
    const parsed = gameSettingsPatchSchema.safeParse(JSON.parse(row.value) as unknown);
    if (!parsed.success) return base;
    return { ...base, ...parsed.data };
  } catch {
    return base;
  }
}

export async function updateGameSettings(
  db: Db,
  input: Partial<GameSettingsInput>,
  actorEmail: string | null,
  nowIso: string,
): Promise<GameSettings> {
  const current = await getGameSettings(db);
  const parsed = gameSettingsSchema.safeParse({ ...current, ...input });
  if (!parsed.success) {
    throw new HttpError(400, 'INVALID_SETTINGS', parsed.error.issues[0]?.message ?? 'Pengaturan game tidak valid.');
  }
  const next: GameSettings = { ...parsed.data, updatedAt: nowIso };
  await withTransaction(db, async () => {
    await db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
      GAME_SETTINGS_KEY,
      JSON.stringify(parsed.data),
    );
    await addAudit(db, {
      actorEmail,
      action: 'settings.update',
      objectType: 'game_settings',
      objectId: GAME_SETTINGS_KEY,
      oldValue: current,
      newValue: parsed.data,
      at: nowIso,
    });
  });
  return next;
}

/* ------------------------------------------------------------------ */
/* Pengumuman                                                          */
/* ------------------------------------------------------------------ */

interface AnnouncementRow {
  id: string;
  message: string;
  active: number;
  created_at: string;
  created_by: string;
  expires_at: string | null;
}

function rowToAnnouncement(row: AnnouncementRow): Announcement {
  return {
    id: row.id,
    message: row.message,
    active: row.active !== 0,
    createdAt: row.created_at,
    createdBy: row.created_by,
    expiresAt: row.expires_at,
  };
}

export async function listAnnouncements(db: Db, nowIso: string): Promise<Announcement[]> {
  const rows = (await db.prepare('SELECT * FROM announcements ORDER BY created_at DESC').all()) as unknown as AnnouncementRow[];
  return rows
    .map(rowToAnnouncement)
    .filter((a) => a.active && (a.expiresAt === null || a.expiresAt > nowIso));
}

export async function listAllAnnouncements(db: Db): Promise<Announcement[]> {
  const rows = (await db.prepare('SELECT * FROM announcements ORDER BY created_at DESC').all()) as unknown as AnnouncementRow[];
  return rows.map(rowToAnnouncement);
}

export async function createAnnouncement(
  db: Db,
  input: AnnouncementInput,
  actorEmail: string | null,
  nowIso: string,
): Promise<Announcement> {
  const id = randomUUID();
  const active = input.active ?? true;
  await withTransaction(db, async () => {
    await db.prepare(
      'INSERT INTO announcements (id, message, active, created_at, created_by, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, input.message, active ? 1 : 0, nowIso, actorEmail ?? 'admin', input.expiresAt ?? null);
    await addAudit(db, {
      actorEmail,
      action: 'announcement.create',
      objectType: 'announcement',
      objectId: id,
      newValue: { message: input.message, active, expiresAt: input.expiresAt ?? null },
      at: nowIso,
    });
  });
  return rowToAnnouncement((await db.prepare('SELECT * FROM announcements WHERE id = ?').get(id)) as unknown as AnnouncementRow);
}

export async function patchAnnouncement(
  db: Db,
  id: string,
  input: Partial<AnnouncementInput>,
  actorEmail: string | null,
  nowIso: string,
): Promise<Announcement> {
  const row = (await db.prepare('SELECT * FROM announcements WHERE id = ?').get(id)) as unknown as AnnouncementRow | undefined;
  if (!row) {
    throw new HttpError(404, 'ANNOUNCEMENT_NOT_FOUND', 'Pengumuman tidak ditemukan.');
  }
  const before = rowToAnnouncement(row);
  const next = {
    message: input.message ?? row.message,
    active: input.active ?? (row.active !== 0),
    expiresAt: input.expiresAt !== undefined ? input.expiresAt : row.expires_at,
  };
  await withTransaction(db, async () => {
    await db.prepare('UPDATE announcements SET message = ?, active = ?, expires_at = ? WHERE id = ?').run(
      next.message,
      next.active ? 1 : 0,
      next.expiresAt,
      id,
    );
    await addAudit(db, {
      actorEmail,
      action: 'announcement.update',
      objectType: 'announcement',
      objectId: id,
      oldValue: before,
      newValue: next,
      at: nowIso,
    });
  });
  return rowToAnnouncement((await db.prepare('SELECT * FROM announcements WHERE id = ?').get(id)) as unknown as AnnouncementRow);
}

export async function deleteAnnouncement(db: Db, id: string, actorEmail: string | null, nowIso: string): Promise<void> {
  const row = (await db.prepare('SELECT * FROM announcements WHERE id = ?').get(id)) as unknown as AnnouncementRow | undefined;
  if (!row) {
    throw new HttpError(404, 'ANNOUNCEMENT_NOT_FOUND', 'Pengumuman tidak ditemukan.');
  }
  await withTransaction(db, async () => {
    await db.prepare('DELETE FROM announcements WHERE id = ?').run(id);
    await addAudit(db, {
      actorEmail,
      action: 'announcement.delete',
      objectType: 'announcement',
      objectId: id,
      oldValue: rowToAnnouncement(row),
      at: nowIso,
    });
  });
}
