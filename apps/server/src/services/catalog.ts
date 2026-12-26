import { COMMUNITY_ITEM_ID_FLOOR } from '@toram/core';
import type {
  AdminItemPatch,
  AdminItemHistoryResponse,
  AdminItemsResponse,
  CatalogItem,
  CatalogResponse,
  ItemHistoryEntry,
  ProposedItemFields,
} from '@toram/core';
import { HttpError } from '../errors.js';
import type { Db } from '../db.js';
import { getMetaInt, setMetaInt, withTransaction } from '../db.js';
import { bumpCatalogVersion, getCatalogVersion, getItemRow, rowToCatalogItem, rowToLocalItem } from '../seed.js';
import type { ItemRow } from '../seed.js';
import { addAudit } from './audit.js';

export { rowToLocalItem };

export function rowToFields(row: ItemRow): ProposedItemFields {
  const item = rowToCatalogItem(row);
  return {
    name: item.name,
    nameId: item.nameId ?? null,
    type: item.type,
    stackSize: item.stackSize,
    processMaterial: item.processMaterial,
    processPoint: item.processPoint,
    sellPrice: item.sellPrice,
    sources: item.sources,
  };
}

/** Item katalog yang berubah setelah versi `since`. Hanya seed + komunitas disetujui. */
export function getCatalogSince(db: Db, since: number, now: number): CatalogResponse {
  const version = getCatalogVersion(db);
  const safeSince = Number.isFinite(since) && since > 0 ? Math.floor(since) : 0;
  const rows = db
    .prepare('SELECT * FROM items WHERE version > ? ORDER BY version ASC, id ASC')
    .all(safeSince) as unknown as ItemRow[];
  return {
    version,
    items: rows.map(rowToCatalogItem),
    serverTime: new Date(now).toISOString(),
  };
}

