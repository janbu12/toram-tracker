import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { DEFAULT_GAME_SETTINGS, createBackup, legacyItemRemapList, planCatalogSync } from '@toram/core';
import type { LedgerEntry, LocalItem, SeedItem } from '@toram/core';
import {
  appendLedgerEntry,
  applyCatalogSync,
  clearUserData,
  enqueueOutbox,
  ensureSeeded,
  importBackupData,
  loadSnapshot,
  openAppDb,
  putAccount,
  putCustomer,
  putItem,
  putOrderWithAllocations,
  putStockTarget,
  removeOutbox,
} from './repository.js';
import type { ToramDb } from './repository.js';
import {
  makeAccount,
  makeCatalogItem,
  makeCustomer,
  makeLedgerEntry,
  makeLocalItem,
  makeOrder,
  makeSeedItem,
  makeSettings,
  makeStockTarget,
} from '../../test/fixtures.js';

/** Database IndexedDB baru yang terisolasi untuk setiap pengujian. */
function freshDb(): Promise<ToramDb> {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  return openAppDb();
}

describe('ensureSeeded & loadSnapshot', () => {
  it('mengisi seed sekali dan tidak menimpa ukuran stack lokal', async () => {
    const db = await freshDb();
    const seed = [
      makeSeedItem({ id: 1, name: 'Bulu Serigala', nameId: 'Bulu Serigala ID' }),
      makeSeedItem({ id: 2, name: 'Bilah Kayu', stackSize: null }),
    ];
    const t1 = '2026-12-25T03:00:00.000Z';

    expect(await ensureSeeded(db, seed, t1)).toBe(true);
    let snapshot = await loadSnapshot(db);
    expect(snapshot.items).toHaveLength(2);
    expect(snapshot.seededAt).toBe(t1);
    expect(snapshot.items.find((i) => i.id === 1)).toMatchObject({
      origin: 'seed',
      nameId: 'Bulu Serigala ID',
      stackSize: 99,
      catalogVersion: 0,
      updatedAt: t1,
    });
    expect(snapshot.items.find((i) => i.id === 2)?.stackSize).toBeNull();

    const first = snapshot.items.find((i) => i.id === 1)!;
    await putItem(db, { ...first, stackSize: 50, updatedAt: '2026-12-26T00:00:00.000Z' });

    expect(await ensureSeeded(db, seed, '2026-12-26T03:00:00.000Z')).toBe(false);
    snapshot = await loadSnapshot(db);
    expect(snapshot.items.find((i) => i.id === 1)?.stackSize).toBe(50);
    expect(snapshot.seededAt).toBe(t1);
  });

  it('memigrasikan katalog lokal v0.2: menggabungkan seed baru, mempertahankan stack, dan mengalihkan rujukan item lama', async () => {
    const db = await freshDb();
    const remapEntry = legacyItemRemapList()[0];
    expect(remapEntry).toBeDefined();
    if (!remapEntry) return;

    // Item seed lama (tanpa nameId, versi skema seed lama) dengan stack lokal terisi.
    await putItem(db, makeLocalItem({ id: 1, name: 'Nama Lama', nameId: null, stackSize: 42 }));
    await putItem(db, makeLocalItem({ id: remapEntry.from, name: 'Duplikat Lama', stackSize: 99 }));
    await putCustomer(db, makeCustomer({ id: 'cust-1', nameIGN: 'Budi' }));
    await putOrderWithAllocations(
      db,
      makeOrder({ id: 'order-1', customerId: 'cust-1', itemId: remapEntry.from }),
      [],
    );
    await appendLedgerEntry(
      db,
      makeLedgerEntry({ id: 'e-1', kind: 'farming', itemId: remapEntry.from, toAccountId: 'acc-1', units: 99 }),
    );
    await putStockTarget(db, makeStockTarget({ id: 't-1', itemId: remapEntry.from }));

    const seed: SeedItem[] = [
      makeSeedItem({ id: 1, name: 'Nama Baru', nameId: 'Nama Baru ID', stackSize: 99 }),
      makeSeedItem({ id: remapEntry.to, name: 'Pengganti', stackSize: 10 }),
    ];

    expect(await ensureSeeded(db, seed, '2026-12-25T04:00:00.000Z')).toBe(false);
    const snapshot = await loadSnapshot(db);

    const byId = new Map(snapshot.items.map((i) => [i.id, i]));
    // Metadata seed diperbarui, tetapi stack lokal (42) dipertahankan.
    expect(byId.get(1)).toMatchObject({ name: 'Nama Baru', nameId: 'Nama Baru ID', stackSize: 42 });
    // Item seed lama yang sudah tidak ada dan tidak dipakai data dibuang; item duplikat lama terhapus.
    expect(byId.has(remapEntry.from)).toBe(false);
    expect(byId.get(remapEntry.to)).toMatchObject({ name: 'Pengganti', stackSize: 10 });
    // Rujukan item lama dialihkan ke item pengganti.
    expect(snapshot.orders.find((o) => o.id === 'order-1')?.itemId).toBe(remapEntry.to);
    expect(snapshot.ledger.find((e) => e.id === 'e-1')?.itemId).toBe(remapEntry.to);
    expect(snapshot.stockTargets.find((t) => t.id === 't-1')?.itemId).toBe(remapEntry.to);
    expect(snapshot.seededAt).toBe('2026-12-25T04:00:00.000Z');
  });

  it('membuat deviceId yang stabil dan memakai pengaturan bawaan bila belum ada', async () => {
    const db = await freshDb();
    const snapshot = await loadSnapshot(db);
    expect(snapshot.deviceId.length).toBeGreaterThanOrEqual(8);
    expect(snapshot.settings).toEqual({ language: 'id' });
    expect(snapshot.catalogCursor).toBe(0);
    expect(snapshot.accounts).toEqual([]);
    expect(snapshot.outbox).toEqual([]);
    expect(snapshot.conflicts).toEqual([]);
    expect(snapshot.heldLegacy).toBeNull();
    expect(snapshot.seededAt).toBeNull();

    const again = await loadSnapshot(db);
    expect(again.deviceId).toBe(snapshot.deviceId);
  });

  it('mengabaikan pengaturan rusak dan membaca pilihan bahasa yang valid', async () => {
    const db = await freshDb();
    await db.put('meta', { language: 'fr' }, 'settings');
    expect((await loadSnapshot(db)).settings).toEqual({ language: 'id' });

    const custom = makeSettings({ language: 'en' });
    await db.put('meta', custom, 'settings');
    expect((await loadSnapshot(db)).settings).toEqual(custom);
  });
});

