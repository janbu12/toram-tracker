import { create } from 'zustand';
import {
  APP_VERSION,
  DEFAULT_GAME_SETTINGS,
  DEFAULT_SETTINGS,
  LIMITS,
  buildLedgerEntry,
  buildReversal,
  createBackup,
  deriveState,
  effectiveStackSize,
  formatQty,
  isStackKnown,
  isValidDateKey,
  itemDisplayName,
  parseBackup,
  planCatalogSync,
  settingsSchema,
  suggestAllocations,
} from '@toram/core';
import type {
  Account,
  AccountRole,
  Allocation,
  Announcement,
  AuthConfigResponse,
  AuthSessionInfo,
  BackupV1,
  Customer,
  DeliveryMethod,
  DerivedState,
  DomainError,
  EntryContext,
  EntryDraft,
  GameSettings,
  ItemSource,
  ItemSubmission,
  LedgerEntry,
  LocalItem,
  Order,
  Settings,
  StockTarget,
  SubmissionCreatePayload,
  SubmissionCreatedResponse,
  SyncConflict,
  SyncMutation,
  UserDataSnapshot,
  UUID,
} from '@toram/core';
import {
  ApiError,
  cancelSubmissionRequest,
  createSubmission,
  fetchAuthConfig,
  fetchCatalog as apiFetchCatalog,
  fetchMySubmissions,
  fetchSession,
  fetchSync,
  isAuthError,
  isBlockedError,
  loginWithGoogle as apiLoginWithGoogle,
  loginWithTest as apiLoginWithTest,
  logoutRequest,
  postSync,
  sendHeartbeat,
} from '../lib/api.js';
import { mergeReleased, releaseHeldItem } from '../lib/held.js';
import { newId } from '../lib/ids.js';
import {
  appendLedgerEntry,
  applyCatalogSync,
  clearUserData,
  deleteStockTarget as repoDeleteStockTarget,
  enqueueOutbox,
  ensureSeeded,
  importBackupData,
  loadMeta,
  loadSnapshot,
  openAppDb,
  putAccount,
  putAllocationsForOrder,
  putCustomer,
  putOrderWithAllocations,
  putStockTarget,
  removeOutbox,
  replaceUserCollections,
  saveConflicts,
  saveHeldLegacy,
  saveMeta,
  saveSettings as repoSaveSettings,
  toSyncMutations,
} from '../lib/repository.js';
import type { HeldLegacy, OutboxMutation, ToramDb } from '../lib/repository.js';
import { fetchSeedItems } from '../lib/seedData.js';

/* ------------------------------------------------------------------ */
/* Tipe bantuan                                                        */
/* ------------------------------------------------------------------ */

export type ToastTone = 'success' | 'error' | 'info' | 'warning';

export interface Toast {
  id: string;
  message: string;
  tone: ToastTone;
}

export type ActionResult<T = undefined> = { ok: true; value: T } | { ok: false; errors: DomainError[] };

const ok = <T>(value: T): ActionResult<T> => ({ ok: true, value });
const fail = <T = never>(errors: DomainError[]): ActionResult<T> => ({ ok: false, errors });
const error = (code: string, message: string): DomainError => ({ code, message });

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export const THANK_YOU_MESSAGE = 'Terima kasih sudah mengajukan usulan untuk mengembangkan web ini.';

export interface AccountInput {
  name: string;
  role: AccountRole;
  ticketActiveUntil: string | null;
}

export interface CustomerInput {
  nameIGN: string;
  note: string;
}

export interface AllocationInput {
  accountId: UUID;
  targetUnits: number;
}

export interface OrderInput {
  customerId: UUID;
  itemId: number;
  quantityUnits: number;
  /** Ukuran stack khusus pesanan ini (hanya untuk item tanpa stack di database). */
  stackSize?: number | null;
  price: number;
  dueDate: string;
  deliveryMethod: DeliveryMethod;
  notes: string;
  /** Bila undefined saat mengubah pesanan, alokasi lama dipertahankan. */
  allocations?: AllocationInput[];
}

export interface StockTargetInput {
  itemId: number;
  targetUnits: number;
  note: string;
}

export interface SubmissionInput {
  kind: 'baru' | 'perubahan';
  itemId?: number | null;
  name: string;
  nameId?: string | null;
  type: string;
  stackSize?: number | null;
  processMaterial?: string | null;
  processPoint?: number | null;
  sellPrice?: number | null;
  sources?: ItemSource[];
  note?: string | null;
  proofUrl?: string | null;
  proofImage?: string | null;
  proofImageKey?: string | null;
}

export interface StackNotice {
  orderId: string;
  itemId: number;
  orderStackSize: number;
  itemStackSize: number;
}

interface DataView {
  accounts: Account[];
  customers: Customer[];
  orders: Order[];
  allocations: Allocation[];
  ledger: LedgerEntry[];
  stockTargets: StockTarget[];
  items: LocalItem[];
  /** Preferensi perangkat (tidak disinkronkan). */
  settings: Settings;
  /** Aturan game dari server (diatur admin). */
  gameSettings: GameSettings;
  announcements: Announcement[];
  /** Usulan milik pengguna yang sedang login (dari server). */
  submissions: ItemSubmission[];
}

function computeDerived(data: Pick<DataView, 'accounts' | 'orders' | 'ledger' | 'stockTargets' | 'gameSettings'>, now: number): DerivedState {
  return deriveState(
    {
      accounts: data.accounts,
      orders: data.orders,
      ledger: data.ledger,
      stockTargets: data.stockTargets,
      settings: data.gameSettings,
    },
    now,
  );
}

function upsertById<T extends { id: string | number }>(list: readonly T[], item: T): T[] {
  const index = list.findIndex((entry) => entry.id === item.id);
  if (index === -1) return [...list, item];
  const next = [...list];
  next[index] = item;
  return next;
}

const UNAUTHENTICATED: AuthSessionInfo = {
  authenticated: false,
  user: null,
  csrfToken: null,
  expiresAt: null,
};

function deviceKind(): string {
  if (typeof navigator === 'undefined') return 'unknown';
  const ua = navigator.userAgent || '';
  return /android|iphone|ipad|ipod|mobile/i.test(ua) ? 'mobile' : 'desktop';
}

function browserOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function collectionsOf(state: DataView): {
  accounts: Account[];
  customers: Customer[];
  orders: Order[];
  allocations: Allocation[];
  ledger: LedgerEntry[];
  stockTargets: StockTarget[];
} {
  return {
    accounts: state.accounts,
    customers: state.customers,
    orders: state.orders,
    allocations: state.allocations,
    ledger: state.ledger,
    stockTargets: state.stockTargets,
  };
}

/** Tampilkan mutasi lokal yang belum terkirim di atas salinan data server. */
function overlayOutbox(
  base: ReturnType<typeof collectionsOf>,
  outbox: readonly OutboxMutation[],
): ReturnType<typeof collectionsOf> {
  const next = {
    accounts: [...base.accounts],
    customers: [...base.customers],
    orders: [...base.orders],
    allocations: [...base.allocations],
    ledger: [...base.ledger],
    stockTargets: [...base.stockTargets],
  };
  for (const mutation of outbox) {
    if (mutation.op === 'delete') {
      if (mutation.collection === 'stockTargets') {
        next.stockTargets = next.stockTargets.filter((t) => t.id !== mutation.entityId);
      } else if (mutation.collection === 'allocations') {
        next.allocations = next.allocations.filter((a) => a.id !== mutation.entityId);
      }
      continue;
    }
    const data = mutation.data as (Record<string, unknown> & { id?: string }) | undefined;
    if (!data) continue;
    const entity = { ...data, id: mutation.entityId };
    switch (mutation.collection) {
      case 'accounts':
        next.accounts = upsertById(next.accounts, entity as unknown as Account);
        break;
      case 'customers':
        next.customers = upsertById(next.customers, entity as unknown as Customer);
        break;
      case 'orders':
        next.orders = upsertById(next.orders, entity as unknown as Order);
        break;
      case 'allocations':
        next.allocations = upsertById(next.allocations, entity as unknown as Allocation);
        break;
      case 'ledger':
        next.ledger = upsertById(next.ledger, entity as unknown as LedgerEntry);
        break;
      case 'stockTargets':
        next.stockTargets = upsertById(next.stockTargets, entity as unknown as StockTarget);
        break;
      default:
        break;
    }
  }
  return next;
}

function hasLocalUserData(state: DataView): boolean {
  return (
    state.accounts.length > 0 ||
    state.customers.length > 0 ||
    state.orders.length > 0 ||
    state.allocations.length > 0 ||
    state.ledger.length > 0 ||
    state.stockTargets.length > 0
  );
}

function upsertMutation(
  collection: SyncMutation['collection'],
  entityId: string,
  data: unknown,
  baseVersion?: number,
): SyncMutation {
  const mutation: SyncMutation = { id: newId(), collection, entityId, op: 'upsert', data };
  if (baseVersion !== undefined) mutation.baseVersion = baseVersion;
  return mutation;
}

function deleteMutation(collection: SyncMutation['collection'], entityId: string): SyncMutation {
  return { id: newId(), collection, entityId, op: 'delete' };
}

let dbPromise: Promise<ToramDb> | null = null;
function getDb(): Promise<ToramDb> {
  if (!dbPromise) dbPromise = openAppDb();
  return dbPromise;
}

