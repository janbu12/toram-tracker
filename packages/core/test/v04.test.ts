import { describe, expect, it } from 'vitest';
import {
  COMMUNITY_ITEM_ID_FLOOR,
  DEFAULT_GAME_SETTINGS,
  DEFAULT_SETTINGS,
  LEGACY_ITEM_ID_REMAP,
  PRESENCE_WINDOW_MS,
  adminApproveSchema,
  adminItemPatchSchema,
  announcementInputSchema,
  applyLegacyItemRemap,
  browseItems,
  effectiveStackSize,
  findSimilarItems,
  gameSettingsPatchSchema,
  gameSettingsSchema,
  isItemActive,
  itemAltName,
  itemDisplayName,
  legacyItemRemapList,
  normalizeSeedItems,
  proposedItemFieldsSchema,
  searchItems,
  sortItems,
  submissionCreateSchema,
  syncRequestSchema,
} from '../src/index.js';
import { contextOf, derive, makeAccount, makeCustomer, makeItem, makeOrder, makeWorld, record, wib } from './helpers.js';

const T0 = wib(2026, 12, 25, 10, 0);

const items = [
  {
    id: 4026,
    name: 'Book of Dancer',
    nameId: 'Buku Penari',
    type: 'Book',
    stackSize: 10,
    processMaterial: null,
    processPoint: null,
    sellPrice: 100,
    sources: [],
    origin: 'seed' as const,
    submissionId: null,
    active: true,
  },
  {
    id: 3200,
    name: 'Mysterious Slate',
    nameId: null,
    type: 'Material',
    stackSize: null,
    processMaterial: null,
    processPoint: null,
    sellPrice: 5,
    sources: [],
    origin: 'seed' as const,
    submissionId: null,
    active: true,
  },
  {
    id: 3_000_001,
    name: 'Book of Dancer (Komunitas)',
    nameId: 'Buku Penari Komunitas',
    type: 'Book',
    stackSize: null,
    processMaterial: null,
    processPoint: null,
    sellPrice: 0,
    sources: [],
    origin: 'community' as const,
    submissionId: 'sub-1',
    active: false,
  },
];

describe('dual-language (PRD v0.4)', () => {
  it('menampilkan nama Indonesia bila tersedia, jika tidak jatuh ke nama Inggris', () => {
    expect(itemDisplayName(items[0]!, 'id')).toBe('Buku Penari');
    expect(itemDisplayName(items[0]!, 'en')).toBe('Book of Dancer');
    expect(itemDisplayName(items[1]!, 'id')).toBe('Mysterious Slate');
    expect(itemAltName(items[0]!, 'id')).toBe('Book of Dancer');
    expect(itemAltName(items[1]!, 'id')).toBeNull();
    expect(itemAltName(items[0]!, 'en')).toBe('Buku Penari');
    expect(itemDisplayName({ name: 'Only English', nameId: '  ' }, 'id')).toBe('Only English');
  });

  it('pencarian "Buku Penari" maupun "Book of Dancer" menemukan item yang sama', () => {
    const viaId = searchItems(items, 'Buku Penari', 20, 'id');
    const viaEn = searchItems(items, 'Book of Dancer', 20, 'en');
    expect(viaId.map((i) => i.id)).toContain(4026);
    expect(viaEn.map((i) => i.id)).toContain(4026);
    expect(searchItems(items, 'penari', 20, 'en').map((i) => i.id)).toContain(4026);
    expect(browseItems(items, 'Book of Dancer', { language: 'id' }).map((i) => i.id)).toContain(4026);
    // Item nonaktif tidak ditawarkan untuk catatan baru.
    expect(searchItems(items, 'Book of Dancer', 20, 'id').map((i) => i.id)).not.toContain(3_000_001);
    expect(isItemActive(items[0]!)).toBe(true);
    expect(isItemActive(items[2]!)).toBe(false);
    expect(isItemActive({})).toBe(true);
  });

  it('mengurutkan katalog berdasarkan nama yang ditampilkan atau ID', () => {
    expect(sortItems(items, 'name-asc', 'id').map((item) => item.id)).toEqual([4026, 3_000_001, 3200]);
    expect(sortItems(items, 'id-desc').map((item) => item.id)).toEqual([3_000_001, 4026, 3200]);
  });

  it('findSimilarItems mencocokkan nama di kedua bahasa', () => {
    expect(findSimilarItems(items, 'Buku Penari').map((i) => i.id)).toContain(4026);
    expect(findSimilarItems(items, 'book of dancer').map((i) => i.id)).toContain(4026);
    expect(findSimilarItems(items, 'zzz').length).toBe(0);
  });
});