describe('outbox', () => {
  it('menggabungkan upsert beruntun untuk entitas yang sama dan mempertahankan baseVersion awal', async () => {
    const db = await freshDb();
    const first = {
      id: 'mutation-0001',
      collection: 'orders' as const,
      entityId: 'order-1',
      op: 'upsert' as const,
      data: { id: 'order-1', version: 1 },
      baseVersion: 1,
    };
    const afterFirst = await enqueueOutbox(db, first);
    expect(afterFirst).toHaveLength(1);

    const second = {
      id: 'mutation-0002',
      collection: 'orders' as const,
      entityId: 'order-1',
      op: 'upsert' as const,
      data: { id: 'order-1', version: 9 },
      baseVersion: 5,
    };
    const afterSecond = await enqueueOutbox(db, second);
    expect(afterSecond).toHaveLength(1);
    expect(afterSecond[0]).toMatchObject({
      id: 'mutation-0001',
      entityId: 'order-1',
      data: { id: 'order-1', version: 9 },
      baseVersion: 1,
    });

    const third = {
      id: 'mutation-0003',
      collection: 'accounts' as const,
      entityId: 'acc-1',
      op: 'upsert' as const,
      data: { id: 'acc-1' },
    };
    const afterThird = await enqueueOutbox(db, third);
    expect(afterThird).toHaveLength(2);

    // Delete menggantikan upsert yang belum terkirim untuk entitas yang sama.
    const deleted = await enqueueOutbox(db, {
      id: 'mutation-0004',
      collection: 'accounts',
      entityId: 'acc-1',
      op: 'delete',
    });
    expect(deleted.filter((m) => m.entityId === 'acc-1')).toHaveLength(1);
    expect(deleted.find((m) => m.entityId === 'acc-1')?.op).toBe('delete');

    const rest = await removeOutbox(db, [afterThird.find((m) => m.entityId === 'order-1')!.id]);
    expect(rest.map((m) => m.entityId)).toEqual(['acc-1']);
  });
});

