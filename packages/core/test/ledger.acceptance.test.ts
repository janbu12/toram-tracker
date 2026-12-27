import { describe, expect, it } from 'vitest';
import {
  buildLedgerEntry,
  buildReversal,
  deriveState,
  formatOrderSummary,
  formatQty,
  getAvailableUnits,
  getOrderDerived,
  getStockInfo,
  orderSummaryLine,
  totalStockForItem,
} from '../src/index.js';
import {
  STACK,
  contextOf,
  derive,
  makeAccount,
  makeCustomer,
  makeItem,
  makeOrder,
  makeWorld,
  record,
  stk,
  uid,
  wib,
} from './helpers.js';

const T0 = wib(2026, 12, 25, 10, 0);
const ORDER_500 = 500 * STACK;

function setup500() {
  const item = makeItem({ id: 1001, stackSize: STACK });
  const farmer = makeAccount({ id: 'acc-farm', name: 'Farmer 1', role: 'farming' });
  const warehouse = makeAccount({ id: 'acc-wh', name: 'Gudang', role: 'gudang' });
  const customer = makeCustomer({ id: 'cust-1', nameIGN: 'Budi' });
  const order = makeOrder({
    id: 'order-1',
    customerId: 'cust-1',
    itemId: 1001,
    quantityUnits: ORDER_500,
    dueDate: '2026-12-27',
  });
  const world = makeWorld({
    accounts: [farmer, warehouse],
    customers: [customer],
    orders: [order],
    items: [item],
  });
  return { world, item, farmer, warehouse, customer, order };
}

