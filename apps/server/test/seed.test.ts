import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getGameDataCounts,
  getItemDescription,
  getItemRow,
  importGameData,
  importSeedItems,
  previewSeedImport,
  rowToCatalogItem,
  rowToLocalItem,
} from '../src/seed.js';
import { openDb } from '../src/db.js';
import type { Db } from '../src/db.js';
import { createAdminItem, updateAdminItem, getItemHistory } from '../src/services/catalog.js';
import { T0 } from './helpers.js';

const NOW = new Date(T0).toISOString();

const SEED = [
  {
    id: 4026,
    nexusId: 4026,
    name: 'Book of Dancer',
    nameId: 'Buku Penari',
    type: 'Book',
    processMaterial: null,
    processPoint: null,
    sellPrice: 100,
    stackSize: 10,
    sources: [{ monster: 'Bone Dragoon', level: 80, map: 'Hora Diomedea' }],
  },
  {
    id: 2001,
    name: 'Mysterious Slate',
    nameId: null,
    type: 'Material',
    processMaterial: null,
    processPoint: null,
    sellPrice: 5,
    stackSize: null,
    sources: [],
  },
  {
    id: 2002,
    name: 'Kucing Putih',
    nameId: 'Produk Aneh',
    type: 'Material',
    processMaterial: 'Pabrik',
    processPoint: 12,
    sellPrice: -1,
    stackSize: 5,
    sources: [],
  },
];

const dbs: Db[] = [];
const dirs: string[] = [];

function makeDb(): Db {
  const db = openDb(':memory:');
  dbs.push(db);
  return db;
}

