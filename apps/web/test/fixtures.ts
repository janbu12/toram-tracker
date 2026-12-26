import { DEFAULT_SETTINGS, wibDateToUtcMs } from '@toram/core';
import type {
  Account,
  CatalogItem,
  Customer,
  LedgerEntry,
  LocalItem,
  Order,
  SeedItem,
  Settings,
  StockTarget,
} from '@toram/core';

export const FIXED_ISO = '2026-12-25T03:00:00.000Z';

/** Instan waktu dari jam dinding WIB. */
export function wib(year: number, month: number, day: number, hour = 0, minute = 0): number {
  const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return wibDateToUtcMs(key, hour, minute);
}

export function makeSeedItem(overrides: Partial<SeedItem> & Pick<SeedItem, 'id' | 'name'>): SeedItem {
  return {
    type: 'Material',
    processMaterial: null,
    processPoint: null,
    sellPrice: 10,
    stackSize: 99,
    sources: [],
    ...overrides,
  };
}

export function makeLocalItem(overrides: Partial<LocalItem> & Pick<LocalItem, 'id' | 'name'>): LocalItem {
  return {
    ...makeSeedItem({ id: overrides.id, name: overrides.name }),
    origin: 'seed',
    submissionId: null,
    catalogVersion: 0,
    updatedAt: FIXED_ISO,
    ...overrides,
  };
}

export function makeCatalogItem(overrides: Partial<CatalogItem> & Pick<CatalogItem, 'id' | 'name'>): CatalogItem {
  return {
    ...makeSeedItem({ id: overrides.id, name: overrides.name }),
    origin: 'community',
    submissionId: null,
    version: 1,
    updatedAt: FIXED_ISO,
    ...overrides,
  };
}

export function makeAccount(overrides: Partial<Account> & Pick<Account, 'id' | 'name'>): Account {
  return {
    role: 'farming',
    ticketActiveUntil: null,
    archivedAt: null,
    createdAt: FIXED_ISO,
    updatedAt: FIXED_ISO,
    ...overrides,
  };
}

export function makeCustomer(overrides: Partial<Customer> & Pick<Customer, 'id' | 'nameIGN'>): Customer {
  return {
    note: '',
    createdAt: FIXED_ISO,
    updatedAt: FIXED_ISO,
    ...overrides,
  };
}

export function makeOrder(overrides: Partial<Order> & Pick<Order, 'id' | 'customerId' | 'itemId'>): Order {
  return {
    quantityUnits: 99,
    price: 100_000,
    dueDate: '2026-12-27',
    deliveryMethod: 'either',
    notes: '',
    stackSize: null,
    cancelledAt: null,
    paidAt: null,
    createdAt: FIXED_ISO,
    updatedAt: FIXED_ISO,
    ...overrides,
  };
}

export function makeStockTarget(overrides: Partial<StockTarget> & Pick<StockTarget, 'id' | 'itemId'>): StockTarget {
  return {
    targetUnits: 99,
    note: '',
    createdAt: FIXED_ISO,
    updatedAt: FIXED_ISO,
    ...overrides,
  };
}

export function makeLedgerEntry(overrides: Partial<LedgerEntry> & Pick<LedgerEntry, 'id' | 'kind' | 'itemId'>): LedgerEntry {
  return {
    createdAt: FIXED_ISO,
    fromAccountId: null,
    toAccountId: null,
    orderId: null,
    units: 99,
    sends: 0,
    quotaUsed: 0,
    method: null,
    reversesId: null,
    note: '',
    ...overrides,
  };
}

export function makeSettings(overrides: Partial<Settings> = {}): Settings {
  return { ...DEFAULT_SETTINGS, ...overrides };
}
