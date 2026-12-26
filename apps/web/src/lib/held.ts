import type { Allocation, LedgerEntry, Order, StockTarget } from '@toram/core';
import type { HeldLegacy } from './repository.js';

export interface HeldRelease {
  orders: Order[];
  allocations: Allocation[];
  ledger: LedgerEntry[];
  stockTargets: StockTarget[];
}

/**
 * Lepaskan data yang tertahan untuk satu item pribadi lama: pindahkan semua
 * rujukan item ke `replacementId`, keluarkan dari daftar tertahan, dan
 * kembalikan sisa data yang masih tertahan (null bila sudah kosong).
 */
export function releaseHeldItem(
  held: HeldLegacy,
  localId: number,
  replacementId: number,
): { held: HeldLegacy | null; released: HeldRelease } {
  const releasedOrders = held.orders
    .filter((o) => o.itemId === localId)
    .map((o) => ({ ...o, itemId: replacementId }));
  const releasedOrderIds = new Set(releasedOrders.map((o) => o.id));
  const releasedLedger = held.ledger
    .filter((e) => e.itemId === localId || (e.orderId !== null && releasedOrderIds.has(e.orderId)))
    .map((e) => ({ ...e, itemId: e.itemId === localId ? replacementId : e.itemId }));
  const releasedTargets = held.stockTargets
    .filter((t) => t.itemId === localId)
    .map((t) => ({ ...t, itemId: replacementId }));
  const releasedAllocations = held.allocations.filter((a) => releasedOrderIds.has(a.orderId));

  const released: HeldRelease = {
    orders: releasedOrders,
    allocations: releasedAllocations,
    ledger: releasedLedger,
    stockTargets: releasedTargets,
  };

  const remainingOrders = held.orders.filter((o) => o.itemId !== localId);
  const remainingLedger = held.ledger.filter(
    (e) => e.itemId !== localId && !(e.orderId !== null && releasedOrderIds.has(e.orderId)),
  );
  const remainingTargets = held.stockTargets.filter((t) => t.itemId !== localId);
  const remainingAllocations = held.allocations.filter((a) => !releasedOrderIds.has(a.orderId));
  const remainingItems = held.items.filter((i) => i.localId !== localId);

  const nextHeld: HeldLegacy | null =
    remainingItems.length > 0 || remainingOrders.length > 0 || remainingLedger.length > 0 || remainingTargets.length > 0
      ? {
          items: remainingItems,
          orders: remainingOrders,
          allocations: remainingAllocations,
          ledger: remainingLedger,
          stockTargets: remainingTargets,
        }
      : null;

  return { held: nextHeld, released };
}

function upsertById<T extends { id: string }>(list: readonly T[], item: T): T[] {
  const index = list.findIndex((entry) => entry.id === item.id);
  if (index === -1) return [...list, item];
  const next = [...list];
  next[index] = item;
  return next;
}

/** Gabungkan data yang dilepas ke koleksi aktif. */
export function mergeReleased(
  current: {
    orders: readonly Order[];
    allocations: readonly Allocation[];
    ledger: readonly LedgerEntry[];
    stockTargets: readonly StockTarget[];
  },
  released: HeldRelease,
): {
  orders: Order[];
  allocations: Allocation[];
  ledger: LedgerEntry[];
  stockTargets: StockTarget[];
} {
  let orders = [...current.orders];
  let allocations = [...current.allocations];
  let ledger = [...current.ledger];
  let stockTargets = [...current.stockTargets];
  for (const o of released.orders) orders = upsertById(orders, o);
  for (const a of released.allocations) allocations = upsertById(allocations, a);
  for (const e of released.ledger) ledger = upsertById(ledger, e);
  for (const t of released.stockTargets) stockTargets = upsertById(stockTargets, t);
  return { orders, allocations, ledger, stockTargets };
}
