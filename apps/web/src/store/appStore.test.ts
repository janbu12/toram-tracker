import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GAME_SETTINGS, createBackup, settingsSchema } from '@toram/core';
import type {
  Account,
  Allocation,
  AuthConfigResponse,
  AuthSessionInfo,
  BackupV1,
  CatalogResponse,
  Customer,
  EntryDraft,
  ItemSubmission,
  LedgerEntry,
  LocalItem,
  Order,
  SeedItem,
  StockTarget,
  SubmissionCreatedResponse,
  SyncMutation,
  SyncRequest,
  SyncResponse,
  User,
  UserDataSnapshot,
} from '@toram/core';
import { THANK_YOU_MESSAGE, resetDbConnectionForTests, useAppStore } from './appStore.js';
import type { OrderInput } from './appStore.js';
import {
  FIXED_ISO,
  makeAccount,
  makeCatalogItem,
  makeCustomer,
  makeLedgerEntry,
  makeLocalItem,
  makeOrder,
  makeSeedItem,
  makeSettings,
  makeStockTarget,
  wib,
} from '../../test/fixtures.js';

const mocks = vi.hoisted(() => ({
  fetchSeedItems: vi.fn(),
  fetchAuthConfig: vi.fn(),
  fetchSession: vi.fn(),
  fetchCatalog: vi.fn(),
  fetchSync: vi.fn(),
  postSync: vi.fn(),
  fetchMySubmissions: vi.fn(),
  loginWithTest: vi.fn(),
  loginWithGoogle: vi.fn(),
  logoutRequest: vi.fn(),
  sendHeartbeat: vi.fn(),
  createSubmission: vi.fn(),
  cancelSubmissionRequest: vi.fn(),
}));

vi.mock('../lib/seedData.js', () => ({
  fetchSeedItems: mocks.fetchSeedItems,
}));

vi.mock('../lib/api.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api.js')>();
  return { ...actual, ...mocks };
});

const SEED: SeedItem[] = [
  makeSeedItem({ id: 1, name: 'Bulu Serigala', nameId: 'Bulu Serigala ID', stackSize: 99 }),
  makeSeedItem({ id: 2, name: 'Bilah Kayu', stackSize: null }),
];

const EMPTY_CATALOG: CatalogResponse = {
  version: 0,
  items: [],
  serverTime: '2026-12-25T03:00:00.000Z',
};

const STACK = 99;
const stk = (n: number): number => n * STACK;
const T0 = wib(2026, 12, 25, 10, 0);

const TEST_USER: User = {
  id: 'user-uji-0001',
  email: 'pemain@example.com',
  name: 'Pemain Uji',
  role: 'pemain',
  status: 'aktif',
  createdAt: FIXED_ISO,
  lastActiveAt: FIXED_ISO,
  lastSeenAt: FIXED_ISO,
  deviceType: 'desktop',
};

const TEST_SESSION: AuthSessionInfo = {
  authenticated: true,
  user: TEST_USER,
  csrfToken: 'csrf-token-uji',
  expiresAt: '2027-01-25T03:00:00.000Z',
};

const SIGNED_OUT: AuthSessionInfo = {
  authenticated: false,
  user: null,
  csrfToken: null,
  expiresAt: null,
};

const TEST_CONFIG: AuthConfigResponse = {
  googleClientId: null,
  testAuth: true,
  gameSettings: { ...DEFAULT_GAME_SETTINGS },
  announcements: [],
  serverTime: FIXED_ISO,
};

interface ServerData {
  accounts: Account[];
  customers: Customer[];
  orders: Order[];
  allocations: Allocation[];
  ledger: LedgerEntry[];
  stockTargets: StockTarget[];
}

function emptyServerData(): ServerData {
  return { accounts: [], customers: [], orders: [], allocations: [], ledger: [], stockTargets: [] };
}

let serverData: ServerData = emptyServerData();

function snapshotOf(data: ServerData, overrides: Partial<UserDataSnapshot> = {}): UserDataSnapshot {
  return {
    userId: TEST_USER.id,
    serverTime: FIXED_ISO,
    catalogVersion: 0,
    gameSettings: { ...DEFAULT_GAME_SETTINGS },
    announcements: [],
    submissions: [],
    settings: { language: 'id' },
    accounts: data.accounts,
    customers: data.customers,
    orders: data.orders,
    allocations: data.allocations,
    ledger: data.ledger,
    stockTargets: data.stockTargets,
    ...overrides,
  };
}

/** Tiru perilaku server /api/sync untuk pengujian: upsert/delete per koleksi, mergeGuest melewati entitas yang sudah ada. */
function applyMutationsToServer(
  data: ServerData,
  mutations: readonly SyncMutation[],
  mergeGuest = false,
): { data: ServerData; accepted: string[]; skipped: string[] } {
  const next: ServerData = {
    accounts: [...data.accounts],
    customers: [...data.customers],
    orders: [...data.orders],
    allocations: [...data.allocations],
    ledger: [...data.ledger],
    stockTargets: [...data.stockTargets],
  };
  const accepted: string[] = [];
  const skipped: string[] = [];
  const collectionKey: Record<string, keyof ServerData> = {
    accounts: 'accounts',
    customers: 'customers',
    orders: 'orders',
    allocations: 'allocations',
    ledger: 'ledger',
    stockTargets: 'stockTargets',
  };
  for (const mutation of mutations) {
    const key = collectionKey[mutation.collection];
    if (!key) {
      skipped.push(mutation.id);
      continue;
    }
    const list = next[key] as Array<{ id: string }>;
    const index = list.findIndex((entity) => entity.id === mutation.entityId);
    if (mutation.op === 'delete') {
      (next[key] as Array<{ id: string }>) = list.filter((entity) => entity.id !== mutation.entityId);
      accepted.push(mutation.id);
      continue;
    }
    if (mergeGuest && index !== -1) {
      skipped.push(mutation.id);
      continue;
    }
    const raw: Record<string, unknown> = { ...(mutation.data as Record<string, unknown>), id: mutation.entityId };
    if (key === 'orders') {
      const existing = index !== -1 ? (list[index] as unknown as Order) : null;
      raw.version = existing ? (existing.version ?? 1) + 1 : 1;
    }
    if (index === -1) (next[key] as Array<{ id: string }>).push(raw as { id: string });
    else (next[key] as Array<{ id: string }>)[index] = raw as { id: string };
    accepted.push(mutation.id);
  }
  return { data: next, accepted, skipped };
}

async function defaultPostSync(payload: SyncRequest): Promise<SyncResponse> {
  const result = applyMutationsToServer(serverData, payload.mutations, payload.mergeGuest === true);
  serverData = result.data;
  return {
    accepted: result.accepted,
    skipped: result.skipped,
    conflicts: [],
    data: snapshotOf(serverData),
  };
}

const pristine = useAppStore.getState();

function freshIndexedDb(): void {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  resetDbConnectionForTests();
}

