import { describe, expect, it } from 'vitest';
import { buildItemStockOverviews } from '../src/index.js';
import { derive, makeAccount, makeItem, makeOrder, makeWorld, record, stk, wib } from './helpers.js';

describe('buildItemStockOverviews', () => {
  it('menggabungkan total stok per item lintas gudang, gift tertunda, dan akun farming', () => {
    const gudang = makeAccount({ id: 'g1', name: 'Gudang A', role: 'gudang' });
    const f1 = makeAccount({ id: 'f1', name: 'Farming 1', role: 'farming' });
    const f2 = makeAccount({ id: 'f2', name: 'Farming 2', role: 'farming' });
    const birdWing = makeItem({ id: 10, name: 'Bird Wing', stackSize: 99 });
    const order = makeOrder({ id: 'o1', itemId: 10, quantityUnits: stk(500) });

    const world = makeWorld({
      accounts: [gudang, f1, f2],
      orders: [order],
      items: [birdWing],
    });

    const t = wib(2026, 12, 28, 10);
    record(world, { kind: 'farming', itemId: 10, accountId: 'f1', orderId: null, units: stk(200) }, { now: t });
    record(world, { kind: 'farming', itemId: 10, accountId: 'f2', orderId: null, units: stk(100) }, { now: t + 1000 });
    record(
      world,
      {
        kind: 'transfer',
        itemId: 10,
        fromAccountId: 'f1',
        toAccountId: 'g1',
        orderId: null,
        units: stk(40),
        method: 'trade',
      },
      { now: t + 2000 },
    );
    record(
      world,
      {
        kind: 'transfer',
        itemId: 10,
        fromAccountId: 'f1',
        toAccountId: 'g1',
        orderId: null,
        units: stk(60),
        method: 'gift',
        pendingGift: true,
      },
      { now: t + 3000 },
    );

    const derived = derive(world, t + 4000);
    const overviews = buildItemStockOverviews(world.accounts, derived);
    expect(overviews).toHaveLength(1);
    const row = overviews[0]!;
    expect(row.itemId).toBe(10);
    expect(row.storageUnits).toBe(stk(240));
    expect(row.pendingGiftUnits).toBe(stk(60));
    expect(row.pendingGiftSends).toBe(60);
    expect(row.totalUnits).toBe(stk(300));
    expect(row.accounts.map((entry) => entry.account.name)).toEqual(['Gudang A', 'Farming 1', 'Farming 2']);
    expect(row.accounts[0]!.stockUnits).toBe(stk(40));
    expect(row.accounts[0]!.pendingGiftUnits).toBe(stk(60));
  });
});
