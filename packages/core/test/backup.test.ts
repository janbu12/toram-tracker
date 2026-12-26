import { describe, expect, it } from 'vitest';
import {
  BACKUP_FORMAT,
  createBackup,
  firstZodMessage,
  parseBackup,
  submissionCreateSchema,
} from '../src/index.js';
import type { AppDataCollections, LocalItem } from '../src/index.js';
import {
  STACK,
  derive,
  makeAccount,
  makeCustomer,
  makeItem,
  makeOrder,
  makeWorld,
  record,
  stk,
  wib,
} from './helpers.js';

const T0 = wib(2026, 12, 25, 10, 0);

describe('cadangan JSON', () => {
  it('round-trip: buat cadangan lalu parse kembali dengan data utuh', () => {
    const world = makeWorld({
      accounts: [
        makeAccount({ id: 'acc-farm', name: 'Farmer', role: 'farming' }),
        makeAccount({ id: 'acc-wh', name: 'Gudang', role: 'gudang' }),
      ],
      customers: [makeCustomer({ id: 'cust-1', nameIGN: 'Budi' })],
      orders: [makeOrder({ id: 'order-1', customerId: 'cust-1', itemId: 1001, quantityUnits: stk(500), dueDate: '2026-12-28' })],
      items: [
        makeItem({ id: 1001, stackSize: STACK }),
        makeItem({ id: 1002, stackSize: null, name: 'Item Komunitas', origin: 'community', submissionId: 'sub-1' }),
      ],
      ledger: [],
    });
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: 'order-1', units: stk(500) }, { now: T0 });
    record(world, { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-1', units: stk(100), method: 'gift' }, { now: T0 + 1000 });

    const collections: AppDataCollections = {
      accounts: world.accounts,
      customers: world.customers,
      orders: world.orders,
      allocations: [],
      ledger: world.ledger,
      stockTargets: world.stockTargets,
      settings: { language: 'id' },
    };
    const allItems: LocalItem[] = [
      ...world.items,
      makeItem({ id: 3, stackSize: null, name: 'Seed Tanpa Stack' }),
    ];
    const backup = createBackup(collections, allItems, '1.1.0', new Date(T0));
    expect(backup.format).toBe(BACKUP_FORMAT);
    // Item seed tanpa stack tidak perlu ikut; item dengan stack ikut.
    expect(backup.data.items.map((i) => i.id)).toEqual([1001, 1002]);

    const parsed = parseBackup(JSON.parse(JSON.stringify(backup)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.collections.accounts).toEqual(collections.accounts);
    expect(parsed.value.collections.ledger).toEqual(collections.ledger);
    expect(parsed.value.collections.orders).toEqual(collections.orders);
    expect(parsed.value.backup.data.items.map((i) => i.id)).toEqual([1001, 1002]);

    const state = derive({ ...world, ledger: collections.ledger, items: allItems });
    expect(state.orders.get('order-1')?.remainingUnits).toBe(stk(400));
    expect(state.quotas.get('acc-farm')?.used).toBe(100);
  });

  it('menolak ledger dengan referensi rusak atau pembatalan ganda', () => {
    const base = {
      format: BACKUP_FORMAT,
      schemaVersion: 1,
      exportedAt: new Date(T0).toISOString(),
      appVersion: '1.1.0',
      data: {
        accounts: [],
        customers: [],
        orders: [],
        allocations: [],
        ledger: [
          {
            id: 'e1', createdAt: new Date(T0).toISOString(), kind: 'farming', itemId: 99,
            fromAccountId: null, toAccountId: 'acc-hilang', orderId: null, units: 10, sends: 0, quotaUsed: 0,
            method: null, reversesId: null, note: '',
          },
        ],
        stockTargets: [],
        settings: { giftLimitPerDay: 100, giftResetTime: '03:00', tradeMaxStacksPerTrade: 4 },
        items: [],
      },
    };
    const result = parseBackup(base);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(' ')).toContain('akun tujuan tidak ditemukan');
  });
});

describe('kontrak usulan komunitas', () => {
  const valid = {
    kind: 'baru',
    name: 'Bulu Naga',
    nameId: 'Bulu Naga ID',
    type: 'Material',
    stackSize: 99,
    processMaterial: null,
    processPoint: null,
    sellPrice: 10,
    sources: [{ monster: 'Naga', map: 'Gua' }],
    note: 'Dari drop boss',
    proofUrl: 'https://contoh.id/bukti',
    proofImage: null,
  };

  it('menerima payload usulan baru valid dan menormalkan field', () => {
    const parsed = submissionCreateSchema.safeParse(valid);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.kind).toBe('baru');
      expect(parsed.data.sources).toEqual([{ monster: 'Naga', level: null, map: 'Gua' }]);
      expect(parsed.data.nameId).toBe('Bulu Naga ID');
      expect(parsed.data.note).toBe('Dari drop boss');
    }
  });

  it('menerima usulan perubahan dengan itemId dan menolak perubahan tanpa itemId', () => {
    const change = submissionCreateSchema.safeParse({ ...valid, kind: 'perubahan', itemId: 4026 });
    expect(change.success).toBe(true);
    const noItem = submissionCreateSchema.safeParse({ ...valid, kind: 'perubahan' });
    expect(noItem.success).toBe(false);
  });

  it('menolak field wajib kosong dan bukti tidak valid', () => {
    const noName = submissionCreateSchema.safeParse({ ...valid, name: ' ' });
    expect(noName.success).toBe(false);
    const badType = submissionCreateSchema.safeParse({ ...valid, type: '' });
    expect(badType.success).toBe(false);
    const badStack = submissionCreateSchema.safeParse({ ...valid, stackSize: 0 });
    expect(badStack.success).toBe(false);
    const badUrl = submissionCreateSchema.safeParse({ ...valid, proofUrl: 'ftp://contoh.id/x' });
    expect(badUrl.success).toBe(false);
    const badImage = submissionCreateSchema.safeParse({ ...valid, proofImage: 'data:text/html;base64,PGgxPg==' });
    expect(badImage.success).toBe(false);
    if (!badUrl.success) expect(firstZodMessage(badUrl.error)).toContain('http');
    const okImage = submissionCreateSchema.safeParse({ ...valid, proofImage: 'data:image/png;base64,iVBORw0KGgo=' });
    expect(okImage.success).toBe(true);
    // stackSize null & field opsional lain boleh kosong.
    const minimal = submissionCreateSchema.safeParse({
      kind: 'baru',
      name: 'Item Minimal',
      type: 'Material',
      stackSize: null,
    });
    expect(minimal.success).toBe(true);
  });
});
