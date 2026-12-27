import { JALUR_LABELS, LEDGER_KIND_LABELS, effectiveStackSize, formatQty, formatWibDateTime, formatWibTime, itemDisplayName } from '@toram/core';
import type { Account, Customer, LedgerEntry, LocalItem, Order } from '@toram/core';

export interface LedgerViewContext {
  items: readonly LocalItem[];
  accounts: readonly Account[];
  orders: readonly Order[];
  customers: readonly Customer[];
  ledger: readonly LedgerEntry[];
}

export type KindTone = 'teal' | 'amber' | 'red' | 'blue' | 'violet' | 'slate';

export const KIND_TONES: Record<LedgerEntry['kind'], KindTone> = {
  farming: 'teal',
  transfer: 'violet',
  gift_pending: 'amber',
  gift_claim: 'teal',
  delivery: 'blue',
  correction: 'amber',
  reversal: 'red',
};

export interface LedgerView {
  item: LocalItem | null;
  itemName: string;
  kindLabel: string;
  tone: KindTone;
  /** Ringkasan alur transaksi tanpa awalan waktu. */
  flow: string;
  /** Ringkasan siap tampil: waktu · alur. */
  summary: string;
  isReversed: boolean;
  isReversal: boolean;
  original: LedgerEntry | null;
}

/**
 * Terjemahkan satu entri ledger menjadi teks yang ramah pengguna:
 * jenis transaksi, item, akun asal/tujuan, pesanan, jumlah kiriman, dan kuota.
 */
export function describeLedgerEntry(
  entry: LedgerEntry,
  ctx: LedgerViewContext,
  options: { showDate?: boolean; language?: 'id' | 'en' } = {},
): LedgerView {
  const isReversal = entry.kind === 'reversal';
  const original = isReversal ? ctx.ledger.find((candidate) => candidate.id === entry.reversesId) ?? null : null;
  const isReversed = !isReversal && ctx.ledger.some((candidate) => candidate.kind === 'reversal' && candidate.reversesId === entry.id);
  const item = ctx.items.find((candidate) => candidate.id === entry.itemId) ?? null;
  const source = original ?? entry;
  const sourceOrder = source.orderId ? ctx.orders.find((candidate) => candidate.id === source.orderId) ?? null : null;
  const stack = effectiveStackSize(item, sourceOrder);
  const language = options.language ?? 'id';
  const accountName = (accountId: string | null): string =>
    accountId ? ctx.accounts.find((account) => account.id === accountId)?.name ?? 'Akun tidak ditemukan' : '—';
  const orderSuffix = (orderId: string | null): string => {
    if (!orderId) return '';
    const order = ctx.orders.find((candidate) => candidate.id === orderId);
    if (!order) return ' · pesanan tidak ditemukan';
    const customer = ctx.customers.find((candidate) => candidate.id === order.customerId);
    return ` · untuk ${customer?.nameIGN ?? 'pelanggan'}`;
  };

  const units = Math.abs(source.units);
  const qty = formatQty(units, stack);
  let flow: string;

  switch (source.kind) {
    case 'farming':
      flow = `+${qty} → ${accountName(source.toAccountId)}${orderSuffix(source.orderId)}`;
      break;
    case 'transfer':
      flow = `${qty}: ${accountName(source.fromAccountId)} → ${accountName(source.toAccountId)} · ${
        source.method ? JALUR_LABELS[source.method] : '—'
      }${source.pendingGift ? ' · menunggu di Gift' : ''}${orderSuffix(source.orderId)}`;
      break;
    case 'gift_claim':
      flow = `${qty}: Gift → storage ${accountName(source.toAccountId)}`;
      break;
    case 'gift_pending':
      flow = `${qty}: Storage → gift tertunda ${accountName(source.fromAccountId)}`;
      break;
    case 'delivery': {
      const order = source.orderId ? ctx.orders.find((candidate) => candidate.id === source.orderId) : undefined;
      const customer = order ? ctx.customers.find((candidate) => candidate.id === order.customerId) : undefined;
      const parts = [
        `${qty}: ${accountName(source.fromAccountId)} → ${customer?.nameIGN ?? 'pelanggan'}`,
        source.method ? JALUR_LABELS[source.method] : null,
        `${Math.abs(source.sends)} kiriman`,
        source.quotaUsed > 0 ? `kuota -${source.quotaUsed}` : null,
      ].filter((part): part is string => part !== null);
      flow = parts.join(' · ');
      break;
    }
    case 'correction': {
      const accountId = source.toAccountId ?? source.fromAccountId;
      flow = `${source.toAccountId ? '+' : '−'}${qty} koreksi stok · ${accountName(accountId)}`;
      break;
    }
    case 'reversal':
      flow = 'Pembatalan transaksi';
      break;
  }

  if (isReversal && original) {
    flow = `Membatalkan ${LEDGER_KIND_LABELS[original.kind]}: ${flow}`;
  }

  const ts = Date.parse(entry.createdAt);
  const timeLabel = Number.isNaN(ts) ? entry.createdAt : options.showDate ? formatWibDateTime(ts) : formatWibTime(ts);

  return {
    item,
    itemName: item ? itemDisplayName(item, language) : `Item #${entry.itemId}`,
    kindLabel: isReversal ? 'Pembatalan' : LEDGER_KIND_LABELS[entry.kind],
    tone: KIND_TONES[entry.kind],
    flow,
    summary: `${timeLabel} · ${flow}`,
    isReversed,
    isReversal,
    original,
  };
}