describe('applyCatalogSync', () => {
  it('menambahkan item komunitas, memperbarui item seed, dan mempertahankan stackSize lokal', async () => {
    const db = await freshDb();
    const seed = makeLocalItem({ id: 1, name: 'Seed Lama', stackSize: 50, catalogVersion: 1 });
    await putItem(db, seed);

    const incomingSeed = makeCatalogItem({
      id: 1,
      name: 'Seed Baru',
      nameId: 'Seed Baru ID',
      origin: 'seed',
      version: 2,
      stackSize: 99,
    });
    const community = makeCatalogItem({
      id: 1_000_001,
      name: 'Bulu Naga',
      nameId: 'Bulu Naga ID',
      version: 2,
      stackSize: 20,
      submissionId: 'sub-1',
    });
    const plan = planCatalogSync([seed], 1, { version: 2, items: [incomingSeed, community] });

    expect(plan.deleteItemIds).toEqual([]);
    expect(plan.remap).toEqual([]);
    expect(plan.puts).toHaveLength(2);
    expect(plan.puts.find((i) => i.id === 1)).toMatchObject({
      name: 'Seed Baru',
      nameId: 'Seed Baru ID',
      stackSize: 50,
      catalogVersion: 2,
      origin: 'seed',
    });

    const applied = await applyCatalogSync(db, plan);
    expect(applied.cursor).toBe(2);
    const snapshot = await loadSnapshot(db);
    expect(snapshot.items).toHaveLength(2);
    expect(snapshot.items.find((i) => i.id === 1)).toMatchObject({
      name: 'Seed Baru',
      stackSize: 50,
      catalogVersion: 2,
    });
    expect(snapshot.items.find((i) => i.id === 1_000_001)).toMatchObject({
      origin: 'community',
      stackSize: 20,
      submissionId: 'sub-1',
      catalogVersion: 2,
    });
    expect(snapshot.catalogCursor).toBe(2);
  });

  it('meng-upgrade item pribadi lama menjadi item komunitas dan mengalihkan semua referensi', async () => {
    const db = await freshDb();
    const seed = makeLocalItem({ id: 1, name: 'Seed Lama', stackSize: null });
    const privateItem = makeLocalItem({
      id: -1,
      name: 'Item Usulan',
      origin: 'private',
      submissionId: 'sub-1',
      stackSize: 50,
    });
    const order = makeOrder({ id: 'order-1', customerId: 'cust-1', itemId: -1 });
    const entry: LedgerEntry = makeLedgerEntry({
      id: 'e-1',
      kind: 'farming',
      itemId: -1,
      toAccountId: 'acc-1',
      units: 50,
    });
    const target = makeStockTarget({ id: 't-1', itemId: -1 });

    await putItem(db, seed);
    await putItem(db, privateItem);
    await putCustomer(db, makeCustomer({ id: 'cust-1', nameIGN: 'Budi' }));
    await putAccount(db, makeAccount({ id: 'acc-1', name: 'Farmer' }));
    await putOrderWithAllocations(db, order, []);
    await appendLedgerEntry(db, entry);
    await putStockTarget(db, target);

    const incoming = makeCatalogItem({
      id: 1_000_001,
      name: 'Item Usulan',
      submissionId: 'sub-1',
      version: 5,
      stackSize: null,
      sources: [{ monster: 'Naga', level: 20, map: 'Gua' }],
    });
    const plan = planCatalogSync([seed, privateItem], 0, { version: 5, items: [incoming] });

    expect(plan.deleteItemIds).toEqual([-1]);
    expect(plan.remap).toEqual([{ from: -1, to: 1_000_001, submissionId: 'sub-1' }]);
    expect(plan.puts.find((i) => i.id === 1_000_001)).toMatchObject({
      origin: 'community',
      stackSize: 50,
      catalogVersion: 5,
      submissionId: 'sub-1',
    });

    await applyCatalogSync(db, plan);
    const snapshot = await loadSnapshot(db);
    expect(snapshot.items.some((i) => i.id === -1)).toBe(false);
    expect(snapshot.items.find((i) => i.id === 1_000_001)).toMatchObject({
      origin: 'community',
      stackSize: 50,
      submissionId: 'sub-1',
      catalogVersion: 5,
    });
    expect(snapshot.orders.find((o) => o.id === 'order-1')?.itemId).toBe(1_000_001);
    expect(snapshot.ledger.find((e) => e.id === 'e-1')?.itemId).toBe(1_000_001);
    expect(snapshot.stockTargets.find((t) => t.id === 't-1')?.itemId).toBe(1_000_001);
    expect(snapshot.catalogCursor).toBe(5);
  });
});

