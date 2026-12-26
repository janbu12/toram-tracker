import { openDB } from 'idb';
import type { DBSchema, IDBPDatabase } from 'idb';
import {
  DEFAULT_SETTINGS,
  applyLegacyItemRemap,
  mergeBackupItems,
  mergeSeedIntoLocal,
  remapItemReferences,
  settingsSchema,
} from '@toram/core';
import type {
  Account,
  Allocation,
  AppDataCollections,
  BackupV1,
  CatalogSyncPlan,
  Customer,
  ItemSource,
  LedgerEntry,
  LocalItem,
  Order,
  SeedItem,
  Settings,
  StockTarget,
  SyncConflict,
  SyncMutation,
} from '@toram/core';
import { newId } from './ids.js';

/** Mutasi lokal yang menunggu dikirim ke server. */
export interface OutboxMutation extends SyncMutation {
  createdAt: string;
}

export type LegacySubmissionState = 'belum_diusulkan' | 'menunggu' | 'disetujui' | 'ditolak' | 'dibatalkan';

/** Item pribadi dari cadangan versi lama yang diubah menjadi usulan. */
export interface HeldLegacyItem {
  localId: number;
  name: string;
  nameId: string | null;
  type: string;
  stackSize: number | null;
  processMaterial: string | null;
  processPoint: number | null;
  sellPrice: number | null;
  sources: ItemSource[];
  submissionId: string | null;
  status: LegacySubmissionState;
  rejectionReason?: string | null;
  resultingItemId?: number | null;
}

/** Data lama yang memakai item pribadi; ditahan sampai item pengganti dipilih/disetujui. */
export interface HeldLegacy {
  items: HeldLegacyItem[];
  orders: Order[];
  allocations: Allocation[];
  ledger: LedgerEntry[];
  stockTargets: StockTarget[];
}

export interface AppSnapshot extends AppDataCollections {
  items: LocalItem[];
  catalogCursor: number;
  deviceId: string;
  seededAt: string | null;
  outbox: OutboxMutation[];
  conflicts: SyncConflict[];
  heldLegacy: HeldLegacy | null;
  lastSyncAt: string | null;
}

interface ToramDbSchema extends DBSchema {
  meta: { key: string; value: unknown };
  accounts: { key: string; value: Account };
  customers: { key: string; value: Customer };
  orders: { key: string; value: Order };
  allocations: { key: string; value: Allocation; indexes: { 'by-order': string } };
  ledger: { key: string; value: LedgerEntry };
  stockTargets: { key: string; value: StockTarget };
  items: { key: number; value: LocalItem };
  outbox: { key: string; value: OutboxMutation };
}

export type ToramDb = IDBPDatabase<ToramDbSchema>;

export const DB_NAME = 'toram-tracker';
const DB_VERSION = 2;
const SEED_SCHEMA_VERSION = 2;

export function openAppDb(name = DB_NAME): Promise<ToramDb> {
  return openDB<ToramDbSchema>(name, DB_VERSION, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        db.createObjectStore('meta');
        db.createObjectStore('accounts', { keyPath: 'id' });
        db.createObjectStore('customers', { keyPath: 'id' });
        db.createObjectStore('orders', { keyPath: 'id' });
        db.createObjectStore('allocations', { keyPath: 'id' }).createIndex('by-order', 'orderId');
        db.createObjectStore('ledger', { keyPath: 'id' });
        db.createObjectStore('stockTargets', { keyPath: 'id' });
        db.createObjectStore('items', { keyPath: 'id' });
      }
      // v2: antrean sinkronisasi; usulan pemain kini disimpan di server.
      if (!db.objectStoreNames.contains('outbox')) {
        db.createObjectStore('outbox', { keyPath: 'id' });
      }
      // Toko `mySubmissions` dari v0.2 (sekarang usulan disimpan di server).
      const legacyNames = db.objectStoreNames as unknown as { contains(name: string): boolean };
      if (legacyNames.contains('mySubmissions')) {
        (db as unknown as { deleteObjectStore(name: string): void }).deleteObjectStore('mySubmissions');
      }
    },
  });
}