/** Reset koneksi database (dipakai pengujian). */
export function resetDbConnectionForTests(): void {
  dbPromise = null;
  syncChain = Promise.resolve();
  inFlightIds = new Set();
  if (scheduleTimer !== null) {
    clearTimeout(scheduleTimer);
    scheduleTimer = null;
  }
}

/* ------------------------------------------------------------------ */
/* Store                                                               */
/* ------------------------------------------------------------------ */

export interface AppStore extends DataView {
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  now: number;
  derived: DerivedState;
  catalogCursor: number;
  deviceId: string;
  seededAt: string | null;
  toasts: Toast[];

  /* Auth & sinkronisasi */
  auth: AuthSessionInfo;
  authChecked: boolean;
  authConfig: { googleClientId: string | null; testAuth: boolean };
  blockedMessage: string | null;
  guestPrompt: boolean;
  syncing: boolean;
  syncError: string | null;
  lastSyncAt: string | null;
  outbox: OutboxMutation[];
  conflicts: SyncConflict[];
  heldLegacy: HeldLegacy | null;
  stackNotices: StackNotice[];

  init: () => Promise<void>;
  tick: () => void;
  toast: (message: string, tone?: ToastTone) => void;
  dismissToast: (id: string) => void;

  refreshConfig: () => Promise<void>;
  refreshSession: () => Promise<void>;
  loginWithGoogle: (credential: string) => Promise<ActionResult<AuthSessionInfo>>;
  loginWithTest: (email: string, name?: string) => Promise<ActionResult<AuthSessionInfo>>;
  resolveGuestPrompt: (upload: boolean) => Promise<ActionResult<undefined>>;
  logout: (options?: { force?: boolean }) => Promise<ActionResult<undefined>>;
  heartbeat: () => Promise<void>;
  syncNow: (manual?: boolean) => Promise<void>;
  resolveConflict: (mutationId: string, choice: 'server' | 'mine') => Promise<ActionResult<undefined>>;
  resolveStackNotice: (orderId: string, adjust: boolean) => Promise<ActionResult<undefined>>;

  recordEntry: (draft: EntryDraft) => Promise<ActionResult<{ entry: LedgerEntry; warnings: DomainError[] }>>;
  reverseEntry: (entryId: UUID, note?: string) => Promise<ActionResult<LedgerEntry>>;

  saveAccount: (input: AccountInput, existingId?: UUID) => Promise<ActionResult<Account>>;
  setAccountArchived: (accountId: UUID, archived: boolean) => Promise<ActionResult<Account>>;

  saveCustomer: (input: CustomerInput, existingId?: UUID) => Promise<ActionResult<Customer>>;

  saveOrder: (input: OrderInput, existingId?: UUID) => Promise<ActionResult<Order>>;
  setOrderAllocations: (orderId: UUID, targets: AllocationInput[]) => Promise<ActionResult<Allocation[]>>;
  applySuggestedAllocations: (
    orderId: UUID,
  ) => Promise<ActionResult<{ assignedUnits: number; unassignedUnits: number; accountCount: number; capacityLimited: boolean }>>;
  markOrderPaid: (orderId: UUID, paid: boolean) => Promise<ActionResult<Order>>;
  cancelOrder: (orderId: UUID) => Promise<ActionResult<Order>>;

  saveStockTarget: (input: StockTargetInput, existingId?: UUID) => Promise<ActionResult<StockTarget>>;
  deleteStockTarget: (id: UUID) => Promise<ActionResult<undefined>>;

  saveSettings: (input: Settings) => Promise<ActionResult<Settings>>;
  toggleFavoriteItem: (itemId: number) => Promise<ActionResult<Settings>>;

  submitItem: (input: SubmissionInput) => Promise<ActionResult<SubmissionCreatedResponse>>;
  cancelSubmission: (id: UUID) => Promise<ActionResult<undefined>>;
  refreshMySubmissions: () => Promise<void>;
  submitHeldLegacyItem: (localId: number) => Promise<ActionResult<undefined>>;
  resolveHeldLegacyItem: (localId: number, replacementItemId: number) => Promise<ActionResult<undefined>>;

  syncCatalog: (silent?: boolean) => Promise<ActionResult<{ received: number; upgraded: number; version: number }>>;
  importBackup: (backup: BackupV1) => Promise<ActionResult<undefined>>;
  exportBackup: () => BackupV1;
}

const initialNow = Date.now();
const initialData: DataView = {
  accounts: [],
  customers: [],
  orders: [],
  allocations: [],
  ledger: [],
  stockTargets: [],
  items: [],
  settings: { ...DEFAULT_SETTINGS },
  gameSettings: { ...DEFAULT_GAME_SETTINGS },
  announcements: [],
  submissions: [],
};

/* Variabel tingkat modul untuk mengatur antrean sinkronisasi. */
let syncChain: Promise<void> = Promise.resolve();
let inFlightIds: ReadonlySet<string> = new Set();
let scheduleTimer: ReturnType<typeof setTimeout> | null = null;

