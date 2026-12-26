import {
  DEFAULT_GAME_SETTINGS,
  buildLedgerEntry,
  deriveState,
  wibDateToUtcMs,
} from '../src/index.js';
import type {
  Account,
  Allocation,
  Customer,
  EntryContext,
  EntryDraft,
  GameRuleSettings,
  LedgerEntry,
  LocalItem,
  Order,
  StockTarget,
} from '../src/index.js';

let seq = 0;
export function uid(prefix = 'id'): string {
  seq += 1;
  return `${prefix}-${String(seq).padStart(4, '0')}`;
}

/** Instan waktu dari jam dinding WIB. */
export function wib(year: number, month: number, day: number, hour = 0, minute = 0): number {
  const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return wibDateToUtcMs(key, hour, minute);
}

export function makeAccount(overrides: Partial<Account> = {}): Account {
  const nowIso = new Date(wib(2026, 12, 25, 10, 0)).toISOString();
  return {
    id: uid('acc'),
    name: 'Akun',
    role: 'farming',
    ticketActiveUntil: null,
    archivedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    ...overrides,
  };
}

export function makeCustomer(overrides: Partial<Customer> = {}): Customer {
  const nowIso = new Date(wib(2026, 12, 25, 10, 0)).toISOString();
  return {
    id: uid('cust'),
    nameIGN: 'Budi',
    note: '',
    createdAt: nowIso,
    updatedAt: nowIso,
    ...overrides,
  };
}

export function makeOrder(overrides: Partial<Order> = {}): Order {
  const nowIso = new Date(wib(2026, 12, 25, 10, 0)).toISOString();
  return {
    id: uid('order'),
    customerId: 'cust-1',
    itemId: 1001,
    quantityUnits: 100,
    price: 100_000,
    dueDate: '2026-12-27',
    deliveryMethod: 'either',
    notes: '',
    cancelledAt: null,
    paidAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    ...overrides,
  };
}

export function makeItem(overrides: Partial<LocalItem> = {}): LocalItem {
  return {
    id: 1001,
    name: 'Bulu Serigala',
    type: 'Material',
    processMaterial: null,
    processPoint: null,
    sellPrice: 10,
    stackSize: 99,
    sources: [],
    origin: 'seed',
    submissionId: null,
    catalogVersion: 0,
    updatedAt: new Date(wib(2026, 12, 25, 10, 0)).toISOString(),
    ...overrides,
  };
}

export function makeSettings(overrides: Partial<GameRuleSettings> = {}): GameRuleSettings {
  return { ...DEFAULT_GAME_SETTINGS, ...overrides };
}

export function makeAllocation(overrides: Partial<Allocation> = {}): Allocation {
  const nowIso = new Date(wib(2026, 12, 25, 10, 0)).toISOString();
  return {
    id: uid('alloc'),
    orderId: 'order-1',
    accountId: 'acc-1',
    targetUnits: 100,
    createdAt: nowIso,
    updatedAt: nowIso,
    ...overrides,
  };
}

export function makeTarget(overrides: Partial<StockTarget> = {}): StockTarget {
  const nowIso = new Date(wib(2026, 12, 25, 10, 0)).toISOString();
  return {
    id: uid('target'),
    itemId: 1001,
    targetUnits: 99,
    note: '',
    createdAt: nowIso,
    updatedAt: nowIso,
    ...overrides,
  };
}

export interface World {
  accounts: Account[];
  customers: Customer[];
  orders: Order[];
  allocations: Allocation[];
  ledger: LedgerEntry[];
  stockTargets: StockTarget[];
  items: LocalItem[];
  settings: GameRuleSettings;
}

export function makeWorld(partial: Partial<World> = {}): World {
  return {
    accounts: [],
    customers: [],
    orders: [],
    allocations: [],
    ledger: [],
    stockTargets: [],
    items: [],
    settings: makeSettings(),
    ...partial,
  };
}

export function contextOf(world: World): EntryContext {
  return {
    accounts: world.accounts,
    orders: world.orders,
    ledger: world.ledger,
    stockTargets: world.stockTargets,
    settings: world.settings,
    items: world.items,
  };
}

export interface RecordOptions {
  now?: number;
  expectFailure?: boolean;
}

/** Catat entri ke world; melempar error bila validasi gagal (kecuali expectFailure). */
export function record(world: World, draft: EntryDraft, options: RecordOptions = {}) {
  const now = options.now ?? wib(2026, 12, 25, 10, 0);
  const result = buildLedgerEntry(draft, contextOf(world), now, uid('entry'));
  if (!result.ok) {
    if (options.expectFailure) return { ok: false as const, errors: result.errors };
    throw new Error(`Gagal mencatat: ${result.errors.map((e) => `${e.code}: ${e.message}`).join('; ')}`);
  }
  world.ledger.push(result.value.entry);
  return { ok: true as const, entry: result.value.entry, warnings: result.value.warnings };
}

export function derive(world: World, now = wib(2026, 12, 25, 10, 0)) {
  return deriveState(
    {
      accounts: world.accounts,
      orders: world.orders,
      ledger: world.ledger,
      stockTargets: world.stockTargets,
      settings: world.settings,
    },
    now,
  );
}

export const STACK = 99;
export const stk = (n: number, stack = STACK): number => n * stack;