/** Inisialisasi store dan tunggu pemeriksaan sesi + sinkronisasi katalog senyap selesai. */
async function initStore(): Promise<void> {
  await useAppStore.getState().init();
  await vi.waitFor(() => {
    const state = useAppStore.getState();
    expect(state.status).toBe('ready');
    expect(state.lastSyncAt).not.toBeNull();
    expect(state.syncing).toBe(false);
    expect(state.authChecked).toBe(true);
  });
}

/** Login mode uji untuk pengguna tanpa data lokal (langsung memuat data server). */
async function loginFresh(): Promise<void> {
  const result = await useAppStore.getState().loginWithTest(TEST_USER.email, TEST_USER.name);
  expectOk(result);
  expect(useAppStore.getState().auth.authenticated).toBe(true);
  await vi.waitFor(() => {
    // pullServerData selesai → lastSyncAt terisi.
    expect(useAppStore.getState().lastSyncAt).not.toBeNull();
  });
}

function expectOk<T>(result: { ok: true; value: T } | { ok: false; errors: Array<{ code: string; message: string }> }): T {
  if (!result.ok) {
    throw new Error(`Aksi gagal: ${result.errors.map((e) => `${e.code}: ${e.message}`).join('; ')}`);
  }
  return result.value;
}

async function createAccount(name: string, role: 'farming' | 'gudang' = 'farming', ticketActiveUntil: string | null = null) {
  return expectOk(await useAppStore.getState().saveAccount({ name, role, ticketActiveUntil }));
}

async function createCustomer(nameIGN: string) {
  return expectOk(await useAppStore.getState().saveCustomer({ nameIGN, note: '' }));
}

async function createOrder(customerId: string, itemId: number, quantityUnits: number, extra: Partial<OrderInput> = {}) {
  return expectOk(
    await useAppStore.getState().saveOrder({
      customerId,
      itemId,
      quantityUnits,
      price: 1_000_000,
      dueDate: '2026-12-27',
      deliveryMethod: 'either',
      notes: '',
      ...extra,
    }),
  );
}

async function recordEntry(draft: EntryDraft) {
  return expectOk(await useAppStore.getState().recordEntry(draft));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
  freshIndexedDb();
  useAppStore.setState(pristine, true);
  serverData = emptyServerData();

  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.fetchSeedItems.mockResolvedValue(SEED);
  mocks.fetchAuthConfig.mockResolvedValue(TEST_CONFIG);
  mocks.fetchSession.mockResolvedValue(SIGNED_OUT);
  mocks.fetchCatalog.mockResolvedValue(EMPTY_CATALOG);
  mocks.fetchSync.mockImplementation(async () => snapshotOf(serverData));
  mocks.postSync.mockImplementation(async (payload: SyncRequest) => defaultPostSync(payload));
  mocks.fetchMySubmissions.mockResolvedValue({ submissions: [] });
  mocks.loginWithTest.mockResolvedValue(TEST_SESSION);
  mocks.loginWithGoogle.mockResolvedValue(TEST_SESSION);
  mocks.logoutRequest.mockResolvedValue(SIGNED_OUT);
  mocks.sendHeartbeat.mockResolvedValue({ ok: true, serverTime: FIXED_ISO, activeWithinMs: 180_000 });
});

afterEach(() => {
  resetDbConnectionForTests();
  vi.useRealTimers();
});

describe('appStore: inisialisasi', () => {
  it('memuat seed, konfigurasi, sesi tamu, dan menjalankan sinkronisasi katalog senyap', async () => {
    await initStore();
    const state = useAppStore.getState();

    expect(state.status).toBe('ready');
    expect(state.error).toBeNull();
    expect(state.items).toHaveLength(2);
    expect(state.items.find((i) => i.id === 1)).toMatchObject({
      name: 'Bulu Serigala',
      nameId: 'Bulu Serigala ID',
      stackSize: 99,
      origin: 'seed',
    });
    expect(state.items.find((i) => i.id === 2)?.stackSize).toBeNull();
    expect(state.deviceId.length).toBeGreaterThanOrEqual(8);
    expect(state.catalogCursor).toBe(0);
    expect(state.syncing).toBe(false);
    expect(state.settings).toEqual({ language: 'id' });
    expect(state.gameSettings).toEqual(DEFAULT_GAME_SETTINGS);
    expect(state.auth.authenticated).toBe(false);
    expect(state.authChecked).toBe(true);
    expect(state.authConfig).toEqual({ googleClientId: null, testAuth: true });
    expect(state.outbox).toEqual([]);
    expect(mocks.fetchSeedItems).toHaveBeenCalledTimes(1);
    expect(mocks.fetchCatalog).toHaveBeenCalledWith(0);
    expect(mocks.fetchAuthConfig).toHaveBeenCalledTimes(1);
    expect(mocks.fetchSession).toHaveBeenCalledTimes(1);
    // Tamu tidak memanggil sinkronisasi data pengguna.
    expect(mocks.fetchSync).not.toHaveBeenCalled();
  });

  it('menandai status error bila katalog seed gagal dimuat', async () => {
    mocks.fetchSeedItems.mockRejectedValueOnce(new Error('Aset seed hilang'));
    await useAppStore.getState().init();
    const state = useAppStore.getState();
    expect(state.status).toBe('error');
    expect(state.error).toBe('Aset seed hilang');
  });

  it('memulihkan sesi login yang masih aktif saat init dan menarik data server', async () => {
    serverData = {
      ...emptyServerData(),
      accounts: [makeAccount({ id: 'acc-server', name: 'Akun Server' })],
    };
    mocks.fetchSession.mockResolvedValue(TEST_SESSION);
    await initStore();
    await vi.waitFor(() => {
      const state = useAppStore.getState();
      expect(state.auth.authenticated).toBe(true);
      expect(state.accounts.map((a) => a.name)).toEqual(['Akun Server']);
      expect(state.guestPrompt).toBe(false);
    });
  });
});

