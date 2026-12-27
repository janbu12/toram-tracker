import { describe, expect, it } from 'vitest';
import { DEFAULT_GAME_SETTINGS, buildLedgerEntry, buildReversal, formatWibDateTime, formatWibTime } from '@toram/core';
import type { EntryContext, EntryDraft, LedgerEntry } from '@toram/core';
import { KIND_TONES, describeLedgerEntry } from './ledgerView.js';
import type { LedgerViewContext } from './ledgerView.js';
import {
  makeAccount,
  makeCustomer,
  makeLedgerEntry,
  makeLocalItem,
  makeOrder,
  wib,
} from '../../test/fixtures.js';

const T0 = wib(2026, 12, 25, 10, 0);
const STACK = 99;
const stk = (n: number): number => n * STACK;
const ORDER_500 = stk(500);

function setup() {
  const item = makeLocalItem({ id: 1, name: 'Bulu Serigala', stackSize: STACK });
  const farmer = makeAccount({ id: 'acc-farm', name: 'Farmer 1', role: 'farming' });
  const warehouse = makeAccount({ id: 'acc-wh', name: 'Gudang', role: 'gudang' });
  const customer = makeCustomer({ id: 'cust-1', nameIGN: 'Budi' });
  const order = makeOrder({
    id: 'order-1',
    customerId: 'cust-1',
    itemId: 1,
    quantityUnits: ORDER_500,
    dueDate: '2026-12-27',
  });
  const ledger: LedgerEntry[] = [];
  const ctx: EntryContext = {
    accounts: [farmer, warehouse],
    orders: [order],
    ledger,
    stockTargets: [],
    settings: DEFAULT_GAME_SETTINGS,
    items: [item],
  };
  const viewCtx = (): LedgerViewContext => ({
    items: [item],
    accounts: [farmer, warehouse],
    orders: [order],
    customers: [customer],
    ledger,
  });
  function record(draft: EntryDraft, now: number, id: string): LedgerEntry {
    const built = buildLedgerEntry(draft, ctx, now, id);
    if (!built.ok) throw new Error(built.errors.map((e) => e.code).join(', '));
    ledger.push(built.value.entry);
    return built.value.entry;
  }
  return { ledger, ctx, viewCtx, record };
}