/* ------------------------------------------------------------------ */
/* Seed & muat awal                                                    */
/* ------------------------------------------------------------------ */

/**
 * Isi katalog lokal dari seed bawaan bila masih kosong. Untuk database
 * v0.2 yang sudah berisi, lakukan migrasi sekali: pindahkan rujukan item
 * lama (900xxx) lalu gabungkan seed v0.4 (nama Indonesia, nexusId, dll.).
 * Mengembalikan true bila seed baru saja dimasukkan.
 */
export async function ensureSeeded(db: ToramDb, seedItems: readonly SeedItem[], nowIso: string): Promise<boolean> {
  const count = await db.count('items');
  if (count > 0) {
    const version = await db.get('meta', 'seedSchemaVersion');
    if (version !== SEED_SCHEMA_VERSION) {
      await migrateLocalCatalog(db, seedItems, nowIso);
      await db.put('meta', SEED_SCHEMA_VERSION, 'seedSchemaVersion');
    }
    const seededAt = await db.get('meta', 'seededAt');
    if (typeof seededAt !== 'string') await db.put('meta', nowIso, 'seededAt');
    return false;
  }
  const { puts } = mergeSeedIntoLocal([], seedItems, nowIso);
  const tx = db.transaction(['items', 'meta', 'orders', 'ledger', 'stockTargets'], 'readwrite');
  const itemStore = tx.objectStore('items');
  const ordersStore = tx.objectStore('orders');
  const ledgerStore = tx.objectStore('ledger');
  const targetsStore = tx.objectStore('stockTargets');

  // Data v0.2 yang belum pernah punya katalog seed di perangkat ini pun tetap
  // dibersihkan rujukan item lamanya.
  const [orders, ledger, stockTargets] = await Promise.all([
    ordersStore.getAll(),
    ledgerStore.getAll(),
    targetsStore.getAll(),
  ]);
  const remapped = applyLegacyItemRemap({ orders, ledger, stockTargets }).data;
  for (const order of remapped.orders) void ordersStore.put(order);
  for (const entry of remapped.ledger) void ledgerStore.put(entry);
  for (const target of remapped.stockTargets) void targetsStore.put(target);
  for (const item of puts) void itemStore.put(item);
  void tx.objectStore('meta').put(nowIso, 'seededAt');
  void tx.objectStore('meta').put(SEED_SCHEMA_VERSION, 'seedSchemaVersion');
  await tx.done;
  return true;
}

async function migrateLocalCatalog(db: ToramDb, seedItems: readonly SeedItem[], nowIso: string): Promise<void> {
  const tx = db.transaction(['items', 'orders', 'ledger', 'stockTargets', 'meta'], 'readwrite');
  const itemsStore = tx.objectStore('items');
  const ordersStore = tx.objectStore('orders');
  const ledgerStore = tx.objectStore('ledger');
  const targetsStore = tx.objectStore('stockTargets');

  const [items, orders, ledger, stockTargets] = await Promise.all([
    itemsStore.getAll(),
    ordersStore.getAll(),
    ledgerStore.getAll(),
    targetsStore.getAll(),
  ]);

  const remapped = applyLegacyItemRemap({ orders, ledger, stockTargets }).data;
  for (const order of remapped.orders) void ordersStore.put(order);
  for (const entry of remapped.ledger) void ledgerStore.put(entry);
  for (const target of remapped.stockTargets) void targetsStore.put(target);

  const merged = mergeSeedIntoLocal(items, seedItems, nowIso);
  const seedIds = new Set(seedItems.map((i) => i.id));
  const referenced = new Set<number>();
  for (const o of remapped.orders) referenced.add(o.itemId);
  for (const e of remapped.ledger) referenced.add(e.itemId);
  for (const t of remapped.stockTargets) referenced.add(t.itemId);

  // Buang item seed lama yang tidak ada lagi di seed v0.4 dan tidak dipakai data.
  for (const item of items) {
    if (item.origin === 'seed' && !seedIds.has(item.id) && !referenced.has(item.id)) {
      void itemsStore.delete(item.id);
    }
  }
  for (const item of merged.puts) void itemsStore.put(item);
  await tx.done;
}

