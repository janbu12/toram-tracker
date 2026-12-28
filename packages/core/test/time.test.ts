import { describe, expect, it } from 'vitest';
import {
  addDaysToDateKey,
  describeDueDate,
  diffDateKeys,
  formatCustomerSummary,
  formatSpina,
  formatWibDate,
  formatWibDateTime,
  giftDayKey,
  giftDayWindow,
  isoToWibInput,
  parseBackup,
  searchItems,
  todayWib,
  wibDateToUtcMs,
  wibInputToIso,
} from '../src/index.js';
import { makeItem, makeOrder } from './helpers.js';
import { deriveState } from '../src/index.js';

describe('waktu WIB', () => {
  it('mengonversi jam dinding WIB ke UTC dengan benar', () => {
    expect(new Date(wibDateToUtcMs('2026-12-25', 3, 0)).toISOString()).toBe('2026-12-24T20:00:00.000Z');
    expect(todayWib(wibDateToUtcMs('2026-12-25', 0, 5))).toBe('2026-12-25');
    expect(todayWib(wibDateToUtcMs('2026-12-25', 23, 59))).toBe('2026-12-25');
    // 24:00 UTC tanggal 24 = 07:00 WIB tanggal 25.
    expect(todayWib(Date.parse('2026-12-24T19:30:00.000Z'))).toBe('2026-12-25');
  });

  it('hari gift berganti pukul 03.00 WIB: 02.59 masih hari sebelumnya', () => {
    const before = wibDateToUtcMs('2026-12-25', 2, 59);
    const after = wibDateToUtcMs('2026-12-25', 3, 0);
    expect(giftDayKey(before, '03:00')).toBe('2026-12-24');
    expect(giftDayKey(after, '03:00')).toBe('2026-12-25');
    const window = giftDayWindow('2026-12-24', '03:00');
    expect(window.startMs).toBe(wibDateToUtcMs('2026-12-24', 3, 0));
    expect(window.endMs).toBe(wibDateToUtcMs('2026-12-25', 3, 0));
    expect(window.endMs - window.startMs).toBe(24 * 60 * 60 * 1000);
  });

  it('jam reset dapat diubah di pengaturan', () => {
    const at0459 = wibDateToUtcMs('2026-12-25', 4, 59);
    const at0500 = wibDateToUtcMs('2026-12-25', 5, 0);
    expect(giftDayKey(at0459, '05:00')).toBe('2026-12-24');
    expect(giftDayKey(at0500, '05:00')).toBe('2026-12-25');
    // Reset tengah malam: hari gift = tanggal kalender WIB.
    expect(giftDayKey(wibDateToUtcMs('2026-12-25', 23, 59), '00:00')).toBe('2026-12-25');
    expect(giftDayKey(wibDateToUtcMs('2026-12-25', 0, 0), '00:00')).toBe('2026-12-25');
  });

  it('format tanggal & input datetime-local WIB', () => {
    expect(formatWibDate('2026-12-25')).toBe('25 Des 2026');
    expect(formatWibDateTime('2026-12-25T07:05:00.000Z')).toBe('25 Des 2026, 14.05 WIB');
    const iso = wibInputToIso('2027-01-24T03:00');
    expect(iso).toBe('2027-01-23T20:00:00.000Z');
    expect(isoToWibInput(iso)).toBe('2027-01-24T03:00');
    expect(wibInputToIso('bukan tanggal')).toBeNull();
  });

  it('memformat nilai uang sebagai spina, bukan rupiah', () => {
    expect(formatSpina(1234)).toBe('1.234 spina');
  });

  it('tenggat: terlambat, hari ini, besok, dan seterusnya', () => {
    const now = wibDateToUtcMs('2026-12-25', 10, 0);
    expect(describeDueDate('2026-12-24', now)).toMatchObject({ days: -1, tone: 'overdue', label: 'Terlambat 1 hari' });
    expect(describeDueDate('2026-12-25', now)).toMatchObject({ tone: 'today', label: 'Hari ini' });
    expect(describeDueDate('2026-12-26', now)).toMatchObject({ tone: 'soon', label: 'Besok' });
    expect(describeDueDate('2026-12-28', now)).toMatchObject({ tone: 'soon', label: '3 hari lagi' });
    expect(describeDueDate('2027-01-05', now).tone).toBe('normal');
    expect(diffDateKeys('2026-12-25', '2026-12-26')).toBe(-1);
    expect(addDaysToDateKey('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('ringkasan pelanggan', () => {
  it('menyusun teks bukti yang bisa disalin', () => {
    const stack = 99;
    const item = makeItem({ id: 1001, name: 'Bulu Serigala', stackSize: stack });
    const other = makeItem({ id: 1002, name: 'Cakar Beruang', stackSize: 99 });
    const order1 = makeOrder({ id: 'o1', customerId: 'c1', itemId: 1001, quantityUnits: 500 * stack, dueDate: '2026-12-27' });
    const order2 = makeOrder({ id: 'o2', customerId: 'c1', itemId: 1002, quantityUnits: 100 * stack, dueDate: '2026-12-28', paidAt: '2026-12-25T01:00:00.000Z' });
    const derived = deriveState(
      {
        accounts: [],
        orders: [order1, order2],
        ledger: [],
        settings: { giftLimitPerDay: 100, giftResetTime: '03:00', tradeMaxStacksPerTrade: 4 },
      },
      Date.parse('2026-12-25T03:00:00.000Z'),
    );
    void derived;
    const summary = formatCustomerSummary(
      { id: 'c1', nameIGN: 'Budi', note: 'IGN: Budi#123' },
      [
        { order: order1, derived: { deliveredUnits: 320 * stack, remainingUnits: 180 * stack, status: 'sebagian_terkirim' }, item },
        { order: order2, derived: { deliveredUnits: 100 * stack, remainingUnits: 0, status: 'selesai' }, item: other },
      ],
    );
    expect(summary).toContain('Ringkasan Pelanggan — Budi (IGN: Budi#123)');
    expect(summary).toContain('Bulu Serigala: Pesanan 500 stk, terkirim 320 stk, sisa 180 stk (Sebagian Terkirim)');
    expect(summary).toContain('Pembayaran: Lunas');
    expect(summary).toContain('Total: 2 pesanan · terkirim 420 stk · sisa 180 stk');
  });
});

describe('validasi cadangan', () => {
  it('menolak format asing dan laporan integritas yang rusak', () => {
    expect(parseBackup({ hello: 'world' }).ok).toBe(false);
    const bad = parseBackup({
      format: 'toram-tracker-backup',
      schemaVersion: 1,
      exportedAt: '2026-12-25T00:00:00.000Z',
      appVersion: '1.1.0',
      data: {
        accounts: [],
        customers: [],
        orders: [
          {
            id: 'o1', customerId: 'missing', itemId: 10, quantityUnits: 10, price: 1, dueDate: '2026-12-25',
            deliveryMethod: 'gift', notes: '', cancelledAt: null, paidAt: null,
            createdAt: '2026-12-25T00:00:00.000Z', updatedAt: '2026-12-25T00:00:00.000Z',
          },
        ],
        allocations: [],
        ledger: [],
        stockTargets: [],
        settings: { giftLimitPerDay: 100, giftResetTime: '03:00', tradeMaxStacksPerTrade: 4 },
        items: [],
      },
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.join(' ')).toContain('pelanggan tidak ditemukan');
  });
});

describe('pencarian tidak error untuk katalog besar', () => {
  it('mengembalikan hasil terbatas', () => {
    const items = Array.from({ length: 300 }, (_, i) => makeItem({ id: i + 1, name: `Item Uji ${i + 1}`, stackSize: null }));
    expect(searchItems(items, 'item uji', 25)).toHaveLength(25);
  });
});