describe('importBackupData', () => {
  it('memulihkan data pengguna, menggabungkan katalog, mereset cursor, dan mempertahankan deviceId', async () => {
    const db = await freshDb();
    const seed: SeedItem[] = [
      makeSeedItem({ id: 1, name: 'Seed Satu' }),
      makeSeedItem({ id: 2, name: 'Seed Dua' }),
      makeSeedItem({ id: 3, name: 'Seed Tiga', stackSize: null }),
    ];
    await ensureSeeded(db, seed, '2026-12-20T00:00:00.000Z');
    await putItem(db, makeLocalItem({ id: 2, name: 'Seed Dua', stackSize: 77 }));
    await putAccount(db, makeAccount({ id: 'acc-lama', name: 'Akun Lama' }));
    await db.put('meta', 9, 'catalogCursor');
    // Outbox & konflik lama dibersihkan saat impor.
    await enqueueOutbox(db, {
      id: 'mutation-lama-1',
      collection: 'accounts',
      entityId: 'acc-lama',
      op: 'upsert',
      data: { id: 'acc-lama' },
    });

    const before = await loadSnapshot(db);
    expect(before.deviceId.length).toBeGreaterThanOrEqual(8);
    expect(before.catalogCursor).toBe(9);

    const backupSettings = makeSettings({ language: 'en' });
    const backupItems: LocalItem[] = [
      makeLocalItem({ id: 1, name: 'Seed Satu', stackSize: 42 }),
      makeLocalItem({
        id: 1_000_001,
        name: 'Item Komunitas',
        origin: 'community',
        submissionId: 'sub-komunitas',
        stackSize: 10,
        catalogVersion: 4,
      }),
    ];
    const backup = createBackup(
      {
        accounts: [makeAccount({ id: 'acc-baru', name: 'Akun Baru' })],
        customers: [makeCustomer({ id: 'cust-baru', nameIGN: 'Sari' })],
        orders: [makeOrder({ id: 'order-baru', customerId: 'cust-baru', itemId: 1_000_001 })],
        allocations: [],
        ledger: [],
        stockTargets: [],
        settings: backupSettings,
      },
      backupItems,
      '1.4.0',
      new Date('2026-12-25T03:00:00.000Z'),
    );

    const result = await importBackupData(db, backup, seed, '2026-12-25T04:00:00.000Z');
    expect(result.held).toBeNull();
    const snapshot = await loadSnapshot(db);

    expect(snapshot.deviceId).toBe(before.deviceId);
    expect(snapshot.seededAt).toBe('2026-12-20T00:00:00.000Z');
    expect(snapshot.accounts.map((a) => a.id)).toEqual(['acc-baru']);
    expect(snapshot.customers.map((c) => c.id)).toEqual(['cust-baru']);
    expect(snapshot.orders.map((o) => o.id)).toEqual(['order-baru']);
    expect(snapshot.ledger).toEqual([]);
    expect(snapshot.outbox).toEqual([]);
    expect(snapshot.conflicts).toEqual([]);
    expect(snapshot.heldLegacy).toBeNull();
    expect(snapshot.settings).toEqual(backupSettings);
    expect(snapshot.catalogCursor).toBe(0);

    const byId = new Map(snapshot.items.map((i) => [i.id, i]));
    expect(snapshot.items).toHaveLength(4);
    // Item seed 1 memakai ukuran stack dari cadangan.
    expect(byId.get(1)?.stackSize).toBe(42);
    // Item seed 2 tidak ada di cadangan: stack lokal saat ini dipertahankan.
    expect(byId.get(2)?.stackSize).toBe(77);
    // Item seed 3 belum ada di perangkat: diambil dari seed bawaan.
    expect(byId.get(3)).toMatchObject({ origin: 'seed', stackSize: null });
    expect(byId.get(1_000_001)).toMatchObject({ origin: 'community', stackSize: 10, catalogVersion: 4 });
  });

  it('mengubah item pribadi lama menjadi usulan tertahan dan menahan data yang memakainya', async () => {
    const db = await freshDb();
    const seed: SeedItem[] = [makeSeedItem({ id: 1, name: 'Seed Satu' })];
    await ensureSeeded(db, seed, '2026-12-20T00:00:00.000Z');

    const backupItems: LocalItem[] = [
      makeLocalItem({ id: 1, name: 'Seed Satu' }),
      makeLocalItem({ id: -1, name: 'Item Pribadi', origin: 'private', stackSize: null }),
    ];
    const backup = createBackup(
      {
        accounts: [makeAccount({ id: 'acc-1', name: 'Farmer' })],
        customers: [makeCustomer({ id: 'cust-1', nameIGN: 'Budi' })],
        orders: [makeOrder({ id: 'order-pribadi', customerId: 'cust-1', itemId: -1 })],
        allocations: [],
        ledger: [
          makeLedgerEntry({ id: 'e-pribadi', kind: 'farming', itemId: -1, toAccountId: 'acc-1', units: 50 }),
          makeLedgerEntry({ id: 'e-seed', kind: 'farming', itemId: 1, toAccountId: 'acc-1', units: 99 }),
        ],
        stockTargets: [makeStockTarget({ id: 't-pribadi', itemId: -1 })],
        settings: makeSettings(),
      },
      backupItems,
      '1.1.0',
      new Date('2026-12-25T03:00:00.000Z'),
    );

    const result = await importBackupData(db, backup, seed, '2026-12-25T04:00:00.000Z');
    const snapshot = await loadSnapshot(db);

    // Item pribadi tidak masuk katalog; ia menjadi daftar tertahan berstatus belum diusulkan.
    expect(snapshot.items.some((i) => i.id === -1)).toBe(false);
    expect(snapshot.heldLegacy).not.toBeNull();
    expect(snapshot.heldLegacy?.items).toHaveLength(1);
    expect(snapshot.heldLegacy?.items[0]).toMatchObject({
      localId: -1,
      name: 'Item Pribadi',
      status: 'belum_diusulkan',
      submissionId: null,
    });
    // Data yang memakai item pribadi ditahan; data item seed tetap aktif.
    expect(snapshot.orders).toEqual([]);
    expect(snapshot.stockTargets).toEqual([]);
    expect(snapshot.ledger.map((e) => e.id)).toEqual(['e-seed']);
    expect(snapshot.heldLegacy?.orders.map((o) => o.id)).toEqual(['order-pribadi']);
    expect(snapshot.heldLegacy?.ledger.map((e) => e.id)).toEqual(['e-pribadi']);
    expect(snapshot.heldLegacy?.stockTargets.map((t) => t.id)).toEqual(['t-pribadi']);
    expect(result.held?.items).toHaveLength(1);
  });
});

describe('clearUserData', () => {
  it('menghapus data pengguna, outbox, dan status tertahan tetapi mempertahankan katalog, bahasa, dan deviceId', async () => {
    const db = await freshDb();
    await db.put('meta', { language: 'en' }, 'settings');
    await putItem(db, makeLocalItem({ id: 1, name: 'Seed' }));
    await putAccount(db, makeAccount({ id: 'acc-1', name: 'Farmer' }));
    await enqueueOutbox(db, {
      id: 'mutation-0001',
      collection: 'accounts',
      entityId: 'acc-1',
      op: 'upsert',
      data: { id: 'acc-1' },
    });
    const before = await loadSnapshot(db);

    await clearUserData(db);
    const after = await loadSnapshot(db);
    expect(after.accounts).toEqual([]);
    expect(after.outbox).toEqual([]);
    expect(after.items.map((i) => i.id)).toEqual([1]);
    expect(after.settings).toEqual({ language: 'en' });
    expect(after.deviceId).toBe(before.deviceId);
    // gameSettings bukan bagian dari snapshot lokal; tidak terpengaruh.
    expect(DEFAULT_GAME_SETTINGS.giftLimitPerDay).toBe(100);
  });
});