function parseSettings(raw: unknown): Settings {
  const parsed = settingsSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  return { ...DEFAULT_SETTINGS };
}

function parseHeld(raw: unknown): HeldLegacy | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<HeldLegacy>;
  if (!Array.isArray(candidate.items) || candidate.items.length === 0) return null;
  return {
    items: candidate.items,
    orders: Array.isArray(candidate.orders) ? candidate.orders : [],
    allocations: Array.isArray(candidate.allocations) ? candidate.allocations : [],
    ledger: Array.isArray(candidate.ledger) ? candidate.ledger : [],
    stockTargets: Array.isArray(candidate.stockTargets) ? candidate.stockTargets : [],
  };
}

export async function loadSnapshot(db: ToramDb): Promise<AppSnapshot> {
  const tx = db.transaction(
    ['meta', 'accounts', 'customers', 'orders', 'allocations', 'ledger', 'stockTargets', 'items', 'outbox'],
    'readonly',
  );
  const meta = tx.objectStore('meta');
  const [
    accounts,
    customers,
    orders,
    allocations,
    ledger,
    stockTargets,
    items,
    outbox,
    settingsRaw,
    cursorRaw,
    deviceRaw,
    seededRaw,
    conflictsRaw,
    heldRaw,
    lastSyncRaw,
  ] = await Promise.all([
    tx.objectStore('accounts').getAll(),
    tx.objectStore('customers').getAll(),
    tx.objectStore('orders').getAll(),
    tx.objectStore('allocations').getAll(),
    tx.objectStore('ledger').getAll(),
    tx.objectStore('stockTargets').getAll(),
    tx.objectStore('items').getAll(),
    tx.objectStore('outbox').getAll(),
    meta.get('settings'),
    meta.get('catalogCursor'),
    meta.get('deviceId'),
    meta.get('seededAt'),
    meta.get('conflicts'),
    meta.get('heldLegacy'),
    meta.get('lastSyncAt'),
  ]);
  await tx.done;

  let deviceId = typeof deviceRaw === 'string' && deviceRaw.length >= 8 ? deviceRaw : null;
  if (!deviceId) {
    deviceId = newId();
    await db.put('meta', deviceId, 'deviceId');
  }

  return {
    accounts,
    customers,
    orders,
    allocations,
    ledger,
    stockTargets,
    items,
    settings: parseSettings(settingsRaw),
    outbox: Array.isArray(outbox) ? outbox.sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : [],
    conflicts: Array.isArray(conflictsRaw) ? (conflictsRaw as SyncConflict[]) : [],
    heldLegacy: parseHeld(heldRaw),
    catalogCursor: typeof cursorRaw === 'number' && Number.isFinite(cursorRaw) && cursorRaw >= 0 ? cursorRaw : 0,
    deviceId,
    seededAt: typeof seededRaw === 'string' ? seededRaw : null,
    lastSyncAt: typeof lastSyncRaw === 'string' ? lastSyncRaw : null,
  };
}

/* ------------------------------------------------------------------ */
/* Mutasi data pengguna                                                */
/* ------------------------------------------------------------------ */

export async function saveSettings(db: ToramDb, settings: Settings): Promise<void> {
  await db.put('meta', settings, 'settings');
}

export async function putAccount(db: ToramDb, account: Account): Promise<void> {
  await db.put('accounts', account);
}

export async function putCustomer(db: ToramDb, customer: Customer): Promise<void> {
  await db.put('customers', customer);
}

/** Simpan pesanan beserta seluruh alokasinya dalam satu transaksi. */
export async function putOrderWithAllocations(
  db: ToramDb,
  order: Order,
  allocations: readonly Allocation[],
): Promise<void> {
  const tx = db.transaction(['orders', 'allocations'], 'readwrite');
  const allocStore = tx.objectStore('allocations');
  await tx.objectStore('orders').put(order);
  const existingKeys = await allocStore.index('by-order').getAllKeys(order.id);
  await Promise.all([
    ...existingKeys.map((key) => allocStore.delete(key)),
    ...allocations.map((allocation) => allocStore.put(allocation)),
  ]);
  await tx.done;
}