describe('describeLedgerEntry', () => {
  it('menjelaskan alur farming, pengiriman, dan pembatalan dengan benar', () => {
    const { ledger, ctx, viewCtx, record } = setup();
    const farming = record(
      { kind: 'farming', itemId: 1, accountId: 'acc-farm', orderId: 'order-1', units: ORDER_500 },
      T0,
      'e-farm',
    );

    const farmingView = describeLedgerEntry(farming, viewCtx());
    expect(farmingView).toMatchObject({
      itemName: 'Bulu Serigala',
      kindLabel: 'Farming',
      tone: 'teal',
      flow: '+500 stk → Farmer 1 · untuk Budi',
      summary: `${formatWibTime(T0)} · +500 stk → Farmer 1 · untuk Budi`,
      isReversed: false,
      isReversal: false,
      original: null,
    });
    expect(farmingView.item?.id).toBe(1);
    expect(describeLedgerEntry(farming, viewCtx(), { showDate: true }).summary).toBe(
      `${formatWibDateTime(T0)} · +500 stk → Farmer 1 · untuk Budi`,
    );

    const delivery = record(
      {
        kind: 'delivery',
        itemId: 1,
        fromAccountId: 'acc-farm',
        orderId: 'order-1',
        units: stk(100),
        method: 'gift',
      },
      T0 + 60_000,
      'e-delivery',
    );
    expect(delivery).toMatchObject({ sends: 100, quotaUsed: 100 });
    const deliveryView = describeLedgerEntry(delivery, viewCtx());
    expect(deliveryView).toMatchObject({
      kindLabel: 'Pengiriman',
      tone: 'blue',
      flow: '100 stk: Farmer 1 → Budi · Gift · 100 kiriman · kuota -100',
      isReversed: false,
    });

    const revResult = buildReversal('e-delivery', ctx, T0 + 120_000, 'e-rev');
    expect(revResult.ok).toBe(true);
    if (!revResult.ok) return;
    ledger.push(revResult.value);

    // Entri asal tetap tampil, tetapi ditandai sudah dibatalkan.
    const originalAfter = describeLedgerEntry(delivery, viewCtx());
    expect(originalAfter.isReversed).toBe(true);
    expect(originalAfter.flow).toBe('100 stk: Farmer 1 → Budi · Gift · 100 kiriman · kuota -100');

    const revView = describeLedgerEntry(revResult.value, viewCtx());
    expect(revView).toMatchObject({
      kindLabel: 'Pembatalan',
      tone: 'red',
      isReversal: true,
      isReversed: false,
      flow: 'Membatalkan Pengiriman: 100 stk: Farmer 1 → Budi · Gift · 100 kiriman · kuota -100',
    });
    expect(revView.original?.id).toBe('e-delivery');
    expect(revView.summary).toBe(`${formatWibTime(T0 + 120_000)} · ${revView.flow}`);
  });

  it('menjelaskan transfer, koreksi stok, dan fallback referensi yang hilang', () => {
    const { viewCtx, record } = setup();
    record({ kind: 'farming', itemId: 1, accountId: 'acc-farm', orderId: null, units: stk(100) }, T0, 'e-farm');

    const transfer = record(
      {
        kind: 'transfer',
        itemId: 1,
        fromAccountId: 'acc-farm',
        toAccountId: 'acc-wh',
        orderId: null,
        units: stk(50),
        method: 'trade',
      },
      T0 + 1_000,
      'e-transfer',
    );
    expect(describeLedgerEntry(transfer, viewCtx())).toMatchObject({
      kindLabel: 'Transfer',
      tone: 'violet',
      flow: '50 stk: Farmer 1 → Gudang · Trade',
    });

    // Transfer yang tertaut pesanan menampilkan nama pelanggan.
    const linked = record(
      {
        kind: 'transfer',
        itemId: 1,
        fromAccountId: 'acc-farm',
        toAccountId: 'acc-wh',
        orderId: 'order-1',
        units: stk(10),
        method: 'gift',
      },
      T0 + 2_000,
      'e-linked',
    );
    expect(describeLedgerEntry(linked, viewCtx()).flow).toBe('10 stk: Farmer 1 → Gudang · Gift · untuk Budi');

    // Stok Farmer 1 saat ini 40 stk; koreksi turun ke 30 stk lalu naik ke 45 stk.
    const down = record(
      { kind: 'correction', itemId: 1, accountId: 'acc-farm', actualStockUnits: stk(30), note: 'Cocokkan' },
      T0 + 3_000,
      'e-correction-down',
    );
    expect(down.units).toBe(stk(10));
    expect(describeLedgerEntry(down, viewCtx())).toMatchObject({
      kindLabel: 'Koreksi Stok',
      tone: 'amber',
      flow: '−10 stk koreksi stok · Farmer 1',
    });

    const up = record(
      { kind: 'correction', itemId: 1, accountId: 'acc-farm', actualStockUnits: stk(45) },
      T0 + 4_000,
      'e-correction-up',
    );
    expect(up.units).toBe(stk(15));
    expect(describeLedgerEntry(up, viewCtx()).flow).toBe('+15 stk koreksi stok · Farmer 1');

    // Fallback: item, akun, dan pesanan yang tidak ditemukan.
    const orphan = makeLedgerEntry({
      id: 'e-orphan',
      kind: 'transfer',
      itemId: 999,
      fromAccountId: 'acc-hilang',
      toAccountId: 'acc-wh',
      orderId: 'order-hilang',
      units: 10,
      method: 'gift',
    });
    const orphanView = describeLedgerEntry(orphan, viewCtx());
    expect(orphanView.item).toBeNull();
    expect(orphanView.itemName).toBe('Item #999');
    expect(orphanView.flow).toBe('10 item: Akun tidak ditemukan → Gudang · Gift · pesanan tidak ditemukan');

    // Pembatalan yang entri asalnya tidak ditemukan.
    const orphanRev = makeLedgerEntry({
      id: 'e-rev-orphan',
      kind: 'reversal',
      itemId: 999,
      units: -10,
      reversesId: 'tidak-ada',
    });
    const orphanRevView = describeLedgerEntry(orphanRev, viewCtx());
    expect(orphanRevView.original).toBeNull();
    expect(orphanRevView.flow).toBe('Pembatalan transaksi');
  });

  it('menjelaskan gift tertunda, pengambilan gift, dan penandaan stok lama', () => {
    const { viewCtx, record } = setup();
    record({ kind: 'farming', itemId: 1, accountId: 'acc-farm', orderId: null, units: stk(4) }, T0, 'e-farm');
    const sent = record(
      {
        kind: 'transfer',
        itemId: 1,
        fromAccountId: 'acc-farm',
        toAccountId: 'acc-wh',
        orderId: null,
        units: stk(2),
        method: 'gift',
        pendingGift: true,
      },
      T0 + 1_000,
      'e-pending',
    );
    expect(describeLedgerEntry(sent, viewCtx()).flow).toBe('2 stk: Farmer 1 → Gudang · Gift · menunggu di Gift');

    const claim = record(
      { kind: 'gift_claim', itemId: 1, accountId: 'acc-wh', units: stk(1), sends: 1 },
      T0 + 2_000,
      'e-claim',
    );
    expect(describeLedgerEntry(claim, viewCtx()).flow).toBe('1 stk: Gift → storage Gudang');

    const marked = record(
      { kind: 'gift_pending', itemId: 1, accountId: 'acc-wh', units: stk(1), sends: 1 },
      T0 + 3_000,
      'e-marked',
    );
    expect(describeLedgerEntry(marked, viewCtx()).flow).toBe('1 stk: Storage → gift tertunda Gudang');
  });

  it('memetakan setiap jenis entri ke warna yang konsisten', () => {
    expect(KIND_TONES).toEqual({
      farming: 'teal',
      transfer: 'violet',
      gift_pending: 'amber',
      gift_claim: 'teal',
      delivery: 'blue',
      correction: 'amber',
      reversal: 'red',
    });
  });
});
