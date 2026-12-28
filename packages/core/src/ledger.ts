import { LIMITS, MAX_PENDING_GIFTS_PER_ACCOUNT, MAX_UNITS_PER_ENTRY } from './constants.js';
import { calculateSends, effectiveStackSize, isStackKnown } from './items.js';
import { giftDayKey, giftDayWindow } from './time.js';
import type {
  Account,
  DerivedState,
  DomainError,
  GameSettings,
  Jalur,
  LedgerEntry,
  LocalItem,
  Order,
  OrderDerived,
  OrderStatus,
  QuotaInfo,
  Result,
  StockInfo,
  StockTarget,
  UUID,
} from './types.js';

/** Aturan hitung yang dipakai deriveState (berasal dari pengaturan game admin). */
export type GameRuleSettings = Pick<
  GameSettings,
  'giftLimitPerDay' | 'giftResetTime' | 'tradeMaxStacksPerTrade'
>;

/* ------------------------------------------------------------------ */
/* Label                                                               */
/* ------------------------------------------------------------------ */

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  antre: 'Antre',
  farming: 'Farming',
  siap_kirim: 'Siap Kirim',
  sebagian_terkirim: 'Sebagian Terkirim',
  selesai: 'Selesai',
  batal: 'Batal',
};

export const LEDGER_KIND_LABELS: Record<LedgerEntry['kind'], string> = {
  farming: 'Farming',
  transfer: 'Transfer',
  gift_pending: 'Ditandai Gift',
  gift_claim: 'Pengambilan Gift',
  delivery: 'Pengiriman',
  correction: 'Koreksi Stok',
  reversal: 'Pembatalan',
};

export const JALUR_LABELS: Record<Jalur, string> = {
  gift: 'Gift',
  trade: 'Trade',
};

export const DELIVERY_METHOD_LABELS: Record<Order['deliveryMethod'], string> = {
  gift: 'Gift',
  trade: 'Trade',
  either: 'Gift atau Trade',
};

/* ------------------------------------------------------------------ */
/* Helper stok                                                         */
/* ------------------------------------------------------------------ */

export function stockKey(accountId: UUID, itemId: number): string {
  return `${accountId}:${itemId}`;
}

const EMPTY_STOCK: StockInfo = {
  stockUnits: 0,
  pendingGiftUnits: 0,
  pendingGiftSends: 0,
  reservedUnits: 0,
  unreservedUnits: 0,
  reservedByOrder: {},
};

export function getStockInfo(state: DerivedState, accountId: UUID, itemId: number): StockInfo {
  return state.stock.get(stockKey(accountId, itemId)) ?? EMPTY_STOCK;
}

export function getOrderDerived(state: DerivedState, orderId: UUID): OrderDerived {
  return (
    state.orders.get(orderId) ?? {
      orderId,
      deliveredUnits: 0,
      remainingUnits: 0,
      status: 'antre',
      reservedTotalUnits: 0,
      reservedByAccount: {},
      deliveredByAccount: {},
      progressByAccount: {},
    }
  );
}

/** Stok yang boleh dikeluarkan dari akun untuk pesanan tertentu (atau umum). */
export function getAvailableUnits(
  state: DerivedState,
  accountId: UUID,
  itemId: number,
  orderId: UUID | null,
): number {
  const info = getStockInfo(state, accountId, itemId);
  return info.unreservedUnits + (orderId ? info.reservedByOrder[orderId] ?? 0 : 0);
}

/** Jumlah unit yang sudah "terkumpul" untuk sebuah pesanan dari satu akun. */
export function progressUnitsForAccount(
  state: DerivedState,
  orderId: UUID,
  accountId: UUID,
): number {
  return getOrderDerived(state, orderId).progressByAccount[accountId] ?? 0;
}

/* ------------------------------------------------------------------ */
/* Pembagian proporsional (metode sisa terbesar)                       */
/* ------------------------------------------------------------------ */

export interface WeightedKey {
  key: string;
  weight: number;
}

/**
 * Bagi `total` bulat secara proporsional terhadap bobot, tanpa melebihi bobot.
 * Sisa pembulatan diberikan ke bobot dengan pecahan terbesar.
 */
