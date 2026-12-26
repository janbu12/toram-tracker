import { randomUUID } from 'node:crypto';
import {
  findSimilarItems,
  normalizeSources,
  todayWib,
  wibDateToUtcMs,
} from '@toram/core';
import type {
  AdminSubmissionsResponse,
  CatalogItem,
  ItemSubmission,
  ProposedItemFields,
  SubmissionCreatedResponse,
  SubmissionKind,
  SubmissionStatus,
  SubmissionStatusResponse,
  User,
} from '@toram/core';
import { HttpError } from '../errors.js';
import type { Db } from '../db.js';
import { withTransaction } from '../db.js';
import { bumpCatalogVersion, getItemRow, rowToCatalogItem } from '../seed.js';
import type { ItemRow } from '../seed.js';
import { addAudit } from './audit.js';
import { nextCommunityItemId, recordItemHistory, rowToFields } from './catalog.js';
import { proofImagePublicUrl, removeStoredProof, saveProofImage } from './uploads.js';

export interface SubmissionRow {
  id: string;
  user_id: string | null;
  created_at: string;
  updated_at: string;
  kind: SubmissionKind;
  item_id: number | null;
  base_item_version: number | null;
  item_name_snapshot: string | null;
  base_snapshot: string | null;
  proposed: string;
  note: string;
  proof_url: string | null;
  proof_image_path: string | null;
  proposer_name: string;
  proposer_email: string | null;
  status: SubmissionStatus;
  rejection_reason: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  resulting_item_id: number | null;
}

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function parseProposed(raw: string): ProposedItemFields {
  const data = parseJson<Partial<ProposedItemFields>>(raw, {});
  return {
    name: typeof data.name === 'string' ? data.name : '',
    nameId: typeof data.nameId === 'string' && data.nameId.trim() ? data.nameId : null,
    type: typeof data.type === 'string' ? data.type : 'Unknown',
    stackSize: typeof data.stackSize === 'number' && Number.isFinite(data.stackSize) ? data.stackSize : null,
    processMaterial: typeof data.processMaterial === 'string' && data.processMaterial.trim() ? data.processMaterial : null,
    processPoint: typeof data.processPoint === 'number' && Number.isFinite(data.processPoint) ? data.processPoint : null,
    sellPrice: typeof data.sellPrice === 'number' && Number.isFinite(data.sellPrice) ? data.sellPrice : null,
    sources: normalizeSources(data.sources),
  };
}

export function rowToSubmission(db: Db, row: SubmissionRow): ItemSubmission {
  const proposed = parseProposed(row.proposed);
  const baseSnapshot = parseJson<ProposedItemFields | null>(row.base_snapshot, null);
  let stale = false;
  if (row.kind === 'perubahan' && row.status === 'menunggu' && row.item_id !== null) {
    const item = getItemRow(db, row.item_id);
    stale = !item || item.version !== (row.base_item_version ?? -1);
  }
  return {
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    kind: row.kind,
    itemId: row.item_id,
    baseItemVersion: row.base_item_version,
    itemNameSnapshot: row.item_name_snapshot,
    baseSnapshot,
    proposed,
    note: row.note,
    proofUrl: row.proof_url,
    proofImageUrl: proofImagePublicUrl(row.proof_image_path),
    proposerName: row.proposer_name,
    proposerEmail: row.proposer_email,
    status: row.status,
    rejectionReason: row.rejection_reason,
    reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewed_by,
    resultingItemId: row.resulting_item_id,
    stale,
  };
}

export function getSubmissionRow(db: Db, id: string): SubmissionRow | undefined {
  return db.prepare('SELECT * FROM item_submissions WHERE id = ?').get(id) as unknown as SubmissionRow | undefined;
}