afterEach(async () => {
  await Promise.all(dbs.splice(0).map((db) => db.close()));
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('seed items (dataset v0.4)', () => {
  it('mengimpor field baru: nameId, nexusId, nama Inggris & Indonesia', async () => {
    const db = makeDb();
    const result = await importSeedItems(db, SEED, NOW);
    expect(result).toMatchObject({ total: 3, inserted: 3, updated: 0, invalid: 0, version: 1 });
    const book = rowToCatalogItem((await getItemRow(db, 4026))!);
    expect(book.name).toBe('Book of Dancer');
    expect(book.nameId).toBe('Buku Penari');
    expect(book.nexusId).toBe(4026);
    expect(book.stackSize).toBe(10);
    expect(book.sources[0]).toEqual({ monster: 'Bone Dragoon', level: 80, map: 'Hora Diomedea' });
    expect(book.active).toBe(true);
    expect(book.origin).toBe('seed');
    const local = rowToLocalItem((await getItemRow(db, 4026))!);
    expect(local.catalogVersion).toBe(1);
  });

  it('menerima kolom null (stackSize, nameId, sellPrice -1) tanpa gagal', async () => {
    const db = makeDb();
    await importSeedItems(db, SEED, NOW);
    const slate = rowToCatalogItem((await getItemRow(db, 2001))!);
    expect(slate.stackSize).toBeNull();
    expect(slate.nameId).toBeNull();
    const cat = rowToCatalogItem((await getItemRow(db, 2002))!);
    expect(cat.sellPrice).toBe(-1);
    expect(cat.processMaterial).toBe('Pabrik');
    expect(cat.processPoint).toBe(12);
  });

  it('impor ulang memperbarui berdasarkan id tanpa mengganti id', async () => {
    const db = makeDb();
    await importSeedItems(db, SEED, NOW);
    const changed = SEED.map((item) => (item.id === 2001 ? { ...item, name: 'Mysterious Slate+', stackSize: 20 } : item));
    const result = await importSeedItems(db, changed, NOW);
    expect(result.updated).toBe(1);
    expect(result.inserted).toBe(0);
    const slate = rowToCatalogItem((await getItemRow(db, 2001))!);
    expect(slate.name).toBe('Mysterious Slate+');
    expect(slate.stackSize).toBe(20);
    expect(slate.version).toBeGreaterThan(1);
  });

  it('kolom null pada file impor tidak menghapus stack yang sudah terisi', async () => {
    const db = makeDb();
    await importSeedItems(db, SEED, NOW);
    const nulled = SEED.map((item) => (item.id === 4026 ? { ...item, stackSize: null } : item));
    await importSeedItems(db, nulled, NOW);
    expect(rowToCatalogItem((await getItemRow(db, 4026))!).stackSize).toBe(10);
  });

  it('impor ulang tidak menimpa item yang diedit admin', async () => {
    const db = makeDb();
    await importSeedItems(db, SEED, NOW);
    await updateAdminItem(db, 4026, { name: 'Book of Dancer (Admin)', stackSize: 30 }, 'admin@example.com', NOW);
    const changed = SEED.map((item) => (item.id === 4026 ? { ...item, name: 'Timpa', stackSize: 99 } : item));
    const result = await importSeedItems(db, changed, NOW);
    const book = rowToCatalogItem((await getItemRow(db, 4026))!);
    expect(book.name).toBe('Book of Dancer (Admin)');
    expect(book.stackSize).toBe(30);
    expect(result.updated).toBe(0);
  });

  it('menghapus duplikat lama 900xxx yang sudah digantikan item baru', async () => {
    const db = makeDb();
    await importSeedItems(db, SEED, NOW);
    await db.prepare(
      `INSERT INTO items (id, name, type, sources, origin, version, created_at, updated_at)
       VALUES (900001, 'Book of Dancer (lama)', 'Book', '[]', 'seed', 1, ?, ?)`,
    ).run(NOW, NOW);
    await importSeedItems(db, SEED, NOW);
    expect(await getItemRow(db, 900001)).toBeUndefined();
    expect(await getItemRow(db, 4026)).toBeDefined();
  });

  it('pratinjau impor menghitung tambah/ubah/lewati/tidak valid tanpa mengubah DB', async () => {
    const db = makeDb();
    await importSeedItems(db, SEED.slice(0, 2), NOW);
    const preview = await previewSeedImport(db, [
      ...SEED.slice(0, 2).map((item) => (item.id === 2001 ? { ...item, name: 'Baru' } : item)),
      SEED[2],
      { id: 'bukan angka', name: '' },
    ]);
    expect(preview.total).toBe(3);
    expect(preview.inserted).toBe(1);
    expect(preview.updated).toBe(1);
    expect(preview.invalid).toBe(1);
    expect(preview.changes[0]).toMatchObject({ id: 2001, fields: ['name'] });
    expect(preview.addedIds).toEqual([2002]);
    // DB belum berubah
    expect(rowToCatalogItem((await getItemRow(db, 2001))!).name).toBe('Mysterious Slate');
    expect(await getItemRow(db, 2002)).toBeUndefined();
  });

  it('item admin/komunitas baru memakai id di atas lantai komunitas dan tercatat di riwayat', async () => {
    const db = makeDb();
    await importSeedItems(db, SEED, NOW);
    const created = await createAdminItem(
      db,
      {
        name: 'Community Blade',
        nameId: 'Bilah Komunitas',
        type: 'One-Handed Sword',
        stackSize: 1,
        processMaterial: null,
        processPoint: null,
        sellPrice: 0,
        sources: [],
      },
      'admin@example.com',
      NOW,
    );
    expect(created.id).toBeGreaterThanOrEqual(3_000_001);
    expect(created.origin).toBe('community');
    const second = await createAdminItem(
      db,
      {
        name: 'Community Shield',
        nameId: null,
        type: 'Shield',
        stackSize: 1,
        processMaterial: null,
        processPoint: null,
        sellPrice: null,
        sources: [],
      },
      'admin@example.com',
      NOW,
    );
    expect(second.id).toBe(created.id + 1);
    const history = (await getItemHistory(db, created.id)).history;
    expect(history).toHaveLength(1);
    expect(history[0]!.source).toBe('admin_create');
  });

  it('impor ulang tidak menimpa item komunitas hasil usulan yang disetujui', async () => {
    const db = makeDb();
    await importSeedItems(db, SEED, NOW);
    const created = await createAdminItem(
      db,
      {
        name: 'Community Blade',
        nameId: null,
        type: 'Sword',
        stackSize: 1,
        processMaterial: null,
        processPoint: null,
        sellPrice: 1,
        sources: [],
      },
      'admin@example.com',
      NOW,
    );
    const result = await importSeedItems(db, [{ ...SEED[0], id: created.id, name: 'Timpa Komunitas' }], NOW);
    expect(result.updated).toBe(0);
    expect(rowToCatalogItem((await getItemRow(db, created.id))!).name).toBe('Community Blade');
  });
});

describe('data game pendukung', () => {
  it('mengimpor monster, map, detail, dan referensi secara idempoten', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toram-gamedata-'));
    dirs.push(dir);
    fs.writeFileSync(
      path.join(dir, 'toram-monsters.json'),
      JSON.stringify([{ id: 1, nameEn: 'Bone Dragoon', nameId: 'Bone Dragoon ID' }]),
    );
    fs.writeFileSync(path.join(dir, 'toram-maps.json'), JSON.stringify([{ id: 10, nameEn: 'Hora Diomedea', nameId: null }]));
    fs.writeFileSync(
      path.join(dir, 'toram-item-details.json'),
      JSON.stringify([{ nexusId: 4026, nameEn: 'Book of Dancer', descriptionEn: 'A book', descriptionId: 'Sebuah buku' }]),
    );
    fs.writeFileSync(path.join(dir, 'toram-reference.json'), JSON.stringify({ materials: [], elements: ['Fire'] }));
    const db = makeDb();
    await importGameData(db, dir);
    await importGameData(db, dir);
    expect(await getGameDataCounts(db)).toEqual({ monsters: 1, maps: 1, details: 1, referenceKeys: 2 });
    expect(await getItemDescription(db, 4026)).toEqual({ descriptionEn: 'A book', descriptionId: 'Sebuah buku' });
    expect(await getItemDescription(db, null)).toEqual({ descriptionEn: null, descriptionId: null });
  });
});