export function distributeProportional(
  total: number,
  entries: readonly WeightedKey[],
): Map<string, number> {
  const result = new Map<string, number>();
  const positive = entries.filter((e) => e.weight > 0);
  if (total <= 0 || positive.length === 0) return result;

  const weightSum = positive.reduce((sum, e) => sum + e.weight, 0);
  const toDistribute = Math.min(total, weightSum);
  const rows = positive.map((e) => {
    const exact = (toDistribute * e.weight) / weightSum;
    const floor = Math.floor(exact);
    return { key: e.key, weight: e.weight, value: floor, fraction: exact - floor };
  });
  const assigned = rows.reduce((sum, r) => sum + r.value, 0);
  let leftover = toDistribute - assigned;

  const byFraction = [...rows].sort(
    (a, b) => b.fraction - a.fraction || b.weight - a.weight || a.key.localeCompare(b.key),
  );
  for (const row of byFraction) {
    if (leftover <= 0) break;
    if (row.value < row.weight) {
      row.value += 1;
      leftover -= 1;
    }
  }
  // Pengaman bila masih ada sisa (seharusnya tidak terjadi).
  if (leftover > 0) {
    for (const row of rows) {
      while (leftover > 0 && row.value < row.weight) {
        row.value += 1;
        leftover -= 1;
      }
    }
  }
  for (const row of rows) {
    if (row.value > 0) result.set(row.key, row.value);
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Derivasi state dari ledger                                          */
/* ------------------------------------------------------------------ */

export interface DerivationInput {
  accounts: readonly Account[];
  orders: readonly Order[];
  ledger: readonly LedgerEntry[];
  stockTargets?: readonly StockTarget[];
  settings: GameRuleSettings;
}

export function isTicketActive(account: Pick<Account, 'ticketActiveUntil'>, now: number): boolean {
  if (!account.ticketActiveUntil) return false;
  const ts = Date.parse(account.ticketActiveUntil);
  return Number.isFinite(ts) && now < ts;
}

interface OrderAccumulator {
  deliveredUnits: number;
  deliveredByAccount: Map<UUID, number>;
  rawBuckets: Map<UUID, number>;
}

/**
 * Hitung seluruh angka turunan (stok, reservasi per pesanan, progres, kuota,
 * status) dari ledger. Tidak ada angka stok/kuota yang disimpan terpisah.
 */
export function deriveState(input: DerivationInput, now: number): DerivedState {
  const entries = input.ledger;
  const reversalByOriginalId = new Map<UUID, LedgerEntry>();
  for (const entry of entries) {
    if (entry.kind === 'reversal' && entry.reversesId) {
      reversalByOriginalId.set(entry.reversesId, entry);
    }
  }
  const activeEntries = entries.filter(
    (e) => e.kind !== 'reversal' && !reversalByOriginalId.has(e.id),
  );
  const reversedEntryIds = new Set<UUID>(reversalByOriginalId.keys());

  /* 1. Stok per akun-item */
  const stock = new Map<string, StockInfo>();
  const ensureStock = (accountId: UUID, itemId: number): StockInfo => {
    const key = stockKey(accountId, itemId);
    let info = stock.get(key);
    if (!info) {
      info = {
        stockUnits: 0,
        pendingGiftUnits: 0,
        pendingGiftSends: 0,
        reservedUnits: 0,
        unreservedUnits: 0,
        reservedByOrder: {},
      };
      stock.set(key, info);
    }
    return info;
  };

  for (const entry of activeEntries) {
    if (entry.kind === 'transfer' && entry.pendingGift) {
      if (entry.fromAccountId) ensureStock(entry.fromAccountId, entry.itemId).stockUnits -= entry.units;
      if (entry.toAccountId) {
        const info = ensureStock(entry.toAccountId, entry.itemId);
        info.pendingGiftUnits += entry.units;
        info.pendingGiftSends += entry.sends;
      }
      continue;
    }
    if (entry.kind === 'gift_claim') {
      if (entry.toAccountId) {
        const info = ensureStock(entry.toAccountId, entry.itemId);
        info.stockUnits += entry.units;
        info.pendingGiftUnits -= entry.units;
        info.pendingGiftSends -= entry.sends;
      }
      continue;
    }
    if (entry.kind === 'gift_pending') {
      if (entry.fromAccountId) {
        const info = ensureStock(entry.fromAccountId, entry.itemId);
        info.stockUnits -= entry.units;
        info.pendingGiftUnits += entry.units;
        info.pendingGiftSends += entry.sends;
      }
      continue;
    }
    if (entry.toAccountId) ensureStock(entry.toAccountId, entry.itemId).stockUnits += entry.units;
    if (entry.fromAccountId) ensureStock(entry.fromAccountId, entry.itemId).stockUnits -= entry.units;
  }

  /* 2. Akumulasi per pesanan: terkirim, terkirim per akun, bucket alokasi */
  const accumulators = new Map<UUID, OrderAccumulator>();
  const ensureOrderAcc = (orderId: UUID): OrderAccumulator => {
    let acc = accumulators.get(orderId);
    if (!acc) {
      acc = { deliveredUnits: 0, deliveredByAccount: new Map(), rawBuckets: new Map() };
      accumulators.set(orderId, acc);
    }
    return acc;
  };

  for (const entry of activeEntries) {
    if (!entry.orderId) continue;
    const acc = ensureOrderAcc(entry.orderId);
    if (entry.kind === 'delivery') {
      acc.deliveredUnits += entry.units;
      if (entry.fromAccountId) {
        acc.deliveredByAccount.set(
          entry.fromAccountId,
          (acc.deliveredByAccount.get(entry.fromAccountId) ?? 0) + entry.units,
        );
      }
    }
    // Farming, transfer, dan delivery yang tertaut pesanan membentuk klaim stok.
    if (entry.toAccountId) {
      acc.rawBuckets.set(entry.toAccountId, (acc.rawBuckets.get(entry.toAccountId) ?? 0) + entry.units);
    }
    if (entry.fromAccountId) {
      acc.rawBuckets.set(
        entry.fromAccountId,
        (acc.rawBuckets.get(entry.fromAccountId) ?? 0) - entry.units,
      );
    }
  }

  /* 3. Reservasi stok per pesanan aktif, diurutkan menurut tenggat */
  const accountsWithItems = new Map<number, Map<UUID, number>>();
  for (const [key, info] of stock) {
    const sep = key.indexOf(':');
    const accountId = key.slice(0, sep);
    const itemId = Number(key.slice(sep + 1));
    let byAccount = accountsWithItems.get(itemId);
    if (!byAccount) {
      byAccount = new Map();
      accountsWithItems.set(itemId, byAccount);
    }
    byAccount.set(accountId, info.stockUnits);
  }

  const activeOrdersForReservation = input.orders
    .filter((order) => {
      if (order.cancelledAt) return false;
      const delivered = accumulators.get(order.id)?.deliveredUnits ?? 0;
      return delivered < order.quantityUnits;
    })
    .sort(
      (a, b) =>
        a.dueDate.localeCompare(b.dueDate) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    );

  const reservedByOrder = new Map<UUID, Map<UUID, number>>();
  const ordersByItem = new Map<number, Order[]>();
  for (const order of activeOrdersForReservation) {
    const list = ordersByItem.get(order.itemId) ?? [];
    list.push(order);
    ordersByItem.set(order.itemId, list);
  }

  for (const [itemId, orders] of ordersByItem) {
    const available = accountsWithItems.get(itemId) ?? new Map<UUID, number>();
    for (const order of orders) {
      const acc = accumulators.get(order.id);
      const remaining = order.quantityUnits - (acc?.deliveredUnits ?? 0);
      if (remaining <= 0) continue;
      const eligible: WeightedKey[] = [];
      if (acc) {
        for (const [accountId, raw] of acc.rawBuckets) {
          if (raw <= 0) continue;
          const availableUnits = available.get(accountId) ?? 0;
          const weight = Math.min(raw, availableUnits);
          if (weight > 0) eligible.push({ key: accountId, weight });
        }
      }
      if (eligible.length === 0) continue;
      const totalEligible = eligible.reduce((sum, e) => sum + e.weight, 0);
      const granted = Math.min(remaining, totalEligible);
      const distribution = distributeProportional(granted, eligible);
      if (distribution.size === 0) continue;
      reservedByOrder.set(order.id, distribution);
      for (const [accountId, reserved] of distribution) {
        available.set(accountId, (available.get(accountId) ?? 0) - reserved);
        const info = ensureStock(accountId, itemId);
        info.reservedUnits += reserved;
        info.reservedByOrder[order.id] = (info.reservedByOrder[order.id] ?? 0) + reserved;
      }
    }
  }

  for (const info of stock.values()) {
    info.unreservedUnits = info.stockUnits - info.reservedUnits;
  }

  /* 4. Ringkasan per pesanan */
  const orders = new Map<UUID, OrderDerived>();
  for (const order of input.orders) {
    const acc = accumulators.get(order.id);
    const deliveredUnits = acc?.deliveredUnits ?? 0;
    const remainingUnits = Math.max(0, order.quantityUnits - deliveredUnits);
    const reservedMap = reservedByOrder.get(order.id) ?? new Map<UUID, number>();
    const reservedByAccount: Record<UUID, number> = {};
    const reservedTotalUnits = [...reservedMap.values()].reduce((sum, v) => sum + v, 0);
    for (const [accountId, units] of reservedMap) reservedByAccount[accountId] = units;

    const deliveredByAccount: Record<UUID, number> = {};
    if (acc) {
      for (const [accountId, units] of acc.deliveredByAccount) deliveredByAccount[accountId] = units;
    }

    const progressByAccount: Record<UUID, number> = { ...deliveredByAccount };
    for (const [accountId, units] of reservedMap) {
      progressByAccount[accountId] = (progressByAccount[accountId] ?? 0) + units;
    }

    let status: OrderStatus;
    if (order.cancelledAt) status = 'batal';
    else if (deliveredUnits >= order.quantityUnits) status = 'selesai';
    else if (deliveredUnits > 0) status = 'sebagian_terkirim';
    else if (reservedTotalUnits >= remainingUnits) status = 'siap_kirim';
    else if (reservedTotalUnits > 0) status = 'farming';
    else status = 'antre';

    orders.set(order.id, {
      orderId: order.id,
      deliveredUnits,
      remainingUnits,
      status,
      reservedTotalUnits,
      reservedByAccount,
      deliveredByAccount,
      progressByAccount,
    });
  }

  /* 5. Kuota gift per akun untuk hari gift berjalan */
  const dayKey = giftDayKey(now, input.settings.giftResetTime);
  const window = giftDayWindow(dayKey, input.settings.giftResetTime);
  const usageByAccount = new Map<UUID, number>();
  for (const entry of activeEntries) {
    if (entry.method !== 'gift' || entry.quotaUsed === 0) continue;
    if (entry.kind !== 'transfer' && entry.kind !== 'delivery') continue;
    if (!entry.fromAccountId) continue;
    const createdMs = Date.parse(entry.createdAt);
    if (Number.isNaN(createdMs)) continue;
    if (giftDayKey(createdMs, input.settings.giftResetTime) !== dayKey) continue;
    usageByAccount.set(entry.fromAccountId, (usageByAccount.get(entry.fromAccountId) ?? 0) + entry.quotaUsed);
  }

  const quotas = new Map<UUID, QuotaInfo>();
  for (const account of input.accounts) {
    const ticketActive = isTicketActive(account, now);
    const used = usageByAccount.get(account.id) ?? 0;
    const limit = input.settings.giftLimitPerDay;
    const remaining = Math.max(0, limit - used);
    quotas.set(account.id, {
      accountId: account.id,
      giftDayKey: dayKey,
      windowStart: window.startMs,
      windowEnd: window.endMs,
      ticketActive,
      unlimited: ticketActive,
      limit,
      used,
      remaining,
      overBy: Math.max(0, used - limit),
    });
  }

  /* 6. Total stok per item & progres target stok pribadi */
  const totalStockByItem = new Map<number, number>();
  for (const [key, info] of stock) {
    const itemId = Number(key.slice(key.indexOf(':') + 1));
    totalStockByItem.set(itemId, (totalStockByItem.get(itemId) ?? 0) + info.stockUnits + info.pendingGiftUnits);
  }

  const targetProgress = new Map<UUID, number>();
  for (const target of input.stockTargets ?? []) {
    const createdMs = Date.parse(target.createdAt);
    let farmed = 0;
    for (const entry of activeEntries) {
      if (entry.kind !== 'farming' || entry.itemId !== target.itemId || !entry.toAccountId) continue;
      const entryMs = Date.parse(entry.createdAt);
      if (entryMs >= createdMs) farmed += entry.units;
    }
    targetProgress.set(target.id, farmed);
  }

  return {
    activeEntries,
    reversedEntryIds,
    reversalByOriginalId,
    stock,
    orders,
    quotas,
    totalStockByItem,
    targetProgress,
  };
}

/* ------------------------------------------------------------------ */
/* Validasi & pembuatan entri ledger baru                              */
/* ------------------------------------------------------------------ */

export type ItemLookup = Pick<LocalItem, 'id' | 'name' | 'stackSize'>;

export interface EntryContext extends DerivationInput {
  items: readonly ItemLookup[];
}

export type EntryDraft =
  | {
      kind: 'farming';
      itemId: number;
      accountId: UUID;
      orderId: UUID | null;
      units: number;
      note?: string;
    }
  | {
      kind: 'transfer';
      itemId: number;
      fromAccountId: UUID;
      toAccountId: UUID;
      orderId: UUID | null;
      units: number;
      method: Jalur;
      pendingGift?: boolean;
      note?: string;
    }
  | {
      kind: 'gift_claim';
      itemId: number;
      accountId: UUID;
      units: number;
      sends: number;
    }
  | {
      kind: 'gift_pending';
      itemId: number;
      accountId: UUID;
      units: number;
      sends: number;
    }
  | {
      kind: 'delivery';
      itemId: number;
      fromAccountId: UUID;
      orderId: UUID;
      units: number;
      method: Jalur;
      note?: string;
    }
  | {
      kind: 'correction';
      itemId: number;
      accountId: UUID;
      actualStockUnits: number;
      note?: string;
    };

export interface BuiltEntry {
  entry: LedgerEntry;
  warnings: DomainError[];
}

const fail = (code: string, message: string, details?: Record<string, unknown>): DomainError => ({
  code,
  message,
  details,
});

function isValidUnits(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= MAX_UNITS_PER_ENTRY;
}

function giftCountFitsUnits(units: number, sends: number, stackSize: number | null): boolean {
  return !isStackKnown(stackSize) || (units >= sends && units <= sends * stackSize);
}

function cleanNote(note: string | undefined, fallback = ''): string {
  return (note ?? fallback).trim().slice(0, LIMITS.ledgerNoteMax);
}

/**
 * Validasi draf entri dan hitung jumlah kiriman serta pemakaian kuota.
 * Kuota yang habis hanya menghasilkan peringatan, bukan error.
 */
export function buildLedgerEntry(
  draft: EntryDraft,
  ctx: EntryContext,
  now: number,
  id: UUID,
): Result<BuiltEntry> {
  const errors: DomainError[] = [];
  const warnings: DomainError[] = [];

  const item = ctx.items.find((i) => i.id === draft.itemId);
  if (!item) {
    return { ok: false, errors: [fail('ITEM_NOT_FOUND', 'Item tidak ditemukan.')] };
  }
  // Item tanpa ukuran stack di database boleh memakai ukuran stack pesanan.
  // Farming & koreksi stok tidak butuh ukuran stack (jumlahnya dalam satuan
  // item); transfer & pengiriman membutuhkan ukuran stack untuk menghitung
  // jumlah kiriman.
  const draftOrderId =
    draft.kind === 'correction' || draft.kind === 'gift_claim' || draft.kind === 'gift_pending'
      ? null
      : draft.orderId;
  const draftOrder = draftOrderId ? ctx.orders.find((o) => o.id === draftOrderId) : undefined;
  const stackSize = effectiveStackSize(item, draftOrder);
  const needsStackSize = draft.kind === 'transfer' || draft.kind === 'delivery';
  if (needsStackSize && !isStackKnown(stackSize)) {
    return {
      ok: false,
      errors: [
        fail(
          'STACK_SIZE_REQUIRED',
          `Ukuran stack ${item.name} belum diatur. Isi ukuran stack pada pesanan atau ajukan usulan ukuran stack terlebih dahulu.`,
        ),
      ],
    };
  }

  const accountById = (accountId: UUID): Account | undefined => ctx.accounts.find((a) => a.id === accountId);
  const requireAccount = (accountId: UUID | null, fieldLabel: string, codePrefix: string): Account | null => {
    if (!accountId) {
      errors.push(fail(`${codePrefix}_NOT_FOUND`, `${fieldLabel} belum dipilih.`));
      return null;
    }
    const account = accountById(accountId);
    if (!account) {
      errors.push(fail(`${codePrefix}_NOT_FOUND`, `${fieldLabel} tidak ditemukan.`));
      return null;
    }
    if (account.archivedAt) {
      errors.push(fail(`${codePrefix}_ARCHIVED`, `${fieldLabel} ${account.name} sudah diarsipkan.`));
      return null;
    }
    return account;
  };

  const requireActiveOrder = (orderId: UUID | null): Order | null => {
    if (!orderId) return null;
    const order = ctx.orders.find((o) => o.id === orderId);
    if (!order) {
      errors.push(fail('ORDER_NOT_FOUND', 'Pesanan tidak ditemukan.'));
      return null;
    }
    if (order.cancelledAt) {
      errors.push(fail('ORDER_CANCELLED', 'Pesanan sudah dibatalkan.'));
      return null;
    }
    if (order.itemId !== draft.itemId) {
      errors.push(fail('ORDER_ITEM_MISMATCH', 'Item entri tidak sama dengan item pesanan.'));
      return null;
    }
    return order;
  };

  const derived = deriveState(ctx, now);
  const nowIso = new Date(now).toISOString();
  const tradeMax = ctx.settings.tradeMaxStacksPerTrade;

  const computeSendFields = (
    sender: Account,
    units: number,
    method: Jalur,
  ): { sends: number; quotaUsed: number } | null => {
    if (!isStackKnown(stackSize)) return null;
    const sends = calculateSends(units, stackSize, method, tradeMax);
    if (sends > LIMITS.sendCapacityMax) {
      errors.push(fail('TOO_MANY_SENDS', 'Jumlah kiriman terlalu banyak untuk satu catatan. Pecah menjadi beberapa catatan.'));
      return null;
    }
    const quotaUsed = method === 'gift' && !isTicketActive(sender, now) ? sends : 0;
    if (quotaUsed > 0) {
      const quota = derived.quotas.get(sender.id);
      if (quota) {
        const projected = quota.used + quotaUsed;
        if (projected > quota.limit) {
          warnings.push(
            fail(
              'QUOTA_EXCEEDED',
              `Kuota gift ${sender.name} terlampaui (${projected}/${quota.limit} hari ini). Pengiriman tetap tercatat.`,
              { accountId: sender.id, projectedUsed: projected, limit: quota.limit },
            ),
          );
        }
      }
    }
    return { sends, quotaUsed };
  };

  const checkOutflowAvailability = (
    account: Account,
    itemId: number,
    units: number,
    orderId: UUID | null,
  ): boolean => {
    const info = getStockInfo(derived, account.id, itemId);
    const orderReserved = orderId ? info.reservedByOrder[orderId] ?? 0 : 0;
    const available = info.unreservedUnits + orderReserved;
    if (units <= available) return true;
    if (units <= info.stockUnits) {
      errors.push(
        fail(
          'STOCK_ALLOCATED_TO_OTHER_ORDER',
          `Stok ${account.name} untuk item ini hanya tersisa ${available} unit yang bebas. Sisanya sudah dialokasikan ke pesanan lain.`,
          { availableUnits: available, stockUnits: info.stockUnits, allocatedUnits: orderReserved },
        ),
      );
    } else {
      errors.push(
        fail(
          'INSUFFICIENT_STOCK',
          `Stok ${account.name} tidak cukup. Tersedia ${available} unit untuk transaksi ini.`,
          { availableUnits: available, stockUnits: info.stockUnits, allocatedUnits: orderReserved },
        ),
      );
    }
    return false;
  };

  let entry: LedgerEntry | null = null;

  switch (draft.kind) {
    case 'farming': {
      const account = requireAccount(draft.accountId, 'Akun', 'ACCOUNT');
      if (!isValidUnits(draft.units)) {
        errors.push(fail('INVALID_UNITS', 'Jumlah farming harus lebih dari 0.'));
      }
      const order = requireActiveOrder(draft.orderId);
      if (account && isValidUnits(draft.units)) {
        const orderDerived = order ? derived.orders.get(order.id) : null;
        if (order && orderDerived && orderDerived.remainingUnits <= 0) {
          errors.push(fail('ORDER_ALREADY_COMPLETE', 'Pesanan sudah selesai; stok tidak bisa dialokasikan lagi ke pesanan ini.'));
        } else if (errors.length === 0) {
          entry = {
            id,
            createdAt: nowIso,
            kind: 'farming',
            itemId: draft.itemId,
            fromAccountId: null,
            toAccountId: account.id,
            orderId: order?.id ?? null,
            units: draft.units,
            sends: 0,
            quotaUsed: 0,
            method: null,
            reversesId: null,
            note: cleanNote(draft.note),
          };
        }
      }
      break;
    }

    case 'transfer': {
      const from = requireAccount(draft.fromAccountId, 'Akun asal', 'FROM_ACCOUNT');
      const to = requireAccount(draft.toAccountId, 'Akun tujuan', 'TO_ACCOUNT');
      if (!isValidUnits(draft.units)) {
        errors.push(fail('INVALID_UNITS', 'Jumlah transfer harus lebih dari 0.'));
      }
      if (from && from.role !== 'farming') {
        errors.push(fail('TRANSFER_SOURCE_ROLE', 'Transfer hanya bisa dari akun farming.'));
      }
      if (to && to.role !== 'gudang') {
        errors.push(fail('TRANSFER_TARGET_ROLE', 'Transfer hanya bisa ditujukan ke akun gudang.'));
      }
      if (draft.pendingGift && draft.method !== 'gift') {
        errors.push(fail('PENDING_GIFT_METHOD', 'Gift yang belum diambil harus memakai jalur gift.'));
      }
      if (draft.pendingGift && draft.orderId) {
        errors.push(fail('PENDING_GIFT_ORDER', 'Gift yang belum diambil tidak bisa ditautkan ke pesanan.'));
      }
      if (from && to && from.id === to.id) {
        errors.push(fail('TRANSFER_SAME_ACCOUNT', 'Akun asal dan tujuan tidak boleh sama.'));
      }
      const order = requireActiveOrder(draft.orderId);
      if (
        from &&
        isValidUnits(draft.units) &&
        errors.length === 0 &&
        from.role === 'farming'
      ) {
        const orderDerived = order ? derived.orders.get(order.id) : null;
        if (order && orderDerived && orderDerived.remainingUnits <= 0) {
          errors.push(fail('ORDER_ALREADY_COMPLETE', 'Pesanan sudah selesai; stok tidak bisa dialokasikan lagi ke pesanan ini.'));
        } else if (checkOutflowAvailability(from, draft.itemId, draft.units, order?.id ?? null)) {
          const sendFields = computeSendFields(from, draft.units, draft.method);
          if (sendFields) {
            const pendingSends = to
              ? getStockInfo(derived, to.id, draft.itemId).pendingGiftSends
              : 0;
            if (draft.pendingGift && pendingSends + sendFields.sends > MAX_PENDING_GIFTS_PER_ACCOUNT) {
              errors.push(
                fail(
                  'GIFT_INBOX_LIMIT',
                  `Inbox gift ${to?.name ?? 'akun gudang'} akan melebihi batas ${MAX_PENDING_GIFTS_PER_ACCOUNT} kiriman.`,
                  { pendingSends, incomingSends: sendFields.sends, limit: MAX_PENDING_GIFTS_PER_ACCOUNT },
                ),
              );
            }
            if (errors.length === 0) {
              entry = {
                id,
                createdAt: nowIso,
                kind: 'transfer',
                itemId: draft.itemId,
                fromAccountId: from.id,
                toAccountId: to?.id ?? draft.toAccountId,
                orderId: order?.id ?? null,
                units: draft.units,
                sends: sendFields.sends,
                quotaUsed: sendFields.quotaUsed,
                method: draft.method,
                ...(draft.pendingGift ? { pendingGift: true } : {}),
                reversesId: null,
                note: cleanNote(draft.note),
              };
            }
          }
        }
      }
      break;
    }

    case 'gift_claim': {
      const account = requireAccount(draft.accountId, 'Akun gudang', 'ACCOUNT');
      if (!isValidUnits(draft.units)) {
        errors.push(fail('INVALID_UNITS', 'Jumlah gift yang diambil harus lebih dari 0.'));
      }
      if (!Number.isInteger(draft.sends) || draft.sends < 1) {
        errors.push(fail('INVALID_GIFT_COUNT', 'Jumlah kiriman gift yang diambil harus lebih dari 0.'));
      }
      if (account && account.role !== 'gudang') {
        errors.push(fail('GIFT_CLAIM_ACCOUNT_ROLE', 'Gift hanya bisa diambil ke akun gudang.'));
      }
      if (account && isValidUnits(draft.units) && Number.isInteger(draft.sends) && draft.sends > 0 && errors.length === 0) {
        const pending = getStockInfo(derived, account.id, draft.itemId);
        if (draft.units > pending.pendingGiftUnits || draft.sends > pending.pendingGiftSends) {
          errors.push(
            fail('INSUFFICIENT_PENDING_GIFT', `Gift tertunda tidak cukup untuk jumlah item/kiriman yang dipilih.`, {
              pendingUnits: pending.pendingGiftUnits,
              pendingSends: pending.pendingGiftSends,
            }),
          );
        } else {
          const remainingUnits = pending.pendingGiftUnits - draft.units;
          const remainingSends = pending.pendingGiftSends - draft.sends;
          if (
            !giftCountFitsUnits(draft.units, draft.sends, stackSize) ||
            (remainingSends === 0 && remainingUnits !== 0) ||
            (remainingSends > 0 && !giftCountFitsUnits(remainingUnits, remainingSends, stackSize))
          ) {
            errors.push(
              fail('GIFT_COUNT_MISMATCH', 'Jumlah item dan jumlah pesan gift tidak cocok dengan isi gift yang tersisa.'),
            );
          } else {
            entry = {
              id,
              createdAt: nowIso,
              kind: 'gift_claim',
              itemId: draft.itemId,
              fromAccountId: null,
              toAccountId: account.id,
              orderId: null,
              units: draft.units,
              sends: draft.sends,
              quotaUsed: 0,
              method: null,
              reversesId: null,
              note: '',
            };
          }
        }
      }
      break;
    }

    case 'gift_pending': {
      const account = requireAccount(draft.accountId, 'Akun gudang', 'ACCOUNT');
      if (!isValidUnits(draft.units)) {
        errors.push(fail('INVALID_UNITS', 'Jumlah gift yang ditandai harus lebih dari 0.'));
      }
      if (!Number.isInteger(draft.sends) || draft.sends < 1) {
        errors.push(fail('INVALID_GIFT_COUNT', 'Jumlah kiriman gift yang ditandai harus lebih dari 0.'));
      }
      if (account && account.role !== 'gudang') {
        errors.push(fail('GIFT_PENDING_ACCOUNT_ROLE', 'Penandaan gift hanya berlaku untuk akun gudang.'));
      }
      if (account && isValidUnits(draft.units) && Number.isInteger(draft.sends) && draft.sends > 0 && errors.length === 0) {
        if (!giftCountFitsUnits(draft.units, draft.sends, stackSize)) {
          errors.push(
            fail('GIFT_COUNT_MISMATCH', 'Jumlah item tidak cocok dengan jumlah kiriman gift (maksimal satu stack per gift).'),
          );
        }
      }
      if (account && isValidUnits(draft.units) && Number.isInteger(draft.sends) && draft.sends > 0 && errors.length === 0) {
        const pendingSends = [...derived.stock.entries()]
          .filter(([key]) => key.startsWith(`${account.id}:`))
          .reduce((sum, [, info]) => sum + info.pendingGiftSends, 0);
        if (pendingSends + draft.sends > MAX_PENDING_GIFTS_PER_ACCOUNT) {
          errors.push(
            fail('GIFT_INBOX_LIMIT', `Inbox gift ${account.name} akan melebihi batas ${MAX_PENDING_GIFTS_PER_ACCOUNT} kiriman.`, {
              pendingSends,
              incomingSends: draft.sends,
              limit: MAX_PENDING_GIFTS_PER_ACCOUNT,
            }),
          );
        }
      }
      if (account && isValidUnits(draft.units) && Number.isInteger(draft.sends) && draft.sends > 0 && errors.length === 0) {
        if (checkOutflowAvailability(account, draft.itemId, draft.units, null)) {
          entry = {
            id,
            createdAt: nowIso,
            kind: 'gift_pending',
            itemId: draft.itemId,
            fromAccountId: account.id,
            toAccountId: account.id,
            orderId: null,
            units: draft.units,
            sends: draft.sends,
            quotaUsed: 0,
            method: null,
            reversesId: null,
            note: 'Ditandai sebagai gift yang belum diambil',
          };
        }
      }
      break;
    }

    case 'delivery': {
      const from = requireAccount(draft.fromAccountId, 'Akun pengirim', 'FROM_ACCOUNT');
      if (!isValidUnits(draft.units)) {
        errors.push(fail('INVALID_UNITS', 'Jumlah pengiriman harus lebih dari 0.'));
      }
      const order = requireActiveOrder(draft.orderId);
      if (!draft.orderId && errors.length === 0) {
        errors.push(fail('ORDER_REQUIRED', 'Pesanan tujuan wajib dipilih.'));
      }
      if (order) {
        const orderDerived = derived.orders.get(order.id);
        if (orderDerived && orderDerived.remainingUnits <= 0) {
          errors.push(fail('ORDER_ALREADY_COMPLETE', 'Pesanan ini sudah selesai.'));
        } else if (isValidUnits(draft.units) && orderDerived && draft.units > orderDerived.remainingUnits) {
          errors.push(
            fail(
              'EXCEEDS_REMAINING',
              'Jumlah kirim melebihi sisa pesanan.',
              { remainingUnits: orderDerived.remainingUnits },
            ),
          );
        }
        if (order.deliveryMethod !== 'either' && order.deliveryMethod !== draft.method) {
          errors.push(
            fail(
              'METHOD_NOT_ALLOWED',
              `Pesanan ini memakai jalur ${order.deliveryMethod === 'gift' ? 'Gift' : 'Trade'}.`,
            ),
          );
        }
      }
      if (from && isValidUnits(draft.units) && errors.length === 0 && order) {
        if (checkOutflowAvailability(from, draft.itemId, draft.units, order.id)) {
          const sendFields = computeSendFields(from, draft.units, draft.method);
          if (sendFields) {
            entry = {
              id,
              createdAt: nowIso,
              kind: 'delivery',
              itemId: draft.itemId,
              fromAccountId: from.id,
              toAccountId: null,
              orderId: order.id,
              units: draft.units,
              sends: sendFields.sends,
              quotaUsed: sendFields.quotaUsed,
              method: draft.method,
              reversesId: null,
              note: cleanNote(draft.note),
            };
          }
        }
      }
      break;
    }

    case 'correction': {
      const account = requireAccount(draft.accountId, 'Akun', 'ACCOUNT');
      if (!Number.isInteger(draft.actualStockUnits) || draft.actualStockUnits < 0 || draft.actualStockUnits > MAX_UNITS_PER_ENTRY) {
        errors.push(fail('INVALID_UNITS', 'Stok aktual harus berupa angka bulat 0 atau lebih.'));
      }
      if (account && Number.isInteger(draft.actualStockUnits) && draft.actualStockUnits >= 0) {
        const current = getStockInfo(derived, account.id, draft.itemId).stockUnits;
        const delta = draft.actualStockUnits - current;
        if (delta === 0) {
          errors.push(fail('NO_STOCK_CHANGE', 'Stok sudah sesuai; tidak ada koreksi yang perlu dicatat.'));
        } else if (errors.length === 0) {
          const positive = delta > 0;
          entry = {
            id,
            createdAt: nowIso,
            kind: 'correction',
            itemId: draft.itemId,
            fromAccountId: positive ? null : account.id,
            toAccountId: positive ? account.id : null,
            orderId: null,
            units: Math.abs(delta),
            sends: 0,
            quotaUsed: 0,
            method: null,
            reversesId: null,
            note: cleanNote(draft.note, 'Koreksi stok'),
          };
        }
      }
      break;
    }
  }

  if (errors.length > 0 || !entry) {
    return {
      ok: false,
      errors: errors.length > 0 ? errors : [fail('INVALID_ENTRY', 'Entri tidak valid.')],
    };
  }
  return { ok: true, value: { entry, warnings } };
}

/* ------------------------------------------------------------------ */
/* Pembatalan (undo)                                                   */
/* ------------------------------------------------------------------ */

export interface ReversalContext {
  accounts: readonly Account[];
  orders: readonly Order[];
  ledger: readonly LedgerEntry[];
  stockTargets?: readonly StockTarget[];
  settings: GameRuleSettings;
}

/**
 * Buat entri pembalik untuk sebuah entri. Entri asal tidak dihapus.
 * Pembatalan ditolak bila membuat stok akun terkait menjadi negatif.
 */
export function buildReversal(
  originalId: UUID,
  ctx: ReversalContext,
  now: number,
  id: UUID,
  note?: string,
): Result<LedgerEntry> {
  const original = ctx.ledger.find((e) => e.id === originalId);
  if (!original) {
    return { ok: false, errors: [fail('ENTRY_NOT_FOUND', 'Entri tidak ditemukan.')] };
  }
  if (original.kind === 'reversal') {
    return {
      ok: false,
      errors: [fail('CANNOT_REVERSE_REVERSAL', 'Entri pembatalan tidak bisa dibatalkan lagi.')],
    };
  }
  const existing = ctx.ledger.find((e) => e.kind === 'reversal' && e.reversesId === originalId);
  if (existing) {
    return { ok: false, errors: [fail('ALREADY_REVERSED', 'Entri ini sudah dibatalkan sebelumnya.')] };
  }

  const hypotheticalLedger = ctx.ledger.filter((e) => e.id !== originalId);
  const derived = deriveState({ ...ctx, ledger: hypotheticalLedger }, now);
  const affectedAccounts = new Set<UUID>();
  if (original.fromAccountId) affectedAccounts.add(original.fromAccountId);
  if (original.toAccountId) affectedAccounts.add(original.toAccountId);
  const negativeAccounts: string[] = [];
  for (const accountId of affectedAccounts) {
    const info = getStockInfo(derived, accountId, original.itemId);
    if (info.stockUnits < 0 || info.pendingGiftUnits < 0 || info.pendingGiftSends < 0) {
      const account = ctx.accounts.find((a) => a.id === accountId);
      negativeAccounts.push(
        `${account?.name ?? accountId}${info.pendingGiftUnits < 0 || info.pendingGiftSends < 0 ? ' (gift tertunda)' : ''}`,
      );
    }
  }
  if (negativeAccounts.length > 0) {
    return {
      ok: false,
      errors: [
        fail(
          'REVERSAL_NOT_ALLOWED',
          `Tidak bisa dibatalkan: stok ${negativeAccounts.join(', ')} tidak akan cukup. Batalkan transaksi setelahnya lebih dulu.`,
          { accounts: negativeAccounts },
        ),
      ],
    };
  }

  const entry: LedgerEntry = {
    id,
    createdAt: new Date(now).toISOString(),
    kind: 'reversal',
    itemId: original.itemId,
    fromAccountId: original.fromAccountId,
    toAccountId: original.toAccountId,
    orderId: original.orderId,
    units: -original.units,
    sends: -original.sends,
    quotaUsed: -original.quotaUsed,
    method: original.method,
    reversesId: original.id,
    note: cleanNote(note, `Pembatalan ${LEDGER_KIND_LABELS[original.kind].toLowerCase()}`),
  };
  return { ok: true, value: entry };
}

/* ------------------------------------------------------------------ */
/* Ringkasan progres akun                                              */
/* ------------------------------------------------------------------ */

export interface AccountOverview {
  account: Account;
  quota: QuotaInfo;
  stocks: Array<{
    itemId: number;
    stockUnits: number;
    pendingGiftUnits: number;
    pendingGiftSends: number;
    reservedUnits: number;
    unreservedUnits: number;
  }>;
  totalStockUnits: number;
}

export function buildAccountOverviews(
  accounts: readonly Account[],
  items: readonly ItemLookup[],
  state: DerivedState,
): AccountOverview[] {
  const stackById = new Map(items.map((i) => [i.id, i.stackSize]));
  return accounts.map((account) => {
    const stocks: AccountOverview['stocks'] = [];
    for (const [key, info] of state.stock) {
      const sep = key.indexOf(':');
      if (key.slice(0, sep) !== account.id) continue;
      const itemId = Number(key.slice(sep + 1));
      if (!stackById.has(itemId)) continue;
      if (
        info.stockUnits === 0 &&
        info.pendingGiftUnits === 0 &&
        info.pendingGiftSends === 0 &&
        info.reservedUnits === 0
      ) continue;
      stocks.push({
        itemId,
        stockUnits: info.stockUnits,
        pendingGiftUnits: info.pendingGiftUnits,
        pendingGiftSends: info.pendingGiftSends,
        reservedUnits: info.reservedUnits,
        unreservedUnits: info.unreservedUnits,
      });
    }
    stocks.sort(
      (a, b) =>
        b.stockUnits + b.pendingGiftUnits - (a.stockUnits + a.pendingGiftUnits) || a.itemId - b.itemId,
    );
    const quota = state.quotas.get(account.id) ?? {
      accountId: account.id,
      giftDayKey: '',
      windowStart: 0,
      windowEnd: 0,
      ticketActive: false,
      unlimited: false,
      limit: 0,
      used: 0,
      remaining: 0,
      overBy: 0,
    };
    return {
      account,
      quota,
      stocks,
      totalStockUnits: stocks.reduce((sum, s) => sum + s.stockUnits + s.pendingGiftUnits, 0),
    };
  });
}

/** Total stok semua akun untuk satu item (tidak terpengaruh transfer internal). */
export function totalStockForItem(state: DerivedState, itemId: number): number {
  return state.totalStockByItem.get(itemId) ?? 0;
}

export interface ItemAccountStock {
  account: Account;
  stockUnits: number;
  unreservedUnits: number;
  reservedUnits: number;
  pendingGiftUnits: number;
  pendingGiftSends: number;
}

export interface ItemStockOverview {
  itemId: number;
  totalUnits: number;
  storageUnits: number;
  unreservedUnits: number;
  reservedUnits: number;
  pendingGiftUnits: number;
  pendingGiftSends: number;
  accounts: ItemAccountStock[];
}

/**
 * Ringkasan stok dikelompokkan per item (lintas semua akun), sehingga pemain
 * dapat langsung melihat total tiap item beserta sebarannya di gudang, gift
 * tertunda, dan akun farming.
 */
export function buildItemStockOverviews(
  accounts: readonly Account[],
  state: DerivedState,
  options: { includeArchived?: boolean } = {},
): ItemStockOverview[] {
  const includeArchived = options.includeArchived ?? true;
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const byItem = new Map<number, ItemStockOverview>();

  for (const [key, info] of state.stock) {
    if (
      info.stockUnits === 0 &&
      info.pendingGiftUnits === 0 &&
      info.pendingGiftSends === 0 &&
      info.reservedUnits === 0
    ) {
      continue;
    }
    const sep = key.indexOf(':');
    const accountId = key.slice(0, sep);
    const itemId = Number(key.slice(sep + 1));
    const account = accountById.get(accountId);
    if (!account) continue;
    if (!includeArchived && account.archivedAt) continue;

    let group = byItem.get(itemId);
    if (!group) {
      group = {
        itemId,
        totalUnits: 0,
        storageUnits: 0,
        unreservedUnits: 0,
        reservedUnits: 0,
        pendingGiftUnits: 0,
        pendingGiftSends: 0,
        accounts: [],
      };
      byItem.set(itemId, group);
    }

    group.storageUnits += info.stockUnits;
    group.unreservedUnits += info.unreservedUnits;
    group.reservedUnits += info.reservedUnits;
    group.pendingGiftUnits += info.pendingGiftUnits;
    group.pendingGiftSends += info.pendingGiftSends;
    group.totalUnits += info.stockUnits + info.pendingGiftUnits;
    group.accounts.push({
      account,
      stockUnits: info.stockUnits,
      unreservedUnits: info.unreservedUnits,
      reservedUnits: info.reservedUnits,
      pendingGiftUnits: info.pendingGiftUnits,
      pendingGiftSends: info.pendingGiftSends,
    });
  }

  const list = [...byItem.values()];
  for (const group of list) {
    group.accounts.sort(
      (a, b) =>
        Number(Boolean(a.account.archivedAt)) - Number(Boolean(b.account.archivedAt)) ||
        (a.account.role === b.account.role ? 0 : a.account.role === 'gudang' ? -1 : 1) ||
        a.account.name.localeCompare(b.account.name, 'id', { sensitivity: 'base' }),
    );
  }
  list.sort((a, b) => b.totalUnits - a.totalUnits || a.itemId - b.itemId);
  return list;
}