export function getCatalogItem(db: Db, id: number): CatalogItem | null {
  const row = getItemRow(db, id);
  return row ? rowToCatalogItem(row) : null;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function listAdminItems(
  db: Db,
  options: { q?: string; limit?: number; offset?: number; includeInactive?: boolean; onlyInactive?: boolean; origin?: string },
): AdminItemsResponse {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 50), 1), 200);
  const offset = Math.max(Math.trunc(options.offset ?? 0), 0);
  const q = (options.q ?? '').trim();
  const clauses: string[] = [];
  const params: Array<string | number> = [];
  if (q) {
    clauses.push("(name LIKE ? ESCAPE '\\' COLLATE NOCASE OR IFNULL(name_id, '') LIKE ? ESCAPE '\\' COLLATE NOCASE)");
    const like = `%${escapeLike(q)}%`;
    params.push(like, like);
  }
  if (!options.includeInactive) clauses.push('active = 1');
  if (options.onlyInactive) clauses.push('active = 0');
  if (options.origin === 'seed' || options.origin === 'community') clauses.push('origin = ?'), params.push(options.origin);
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const totalRow = db.prepare(`SELECT COUNT(*) AS c FROM items ${where}`).get(...params) as unknown as { c: number };
  const rows = db
    .prepare(`SELECT * FROM items ${where} ORDER BY name COLLATE NOCASE ASC, id ASC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as unknown as ItemRow[];
  return {
    items: rows.map(rowToLocalItem),
    total: totalRow.c,
    version: getCatalogVersion(db),
  };
}

export function nextCommunityItemId(db: Db): number {
  const maxRow = db.prepare('SELECT MAX(id) AS max_id FROM items').get() as unknown as { max_id: number | null };
  const next = Math.max(
    getMetaInt(db, 'next_item_id', COMMUNITY_ITEM_ID_FLOOR),
    COMMUNITY_ITEM_ID_FLOOR,
    (maxRow.max_id ?? 0) + 1,
  );
  setMetaInt(db, 'next_item_id', next + 1);
  return next;
}

export interface LoggedItemChange {
  item: CatalogItem;
  history: { oldValue: ProposedItemFields | null; newValue: ProposedItemFields; source: string };
}

export function recordItemHistory(
  db: Db,
  itemId: number,
  changedBy: string | null,
  source: string,
  oldValue: unknown,
  newValue: unknown,
  at: string,
): void {
  db.prepare(
    'INSERT INTO item_history (item_id, changed_at, changed_by, source, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(
    itemId,
    at,
    changedBy,
    source,
    oldValue === null || oldValue === undefined ? null : JSON.stringify(oldValue),
    newValue === null || newValue === undefined ? null : JSON.stringify(newValue),
  );
}

export function createAdminItem(
  db: Db,
  fields: ProposedItemFields,
  actorEmail: string,
  nowIso: string,
): CatalogItem {
  return withTransaction(db, () => {
    const id = nextCommunityItemId(db);
    const version = bumpCatalogVersion(db);
    db.prepare(
      `INSERT INTO items (id, nexus_id, name, name_id, type, process_material, process_point, sell_price, stack_size, sources, origin, submission_id, edited_by_admin, active, version, created_at, updated_at)
       VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 'community', NULL, 1, 1, ?, ?, ?)`,
    ).run(
      id,
      fields.name,
      fields.nameId,
      fields.type,
      fields.processMaterial,
      fields.processPoint,
      fields.sellPrice,
      fields.stackSize,
      JSON.stringify(fields.sources),
      version,
      nowIso,
      nowIso,
    );
    recordItemHistory(db, id, actorEmail, 'admin_create', null, fields, nowIso);
    addAudit(db, {
      actorEmail,
      action: 'item.create',
      objectType: 'item',
      objectId: id,
      newValue: fields,
      at: nowIso,
    });
    return rowToCatalogItem(getItemRow(db, id)!);
  });
}

/**
 * Admin mengubah metadata item di database bersama. Perubahan menaikkan versi
 * katalog sehingga tersinkron ke semua perangkat; impor ulang seed tidak akan
 * menimpa item ini (edited_by_admin = 1). Item tidak pernah dihapus, hanya
 * dinonaktifkan lewat `active = false`.
 */
export function updateAdminItem(
  db: Db,
  id: number,
  patch: AdminItemPatch,
  actorEmail: string,
  nowIso: string,
): CatalogItem {
  return withTransaction(db, () => {
    const row = getItemRow(db, id);
    if (!row) throw new HttpError(404, 'ITEM_NOT_FOUND', 'Item tidak ditemukan.');
    const before = rowToFields(row);
    const next: ProposedItemFields = {
      name: patch.name ?? before.name,
      nameId: patch.nameId !== undefined ? patch.nameId : before.nameId,
      type: patch.type ?? before.type,
      stackSize: patch.stackSize !== undefined ? patch.stackSize : before.stackSize,
      processMaterial: patch.processMaterial !== undefined ? patch.processMaterial : before.processMaterial,
      processPoint: patch.processPoint !== undefined ? patch.processPoint : before.processPoint,
      sellPrice: patch.sellPrice !== undefined ? patch.sellPrice : before.sellPrice,
      sources: patch.sources ?? before.sources,
    };
    const active = patch.active !== undefined ? patch.active : row.active !== 0;
    const fieldsChanged = JSON.stringify(before) !== JSON.stringify(next);
    const activeChanged = active !== (row.active !== 0);
    if (!fieldsChanged && !activeChanged) return rowToCatalogItem(row);

    const version = bumpCatalogVersion(db);
    db.prepare(
      `UPDATE items
       SET name = ?, name_id = ?, type = ?, process_material = ?, process_point = ?, sell_price = ?, stack_size = ?, sources = ?,
           active = ?, edited_by_admin = 1, version = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      next.name,
      next.nameId,
      next.type,
      next.processMaterial,
      next.processPoint,
      next.sellPrice,
      next.stackSize,
      JSON.stringify(next.sources),
      active ? 1 : 0,
      version,
      nowIso,
      id,
    );
    if (fieldsChanged) {
      recordItemHistory(db, id, actorEmail, 'admin_edit', before, next, nowIso);
    }
    if (activeChanged) {
      recordItemHistory(db, id, actorEmail, active ? 'admin_activate' : 'admin_deactivate', { active: !active }, { active }, nowIso);
    }
    addAudit(db, {
      actorEmail,
      action: activeChanged ? (active ? 'item.activate' : 'item.deactivate') : 'item.update',
      objectType: 'item',
      objectId: id,
      oldValue: { ...before, active: row.active !== 0 },
      newValue: { ...next, active },
      at: nowIso,
    });
    return rowToCatalogItem(getItemRow(db, id)!);
  });
}

interface HistoryRow {
  id: number;
  item_id: number;
  changed_at: string;
  changed_by: string | null;
  source: string;
  old_value: string | null;
  new_value: string | null;
}

export function getItemHistory(db: Db, itemId: number): AdminItemHistoryResponse {
  const rows = db
    .prepare('SELECT * FROM item_history WHERE item_id = ? ORDER BY id DESC LIMIT 200')
    .all(itemId) as unknown as HistoryRow[];
  const history: ItemHistoryEntry[] = rows.map((row) => ({
    id: row.id,
    itemId: row.item_id,
    changedAt: row.changed_at,
    changedBy: row.changed_by,
    source: row.source,
    oldValue: row.old_value,
    newValue: row.new_value,
  }));
  return { history };
}
