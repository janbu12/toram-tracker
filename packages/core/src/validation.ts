import { z } from 'zod';
import {
  BACKUP_FORMAT,
  BACKUP_SCHEMA_VERSION,
  LIMITS,
} from './constants.js';
import { selectItemsForBackup } from './items.js';
import { isValidDateKey } from './time.js';
import type {
  Account,
  Allocation,
  AppDataCollections,
  BackupData,
  BackupV1,
  Customer,
  LedgerEntry,
  LocalItem,
  Order,
  Result,
  Settings,
  StockTarget,
} from './types.js';

/* ------------------------------------------------------------------ */
/* Skema dasar                                                         */
/* ------------------------------------------------------------------ */

const isoDateTime = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)), { message: 'Tanggal/waktu tidak valid' });

const dateKey = z
  .string()
  .refine((value) => isValidDateKey(value), { message: 'Tanggal harus berformat YYYY-MM-DD' });

export const itemSourceSchema = z.object({
  monster: z.string().nullable(),
  level: z.number().nullable(),
  map: z.string().nullable(),
});

export const settingsSchema: z.ZodType<Settings> = z.object({
  language: z.enum(['id', 'en']).default('id'),
  favoriteItemIds: z.array(z.number().int().positive()).optional(),
});

export const accountSchema: z.ZodType<Account> = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  role: z.enum(['gudang', 'farming']),
  ticketActiveUntil: isoDateTime.nullable(),
  archivedAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