describe('ukuran stack per pesanan', () => {
  it('effectiveStackSize: isian pesanan menang atas item', () => {
    expect(effectiveStackSize({ stackSize: 99 }, null)).toBe(99);
    expect(effectiveStackSize({ stackSize: 99 }, { stackSize: 50 })).toBe(50);
    expect(effectiveStackSize({ stackSize: null }, { stackSize: 50 })).toBe(50);
    expect(effectiveStackSize({ stackSize: null }, { stackSize: null })).toBeNull();
    expect(effectiveStackSize(undefined, undefined)).toBeNull();
    expect(effectiveStackSize({ stackSize: 99 }, { stackSize: undefined })).toBe(99);
  });

  it('tanpa ukuran stack di item maupun pesanan, pengiriman ditolak STACK_SIZE_REQUIRED', () => {
    const item = makeItem({ id: 2001, name: 'Mysterious Slate', stackSize: null });
    const farmer = makeAccount({ id: 'acc-farm', role: 'farming' });
    const customer = makeCustomer({ id: 'cust-1' });
    const order = makeOrder({ id: 'order-1', customerId: 'cust-1', itemId: 2001, quantityUnits: 100 });
    const world = makeWorld({ accounts: [farmer], customers: [customer], orders: [order], items: [item] });
    // Farming tanpa order tidak butuh ukuran stack; pengiriman untuk order tanpa stack ditolak.
    record(world, { kind: 'farming', itemId: 2001, accountId: 'acc-farm', orderId: null, units: 100 }, { now: T0 });
    const failed = record(
      world,
      { kind: 'delivery', itemId: 2001, fromAccountId: 'acc-farm', orderId: 'order-1', units: 10, method: 'gift' },
      { now: T0 + 1000, expectFailure: true },
    );
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.errors[0]!.code).toBe('STACK_SIZE_REQUIRED');
  });

  it('ukuran stack khusus pesanan dipakai untuk kiriman tanpa mengubah item', () => {
    const item = makeItem({ id: 2001, name: 'Mysterious Slate', stackSize: null });
    const farmer = makeAccount({ id: 'acc-farm', role: 'farming' });
    const customer = makeCustomer({ id: 'cust-1' });
    const order = makeOrder({
      id: 'order-1',
      customerId: 'cust-1',
      itemId: 2001,
      quantityUnits: 98,
      stackSize: 49,
    });
    const world = makeWorld({ accounts: [farmer], customers: [customer], orders: [order], items: [item] });
    record(world, { kind: 'farming', itemId: 2001, accountId: 'acc-farm', orderId: 'order-1', units: 98 }, { now: T0 });
    const delivered = record(
      world,
      { kind: 'delivery', itemId: 2001, fromAccountId: 'acc-farm', orderId: 'order-1', units: 98, method: 'gift' },
      { now: T0 + 1000 },
    );
    expect(delivered.ok).toBe(true);
    if (delivered.ok) expect(delivered.entry.sends).toBe(2);
    expect(item.stackSize).toBeNull();
    const state = derive(world, T0 + 1000);
    expect(state.orders.get('order-1')?.status).toBe('selesai');
    // Pesanan lain untuk item yang sama tetap memakai satuan item (tanpa stack).
    const other = makeOrder({ id: 'order-2', customerId: 'cust-1', itemId: 2001, quantityUnits: 10 });
    const world2 = makeWorld({ items: [makeItem({ id: 2001, stackSize: null })] });
    expect(effectiveStackSize(world2.items[0], other)).toBeNull();
    expect(effectiveStackSize(item, order)).toBe(49);
  });

  it('stackSize kosong pada order memakai stack item yang terisi', () => {
    const item = makeItem({ id: 1001, stackSize: 99 });
    const order = makeOrder({ id: 'order-1', itemId: 1001, stackSize: null });
    expect(effectiveStackSize(item, order)).toBe(99);
    expect(contextOf(makeWorld()).settings.tradeMaxStacksPerTrade).toBe(4);
  });
});