describe('Kriteria terima MVP', () => {
  it('pesanan 500 stk yang dikirim 100 stk menampilkan sisa 400 stk', () => {
    const { world, customer, order } = setup500();
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: 'order-1', units: ORDER_500 }, { now: T0 });

    // Setelah farming 500 stk untuk pesanan, seluruh stok siap dikirim.
    expect(derive(world, T0).orders.get('order-1')?.status).toBe('siap_kirim');

    const delivered = record(
      world,
      { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-1', units: stk(100), method: 'gift' },
      { now: T0 + 60_000 },
    );
    expect(delivered.ok).toBe(true);
    if (delivered.ok) {
      expect(delivered.entry.sends).toBe(100);
      expect(delivered.entry.quotaUsed).toBe(100);
      expect(delivered.warnings).toHaveLength(0);
    }

    const state = derive(world, T0 + 60_000);
    const od = getOrderDerived(state, 'order-1');
    expect(od.deliveredUnits).toBe(stk(100));
    expect(od.remainingUnits).toBe(stk(400));
    expect(od.status).toBe('sebagian_terkirim');
    expect(formatQty(od.remainingUnits, 99)).toBe('400 stk');
    expect(getStockInfo(state, 'acc-farm', 1001).stockUnits).toBe(stk(400));
    expect(getStockInfo(state, 'acc-farm', 1001).unreservedUnits).toBe(0);

    const item = world.items[0]!;
    expect(orderSummaryLine(order, od, item)).toBe('Pesanan 500 stk, terkirim 100 stk, sisa 400 stk');
    expect(formatOrderSummary(order, od, item, customer)).toContain('Pesanan 500 stk, terkirim 100 stk, sisa 400 stk');

    // Sisa dikirim via trade: 400 stk = 100 trade (maks 4 stk/trade), kuota tidak bertambah.
    const rest = record(
      world,
      { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-1', units: stk(400), method: 'trade' },
      { now: T0 + 120_000 },
    );
    expect(rest.ok).toBe(true);
    if (rest.ok) {
      expect(rest.entry.sends).toBe(100);
      expect(rest.entry.quotaUsed).toBe(0);
    }
    const done = derive(world, T0 + 120_000);
    expect(getOrderDerived(done, 'order-1').remainingUnits).toBe(0);
    expect(getOrderDerived(done, 'order-1').status).toBe('selesai');
    expect(getStockInfo(done, 'acc-farm', 1001).stockUnits).toBe(0);
    expect(done.quotas.get('acc-farm')?.used).toBe(100);
  });

  it('akun tanpa tiket yang mengirim 100 gift menampilkan sisa kuota 0, lalu kembali 100 setelah 03.00 WIB', () => {
    const { world } = setup500();
    const beforeReset = wib(2026, 12, 26, 2, 59);
    const atReset = wib(2026, 12, 26, 3, 0);
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: 'order-1', units: ORDER_500 }, { now: wib(2026, 12, 25, 10, 0) });
    record(
      world,
      { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-1', units: stk(100), method: 'gift' },
      { now: wib(2026, 12, 25, 23, 30) },
    );

    const justBefore = derive(world, beforeReset).quotas.get('acc-farm')!;
    expect(justBefore.used).toBe(100);
    expect(justBefore.remaining).toBe(0);
    expect(justBefore.giftDayKey).toBe('2026-12-25');

    const rightAtReset = derive(world, atReset).quotas.get('acc-farm')!;
    expect(rightAtReset.used).toBe(0);
    expect(rightAtReset.remaining).toBe(100);
    expect(rightAtReset.giftDayKey).toBe('2026-12-26');
  });

  it('transfer farming ke gudang tidak mengubah total stok semua akun; hanya gift yang memakai kuota', () => {
    const { world } = setup500();
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: null, units: stk(200) }, { now: T0 });
    const totalBefore = totalStockForItem(derive(world, T0), 1001);

    const byGift = record(
      world,
      { kind: 'transfer', itemId: 1001, fromAccountId: 'acc-farm', toAccountId: 'acc-wh', orderId: null, units: stk(50), method: 'gift' },
      { now: T0 + 10_000 },
    );
    expect(byGift.ok).toBe(true);
    if (byGift.ok) {
      expect(byGift.entry.sends).toBe(50);
      expect(byGift.entry.quotaUsed).toBe(50);
    }
    let state = derive(world, T0 + 10_000);
    expect(totalStockForItem(state, 1001)).toBe(totalBefore);
    expect(getStockInfo(state, 'acc-farm', 1001).stockUnits).toBe(stk(150));
    expect(getStockInfo(state, 'acc-wh', 1001).stockUnits).toBe(stk(50));
    expect(state.quotas.get('acc-farm')?.used).toBe(50);
    expect(state.quotas.get('acc-wh')?.used).toBe(0);

    const byTrade = record(
      world,
      { kind: 'transfer', itemId: 1001, fromAccountId: 'acc-farm', toAccountId: 'acc-wh', orderId: null, units: stk(50), method: 'trade' },
      { now: T0 + 20_000 },
    );
    expect(byTrade.ok).toBe(true);
    if (byTrade.ok) {
      expect(byTrade.entry.sends).toBe(Math.ceil(50 / 4));
      expect(byTrade.entry.quotaUsed).toBe(0);
    }
    state = derive(world, T0 + 20_000);
    expect(totalStockForItem(state, 1001)).toBe(totalBefore);
    expect(getStockInfo(state, 'acc-farm', 1001).stockUnits).toBe(stk(100));
    expect(getStockInfo(state, 'acc-wh', 1001).stockUnits).toBe(stk(100));
    expect(state.quotas.get('acc-farm')?.used).toBe(50);
  });

  it('undo mengembalikan stok, kuota, dan sisa pesanan', () => {
    const { world, order } = setup500();
    const t0 = wib(2026, 12, 25, 10, 0);
    const farming = record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: 'order-1', units: ORDER_500 }, { now: t0 });
    const delivery = record(
      world,
      { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-1', units: stk(100), method: 'gift' },
      { now: t0 + 60_000 },
    );
    if (!farming.ok || !delivery.ok) throw new Error('setup gagal');

    const before = derive(world, t0 + 60_000);
    expect(before.quotas.get('acc-farm')?.remaining).toBe(0);
    expect(before.orders.get('order-1')?.remainingUnits).toBe(stk(400));
    expect(before.orders.get('order-1')?.status).toBe('sebagian_terkirim');

    // Entri asal tidak dihapus; pembatalan menjadi entri baru.
    const reversalResult = buildReversal(delivery.entry.id, contextOf(world), t0 + 120_000, uid('rev'));
    expect(reversalResult.ok).toBe(true);
    if (!reversalResult.ok) return;
    world.ledger.push(reversalResult.value);
    expect(world.ledger).toHaveLength(3);
    expect(reversalResult.value).toMatchObject({
      kind: 'reversal',
      reversesId: delivery.entry.id,
      units: -stk(100),
      sends: -100,
      quotaUsed: -100,
      fromAccountId: 'acc-farm',
      orderId: 'order-1',
    });

    const after = derive(world, t0 + 120_000);
    expect(after.reversedEntryIds.has(delivery.entry.id)).toBe(true);
    expect(after.reversalByOriginalId.get(delivery.entry.id)?.id).toBe(reversalResult.value.id);
    expect(after.activeEntries).toHaveLength(1);
    expect(getStockInfo(after, 'acc-farm', 1001).stockUnits).toBe(ORDER_500);
    expect(after.quotas.get('acc-farm')?.used).toBe(0);
    expect(after.quotas.get('acc-farm')?.remaining).toBe(100);
    expect(getOrderDerived(after, 'order-1').deliveredUnits).toBe(0);
    expect(getOrderDerived(after, 'order-1').remainingUnits).toBe(stk(500));
    expect(getOrderDerived(after, 'order-1').status).toBe('siap_kirim');

    // Pembatalan kedua ditolak; entri pembalik tidak bisa dibatalkan.
    const twice = buildReversal(delivery.entry.id, contextOf(world), t0 + 180_000, uid('rev'));
    expect(twice.ok).toBe(false);
    if (!twice.ok) expect(twice.errors[0]?.code).toBe('ALREADY_REVERSED');
    const reverseReversal = buildReversal(reversalResult.value.id, contextOf(world), t0 + 180_000, uid('rev'));
    expect(reverseReversal.ok).toBe(false);
    if (!reverseReversal.ok) expect(reverseReversal.errors[0]?.code).toBe('CANNOT_REVERSE_REVERSAL');

    // Ringkasan kembali seperti semula.
    const item = world.items[0]!;
    expect(orderSummaryLine(order, getOrderDerived(after, 'order-1'), item)).toBe('Pesanan 500 stk, terkirim 0 stk, sisa 500 stk');
    expect(after.quotas.get('acc-farm')?.giftDayKey).toBe('2026-12-25');
  });
});