export const useAppStore = create<AppStore>()((set, get) => {
  /** Gabungkan perubahan data lalu hitung ulang seluruh state turunan. */
  function commitData(partial: Partial<AppStore>): void {
    set((state) => {
      const merged = { ...state, ...partial };
      return { ...partial, derived: computeDerived(merged, merged.now) };
    });
  }

  function itemName(itemId: number): string {
    const state = get();
    const item = state.items.find((i) => i.id === itemId);
    return item ? itemDisplayName(item, state.settings.language) : `Item #${itemId}`;
  }

  function itemQty(units: number, itemId: number, orderId?: string | null): string {
    const state = get();
    const item = state.items.find((i) => i.id === itemId);
    const order = orderId ? state.orders.find((o) => o.id === orderId) : undefined;
    return formatQty(units, effectiveStackSize(item, order));
  }

  /* ---------------------------------------------------------------- */
  /* Sinkronisasi: antrean, terapkan snapshot, konflik                */
  /* ---------------------------------------------------------------- */

  async function enqueueForSync(mutation: SyncMutation): Promise<void> {
    const state = get();
    if (!state.auth.authenticated) return;
    const db = await getDb();
    const outbox = await enqueueOutbox(db, mutation, inFlightIds);
    set({ outbox });
    scheduleSync();
  }

  function scheduleSync(delay = 350): void {
    if (!get().auth.authenticated) return;
    if (scheduleTimer !== null) clearTimeout(scheduleTimer);
    scheduleTimer = setTimeout(() => {
      scheduleTimer = null;
      void requestSync(false, false);
    }, delay);
  }

  function requestSync(mergeGuest: boolean, manual: boolean): Promise<void> {
    const run = () => performSync(mergeGuest, manual);
    const next = syncChain.then(run, run);
    syncChain = next.catch(() => undefined);
    return next;
  }

  async function applySnapshot(snapshot: UserDataSnapshot, keepOutboxOverlay: boolean): Promise<void> {
    const db = await getDb();
    const state = get();
    const base = {
      accounts: snapshot.accounts,
      customers: snapshot.customers,
      orders: snapshot.orders,
      allocations: snapshot.allocations,
      ledger: snapshot.ledger,
      stockTargets: snapshot.stockTargets,
    };
    const merged = keepOutboxOverlay ? overlayOutbox(base, state.outbox) : base;
    await replaceUserCollections(db, merged);
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    commitData({
      ...merged,
      now,
      gameSettings: snapshot.gameSettings ?? state.gameSettings,
      announcements: snapshot.announcements ?? state.announcements,
      submissions: snapshot.submissions ?? state.submissions,
      lastSyncAt: nowIso,
      syncError: null,
    });
    await saveMeta(db, 'lastSyncAt', nowIso);
    if (state.auth.user) await saveMeta(db, 'ownerUserId', state.auth.user.id);
    await reconcileHeldLegacy();
  }

  async function pullServerData(): Promise<boolean> {
    try {
      const snapshot = await fetchSync();
      await applySnapshot(snapshot, get().outbox.length > 0);
      return true;
    } catch (err) {
      if (isAuthError(err)) {
        await handleSessionLost('Sesi berakhir. Silakan masuk kembali dengan Google.');
      } else if (isBlockedError(err)) {
        await handleBlocked();
      } else {
        set({ syncError: errorMessage(err) });
      }
      return false;
    }
  }

  async function performSync(mergeGuest: boolean, manual: boolean): Promise<void> {
    const state = get();
    if (!state.auth.authenticated || !state.auth.csrfToken) {
      if (manual) get().toast('Masuk dengan Google dulu untuk menyinkronkan data.', 'info');
      return;
    }
    if (!browserOnline()) {
      if (manual) get().toast('Kamu sedang offline. Catatan akan dikirim otomatis saat online lagi.', 'info');
      return;
    }
    if (mergeGuest && state.outbox.length === 0) {
      set({ guestPrompt: false });
      await pullServerData();
      return;
    }
    const sent = state.outbox;
    const sentIds = new Set(sent.map((e) => e.id));
    const csrf = state.auth.csrfToken;
    inFlightIds = sentIds;
    set({ syncing: true, syncError: null });
    try {
      const response = await postSync(
        { mutations: toSyncMutations(sent), ...(mergeGuest ? { mergeGuest: true } : {}) },
        csrf,
      );
      // Pengguna mungkin sudah logout selama permintaan berjalan.
      if (!get().auth.authenticated || get().auth.csrfToken !== csrf) return;
      const db = await getDb();
      const done = new Set([...response.accepted, ...response.skipped]);
      const conflictIds = new Set(response.conflicts.map((c) => c.mutationId));
      const removeIds = sent.filter((e) => done.has(e.id) && !conflictIds.has(e.id)).map((e) => e.id);
      const outbox = await removeOutbox(db, removeIds);
      const outboxIds = new Set(outbox.map((e) => e.id));
      const conflicts = [
        ...state.conflicts.filter((c) => !sentIds.has(c.mutationId)),
        ...response.conflicts,
      ].filter((c) => outboxIds.has(c.mutationId));
      await saveConflicts(db, conflicts);
      set({ outbox, conflicts });
      await applySnapshot(response.data, outbox.length > 0);
      set({ syncing: false });
      const conflictIdSet = new Set(conflicts.map((c) => c.mutationId));
      if (createsConflictNotice(conflicts)) {
        get().toast(
          `${conflicts.length} perubahan bentrok dengan data di server. Pilih versi yang ingin dipakai.`,
          'warning',
        );
      } else if (manual) {
        get().toast('Sinkronisasi selesai.', 'success');
      }
      if (outbox.some((e) => !conflictIdSet.has(e.id))) scheduleSync(120);
    } catch (err) {
      set({ syncing: false, syncError: errorMessage(err) });
      if (isAuthError(err)) {
        await handleSessionLost('Sesi berakhir. Silakan masuk kembali dengan Google.');
        if (manual) get().toast('Sesi berakhir. Silakan masuk kembali dengan Google.', 'warning');
        return;
      }
      if (isBlockedError(err)) {
        await handleBlocked();
        return;
      }
      if (manual) get().toast(`Sinkronisasi gagal: ${errorMessage(err)}`, 'error');
    } finally {
      inFlightIds = new Set();
    }
  }

  function createsConflictNotice(conflicts: readonly SyncConflict[]): boolean {
    return conflicts.length > 0;
  }

  /** Hapus data lokal milik pengguna (tidak menyentuh katalog, bahasa, dan deviceId). */
  async function wipeLocalUserData(): Promise<void> {
    const db = await getDb();
    await clearUserData(db);
    const state = get();
    const now = Date.now();
    const empty = {
      accounts: [] as Account[],
      customers: [] as Customer[],
      orders: [] as Order[],
      allocations: [] as Allocation[],
      ledger: [] as LedgerEntry[],
      stockTargets: [] as StockTarget[],
      submissions: [] as ItemSubmission[],
    };
    commitData({ ...empty, outbox: [], conflicts: [], heldLegacy: null, stackNotices: [], now, lastSyncAt: null, syncError: null });
    set({ guestPrompt: false, announcements: state.announcements });
  }

  async function handleSessionLost(message?: string): Promise<void> {
    if (!get().auth.authenticated) return;
    await wipeLocalUserData();
    set({ auth: { ...UNAUTHENTICATED }, guestPrompt: false });
    if (message) get().toast(message, 'warning');
  }

  async function handleBlocked(): Promise<void> {
    await wipeLocalUserData();
    set({
      auth: { ...UNAUTHENTICATED },
      blockedMessage: 'Akun kamu diblokir. Hubungi admin bila menurutmu ini keliru.',
      guestPrompt: false,
    });
  }

  async function heartbeatInternal(): Promise<void> {
    const state = get();
    if (!state.auth.authenticated || !browserOnline()) return;
    try {
      await sendHeartbeat(deviceKind());
    } catch (err) {
      if (isAuthError(err)) await handleSessionLost('Sesi berakhir. Silakan masuk kembali dengan Google.');
      else if (isBlockedError(err)) await handleBlocked();
    }
  }

  async function refreshConfigInternal(): Promise<void> {
    try {
      const config: AuthConfigResponse = await fetchAuthConfig();
      set({
        authConfig: { googleClientId: config.googleClientId, testAuth: config.testAuth },
        blockedMessage: null,
      });
      commitData({
        gameSettings: config.gameSettings,
        announcements: config.announcements,
        now: Date.now(),
      });
    } catch (err) {
      if (isBlockedError(err)) await handleBlocked();
    }
  }

  async function completeLogin(info: AuthSessionInfo, allowGuestPrompt: boolean): Promise<ActionResult<AuthSessionInfo>> {
    if (!info.authenticated || !info.user || !info.csrfToken) {
      return fail([error('LOGIN_FAILED', 'Login gagal. Coba lagi.')]);
    }
    const db = await getDb();
    const hadData = hasLocalUserData(get());
    const owner = await loadMeta<string>(db, 'ownerUserId');
    const isOwnData = hadData && owner === info.user.id;
    set({ auth: info, blockedMessage: null, syncError: null });
    void heartbeatInternal();
    if (hadData && !isOwnData && allowGuestPrompt) {
      set({ guestPrompt: true });
      return ok(info);
    }
    set({ guestPrompt: false });
    await pullServerData();
    void autoSubmitHeldLegacy();
    return ok(info);
  }

  async function refreshSessionInternal(): Promise<void> {
    try {
      const session = await fetchSession();
      if (session.authenticated && session.user && session.csrfToken) {
        const wasAuthed = get().auth.authenticated;
        set({ auth: session, authChecked: true, blockedMessage: null });
        if (!wasAuthed) {
          const db = await getDb();
          const owner = await loadMeta<string>(db, 'ownerUserId');
          const localData = hasLocalUserData(get());
          if (localData && owner !== session.user.id) {
            set({ guestPrompt: true });
          } else {
            await pullServerData();
          }
          void heartbeatInternal();
          void autoSubmitHeldLegacy();
        }
      } else {
        const wasAuthed = get().auth.authenticated;
        set({ auth: { ...UNAUTHENTICATED }, authChecked: true });
        if (wasAuthed) await wipeLocalUserData();
      }
    } catch (err) {
      if (isBlockedError(err)) await handleBlocked();
      set({ authChecked: true });
    }
  }

  /* ---------------------------------------------------------------- */
  /* Data tertahan dari cadangan lama (item pribadi → usulan)         */
  /* ---------------------------------------------------------------- */

  async function reconcileHeldLegacy(): Promise<void> {
    const state = get();
    const held = state.heldLegacy;
    if (!held) return;
    const subs = state.submissions;
    const nextItems = held.items.map((item) => {
      if (!item.submissionId || item.status !== 'menunggu') return item;
      const sub = subs.find((s) => s.id === item.submissionId);
      if (!sub) return item;
      if (sub.status === 'disetujui' && sub.resultingItemId !== null) {
        return { ...item, status: 'disetujui' as const, resultingItemId: sub.resultingItemId, rejectionReason: null };
      }
      if (sub.status === 'ditolak' || sub.status === 'dibatalkan') {
        return { ...item, status: sub.status, rejectionReason: sub.rejectionReason };
      }
      return item;
    });
    const changed = nextItems.some((item, index) => item !== held.items[index]);
    const toRelease = nextItems.filter((i) => i.status === 'disetujui' && i.resultingItemId !== null);
    if (!changed && toRelease.length === 0) return;

    let currentHeld: HeldLegacy | null = changed ? { ...held, items: nextItems } : held;
    const released = {
      orders: [] as Order[],
      allocations: [] as Allocation[],
      ledger: [] as LedgerEntry[],
      stockTargets: [] as StockTarget[],
    };
    for (const item of toRelease) {
      if (!currentHeld) break;
      const res = releaseHeldItem(currentHeld, item.localId, item.resultingItemId as number);
      currentHeld = res.held;
      released.orders.push(...res.released.orders);
      released.allocations.push(...res.released.allocations);
      released.ledger.push(...res.released.ledger);
      released.stockTargets.push(...res.released.stockTargets);
    }

    const db = await getDb();
    await saveHeldLegacy(db, currentHeld);
    set({ heldLegacy: currentHeld });
    if (released.orders.length + released.ledger.length + released.stockTargets.length > 0) {
      const merged = mergeReleased(get(), released);
      commitData({ ...merged, now: Date.now() });
      await replaceUserCollections(db, collectionsOf(get()));
      if (get().auth.authenticated) {
        for (const o of released.orders) await enqueueForSync(upsertMutation('orders', o.id, o));
        for (const a of released.allocations) await enqueueForSync(upsertMutation('allocations', a.id, a));
        for (const e of released.ledger) await enqueueForSync(upsertMutation('ledger', e.id, e));
        for (const t of released.stockTargets) await enqueueForSync(upsertMutation('stockTargets', t.id, t));
      }
      get().toast('Data yang tertahan sudah dipulihkan setelah usulan disetujui.', 'success');
    }
  }

  async function autoSubmitHeldLegacy(): Promise<void> {
    const state = get();
    if (!state.auth.authenticated || !state.auth.csrfToken || !state.heldLegacy) return;
    const db = await getDb();
    let held = get().heldLegacy;
    if (!held) return;
    const pendingItems = held.items.filter((i) => i.status === 'belum_diusulkan' && !i.submissionId);
    let submitted = 0;
    for (const item of pendingItems) {
      try {
        const created = await createSubmission(
          {
            kind: 'baru',
            name: item.name,
            nameId: item.nameId,
            type: item.type,
            stackSize: item.stackSize,
            processMaterial: item.processMaterial,
            processPoint: item.processPoint,
            sellPrice: item.sellPrice,
            sources: item.sources,
            note: 'Migrasi item pribadi dari data versi lama.',
          },
          get().auth.csrfToken,
        );
        held = get().heldLegacy;
        if (!held) return;
        held = {
          ...held,
          items: held.items.map((i) =>
            i.localId === item.localId ? { ...i, submissionId: created.id, status: 'menunggu' as const } : i,
          ),
        };
        await saveHeldLegacy(db, held);
        set({ heldLegacy: held });
        submitted += 1;
      } catch (err) {
        if (isAuthError(err)) {
          await handleSessionLost('Sesi berakhir. Silakan masuk kembali dengan Google.');
          return;
        }
        if (isBlockedError(err)) {
          await handleBlocked();
          return;
        }
        break;
      }
    }
    if (submitted > 0) {
      await get().refreshMySubmissions();
      get().toast(
        `${submitted} item pribadi lama diubah menjadi usulan item baru. ${THANK_YOU_MESSAGE}`,
        'success',
      );
    }
    await reconcileHeldLegacy();
  }

  async function enqueueAllLocalEntities(): Promise<void> {
    const state = get();
    if (!state.auth.authenticated) return;
    const db = await getDb();
    let outbox = state.outbox;
    const push = async (mutation: SyncMutation): Promise<void> => {
      outbox = await enqueueOutbox(db, mutation, inFlightIds);
    };
    for (const a of state.accounts) await push(upsertMutation('accounts', a.id, a));
    for (const c of state.customers) await push(upsertMutation('customers', c.id, c));
    for (const o of state.orders) await push(upsertMutation('orders', o.id, o, o.version));
    for (const a of state.allocations) await push(upsertMutation('allocations', a.id, a));
    for (const e of state.ledger) await push(upsertMutation('ledger', e.id, e));
    for (const t of state.stockTargets) await push(upsertMutation('stockTargets', t.id, t));
    set({ outbox });
    scheduleSync(100);
  }

  /* ---------------------------------------------------------------- */
  /* Implementasi store                                                */
  /* ---------------------------------------------------------------- */

  return {
    ...initialData,
    status: 'loading',
    error: null,
    now: initialNow,
    derived: computeDerived(initialData, initialNow),
    catalogCursor: 0,
    deviceId: '',
    seededAt: null,
    toasts: [],

    auth: { ...UNAUTHENTICATED },
    authChecked: false,
    authConfig: { googleClientId: null, testAuth: false },
    blockedMessage: null,
    guestPrompt: false,
    syncing: false,
    syncError: null,
    lastSyncAt: null,
    outbox: [],
    conflicts: [],
    heldLegacy: null,
    stackNotices: [],

    init: async () => {
      set({ status: 'loading', error: null });
      try {
        const db = await getDb();
        const now = Date.now();
        const seedItems = await fetchSeedItems();
        await ensureSeeded(db, seedItems, new Date(now).toISOString());
        const snapshot = await loadSnapshot(db);
        const current = Date.now();
        set({
          ...snapshot,
          status: 'ready',
          error: null,
          now: current,
          derived: computeDerived({ ...snapshot, gameSettings: get().gameSettings }, current),
        });
        if (snapshot.outbox.length > 0 && snapshot.conflicts.length > 0) {
          // Biarkan pengguna menyelesaikan konflik yang tersisa dari sesi sebelumnya.
        }
        void refreshConfigInternal();
        if (browserOnline()) {
          void get().syncCatalog(true);
          void refreshSessionInternal();
        }
      } catch (err) {
        set({ status: 'error', error: errorMessage(err) });
      }
    },

    tick: () => {
      const state = get();
      if (state.status !== 'ready') return;
      const now = Date.now();
      set({ now, derived: computeDerived(state, now) });
    },

    toast: (message, tone = 'info') => {
      set((state) => ({
        toasts: [...state.toasts.slice(-3), { id: newId(), message, tone }],
      }));
    },

    dismissToast: (id) => {
      set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
    },

    /* -------------------------------------------------------------- */
    /* Auth & sinkronisasi                                             */
    /* -------------------------------------------------------------- */

    refreshConfig: async () => {
      await refreshConfigInternal();
    },

    refreshSession: async () => {
      await refreshSessionInternal();
      if (get().auth.authenticated) await requestSync(false, false);
    },

    loginWithGoogle: async (credential) => {
      try {
        const info = await apiLoginWithGoogle(credential, get().deviceId, deviceKind());
        const result = await completeLogin(info, true);
        if (result.ok) get().toast(`Selamat datang, ${info.user?.name ?? 'Pemain'}!`, 'success');
        return result;
      } catch (err) {
        if (isBlockedError(err)) {
          set({ blockedMessage: err.message });
        }
        return fail([error(err instanceof ApiError ? err.code : 'LOGIN_FAILED', errorMessage(err))]);
      }
    },

    loginWithTest: async (email, name) => {
      try {
        const info = await apiLoginWithTest(email, name, deviceKind());
        const result = await completeLogin(info, true);
        if (result.ok) get().toast(`Selamat datang, ${info.user?.name ?? 'Pemain'}!`, 'success');
        return result;
      } catch (err) {
        if (isBlockedError(err)) set({ blockedMessage: err.message });
        return fail([error(err instanceof ApiError ? err.code : 'LOGIN_FAILED', errorMessage(err))]);
      }
    },

    resolveGuestPrompt: async (upload) => {
      const state = get();
      if (!state.auth.authenticated) {
        set({ guestPrompt: false });
        return fail([error('LOGIN_REQUIRED', 'Masuk dengan Google dulu.')]);
      }
      set({ guestPrompt: false });
      try {
        if (upload) {
          await enqueueAllLocalEntities();
          await requestSync(true, true);
          const count = get().outbox.length;
          if (count === 0) {
            get().toast('Data tamu berhasil diunggah ke akunmu.', 'success');
          } else {
            get().toast('Sebagian data tamu belum terkirim. Sinkronkan ulang nanti.', 'warning');
          }
        } else {
          await wipeLocalUserData();
          await pullServerData();
          get().toast('Data tamu tidak diunggah. Data akunmu dari server sudah dimuat.', 'info');
        }
        void autoSubmitHeldLegacy();
        return ok(undefined);
      } catch (err) {
        return fail([error('GUEST_MERGE_FAILED', errorMessage(err))]);
      }
    },

    logout: async (options = {}) => {
      const state = get();
      if (state.auth.authenticated && state.outbox.length > 0 && !options.force) {
        return fail([
          error(
            'PENDING_SYNC',
            'Masih ada catatan yang belum terkirim ke server. Sinkronkan dulu atau pilih keluar paksa.',
          ),
        ]);
      }
      if (state.auth.authenticated) {
        try {
          await logoutRequest(state.auth.csrfToken);
        } catch {
          // Sesi mungkin sudah kedaluwarsa; data lokal tetap dibersihkan.
        }
      }
      await wipeLocalUserData();
      set({ auth: { ...UNAUTHENTICATED }, guestPrompt: false, blockedMessage: null });
      get().toast('Kamu sudah keluar. Data lokal di perangkat ini dihapus.', 'success');
      return ok(undefined);
    },

    heartbeat: async () => {
      await heartbeatInternal();
    },

    syncNow: async (manual = true) => {
      await requestSync(false, manual);
    },

    resolveConflict: async (mutationId, choice) => {
      const state = get();
      const conflict = state.conflicts.find((c) => c.mutationId === mutationId);
      const entry = state.outbox.find((e) => e.id === mutationId);
      if (!conflict || !entry) return fail([error('CONFLICT_NOT_FOUND', 'Konflik tidak ditemukan.')]);
      const db = await getDb();
      const conflictIdSet = new Set([mutationId]);
      if (choice === 'server') {
        const outbox = await removeOutbox(db, [mutationId]);
        const conflicts = state.conflicts.filter((c) => !conflictIdSet.has(c.mutationId));
        await saveConflicts(db, conflicts);
        set({ outbox, conflicts });
        if (conflict.collection === 'orders') {
          const server = conflict.server as Order | null;
          const orders = server
            ? upsertById(
                state.orders.filter((o) => o.id !== entry.entityId),
                { ...server, id: entry.entityId, version: conflict.version },
              )
            : state.orders.filter((o) => o.id !== entry.entityId);
          const allocations = server ? state.allocations : state.allocations.filter((a) => a.orderId !== entry.entityId);
          commitData({ orders, allocations, now: Date.now() });
          await replaceUserCollections(db, collectionsOf(get()));
        }
        get().toast('Versi server dipakai; perubahan lokal dibatalkan.', 'info');
      } else {
        const nextEntry: OutboxMutation = { ...entry, baseVersion: conflict.version };
        const outbox = state.outbox.map((e) => (e.id === mutationId ? nextEntry : e));
        await db.put('outbox', nextEntry);
        const conflicts = state.conflicts.filter((c) => !conflictIdSet.has(c.mutationId));
        await saveConflicts(db, conflicts);
        set({ outbox, conflicts });
        scheduleSync(60);
        get().toast('Perubahanmu akan dikirim ulang menggantikan versi server.', 'success');
      }
      return ok(undefined);
    },

    resolveStackNotice: async (orderId, adjust) => {
      set((state) => ({ stackNotices: state.stackNotices.filter((n) => n.orderId !== orderId) }));
      if (!adjust) return ok(undefined);
      const state = get();
      const order = state.orders.find((o) => o.id === orderId);
      if (!order) return ok(undefined);
      const updated: Order = { ...order, stackSize: null, updatedAt: new Date().toISOString() };
      const db = await getDb();
      await putOrderWithAllocations(db, updated, state.allocations.filter((a) => a.orderId === orderId));
      commitData({ orders: upsertById(get().orders, updated), now: Date.now() });
      await enqueueForSync(upsertMutation('orders', updated.id, updated, order.version));
      get().toast('Pesanan disesuaikan memakai ukuran stack dari database.', 'success');
      return ok(undefined);
    },

    /* -------------------------------------------------------------- */
    /* Ledger                                                          */
    /* -------------------------------------------------------------- */

    recordEntry: async (draft) => {
      const state = get();
      const db = await getDb();
      const now = Date.now();
      const ctx: EntryContext = {
        accounts: state.accounts,
        orders: state.orders,
        ledger: state.ledger,
        stockTargets: state.stockTargets,
        settings: state.gameSettings,
        items: state.items,
      };
      const built = buildLedgerEntry(draft, ctx, now, newId());
      if (!built.ok) return fail(built.errors);
      const { entry, warnings } = built.value;
      await appendLedgerEntry(db, entry);
      commitData({ ledger: [...get().ledger, entry], now });
      await enqueueForSync(upsertMutation('ledger', entry.id, entry));

      const orderId = entry.orderId;
      const qty = itemQty(entry.units, entry.itemId, orderId);
      const name = itemName(entry.itemId);
      if (warnings.length > 0) {
        for (const warning of warnings) get().toast(warning.message, 'warning');
      } else {
        const messages: Record<LedgerEntry['kind'], string> = {
          farming: `Farming tercatat: +${qty} ${name}.`,
          transfer: `Transfer tercatat: ${qty} ${name}.`,
          gift_pending: `Stok ditandai sebagai gift belum diambil: ${qty} ${name}.`,
          gift_claim: `Gift diambil ke storage: ${qty} ${name}.`,
          delivery: `Pengiriman tercatat: ${qty} ${name}.`,
          correction: `Koreksi stok tercatat: ${qty} ${name}.`,
          reversal: 'Pembatalan tercatat.',
        };
        get().toast(messages[entry.kind], 'success');
      }
      return ok({ entry, warnings });
    },

    reverseEntry: async (entryId, note) => {
      const state = get();
      const db = await getDb();
      const now = Date.now();
      const built = buildReversal(
        entryId,
        {
          accounts: state.accounts,
          orders: state.orders,
          ledger: state.ledger,
          stockTargets: state.stockTargets,
          settings: state.gameSettings,
        },
        now,
        newId(),
        note,
      );
      if (!built.ok) return fail(built.errors);
      await appendLedgerEntry(db, built.value);
      commitData({ ledger: [...get().ledger, built.value], now });
      await enqueueForSync(upsertMutation('ledger', built.value.id, built.value));
      get().toast('Transaksi dibatalkan. Stok, kuota, kapasitas inbox gift, dan sisa pesanan sudah dipulihkan.', 'success');
      return ok(built.value);
    },

    /* -------------------------------------------------------------- */
    /* Akun                                                            */
    /* -------------------------------------------------------------- */

    saveAccount: async (input, existingId) => {
      const state = get();
      const nowIso = new Date(Date.now()).toISOString();
      const name = input.name.trim();
      if (!name) return fail([error('INVALID_NAME', 'Nama akun wajib diisi.')]);
      if (name.length > LIMITS.accountNameMax) {
        return fail([error('INVALID_NAME', `Nama akun maksimal ${LIMITS.accountNameMax} karakter.`)]);
      }
      if (input.role !== 'farming' && input.role !== 'gudang') {
        return fail([error('INVALID_ROLE', 'Peran akun tidak valid.')]);
      }
      if (input.ticketActiveUntil !== null && Number.isNaN(Date.parse(input.ticketActiveUntil))) {
        return fail([error('INVALID_TICKET', 'Tanggal berakhir tiket tidak valid.')]);
      }
      const duplicate = state.accounts.find(
        (a) => a.id !== existingId && !a.archivedAt && a.name.toLocaleLowerCase('id-ID') === name.toLocaleLowerCase('id-ID'),
      );
      if (duplicate) return fail([error('DUPLICATE_NAME', `Sudah ada akun aktif bernama ${duplicate.name}.`)]);

      const existing = existingId ? state.accounts.find((a) => a.id === existingId) : undefined;
      if (existingId && !existing) return fail([error('ACCOUNT_NOT_FOUND', 'Akun tidak ditemukan.')]);
      const account: Account = existing
        ? { ...existing, name, role: input.role, ticketActiveUntil: input.ticketActiveUntil, updatedAt: nowIso }
        : {
            id: newId(),
            name,
            role: input.role,
            ticketActiveUntil: input.ticketActiveUntil,
            archivedAt: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
      const db = await getDb();
      await putAccount(db, account);
      commitData({ accounts: upsertById(get().accounts, account) });
      await enqueueForSync(upsertMutation('accounts', account.id, account));
      get().toast(existing ? 'Perubahan akun disimpan.' : `Akun ${account.name} ditambahkan.`, 'success');
      return ok(account);
    },

    setAccountArchived: async (accountId, archived) => {
      const account = get().accounts.find((a) => a.id === accountId);
      if (!account) return fail([error('ACCOUNT_NOT_FOUND', 'Akun tidak ditemukan.')]);
      const nowIso = new Date(Date.now()).toISOString();
      const updated: Account = { ...account, archivedAt: archived ? nowIso : null, updatedAt: nowIso };
      const db = await getDb();
      await putAccount(db, updated);
      commitData({ accounts: upsertById(get().accounts, updated) });
      await enqueueForSync(upsertMutation('accounts', updated.id, updated));
      get().toast(archived ? `Akun ${updated.name} diarsipkan.` : `Akun ${updated.name} diaktifkan kembali.`, 'success');
      return ok(updated);
    },

    /* -------------------------------------------------------------- */
    /* Pelanggan                                                       */
    /* -------------------------------------------------------------- */

    saveCustomer: async (input, existingId) => {
      const state = get();
      const nowIso = new Date(Date.now()).toISOString();
      const nameIGN = input.nameIGN.trim();
      const note = input.note.trim();
      if (!nameIGN) return fail([error('INVALID_NAME', 'Nama pelanggan (IGN) wajib diisi.')]);
      if (nameIGN.length > LIMITS.customerNameMax) {
        return fail([error('INVALID_NAME', `Nama pelanggan maksimal ${LIMITS.customerNameMax} karakter.`)]);
      }
      if (note.length > LIMITS.customerNoteMax) {
        return fail([error('INVALID_NOTE', `Catatan maksimal ${LIMITS.customerNoteMax} karakter.`)]);
      }
      const duplicate = state.customers.find(
        (c) => c.id !== existingId && c.nameIGN.toLocaleLowerCase('id-ID') === nameIGN.toLocaleLowerCase('id-ID'),
      );
      if (duplicate) return fail([error('DUPLICATE_NAME', `Pelanggan ${duplicate.nameIGN} sudah terdaftar.`)]);
      const existing = existingId ? state.customers.find((c) => c.id === existingId) : undefined;
      if (existingId && !existing) return fail([error('CUSTOMER_NOT_FOUND', 'Pelanggan tidak ditemukan.')]);
      const customer: Customer = existing
        ? { ...existing, nameIGN, note, updatedAt: nowIso }
        : { id: newId(), nameIGN, note, createdAt: nowIso, updatedAt: nowIso };
      const db = await getDb();
      await putCustomer(db, customer);
      commitData({ customers: upsertById(get().customers, customer) });
      await enqueueForSync(upsertMutation('customers', customer.id, customer));
      get().toast(existing ? 'Data pelanggan diperbarui.' : `Pelanggan ${customer.nameIGN} ditambahkan.`, 'success');
      return ok(customer);
    },

    /* -------------------------------------------------------------- */
    /* Pesanan                                                         */
    /* -------------------------------------------------------------- */

    saveOrder: async (input, existingId) => {
      const state = get();
      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      const errors: DomainError[] = [];

      const existing = existingId ? state.orders.find((o) => o.id === existingId) : undefined;
      if (existingId && !existing) return fail([error('ORDER_NOT_FOUND', 'Pesanan tidak ditemukan.')]);
      if (existing?.cancelledAt) return fail([error('ORDER_CANCELLED', 'Pesanan yang dibatalkan tidak bisa diubah.')]);

      const item = state.items.find((i) => i.id === input.itemId);
      if (!state.customers.some((c) => c.id === input.customerId)) {
        errors.push(error('CUSTOMER_NOT_FOUND', 'Pelanggan belum dipilih atau tidak ditemukan.'));
      }
      if (!item) {
        errors.push(error('ITEM_NOT_FOUND', 'Item belum dipilih atau tidak ditemukan.'));
      }
      if (!Number.isInteger(input.quantityUnits) || input.quantityUnits < 1) {
        errors.push(error('INVALID_QUANTITY', 'Jumlah pesanan harus bilangan bulat lebih dari 0.'));
      } else if (input.quantityUnits > 1_000_000_000) {
        errors.push(error('INVALID_QUANTITY', 'Jumlah pesanan terlalu besar.'));
      }
      if (!Number.isFinite(input.price) || input.price < 0) {
        errors.push(error('INVALID_PRICE', 'Harga pesanan tidak boleh negatif.'));
      }
      if (!isValidDateKey(input.dueDate)) {
        errors.push(error('INVALID_DUE_DATE', 'Tanggal tenggat tidak valid.'));
      }
      if (!['gift', 'trade', 'either'].includes(input.deliveryMethod)) {
        errors.push(error('INVALID_METHOD', 'Jalur pengiriman tidak valid.'));
      }
      if (input.notes.length > LIMITS.orderNotesMax) {
        errors.push(error('INVALID_NOTES', `Catatan maksimal ${LIMITS.orderNotesMax} karakter.`));
      }

      // Ukuran stack khusus pesanan hanya berlaku bila item belum punya stack di database.
      const itemStackKnown = isStackKnown(item?.stackSize);
      let overrideStack: number | null = null;
      if (input.stackSize !== undefined && input.stackSize !== null) {
        if (
          !Number.isInteger(input.stackSize) ||
          input.stackSize < LIMITS.itemStackSizeMin ||
          input.stackSize > LIMITS.itemStackSizeMax
        ) {
          errors.push(
            error(
              'INVALID_STACK_SIZE',
              `Ukuran stack pesanan harus bilangan bulat ${LIMITS.itemStackSizeMin}–${LIMITS.itemStackSizeMax}.`,
            ),
          );
        } else if (!itemStackKnown) {
          overrideStack = input.stackSize;
        }
      }
      if (existing && input.stackSize === undefined && existing.stackSize != null && !itemStackKnown) {
        overrideStack = existing.stackSize;
      }

      const existingDerived = existingId ? state.derived.orders.get(existingId) : undefined;
      const deliveredUnits = existingDerived?.deliveredUnits ?? 0;
      const remainingUnits = Math.max(0, input.quantityUnits - deliveredUnits);
      if (existing && Number.isInteger(input.quantityUnits) && input.quantityUnits < deliveredUnits) {
        errors.push(
          error(
            'QUANTITY_BELOW_DELIVERED',
            `Jumlah pesanan tidak boleh lebih kecil dari yang sudah terkirim (${itemQty(deliveredUnits, existing.itemId, existing.id)}).`,
          ),
        );
      }
      if (existing && existing.itemId !== input.itemId && state.ledger.some((e) => e.orderId === existing.id)) {
        errors.push(
          error('ITEM_LOCKED', 'Item pesanan tidak bisa diubah karena sudah ada catatan farming atau pengiriman untuk pesanan ini.'),
        );
      }
      if (errors.length > 0) return fail(errors);

      const order: Order = existing
        ? {
            ...existing,
            customerId: input.customerId,
            itemId: input.itemId,
            quantityUnits: input.quantityUnits,
            stackSize: overrideStack,
            price: input.price,
            dueDate: input.dueDate,
            deliveryMethod: input.deliveryMethod,
            notes: input.notes.trim(),
            updatedAt: nowIso,
          }
        : {
            id: newId(),
            customerId: input.customerId,
            itemId: input.itemId,
            quantityUnits: input.quantityUnits,
            stackSize: overrideStack,
            price: input.price,
            dueDate: input.dueDate,
            deliveryMethod: input.deliveryMethod,
            notes: input.notes.trim(),
            cancelledAt: null,
            paidAt: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          };

      const existingAllocations = state.allocations.filter((a) => a.orderId === order.id);
      const effectiveOrder: Order = { ...order, stackSize: overrideStack };
      const qtyText = (units: number): string =>
        formatQty(units, effectiveStackSize(item, effectiveOrder));

      let nextAllocations: Allocation[];
      if (input.allocations === undefined) {
        nextAllocations = existing ? existingAllocations : [];
      } else {
        const normalized = normalizeAllocations(order.id, input.allocations, existingAllocations);
        if (!normalized.ok) return normalized;
        nextAllocations = normalized.value;
      }
      const totalAllocated = nextAllocations.reduce((sum, a) => sum + a.targetUnits, 0);
      if (totalAllocated > remainingUnits) {
        return fail([
          error(
            'ALLOCATIONS_EXCEED_ORDER',
            `Total alokasi (${qtyText(totalAllocated)}) melebihi sisa pesanan (${qtyText(remainingUnits)}).`,
          ),
        ]);
      }

      const db = await getDb();
      await putOrderWithAllocations(db, order, nextAllocations);
      commitData({
        orders: upsertById(get().orders, order),
        allocations: [...get().allocations.filter((a) => a.orderId !== order.id), ...nextAllocations],
        now,
      });
      await enqueueForSync(upsertMutation('orders', order.id, order, existing?.version));
      const nextIds = new Set(nextAllocations.map((a) => a.id));
      for (const removed of existingAllocations) {
        if (!nextIds.has(removed.id)) await enqueueForSync(deleteMutation('allocations', removed.id));
      }
      for (const allocation of nextAllocations) {
        await enqueueForSync(upsertMutation('allocations', allocation.id, allocation));
      }
      get().toast(existing ? 'Perubahan pesanan disimpan.' : 'Pesanan baru dibuat.', 'success');
      return ok(order);
    },

    setOrderAllocations: async (orderId, targets) => {
      const state = get();
      const order = state.orders.find((o) => o.id === orderId);
      if (!order) return fail([error('ORDER_NOT_FOUND', 'Pesanan tidak ditemukan.')]);
      if (order.cancelledAt) return fail([error('ORDER_CANCELLED', 'Pesanan sudah dibatalkan.')]);
      const derived = state.derived.orders.get(orderId);
      const remaining = order.cancelledAt ? 0 : derived?.remainingUnits ?? order.quantityUnits;
      const existing = state.allocations.filter((a) => a.orderId === orderId);
      const normalized = normalizeAllocations(orderId, targets, existing);
      if (!normalized.ok) return normalized;
      const total = normalized.value.reduce((sum, a) => sum + a.targetUnits, 0);
      if (total > remaining) {
        return fail([
          error(
            'ALLOCATIONS_EXCEED_ORDER',
            `Total alokasi (${itemQty(total, order.itemId, order.id)}) melebihi sisa pesanan (${itemQty(remaining, order.itemId, order.id)}).`,
          ),
        ]);
      }
      const db = await getDb();
      await putAllocationsForOrder(db, orderId, normalized.value);
      commitData({
        allocations: [...get().allocations.filter((a) => a.orderId !== orderId), ...normalized.value],
      });
      const nextIds = new Set(normalized.value.map((a) => a.id));
      for (const removed of existing) {
        if (!nextIds.has(removed.id)) await enqueueForSync(deleteMutation('allocations', removed.id));
      }
      for (const allocation of normalized.value) {
        await enqueueForSync(upsertMutation('allocations', allocation.id, allocation));
      }
      return ok(normalized.value);
    },

    applySuggestedAllocations: async (orderId) => {
      const state = get();
      const order = state.orders.find((o) => o.id === orderId);
      if (!order) return fail([error('ORDER_NOT_FOUND', 'Pesanan tidak ditemukan.')]);
      if (order.cancelledAt) return fail([error('ORDER_CANCELLED', 'Pesanan sudah dibatalkan.')]);
      const suggestion = suggestAllocations({
        accounts: state.accounts,
        orders: state.orders,
        ledger: state.ledger,
        stockTargets: state.stockTargets,
        settings: state.gameSettings,
        items: state.items,
        orderId,
        now: Date.now(),
      });
      if (suggestion.targets.length === 0) {
        return fail([error('NO_FARMING_ACCOUNT', 'Belum ada akun farming aktif untuk dibagi target. Tambahkan akun farming dulu.')]);
      }
      const targets = suggestion.targets
        .filter((t) => t.targetUnits > 0)
        .map((t) => ({ accountId: t.accountId, targetUnits: t.targetUnits }));
      const saved = await get().setOrderAllocations(orderId, targets);
      if (!saved.ok) return saved;
      const assignedUnits = suggestion.totalTargetUnits;
      const accountCount = targets.length;
      if (suggestion.capacityLimited) {
        get().toast(
          `Saran diterapkan, tetapi kuota gift tidak cukup: ${itemQty(suggestion.unassignedUnits, order.itemId, order.id)} belum terbagi.`,
          'warning',
        );
      } else {
        get().toast(
          `Saran diterapkan: ${itemQty(assignedUnits, order.itemId, order.id)} dibagi ke ${accountCount} akun farming.`,
          'success',
        );
      }
      return ok({
        assignedUnits,
        unassignedUnits: suggestion.unassignedUnits,
        accountCount,
        capacityLimited: suggestion.capacityLimited,
      });
    },

    markOrderPaid: async (orderId, paid) => {
      const order = get().orders.find((o) => o.id === orderId);
      if (!order) return fail([error('ORDER_NOT_FOUND', 'Pesanan tidak ditemukan.')]);
      const nowIso = new Date(Date.now()).toISOString();
      const updated: Order = { ...order, paidAt: paid ? nowIso : null, updatedAt: nowIso };
      const db = await getDb();
      await putOrderWithAllocations(db, updated, get().allocations.filter((a) => a.orderId === orderId));
      commitData({ orders: upsertById(get().orders, updated) });
      await enqueueForSync(upsertMutation('orders', updated.id, updated, order.version));
      get().toast(paid ? 'Pembayaran ditandai lunas.' : 'Tanda lunas dibatalkan.', 'success');
      return ok(updated);
    },

    cancelOrder: async (orderId) => {
      const state = get();
      const order = state.orders.find((o) => o.id === orderId);
      if (!order) return fail([error('ORDER_NOT_FOUND', 'Pesanan tidak ditemukan.')]);
      if (order.cancelledAt) return fail([error('ORDER_CANCELLED', 'Pesanan sudah dibatalkan.')]);
      const derived = state.derived.orders.get(orderId);
      if ((derived?.deliveredUnits ?? 0) > 0) {
        return fail([error('ORDER_HAS_DELIVERIES', 'Pesanan yang sudah ada pengirimannya tidak bisa dibatalkan.')]);
      }
      const nowIso = new Date(Date.now()).toISOString();
      const updated: Order = { ...order, cancelledAt: nowIso, updatedAt: nowIso };
      const db = await getDb();
      await putOrderWithAllocations(db, updated, state.allocations.filter((a) => a.orderId === orderId));
      commitData({ orders: upsertById(get().orders, updated) });
      await enqueueForSync(upsertMutation('orders', updated.id, updated, order.version));
      get().toast('Pesanan dibatalkan. Stok yang sempat dialokasikan kembali bebas.', 'success');
      return ok(updated);
    },

    /* -------------------------------------------------------------- */
    /* Target stok & pengaturan                                        */
    /* -------------------------------------------------------------- */

    saveStockTarget: async (input, existingId) => {
      const state = get();
      const nowIso = new Date(Date.now()).toISOString();
      if (!state.items.some((i) => i.id === input.itemId)) {
        return fail([error('ITEM_NOT_FOUND', 'Item belum dipilih atau tidak ditemukan.')]);
      }
      if (!Number.isInteger(input.targetUnits) || input.targetUnits < 1) {
        return fail([error('INVALID_TARGET', 'Target stok harus bilangan bulat lebih dari 0.')]);
      }
      if (input.targetUnits > 1_000_000_000) {
        return fail([error('INVALID_TARGET', 'Target stok terlalu besar.')]);
      }
      if (input.note.length > LIMITS.stockTargetNoteMax) {
        return fail([error('INVALID_NOTE', `Catatan maksimal ${LIMITS.stockTargetNoteMax} karakter.`)]);
      }
      const existing = existingId ? state.stockTargets.find((t) => t.id === existingId) : undefined;
      if (existingId && !existing) return fail([error('TARGET_NOT_FOUND', 'Target stok tidak ditemukan.')]);
      const target: StockTarget = existing
        ? { ...existing, itemId: input.itemId, targetUnits: input.targetUnits, note: input.note.trim(), updatedAt: nowIso }
        : {
            id: newId(),
            itemId: input.itemId,
            targetUnits: input.targetUnits,
            note: input.note.trim(),
            createdAt: nowIso,
            updatedAt: nowIso,
          };
      const db = await getDb();
      await putStockTarget(db, target);
      commitData({ stockTargets: upsertById(get().stockTargets, target) });
      await enqueueForSync(upsertMutation('stockTargets', target.id, target));
      get().toast(existing ? 'Target stok diperbarui.' : 'Target stok ditambahkan.', 'success');
      return ok(target);
    },

    deleteStockTarget: async (id) => {
      const existing = get().stockTargets.find((t) => t.id === id);
      if (!existing) return fail([error('TARGET_NOT_FOUND', 'Target stok tidak ditemukan.')]);
      const db = await getDb();
      await repoDeleteStockTarget(db, id);
      commitData({ stockTargets: get().stockTargets.filter((t) => t.id !== id) });
      await enqueueForSync(deleteMutation('stockTargets', id));
      get().toast('Target stok dihapus.', 'success');
      return ok(undefined);
    },

    saveSettings: async (input) => {
      const parsed = settingsSchema.safeParse(input);
      if (!parsed.success) {
        return fail(parsed.error.issues.slice(0, 4).map((issue) => error('INVALID_SETTINGS', issue.message)));
      }
      const db = await getDb();
      await repoSaveSettings(db, parsed.data);
      commitData({ settings: parsed.data });
      get().toast(parsed.data.language === 'en' ? 'Settings saved.' : 'Pengaturan disimpan.', 'success');
      return ok(parsed.data);
    },

    toggleFavoriteItem: async (itemId) => {
      const current = get().settings;
      const existing = current.favoriteItemIds ?? [];
      const isFav = existing.includes(itemId);
      const nextFavs = isFav ? existing.filter((id) => id !== itemId) : [...existing, itemId];
      const parsed = settingsSchema.safeParse({
        ...current,
        favoriteItemIds: nextFavs.length > 0 ? nextFavs : undefined,
      });
      if (!parsed.success) {
        return fail(parsed.error.issues.slice(0, 4).map((issue) => error('INVALID_SETTINGS', issue.message)));
      }
      const db = await getDb();
      await repoSaveSettings(db, parsed.data);
      commitData({ settings: parsed.data });
      return ok(parsed.data);
    },

    /* -------------------------------------------------------------- */
    /* Usulan item                                                     */
    /* -------------------------------------------------------------- */

    submitItem: async (input) => {
      const state = get();
      if (!state.auth.authenticated || !state.auth.csrfToken) {
        return fail([error('LOGIN_REQUIRED', 'Masuk dengan Google dulu untuk mengirim usulan item.')]);
      }
      const payload: SubmissionCreatePayload = {
        kind: input.kind,
        itemId: input.itemId ?? null,
        name: input.name,
        nameId: input.nameId ?? null,
        type: input.type,
        stackSize: input.stackSize ?? null,
        processMaterial: input.processMaterial ?? null,
        processPoint: input.processPoint ?? null,
        sellPrice: input.sellPrice ?? null,
        sources: input.sources ?? [],
        note: input.note ?? null,
        proofUrl: input.proofUrl ?? null,
        proofImage: input.proofImage ?? null,
        proofImageKey: input.proofImageKey ?? null,
      };
      try {
        const created = await createSubmission(payload, state.auth.csrfToken);
        get().toast(THANK_YOU_MESSAGE, 'success');
        for (const warning of created.warnings) get().toast(warning, 'warning');
        await get().refreshMySubmissions();
        void get().syncCatalog(true);
        return ok(created);
      } catch (err) {
        if (isAuthError(err)) {
          await handleSessionLost('Sesi berakhir. Silakan masuk kembali dengan Google.');
          return fail([error('LOGIN_REQUIRED', 'Sesi berakhir. Silakan masuk kembali dengan Google.')]);
        }
        if (isBlockedError(err)) {
          await handleBlocked();
          return fail([error('ACCOUNT_BLOCKED', 'Akun kamu diblokir.')]);
        }
        return fail([error(err instanceof ApiError ? err.code : 'SUBMISSION_FAILED', errorMessage(err))]);
      }
    },

    cancelSubmission: async (id) => {
      const state = get();
      if (!state.auth.authenticated || !state.auth.csrfToken) {
        return fail([error('LOGIN_REQUIRED', 'Masuk dengan Google dulu.')]);
      }
      try {
        await cancelSubmissionRequest(id, state.auth.csrfToken);
        get().toast('Usulan dibatalkan.', 'success');
        await get().refreshMySubmissions();
        return ok(undefined);
      } catch (err) {
        if (isAuthError(err)) await handleSessionLost('Sesi berakhir. Silakan masuk kembali dengan Google.');
        else if (isBlockedError(err)) await handleBlocked();
        return fail([error(err instanceof ApiError ? err.code : 'CANCEL_FAILED', errorMessage(err))]);
      }
    },

    refreshMySubmissions: async () => {
      const state = get();
      if (!state.auth.authenticated) return;
      try {
        const res = await fetchMySubmissions();
        set({ submissions: res.submissions });
        await reconcileHeldLegacy();
      } catch (err) {
        if (isAuthError(err)) await handleSessionLost('Sesi berakhir. Silakan masuk kembali dengan Google.');
        else if (isBlockedError(err)) await handleBlocked();
      }
    },

    submitHeldLegacyItem: async (localId) => {
      const state = get();
      if (!state.auth.authenticated || !state.auth.csrfToken) {
        return fail([error('LOGIN_REQUIRED', 'Masuk dengan Google dulu untuk mengirim usulan item.')]);
      }
      const held = state.heldLegacy;
      const item = held?.items.find((i) => i.localId === localId);
      if (!held || !item) return fail([error('HELD_ITEM_NOT_FOUND', 'Item tertahan tidak ditemukan.')]);
      if (item.submissionId) return fail([error('ALREADY_SUBMITTED', 'Item ini sudah diusulkan.')]);
      try {
        const created = await createSubmission(
          {
            kind: 'baru',
            name: item.name,
            nameId: item.nameId,
            type: item.type,
            stackSize: item.stackSize,
            processMaterial: item.processMaterial,
            processPoint: item.processPoint,
            sellPrice: item.sellPrice,
            sources: item.sources,
            note: 'Migrasi item pribadi dari data versi lama.',
          },
          state.auth.csrfToken,
        );
        const db = await getDb();
        const current = get().heldLegacy;
        if (!current) return ok(undefined);
        const next: HeldLegacy = {
          ...current,
          items: current.items.map((i) =>
            i.localId === localId
              ? { ...i, submissionId: created.id, status: 'menunggu' as const, rejectionReason: null }
              : i,
          ),
        };
        await saveHeldLegacy(db, next);
        set({ heldLegacy: next });
        get().toast(THANK_YOU_MESSAGE, 'success');
        for (const warning of created.warnings) get().toast(warning, 'warning');
        await get().refreshMySubmissions();
        return ok(undefined);
      } catch (err) {
        if (isAuthError(err)) {
          await handleSessionLost('Sesi berakhir. Silakan masuk kembali dengan Google.');
          return fail([error('LOGIN_REQUIRED', 'Sesi berakhir. Silakan masuk kembali dengan Google.')]);
        }
        if (isBlockedError(err)) {
          await handleBlocked();
          return fail([error('ACCOUNT_BLOCKED', 'Akun kamu diblokir.')]);
        }
        return fail([error(err instanceof ApiError ? err.code : 'SUBMISSION_FAILED', errorMessage(err))]);
      }
    },

    resolveHeldLegacyItem: async (localId, replacementItemId) => {
      const state = get();
      const held = state.heldLegacy;
      if (!held) return fail([error('HELD_ITEM_NOT_FOUND', 'Item tertahan tidak ditemukan.')]);
      if (!held.items.some((i) => i.localId === localId)) {
        return fail([error('HELD_ITEM_NOT_FOUND', 'Item tertahan tidak ditemukan.')]);
      }
      if (!state.items.some((i) => i.id === replacementItemId)) {
        return fail([error('ITEM_NOT_FOUND', 'Item pengganti tidak ditemukan di katalog.')]);
      }
      const { held: nextHeld, released } = releaseHeldItem(held, localId, replacementItemId);
      const db = await getDb();
      await saveHeldLegacy(db, nextHeld);
      set({ heldLegacy: nextHeld });
      const merged = mergeReleased(get(), released);
      commitData({ ...merged, now: Date.now() });
      await replaceUserCollections(db, collectionsOf(get()));
      if (get().auth.authenticated) {
        for (const o of released.orders) await enqueueForSync(upsertMutation('orders', o.id, o));
        for (const a of released.allocations) await enqueueForSync(upsertMutation('allocations', a.id, a));
        for (const e of released.ledger) await enqueueForSync(upsertMutation('ledger', e.id, e));
        for (const t of released.stockTargets) await enqueueForSync(upsertMutation('stockTargets', t.id, t));
      }
      get().toast('Data yang tertahan sudah dihubungkan ke item pengganti.', 'success');
      return ok(undefined);
    },

    /* -------------------------------------------------------------- */
    /* Sinkronisasi katalog & cadangan                                 */
    /* -------------------------------------------------------------- */

    syncCatalog: async (silent = false) => {
      if (get().syncing) {
        return fail([error('SYNC_IN_PROGRESS', 'Sinkronisasi sedang berjalan.')]);
      }
      try {
        const state = get();
        const db = await getDb();
        const response = await apiFetchCatalog(state.catalogCursor);
        const plan = planCatalogSync(state.items, state.catalogCursor, response);

        // Deteksi pesanan dengan isian stack khusus yang kini berbeda dari database.
        const notices: StackNotice[] = [];
        for (const order of state.orders) {
          if (order.stackSize === null || order.stackSize === undefined) continue;
          const before = state.items.find((i) => i.id === order.itemId);
          const after = plan.puts.find((i) => i.id === order.itemId);
          if (!after || !isStackKnown(after.stackSize)) continue;
          if (after.stackSize === order.stackSize) continue;
          if (before && before.stackSize === after.stackSize) continue;
          if (!after.active) continue;
          notices.push({
            orderId: order.id,
            itemId: order.itemId,
            orderStackSize: order.stackSize,
            itemStackSize: after.stackSize,
          });
        }

        const applied = await applyCatalogSync(db, plan);
        const byId = new Map(state.items.map((item) => [item.id, item]));
        for (const item of plan.puts) byId.set(item.id, item);
        for (const id of plan.deleteItemIds) byId.delete(id);
        const existingNotices = state.stackNotices.filter((n) => !notices.some((x) => x.orderId === n.orderId));
        commitData({
          items: [...byId.values()],
          orders: applied.orders,
          ledger: applied.ledger,
          stockTargets: applied.stockTargets,
          catalogCursor: applied.cursor,
          now: Date.now(),
          lastSyncAt: new Date().toISOString(),
          syncError: null,
        });
        if (notices.length > 0) set({ stackNotices: [...existingNotices, ...notices] });
        if (!silent) {
          if (plan.remap.length > 0) {
            get().toast(
              `${plan.remap.length} item pribadi yang diusulkan sudah disetujui dan digabung ke katalog komunitas.`,
              'success',
            );
          } else if (plan.received > 0) {
            get().toast(`Katalog diperbarui: ${plan.received} item dari server.`, 'success');
          } else {
            get().toast('Katalog sudah yang terbaru.', 'success');
          }
        }
        return ok({ received: plan.received, upgraded: plan.remap.length, version: response.version });
      } catch (err) {
        if (isBlockedError(err)) {
          await handleBlocked();
          return fail([error('ACCOUNT_BLOCKED', 'Akun kamu diblokir.')]);
        }
        const message = errorMessage(err);
        set({ syncError: message });
        if (!silent) get().toast(`Sinkronisasi gagal: ${message}`, 'error');
        return fail([error('SYNC_FAILED', message)]);
      }
    },

    importBackup: async (backup) => {
      // Validasi ulang di sini agar pemanggil mana pun tidak bisa memasukkan
      // cadangan rusak ke database lokal.
      const parsed = parseBackup(backup);
      if (!parsed.ok) {
        return fail(parsed.errors.slice(0, 4).map((message) => error('INVALID_BACKUP', message)));
      }
      try {
        const db = await getDb();
        const now = Date.now();
        const seedItems = await fetchSeedItems();
        const { held } = await importBackupData(db, parsed.value.backup, seedItems, new Date(now).toISOString());
        const snapshot = await loadSnapshot(db);
        const current = Date.now();
        set({
          ...snapshot,
          now: current,
          derived: computeDerived({ ...snapshot, gameSettings: get().gameSettings }, current),
          syncing: false,
          stackNotices: [],
        });
        get().toast('Cadangan berhasil dipulihkan.', 'success');
        if (held) {
          const heldCount = held.orders.length + held.ledger.length + held.stockTargets.length;
          get().toast(
            `${held.items.length} item pribadi lama diubah menjadi usulan${heldCount > 0 ? ` dan ${heldCount} data yang memakainya ditahan sampai selesai.` : '.'}`,
            'warning',
          );
        }
        if (get().auth.authenticated) {
          await enqueueAllLocalEntities();
          void autoSubmitHeldLegacy();
        }
        return ok(undefined);
      } catch (err) {
        return fail([error('IMPORT_FAILED', `Gagal memulihkan cadangan: ${errorMessage(err)}`)]);
      }
    },

    exportBackup: () => {
      const state = get();
      return createBackup(
        {
          accounts: state.accounts,
          customers: state.customers,
          orders: state.orders,
          allocations: state.allocations,
          ledger: state.ledger,
          stockTargets: state.stockTargets,
          settings: state.settings,
        },
        state.items,
        APP_VERSION,
        new Date(state.now),
      );
    },
  };

  function normalizeAllocations(
    orderId: UUID,
    targets: readonly AllocationInput[],
    existing: readonly Allocation[],
  ): ActionResult<Allocation[]> {
    const state = get();
    const nowIso = new Date(Date.now()).toISOString();
    const errors: DomainError[] = [];
    const totals = new Map<UUID, number>();
    for (const target of targets) {
      if (!Number.isInteger(target.targetUnits) || target.targetUnits < 0) {
        errors.push(error('INVALID_ALLOCATION', 'Target alokasi harus bilangan bulat 0 atau lebih.'));
        continue;
      }
      if (target.targetUnits === 0) continue;
      const account = state.accounts.find((a) => a.id === target.accountId);
      if (!account) {
        errors.push(error('ALLOCATION_ACCOUNT_NOT_FOUND', 'Akun untuk alokasi tidak ditemukan.'));
        continue;
      }
      if (account.archivedAt) {
        errors.push(error('ALLOCATION_ACCOUNT_ARCHIVED', `Akun ${account.name} sudah diarsipkan.`));
        continue;
      }
      if (account.role !== 'farming') {
        errors.push(error('ALLOCATION_ACCOUNT_ROLE', `Akun ${account.name} bukan akun farming.`));
        continue;
      }
      totals.set(target.accountId, (totals.get(target.accountId) ?? 0) + target.targetUnits);
    }
    if (errors.length > 0) return fail(errors);
    const result: Allocation[] = [];
    for (const [accountId, targetUnits] of totals) {
      const previous = existing.find((a) => a.orderId === orderId && a.accountId === accountId);
      result.push({
        id: previous?.id ?? newId(),
        orderId,
        accountId,
        targetUnits,
        createdAt: previous?.createdAt ?? nowIso,
        updatedAt: nowIso,
      });
    }
    return ok(result);
  }
});

/** Helper untuk memeriksa apakah stack item sudah diketahui. */
export function itemHasStack(item: LocalItem | undefined | null): boolean {
  return Boolean(item && isStackKnown(item.stackSize));
}

/** Jumlah mutasi yang belum terkirim dan bukan konflik (siap dikirim). */
export function pendingMutationCount(state: Pick<AppStore, 'outbox' | 'conflicts'>): number {
  const conflictIds = new Set(state.conflicts.map((c) => c.mutationId));
  return state.outbox.filter((m) => !conflictIds.has(m.id)).length;
}