export async function putAllocationsForOrder(
  db: ToramDb,
  orderId: string,
  allocations: readonly Allocation[],
): Promise<void> {
  const tx = db.transaction('allocations', 'readwrite');
  const store = tx.objectStore('allocations');
  const existingKeys = await store.index('by-order').getAllKeys(orderId);
  await Promise.all([
    ...existingKeys.map((key) => store.delete(key)),
    ...allocations.map((allocation) => store.put(allocation)),
  ]);
  await tx.done;
}

export async function appendLedgerEntry(db: ToramDb, entry: LedgerEntry): Promise<void> {
  await db.put('ledger', entry);
}

export async function putStockTarget(db: ToramDb, target: StockTarget): Promise<void> {
  await db.put('stockTargets', target);
}

export async function deleteStockTarget(db: ToramDb, id: string): Promise<void> {
  await db.delete('stockTargets', id);
}

export async function putItem(db: ToramDb, item: LocalItem): Promise<void> {
  await db.put('items', item);
}

export async function saveMeta(db: ToramDb, key: string, value: unknown): Promise<void> {
  await db.put('meta', value, key);
}

/* ------------------------------------------------------------------ */
/* Antrean sinkronisasi (outbox)                                       */
/* ------------------------------------------------------------------ */

function stripMutation(entry: OutboxMutation): SyncMutation {
  const mutation: SyncMutation = {
    id: entry.id,
    collection: entry.collection,
    entityId: entry.entityId,
    op: entry.op,
  };
  if (entry.data !== undefined) mutation.data = entry.data;
  if (entry.baseVersion !== undefined) mutation.baseVersion = entry.baseVersion;
  return mutation;
}

export function toSyncMutations(outbox: readonly OutboxMutation[]): SyncMutation[] {
  return outbox.map(stripMutation);
}

/**
 * Tambahkan mutasi ke antrean lokal. Upsert untuk entitas yang sama digabung
 * (data terbaru menang, `baseVersion` awal dipertahankan) agar perubahan
 * beruntun sebelum sinkron tidak menghasilkan konflik palsu.
 * `inFlight` berisi id mutasi yang sedang dikirim dan tidak boleh diubah.
 */
