import { DAY_MS, WIB_OFFSET_MINUTES } from './constants.js';

const WIB_OFFSET_MS = WIB_OFFSET_MINUTES * 60_000;

const MONTHS_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

const WEEKDAYS_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'] as const;

export interface WibParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
}

/** Pecah instan waktu menjadi komponen kalender WIB (UTC+7). */
export function wibParts(ts: number): WibParts {
  const d = new Date(ts + WIB_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    weekday: d.getUTCDay(),
  };
}

const pad2 = (n: number): string => String(n).padStart(2, '0');
const pad4 = (n: number): string => String(n).padStart(4, '0');

/** Tanggal kalender WIB pada instan tertentu, format YYYY-MM-DD. */
export function wibDateKey(ts: number): string {
  const p = wibParts(ts);
  return `${pad4(p.year)}-${pad2(p.month)}-${pad2(p.day)}`;
}

/** Tanggal hari ini di WIB, format YYYY-MM-DD. */
export function todayWib(now: number): string {
  return wibDateKey(now);
}

/** Ubah tanggal + jam dinding WIB menjadi instan UTC (ms). */
export function wibDateToUtcMs(dateKey: string, hour = 0, minute = 0, second = 0): number {
  const { y, m, d } = parseDateKeyOrThrow(dateKey);
  return Date.UTC(y, m - 1, d, hour, minute, second) - WIB_OFFSET_MS;
}

export interface DateKeyParts {
  y: number;
  m: number;
  d: number;
}

export function parseDateKey(key: string): DateKeyParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) {
    return null;
  }
  return { y, m, d };
}

function parseDateKeyOrThrow(key: string): DateKeyParts {
  const parsed = parseDateKey(key);
  if (!parsed) throw new Error(`Tanggal tidak valid: ${key}`);
  return parsed;
}

export function isValidDateKey(key: string): boolean {
  return parseDateKey(key) !== null;
}

/** Selisih hari kalender (a - b); negatif berarti a lebih awal. */
export function diffDateKeys(a: string, b: string): number {
  const pa = parseDateKeyOrThrow(a);
  const pb = parseDateKeyOrThrow(b);
  const ua = Date.UTC(pa.y, pa.m - 1, pa.d);
  const ub = Date.UTC(pb.y, pb.m - 1, pb.d);
  return Math.round((ua - ub) / DAY_MS);
}

export function addDaysToDateKey(key: string, days: number): string {
  const p = parseDateKeyOrThrow(key);
  const d = new Date(Date.UTC(p.y, p.m - 1, p.d + days));
  return `${pad4(d.getUTCFullYear())}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/** "25 Des 2026" dari tanggal YYYY-MM-DD atau ISO timestamp. */
export function formatWibDate(value: string): string {
  if (isValidDateKey(value)) {
    const { y, m, d } = parseDateKeyOrThrow(value);
    return `${d} ${MONTHS_ID[m - 1]} ${y}`;
  }
  const ts = Date.parse(value);
  if (Number.isNaN(ts)) return value;
  const p = wibParts(ts);
  return `${p.day} ${MONTHS_ID[p.month - 1]} ${p.year}`;
}

export function formatWibDateWithWeekday(ts: number): string {
  const p = wibParts(ts);
  return `${WEEKDAYS_ID[p.weekday]}, ${p.day} ${MONTHS_ID[p.month - 1]} ${p.year}`;
}

export function formatWibTime(ts: number): string {
  const p = wibParts(ts);
  return `${pad2(p.hour)}.${pad2(p.minute)} WIB`;
}

/** "25 Des 2026, 14.05 WIB" */
export function formatWibDateTime(iso: string | number): string {
  const ts = typeof iso === 'number' ? iso : Date.parse(iso);
  if (Number.isNaN(ts)) return String(iso);
  return `${formatWibDate(String(wibDateKey(ts)))}, ${formatWibTime(ts)}`;
}

/** Nilai untuk <input type="datetime-local"> berdasarkan jam dinding WIB. */
export function isoToWibInput(iso: string | null): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const p = wibParts(ts);
  return `${pad4(p.year)}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}`;
}

/** Kebalikan dari isoToWibInput: nilai datetime-local ditafsirkan sebagai WIB. */
export function wibInputToIso(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!match) return null;
  const [, ys, ms, ds, hs, mins] = match;
  const m = Number(ms);
  const d = Number(ds);
  const h = Number(hs);
  const min = Number(mins);
  if (m < 1 || m > 12 || d < 1 || d > 31 || h > 23 || min > 59) return null;
  return new Date(wibDateToUtcMs(`${ys}-${ms}-${ds}`, h, min)).toISOString();
}

export function parseHHMM(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isValidHHMM(value: string): boolean {
  return parseHHMM(value) !== null;
}

export function formatMinutesHHMM(minutes: number): string {
  const normalized = ((minutes % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(normalized / 60))}:${pad2(normalized % 60)}`;
}

/**
 * Kunci "hari gift" untuk sebuah instan waktu.
 *
 * Hari gift dimulai pada jam reset (default 03:00 WIB). Kiriman pukul 02.59
 * WIB masih milik hari gift sebelumnya.
 */
export function giftDayKey(ts: number, resetTime: string): string {
  const resetMinutes = parseHHMM(resetTime) ?? parseHHMM('03:00')!;
  return wibDateKey(ts - resetMinutes * 60_000);
}

export interface GiftDayWindow {
  startMs: number;
  endMs: number;
}

/** Rentang waktu absolut untuk sebuah hari gift. */
export function giftDayWindow(dayKey: string, resetTime: string): GiftDayWindow {
  const resetMinutes = parseHHMM(resetTime) ?? parseHHMM('03:00')!;
  const { y, m, d } = parseDateKeyOrThrow(dayKey);
  const startMs = Date.UTC(y, m - 1, d, 0, 0, 0) - WIB_OFFSET_MS + resetMinutes * 60_000;
  return { startMs, endMs: startMs + DAY_MS };
}

export interface DueDateInfo {
  /** Jumlah hari menuju tenggat relatif terhadap hari ini (WIB). */
  days: number;
  label: string;
  tone: 'overdue' | 'today' | 'soon' | 'normal';
}

export function describeDueDate(dueDate: string, now: number): DueDateInfo {
  const days = diffDateKeys(dueDate, todayWib(now));
  if (days < 0) {
    return { days, label: `Terlambat ${Math.abs(days)} hari`, tone: 'overdue' };
  }
  if (days === 0) return { days, label: 'Hari ini', tone: 'today' };
  if (days === 1) return { days, label: 'Besok', tone: 'soon' };
  if (days <= 3) return { days, label: `${days} hari lagi`, tone: 'soon' };
  return { days, label: `${days} hari lagi`, tone: 'normal' };
}

const numberFormatter = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const integerFormatter = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });

export function formatNumber(value: number, options?: { integer?: boolean }): string {
  if (!Number.isFinite(value)) return '—';
  return options?.integer ? integerFormatter.format(value) : numberFormatter.format(value);
}

export function formatSpina(value: number): string {
  return `${integerFormatter.format(Math.round(value))} spina`;
}
