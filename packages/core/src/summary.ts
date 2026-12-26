import { effectiveStackSize, formatQty, isStackKnown, qtyUnitLabel } from './items.js';
import { ORDER_STATUS_LABELS } from './ledger.js';
import type { Customer, Order, OrderDerived } from './types.js';

export interface SummaryItem {
  id: number;
  name: string;
  stackSize: number | null;
}

export interface SummaryOrder {
  order: Order;
  derived: Pick<OrderDerived, 'deliveredUnits' | 'remainingUnits' | 'status'>;
  item: SummaryItem;
}

/**
 * Baris ringkasan satu pesanan, contoh:
 * "Pesanan 500 stk, terkirim 320 stk, sisa 180 stk".
 */
export function orderSummaryLine(order: Order, derived: SummaryOrder['derived'], item: SummaryItem): string {
  const stack = effectiveStackSize(item, order);
  return `Pesanan ${formatQty(order.quantityUnits, stack)}, terkirim ${formatQty(derived.deliveredUnits, stack)}, sisa ${formatQty(derived.remainingUnits, stack)}`;
}

/** Ringkasan lengkap satu pesanan untuk disalin sebagai bukti. */
export function formatOrderSummary(
  order: Order,
  derived: SummaryOrder['derived'],
  item: SummaryItem,
  customer?: Pick<Customer, 'nameIGN'> | null,
): string {
  const lines: string[] = [];
  const customerLabel = customer ? ` — ${customer.nameIGN}` : '';
  lines.push(`Pesanan ${item.name}${customerLabel}`);
  lines.push(orderSummaryLine(order, derived, item));
  lines.push(`Status: ${ORDER_STATUS_LABELS[derived.status]}`);
  if (order.paidAt) lines.push('Pembayaran: Lunas');
  return lines.join('\n');
}

/**
 * Ringkasan per pelanggan (semua pesanan yang tidak dibatalkan), siap disalin.
 */
export function formatCustomerSummary(
  customer: Pick<Customer, 'id' | 'nameIGN' | 'note'>,
  orders: readonly SummaryOrder[],
): string {
  const relevant = orders
    .filter((entry) => entry.order.customerId === customer.id && entry.derived.status !== 'batal')
    .sort(
      (a, b) =>
        a.order.dueDate.localeCompare(b.order.dueDate) ||
        a.order.createdAt.localeCompare(b.order.createdAt) ||
        a.order.id.localeCompare(b.order.id),
    );

  const header = customer.note.trim()
    ? `Ringkasan Pelanggan — ${customer.nameIGN} (${customer.note.trim()})`
    : `Ringkasan Pelanggan — ${customer.nameIGN}`;
  const lines: string[] = [header];

  if (relevant.length === 0) {
    lines.push('Belum ada pesanan.');
    return lines.join('\n');
  }

  for (const entry of relevant) {
    const { order, derived, item } = entry;
    lines.push(
      `- ${item.name}: ${orderSummaryLine(order, derived, item)} (${ORDER_STATUS_LABELS[derived.status]})`,
    );
    if (order.paidAt) {
      lines.push('  Pembayaran: Lunas');
    }
  }

  // Total lintas item hanya dijumlahkan bila satuannya sama (mis. semua stk).
  const stackOf = (e: SummaryOrder): number | null => effectiveStackSize(e.item, e.order);
  const labels = new Set(relevant.map((e) => qtyUnitLabel(stackOf(e))));
  const totalDelivered = relevant.reduce((sum, e) => sum + e.derived.deliveredUnits, 0);
  const totalRemaining = relevant.reduce((sum, e) => sum + e.derived.remainingUnits, 0);
  if (labels.size === 1) {
    const unit = [...labels][0];
    const allUnits = relevant.every((e) => isStackKnown(stackOf(e)));
    if (unit === 'item') {
      lines.push(
        `Total: ${relevant.length} pesanan · terkirim ${totalDelivered.toLocaleString('id-ID')} item · sisa ${totalRemaining.toLocaleString('id-ID')} item`,
      );
    } else if (allUnits) {
      // Jumlahkan dalam stk hanya jika semua item punya stack yang sama.
      const stacks = new Set(relevant.map((e) => stackOf(e)));
      if (stacks.size === 1) {
        const stack = [...stacks][0] as number;
        lines.push(
          `Total: ${relevant.length} pesanan · terkirim ${formatQty(totalDelivered, stack)} · sisa ${formatQty(totalRemaining, stack)}`,
        );
      } else {
        lines.push(
          `Total: ${relevant.length} pesanan · sisa ${relevant
            .map((e) => formatQty(e.derived.remainingUnits, stackOf(e)))
            .join(' + ')}`,
        );
      }
    }
  } else {
    lines.push(
      `Total: ${relevant.length} pesanan · sisa ${relevant
        .map((e) => formatQty(e.derived.remainingUnits, stackOf(e)))
        .join(' + ')}`,
    );
  }
  return lines.join('\n');
}

/** Ringkasan stok satu item dalam sebuah akun, mis. "12 stk (1.188 item)". */
export function accountStockLabel(units: number, stackSize: number | null | undefined): string {
  if (!isStackKnown(stackSize)) return formatQty(units, null);
  return `${formatQty(units, stackSize)} (${units.toLocaleString('id-ID')} item)`;
}