describe('appStore: kriteria terima MVP', () => {
  it('pesanan 500 stk dikirim 100 stk menyisakan 400 stk; kuota habis hanya peringatan; undo memulihkan semuanya', async () => {
    await initStore();
    const farmer = await createAccount('Farmer 1', 'farming');
    const customer = await createCustomer('Budi');
    const order = await createOrder(customer.id, 1, stk(500));

    const farm = await recordEntry({
      kind: 'farming',
      itemId: 1,
      accountId: farmer.id,
      orderId: order.id,
      units: stk(500),
    });
    expect(farm.warnings).toEqual([]);
    expect(useAppStore.getState().derived.orders.get(order.id)?.status).toBe('siap_kirim');

    const delivered = await recordEntry({
      kind: 'delivery',
      itemId: 1,
      fromAccountId: farmer.id,
      orderId: order.id,
      units: stk(100),
      method: 'gift',
    });
    expect(delivered.warnings).toEqual([]);
    expect(delivered.entry).toMatchObject({ sends: 100, quotaUsed: 100 });

    let state = useAppStore.getState();
    let orderDerived = state.derived.orders.get(order.id)!;
    expect(orderDerived.deliveredUnits).toBe(stk(100));
    expect(orderDerived.remainingUnits).toBe(stk(400));
    expect(orderDerived.status).toBe('sebagian_terkirim');
    expect(state.derived.stock.get(`${farmer.id}:1`)?.stockUnits).toBe(stk(400));
    expect(state.derived.quotas.get(farmer.id)).toMatchObject({ used: 100, remaining: 0, overBy: 0 });

    // Kuota sudah habis: pengiriman ke-5 tetap tercatat dan hanya memberi peringatan.
    const over = await recordEntry({
      kind: 'delivery',
      itemId: 1,
      fromAccountId: farmer.id,
      orderId: order.id,
      units: stk(5),
      method: 'gift',
    });
    expect(over.warnings.map((w) => w.code)).toEqual(['QUOTA_EXCEEDED']);
    expect(over.entry.quotaUsed).toBe(5);
    state = useAppStore.getState();
    expect(state.derived.quotas.get(farmer.id)).toMatchObject({ used: 105, remaining: 0, overBy: 5 });
    expect(state.derived.orders.get(order.id)?.remainingUnits).toBe(stk(395));
    expect(state.toasts.some((t) => t.tone === 'warning' && t.message.includes('Kuota gift'))).toBe(true);

    // Batalkan pengiriman berlebih: kuota & sisa pesanan kembali.
    const undoOver = await useAppStore.getState().reverseEntry(over.entry.id);
    expect(undoOver.ok).toBe(true);
    state = useAppStore.getState();
    expect(state.derived.quotas.get(farmer.id)).toMatchObject({ used: 100, remaining: 0, overBy: 0 });
    expect(state.derived.orders.get(order.id)?.remainingUnits).toBe(stk(400));

    // Batalkan pengiriman 100 stk: stok, kuota, dan sisa pesanan pulih.
    const undo = await useAppStore.getState().reverseEntry(delivered.entry.id);
    expect(undo.ok).toBe(true);
    if (!undo.ok) return;
    expect(undo.value).toMatchObject({
      kind: 'reversal',
      reversesId: delivered.entry.id,
      units: -stk(100),
      sends: -100,
      quotaUsed: -100,
    });
    state = useAppStore.getState();
    orderDerived = state.derived.orders.get(order.id)!;
    expect(orderDerived.deliveredUnits).toBe(0);
    expect(orderDerived.remainingUnits).toBe(stk(500));
    expect(orderDerived.status).toBe('siap_kirim');
    expect(state.derived.stock.get(`${farmer.id}:1`)?.stockUnits).toBe(stk(500));
    expect(state.derived.quotas.get(farmer.id)).toMatchObject({ used: 0, remaining: 100, overBy: 0 });
    expect(state.ledger.map((e) => e.kind)).toEqual(['farming', 'delivery', 'delivery', 'reversal', 'reversal']);
    expect(state.derived.reversedEntryIds.has(delivered.entry.id)).toBe(true);
    expect(state.derived.activeEntries.map((e) => e.id)).toEqual([farm.entry.id]);

    // Pembatalan kedua ditolak dan tidak menambah entri.
    const twice = await useAppStore.getState().reverseEntry(delivered.entry.id);
    expect(twice).toMatchObject({ ok: false });
    if (!twice.ok) expect(twice.errors[0]?.code).toBe('ALREADY_REVERSED');
    expect(useAppStore.getState().ledger).toHaveLength(5);

    // Mode tamu: semua pencatatan hanya tersimpan lokal, tidak ada antrean sinkronisasi.
    expect(useAppStore.getState().outbox).toEqual([]);
  });

  it('kuota akun tanpa tiket menunjukkan 0 setelah 100 gift lalu pulih ke 100 tepat 03.00 WIB', async () => {
    await initStore();
    const farmer = await createAccount('Farmer 1', 'farming');
    const customer = await createCustomer('Budi');
    const order = await createOrder(customer.id, 1, stk(500), { dueDate: '2026-12-30' });
    await recordEntry({ kind: 'farming', itemId: 1, accountId: farmer.id, orderId: order.id, units: stk(500) });

    vi.setSystemTime(wib(2026, 12, 25, 23, 30));
    const delivered = await recordEntry({
      kind: 'delivery',
      itemId: 1,
      fromAccountId: farmer.id,
      orderId: order.id,
      units: stk(100),
      method: 'gift',
    });
    expect(delivered.warnings).toEqual([]);
    expect(useAppStore.getState().derived.quotas.get(farmer.id)).toMatchObject({
      used: 100,
      remaining: 0,
      giftDayKey: '2026-12-25',
      unlimited: false,
    });

    // 02.59 WIB masih termasuk hari gift sebelumnya.
    vi.setSystemTime(wib(2026, 12, 26, 2, 59));
    useAppStore.getState().tick();
    expect(useAppStore.getState().derived.quotas.get(farmer.id)).toMatchObject({
      used: 100,
      remaining: 0,
      giftDayKey: '2026-12-25',
    });

    // Tepat 03.00 WIB kuota direset.
    vi.setSystemTime(wib(2026, 12, 26, 3, 0));
    useAppStore.getState().tick();
    expect(useAppStore.getState().derived.quotas.get(farmer.id)).toMatchObject({
      used: 0,
      remaining: 100,
      giftDayKey: '2026-12-26',
    });
  });

  it('transfer farming→gudang menjaga total stok tetap dan hanya gift yang memakai kuota', async () => {
    await initStore();
    const farmer = await createAccount('Farmer 1', 'farming');
    const warehouse = await createAccount('Gudang', 'gudang');
    await recordEntry({ kind: 'farming', itemId: 1, accountId: farmer.id, orderId: null, units: stk(200) });

    const totalBefore = useAppStore.getState().derived.totalStockByItem.get(1);
    expect(totalBefore).toBe(stk(200));

    const byGift = await recordEntry({
      kind: 'transfer',
      itemId: 1,
      fromAccountId: farmer.id,
      toAccountId: warehouse.id,
      orderId: null,
      units: stk(50),
      method: 'gift',
    });
    expect(byGift.entry).toMatchObject({ sends: 50, quotaUsed: 50 });
    let state = useAppStore.getState();
    expect(state.derived.totalStockByItem.get(1)).toBe(totalBefore);
    expect(state.derived.stock.get(`${farmer.id}:1`)?.stockUnits).toBe(stk(150));
    expect(state.derived.stock.get(`${warehouse.id}:1`)?.stockUnits).toBe(stk(50));
    expect(state.derived.quotas.get(farmer.id)?.used).toBe(50);
    expect(state.derived.quotas.get(warehouse.id)?.used).toBe(0);

    // 50 stk via trade = 13 trade (maks 4 stk per trade), tanpa memakai kuota gift.
    const byTrade = await recordEntry({
      kind: 'transfer',
      itemId: 1,
      fromAccountId: farmer.id,
      toAccountId: warehouse.id,
      orderId: null,
      units: stk(50),
      method: 'trade',
    });
    expect(byTrade.entry).toMatchObject({ sends: 13, quotaUsed: 0 });
    state = useAppStore.getState();
    expect(state.derived.totalStockByItem.get(1)).toBe(totalBefore);
    expect(state.derived.stock.get(`${farmer.id}:1`)?.stockUnits).toBe(stk(100));
    expect(state.derived.stock.get(`${warehouse.id}:1`)?.stockUnits).toBe(stk(100));
    expect(state.derived.quotas.get(farmer.id)?.used).toBe(50);
  });

  it('item tanpa stack: farming dalam satuan item boleh, transfer/pengiriman ditolak, stack khusus pesanan tidak mengubah database', async () => {
    await initStore();
    const farmer = await createAccount('Farmer 1', 'farming');
    const warehouse = await createAccount('Gudang', 'gudang');
    const customer = await createCustomer('Budi');

    // Item 2 belum punya ukuran stack → farming dicatat dalam satuan item.
    const farmUnits = await recordEntry({ kind: 'farming', itemId: 2, accountId: farmer.id, orderId: null, units: 10 });
    expect(farmUnits.entry.units).toBe(10);
    expect(farmUnits.warnings).toEqual([]);
    expect(useAppStore.getState().derived.stock.get(`${farmer.id}:2`)?.stockUnits).toBe(10);

    // Transfer dan pengiriman tanpa ukuran stack di mana pun ditolak.
    const transfer2 = await useAppStore.getState().recordEntry({
      kind: 'transfer',
      itemId: 2,
      fromAccountId: farmer.id,
      toAccountId: warehouse.id,
      orderId: null,
      units: 5,
      method: 'trade',
    });
    expect(transfer2).toMatchObject({ ok: false });
    if (!transfer2.ok) expect(transfer2.errors.map((e) => e.code)).toContain('STACK_SIZE_REQUIRED');

    const orderNoStack = await createOrder(customer.id, 2, 10);
    const deliveryNoStack = await useAppStore.getState().recordEntry({
      kind: 'delivery',
      itemId: 2,
      fromAccountId: farmer.id,
      orderId: orderNoStack.id,
      units: 5,
      method: 'gift',
    });
    expect(deliveryNoStack).toMatchObject({ ok: false });
    if (!deliveryNoStack.ok) expect(deliveryNoStack.errors.map((e) => e.code)).toContain('STACK_SIZE_REQUIRED');

    // Stack khusus pesanan (50) dipakai untuk pesanan itu saja; database item tetap null.
    const orderOverride = await createOrder(customer.id, 2, 500, { stackSize: 50 });
    expect(orderOverride.stackSize).toBe(50);
    expect(useAppStore.getState().items.find((i) => i.id === 2)?.stackSize).toBeNull();

    // Stack khusus tidak valid ditolak.
    const badOverride = await useAppStore.getState().saveOrder({
      customerId: customer.id,
      itemId: 2,
      quantityUnits: 500,
      stackSize: 0,
      price: 1_000_000,
      dueDate: '2026-12-27',
      deliveryMethod: 'either',
      notes: '',
    });
    expect(badOverride).toMatchObject({ ok: false });
    if (!badOverride.ok) expect(badOverride.errors.map((e) => e.code)).toContain('INVALID_STACK_SIZE');

    await recordEntry({ kind: 'farming', itemId: 2, accountId: farmer.id, orderId: orderOverride.id, units: 500 });
    const delivered = await recordEntry({
      kind: 'delivery',
      itemId: 2,
      fromAccountId: farmer.id,
      orderId: orderOverride.id,
      units: 100,
      method: 'gift',
    });
    // 100 item / 50 per stack = 2 stk → 2 kiriman gift.
    expect(delivered.entry).toMatchObject({ sends: 2, quotaUsed: 2 });
    const info = useAppStore.getState().derived.orders.get(orderOverride.id);
    expect(info).toMatchObject({ deliveredUnits: 100, remainingUnits: 400, status: 'sebagian_terkirim' });
    expect(useAppStore.getState().items.find((i) => i.id === 2)?.stackSize).toBeNull();
  });

  it('menolak aksi tidak valid tanpa mengubah data', async () => {
    await initStore();
    const farmer = await createAccount('Farmer 1');

    const duplicate = await useAppStore.getState().saveAccount({ name: 'farmer 1', role: 'gudang', ticketActiveUntil: null });
    expect(duplicate).toMatchObject({ ok: false });
    if (!duplicate.ok) expect(duplicate.errors[0]?.code).toBe('DUPLICATE_NAME');

    // Alokasi melebihi sisa pesanan ditolak.
    const customer = await createCustomer('Budi');
    const order = await createOrder(customer.id, 1, stk(10));
    const overAlloc = await useAppStore
      .getState()
      .setOrderAllocations(order.id, [{ accountId: farmer.id, targetUnits: stk(11) }]);
    expect(overAlloc).toMatchObject({ ok: false });
    if (!overAlloc.ok) expect(overAlloc.errors[0]?.code).toBe('ALLOCATIONS_EXCEED_ORDER');
    expect(useAppStore.getState().allocations).toEqual([]);

    // Pengaturan bahasa di luar pilihan ditolak; pilihan valid tersimpan di perangkat.
    const badSettings = await useAppStore
      .getState()
      .saveSettings({ language: 'fr' } as unknown as Parameters<ReturnType<typeof useAppStore.getState>['saveSettings']>[0]);
    expect(badSettings).toMatchObject({ ok: false });
    if (!badSettings.ok) expect(badSettings.errors.every((e) => e.code === 'INVALID_SETTINGS')).toBe(true);
    expect(useAppStore.getState().settings).toEqual({ language: 'id' });

    const goodSettings = await useAppStore.getState().saveSettings({ language: 'en' });
    expect(goodSettings).toEqual({ ok: true, value: { language: 'en' } });
    expect(useAppStore.getState().settings).toEqual({ language: 'en' });
    expect(settingsSchema.safeParse({ language: 'en' }).success).toBe(true);
  });
});