export function listUserSubmissions(db: Db, userId: string): ItemSubmission[] {
  const rows = db
    .prepare('SELECT * FROM item_submissions WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId) as unknown as SubmissionRow[];
  return rows.map((row) => rowToSubmission(db, row));
}

/* ------------------------------------------------------------------ */
/* Membuat usulan                                                      */
/* ------------------------------------------------------------------ */

export interface CreateSubmissionInput {
  kind: SubmissionKind;
  itemId?: number | null;
  name: string;
  nameId: string | null;
  type: string;
  stackSize: number | null;
  processMaterial: string | null;
  processPoint: number | null;
  sellPrice: number | null;
  sources: ProposedItemFields['sources'];
  note: string | null;
  proofUrl?: string | null;
  proofImage?: string | null;
  user: User;
  uploadDir: string;
  proofMaxBytes: number;
  submissionLimitPerDay: number;
  now: number;
}

function wibDayStartIso(now: number): string {
  return new Date(wibDateToUtcMs(todayWib(now), 0, 0)).toISOString();
}

function normalizeNameKey(value: string): string {
  return value.trim().toLocaleLowerCase('id-ID').replace(/\s+/g, ' ');
}

export function createSubmission(db: Db, input: CreateSubmissionInput): SubmissionCreatedResponse {
  const nowIso = new Date(input.now).toISOString();

  const usedToday = (
    db
      .prepare('SELECT COUNT(*) AS c FROM item_submissions WHERE user_id = ? AND created_at >= ?')
      .get(input.user.id, wibDayStartIso(input.now)) as unknown as { c: number }
  ).c;
  if (usedToday >= input.submissionLimitPerDay) {
    throw new HttpError(
      429,
      'SUBMISSION_LIMIT_REACHED',
      `Batas usulan harian tercapai (${input.submissionLimitPerDay} usulan per hari). Coba lagi besok.`,
      { limit: input.submissionLimitPerDay, used: usedToday },
    );
  }

  const proposed: ProposedItemFields = {
    name: input.name,
    nameId: input.nameId,
    type: input.type,
    stackSize: input.stackSize,
    processMaterial: input.processMaterial,
    processPoint: input.processPoint,
    sellPrice: input.sellPrice,
    sources: input.sources,
  };

  let itemRow: ItemRow | undefined;
  if (input.kind === 'perubahan') {
    if (typeof input.itemId !== 'number' || input.itemId <= 0) {
      throw new HttpError(400, 'ITEM_REQUIRED', 'Pilih item yang ingin diusulkan perubahannya.');
    }
    itemRow = getItemRow(db, input.itemId);
    if (!itemRow) throw new HttpError(404, 'ITEM_NOT_FOUND', 'Item yang ingin diubah tidak ditemukan.');
  }

  // Peringatan: nama mirip, usulan ganda yang masih menunggu, atau tidak ada perubahan.
  const warnings: string[] = [];
  const allItems = db.prepare('SELECT * FROM items WHERE active = 1').all() as unknown as ItemRow[];
  const similar = findSimilarItems(
    allItems.map((row) => ({ ...rowToCatalogItem(row), active: true })),
    proposed.name,
    5,
  ).filter((item) => item.id !== input.itemId);
  const similarId = proposed.nameId
    ? findSimilarItems(
        allItems.map((row) => ({ ...rowToCatalogItem(row), active: true })),
        proposed.nameId,
        5,
      ).filter((item) => item.id !== input.itemId)
    : [];
  const similarNames = new Set<string>();
  const similarLabels: string[] = [];
  for (const item of [...similar, ...similarId]) {
    if (similarNames.has(item.name)) continue;
    similarNames.add(item.name);
    similarLabels.push(`${item.name}${item.nameId ? ` / ${item.nameId}` : ''} (#${item.id})`);
    if (similarLabels.length >= 3) break;
  }
  if (similarLabels.length > 0) {
    warnings.push(
      `Nama mirip dengan item yang sudah ada: ${similarLabels.join(', ')}. Pastikan ini bukan duplikat.`,
    );
  }

  if (input.kind === 'perubahan' && itemRow) {
    const current = rowToFields(itemRow);
    if (JSON.stringify(current) === JSON.stringify(proposed)) {
      warnings.push('Kamu belum mengubah nilai apa pun dari item ini.');
    }
    const pendingSame = db
      .prepare("SELECT id FROM item_submissions WHERE kind = 'perubahan' AND item_id = ? AND status = 'menunggu' AND user_id != ? LIMIT 1")
      .get(input.itemId ?? null, input.user.id) as { id: string } | undefined;
    if (pendingSame) {
      warnings.push('Sudah ada usulan perubahan lain untuk item ini yang masih menunggu review admin.');
    }
  } else if (input.kind === 'baru') {
    const pendingRows = db
      .prepare("SELECT proposed FROM item_submissions WHERE kind = 'baru' AND status = 'menunggu'")
      .all() as unknown as Array<{ proposed: string }>;
    const keys = new Set([normalizeNameKey(proposed.name)]);
    if (proposed.nameId) keys.add(normalizeNameKey(proposed.nameId));
    const duplicatePending = pendingRows.some((row) => {
      const other = parseProposed(row.proposed);
      return (
        keys.has(normalizeNameKey(other.name)) ||
        (other.nameId ? keys.has(normalizeNameKey(other.nameId)) : false)
      );
    });
    if (duplicatePending) {
      warnings.push('Ada usulan item baru dengan nama yang sama yang masih menunggu review admin.');
    }
  }

  let proofImagePath: string | null = null;
  if (input.proofImage) {
    const stored = saveProofImage(input.uploadDir, input.proofImage, input.proofMaxBytes);
    proofImagePath = stored.fileName;
  }

  const id = randomUUID();
  try {
    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO item_submissions
          (id, user_id, created_at, updated_at, kind, item_id, base_item_version, item_name_snapshot, base_snapshot, proposed, note, proof_url, proof_image_path, proposer_name, proposer_email, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'menunggu')`,
      ).run(
        id,
        input.user.id,
        nowIso,
        nowIso,
        input.kind,
        input.kind === 'perubahan' ? (input.itemId ?? null) : null,
        input.kind === 'perubahan' && itemRow ? itemRow.version : null,
        input.kind === 'perubahan' && itemRow ? itemRow.name : null,
        input.kind === 'perubahan' && itemRow ? JSON.stringify(rowToFields(itemRow)) : null,
        JSON.stringify(proposed),
        input.note?.trim() ?? '',
        input.proofUrl ?? null,
        proofImagePath,
        input.user.name,
        input.user.email,
      );
      addAudit(db, {
        actorEmail: input.user.email,
        action: 'submission.create',
        objectType: 'submission',
        objectId: id,
        newValue: { kind: input.kind, itemId: input.itemId ?? null, proposed },
        at: nowIso,
      });
    });
  } catch (error) {
    if (proofImagePath) removeStoredProof(input.uploadDir, proofImagePath);
    throw error;
  }
  return { id, status: 'menunggu', createdAt: nowIso, warnings };
}

export function cancelSubmission(db: Db, id: string, user: User, nowIso: string): SubmissionStatusResponse {
  const row = getSubmissionRow(db, id);
  if (!row || row.user_id !== user.id) {
    throw new HttpError(404, 'SUBMISSION_NOT_FOUND', 'Usulan tidak ditemukan.');
  }
  if (row.status !== 'menunggu') {
    throw new HttpError(409, 'SUBMISSION_NOT_PENDING', 'Hanya usulan yang masih menunggu yang bisa dibatalkan.');
  }
  withTransaction(db, () => {
    db.prepare("UPDATE item_submissions SET status = 'dibatalkan', updated_at = ? WHERE id = ?").run(nowIso, id);
    addAudit(db, {
      actorEmail: user.email,
      action: 'submission.cancel',
      objectType: 'submission',
      objectId: id,
      at: nowIso,
    });
  });
  return getSubmissionStatus(db, id, user)!;
}

export function getSubmissionStatus(db: Db, id: string, user: User): SubmissionStatusResponse | null {
  const row = getSubmissionRow(db, id);
  if (!row) return null;
  if (row.user_id !== user.id && user.role !== 'admin') { /* caller decides */ }
  return {
    id: row.id,
    status: row.status,
    kind: row.kind,
    rejectionReason: row.rejection_reason,
    reviewedAt: row.reviewed_at,
    itemId: row.item_id,
    resultingItemId: row.resulting_item_id,
  };
}

/* ------------------------------------------------------------------ */
/* Admin                                                               */
/* ------------------------------------------------------------------ */

export function listSubmissions(db: Db, status: SubmissionStatus | 'semua'): AdminSubmissionsResponse {
  const counts: Record<SubmissionStatus, number> = { menunggu: 0, disetujui: 0, ditolak: 0, dibatalkan: 0 };
  const countRows = db
    .prepare('SELECT status, COUNT(*) AS c FROM item_submissions GROUP BY status')
    .all() as unknown as Array<{ status: SubmissionStatus; c: number }>;
  for (const row of countRows) {
    if (row.status in counts) counts[row.status] = row.c;
  }
  const rows = (
    status === 'semua'
      ? db.prepare('SELECT * FROM item_submissions ORDER BY created_at DESC').all()
      : db.prepare('SELECT * FROM item_submissions WHERE status = ? ORDER BY created_at DESC').all(status)
  ) as unknown as SubmissionRow[];
  return { submissions: rows.map((row) => rowToSubmission(db, row)), counts };
}

function requirePending(db: Db, id: string): SubmissionRow {
  const row = getSubmissionRow(db, id);
  if (!row) throw new HttpError(404, 'SUBMISSION_NOT_FOUND', 'Usulan tidak ditemukan.');
  if (row.status !== 'menunggu') {
    throw new HttpError(409, 'SUBMISSION_ALREADY_REVIEWED', 'Usulan ini sudah direview sebelumnya.');
  }
  return row;
}

function mergeFields(base: ProposedItemFields, patch: Partial<ProposedItemFields> | undefined): ProposedItemFields {
  if (!patch) return base;
  return {
    name: patch.name ?? base.name,
    nameId: patch.nameId !== undefined ? patch.nameId : base.nameId,
    type: patch.type ?? base.type,
    stackSize: patch.stackSize !== undefined ? patch.stackSize : base.stackSize,
    processMaterial: patch.processMaterial !== undefined ? patch.processMaterial : base.processMaterial,
    processPoint: patch.processPoint !== undefined ? patch.processPoint : base.processPoint,
    sellPrice: patch.sellPrice !== undefined ? patch.sellPrice : base.sellPrice,
    sources: patch.sources ?? base.sources,
  };
}

export function patchSubmission(
  db: Db,
  id: string,
  patch: Partial<ProposedItemFields>,
  nowIso: string,
): ItemSubmission {
  return withTransaction(db, () => {
    const row = requirePending(db, id);
    const next = mergeFields(parseProposed(row.proposed), patch);
    db.prepare('UPDATE item_submissions SET proposed = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(next),
      nowIso,
      id,
    );
    return rowToSubmission(db, getSubmissionRow(db, id)!);
  });
}

/**
 * Setujui usulan. Untuk usulan perubahan, item yang sudah berubah sejak usulan
 * dibuat ditolak dengan 409 STALE_ITEM kecuali admin mengirim `force: true`.
 */
export function approveSubmission(
  db: Db,
  id: string,
  options: { fields?: Partial<ProposedItemFields>; force?: boolean },
  reviewerEmail: string,
  nowIso: string,
): { submission: ItemSubmission; item: CatalogItem } {
  return withTransaction(db, () => {
    const row = requirePending(db, id);
    const proposed = mergeFields(parseProposed(row.proposed), options.fields);

    let item: CatalogItem;
    let resultingItemId: number;

    if (row.kind === 'perubahan') {
      if (row.item_id === null) throw new HttpError(409, 'ITEM_MISSING', 'Item yang diusulkan sudah tidak ada.');
      const current = getItemRow(db, row.item_id);
      if (!current) throw new HttpError(409, 'ITEM_MISSING', 'Item yang diusulkan sudah tidak ada.');
      if (current.version !== (row.base_item_version ?? -1) && !options.force) {
        throw new HttpError(
          409,
          'STALE_ITEM',
          'Item sudah berubah sejak usulan ini dibuat. Periksa perbandingan terbaru sebelum menyetujui.',
          {
            itemId: current.id,
            currentVersion: current.version,
            baseVersion: row.base_item_version,
            current: rowToFields(current),
            proposed,
          },
        );
      }
      const before = rowToFields(current);
      const version = bumpCatalogVersion(db);
      db.prepare(
        `UPDATE items
         SET name = ?, name_id = ?, type = ?, process_material = ?, process_point = ?, sell_price = ?, stack_size = ?, sources = ?,
             edited_by_admin = 1, version = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        proposed.name,
        proposed.nameId,
        proposed.type,
        proposed.processMaterial,
        proposed.processPoint,
        proposed.sellPrice,
        proposed.stackSize,
        JSON.stringify(proposed.sources),
        version,
        nowIso,
        current.id,
      );
      recordItemHistory(db, current.id, reviewerEmail, 'submission_approved', before, proposed, nowIso);
      item = rowToCatalogItem(getItemRow(db, current.id)!);
      resultingItemId = current.id;
    } else {
      const newId = nextCommunityItemId(db);
      const version = bumpCatalogVersion(db);
      db.prepare(
        `INSERT INTO items (id, nexus_id, name, name_id, type, process_material, process_point, sell_price, stack_size, sources, origin, submission_id, edited_by_admin, active, version, created_at, updated_at)
         VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 'community', ?, 0, 1, ?, ?, ?)`,
      ).run(
        newId,
        proposed.name,
        proposed.nameId,
        proposed.type,
        proposed.processMaterial,
        proposed.processPoint,
        proposed.sellPrice,
        proposed.stackSize,
        JSON.stringify(proposed.sources),
        id,
        version,
        nowIso,
        nowIso,
      );
      recordItemHistory(db, newId, reviewerEmail, 'submission_approved', null, proposed, nowIso);
      item = rowToCatalogItem(getItemRow(db, newId)!);
      resultingItemId = newId;
    }

    db.prepare(
      `UPDATE item_submissions
       SET proposed = ?, status = 'disetujui', rejection_reason = NULL, reviewed_at = ?, reviewed_by = ?, resulting_item_id = ?, updated_at = ?
       WHERE id = ?`,
    ).run(JSON.stringify(proposed), nowIso, reviewerEmail, resultingItemId, nowIso, id);
    addAudit(db, {
      actorEmail: reviewerEmail,
      action: 'submission.approve',
      objectType: 'submission',
      objectId: id,
      oldValue: { kind: row.kind, itemId: row.item_id, proposed: parseProposed(row.proposed) },
      newValue: { itemId: resultingItemId, approvedFields: proposed },
      at: nowIso,
    });

    return { submission: rowToSubmission(db, getSubmissionRow(db, id)!), item };
  });
}

export function rejectSubmission(db: Db, id: string, reason: string, reviewerEmail: string, nowIso: string): ItemSubmission {
  return withTransaction(db, () => {
    requirePending(db, id);
    db.prepare(
      `UPDATE item_submissions SET status = 'ditolak', rejection_reason = ?, reviewed_at = ?, reviewed_by = ?, updated_at = ? WHERE id = ?`,
    ).run(reason, nowIso, reviewerEmail, nowIso, id);
    addAudit(db, {
      actorEmail: reviewerEmail,
      action: 'submission.reject',
      objectType: 'submission',
      objectId: id,
      detail: reason,
      at: nowIso,
    });
    return rowToSubmission(db, getSubmissionRow(db, id)!);
  });
}
