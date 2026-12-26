import { deriveState, getOrderDerived, isTicketActive } from './ledger.js';
import type { ItemLookup } from './ledger.js';
import type { DerivationInput } from './ledger.js';
import { effectiveStackSize, isStackKnown } from './items.js';
import type { Account, Allocation, Order, UUID } from './types.js';

export interface AllocationSuggestionInput extends DerivationInput {
  orderId: UUID;
  items: readonly ItemLookup[];
  now: number;
}

export interface SuggestedTarget {
  accountId: UUID;
  targetUnits: number;
  /** Kapasitas gift hari ini (unit); null berarti tidak dibatasi. */
  capacityUnits: number | null;
  capped: boolean;
}

export interface AllocationSuggestion {
  orderId: UUID;
  remainingUnits: number;
  targets: SuggestedTarget[];
  totalTargetUnits: number;
  unassignedUnits: number;
  capacityLimited: boolean;
}

/**
 * Saran pembagian sisa pesanan ke akun farming.
 *
 * - Sisa dibagi rata (water-filling) antar akun farming aktif.
 * - Untuk pesanan jalur gift, tiap akun tanpa tiket dibatasi kapasitas gift
 *   hari ini (sisa kuota x ukuran stack). Akun bertiket tidak dibatasi.
 * - Jalur trade / "gift atau trade" tidak dibatasi kuota harian karena jumlah
 *   trade per hari tidak dibatasi.
 */
export function suggestAllocations(input: AllocationSuggestionInput): AllocationSuggestion {
  const derived = deriveState(input, input.now);
  const order = input.orders.find((o) => o.id === input.orderId);
  const farmingAccounts = input.accounts
    .filter((a) => a.role === 'farming' && !a.archivedAt)
    .sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) || a.name.localeCompare(b.name, 'id') || a.id.localeCompare(b.id),
    );

  if (!order) {
    return {
      orderId: input.orderId,
      remainingUnits: 0,
      targets: [],
      totalTargetUnits: 0,
      unassignedUnits: 0,
      capacityLimited: false,
    };
  }
  const orderDerived = getOrderDerived(derived, order.id);
  const remainingUnits = order.cancelledAt ? 0 : orderDerived.remainingUnits;
  const stackSize = effectiveStackSize(
    input.items.find((i) => i.id === order.itemId),
    order,
  );
  const giftCapped = order.deliveryMethod === 'gift' && isStackKnown(stackSize);

  const nodes = farmingAccounts.map((account: Account) => {
    let capacityUnits: number | null = null;
    if (giftCapped) {
      if (!isTicketActive(account, input.now)) {
        const quota = derived.quotas.get(account.id);
        const remainingQuota = quota ? quota.remaining : input.settings.giftLimitPerDay;
        capacityUnits = remainingQuota * (stackSize as number);
      }
    }
    return { accountId: account.id, capacityUnits, targetUnits: 0 };
  });

  let leftover = remainingUnits;
  while (leftover > 0) {
    const open = nodes.filter(
      (n) => n.capacityUnits === null || n.targetUnits < n.capacityUnits,
    );
    if (open.length === 0) break;
    const share = Math.floor(leftover / open.length);
    if (share === 0) {
      for (const node of open) {
        if (leftover === 0) break;
        if (node.capacityUnits === null || node.targetUnits < node.capacityUnits) {
          node.targetUnits += 1;
          leftover -= 1;
        }
      }
      break;
    }
    let progressed = false;
    for (const node of open) {
      const room =
        node.capacityUnits === null ? share : Math.min(share, node.capacityUnits - node.targetUnits);
      if (room > 0) {
        node.targetUnits += room;
        leftover -= room;
        progressed = true;
      }
    }
    if (!progressed) break;
  }

  const targets: SuggestedTarget[] = nodes.map((node) => ({
    accountId: node.accountId,
    targetUnits: node.targetUnits,
    capacityUnits: node.capacityUnits,
    capped: node.capacityUnits !== null && node.targetUnits >= node.capacityUnits,
  }));
  const totalTargetUnits = targets.reduce((sum, t) => sum + t.targetUnits, 0);
  const unassignedUnits = Math.max(0, remainingUnits - totalTargetUnits);
  return {
    orderId: order.id,
    remainingUnits,
    targets,
    totalTargetUnits,
    unassignedUnits,
    capacityLimited: giftCapped && unassignedUnits > 0,
  };
}

/** Total target alokasi (unit) untuk satu pesanan. */
export function totalAllocatedUnits(allocations: readonly Allocation[], orderId: UUID): number {
  return allocations.reduce((sum, a) => (a.orderId === orderId ? sum + a.targetUnits : sum), 0);
}

/** Ringkasan alokasi per akun untuk sebuah pesanan. */
export function allocationsForOrder(
  allocations: readonly Allocation[],
  orderId: UUID,
): Allocation[] {
  return allocations.filter((a) => a.orderId === orderId);
}

/** Pesanan aktif diurutkan menurut tenggat (yang paling mendesak lebih dulu). */
export function sortOrdersByPriority<T extends Pick<Order, 'dueDate' | 'createdAt' | 'id'>>(
  orders: readonly T[],
): T[] {
  return [...orders].sort(
    (a, b) =>
      a.dueDate.localeCompare(b.dueDate) ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id),
  );
}