describe('appStore: sinkronisasi katalog', () => {
  it('menerapkan item komunitas & perubahan seed, memberi pemberitahuan stack pesanan lama, dan menyimpannya permanen', async () => {
    await initStore();
    const deviceId = useAppStore.getState().deviceId;
    const customer = await createCustomer('Budi');
    // Pengguna sempat mengisi stack khusus 50 untuk item 2 (di database belum ada stack).
    const order = await createOrder(customer.id, 2, 500, { stackSize: 50 });

    const approved = makeCatalogItem({
      id: 1_000_001,
      name: 'Bulu Naga',
      nameId: 'Bulu Naga ID',
      type: 'Material',
      stackSize: 50,
      sources: [{ monster: 'Naga', level: 30, map: 'Gua' }],
      submissionId: 'sub-1',
      version: 3,
      updatedAt: '2026-12-25T04:00:00.000Z',
    });
    const seedUpdate = makeCatalogItem({
      id: 2,
      name: 'Bilah Kayu',
      nameId: 'Bilah Kayu ID',
      origin: 'seed',
      stackSize: 20,
      version: 3,
      updatedAt: '2026-12-25T04:00:00.000Z',
    });
    mocks.fetchCatalog.mockClear();
    mocks.fetchCatalog.mockResolvedValueOnce({
      version: 3,
      items: [approved, seedUpdate],
      serverTime: '2026-12-25T04:00:00.000Z',
    });

    const result = await useAppStore.getState().syncCatalog();
    expect(result).toEqual({ ok: true, value: { received: 2, upgraded: 0, version: 3 } });
    expect(mocks.fetchCatalog).toHaveBeenCalledWith(0);

    let state = useAppStore.getState();
    expect(state.catalogCursor).toBe(3);
    expect(state.lastSyncAt).not.toBeNull();
    expect(state.syncError).toBeNull();
    expect(state.items.find((i) => i.id === 1_000_001)).toMatchObject({
      origin: 'community',
      nameId: 'Bulu Naga ID',
      stackSize: 50,
      submissionId: 'sub-1',
      catalogVersion: 3,
    });
    expect(state.items.find((i) => i.id === 2)).toMatchObject({ name: 'Bilah Kayu', nameId: 'Bilah Kayu ID', stackSize: 20, catalogVersion: 3 });
    expect(state.toasts.at(-1)?.message).toContain('Katalog diperbarui: 2 item dari server.');
    // Pesanan lama dengan stack khusus 50 tidak diubah otomatis; muncul pemberitahuan.
    expect(state.orders.find((o) => o.id === order.id)?.stackSize).toBe(50);
    expect(state.stackNotices).toEqual([
      { orderId: order.id, itemId: 2, orderStackSize: 50, itemStackSize: 20 },
    ]);

    // Pengguna memilih menyesuaikan pesanan ke ukuran stack database.
    const resolved = await useAppStore.getState().resolveStackNotice(order.id, true);
    expect(resolved.ok).toBe(true);
    state = useAppStore.getState();
    expect(state.stackNotices).toEqual([]);
    expect(state.orders.find((o) => o.id === order.id)?.stackSize).toBeNull();
    expect(state.items.find((i) => i.id === 2)?.stackSize).toBe(20);

    // Muat ulang dari IndexedDB: hasil sinkronisasi tetap ada dan cursor tidak mundur.
    useAppStore.setState(pristine, true);
    resetDbConnectionForTests();
    await initStore();
    const reloaded = useAppStore.getState();
    expect(reloaded.deviceId).toBe(deviceId);
    expect(reloaded.catalogCursor).toBe(3);
    expect(reloaded.items.find((i) => i.id === 1_000_001)).toMatchObject({
      origin: 'community',
      stackSize: 50,
      catalogVersion: 3,
    });
    expect(reloaded.items.find((i) => i.id === 2)?.stackSize).toBe(20);
    expect(reloaded.orders.find((o) => o.id === order.id)?.stackSize).toBeNull();
    expect(reloaded.customers.map((c) => c.nameIGN)).toEqual(['Budi']);
  });

  it('mencatat error sinkronisasi, menampilkan toast hanya saat manual, dan pulih setelah berhasil', async () => {
    await initStore();
    mocks.fetchCatalog.mockReset();

    mocks.fetchCatalog.mockRejectedValueOnce(new Error('Jaringan putus'));
    const silent = await useAppStore.getState().syncCatalog(true);
    expect(silent).toMatchObject({ ok: false });
    if (!silent.ok) expect(silent.errors[0]).toMatchObject({ code: 'SYNC_FAILED', message: 'Jaringan putus' });

    let state = useAppStore.getState();
    expect(state.syncError).toBe('Jaringan putus');
    expect(state.catalogCursor).toBe(0);
    expect(state.lastSyncAt).not.toBeNull(); // dari sinkronisasi awal
    expect(state.toasts.some((t) => t.tone === 'error')).toBe(false);

    mocks.fetchCatalog.mockRejectedValueOnce(new Error('Server mati'));
    const manual = await useAppStore.getState().syncCatalog();
    expect(manual).toMatchObject({ ok: false });
    state = useAppStore.getState();
    expect(state.syncError).toBe('Server mati');
    expect(state.toasts.at(-1)).toMatchObject({ tone: 'error', message: 'Sinkronisasi gagal: Server mati' });

    mocks.fetchCatalog.mockResolvedValueOnce(EMPTY_CATALOG);
    const recovered = await useAppStore.getState().syncCatalog(true);
    expect(recovered).toEqual({ ok: true, value: { received: 0, upgraded: 0, version: 0 } });
    state = useAppStore.getState();
    expect(state.syncError).toBeNull();
    expect(state.catalogCursor).toBe(0);
  });
});

