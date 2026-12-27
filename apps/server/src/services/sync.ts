import {
  accountSchema,
  allocationSchema,
  customerSchema,
  ledgerEntrySchema,
  orderSchema,
  settingsSchema,
  stockTargetSchema,
} from '@toram/core';
import type {
  AppDataCollections,
  Order,
  Settings,
  SyncConflict,
  SyncMutation,
  SyncResponse,
  UserDataSnapshot,
} from '@toram/core';
import { z } from 'zod';
import type { Db } from '../db.js';
import { withTransaction } from '../db.js';
import { HttpError } from '../errors.js';
import { getCatalogVersion } from '../seed.js';
import { getGameSettings, listAnnouncements } from './settings.js';
import { listUserSubmissions } from './submissions.js';

interface CollectionTable {
  table: string;
  timeColumn: 'updated_at' | 'created_at';
}

const TABLES: Record<string, CollectionTable> = {
  accounts: { table: 'user_accounts', timeColumn: 'updated_at' },
  customers: { table: 'user_customers', timeColumn: 'updated_at' },
  allocations: { table: 'user_allocations', timeColumn: 'updated_at' },
  ledger: { table: 'user_ledger', timeColumn: 'created_at' },
  stockTargets: { table: 'user_stock_targets', timeColumn: 'updated_at' },
};

const SCHEMAS = {
  accounts: accountSchema,
  customers: customerSchema,
  allocations: allocationSchema,
  ledger: ledgerEntrySchema,
  stockTargets: stockTargetSchema,
} as const;

export async function getUserSettings(db: Db, userId: string): Promise<Settings> {
  const row = (await db.prepare('SELECT data FROM user_settings WHERE user_id = ?').get(userId)) as
    | { data: string }
    | undefined;
  if (!row) return { language: 'id' };
  try {
    const parsed = settingsSchema.safeParse(JSON.parse(row.data) as unknown);
    return parsed.success ? parsed.data : { language: 'id' };
  } catch {
    return { language: 'id' };
  }
}

export async function getUserData(db: Db, userId: string): Promise<AppDataCollections> {
  const read = async <T>(table: string): Promise<T[]> =>
    ((await db.prepare(`SELECT data FROM ${table} WHERE user_id = ?`).all(userId)) as unknown as Array<{ data: string }>)
      .map((row) => {
        try {
          return JSON.parse(row.data) as T;
        } catch {
          return null;
        }
      })
      .filter((value): value is T => value !== null);

  const orderRows = (await db
    .prepare('SELECT data, version FROM user_orders WHERE user_id = ?')
    .all(userId)) as unknown as Array<{ data: string; version: number }>;
  const orders: Order[] = [];
  for (const row of orderRows) {
    try {
      const order = JSON.parse(row.data) as Order;
      order.version = row.version;
      orders.push(order);
    } catch {
      // abaikan baris rusak
    }
  }

  const [accounts, customers, allocations, ledger, stockTargets, settings] = await Promise.all([
    read<AppDataCollections['accounts'][number]>('user_accounts'),
    read<AppDataCollections['customers'][number]>('user_customers'),
    read<AppDataCollections['allocations'][number]>('user_allocations'),
    read<AppDataCollections['ledger'][number]>('user_ledger'),
    read<AppDataCollections['stockTargets'][number]>('user_stock_targets'),
    getUserSettings(db, userId),
  ]);
  return {
    accounts,
    customers,
    orders,
    allocations,
    ledger,
    stockTargets,
    settings,
  };
}

export async function getUserSnapshot(db: Db, userId: string, now: number): Promise<UserDataSnapshot> {
  const nowIso = new Date(now).toISOString();
  const [data, catalogVersion, gameSettings, announcements, submissions] = await Promise.all([
    getUserData(db, userId),
    getCatalogVersion(db),
    getGameSettings(db),
    listAnnouncements(db, nowIso),
    listUserSubmissions(db, userId),
  ]);
  return {
    ...data,
    userId,
    serverTime: nowIso,
    catalogVersion,
    gameSettings,
    announcements,
    submissions,
  };
}

async function markProcessed(db: Db, userId: string, mutationId: string, nowIso: string): Promise<void> {
  await db.prepare(
    'INSERT INTO user_sync_mutations (user_id, mutation_id, processed_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
  ).run(userId, mutationId, nowIso);
}

async function isProcessed(db: Db, userId: string, mutationId: string): Promise<boolean> {
  return Boolean(
    await db
      .prepare('SELECT 1 AS x FROM user_sync_mutations WHERE user_id = ? AND mutation_id = ?')
      .get(userId, mutationId),
  );
}

