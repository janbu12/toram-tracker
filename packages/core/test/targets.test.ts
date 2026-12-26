import { describe, expect, it } from 'vitest';
import { formatQty, suggestAllocations } from '../src/index.js';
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

function baseWorld(overrides: Parameters<typeof makeWorld>[0] = {}) {
  const item = makeItem({ id: 1001, stackSize: STACK });
  const farmerA = makeAccount({
    id: 'acc-a', name: 'Farmer A', role: 'farming', createdAt: new Date(T0).toISOString(),
  });
  const farmerB = makeAccount({
    id: 'acc-b', name: 'Farmer B', role: 'farming', createdAt: new Date(T0 + 1000).toISOString(),
  });
  const warehouse = makeAccount({
    id: 'acc-wh', name: 'Gudang', role: 'gudang', createdAt: new Date(T0 + 2000).toISOString(),
  });
  const order = makeOrder({
    id: 'order-1', customerId: 'cust-1', itemId: 1001, quantityUnits: stk(500), dueDate: '2026-12-28',
  });
  return makeWorld({
    accounts: [farmerA, farmerB, warehouse],
    customers: [makeCustomer({ id: 'cust-1' })],
    orders: [order],
    items: [item],
    ...overrides,
  });
}

describe('suggestAllocations', () => {
  it('membagi rata sisa pesanan ke akun farming (jalur trade tidak dibatasi kuota)', () => {
    const world = baseWorld();
    world.orders = world.orders.map((o) => ({ ...o, deliveryMethod: 'trade' }));
    const suggestion = suggestAllocations({ ...world, orderId: 'order-1', now: T0 });
    expect(suggestion.remainingUnits).toBe(stk(500));
    expect(suggestion.targets.map((t) => [t.accountId, t.targetUnits])).toEqual([
      ['acc-a', stk(250)],
      ['acc-b', stk(250)],
    ]);
    expect(suggestion.unassignedUnits).toBe(0);
    expect(suggestion.capacityLimited).toBe(false);
  });

  it('jalur gift membatasi target sesuai sisa kuota hari ini', () => {
    const world = baseWorld();
    world.orders = world.orders.map((o) => ({ ...o, deliveryMethod: 'gift' }));
    const suggestion = suggestAllocations({ ...world, orderId: 'order-1', now: T0 });
    expect(suggestion.targets.map((t) => [t.accountId, t.targetUnits, t.capped])).toEqual([
      ['acc-a', stk(100), true],
      ['acc-b', stk(100), true],
    ]);
    expect(suggestion.totalTargetUnits).toBe(stk(200));
    expect(suggestion.unassignedUnits).toBe(stk(300));
    expect(suggestion.capacityLimited).toBe(true);
  });

  it('akun dengan tiket aktif tidak dibatasi kapasitas gift', () => {
    const world = baseWorld();
    world.orders = world.orders.map((o) => ({ ...o, deliveryMethod: 'gift' }));
    world.accounts = world.accounts.map((a) =>
      a.id === 'acc-b' ? { ...a, ticketActiveUntil: new Date(wib(2027, 1, 20)).toISOString() } : a,
    );
    const suggestion = suggestAllocations({ ...world, orderId: 'order-1', now: T0 });
    // B tidak dibatasi; A dibatasi 100 stk; sisa 400 stk semuanya ke B.
    expect(suggestion.targets.map((t) => [t.accountId, t.targetUnits, t.capped])).toEqual([
      ['acc-a', stk(100), true],
      ['acc-b', stk(400), false],
    ]);
    expect(suggestion.unassignedUnits).toBe(0);
  });

  it('memperhitungkan kuota yang sudah terpakai dan sisa pesanan setelah pengiriman', () => {
    const world = baseWorld();
    world.orders = world.orders.map((o) => ({ ...o, deliveryMethod: 'gift', quantityUnits: stk(50) }));
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-a', orderId: null, units: stk(100) }, { now: T0 });
    record(
      world,
      { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-a', orderId: 'order-1', units: stk(20), method: 'gift' },
      { now: T0 + 1000 },
    );
    const suggestion = suggestAllocations({ ...world, orderId: 'order-1', now: T0 + 2000 });
    expect(suggestion.remainingUnits).toBe(stk(30));
    // A sisa kuota 80, B 100 -> target dibagi rata 15 stk masing-masing.
    expect(suggestion.targets.map((t) => [t.accountId, t.targetUnits, t.capped])).toEqual([
      ['acc-a', stk(15), false],
      ['acc-b', stk(15), false],
    ]);
  });

  it('pembagian unit tidak rata tetap menjumlah tepat', () => {
    const world = baseWorld();
    world.orders = world.orders.map((o) => ({ ...o, deliveryMethod: 'trade', quantityUnits: 100 }));
    const suggestion = suggestAllocations({ ...world, orderId: 'order-1', now: T0 });
    expect(suggestion.targets.map((t) => t.targetUnits)).toEqual([50, 50]);
    world.orders = world.orders.map((o) => ({ ...o, quantityUnits: 101 }));
    const odd = suggestAllocations({ ...world, orderId: 'order-1', now: T0 });
    expect(odd.targets.map((t) => t.targetUnits)).toEqual([51, 50]);
    expect(odd.totalTargetUnits).toBe(101);
  });

  it('mengabaikan akun gudang, akun arsip, dan akun farming yang tidak ada', () => {
    const world = baseWorld();
    world.accounts = world.accounts.map((a) => (a.id === 'acc-b' ? { ...a, archivedAt: new Date(T0).toISOString() } : a));
    const suggestion = suggestAllocations({ ...world, orderId: 'order-1', now: T0 });
    expect(suggestion.targets.map((t) => t.accountId)).toEqual(['acc-a']);
    expect(suggestion.targets[0]?.targetUnits).toBe(stk(500));
  });

  it('tanpa akun farming, seluruh sisa belum teralokasi', () => {
    const world = baseWorld({ accounts: [] });
    const suggestion = suggestAllocations({ ...world, orderId: 'order-1', now: T0 });
    expect(suggestion.targets).toEqual([]);
    expect(suggestion.unassignedUnits).toBe(stk(500));
  });

  it('pesanan batal atau selesai tidak disarankan target', () => {
    const world = baseWorld();
    world.orders = world.orders.map((o) => ({ ...o, cancelledAt: new Date(T0).toISOString() }));
    const suggestion = suggestAllocations({ ...world, orderId: 'order-1', now: T0 });
    expect(suggestion.remainingUnits).toBe(0);
    expect(suggestion.targets.every((t) => t.targetUnits === 0)).toBe(true);
  });

  it('progres target per akun = terkirim + stok dialokasikan, tidak melebihi pesanan', () => {
    const world = baseWorld();
    record(world, { kind: 'farming', itemId: 1001, accountId: 'acc-a', orderId: 'order-1', units: stk(120) }, { now: T0 });
    record(world, { kind: 'delivery', itemId: 1001, fromAccountId: 'acc-a', orderId: 'order-1', units: stk(20), method: 'trade' }, { now: T0 + 1000 });
    const derived = derive(world, T0 + 1000);
    const od = derived.orders.get('order-1')!;
    expect(od.progressByAccount['acc-a']).toBe(stk(120));
    expect(od.deliveredByAccount['acc-a']).toBe(stk(20));
    expect(od.reservedByAccount['acc-a']).toBe(stk(100));
    expect(formatQty(od.remainingUnits, STACK)).toBe('480 stk');
  });
});
