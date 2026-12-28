import { describe, expect, it } from 'vitest';
import {
  browseItems,
  calculateSends,
  createPrivateLocalItem,
  findSimilarItems,
  formatQty,
  formatSourcesSummary,
  isStackKnown,
  mergeBackupItems,
  mergeSeedIntoLocal,
  nextPrivateItemId,
  normalizeSeedItem,
  normalizeSeedItems,
  planCatalogSync,
  remapItemReferences,
  searchItems,
  selectItemsForBackup,
  stkToUnits,
} from '../src/index.js';
import type { CatalogItem, LocalItem, SeedItem } from '../src/index.js';

const NOW = '2026-12-25T03:00:00.000Z';

function seed(overrides: Partial<SeedItem> = {}): SeedItem {
  return {
    id: 10,
    name: 'Bulu Serigala',
    type: 'Material',
    processMaterial: null,
    processPoint: null,
    sellPrice: 10,
    stackSize: null,
    sources: [{ monster: 'Serigala', level: 12, map: 'Hutan' }],
    ...overrides,
  };
}

function local(overrides: Partial<LocalItem> = {}): LocalItem {
  return {
    ...seed(),
    origin: 'seed',
    submissionId: null,
    catalogVersion: 0,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('normalisasi data seed', () => {
  it('menerima field null, sellPrice -1, dan sumber kosong tanpa error', () => {
    const item = normalizeSeedItem({
      id: 900001,
      name: 'Book of Dancer',
      type: 'Unknown',
      processMaterial: null,
      processPoint: null,
      sellPrice: -1,
      stackSize: null,
      sources: [],
    });
    expect(item).toEqual({
      id: 900001,
      name: 'Book of Dancer',
      nameId: null,
      nexusId: null,
      type: 'Unknown',
      processMaterial: null,
      processPoint: null,
      sellPrice: -1,
      stackSize: null,
      sources: [],
    });

    const messy = normalizeSeedItem({
      id: 5,
      name: '  Item Aneh  ',
      type: null,
      sellPrice: 'bukan angka',
      sources: [{ monster: 'X', level: null, map: null }, null, { monster: null, level: 'x', map: 'Peta' }],
    });
    expect(messy).toMatchObject({
      id: 5,
      name: 'Item Aneh',
      type: 'Unknown',
      sellPrice: null,
      processMaterial: null,
      processPoint: null,
      sources: [
        { monster: 'X', level: null, map: null },
        { monster: null, level: null, map: 'Peta' },
      ],
    });
  });

  it('menolak baris tanpa id/nama valid dan menghapus duplikat id', () => {
    const items = normalizeSeedItems([
      { id: 1, name: 'Satu' },
      { id: 1, name: 'Satu Duplikat' },
      { id: 'x', name: 'Salah' },
      { id: 2, name: '' },
      null,
      { id: 3, name: 'Tiga', stackSize: 0 },
    ]);
    expect(items.map((i) => i.id)).toEqual([1, 3]);
    expect(items[0]?.name).toBe('Satu Duplikat');
    expect(items[1]?.stackSize).toBeNull();
  });
});

describe('impor seed ke katalog lokal', () => {
  it('tidak menimpa ukuran stack yang sudah diisi dan tidak menyentuh item komunitas/pribadi', () => {
    const existing = [
      local({ id: 10, stackSize: 99, name: 'Nama Lama' }),
      local({ id: 11, stackSize: 50, origin: 'community', submissionId: 'sub-1' }),
      createPrivateLocalItem({ name: 'Pribadi', type: 'Material', stackSize: 10, sources: [] }, -1, NOW, null),
    ];
    const incoming = [
      seed({ id: 10, name: 'Nama Baru' }),
      seed({ id: 11, name: 'Seed Menabrak Komunitas' }),
      seed({ id: 12, name: 'Item Baru' }),
    ];
    const result = mergeSeedIntoLocal(existing, incoming, NOW);
    expect(result.skipped).toBe(1);
    const byId = new Map(result.puts.map((i) => [i.id, i]));
    expect(byId.get(10)).toMatchObject({ name: 'Nama Baru', stackSize: 99, origin: 'seed' });
    expect(byId.has(11)).toBe(false);
    expect(byId.get(12)).toMatchObject({ name: 'Item Baru', stackSize: null, origin: 'seed', catalogVersion: 0 });
    expect(result.puts).toHaveLength(2);
  });

  it('impor ulang dengan data identik tidak menghasilkan perubahan', () => {
    const existing = [local({ id: 10 })];
    const result = mergeSeedIntoLocal(existing, [seed({ id: 10 })], NOW);
    expect(result.puts).toHaveLength(0);
    expect(result.unchanged).toBe(1);
  });
});

describe('sinkronisasi katalog', () => {
  function catalogItem(overrides: Partial<CatalogItem> = {}): CatalogItem {
    return {
      ...seed(),
      origin: 'community',
      submissionId: null,
      version: 7,
      updatedAt: '2026-12-25T04:00:00.000Z',
      ...overrides,
    };
  }

  it('menggabungkan metadata server tanpa menimpa stackSize lokal', () => {
    const existing = [local({ id: 10, stackSize: 99 }), local({ id: 20 })];
    const plan = planCatalogSync(existing, 2, {
      version: 7,
      items: [
        catalogItem({ id: 10, name: 'Nama Server', origin: 'seed', sources: [] }),
        catalogItem({ id: 20, name: 'Item 20', stackSize: 30, origin: 'seed' }),
        catalogItem({ id: 1_000_001, name: 'Item Komunitas Baru', stackSize: 50, submissionId: 'sub-x' }),
      ],
    });
    expect(plan.cursor).toBe(7);
    const byId = new Map(plan.puts.map((i) => [i.id, i]));
    expect(byId.get(10)).toMatchObject({ name: 'Nama Server', stackSize: 99, origin: 'seed', catalogVersion: 7 });
    expect(byId.get(20)).toMatchObject({ stackSize: 30 });
    expect(byId.get(1_000_001)).toMatchObject({ name: 'Item Komunitas Baru', origin: 'community', stackSize: 50 });
    expect(plan.remap).toHaveLength(0);
  });

  it('meng-upgrade item pribadi yang disetujui dan memindahkan referensi', () => {
    const pendingPrivate = createPrivateLocalItem(
      { name: 'Item Usulan', type: 'Material', stackSize: 25, sources: [] },
      -3,
      NOW,
      'sub-123',
    );
    const existing = [local({ id: 10 }), pendingPrivate];
    const approved = catalogItem({
      id: 1_000_007,
      name: 'Item Usulan (diedit admin)',
      stackSize: 50,
      submissionId: 'sub-123',
    });
    const plan = planCatalogSync(existing, 5, { version: 8, items: [approved] });
    expect(plan.deleteItemIds).toEqual([-3]);
    expect(plan.remap).toEqual([{ from: -3, to: 1_000_007, submissionId: 'sub-123' }]);
    const upgraded = plan.puts.find((i) => i.id === 1_000_007);
    expect(upgraded).toMatchObject({ name: 'Item Usulan (diedit admin)', origin: 'community', stackSize: 25 });

    const remapped = remapItemReferences(plan.remap, {
      orders: [{ itemId: -3 }, { itemId: 10 }],
      ledger: [{ itemId: -3 }],
      stockTargets: [{ itemId: -3 }],
      allocations: [],
    });
    expect(remapped.orders.map((o) => o.itemId)).toEqual([1_000_007, 10]);
    expect(remapped.ledger[0]?.itemId).toBe(1_000_007);
    expect(remapped.stockTargets[0]?.itemId).toBe(1_000_007);
  });

  it('item pribadi yang belum disetujui tidak tersentuh dan cursor tidak mundur', () => {
    const pendingPrivate = createPrivateLocalItem({ name: 'Belum', type: 'Material', stackSize: null, sources: [] }, -1, NOW, 'sub-lain');
    const plan = planCatalogSync([pendingPrivate], 9, { version: 8, items: [] });
    expect(plan.puts).toHaveLength(0);
    expect(plan.deleteItemIds).toHaveLength(0);
    expect(plan.cursor).toBe(9);
  });
});

describe('pencarian & tampilan item', () => {
  const items: LocalItem[] = [
    local({ id: 1, name: 'Bulu Serigala', type: 'Material', sources: [{ monster: 'Serigala', level: 12, map: 'Hutan' }] }),
    local({ id: 2, name: 'Bulu Serigala', type: 'Additional', sources: [] }),
    local({ id: 3, name: 'Bulu Serigala Perak', type: 'Material' }),
    local({ id: 4, name: 'Cakar Beruang', type: 'Material' }),
    local({ id: -1, name: 'Bulu Serigala Langka', type: 'Material', origin: 'private' }),
  ];

  it('menampilkan semua item bernama sama beserta tipe yang berbeda', () => {
    const results = searchItems(items, 'bulu serigala');
    expect(results.map((i) => i.id).sort()).toEqual([-1, 1, 2, 3]);
    // Nama persis lebih dulu, diurutkan menurut tipe agar item senama mudah dibedakan.
    expect(results.slice(0, 2).map((i) => [i.id, i.type])).toEqual([
      [2, 'Additional'],
      [1, 'Material'],
    ]);
    expect(results.slice(2).map((i) => i.id)).toEqual([-1, 3]);
  });

  it('mengutamakan kecocokan persis lalu awalan', () => {
    const results = searchItems(items, 'cakar');
    expect(results.map((i) => i.id)).toEqual([4]);
    expect(searchItems(items, '  SERIGALA  ').map((i) => i.id).sort()).toEqual([-1, 1, 2, 3]);
    expect(searchItems(items, 'tidak ada')).toEqual([]);
    // Semua kata kunci harus cocok; nama yang lebih spesifik tetap muncul.
    const rare = searchItems(items, 'bulu serigala langka');
    expect(rare.map((i) => i.id)).toEqual([-1]);
  });

  it('tanpa kata kunci menampilkan item lokal (pribadi/komunitas) dan favorit lebih dulu', () => {
    expect(searchItems(items, '').map((i) => i.id)).toEqual([-1]);
    expect(searchItems(items, '', 60, 'id', [3]).map((i) => i.id)).toEqual([3, -1]);
  });

  it('memprioritaskan item favorit di paling atas saat cocok, dan menyembunyikannya bila tidak cocok', () => {
    // Item 3 ("Bulu Serigala Perak") difavoritkan: saat mencari "bulu serigala", ia naik ke paling atas
    // mengalahkan kecocokan persis (1 & 2).
    const withFav = searchItems(items, 'bulu serigala', 60, 'id', [3]);
    expect(withFav[0]?.id).toBe(3);

    // Saat mencari item lain ("cakar"), favorit item 3 tidak ikut muncul karena namanya tidak cocok.
    const otherQuery = searchItems(items, 'cakar', 60, 'id', [3]);
    expect(otherQuery.map((i) => i.id)).toEqual([4]);

    // browseItems juga memprioritaskan favorit dan mendukung favoritesOnly.
    const browsed = browseItems(items, '', { favoriteIds: [4] });
    expect(browsed[0]?.id).toBe(4);
    expect(browseItems(items, '', { favoriteIds: [4, 2], favoritesOnly: true }).map((i) => i.id)).toEqual([2, 4]);
  });

  it('findSimilarItems menemukan usulan ganda dengan nama mirip', () => {
    const similar = findSimilarItems(items, 'Bulu Serigala');
    expect(similar.map((i) => i.id)).toEqual([1, 2, -1, 3]);
    expect(findSimilarItems(items, '')).toEqual([]);
  });

  it('format sumber, tipe, dan kuantitas', () => {
    expect(formatSourcesSummary(items[0]!.sources)).toBe('Serigala · Lv 12 · Hutan');
    expect(formatSourcesSummary([])).toBe('Belum ada data sumber');
    expect(formatQty(49_500, 99)).toBe('500 stk');
    expect(formatQty(99, 99)).toBe('1 stk');
    expect(formatQty(49_500, null)).toBe('49.500 item');
    expect(isStackKnown(99)).toBe(true);
    expect(isStackKnown(null)).toBe(false);
    expect(formatSourcesSummary(Array.from({ length: 5 }, () => ({ monster: 'A', level: null, map: null })), 2)).toBe('A; A; +3 lainnya');
  });

  it('konversi stk ke unit dan hitung kiriman', () => {
    expect(stkToUnits(500, 99)).toBe(49_500);
    expect(stkToUnits(0.5, 99)).toBe(50);
    expect(calculateSends(99, 99, 'gift', 4)).toBe(1);
    expect(calculateSends(100, 99, 'gift', 4)).toBe(2);
    expect(calculateSends(4 * 99, 99, 'trade', 4)).toBe(1);
    expect(calculateSends(10 * 99, 99, 'trade', 4)).toBe(3);
    expect(calculateSends(0, 99, 'gift', 4)).toBe(0);
  });
});

describe('item pribadi & cadangan', () => {
  it('id pribadi selalu negatif dan berurutan', () => {
    expect(nextPrivateItemId([])).toBe(-1);
    expect(nextPrivateItemId([{ id: 5 }, { id: -1 }, { id: -4 }])).toBe(-5);
  });

  it('cadangan hanya menyimpan item lokal yang perlu dan merge mempertahankan stack', () => {
    const all = [
      local({ id: 1, stackSize: null }),
      local({ id: 2, stackSize: 99 }),
      local({ id: 3, stackSize: null, origin: 'community', submissionId: 's' }),
      createPrivateLocalItem({ name: 'P', type: 'Material', stackSize: null, sources: [] }, -1, NOW, null),
    ];
    expect(selectItemsForBackup(all).map((i) => i.id)).toEqual([2, 3, -1]);

    const merged = mergeBackupItems(
      [local({ id: 1, stackSize: 30 }), local({ id: 2, stackSize: 10 })],
      [seed({ id: 1 }), seed({ id: 2 }), seed({ id: 3 })],
      [local({ id: 2, stackSize: 50, origin: 'seed' }), all[3]!],
      NOW,
    );
    const byId = new Map(merged.map((i) => [i.id, i]));
    expect(byId.get(1)?.stackSize).toBe(30);
    expect(byId.get(2)?.stackSize).toBe(50);
    expect(byId.get(3)).toBeDefined();
    expect(byId.get(-1)?.origin).toBe('private');
  });
});