describe('appStore: login, tamu, dan sinkronisasi data pengguna', () => {
  it('mode tamu bisa mencatat pesanan tanpa antrean; usulan item wajib login', async () => {
    await initStore();
    await createAccount('Farmer 1');
    const customer = await createCustomer('Budi');
    const order = await createOrder(customer.id, 1, stk(10));
    expect(useAppStore.getState().orders.map((o) => o.id)).toEqual([order.id]);
    expect(useAppStore.getState().outbox).toEqual([]);
    expect(mocks.postSync).not.toHaveBeenCalled();

    const submit = await useAppStore.getState().submitItem({
      kind: 'baru',
      name: 'Bulu Naga',
      type: 'Material',
      stackSize: 50,
    });
    expect(submit).toMatchObject({ ok: false });
    if (!submit.ok) expect(submit.errors[0]?.code).toBe('LOGIN_REQUIRED');
    expect(mocks.createSubmission).not.toHaveBeenCalled();
  });

  it('login dengan data tamu menawarkan unggah tanpa menimpa data server, lalu mengirim antrean sekali', async () => {
    await initStore();
    await createAccount('Farmer 1');
    const customer = await createCustomer('Budi');
    const order = await createOrder(customer.id, 1, stk(10));
    // Akun ini sudah punya data di server.
    serverData = {
      ...emptyServerData(),
      accounts: [makeAccount({ id: 'acc-server', name: 'Akun Server' })],
    };

    const login = await useAppStore.getState().loginWithTest(TEST_USER.email, TEST_USER.name);
    expect(login.ok).toBe(true);
    expect(useAppStore.getState().guestPrompt).toBe(true);
    // Belum ada data yang dikirim atau ditarik sebelum pengguna memilih.
    expect(mocks.postSync).not.toHaveBeenCalled();
    expect(mocks.fetchSync).not.toHaveBeenCalled();

    const resolved = await useAppStore.getState().resolveGuestPrompt(true);
    expect(resolved.ok).toBe(true);
    expect(mocks.postSync).toHaveBeenCalledTimes(1);
    const [payload, csrf] = mocks.postSync.mock.calls[0] as [SyncRequest, string];
    expect(payload.mergeGuest).toBe(true);
    expect(csrf).toBe(TEST_SESSION.csrfToken);
    expect(payload.mutations.map((m) => m.collection).sort()).toEqual(['accounts', 'customers', 'orders']);
    for (const mutation of payload.mutations) expect(mutation.id.length).toBeGreaterThanOrEqual(8);

    await vi.waitFor(() => {
      const state = useAppStore.getState();
      expect(state.outbox).toEqual([]);
      expect(state.syncing).toBe(false);
    });
    const state = useAppStore.getState();
    expect(state.guestPrompt).toBe(false);
    // Data server lama tidak tertimpa; data tamu ikut tersimpan.
    expect(state.accounts.map((a) => a.name).sort()).toEqual(['Akun Server', 'Farmer 1']);
    expect(state.customers.map((c) => c.nameIGN)).toEqual(['Budi']);
    expect(state.orders.map((o) => o.id)).toEqual([order.id]);
    expect(serverData.accounts.map((a) => a.name).sort()).toEqual(['Akun Server', 'Farmer 1']);
    expect(state.toasts.some((t) => t.tone === 'success' && t.message.includes('berhasil diunggah'))).toBe(true);
  });

  it('memilih "pakai data server saja" menghapus data tamu lalu memuat data akun dari server', async () => {
    await initStore();
    await createAccount('Farmer Tamu');
    serverData = {
      ...emptyServerData(),
      accounts: [makeAccount({ id: 'acc-server', name: 'Akun Server' })],
    };

    expectOk(await useAppStore.getState().loginWithTest(TEST_USER.email, TEST_USER.name));
    expect(useAppStore.getState().guestPrompt).toBe(true);

    const resolved = await useAppStore.getState().resolveGuestPrompt(false);
    expect(resolved.ok).toBe(true);
    expect(mocks.postSync).not.toHaveBeenCalled();
    const state = useAppStore.getState();
    expect(state.guestPrompt).toBe(false);
    expect(state.accounts.map((a) => a.name)).toEqual(['Akun Server']);
    expect(state.outbox).toEqual([]);
  });

  it('entri offline yang gagal terkirim diulang dengan id mutasi yang sama dan terkirim sekali setelah online', async () => {
    await initStore();
    await loginFresh();

    mocks.postSync.mockRejectedValueOnce(new Error('Jaringan putus'));
    const farmer = await createAccount('Farmer 1');

    // Timer otomatis (350 ms) mencoba mengirim dan gagal.
    await vi.waitFor(
      () => {
        expect(mocks.postSync).toHaveBeenCalledTimes(1);
        expect(useAppStore.getState().syncError).toBe('Jaringan putus');
      },
      { timeout: 3000 },
    );
    let state = useAppStore.getState();
    expect(state.outbox).toHaveLength(1);
    expect(state.outbox[0]?.entityId).toBe(farmer.id);
    const firstAttempt = (mocks.postSync.mock.calls[0] as [SyncRequest, string])[0];
    expect(firstAttempt.mutations).toHaveLength(1);
    const mutationId = firstAttempt.mutations[0]!.id;
    expect(serverData.accounts).toEqual([]);

    // Koneksi pulih: kirim ulang manual.
    const retry = await useAppStore.getState().syncNow(true);
    expect(retry).toBeUndefined();
    await vi.waitFor(() => {
      expect(useAppStore.getState().outbox).toEqual([]);
    });
    expect(mocks.postSync).toHaveBeenCalledTimes(2);
    const secondAttempt = (mocks.postSync.mock.calls[1] as [SyncRequest, string])[0];
    expect(secondAttempt.mutations).toHaveLength(1);
    expect(secondAttempt.mutations[0]?.id).toBe(mutationId);
    expect(secondAttempt.mergeGuest).toBeUndefined();
    expect((mocks.postSync.mock.calls[1] as [SyncRequest, string])[1]).toBe(TEST_SESSION.csrfToken);

    state = useAppStore.getState();
    expect(state.syncError).toBeNull();
    expect(state.accounts.map((a) => a.name)).toEqual(['Farmer 1']);
    expect(serverData.accounts.map((a) => a.name)).toEqual(['Farmer 1']);
    expect(mocks.postSync.mock.calls[1]?.[0].mutations).toHaveLength(1);
    expect(state.toasts.some((t) => t.tone === 'success' && t.message === 'Sinkronisasi selesai.')).toBe(true);
  });

  it('menolak keluar biasa saat masih ada antrean dan mengizinkan keluar paksa yang membersihkan data lokal', async () => {
    await initStore();
    await loginFresh();
    const farmer = await createAccount('Farmer 1');
    expect(useAppStore.getState().outbox).toHaveLength(1);

    // Keluar biasa sebelum antrean sempat terkirim → ditolak.
    const blocked = await useAppStore.getState().logout();
    expect(blocked).toMatchObject({ ok: false });
    if (!blocked.ok) expect(blocked.errors[0]?.code).toBe('PENDING_SYNC');
    expect(useAppStore.getState().auth.authenticated).toBe(true);
    expect(useAppStore.getState().accounts.map((a) => a.name)).toEqual(['Farmer 1']);
    expect(mocks.logoutRequest).not.toHaveBeenCalled();

    // Keluar paksa: sesi diakhiri dan data akun di perangkat dihapus.
    const forced = await useAppStore.getState().logout({ force: true });
    expect(forced.ok).toBe(true);
    expect(mocks.logoutRequest).toHaveBeenCalledWith(TEST_SESSION.csrfToken);
    const state = useAppStore.getState();
    expect(state.auth.authenticated).toBe(false);
    expect(state.accounts).toEqual([]);
    expect(state.outbox).toEqual([]);
    expect(state.orders).toEqual([]);
    expect(state.ledger).toEqual([]);
    // Katalog & bahasa tetap tersimpan.
    expect(state.items).toHaveLength(2);
    expect(state.settings).toEqual({ language: 'id' });
    // Data yang sempat terkirim ke server tidak ikut terhapus di server.
    expect(farmer.id).toBeTruthy();
  });

  it('menyelesaikan konflik pesanan dengan memilih versi server atau mengirim ulang perubahan di atas versi server', async () => {
    await initStore();
    await loginFresh();
    const customer = await createCustomer('Budi');
    const order = await createOrder(customer.id, 1, stk(10));
    await useAppStore.getState().syncNow(true);
    await vi.waitFor(() => expect(useAppStore.getState().outbox).toEqual([]));

    // Perangkat lain mengubah jumlah pesanan menjadi 777 unit; server berada di versi 2.
    const serverOrder: Order = { ...order, quantityUnits: 777, version: 2, paidAt: null, updatedAt: '2026-12-25T05:00:00.000Z' };
    const conflictResponse = (payload: SyncRequest, useServer: boolean): SyncResponse => {
      const mutation = payload.mutations[0]!;
      return {
        accepted: [],
        skipped: [],
        conflicts: [
          {
            mutationId: mutation.id,
            collection: 'orders',
            entityId: order.id,
            server: useServer ? serverOrder : { ...serverOrder, version: 3, quantityUnits: 888 },
            version: useServer ? 2 : 3,
          },
        ],
        data: snapshotOf({
          ...serverData,
          orders: [useServer ? serverOrder : { ...serverOrder, version: 3, quantityUnits: 888 }],
        }),
      };
    };

    // 1) Pengguna memilih versi server: perubahan lokal dibatalkan, data mengikuti server.
    mocks.postSync.mockImplementationOnce(async (payload: SyncRequest) => conflictResponse(payload, true));
    expectOk(await useAppStore.getState().markOrderPaid(order.id, true));
    await useAppStore.getState().syncNow(true);
    let state = useAppStore.getState();
    expect(state.conflicts).toHaveLength(1);
    expect(state.conflicts[0]).toMatchObject({ collection: 'orders', entityId: order.id, version: 2 });
    expect(state.outbox).toHaveLength(1);
    expect(state.orders.find((o) => o.id === order.id)?.paidAt).not.toBeNull();

    const conflictId = state.conflicts[0]!.mutationId;
    const chooseServer = await useAppStore.getState().resolveConflict(conflictId, 'server');
    expect(chooseServer.ok).toBe(true);
    state = useAppStore.getState();
    expect(state.conflicts).toEqual([]);
    expect(state.outbox).toEqual([]);
    expect(state.orders.find((o) => o.id === order.id)).toMatchObject({
      quantityUnits: 777,
      version: 2,
      paidAt: null,
    });
    expect(state.allocations).toEqual([]);

    // 2) Konflik berikutnya: pengguna memilih perubahannya sendiri, dikirim ulang dengan baseVersion server.
    const freshOrder = state.orders.find((o) => o.id === order.id)!;
    const serverOrderV3: Order = { ...freshOrder, quantityUnits: 888, version: 3, paidAt: null };
    mocks.postSync.mockImplementationOnce(async (payload: SyncRequest) => {
      const mutation = payload.mutations[0]!;
      return {
        accepted: [],
        skipped: [],
        conflicts: [
          {
            mutationId: mutation.id,
            collection: 'orders',
            entityId: order.id,
            server: serverOrderV3,
            version: 3,
          },
        ],
        data: snapshotOf({ ...serverData, orders: [serverOrderV3] }),
      };
    });
    expectOk(await useAppStore.getState().markOrderPaid(order.id, true));
    await useAppStore.getState().syncNow(true);
    state = useAppStore.getState();
    expect(state.conflicts).toHaveLength(1);
    const secondConflictId = state.conflicts[0]!.mutationId;

    const chooseMine = await useAppStore.getState().resolveConflict(secondConflictId, 'mine');
    expect(chooseMine.ok).toBe(true);
    await vi.waitFor(() => {
      const current = useAppStore.getState();
      expect(current.conflicts).toEqual([]);
      expect(current.outbox).toEqual([]);
      expect(current.orders.find((o) => o.id === order.id)?.paidAt).not.toBeNull();
    });
    const resubmitted = mocks.postSync.mock.calls.at(-1)?.[0] as SyncRequest;
    expect(resubmitted.mutations[0]).toMatchObject({ collection: 'orders', entityId: order.id, baseVersion: 3 });
    // Mutasi yang sama dikirim ulang dengan id tetap agar idempoten di server.
    expect(resubmitted.mutations[0]?.id).toBe(secondConflictId);
  });

  it('menyimpan usulan item hanya saat login, menampilkan pesan terima kasih, dan bisa dibatalkan', async () => {
    await initStore();
    await loginFresh();

    const created: SubmissionCreatedResponse = {
      id: 'sub-0001',
      status: 'menunggu',
      createdAt: FIXED_ISO,
      warnings: ['Nama mirip dengan item lain di database.'],
    };
    mocks.createSubmission.mockResolvedValue(created);
    const mine = {
      id: 'sub-0001',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
      kind: 'baru',
      itemId: null,
      baseItemVersion: null,
      itemNameSnapshot: null,
      baseSnapshot: null,
      proposed: { name: 'Bulu Naga', nameId: null, type: 'Material', stackSize: 50 },
      note: '',
      proofUrl: null,
      proofImageUrl: null,
      proposerName: TEST_USER.name,
      proposerEmail: TEST_USER.email,
      status: 'menunggu',
      rejectionReason: null,
      reviewedAt: null,
      reviewedBy: null,
      resultingItemId: null,
      stale: false,
    } as unknown as ItemSubmission;
    mocks.fetchMySubmissions.mockResolvedValue({ submissions: [mine] });

    const submit = await useAppStore.getState().submitItem({
      kind: 'baru',
      name: 'Bulu Naga',
      type: 'Material',
      stackSize: 50,
      nameId: 'Bulu Naga ID',
      sources: [{ monster: 'Naga', level: 30, map: 'Gua' }],
      note: 'Dari farming naga',
    });
    expect(submit.ok).toBe(true);
    expect(mocks.createSubmission).toHaveBeenCalledTimes(1);
    const [payload, csrf] = mocks.createSubmission.mock.calls[0] as [Record<string, unknown>, string];
    expect(csrf).toBe(TEST_SESSION.csrfToken);
    expect(payload).toMatchObject({
      kind: 'baru',
      name: 'Bulu Naga',
      nameId: 'Bulu Naga ID',
      type: 'Material',
      stackSize: 50,
      note: 'Dari farming naga',
    });
    let state = useAppStore.getState();
    expect(state.submissions.map((s) => s.id)).toEqual(['sub-0001']);
    expect(state.toasts.some((t) => t.tone === 'success' && t.message === THANK_YOU_MESSAGE)).toBe(true);
    expect(state.toasts.some((t) => t.tone === 'warning' && t.message.includes('Nama mirip'))).toBe(true);

    mocks.cancelSubmissionRequest.mockResolvedValue({
      id: 'sub-0001',
      status: 'dibatalkan',
      kind: 'baru',
      rejectionReason: null,
      reviewedAt: null,
      itemId: null,
      resultingItemId: null,
    });
    mocks.fetchMySubmissions.mockResolvedValue({ submissions: [] });
    const cancel = await useAppStore.getState().cancelSubmission('sub-0001');
    expect(cancel.ok).toBe(true);
    expect(mocks.cancelSubmissionRequest).toHaveBeenCalledWith('sub-0001', TEST_SESSION.csrfToken);
    state = useAppStore.getState();
    expect(state.submissions).toEqual([]);
    expect(state.toasts.some((t) => t.tone === 'success' && t.message.includes('Usulan dibatalkan'))).toBe(true);
  });
});

