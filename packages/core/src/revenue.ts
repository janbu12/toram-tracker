import { addDaysToDateKey, formatWibDate, wibDateKey, wibParts } from './time.js';
import { itemDisplayName } from './items.js';
import type { Order } from './types.js';

export type RevenuePeriod = 'week' | 'month' | 'year';

export interface RevenuePoint {
  key: string;
  label: string;
  title: string;
  value: number;
}

/**
 * Revenue follows the recorded payment date (paidAt), grouped by WIB calendar
 * day or month. Orders without a payment timestamp do not count as income.
 */
export function buildPaidRevenueSeries(
  orders: readonly Pick<Order, 'paidAt' | 'price'>[],
  now: number,
  period: RevenuePeriod,
): RevenuePoint[] {
  const points: RevenuePoint[] = [];

  if (period === 'year') {
    const { year, month } = wibParts(now);
    for (let offset = 11; offset >= 0; offset -= 1) {
      const date = new Date(Date.UTC(year, month - 1 - offset, 1));
      const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
      const title = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
      const label = new Intl.DateTimeFormat('id-ID', { month: 'short', timeZone: 'UTC' }).format(date);
      points.push({ key, label, title, value: 0 });
    }
  } else {
    const endKey = wibDateKey(now);
    const days = period === 'week' ? 7 : 30;
    for (let offset = days - 1; offset >= 0; offset -= 1) {
      const key = addDaysToDateKey(endKey, -offset);
      const date = new Date(`${key}T00:00:00.000Z`);
      const label =
        period === 'week'
          ? new Intl.DateTimeFormat('id-ID', { weekday: 'short', timeZone: 'UTC' }).format(date)
          : String(date.getUTCDate());
      points.push({ key, label, title: formatWibDate(key), value: 0 });
    }
  }

  const pointByKey = new Map(points.map((point) => [point.key, point]));
  for (const order of orders) {
    if (!order.paidAt || !Number.isFinite(order.price) || order.price <= 0) continue;
    const paidAt = Date.parse(order.paidAt);
    if (!Number.isFinite(paidAt)) continue;
    const dayKey = wibDateKey(paidAt);
    const key = period === 'year' ? dayKey.slice(0, 7) : dayKey;
    const point = pointByKey.get(key);
    if (point) point.value += order.price;
  }

  return points;
}

/** Pendapatan lunas per item dalam rentang yang sama dengan grafik tren. */
export function buildRevenueByItem(
  orders: readonly Pick<Order, 'itemId' | 'paidAt' | 'price'>[],
  items: readonly { id: number; name: string; nameId?: string | null }[],
  now: number,
  period: RevenuePeriod,
  language: 'id' | 'en' = 'id',
  limit = 5,
): RevenuePoint[] {
  const bucketKeys = new Set(buildPaidRevenueSeries(orders, now, period).map((point) => point.key));
  const totals = new Map<number, number>();

  for (const order of orders) {
    if (!order.paidAt || !Number.isFinite(order.price) || order.price <= 0) continue;
    const paidAt = Date.parse(order.paidAt);
    if (!Number.isFinite(paidAt)) continue;
    const dayKey = wibDateKey(paidAt);
    const key = period === 'year' ? dayKey.slice(0, 7) : dayKey;
    if (!bucketKeys.has(key)) continue;
    totals.set(order.itemId, (totals.get(order.itemId) ?? 0) + order.price);
  }

  const itemById = new Map(items.map((item) => [item.id, item]));
  const rows = [...totals.entries()]
    .map(([itemId, value]) => {
      const item = itemById.get(itemId);
      const label = item ? itemDisplayName(item, language) : `Item #${itemId}`;
      return { key: String(itemId), label, title: `${label} (#${itemId})`, value };
    })
    .sort((a, b) => b.value - a.value || Number(a.key) - Number(b.key));
  const topRows = rows.slice(0, Math.max(0, limit));
  const otherTotal = rows.slice(topRows.length).reduce((sum, row) => sum + row.value, 0);

  if (otherTotal > 0) {
    topRows.push({ key: 'other', label: 'Lainnya', title: 'Item lainnya', value: otherTotal });
  }
  return topRows;
}