export const customerSchema: z.ZodType<Customer> = z.object({
  id: z.string().min(1),
  nameIGN: z.string().min(1),
  note: z.string(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

export const orderSchema: z.ZodType<Order> = z.object({
  id: z.string().min(1),
  customerId: z.string().min(1),
  itemId: z.number().int(),
  quantityUnits: z.number().int().min(1),
  /** Ukuran stack khusus pesanan ini (tidak mengubah database item). */
  stackSize: z.number().int().min(LIMITS.itemStackSizeMin).max(LIMITS.itemStackSizeMax).nullable().optional(),
  /** Versi untuk deteksi konflik sinkronisasi. */
  version: z.number().int().min(0).optional(),
  price: z.number().min(0),
  dueDate: dateKey,
  deliveryMethod: z.enum(['gift', 'trade', 'either']),
  notes: z.string(),
  cancelledAt: isoDateTime.nullable(),
  paidAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

export const allocationSchema: z.ZodType<Allocation> = z.object({
  id: z.string().min(1),
  orderId: z.string().min(1),
  accountId: z.string().min(1),
  targetUnits: z.number().int().min(1),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

export const ledgerEntrySchema: z.ZodType<LedgerEntry> = z.object({
  id: z.string().min(1),
  createdAt: isoDateTime,
  kind: z.enum(['farming', 'transfer', 'gift_pending', 'gift_claim', 'delivery', 'correction', 'reversal']),
  itemId: z.number().int(),
  fromAccountId: z.string().min(1).nullable(),
  toAccountId: z.string().min(1).nullable(),
  orderId: z.string().min(1).nullable(),
  units: z.number().int(),
  sends: z.number().int(),
  quotaUsed: z.number().int(),
  method: z.enum(['gift', 'trade']).nullable(),
  pendingGift: z.boolean().optional(),
  reversesId: z.string().min(1).nullable(),
  note: z.string(),
});

export const stockTargetSchema: z.ZodType<StockTarget> = z.object({
  id: z.string().min(1),
  itemId: z.number().int(),
  targetUnits: z.number().int().min(1),
  note: z.string(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

export const localItemSchema: z.ZodType<LocalItem> = z.object({
  id: z.number().int(),
  name: z.string().min(1),
  nameId: z.string().nullable().optional(),
  nexusId: z.number().int().nullable().optional(),
  type: z.string(),
  processMaterial: z.string().nullable(),
  processPoint: z.number().nullable(),
  sellPrice: z.number().nullable(),
  stackSize: z.number().int().min(LIMITS.itemStackSizeMin).max(LIMITS.itemStackSizeMax).nullable(),
  sources: z.array(itemSourceSchema),
  origin: z.enum(['seed', 'community', 'private']),
  submissionId: z.string().min(1).nullable(),
  catalogVersion: z.number().int().min(0),
  updatedAt: isoDateTime,
  active: z.boolean().optional(),
});

/* ------------------------------------------------------------------ */
/* Backup JSON                                                         */
/* ------------------------------------------------------------------ */

export const backupSchema: z.ZodType<BackupV1> = z.object({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(BACKUP_SCHEMA_VERSION),
  exportedAt: isoDateTime,
  appVersion: z.string(),
  data: z.object({
    accounts: z.array(accountSchema),
    customers: z.array(customerSchema),
    orders: z.array(orderSchema),
    allocations: z.array(allocationSchema),
    ledger: z.array(ledgerEntrySchema),
    stockTargets: z.array(stockTargetSchema),
    settings: settingsSchema,
    items: z.array(localItemSchema),
  }),
});

/**
 * Buat cadangan JSON. Item seed tanpa ukuran stack tidak perlu disertakan
 * karena dapat dibangun ulang dari seed bawaan aplikasi.
 */
export function createBackup(
  collections: AppDataCollections,
  allItems: readonly LocalItem[],
  appVersion: string,
  now: Date,
): BackupV1 {
  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    appVersion,
    data: {
      accounts: collections.accounts,
      customers: collections.customers,
      orders: collections.orders,
      allocations: collections.allocations,
      ledger: collections.ledger,
      stockTargets: collections.stockTargets,
      settings: collections.settings,
      items: selectItemsForBackup(allItems),
    },
  };
}

function checkIntegrity(data: BackupData, push: (message: string) => void): void {
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  const customers = new Map(data.customers.map((c) => [c.id, c]));
  const orders = new Map(data.orders.map((o) => [o.id, o]));
  const items = new Map(data.items.map((i) => [i.id, i]));
  const ledger = new Map(data.ledger.map((e) => [e.id, e]));

  const checkUnique = (label: string, ids: readonly string[]): void => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) push(`${label}: id ganda (${id}).`);
      seen.add(id);
    }
  };
  checkUnique('accounts', data.accounts.map((a) => a.id));
  checkUnique('customers', data.customers.map((c) => c.id));
  checkUnique('orders', data.orders.map((o) => o.id));
  checkUnique('allocations', data.allocations.map((a) => a.id));
  checkUnique('ledger', data.ledger.map((e) => e.id));
  checkUnique('stockTargets', data.stockTargets.map((t) => t.id));
  checkUnique('items', data.items.map((i) => String(i.id)));

  for (const account of data.accounts) {
    if (!account.name.trim()) push(`Akun ${account.id}: nama kosong.`);
  }

  for (const order of data.orders) {
    if (!customers.has(order.customerId)) push(`Pesanan ${order.id}: pelanggan tidak ditemukan.`);
    if (!items.has(order.itemId) && order.itemId > 0) {
      // Item katalog bisa datang dari seed bawaan saat impor; id negatif wajib ada.
      push(`Pesanan ${order.id}: item ${order.itemId} tidak ada di cadangan.`);
    }
  }
  for (const allocation of data.allocations) {
    if (!orders.has(allocation.orderId)) push(`Alokasi ${allocation.id}: pesanan tidak ditemukan.`);
    if (!accounts.has(allocation.accountId)) push(`Alokasi ${allocation.id}: akun tidak ditemukan.`);
  }
  for (const target of data.stockTargets) {
    if (!items.has(target.itemId)) push(`Target stok ${target.id}: item ${target.itemId} tidak ditemukan.`);
  }
  for (const item of data.items) {
    if (item.origin === 'private' && item.id >= 0) {
      push(`Item pribadi ${item.name} harus memakai id negatif.`);
    }
    if (item.origin !== 'private' && item.id < 0) {
      push(`Item ${item.name}: hanya item pribadi yang boleh memakai id negatif.`);
    }
  }

  const reversedTargets = new Set<string>();
  for (const entry of data.ledger) {
    if (entry.fromAccountId && !accounts.has(entry.fromAccountId)) {
      push(`Ledger ${entry.id}: akun asal tidak ditemukan.`);
    }
    if (entry.toAccountId && !accounts.has(entry.toAccountId)) {
      push(`Ledger ${entry.id}: akun tujuan tidak ditemukan.`);
    }
    if (entry.orderId && !orders.has(entry.orderId)) {
      push(`Ledger ${entry.id}: pesanan tidak ditemukan.`);
    }
    if (entry.orderId && orders.get(entry.orderId)?.itemId !== entry.itemId) {
      push(`Ledger ${entry.id}: item tidak sama dengan item pesanan.`);
    }
    if (entry.kind === 'reversal') {
      if (!entry.reversesId) {
        push(`Ledger ${entry.id}: pembatalan tanpa entri asal.`);
      } else {
        const original = ledger.get(entry.reversesId);
        if (!original) push(`Ledger ${entry.id}: entri asal ${entry.reversesId} tidak ditemukan.`);
        else if (original.kind === 'reversal') push(`Ledger ${entry.id}: tidak boleh membatalkan entri pembatalan.`);
        if (reversedTargets.has(entry.reversesId)) {
          push(`Ledger ${entry.id}: entri ${entry.reversesId} dibatalkan lebih dari sekali.`);
        }
        reversedTargets.add(entry.reversesId);
      }
    } else {
      if (entry.reversesId) push(`Ledger ${entry.id}: hanya entri pembatalan yang punya reversesId.`);
      if (entry.units <= 0) push(`Ledger ${entry.id}: jumlah unit harus positif.`);
    }
    if (entry.itemId < 0 && !items.has(entry.itemId)) {
      push(`Ledger ${entry.id}: item pribadi ${entry.itemId} tidak ditemukan.`);
    }
    switch (entry.kind) {
      case 'farming':
        if (!entry.toAccountId || entry.fromAccountId) push(`Ledger ${entry.id}: farming harus punya akun tujuan saja.`);
        break;
      case 'transfer':
        if (!entry.fromAccountId || !entry.toAccountId) push(`Ledger ${entry.id}: transfer butuh akun asal dan tujuan.`);
        if (!entry.method) push(`Ledger ${entry.id}: transfer butuh jalur gift/trade.`);
        if (entry.pendingGift && entry.method !== 'gift') push(`Ledger ${entry.id}: gift tertunda harus memakai jalur gift.`);
        if (entry.pendingGift && entry.orderId) push(`Ledger ${entry.id}: gift tertunda tidak boleh ditautkan ke pesanan.`);
        if (entry.pendingGift && entry.sends < 1) push(`Ledger ${entry.id}: gift tertunda harus memiliki jumlah kiriman.`);
        break;
      case 'gift_claim':
        if (entry.fromAccountId || !entry.toAccountId || entry.orderId || entry.method) {
          push(`Ledger ${entry.id}: klaim gift hanya boleh menambahkan stok ke akun tujuan.`);
        }
        if (entry.toAccountId && accounts.get(entry.toAccountId)?.role !== 'gudang') {
          push(`Ledger ${entry.id}: gift hanya bisa diambil ke akun gudang.`);
        }
        if (entry.sends < 1) push(`Ledger ${entry.id}: pengambilan gift harus memiliki jumlah kiriman.`);
        break;
      case 'gift_pending':
        if (!entry.fromAccountId || !entry.toAccountId || entry.fromAccountId !== entry.toAccountId || entry.orderId || entry.method) {
          push(`Ledger ${entry.id}: penandaan gift harus memindahkan stok storage akun gudang ke gift tertunda.`);
        }
        if (entry.fromAccountId && accounts.get(entry.fromAccountId)?.role !== 'gudang') {
          push(`Ledger ${entry.id}: stok yang ditandai sebagai gift harus berasal dari akun gudang.`);
        }
        if (entry.sends < 1) push(`Ledger ${entry.id}: gift tertunda harus memiliki jumlah kiriman.`);
        break;
      case 'delivery':
        if (!entry.fromAccountId || !entry.orderId) push(`Ledger ${entry.id}: pengiriman butuh akun pengirim dan pesanan.`);
        if (!entry.method) push(`Ledger ${entry.id}: pengiriman butuh jalur gift/trade.`);
        break;
      case 'correction':
        if (!entry.fromAccountId && !entry.toAccountId) push(`Ledger ${entry.id}: koreksi butuh akun.`);
        break;
      default:
        break;
    }
  }
}

/** Validasi cadangan JSON: format, skema, dan integritas referensi. */
export function parseBackup(input: unknown): Result<{ backup: BackupV1; collections: AppDataCollections }, string[]> {
  const parsed = backupSchema.safeParse(input);
  if (!parsed.success) {
    const errors = parsed.error.issues.slice(0, 12).map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : 'data';
      return `${path}: ${issue.message}`;
    });
    return { ok: false, errors };
  }
  const errors: string[] = [];
  checkIntegrity(parsed.data.data, (message) => {
    if (errors.length < 20) errors.push(message);
  });
  if (errors.length > 0) return { ok: false, errors };
  const { accounts, customers, orders, allocations, ledger, stockTargets, settings } = parsed.data.data;
  return {
    ok: true,
    value: {
      backup: parsed.data,
      collections: { accounts, customers, orders, allocations, ledger, stockTargets, settings },
    },
  };
}