describe('migrasi id item lama', () => {
  it('tabel remap berisi 25 duplikat lama dan menunjuk id baru yang valid', () => {
    const list = legacyItemRemapList();
    expect(list).toHaveLength(25);
    expect(LEGACY_ITEM_ID_REMAP[900001]).toBe(4026);
    expect(LEGACY_ITEM_ID_REMAP[900046]).toBe(1427);
    for (const pair of list) {
      expect(pair.from).toBeGreaterThanOrEqual(900001);
      expect(pair.to).toBeLessThan(3_000_000);
    }
  });

  it('applyLegacyItemRemap memindahkan rujukan pada order, ledger, dan target stok', () => {
    const input = {
      orders: [{ id: 'o1', itemId: 900001 }, { id: 'o2', itemId: 1001 }],
      ledger: [{ id: 'l1', itemId: 900046 }, { id: 'l2', itemId: 900002 }],
      stockTargets: [{ id: 't1', itemId: 900001 }],
      accounts: [{ id: 'a1' }],
    };
    const { data, remapped } = applyLegacyItemRemap(input);
    expect(remapped).toBe(4);
    expect(data.orders.map((o) => o.itemId)).toEqual([4026, 1001]);
    expect(data.ledger.map((l) => l.itemId)).toEqual([1427, 3200]);
    expect(data.stockTargets.map((t) => t.itemId)).toEqual([4026]);
    expect(data.accounts).toEqual([{ id: 'a1' }]);
    // Data tanpa koleksi terkait tidak error.
    expect(applyLegacyItemRemap({ accounts: [] }).remapped).toBe(0);
  });
});