describe('Aturan stok dan alokasi', () => {
  function setupTwoOrders() {
    const item = makeItem({ id: 1001, stackSize: STACK });
    const farmer = makeAccount({ id: 'acc-farm', name: 'Farmer 1', role: 'farming' });
    const warehouse = makeAccount({ id: 'acc-wh', name: 'Gudang', role: 'gudang' });
    const customer = makeCustomer({ id: 'cust-1', nameIGN: 'Budi' });
    const orderA = makeOrder({
      id: 'order-a', customerId: 'cust-1', itemId: 1001, quantityUnits: stk(100), dueDate: '2026-12-26', createdAt: new Date(T0).toISOString(),
    });
    const orderB = makeOrder({
      id: 'order-b', customerId: 'cust-1', itemId: 1001, quantityUnits: stk(100), dueDate: '2026-12-28', createdAt: new Date(T0).toISOString(),
    });
    const world = makeWorld({ accounts: [farmer, warehouse], customers: [customer], orders: [orderA, orderB], items: [item] });
    return { world, item, farmer, warehouse, orderA, orderB };
  }

  it('stok yang sudah dialokasikan ke satu pesanan tidak bisa dipakai pesanan lain', () => {
    const { world } = setupTwoOrders();
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: 'order-a', units: stk(100) }, { now: T0 });
    const state = derive(world, T0);
    expect(getOrderDerived(state, 'order-a').reservedTotalUnits).toBe(stk(100));
    expect(getAvailableUnits(state, 'acc-farm', 1001, 'order-a')).toBe(stk(100));
    expect(getAvailableUnits(state, 'acc-farm', 1001, 'order-b')).toBe(0);
    expect(getAvailableUnits(state, 'acc-farm', 1001, null)).toBe(0);

    const toB = record(
      world,
      { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-b', units: stk(10), method: 'trade' },
      { now: T0 + 1000, expectFailure: true },
    );
    expect(toB.ok).toBe(false);
    if (!toB.ok) expect(toB.errors[0]?.code).toBe('STOCK_ALLOCATED_TO_OTHER_ORDER');

    // Transfer tanpa tautan pesanan juga tidak boleh memakai stok yang dialokasikan.
    const plainTransfer = record(
      world,
      { kind: 'transfer', itemId: 1001, fromAccountId: 'acc-farm', toAccountId: 'acc-wh', orderId: null, units: stk(10), method: 'trade' },
      { now: T0 + 2000, expectFailure: true },
    );
    expect(plainTransfer.ok).toBe(false);
    if (!plainTransfer.ok) expect(plainTransfer.errors[0]?.code).toBe('STOCK_ALLOCATED_TO_OTHER_ORDER');

    // Transfer dengan tautan pesanan A memindahkan alokasi ke gudang.
    record(
      world,
      { kind: 'transfer', itemId: 1001, fromAccountId: 'acc-farm', toAccountId: 'acc-wh', orderId: 'order-a', units: stk(40), method: 'gift' },
      { now: T0 + 3000 },
    );
    const moved = derive(world, T0 + 3000);
    expect(getOrderDerived(moved, 'order-a').reservedByAccount).toEqual({
      'acc-wh': stk(40),
      'acc-farm': stk(60),
    });
    expect(getStockInfo(moved, 'acc-wh', 1001).unreservedUnits).toBe(0);

    // Pesanan B tetap tidak bisa memakai stok gudang tersebut.
    const whToB = record(
      world,
      { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-wh', orderId: 'order-b', units: stk(10), method: 'trade' },
      { now: T0 + 4000, expectFailure: true },
    );
    expect(whToB.ok).toBe(false);
    if (!whToB.ok) expect(whToB.errors[0]?.code).toBe('STOCK_ALLOCATED_TO_OTHER_ORDER');

    // Kirim pesanan A dari gudang lalu dari farming.
    record(world, { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-wh', orderId: 'order-a', units: stk(40), method: 'gift' }, { now: T0 + 5000 });
    record(world, { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-a', units: stk(60), method: 'trade' }, { now: T0 + 6000 });
    const done = derive(world, T0 + 6000);
    expect(getOrderDerived(done, 'order-a').status).toBe('selesai');
    expect(getOrderDerived(done, 'order-a').remainingUnits).toBe(0);
    expect(totalStockForItem(done, 1001)).toBe(0);
  });

  it('sisa farming tanpa tautan pesanan bisa dipakai pesanan lain', () => {
    const { world } = setupTwoOrders();
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: 'order-a', units: stk(100) }, { now: T0 });
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: null, units: stk(30) }, { now: T0 + 1000 });
    record(world, { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-b', units: stk(30), method: 'trade' }, { now: T0 + 2000 });
    const state = derive(world, T0 + 2000);
    expect(getOrderDerived(state, 'order-b').deliveredUnits).toBe(stk(30));
    expect(getOrderDerived(state, 'order-a').reservedByAccount['acc-farm']).toBe(stk(100));
    expect(getStockInfo(state, 'acc-farm', 1001)).toMatchObject({
      stockUnits: stk(100),
      reservedUnits: stk(100),
      unreservedUnits: 0,
    });
  });

  it('reservasi dibatasi sisa pesanan dan dibagi proporsional antar akun', () => {
    const { world } = setupTwoOrders();
    const farmer2 = makeAccount({ id: 'acc-farm-2', name: 'Farmer 2', role: 'farming' });
    world.accounts.push(farmer2);
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: 'order-a', units: stk(100) }, { now: T0 });
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm-2', orderId: 'order-a', units: stk(100) }, { now: T0 + 1000 });
    const state = derive(world, T0 + 1000);
    // Total bucket 200 stk, sisa pesanan A 100 stk -> masing-masing 50 stk.
    expect(getOrderDerived(state, 'order-a').reservedByAccount).toEqual({
      'acc-farm': stk(50),
      'acc-farm-2': stk(50),
    });
    expect(getStockInfo(state, 'acc-farm', 1001).unreservedUnits).toBe(stk(50));
    expect(getStockInfo(state, 'acc-farm-2', 1001).unreservedUnits).toBe(stk(50));
    // Kelebihan 50 stk per akun bebas dipakai pesanan B.
    record(world, { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-b', units: stk(50), method: 'trade' }, { now: T0 + 2000 });
    const after = derive(world, T0 + 2000);
    expect(getOrderDerived(after, 'order-b').deliveredUnits).toBe(stk(50));
    expect(getOrderDerived(after, 'order-a').reservedTotalUnits).toBe(stk(100));
  });

  it('pesanan selesai atau batal melepas reservasi stok berlebih', () => {
    const { world } = setupTwoOrders();
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: 'order-a', units: stk(160) }, { now: T0 });
    record(world, { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-a', units: stk(100), method: 'trade' }, { now: T0 + 1000 });
    let state = derive(world, T0 + 1000);
    expect(getOrderDerived(state, 'order-a').status).toBe('selesai');
    expect(getOrderDerived(state, 'order-a').reservedTotalUnits).toBe(0);
    expect(getStockInfo(state, 'acc-farm', 1001).unreservedUnits).toBe(stk(60));

    // Pesanan B dibatalkan: stok yang sempat dialokasikan kembali bebas.
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: 'order-b', units: stk(40) }, { now: T0 + 2000 });
    state = derive(world, T0 + 2000);
    expect(getOrderDerived(state, 'order-b').reservedTotalUnits).toBe(stk(40));
    world.orders = world.orders.map((o) => (o.id === 'order-b' ? { ...o, cancelledAt: new Date(T0 + 3000).toISOString() } : o));
    state = derive(world, T0 + 3000);
    expect(getOrderDerived(state, 'order-b').status).toBe('batal');
    expect(getOrderDerived(state, 'order-b').reservedTotalUnits).toBe(0);
    expect(getStockInfo(state, 'acc-farm', 1001).unreservedUnits).toBe(stk(100));
  });

  it('validasi jalur, sisa pesanan, stok, dan akun', () => {
    const { world } = setupTwoOrders();
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: null, units: stk(50) }, { now: T0 });
    world.orders = world.orders.map((o) => (o.id === 'order-a' ? { ...o, deliveryMethod: 'gift' } : o));

    const wrongMethod = record(
      world,
      { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-a', units: stk(1), method: 'trade' },
      { now: T0 + 1000, expectFailure: true },
    );
    expect(wrongMethod.ok === false && wrongMethod.errors[0]?.code).toBe('METHOD_NOT_ALLOWED');

    const tooMany = record(
      world,
      { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-b', units: stk(51), method: 'trade' },
      { now: T0 + 1000, expectFailure: true },
    );
    expect(tooMany.ok === false && tooMany.errors[0]?.code).toBe('INSUFFICIENT_STOCK');

    // Melebihi sisa pesanan (order-a: sisa 100 stk, jalur gift).
    const exceeds = record(
      world,
      { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-a', units: stk(100) + 1, method: 'gift' },
      { now: T0 + 1000, expectFailure: true },
    );
    expect(exceeds.ok).toBe(false);
    if (!exceeds.ok) expect(exceeds.errors.map((e) => e.code)).toContain('EXCEEDS_REMAINING');

    const wrongRole = record(
      world,
      { kind: 'transfer', itemId: 1001, fromAccountId: 'acc-wh', toAccountId: 'acc-farm', orderId: null, units: 1, method: 'trade' },
      { now: T0 + 1000, expectFailure: true },
    );
    expect(wrongRole.ok === false && wrongRole.errors[0]?.code).toBe('TRANSFER_SOURCE_ROLE');

    const toFarming = record(
      world,
      { kind: 'transfer', itemId: 1001, fromAccountId: 'acc-farm', toAccountId: 'acc-farm', orderId: null, units: 1, method: 'trade' },
      { now: T0 + 1000, expectFailure: true },
    );
    expect(toFarming.ok === false && toFarming.errors.map((e) => e.code)).toContain('TRANSFER_SAME_ACCOUNT');

    const missingOrder = record(
      world,
      { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'nope', units: stk(1), method: 'gift' },
      { now: T0 + 1000, expectFailure: true },
    );
    expect(missingOrder.ok === false && missingOrder.errors[0]?.code).toBe('ORDER_NOT_FOUND');

    // Item tanpa ukuran stack boleh di-farming dalam satuan item, tetapi
    // pengiriman/transfer ditolak STACK_SIZE_REQUIRED sampai stack diisi.
    world.items = [...world.items, makeItem({ id: 2002, stackSize: null })];
    const noStackFarm = record(
      world,
      { kind: 'farming', itemId: 2002, accountId: 'acc-farm', orderId: null, units: 10 },
      { now: T0 + 1000 },
    );
    expect(noStackFarm.ok).toBe(true);
    const noStack = record(
      world,
      { kind: 'delivery', itemId: 2002, fromAccountId: 'acc-farm', orderId: 'order-1', units: 10, method: 'gift' },
      { now: T0 + 1000, expectFailure: true },
    );
    expect(noStack.ok === false && noStack.errors[0]?.code).toBe('STACK_SIZE_REQUIRED');
  });

  it('kuota habis hanya peringatan, pencatatan tetap jalan', () => {
    const item = makeItem({ id: 1001, stackSize: STACK });
    const farmer = makeAccount({ id: 'acc-farm', name: 'Farmer 1', role: 'farming' });
    const world = makeWorld({
      accounts: [farmer],
      customers: [makeCustomer({ id: 'cust-1' })],
      orders: [
        makeOrder({ id: 'order-1', customerId: 'cust-1', itemId: 1001, quantityUnits: stk(500), dueDate: '2026-12-30' }),
      ],
      items: [item],
      settings: { giftLimitPerDay: 100, giftResetTime: '03:00', tradeMaxStacksPerTrade: 4 },
    });
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: 'order-1', units: stk(500) }, { now: T0 });
    record(world, { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-1', units: stk(100), method: 'gift' }, { now: T0 + 1000 });
    const over = record(
      world,
      { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-1', units: stk(5), method: 'gift' },
      { now: T0 + 2000 },
    );
    expect(over.ok).toBe(true);
    if (over.ok) {
      expect(over.entry.quotaUsed).toBe(5);
      expect(over.warnings[0]?.code).toBe('QUOTA_EXCEEDED');
    }
    const state = derive(world, T0 + 2000);
    const quota = state.quotas.get('acc-farm')!;
    expect(quota.used).toBe(105);
    expect(quota.remaining).toBe(0);
    expect(quota.overBy).toBe(5);
    expect(getOrderDerived(state, 'order-1').remainingUnits).toBe(stk(395));
  });

  it('akun dengan 30-Day Ticket aktif tidak dibatasi dan kiriman tidak memakai kuota', () => {
    const { world } = setup500();
    world.accounts = world.accounts.map((a) =>
      a.id === 'acc-farm' ? { ...a, ticketActiveUntil: new Date(wib(2027, 1, 24, 3, 0)).toISOString() } : a,
    );
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: 'order-1', units: ORDER_500 }, { now: T0 });
    const sent = record(
      world,
      { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-1', units: stk(450), method: 'gift' },
      { now: T0 + 1000 },
    );
    expect(sent.ok).toBe(true);
    if (sent.ok) {
      expect(sent.entry.sends).toBe(450);
      expect(sent.entry.quotaUsed).toBe(0);
      expect(sent.warnings).toHaveLength(0);
    }
    const state = derive(world, T0 + 1000);
    const quota = state.quotas.get('acc-farm')!;
    expect(quota.ticketActive).toBe(true);
    expect(quota.unlimited).toBe(true);
    expect(quota.used).toBe(0);
    expect(quota.remaining).toBe(100);

    // Setelah tiket habis, kiriman berikutnya kembali memakai kuota.
    const expiredNow = wib(2027, 1, 24, 3, 1);
    const after = record(
      world,
      { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-1', units: stk(1), method: 'gift' },
      { now: expiredNow },
    );
    expect(after.ok).toBe(true);
    if (after.ok) expect(after.entry.quotaUsed).toBe(1);
  });

  it('koreksi stok menyesuaikan selisih dan tidak membuat stok negatif', () => {
    const { world } = setup500();
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: null, units: stk(100) }, { now: T0 });
    const down = record(
      world,
      { kind: 'correction', itemId: 1001, accountId: 'acc-farm', actualStockUnits: stk(80), note: 'Cocokkan dengan game' },
      { now: T0 + 1000 },
    );
    expect(down.ok).toBe(true);
    if (down.ok) {
      expect(down.entry.fromAccountId).toBe('acc-farm');
      expect(down.entry.units).toBe(stk(20));
    }
    const up = record(world, { kind: 'correction', itemId: 1001, accountId: 'acc-farm', actualStockUnits: stk(95) }, { now: T0 + 2000 });
    expect(up.ok).toBe(true);
    if (up.ok) expect(up.entry.toAccountId).toBe('acc-farm');
    expect(getStockInfo(derive(world, T0 + 2000), 'acc-farm', 1001).stockUnits).toBe(stk(95));

    const noChange = record(
      world,
      { kind: 'correction', itemId: 1001, accountId: 'acc-farm', actualStockUnits: stk(95) },
      { now: T0 + 3000, expectFailure: true },
    );
    expect(noChange.ok === false && noChange.errors[0]?.code).toBe('NO_STOCK_CHANGE');
  });

  it('undo farming ditolak bila stok sudah terpakai, tapi boleh setelah pengiriman dibatalkan', () => {
    const { world } = setup500();
    const farming = record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: 'order-1', units: ORDER_500 }, { now: T0 });
    const delivery = record(
      world,
      { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-1', units: ORDER_500, method: 'trade' },
      { now: T0 + 1000 },
    );
    if (!farming.ok || !delivery.ok) throw new Error('setup gagal');

    const blocked = buildReversal(farming.entry.id, contextOf(world), T0 + 2000, uid('rev'));
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.errors[0]?.code).toBe('REVERSAL_NOT_ALLOWED');

    const reverseDelivery = buildReversal(delivery.entry.id, contextOf(world), T0 + 3000, uid('rev'));
    expect(reverseDelivery.ok).toBe(true);
    if (!reverseDelivery.ok) return;
    world.ledger.push(reverseDelivery.value);
    const reverseFarming = buildReversal(farming.entry.id, contextOf(world), T0 + 4000, uid('rev'));
    expect(reverseFarming.ok).toBe(true);
    if (!reverseFarming.ok) return;
    world.ledger.push(reverseFarming.value);
    const state = derive(world, T0 + 4000);
    expect(state.activeEntries).toHaveLength(0);
    expect(getStockInfo(state, 'acc-farm', 1001).stockUnits).toBe(0);
    expect(getOrderDerived(state, 'order-1').status).toBe('antre');
  });

  it('reversal transfer mengembalikan stok dan alokasi ke akun asal', () => {
    const { world } = setup500();
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: 'order-1', units: stk(100) }, { now: T0 });
    const transfer = record(
      world,
      { kind: 'transfer', itemId: 1001, fromAccountId: 'acc-farm', toAccountId: 'acc-wh', orderId: 'order-1', units: stk(30), method: 'gift' },
      { now: T0 + 1000 },
    );
    if (!transfer.ok) throw new Error('transfer gagal');
    const rev = buildReversal(transfer.entry.id, contextOf(world), T0 + 2000, uid('rev'));
    expect(rev.ok).toBe(true);
    if (!rev.ok) return;
    world.ledger.push(rev.value);
    const state = derive(world, T0 + 2000);
    expect(getStockInfo(state, 'acc-farm', 1001).stockUnits).toBe(stk(100));
    expect(getStockInfo(state, 'acc-wh', 1001).stockUnits).toBe(0);
    expect(getOrderDerived(state, 'order-1').reservedByAccount).toEqual({ 'acc-farm': stk(100) });
    expect(state.quotas.get('acc-farm')?.used).toBe(0);
    expect(state.quotas.get('acc-wh')?.used).toBe(0);
  });

  it('deriveState tidak bergantung pada urutan entri di ledger', () => {
    const { world } = setup500();
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: 'order-1', units: ORDER_500 }, { now: T0 });
    record(world, { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-farm', orderId: 'order-1', units: stk(100), method: 'gift' }, { now: T0 + 1000 });
    record(world, { kind: 'transfer', itemId: 1001, fromAccountId: 'acc-farm', toAccountId: 'acc-wh', orderId: 'order-1', units: stk(50), method: 'trade' }, { now: T0 + 2000 });
    const forward = derive(world, T0 + 3000);
    const reversed = deriveState({ ...contextOf(world), ledger: [...world.ledger].reverse() }, T0 + 3000);
    expect(reversed.orders.get('order-1')).toEqual(forward.orders.get('order-1'));
    const sortedStock = (state: typeof forward) => [...state.stock.entries()].sort(([a], [b]) => a.localeCompare(b));
    expect(sortedStock(reversed)).toEqual(sortedStock(forward));
    expect(reversed.quotas.get('acc-farm')).toEqual(forward.quotas.get('acc-farm'));
    expect(reversed.stock.get('acc-farm:1001')).toEqual(forward.stock.get('acc-farm:1001'));
  });

  it('buildLedgerEntry menghasilkan id & waktu yang diberikan', () => {
    const { world } = setup500();
    const result = buildLedgerEntry(
      { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: null, units: 5, note: '  catatan  ' },
      contextOf(world),
      T0,
      'fixed-id',
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.entry.id).toBe('fixed-id');
      expect(result.value.entry.createdAt).toBe(new Date(T0).toISOString());
      expect(result.value.entry.note).toBe('catatan');
    }
  });

  it('membedakan gift yang belum diambil dari stok storage dan mengklaimnya sebagian', () => {
    const { world } = setupTwoOrders();
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: null, units: stk(200) }, { now: T0 });
    record(
      world,
      {
        kind: 'transfer',
        itemId: 1001,
        fromAccountId: 'acc-farm',
        toAccountId: 'acc-wh',
        orderId: null,
        units: stk(80),
        method: 'gift',
        pendingGift: true,
      },
      { now: T0 + 1000 },
    );

    let state = derive(world, T0 + 1000);
    expect(getStockInfo(state, 'acc-farm', 1001).stockUnits).toBe(stk(120));
    expect(getStockInfo(state, 'acc-wh', 1001)).toMatchObject({
      stockUnits: 0,
      pendingGiftUnits: stk(80),
      pendingGiftSends: 80,
    });
    expect(state.quotas.get('acc-farm')?.used).toBe(80);
    expect(getAvailableUnits(state, 'acc-wh', 1001, null)).toBe(0);
    expect(totalStockForItem(state, 1001)).toBe(stk(200));

    record(world, { kind: 'gift_claim', itemId: 1001, accountId: 'acc-wh', units: stk(30), sends: 30 }, { now: T0 + 2000 });
    state = derive(world, T0 + 2000);
    expect(getStockInfo(state, 'acc-wh', 1001)).toMatchObject({
      stockUnits: stk(30),
      pendingGiftUnits: stk(50),
      pendingGiftSends: 50,
      unreservedUnits: stk(30),
    });
    expect(totalStockForItem(state, 1001)).toBe(stk(200));

    const mismatchedClaim = record(
      world,
      { kind: 'gift_claim', itemId: 1001, accountId: 'acc-wh', units: 1, sends: 1 },
      { now: T0 + 2500, expectFailure: true },
    );
    expect(mismatchedClaim.ok).toBe(false);
    if (!mismatchedClaim.ok) expect(mismatchedClaim.errors[0]?.code).toBe('GIFT_COUNT_MISMATCH');

    const tooMuch = record(
      world,
      { kind: 'gift_claim', itemId: 1001, accountId: 'acc-wh', units: stk(51), sends: 51 },
      { now: T0 + 3000, expectFailure: true },
    );
    expect(tooMuch.ok).toBe(false);
    if (!tooMuch.ok) expect(tooMuch.errors[0]?.code).toBe('INSUFFICIENT_PENDING_GIFT');
  });

  it('tidak mengizinkan pembatalan klaim bila stok hasil klaim sudah dipakai', () => {
    const { world } = setupTwoOrders();
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: null, units: stk(50) }, { now: T0 });
    const gift = record(
      world,
      {
        kind: 'transfer',
        itemId: 1001,
        fromAccountId: 'acc-farm',
        toAccountId: 'acc-wh',
        orderId: null,
        units: stk(50),
        method: 'gift',
        pendingGift: true,
      },
      { now: T0 + 1000 },
    ).entry!;
    const claim = record(world, { kind: 'gift_claim', itemId: 1001, accountId: 'acc-wh', units: stk(50), sends: 50 }, { now: T0 + 2000 }).entry!;
    record(
      world,
      { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-wh', orderId: 'order-a', units: stk(50), method: 'gift' },
      { now: T0 + 3000 },
    );

    const reversal = buildReversal(gift.id, contextOf(world), T0 + 4000, uid('reversal'));
    expect(reversal.ok).toBe(false);

    const claimReversal = buildReversal(claim.id, contextOf(world), T0 + 4000, uid('reversal'));
    expect(claimReversal.ok).toBe(false);
  });

  it('bisa menandai stok storage lama sebagai gift tertunda tanpa mengubah total kepemilikan', () => {
    const { world } = setupTwoOrders();
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: null, units: stk(100) }, { now: T0 });
    record(
      world,
      {
        kind: 'transfer',
        itemId: 1001,
        fromAccountId: 'acc-farm',
        toAccountId: 'acc-wh',
        orderId: null,
        units: stk(100),
        method: 'trade',
      },
      { now: T0 + 1000 },
    );
    record(world, { kind: 'gift_pending', itemId: 1001, accountId: 'acc-wh', units: stk(40), sends: 40 }, { now: T0 + 2000 });

    const state = derive(world, T0 + 2000);
    expect(getStockInfo(state, 'acc-wh', 1001)).toMatchObject({
      stockUnits: stk(60),
      pendingGiftUnits: stk(40),
      pendingGiftSends: 40,
      unreservedUnits: stk(60),
    });
    expect(totalStockForItem(state, 1001)).toBe(stk(100));
  });

  it('membatasi inbox gudang hingga 1000 kiriman gift yang masih menunggu', () => {
    const { world } = setupTwoOrders();
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-farm', orderId: null, units: stk(1001) }, { now: T0 });
    record(
      world,
      {
        kind: 'transfer',
        itemId: 1001,
        fromAccountId: 'acc-farm',
        toAccountId: 'acc-wh',
        orderId: null,
        units: stk(1000),
        method: 'gift',
        pendingGift: true,
      },
      { now: T0 + 1000 },
    );
    const blocked = record(
      world,
      {
        kind: 'transfer',
        itemId: 1001,
        fromAccountId: 'acc-farm',
        toAccountId: 'acc-wh',
        orderId: null,
        units: stk(1),
        method: 'gift',
        pendingGift: true,
      },
      { now: T0 + 2000, expectFailure: true },
    );
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.errors[0]?.code).toBe('GIFT_INBOX_LIMIT');

    record(world, { kind: 'gift_claim', itemId: 1001, accountId: 'acc-wh', units: stk(1), sends: 1 }, { now: T0 + 3000 });
    expect(getStockInfo(derive(world, T0 + 3000), 'acc-wh', 1001).pendingGiftSends).toBe(999);
    record(
      world,
      {
        kind: 'transfer',
        itemId: 1001,
        fromAccountId: 'acc-farm',
        toAccountId: 'acc-wh',
        orderId: null,
        units: stk(1),
        method: 'gift',
        pendingGift: true,
      },
      { now: T0 + 4000 },
    );
    expect(getStockInfo(derive(world, T0 + 4000), 'acc-wh', 1001).pendingGiftSends).toBe(1000);
  });
});