describe('appStore: cadangan JSON', () => {
  it('ekspor lalu impor di perangkat baru memulihkan data tanpa menimpa deviceId baru', async () => {
    await initStore();
    const originalDevice = useAppStore.getState().deviceId;

    const farmer = await createAccount('Farmer 1');
    const customer = await createCustomer('Budi');
    const order = await createOrder(customer.id, 1, stk(500));
    await recordEntry({ kind: 'farming', itemId: 1, accountId: farmer.id, orderId: order.id, units: stk(100) });
    const backupSettings = makeSettings({ language: 'en' });
    expectOk(await useAppStore.getState().saveSettings(backupSettings));

    const backup = useAppStore.getState().exportBackup();
    expect(backup.format).toBe('toram-tracker-backup');
    // Item seed tanpa isian stack lokal tidak ikut diekspor (sudah ada di seed bawaan).
    expect(backup.data.items.map((i) => i.id).sort()).toEqual([1]);
    expect(backup.data.settings).toEqual(backupSettings);

    // Perangkat baru: database kosong dengan deviceId berbeda.
    freshIndexedDb();
    useAppStore.setState(pristine, true);
    await initStore();
    const fresh = useAppStore.getState();
    expect(fresh.deviceId).not.toBe(originalDevice);
    expect(fresh.accounts).toEqual([]);
    expect(fresh.settings).toEqual({ language: 'id' });
    expect(fresh.items.find((i) => i.id === 2)?.stackSize).toBeNull();

    const payload = JSON.parse(JSON.stringify(backup)) as BackupV1;
    // Misalnya cadangan berasal dari perangkat yang sempat punya isian stack lokal untuk item 2.
    payload.data.items = [...payload.data.items, makeLocalItem({ id: 2, name: 'Bilah Kayu', stackSize: 10 })];
    const result = await useAppStore.getState().importBackup(payload);
    expect(result).toEqual({ ok: true, value: undefined });

    const restored = useAppStore.getState();
    expect(restored.deviceId).toBe(fresh.deviceId);
    expect(restored.accounts.map((a) => a.name)).toEqual(['Farmer 1']);
    expect(restored.customers.map((c) => c.nameIGN)).toEqual(['Budi']);
    expect(restored.orders).toHaveLength(1);
    expect(restored.ledger).toHaveLength(1);
    expect(restored.settings).toEqual(backupSettings);
    expect(restored.items.find((i) => i.id === 2)?.stackSize).toBe(10);
    expect(restored.derived.stock.get(`${farmer.id}:1`)?.stockUnits).toBe(stk(100));
    expect(restored.catalogCursor).toBe(0);
    expect(restored.heldLegacy).toBeNull();
    expect(restored.toasts.some((t) => t.tone === 'success' && t.message === 'Cadangan berhasil dipulihkan.')).toBe(true);

    // Cadangan dengan format salah ditolak tanpa merusak data yang sudah ada.
    const bad = await useAppStore
      .getState()
      .importBackup({ ...backup, format: 'bukan-backup' } as unknown as BackupV1);
    expect(bad).toMatchObject({ ok: false });
    if (!bad.ok) {
      expect(bad.errors[0]?.code).toBe('INVALID_BACKUP');
      expect(bad.errors[0]?.message).toContain('format');
    }
    expect(useAppStore.getState().accounts.map((a) => a.name)).toEqual(['Farmer 1']);

    // Cadangan dengan referensi rusak (pesanan tanpa pelanggan) juga ditolak.
    const broken = { ...payload, data: { ...payload.data, customers: [] } };
    const brokenResult = await useAppStore.getState().importBackup(broken);
    expect(brokenResult).toMatchObject({ ok: false });
    if (!brokenResult.ok) {
      expect(brokenResult.errors[0]?.code).toBe('INVALID_BACKUP');
      expect(brokenResult.errors[0]?.message).toContain('pelanggan tidak ditemukan');
    }
    expect(useAppStore.getState().orders).toHaveLength(1);
  });

  it('mengimpor cadangan lama: item pribadi menjadi usulan tertahan, data terkait ditahan, lalu pulih setelah dihubungkan ke item pengganti', async () => {
    await initStore();

    const backupItems: LocalItem[] = [
      makeLocalItem({ id: 1, name: 'Bulu Serigala', stackSize: 99 }),
      makeLocalItem({ id: -1, name: 'Item Pribadi Lama', origin: 'private', stackSize: 25 }),
    ];
    const legacyBackup = createBackup(
      {
        accounts: [makeAccount({ id: 'acc-1', name: 'Farmer Lama' })],
        customers: [makeCustomer({ id: 'cust-1', nameIGN: 'Budi' })],
        orders: [makeOrder({ id: 'order-pribadi', customerId: 'cust-1', itemId: -1, quantityUnits: 50 })],
        allocations: [],
        ledger: [makeLedgerEntry({ id: 'e-pribadi', kind: 'farming', itemId: -1, toAccountId: 'acc-1', units: 50 })],
        stockTargets: [makeStockTarget({ id: 't-pribadi', itemId: -1, targetUnits: 100 })],
        settings: makeSettings(),
      },
      backupItems,
      '1.1.0',
      new Date('2026-12-25T03:00:00.000Z'),
    );

    const imported = await useAppStore.getState().importBackup(JSON.parse(JSON.stringify(legacyBackup)) as BackupV1);
    expect(imported.ok).toBe(true);
    let state = useAppStore.getState();
    expect(state.items.some((i) => i.id === -1)).toBe(false);
    expect(state.orders).toEqual([]);
    expect(state.ledger).toEqual([]);
    expect(state.stockTargets).toEqual([]);
    expect(state.heldLegacy?.items).toHaveLength(1);
    expect(state.heldLegacy?.items[0]).toMatchObject({
      localId: -1,
      name: 'Item Pribadi Lama',
      stackSize: 25,
      status: 'belum_diusulkan',
  });
    expect(state.heldLegacy?.orders.map((o) => o.id)).toEqual(['order-pribadi']);
    expect(state.heldLegacy?.ledger.map((e) => e.id)).toEqual(['e-pribadi']);
    expect(state.heldLegacy?.stockTargets.map((t) => t.id)).toEqual(['t-pribadi']);
    expect(state.toasts.some((t) => t.tone === 'warning' && t.message.includes('item pribadi lama diubah menjadi usulan'))).toBe(true);
    // Tamu tidak bisa mengirim usulan; harus login dulu.
    const guestSubmit = await useAppStore.getState().submitHeldLegacyItem(-1);
    expect(guestSubmit).toMatchObject({ ok: false });
    if (!guestSubmit.ok) expect(guestSubmit.errors[0]?.code).toBe('LOGIN_REQUIRED');

    // Hubungkan item lama ke item katalog yang sudah ada (Bulu Serigala, id 1).
    const resolved = await useAppStore.getState().resolveHeldLegacyItem(-1, 1);
    expect(resolved.ok).toBe(true);
    state = useAppStore.getState();
    expect(state.heldLegacy).toBeNull();
    expect(state.orders).toHaveLength(1);
    expect(state.orders[0]).toMatchObject({ id: 'order-pribadi', itemId: 1, quantityUnits: 50 });
    expect(state.ledger).toHaveLength(1);
    expect(state.ledger[0]).toMatchObject({ id: 'e-pribadi', itemId: 1 });
    expect(state.stockTargets).toHaveLength(1);
    expect(state.stockTargets[0]).toMatchObject({ id: 't-pribadi', itemId: 1 });
    expect(state.toasts.some((t) => t.tone === 'success' && t.message.includes('dihubungkan ke item pengganti'))).toBe(true);
  });
});
