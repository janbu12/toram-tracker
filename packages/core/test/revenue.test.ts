import { describe, expect, it } from 'vitest';
import { buildPaidRevenueSeries, buildRevenueByItem } from '../src/index.js';
import { makeOrder, wib } from './helpers.js';

describe('pendapatan berdasarkan pembayaran', () => {
  it('mengelompokkan pelunasan per tanggal kalender WIB dan mengisi hari tanpa pendapatan', () => {
    const now = wib(2026, 3, 1, 10);
    const series = buildPaidRevenueSeries(
      [
        makeOrder({ id: 'today', price: 250, paidAt: '2026-03-01T06:00:00.000Z' }),
        makeOrder({ id: 'yesterday', price: 100, paidAt: '2026-02-28T16:59:00.000Z' }),
        makeOrder({ id: 'unpaid', price: 900, paidAt: null }),
      ],
      now,
      'week',
    );

    expect(series).toHaveLength(7);
    expect(series[5]).toMatchObject({ key: '2026-02-28', value: 100 });
    expect(series[6]).toMatchObject({ key: '2026-03-01', value: 250 });
    expect(series.slice(0, 5).every((point) => point.value === 0)).toBe(true);
  });

  it('mengagregasi nilai tahunan per bulan dan hanya untuk 12 bulan berjalan', () => {
    const series = buildPaidRevenueSeries(
      [
        makeOrder({ id: 'current-month', price: 500, paidAt: '2026-03-01T06:00:00.000Z' }),
        makeOrder({ id: 'prior-month', price: 200, paidAt: '2026-02-28T16:59:00.000Z' }),
        makeOrder({ id: 'outside-range', price: 1000, paidAt: '2025-02-01T00:00:00.000Z' }),
      ],
      wib(2026, 3, 1, 10),
      'year',
    );

    expect(series).toHaveLength(12);
    expect(series.find((point) => point.key === '2026-02')?.value).toBe(200);
    expect(series.find((point) => point.key === '2026-03')?.value).toBe(500);
    expect(series[0]?.key).toBe('2025-04');
  });

  it('menampilkan item dengan pendapatan terbesar dan menggabungkan sisanya', () => {
    const orders = [
      makeOrder({ id: 'item-1', itemId: 1, price: 600, paidAt: '2026-03-01T06:00:00.000Z' }),
      makeOrder({ id: 'item-2', itemId: 2, price: 500, paidAt: '2026-03-01T06:00:00.000Z' }),
      makeOrder({ id: 'item-3', itemId: 3, price: 400, paidAt: '2026-03-01T06:00:00.000Z' }),
      makeOrder({ id: 'item-4', itemId: 4, price: 300, paidAt: '2026-03-01T06:00:00.000Z' }),
      makeOrder({ id: 'item-5', itemId: 5, price: 200, paidAt: '2026-03-01T06:00:00.000Z' }),
      makeOrder({ id: 'item-6', itemId: 6, price: 100, paidAt: '2026-03-01T06:00:00.000Z' }),
      makeOrder({ id: 'outside', itemId: 7, price: 1000, paidAt: '2026-02-01T00:00:00.000Z' }),
    ];
    const items = Array.from({ length: 6 }, (_, index) => ({
      id: index + 1,
      name: `English item ${index + 1}`,
      nameId: `Item Indonesia ${index + 1}`,
    }));

    const result = buildRevenueByItem(orders, items, wib(2026, 3, 1, 10), 'week', 'id', 2);

    expect(result).toHaveLength(3);
    expect(result[0]).toMatchObject({ key: '1', label: 'Item Indonesia 1', value: 600 });
    expect(result[1]).toMatchObject({ key: '2', value: 500 });
    expect(result[2]).toMatchObject({ key: 'other', label: 'Lainnya', value: 1000 });
  });
});