export async function enqueueOutbox(
  db: ToramDb,
  mutation: SyncMutation,
  inFlight: ReadonlySet<string> = new Set(),
): Promise<OutboxMutation[]> {
  const tx = db.transaction('outbox', 'readwrite');
  const store = tx.objectStore('outbox');
  const all = (await store.getAll()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const created = new Date().toISOString();
  const sameEntity = all.filter(
    (e) => e.collection === mutation.collection && e.entityId === mutation.entityId && !inFlight.has(e.id),
  );
  const removable = sameEntity.filter((e) => !(e.op === 'upsert' && mutation.op === 'upsert' && e.id === sameEntity[0]?.id));

  let next: OutboxMutation;
  if (mutation.op === 'upsert') {
    const existing = sameEntity.find((e) => e.op === 'upsert');
    if (existing) {
      next = {
        ...existing,
        op: 'upsert',
        data: mutation.data,
        baseVersion: existing.baseVersion ?? mutation.baseVersion,
      };
      for (const e of removable) void store.delete(e.id);
    } else {
      // Upsert setelah delete yang belum terkirim: cukup ganti delete dengan upsert.
      for (const e of removable) void store.delete(e.id);
      next = { ...mutation, createdAt: created };
    }
  } else {
    // Delete setelah upsert yang belum terkirim: cukup satu delete.
    for (const e of removable) void store.delete(e.id);
    next = { id: newId(), collection: mutation.collection, entityId: mutation.entityId, op: 'delete', createdAt: created };
  }
  void store.put(next);
  await tx.done;

  const byId = new Map(all.map((e) => [e.id, e]));
  for (const id of removable.map((e) => e.id)) byId.delete(id);
  byId.set(next.id, next);
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function removeOutbox(db: ToramDb, ids: readonly string[]): Promise<OutboxMutation[]> {
  if (ids.length === 0) return (await db.getAll('outbox')).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const tx = db.transaction('outbox', 'readwrite');
  const store = tx.objectStore('outbox');
  for (const id of ids) void store.delete(id);
  const rest = await store.getAll();
  await tx.done;
  return rest.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function saveConflicts(db: ToramDb, conflicts: readonly SyncConflict[]): Promise<void> {
  await db.put('meta', conflicts, 'conflicts');
}

export async function saveHeldLegacy(db: ToramDb, held: HeldLegacy | null): Promise<void> {
  if (held && held.items.length > 0) await db.put('meta', held, 'heldLegacy');
  else await db.delete('meta', 'heldLegacy');
}

/* ------------------------------------------------------------------ */
/* Sinkronisasi katalog                                                */
/* ------------------------------------------------------------------ */

export interface CatalogSyncApplied {
  orders: Order[];
  ledger: LedgerEntry[];
  stockTargets: StockTarget[];
  cursor: number;
}

/**
 * Terapkan rencana sinkronisasi katalog: simpan item baru/diperbarui, hapus
 * item pribadi yang di-upgrade, alihkan referensi item, dan majukan cursor —
 * semuanya atomik dalam satu transaksi.
 */
export async function applyCatalogSync(db: ToramDb, plan: CatalogSyncPlan): Promise<CatalogSyncApplied> {
  const tx = db.transaction(['items', 'orders', 'ledger', 'stockTargets', 'allocations', 'meta'], 'readwrite');
  const itemsStore = tx.objectStore('items');
  const ordersStore = tx.objectStore('orders');
  const ledgerStore = tx.objectStore('ledger');
  const targetsStore = tx.objectStore('stockTargets');

  for (const item of plan.puts) void itemsStore.put(item);
  for (const id of plan.deleteItemIds) void itemsStore.delete(id);
  await itemsStore.count();

  const [orders, ledger, stockTargets, allocations] = await Promise.all([
    ordersStore.getAll(),
    ledgerStore.getAll(),
    targetsStore.getAll(),
    tx.objectStore('allocations').getAll(),
  ]);

  let nextOrders = orders;
  let nextLedger = ledger;
  let nextTargets = stockTargets;
  if (plan.remap.length > 0) {
    const remapped = remapItemReferences(plan.remap, { orders, ledger, stockTargets, allocations });
    nextOrders = remapped.orders as Order[];
    nextLedger = remapped.ledger as LedgerEntry[];
    nextTargets = remapped.stockTargets as StockTarget[];
    for (const order of nextOrders) void ordersStore.put(order);
    for (const entry of nextLedger) void ledgerStore.put(entry);
    for (const target of nextTargets) void targetsStore.put(target);
  }
  void tx.objectStore('meta').put(plan.cursor, 'catalogCursor');
  await tx.done;

  return { orders: nextOrders, ledger: nextLedger, stockTargets: nextTargets, cursor: plan.cursor };
}

/* ------------------------------------------------------------------ */
/* Ganti data pengguna (hasil sinkronisasi server / logout)            */
/* ------------------------------------------------------------------ */

export async function replaceUserCollections(db: ToramDb, data: Omit<AppDataCollections, 'settings'>): Promise<void> {
  const tx = db.transaction(['accounts', 'customers', 'orders', 'allocations', 'ledger', 'stockTargets'], 'readwrite');
  const names = ['accounts', 'customers', 'orders', 'allocations', 'ledger', 'stockTargets'] as const;
  await Promise.all(names.map((name) => tx.objectStore(name).clear()));
  for (const account of data.accounts) void tx.objectStore('accounts').put(account);
  for (const customer of data.customers) void tx.objectStore('customers').put(customer);
  for (const order of data.orders) void tx.objectStore('orders').put(order);
  for (const allocation of data.allocations) void tx.objectStore('allocations').put(allocation);
  for (const entry of data.ledger) void tx.objectStore('ledger').put(entry);
  for (const target of data.stockTargets) void tx.objectStore('stockTargets').put(target);
  await tx.done;
}

/** Hapus seluruh data pengguna di perangkat (tetap simpan katalog, bahasa, deviceId). */
export async function clearUserData(db: ToramDb): Promise<void> {
  const tx = db.transaction(
    ['accounts', 'customers', 'orders', 'allocations', 'ledger', 'stockTargets', 'outbox', 'meta'],
    'readwrite',
  );
  const names = ['accounts', 'customers', 'orders', 'allocations', 'ledger', 'stockTargets', 'outbox'] as const;
  await Promise.all(names.map((name) => tx.objectStore(name).clear()));
  await Promise.all([
    tx.objectStore('meta').delete('heldLegacy'),
    tx.objectStore('meta').delete('conflicts'),
    tx.objectStore('meta').delete('lastSyncAt'),
    tx.objectStore('meta').delete('ownerUserId'),
  ]);
  await tx.done;
}

export async function loadMeta<T>(db: ToramDb, key: string): Promise<T | undefined> {
  return (await db.get('meta', key)) as T | undefined;
}

/* ------------------------------------------------------------------ */
/* Impor cadangan (termasuk migrasi item pribadi v0.2)                 */
/* ------------------------------------------------------------------ */

const EMPTY_COLLECTIONS: AppDataCollections = {
  accounts: [],
  customers: [],
  orders: [],
  allocations: [],
  ledger: [],
  stockTargets: [],
  settings: { ...DEFAULT_SETTINGS },
};

/**
 * Ganti seluruh data pengguna dengan isi cadangan. Item pribadi lama
 * (id negatif / origin private) TIDAK dimasukkan ke katalog: item tersebut
 * diubah menjadi daftar usulan tertahan (`heldLegacy.items`), dan semua
 * pesanan/ledger/target stok yang memakainya ditahan sampai pengguna memilih
 * item pengganti atau usulannya disetujui.
 */
export async function importBackupData(
  db: ToramDb,
  backup: BackupV1,
  seedItems: readonly SeedItem[],
  nowIso: string,
): Promise<{ held: HeldLegacy | null }> {
  const backupItems = backup.data.items;
  const privateItems = backupItems.filter((i) => i.origin === 'private' || i.id < 0);
  const publicBackupItems = backupItems.filter((i) => i.origin !== 'private' && i.id >= 0);

  const remapped = applyLegacyItemRemap({
    orders: backup.data.orders,
    ledger: backup.data.ledger,
    stockTargets: backup.data.stockTargets,
  }).data;
  const orders = remapped.orders as Order[];
  const ledger = remapped.ledger as LedgerEntry[];
  const stockTargets = remapped.stockTargets as StockTarget[];
  const { allocations } = backup.data;

  // Kumpulkan semua id item negatif yang dipakai, termasuk yang definisinya hilang.
  const privateById = new Map<number, LocalItem>(privateItems.map((i) => [i.id, i]));
  const negativeIds = new Set<number>(privateItems.map((i) => i.id));
  for (const o of orders) if (o.itemId < 0) negativeIds.add(o.itemId);
  for (const e of ledger) if (e.itemId < 0) negativeIds.add(e.itemId);
  for (const t of stockTargets) if (t.itemId < 0) negativeIds.add(t.itemId);

  const heldOrderIds = new Set(orders.filter((o) => o.itemId < 0).map((o) => o.id));
  // Tutup transitif: entri pembalik dari entri yang ditahan juga ditahan.
  const heldLedgerIds = new Set(
    ledger.filter((e) => e.itemId < 0 || (e.orderId !== null && heldOrderIds.has(e.orderId))).map((e) => e.id),
  );
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of ledger) {
      if (!heldLedgerIds.has(e.id) && e.reversesId && heldLedgerIds.has(e.reversesId)) {
        heldLedgerIds.add(e.id);
        changed = true;
      }
    }
  }

  const heldOrders = orders.filter((o) => heldOrderIds.has(o.id));
  const heldLedger = ledger.filter((e) => heldLedgerIds.has(e.id));
  const heldTargets = stockTargets.filter((t) => t.itemId < 0);
  const heldTargetIds = new Set(heldTargets.map((t) => t.id));
  const heldAllocations = allocations.filter((a) => heldOrderIds.has(a.orderId));

  const heldItemList: HeldLegacyItem[] = [...negativeIds].map((localId) => {
    const item = privateById.get(localId);
    return {
      localId,
      name: item?.name ?? `Item lama #${localId}`,
      nameId: item?.nameId ?? null,
      type: item?.type ?? 'Unknown',
      stackSize: item?.stackSize ?? null,
      processMaterial: item?.processMaterial ?? null,
      processPoint: item?.processPoint ?? null,
      sellPrice: item?.sellPrice ?? null,
      sources: item?.sources ?? [],
      submissionId: null,
      status: 'belum_diusulkan',
    };
  });

  const active: AppDataCollections = {
    accounts: backup.data.accounts,
    customers: backup.data.customers,
    orders: orders.filter((o) => !heldOrderIds.has(o.id)),
    allocations: allocations.filter((a) => !heldAllocations.some((h) => h.id === a.id)),
    ledger: ledger.filter((e) => !heldLedgerIds.has(e.id)),
    stockTargets: stockTargets.filter((t) => !heldTargetIds.has(t.id)),
    settings: backup.data.settings,
  };

  const tx = db.transaction(
    ['meta', 'accounts', 'customers', 'orders', 'allocations', 'ledger', 'stockTargets', 'items', 'outbox'],
    'readwrite',
  );
  const itemsStore = tx.objectStore('items');
  const currentItems = await itemsStore.getAll();
  const mergedItems = mergeBackupItems(currentItems, seedItems, publicBackupItems, nowIso);

  // Item pribadi yang masih tersisa di katalog perangkat juga diubah jadi usulan tertahan.
  for (const item of [...currentItems, ...mergedItems]) {
    if ((item.origin === 'private' || item.id < 0) && !negativeIds.has(item.id)) {
      negativeIds.add(item.id);
      heldItemList.push({
        localId: item.id,
        name: item.name,
        nameId: item.nameId ?? null,
        type: item.type,
        stackSize: item.stackSize,
        processMaterial: item.processMaterial,
        processPoint: item.processPoint,
        sellPrice: item.sellPrice,
        sources: item.sources,
        submissionId: null,
        status: 'belum_diusulkan',
      });
    }
  }

  const clearStores = ['accounts', 'customers', 'orders', 'allocations', 'ledger', 'stockTargets', 'items', 'outbox'] as const;
  await Promise.all(clearStores.map((name) => tx.objectStore(name).clear()));

  for (const account of active.accounts) void tx.objectStore('accounts').put(account);
  for (const customer of active.customers) void tx.objectStore('customers').put(customer);
  for (const order of active.orders) void tx.objectStore('orders').put(order);
  for (const allocation of active.allocations) void tx.objectStore('allocations').put(allocation);
  for (const entry of active.ledger) void tx.objectStore('ledger').put(entry);
  for (const target of active.stockTargets) void tx.objectStore('stockTargets').put(target);
  for (const item of mergedItems) {
    if (item.origin === 'private' || item.id < 0) continue;
    void itemsStore.put(item);
  }

  const held: HeldLegacy | null =
    heldItemList.length > 0 || heldOrders.length > 0 || heldLedger.length > 0 || heldTargets.length > 0
      ? {
          items: heldItemList,
          orders: heldOrders,
          allocations: heldAllocations,
          ledger: heldLedger,
          stockTargets: heldTargets,
        }
      : null;

  const meta = tx.objectStore('meta');
  void meta.put(active.settings, 'settings');
  void meta.put(0, 'catalogCursor');
  void meta.put([], 'conflicts');
  void meta.delete('lastSyncAt');
  if (held) void meta.put(held, 'heldLegacy');
  else void meta.delete('heldLegacy');
  await tx.done;

  return { held };
}

export { EMPTY_COLLECTIONS };