describe('konstanta & kontrak v0.4', () => {
  it('default pengaturan game & preferensi perangkat', () => {
    expect(DEFAULT_GAME_SETTINGS).toEqual({
      giftLimitPerDay: 100,
      giftResetTime: '03:00',
      tradeMaxStacksPerTrade: 4,
      submissionLimitPerDay: 5,
    });
    expect(DEFAULT_SETTINGS).toEqual({ language: 'id' });
    expect(PRESENCE_WINDOW_MS).toBe(3 * 60 * 1000);
    expect(COMMUNITY_ITEM_ID_FLOOR).toBeGreaterThan(2_000_245);
  });

  it('normalisasi seed item baru mengisi nexusId & nameId', () => {
    const [item] = normalizeSeedItems([
      {
        id: 5000,
        name: 'Hello',
        nameId: ' Halo ',
        nexusId: 123,
        type: null,
        stackSize: 0,
        sellPrice: -1,
        sources: [{ monster: 'A', level: 2.9, map: '' }, { monster: null, level: null, map: null }],
      },
    ]);
    expect(item).toMatchObject({
      id: 5000,
      name: 'Hello',
      nameId: 'Halo',
      nexusId: 123,
      type: 'Unknown',
      stackSize: null,
      sellPrice: -1,
      sources: [{ monster: 'A', level: 2, map: null }],
    });
  });

  it('submissionCreateSchema: usulan baru default & perubahan wajib itemId', () => {
    const baru = submissionCreateSchema.safeParse({ kind: 'baru', name: 'Item Baru', type: 'Material' });
    expect(baru.success).toBe(true);
    if (baru.success) {
      expect(baru.data).toMatchObject({ nameId: null, stackSize: null, processMaterial: null, processPoint: null, sellPrice: null, sources: [] });
    }
    const tanpaItem = submissionCreateSchema.safeParse({ kind: 'perubahan', name: 'Item Lama', type: 'Material' });
    expect(tanpaItem.success).toBe(false);
    const denganItem = submissionCreateSchema.safeParse({ kind: 'perubahan', itemId: 10, name: 'Item Lama', type: 'Material' });
    expect(denganItem.success).toBe(true);
    const namaPendek = submissionCreateSchema.safeParse({ kind: 'baru', name: 'A', type: 'Material' });
    expect(namaPendek.success).toBe(false);
    // Tanpa captcha: tidak ada field captcha yang diminta.
    expect(submissionCreateSchema.safeParse({ kind: 'baru', name: 'Item Baru', type: 'Material', captcha: 'x' }).success).toBe(true);
  });

  it('submissionCreateSchema menerima object key R2 dan menolak pengiriman bukti ganda', () => {
    const r2Proof = submissionCreateSchema.safeParse({
      kind: 'baru',
      name: 'Item Baru',
      type: 'Material',
      proofImageKey: 'user-123/submission-proof/uuid-bukti.png',
    });
    expect(r2Proof.success).toBe(true);
    expect(
      submissionCreateSchema.safeParse({
        kind: 'baru',
        name: 'Item Baru',
        type: 'Material',
        proofImage: 'data:image/png;base64,AAAA',
        proofImageKey: 'user-123/submission-proof/uuid-bukti.png',
      }).success,
    ).toBe(false);
  });

  it('schema admin: patch item boleh mengubah active; approve mendukung fields & force', () => {
    expect(adminItemPatchSchema.safeParse({ active: false }).success).toBe(true);
    expect(adminItemPatchSchema.safeParse({}).success).toBe(false);
    expect(adminApproveSchema.safeParse({}).success).toBe(true);
    expect(adminApproveSchema.safeParse({ force: true, fields: { stackSize: 20 } }).success).toBe(true);
    expect(adminApproveSchema.safeParse({ fields: {} }).success).toBe(false);
  });

  it('proposedItemFieldsSchema mentoleransi null dan mengosongkan field', () => {
    const parsed = proposedItemFieldsSchema.safeParse({
      name: ' Item ',
      nameId: '  ',
      type: ' Material ',
      stackSize: null,
      processMaterial: '',
      processPoint: null,
      sellPrice: -1,
      sources: [{ monster: ' A ', level: null, map: null }],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({
        name: 'Item',
        nameId: null,
        type: 'Material',
        stackSize: null,
        processMaterial: null,
        processPoint: null,
        sellPrice: -1,
        sources: [{ monster: 'A', level: null, map: null }],
      });
    }
  });

  it('pengaturan game: batas bawah/atas dan jam reset HH:MM', () => {
    expect(gameSettingsSchema.safeParse(DEFAULT_GAME_SETTINGS).success).toBe(true);
    expect(gameSettingsPatchSchema.safeParse({ giftLimitPerDay: 0 }).success).toBe(false);
    expect(gameSettingsPatchSchema.safeParse({ giftResetTime: '3:00' }).success).toBe(false);
    expect(gameSettingsPatchSchema.safeParse({ giftResetTime: '03:00' }).success).toBe(true);
  });

  it('announcementInputSchema: expiresAt opsional dan aktif default', () => {
    const parsed = announcementInputSchema.safeParse({ message: ' Halo ' });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data).toEqual({ message: 'Halo' });
    expect(announcementInputSchema.safeParse({ message: 'Halo', expiresAt: null }).success).toBe(true);
    expect(announcementInputSchema.safeParse({ message: 'Halo', expiresAt: 'bukan tanggal' }).success).toBe(false);
    expect(announcementInputSchema.safeParse({ message: '' }).success).toBe(false);
  });

  it('syncRequestSchema: mutations default array kosong & mergeGuest opsional', () => {
    const parsed = syncRequestSchema.safeParse({ mergeGuest: true });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data).toEqual({ mutations: [], mergeGuest: true });
    const bad = syncRequestSchema.safeParse({ mutations: [{ id: 'x', collection: 'orders', entityId: 'e', op: 'upsert' }] });
    expect(bad.success).toBe(false);
  });
});
