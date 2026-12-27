import fs from 'node:fs';
import path from 'node:path';
import { LEGACY_ITEM_ID_REMAP, normalizeSeedItems } from '@toram/core';
import type { CatalogItem, ItemImportPreview, ItemSource, LocalItem, SeedItem } from '@toram/core';
import { getMeta, getMetaInt, setMeta, setMetaInt, withTransaction } from './db.js';
import type { Db, DbValue } from './db.js';

export interface ItemRow {
  id: number;
  nexus_id: number | null;
  name: string;
  name_id: string | null;
  type: string;
  process_material: string | null;
  process_point: number | null;
  sell_price: number | null;
  stack_size: number | null;
  sources: string;
  origin: 'seed' | 'community' | 'admin';
  submission_id: string | null;
  edited_by_admin: number;
  active: number;
  version: number;
  created_at: string;
  updated_at: string;
}

async function insertMany(
  db: Db,
  table: string,
  columns: string[],
  rows: DbValue[][],
  onConflict = '',
): Promise<void> {
  const chunkSize = 100;
  for (let offset = 0; offset < rows.length; offset += chunkSize) {
    const chunk = rows.slice(offset, offset + chunkSize);
    const values = chunk
        .map(() => `(${columns.map(() => '?').join(', ')})`)
      .join(', ');
    await db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES ${values} ${onConflict}`).run(...chunk.flat());
  }
}

export function safeParseSources(raw: string): ItemSource[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === 'object')
      .map((s) => ({
        monster: typeof s.monster === 'string' ? s.monster : null,
        level: typeof s.level === 'number' && Number.isFinite(s.level) ? s.level : null,
        map: typeof s.map === 'string' ? s.map : null,
      }));
  } catch {
    return [];
  }
}

export function rowToCatalogItem(row: ItemRow): CatalogItem {
  return {
    id: row.id,
    nexusId: row.nexus_id,
    name: row.name,
    nameId: row.name_id,
    type: row.type,
    processMaterial: row.process_material,
    processPoint: row.process_point,
    sellPrice: row.sell_price,
    stackSize: row.stack_size,
    sources: safeParseSources(row.sources),
    origin: row.origin === 'seed' ? 'seed' : 'community',
    submissionId: row.submission_id,
    version: row.version,
    updatedAt: row.updated_at,
    active: row.active !== 0,
  };
}

export function rowToLocalItem(row: ItemRow): LocalItem {
  const item = rowToCatalogItem(row);
  return {
    ...item,
    origin: item.origin,
    catalogVersion: item.version,
  };
}

export async function getItemRow(db: Db, id: number): Promise<ItemRow | undefined> {
  return (await db.prepare('SELECT * FROM items WHERE id = ?').get(id)) as unknown as ItemRow | undefined;
}

export async function getCatalogVersion(db: Db): Promise<number> {
  return await getMetaInt(db, 'catalog_version', 0);
}

/** Hitung versi katalog berikutnya (dipakai di dalam transaksi). */
export async function bumpCatalogVersion(db: Db): Promise<number> {
  const row = await db
    .prepare(
      `INSERT INTO meta AS current_value (key, value) VALUES ('catalog_version', '1')
       ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(current_value.value AS INTEGER) + 1 AS TEXT)
       RETURNING CAST(value AS INTEGER) AS version`,
    )
    .get<{ version: number }>();
  if (!row) throw new Error('Failed to allocate the next catalog version.');
  return row.version;
}

export async function countItems(db: Db): Promise<{ total: number; seed: number; community: number }> {
  const rows = (await db
    .prepare('SELECT origin, COUNT(*) AS c FROM items GROUP BY origin')
    .all()) as unknown as Array<{ origin: string; c: number }>;
  const total = rows.reduce((sum, r) => sum + r.c, 0);
  const community = (rows.find((r) => r.origin === 'community')?.c ?? 0) + (rows.find((r) => r.origin === 'admin')?.c ?? 0);
  const seed = rows.find((r) => r.origin === 'seed')?.c ?? 0;
  return { total, seed, community };
}

/* ------------------------------------------------------------------ */
/* Rencana impor seed                                                  */
/* ------------------------------------------------------------------ */

function describeChanges(row: ItemRow, item: SeedItem, nextStack: number | null): string[] {
  const fields: string[] = [];
  if (row.name !== item.name) fields.push('name');
  if ((row.name_id ?? null) !== (item.nameId ?? null)) fields.push('nameId');
  if ((row.nexus_id ?? null) !== (item.nexusId ?? null)) fields.push('nexusId');
  if (row.type !== item.type) fields.push('type');
  if ((row.process_material ?? null) !== (item.processMaterial ?? null)) fields.push('processMaterial');
  if ((row.process_point ?? null) !== (item.processPoint ?? null)) fields.push('processPoint');
  if ((row.sell_price ?? null) !== (item.sellPrice ?? null)) fields.push('sellPrice');
  if ((row.stack_size ?? null) !== nextStack) fields.push('stackSize');
  if (row.sources !== JSON.stringify(item.sources)) fields.push('sources');
  return fields;
}

interface ImportPlan {
  normalized: SeedItem[];
  invalid: number;
  inserts: SeedItem[];
  updates: Array<{ item: SeedItem; nextStack: number | null; fields: string[] }>;
  skipped: SeedItem[];
}

function buildPlan(existingRows: readonly ItemRow[], rawItems: unknown): ImportPlan {
  const normalized = normalizeSeedItems(rawItems);
  const rawCount = Array.isArray(rawItems) ? rawItems.length : 0;
  const existing = new Map(existingRows.map((row) => [row.id, row]));
  const plan: ImportPlan = {
    normalized,
    invalid: Math.max(0, rawCount - normalized.length),
    inserts: [],
    updates: [],
    skipped: [],
  };
  for (const item of normalized) {
    const row = existing.get(item.id);
    if (!row) {
      plan.inserts.push(item);
      continue;
    }
    if (row.origin !== 'seed' || row.edited_by_admin === 1) {
      plan.skipped.push(item);
      continue;
    }
    // Kolom null pada data impor tidak menghapus data lama yang sudah terisi,
    // kecuali nama Indonesia yang memang dikosongkan di dataset baru.
    const nextStack = item.stackSize ?? row.stack_size ?? null;
    const fields = describeChanges(row, item, nextStack);
    if (fields.length === 0) {
      plan.skipped.push(item);
      continue;
    }
    plan.updates.push({ item, nextStack, fields });
  }
  return plan;
}

/** Pratinjau impor tanpa mengubah database. */
export async function previewSeedImport(db: Db, rawItems: unknown): Promise<ItemImportPreview> {
  const rows = (await db.prepare('SELECT * FROM items').all()) as unknown as ItemRow[];
  const plan = buildPlan(rows, rawItems);
  const importedIds = new Set(plan.normalized.map((i) => i.id));
  const missing = rows.filter((r) => r.origin === 'seed' && !importedIds.has(r.id)).length;
  return {
    total: plan.normalized.length,
    inserted: plan.inserts.length,
    updated: plan.updates.length,
    skipped: plan.skipped.length,
    invalid: plan.invalid,
    addedIds: plan.inserts.slice(0, 200).map((i) => i.id),
    updatedIds: plan.updates.slice(0, 200).map((u) => u.item.id),
    skippedIds: plan.skipped.slice(0, 200).map((i) => i.id),
    changes: plan.updates.slice(0, 200).map((u) => ({ id: u.item.id, name: u.item.name, fields: u.fields })),
    missingFromImport: missing,
  };
}

export interface SeedImportOptions {
  /** Hapus item seed lama yang sudah tidak ada di file (mis. duplikat 900xxx). */
  removeMissingSeed?: boolean;
}

/**
 * Impor file seed ke database item.
 *
 * Aturan (PRD):
 * - Impor ulang memperbarui berdasarkan `id`.
 * - Item yang pernah diedit admin atau berasal dari usulan yang disetujui
 *   tidak ditimpa.
 * - Item yang berubah mendapat versi katalog baru.
 */
export async function importSeedItems(
  db: Db,
  rawItems: unknown,
  nowIso: string,
  options: SeedImportOptions = {},
): Promise<{ total: number; inserted: number; updated: number; skipped: number; invalid: number; version: number }> {
  return withTransaction(db, async () => {
    const rows = (await db.prepare('SELECT * FROM items').all()) as unknown as ItemRow[];
    const plan = buildPlan(rows, rawItems);
    const currentVersion = await getMetaInt(db, 'catalog_version', 0);
    let counter = currentVersion;
    const wasEmpty = rows.length === 0;

    const insertRows: DbValue[][] = [];
    for (const item of plan.inserts) {
      if (!wasEmpty) counter += 1;
      insertRows.push([
        item.id,
        item.nexusId ?? null,
        item.name,
        item.nameId ?? null,
        item.type,
        item.processMaterial,
        item.processPoint,
        item.sellPrice,
        item.stackSize,
        JSON.stringify(item.sources),
        'seed',
        null,
        0,
        1,
        wasEmpty ? 1 : Math.max(counter, 1),
        nowIso,
        nowIso,
      ]);
    }
    await insertMany(
      db,
      'items',
      [
        'id',
        'nexus_id',
        'name',
        'name_id',
        'type',
        'process_material',
        'process_point',
        'sell_price',
        'stack_size',
        'sources',
        'origin',
        'submission_id',
        'edited_by_admin',
        'active',
        'version',
        'created_at',
        'updated_at',
      ],
      insertRows,
    );
    if (wasEmpty) counter = Math.max(1, currentVersion);

    const updateStmt = db.prepare(
      `UPDATE items
       SET nexus_id = ?, name = ?, name_id = ?, type = ?, process_material = ?, process_point = ?, sell_price = ?, stack_size = ?, sources = ?, version = ?, updated_at = ?
       WHERE id = ? AND origin = 'seed' AND edited_by_admin = 0`,
    );
    for (const update of plan.updates) {
      counter += 1;
      const item = update.item;
      await updateStmt.run(
        item.nexusId ?? null,
        item.name,
        item.nameId ?? null,
        item.type,
        item.processMaterial,
        item.processPoint,
        item.sellPrice,
        update.nextStack,
        JSON.stringify(item.sources),
        counter,
        nowIso,
        item.id,
      );
    }

    // Bersihkan item duplikat lama (900xxx) yang sudah digantikan item baru.
    if (options.removeMissingSeed || rows.length > 0) {
      const keepIds = new Set(plan.normalized.map((i) => i.id));
      for (const id of Object.keys(LEGACY_ITEM_ID_REMAP)) {
        const legacyId = Number(id);
        const replacement = LEGACY_ITEM_ID_REMAP[legacyId]!;
        if (!keepIds.has(legacyId) && keepIds.has(replacement)) {
          await db.prepare("DELETE FROM items WHERE id = ? AND origin = 'seed' AND edited_by_admin = 0").run(legacyId);
        }
      }
    }

    if (counter !== currentVersion) await setMetaInt(db, 'catalog_version', counter);
    await setMeta(db, 'seeded_at', nowIso);
    return {
      total: plan.normalized.length,
      inserted: plan.inserts.length,
      updated: plan.updates.length,
      skipped: plan.skipped.length,
      invalid: plan.invalid,
      version: Math.max(counter, wasEmpty ? 1 : 0),
    };
  });
}

/* ------------------------------------------------------------------ */
/* Data game pendukung (detail, monster, map, referensi)               */
/* ------------------------------------------------------------------ */

function readJsonArray(file: string): unknown[] | null {
  if (!fs.existsSync(file)) return null;
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Impor data pendukung game dari folder `doc`. Idempoten: hanya mengisi tabel
 * yang masih kosong kecuali `force` true. Tabel ini disimpan untuk fitur
 * berikutnya (belum ada halaman pemain sendiri).
 */
export async function importGameData(db: Db, gameDataDir: string, force = false): Promise<void> {
  const monsters = readJsonArray(path.join(gameDataDir, 'toram-monsters.json'));
  const maps = readJsonArray(path.join(gameDataDir, 'toram-maps.json'));
  const details = readJsonArray(path.join(gameDataDir, 'toram-item-details.json'));
  const referencePath = path.join(gameDataDir, 'toram-reference.json');
  let reference: Record<string, unknown> | null = null;
  if (fs.existsSync(referencePath)) {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(referencePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) reference = parsed as Record<string, unknown>;
    } catch {
      reference = null;
    }
  }

  await withTransaction(db, async () => {
    const count = async (table: string): Promise<number> =>
      ((await db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get()) as unknown as { c: number }).c;

    if (monsters && (force || (await count('game_monsters')) === 0)) {
      const rows: DbValue[][] = [];
      for (const raw of monsters) {
        if (!raw || typeof raw !== 'object') continue;
        const m = raw as Record<string, unknown>;
        if (typeof m.id !== 'number') continue;
        rows.push([m.id, str(m.nameEn), str(m.nameId)]);
      }
      await insertMany(
        db,
        'game_monsters',
        ['id', 'name_en', 'name_id'],
        rows,
        'ON CONFLICT(id) DO UPDATE SET name_en = excluded.name_en, name_id = excluded.name_id',
      );
    }
    if (maps && (force || (await count('game_maps')) === 0)) {
      const rows: DbValue[][] = [];
      for (const raw of maps) {
        if (!raw || typeof raw !== 'object') continue;
        const m = raw as Record<string, unknown>;
        if (typeof m.id !== 'number') continue;
        rows.push([m.id, str(m.nameEn), str(m.nameId)]);
      }
      await insertMany(
        db,
        'game_maps',
        ['id', 'name_en', 'name_id'],
        rows,
        'ON CONFLICT(id) DO UPDATE SET name_en = excluded.name_en, name_id = excluded.name_id',
      );
    }
    if (details && (force || (await count('game_item_details')) === 0)) {
      const rows: DbValue[][] = [];
      for (const raw of details) {
        if (!raw || typeof raw !== 'object') continue;
        const d = raw as Record<string, unknown>;
        if (typeof d.nexusId !== 'number') continue;
        rows.push([d.nexusId, JSON.stringify(d)]);
      }
      await insertMany(
        db,
        'game_item_details',
        ['nexus_id', 'data'],
        rows,
        'ON CONFLICT(nexus_id) DO UPDATE SET data = excluded.data',
      );
    }
    if (reference && (force || (await count('game_reference')) === 0)) {
      const rows: DbValue[][] = Object.entries(reference).map(([key, value]) => [key, JSON.stringify(value)]);
      await insertMany(
        db,
        'game_reference',
        ['key', 'data'],
        rows,
        'ON CONFLICT(key) DO UPDATE SET data = excluded.data',
      );
    }
  });
}

export async function getGameDataCounts(db: Db): Promise<{ monsters: number; maps: number; details: number; referenceKeys: number }> {
  const count = async (table: string): Promise<number> =>
    ((await db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get()) as unknown as { c: number }).c;
  return {
    monsters: await count('game_monsters'),
    maps: await count('game_maps'),
    details: await count('game_item_details'),
    referenceKeys: await count('game_reference'),
  };
}

/** Ambil deskripsi dua bahasa untuk sebuah item (berdasarkan nexusId). */
export async function getItemDescription(
  db: Db,
  nexusId: number | null,
): Promise<{ descriptionEn: string | null; descriptionId: string | null }> {
  if (nexusId === null) return { descriptionEn: null, descriptionId: null };
  const row = (await db.prepare('SELECT data FROM game_item_details WHERE nexus_id = ?').get(nexusId)) as
    | { data: string }
    | undefined;
  if (!row) return { descriptionEn: null, descriptionId: null };
  try {
    const data = JSON.parse(row.data) as Record<string, unknown>;
    return { descriptionEn: str(data.descriptionEn), descriptionId: str(data.descriptionId) };
  } catch {
    return { descriptionEn: null, descriptionId: null };
  }
}

export { getMeta };
