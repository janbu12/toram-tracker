/**
 * Domain types shared by the web app (offline-first) and the server.
 *
 * Semua jumlah stok/pesanan disimpan dalam satuan item (units). Tampilan stk
 * dihitung dari `units / stackSize`. Semua waktu adalah ISO-8601 UTC.
 */

export type UUID = string;

export type Language = 'id' | 'en';

export type AccountRole = 'gudang' | 'farming';

export interface Account {
  id: UUID;
  name: string;
  role: AccountRole;
  /** Batas akhir 30-Day Ticket (ISO UTC), null bila tidak punya tiket. */
  ticketActiveUntil: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Customer {
  id: UUID;
  nameIGN: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export type DeliveryMethod = 'gift' | 'trade' | 'either';

export type OrderStatus =
  | 'antre'
  | 'farming'
  | 'siap_kirim'
  | 'sebagian_terkirim'
  | 'selesai'
  | 'batal';

export interface Order {
  id: UUID;
  customerId: UUID;
  itemId: number;
  quantityUnits: number;
  /**
   * Ukuran stack khusus pesanan ini (PRD v0.4): dipakai bila item di database
   * belum punya ukuran stack. Tidak mengubah database item.
   */
  stackSize?: number | null;
  /** Harga total pesanan dalam spina. */
  price: number;
  /** Tenggat dalam tanggal WIB, format YYYY-MM-DD. */
  dueDate: string;
  deliveryMethod: DeliveryMethod;
  notes: string;
  cancelledAt: string | null;
  paidAt: string | null;
  /** Versi untuk deteksi konflik saat sinkronisasi antar device. */
  version?: number;
  createdAt: string;
  updatedAt: string;
}

export interface Allocation {
  id: UUID;
  orderId: UUID;
  accountId: UUID;
  targetUnits: number;
  createdAt: string;
  updatedAt: string;
}

export type LedgerKind =
  | 'farming'
  | 'transfer'
  | 'gift_pending'
  | 'gift_claim'
  | 'delivery'
  | 'correction'
  | 'reversal';
export type Jalur = 'gift' | 'trade';

/**
 * Entri ledger bersifat append-only. Pembatalan tidak menghapus entri asal,
 * melainkan menambah entri `reversal` dengan arah akun yang sama dan angka
 * yang dinegasikan.
 */
export interface LedgerEntry {
  id: UUID;
  createdAt: string;
  kind: LedgerKind;
  itemId: number;
  fromAccountId: UUID | null;
  toAccountId: UUID | null;
  orderId: UUID | null;
  /** Jumlah item. Positif untuk entri biasa, negatif untuk reversal. */
  units: number;
  /** Jumlah kirim/trade. Positif untuk entri biasa, negatif untuk reversal. */
  sends: number;
  /** Kiriman gift yang memotong kuota (0 saat tiket aktif). */
  quotaUsed: number;
  method: Jalur | null;
  /** Transfer gift yang masih menunggu di inbox gift, belum masuk storage tujuan. */
  pendingGift?: boolean;
  /** Hanya untuk kind 'reversal': id entri asal. */
  reversesId: UUID | null;
  note: string;
}

/**
 * Preferensi tampilan yang tersimpan di perangkat (tidak disinkronkan).
 * Aturan game (batas gift, jam reset, trade) diatur admin lewat `GameSettings`.
 */
export interface Settings {
  language: Language;
  favoriteItemIds?: number[];
}

export interface StockTarget {
  id: UUID;
  itemId: number;
  targetUnits: number;
  note: string;
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Items                                                               */
/* ------------------------------------------------------------------ */

export interface ItemSource {
  monster: string | null;
  level: number | null;
  map: string | null;
}

/** Bentuk item pada file seed (`doc/toram-items.json`). */
export interface SeedItem {
  id: number;
  name: string;
  type: string;
  processMaterial: string | null;
  processPoint: number | null;
  sellPrice: number | null;
  stackSize: number | null;
  sources: ItemSource[];
  /** ID di Toram Nexus, null bila tidak ada padanannya. */
  nexusId?: number | null;
  /** Nama Bahasa Indonesia dari Toram Nexus. */
  nameId?: string | null;
  descriptionEn?: string | null;
  descriptionId?: string | null;
}

export type ItemOrigin = 'seed' | 'community' | 'private';

/** Item pada katalog server (hanya seed + komunitas yang disetujui). */
export interface CatalogItem extends SeedItem {
  origin: 'seed' | 'community';
  submissionId: string | null;
  version: number;
  updatedAt: string;
  /** Nonaktif = tidak dihapus, tetapi tidak ditawarkan untuk catatan baru. */
  active?: boolean;
}

/**
 * Item di perangkat. Item pribadi (lama, negatif) hanya untuk kompatibilitas
 * data versi sebelumnya; pemain tidak bisa lagi membuat item pribadi.
 */
export interface LocalItem extends SeedItem {
  origin: ItemOrigin;
  submissionId: string | null;
  catalogVersion: number;
  updatedAt: string;
  active?: boolean;
}

/* ------------------------------------------------------------------ */
/* Derived state                                                       */
/* ------------------------------------------------------------------ */

export interface QuotaInfo {
  accountId: UUID;
  giftDayKey: string;
  windowStart: number;
  windowEnd: number;
  ticketActive: boolean;
  unlimited: boolean;
  limit: number;
  used: number;
  remaining: number;
  overBy: number;
}

export interface OrderDerived {
  orderId: UUID;
  deliveredUnits: number;
  remainingUnits: number;
  status: OrderStatus;
  reservedTotalUnits: number;
  reservedByAccount: Record<UUID, number>;
  deliveredByAccount: Record<UUID, number>;
  /** deliveredBy + reserved, selalu <= jumlah pesanan. */
  progressByAccount: Record<UUID, number>;
}

export interface StockInfo {
  stockUnits: number;
  pendingGiftUnits: number;
  pendingGiftSends: number;
  reservedUnits: number;
  unreservedUnits: number;
  reservedByOrder: Record<UUID, number>;
}

export interface DerivedState {
  activeEntries: LedgerEntry[];
  reversedEntryIds: Set<UUID>;
  reversalByOriginalId: Map<UUID, LedgerEntry>;
  /** key: `${accountId}:${itemId}` */
  stock: Map<string, StockInfo>;
  orders: Map<UUID, OrderDerived>;
  quotas: Map<UUID, QuotaInfo>;
  totalStockByItem: Map<number, number>;
  /** key: stockTarget id */
  targetProgress: Map<UUID, number>;
}

/* ------------------------------------------------------------------ */
/* Data pengguna & cadangan                                            */
/* ------------------------------------------------------------------ */

/** Semua koleksi data pengguna yang tersimpan lokal. */
export interface AppDataCollections {
  accounts: Account[];
  customers: Customer[];
  orders: Order[];
  allocations: Allocation[];
  ledger: LedgerEntry[];
  stockTargets: StockTarget[];
  settings: Settings;
}

export interface BackupData extends AppDataCollections {
  items: LocalItem[];
}

export interface BackupV1 {
  format: 'toram-tracker-backup';
  schemaVersion: 1;
  exportedAt: string;
  appVersion: string;
  data: BackupData;
}

/* ------------------------------------------------------------------ */
/* Google auth, pengguna & sesi                                        */
/* ------------------------------------------------------------------ */

export type UserRole = 'pemain' | 'admin';
export type UserStatus = 'aktif' | 'diblokir';

export interface User {
  id: UUID;
  email: string;
  name: string;
  role: UserRole;
  status: UserStatus;
  createdAt: string;
  /** Aktivitas terakhir (disimpan saat login/heartbeat). */
  lastActiveAt: string | null;
  /** Sinyal terakhir dari aplikasi yang sedang terbuka. */
  lastSeenAt: string | null;
  /** Jenis perangkat dari sinyal terakhir (mis. desktop/mobile). */
  deviceType?: string | null;
  /** Jumlah pengguna aktif sekarang (diisi pada respons admin). */
  activeNow?: boolean;
}

export interface AuthSessionInfo {
  authenticated: boolean;
  user: User | null;
  csrfToken: string | null;
  expiresAt: string | null;
}

export interface AuthConfigResponse {
  googleClientId: string | null;
  testAuth: boolean;
  gameSettings: GameSettings;
  announcements: Announcement[];
  serverTime: string;
}

export interface HeartbeatResponse {
  ok: true;
  serverTime: string;
  activeWithinMs: number;
}

/* ------------------------------------------------------------------ */
/* Sinkronisasi data pengguna                                          */
/* ------------------------------------------------------------------ */

export type UserCollectionName =
  | 'accounts'
  | 'customers'
  | 'orders'
  | 'allocations'
  | 'ledger'
  | 'stockTargets';

export type SyncMutationCollection = UserCollectionName | 'settings';

export interface UserDataSnapshot extends AppDataCollections {
  userId: UUID;
  serverTime: string;
  catalogVersion: number;
  gameSettings: GameSettings;
  announcements: Announcement[];
  submissions: ItemSubmission[];
}

export interface SyncMutation {
  /** UUID unik mutasi (idempoten). */
  id: UUID;
  collection: SyncMutationCollection;
  entityId: string;
  op: 'upsert' | 'delete';
  data?: unknown;
  /** Untuk orders: versi dasar yang diubah pengguna. */
  baseVersion?: number;
}

export interface SyncRequest {
  mutations: SyncMutation[];
  /**
   * Mode unggah data tamu: jangan menimpa entitas yang sudah ada di server.
   * (Untuk orders, konflik versi selalu dilaporkan kecuali mode ini.)
   */
  mergeGuest?: boolean;
}

export interface SyncConflict {
  mutationId: UUID;
  collection: SyncMutationCollection;
  entityId: string;
  server: unknown;
  version: number;
}

export interface SyncResponse {
  accepted: string[];
  skipped: string[];
  conflicts: SyncConflict[];
  data: UserDataSnapshot;
}

/* ------------------------------------------------------------------ */
/* Game settings, pengumuman, audit                                    */
/* ------------------------------------------------------------------ */

export interface GameSettings {
  giftLimitPerDay: number;
  giftResetTime: string;
  tradeMaxStacksPerTrade: number;
  submissionLimitPerDay: number;
  updatedAt?: string;
}

export interface Announcement {
  id: UUID;
  message: string;
  active: boolean;
  createdAt: string;
  createdBy: string;
  expiresAt: string | null;
}

export interface AuditLogEntry {
  id: number;
  at: string;
  actorEmail: string | null;
  action: string;
  objectType: string;
  objectId: string | null;
  oldValue: string | null;
  newValue: string | null;
  detail: string | null;
}

export interface ItemHistoryEntry {
  id: number;
  itemId: number;
  changedAt: string;
  changedBy: string | null;
  source: string;
  oldValue: string | null;
  newValue: string | null;
}

export interface AdminDashboard {
  users: { total: number; activeNow: number; activeToday: number; blocked: number; admins: number };
  submissions: { pending: number; pendingNew: number; pendingChange: number };
  items: { total: number; withoutStack: number; community: number; inactive: number };
  announcements: { active: number };
  serverTime: string;
}

export interface AdminUsersResponse {
  users: User[];
  activeNowIds: UUID[];
  serverTime: string;
}

export interface AdminAuditResponse {
  logs: AuditLogEntry[];
  total: number;
}

export interface AdminAnnouncementsResponse {
  announcements: Announcement[];
}

export interface AdminItemHistoryResponse {
  history: ItemHistoryEntry[];
}

export interface ItemImportPreview {
  total: number;
  inserted: number;
  updated: number;
  skipped: number;
  invalid: number;
  addedIds: number[];
  updatedIds: number[];
  skippedIds: number[];
  changes: Array<{ id: number; name: string; fields: string[] }>;
  missingFromImport: number;
}

export interface ItemImportResult {
  inserted: number;
  updated: number;
  skipped: number;
  invalid: number;
  version: number;
}

export interface AdminBackup {
  format: 'toram-tracker-admin-backup';
  schemaVersion: 1;
  exportedAt: string;
  items: CatalogItem[];
  gameSettings: GameSettings;
  announcements: Announcement[];
  users: User[];
  submissions: ItemSubmission[];
  auditLogs: AuditLogEntry[];
}

export interface GameDataCounts {
  monsters: number;
  maps: number;
  details: number;
  referenceKeys: number;
}

/* ------------------------------------------------------------------ */
/* Usulan item (baru & perubahan)                                      */
/* ------------------------------------------------------------------ */

export type SubmissionKind = 'baru' | 'perubahan';
export type SubmissionStatus = 'menunggu' | 'disetujui' | 'ditolak' | 'dibatalkan';

/** Nilai field item yang diusulkan (dipakai untuk item baru maupun perubahan). */
export interface ProposedItemFields {
  /** Nama Inggris. */
  name: string;
  /** Nama Indonesia. */
  nameId: string | null;
  type: string;
  stackSize: number | null;
  processMaterial: string | null;
  processPoint: number | null;
  sellPrice: number | null;
  sources: ItemSource[];
}

export interface ItemSubmission {
  id: UUID;
  createdAt: string;
  updatedAt: string;
  kind: SubmissionKind;
  /** Untuk usulan perubahan: id item yang diubah. */
  itemId: number | null;
  /** Versi item saat usulan dibuat (deteksi item berubah). */
  baseItemVersion: number | null;
  itemNameSnapshot: string | null;
  baseSnapshot: ProposedItemFields | null;
  proposed: ProposedItemFields;
  note: string;
  proofUrl: string | null;
  proofImageUrl: string | null;
  proposerName: string;
  proposerEmail: string | null;
  status: SubmissionStatus;
  rejectionReason: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  /** Untuk usulan baru yang disetujui: id item yang dibuat. */
  resultingItemId: number | null;
  /** Khusus perubahan: true bila item di database sudah berubah sejak usulan. */
  stale: boolean;
  warnings?: string[];
}

export interface CatalogResponse {
  version: number;
  items: CatalogItem[];
  serverTime: string;
}

export interface SubmissionCreatedResponse {
  id: UUID;
  status: SubmissionStatus;
  createdAt: string;
  warnings: string[];
}

export interface SubmissionStatusResponse {
  id: UUID;
  status: SubmissionStatus;
  kind: SubmissionKind;
  rejectionReason: string | null;
  reviewedAt: string | null;
  itemId: number | null;
  resultingItemId: number | null;
}

export interface AdminSubmissionsResponse {
  submissions: ItemSubmission[];
  counts: Record<SubmissionStatus, number>;
}

export interface AdminItemsResponse {
  items: LocalItem[];
  total: number;
  version: number;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

export interface DomainError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export type Result<T, E = DomainError[]> =
  | { ok: true; value: T }
  | { ok: false; errors: E };