async function updateSettings(db: Db, userId: string, data: unknown, nowIso: string): Promise<void> {
  const parsed = settingsSchema.safeParse(data);
  if (!parsed.success) {
    throw new HttpError(400, 'INVALID_SYNC_DATA', 'Data pengaturan tidak valid.');
  }
  await db.prepare(
    `INSERT INTO user_settings (user_id, data, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
  ).run(userId, JSON.stringify(parsed.data), nowIso);
}

async function getStoredOrder(db: Db, userId: string, id: string): Promise<{ order: Order; version: number } | null> {
  const row = (await db.prepare('SELECT data, version FROM user_orders WHERE user_id = ? AND id = ?').get(userId, id)) as
    | { data: string; version: number }
    | undefined;
  if (!row) return null;
  try {
    const order = JSON.parse(row.data) as Order;
    order.version = row.version;
    return { order, version: row.version };
  } catch {
    return null;
  }
}

/**
 * Terapkan antrean mutasi pengguna secara idempoten.
 *
 * - Mutasi dengan id yang sudah pernah diproses dilewati (tidak dobel).
 * - Order memakai pemeriksaan versi optimistis; versi lama ditolak sebagai konflik.
 * - `mergeGuest`: entitas yang sudah ada di server tidak ditimpa.
 */
export async function applySync(
  db: Db,
  userId: string,
  input: { mutations: SyncMutation[]; mergeGuest?: boolean },
  now: number,
): Promise<SyncResponse> {
  const nowIso = new Date(now).toISOString();
  const accepted: string[] = [];
  const skipped: string[] = [];
  const conflicts: SyncConflict[] = [];
  const mergeGuest = input.mergeGuest === true;

  await withTransaction(db, async () => {
    for (const mutation of input.mutations) {
      if (await isProcessed(db, userId, mutation.id)) {
        skipped.push(mutation.id);
        continue;
      }

      if (mutation.collection === 'settings') {
        if (mutation.op === 'delete') {
          await markProcessed(db, userId, mutation.id, nowIso);
          skipped.push(mutation.id);
          continue;
        }
        await updateSettings(db, userId, mutation.data, nowIso);
        await markProcessed(db, userId, mutation.id, nowIso);
        accepted.push(mutation.id);
        continue;
      }

      if (mutation.collection === 'orders') {
        if (mutation.op === 'delete') {
          throw new HttpError(400, 'ORDER_DELETE_UNSUPPORTED', 'Pesanan tidak dihapus; gunakan status batal.');
        }
        const parsed = orderSchema.safeParse(mutation.data);
        if (!parsed.success) {
          throw new HttpError(400, 'INVALID_SYNC_DATA', `Data pesanan tidak valid: ${parsed.error.issues[0]?.message ?? ''}`);
        }
        const order: Order = { ...parsed.data, id: mutation.entityId };
        delete (order as Partial<Order> & { version?: number }).version;
        const existing = await getStoredOrder(db, userId, order.id);
        if (!existing) {
          if (!mergeGuest && typeof mutation.baseVersion === 'number' && mutation.baseVersion > 0) {
            conflicts.push({
              mutationId: mutation.id,
              collection: mutation.collection,
              entityId: mutation.entityId,
              server: null,
              version: 0,
            });
            continue;
          }
          order.version = 1;
          await db.prepare('INSERT INTO user_orders (user_id, id, data, version, updated_at) VALUES (?, ?, ?, 1, ?)').run(
            userId,
            order.id,
            JSON.stringify(order),
            nowIso,
          );
          await markProcessed(db, userId, mutation.id, nowIso);
          accepted.push(mutation.id);
          continue;
        }
        if (mergeGuest) {
          await markProcessed(db, userId, mutation.id, nowIso);
          skipped.push(mutation.id);
          continue;
        }
        if (typeof mutation.baseVersion !== 'number' || mutation.baseVersion !== existing.version) {
          conflicts.push({
            mutationId: mutation.id,
            collection: mutation.collection,
            entityId: mutation.entityId,
            server: existing.order,
            version: existing.version,
          });
          continue;
        }
        const nextVersion = existing.version + 1;
        order.version = nextVersion;
        await db.prepare('UPDATE user_orders SET data = ?, version = ?, updated_at = ? WHERE user_id = ? AND id = ?').run(
          JSON.stringify(order),
          nextVersion,
          nowIso,
          userId,
          order.id,
        );
        await markProcessed(db, userId, mutation.id, nowIso);
        accepted.push(mutation.id);
        continue;
      }

      const spec = TABLES[mutation.collection];
      if (!spec) {
        throw new HttpError(400, 'INVALID_COLLECTION', `Koleksi ${String(mutation.collection)} tidak dikenal.`);
      }
      const schema = SCHEMAS[mutation.collection as keyof typeof SCHEMAS] as z.ZodType<{ id: string }>;
      const exists = Boolean(
        await db.prepare(`SELECT 1 AS x FROM ${spec.table} WHERE user_id = ? AND id = ?`).get(userId, mutation.entityId),
      );
      if (mutation.op === 'delete') {
        if (mutation.collection === 'accounts' || mutation.collection === 'customers' || mutation.collection === 'ledger') {
          throw new HttpError(400, 'DELETE_UNSUPPORTED', 'Data ini tidak dihapus; arsipkan atau batalkan lewat entri pembalik.');
        }
        await db.prepare(`DELETE FROM ${spec.table} WHERE user_id = ? AND id = ?`).run(userId, mutation.entityId);
        await markProcessed(db, userId, mutation.id, nowIso);
        accepted.push(mutation.id);
        continue;
      }
      const parsed = schema.safeParse(mutation.data);
      if (!parsed.success) {
        throw new HttpError(
          400,
          'INVALID_SYNC_DATA',
          `Data ${mutation.collection} tidak valid: ${parsed.error.issues[0]?.message ?? ''}`,
        );
      }
      const entity = { ...parsed.data, id: mutation.entityId };
      if (mergeGuest && exists) {
        markProcessed(db, userId, mutation.id, nowIso);
        skipped.push(mutation.id);
        continue;
      }
      await db.prepare(
        `INSERT INTO ${spec.table} (user_id, id, data, ${spec.timeColumn}) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, id) DO UPDATE SET data = excluded.data, ${spec.timeColumn} = excluded.${spec.timeColumn}`,
      ).run(userId, mutation.entityId, JSON.stringify(entity), nowIso);
      await markProcessed(db, userId, mutation.id, nowIso);
      accepted.push(mutation.id);
    }
  });

  return {
    accepted,
    skipped,
    conflicts,
    data: await getUserSnapshot(db, userId, now),
  };
}

