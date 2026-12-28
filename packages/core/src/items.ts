import { LEGACY_ITEM_ID_REMAP, LIMITS } from './constants.js';
import { formatNumber } from './time.js';
import type {
  CatalogItem,
  CatalogResponse,
  ItemSource,
  LocalItem,
  SeedItem,
} from './types.js';

/* ------------------------------------------------------------------ */
/* Kuantitas                                                           */
/* ------------------------------------------------------------------ */

export function isStackKnown(stackSize: number | null | undefined): stackSize is number {
  return typeof stackSize === 'number' && Number.isInteger(stackSize) && stackSize >= 1;
}

/** Ubah jumlah stk (boleh pecahan) menjadi satuan item bulat. */
export function stkToUnits(stk: number, stackSize: number): number {
  return Math.round(stk * stackSize);
}

/** Tampilan jumlah sesuai PRD: stk bila ukuran stack diketahui, item bila belum. */
export function formatQty(units: number, stackSize: number | null | undefined): string {
  if (isStackKnown(stackSize)) {
    return `${formatNumber(units / stackSize)} stk`;
  }
  return `${formatNumber(units, { integer: true })} item`;
}

/** Seperti formatQty, tetapi hanya angkanya (tanpa satuan). */
export function formatQtyNumber(units: number, stackSize: number | null | undefined): string {
  if (isStackKnown(stackSize)) return formatNumber(units / stackSize);
  return formatNumber(units, { integer: true });
}

export function qtyUnitLabel(stackSize: number | null | undefined): 'stk' | 'item' {
  return isStackKnown(stackSize) ? 'stk' : 'item';
}

/** Jumlah kiriman yang dibutuhkan untuk mengirim `units` item. */
export function calculateSends(
  units: number,
  stackSize: number,
  method: 'gift' | 'trade',
  tradeMaxStacksPerTrade: number,
): number {
  if (units <= 0) return 0;
  const perSend = method === 'gift' ? stackSize : stackSize * tradeMaxStacksPerTrade;
  return Math.ceil(units / perSend);
}

/** Kapasitas item per satu kali kirim (gift = 1 stack, trade = N stack). */
export function capacityPerSend(
  stackSize: number,
  method: 'gift' | 'trade',
  tradeMaxStacksPerTrade: number,
): number {
  return method === 'gift' ? stackSize : stackSize * tradeMaxStacksPerTrade;
}

/* ------------------------------------------------------------------ */
/* Sumber & label item                                                 */
/* ------------------------------------------------------------------ */

export function formatSource(source: ItemSource): string {
  const parts: string[] = [];
  if (source.monster) parts.push(source.monster);
  if (source.level !== null && source.level !== undefined) parts.push(`Lv ${source.level}`);
  if (source.map) parts.push(source.map);
  return parts.join(' · ');
}

export function formatSourcesSummary(sources: ItemSource[], max = 2): string {
  const labels = sources.map(formatSource).filter((s) => s.length > 0);
  if (labels.length === 0) return 'Belum ada data sumber';
  const shown = labels.slice(0, max).join('; ');
  return labels.length > max ? `${shown}; +${labels.length - max} lainnya` : shown;
}

export function displayItemType(type: string): string {
  return type === 'Unknown' ? 'Tipe belum diketahui' : type;
}

/** Item dipakai untuk pencarian & tampilan; bentuk minimal dari LocalItem. */
export type SearchableItem = Pick<
  LocalItem,
  'id' | 'name' | 'type' | 'sources' | 'stackSize' | 'origin' | 'submissionId' | 'sellPrice'
> & { nameId?: string | null; active?: boolean };

/** Nama tampilan sesuai bahasa; jatuh ke bahasa lain bila kosong. */
export function itemDisplayName(
  item: { name: string; nameId?: string | null },
  language: 'id' | 'en' = 'id',
): string {
  if (language === 'id') {
    const id = item.nameId?.trim();
    return id ? id : item.name;
  }
  return item.name;
}

/** Nama dalam bahasa lain (untuk subjudul saat berbeda dari nama tampilan). */
export function itemAltName(
  item: { name: string; nameId?: string | null },
  language: 'id' | 'en' = 'id',
): string | null {
  if (language === 'id') {
    return item.nameId?.trim() && item.nameId.trim() !== item.name ? item.name : null;
  }
  const id = item.nameId?.trim();
  return id && id !== item.name ? id : null;
}

/** Ukuran stack efektif untuk pesanan: isian pesanan (bila ada) menang atas item. */
export function effectiveStackSize(
  item: { stackSize?: number | null } | null | undefined,
  order?: { stackSize?: number | null } | null,
): number | null {
  if (order && isStackKnown(order.stackSize)) return order.stackSize;
  if (item && isStackKnown(item.stackSize)) return item.stackSize;
  return null;
}

/** Apakah item boleh dipakai untuk catatan/pesanan baru. */
export function isItemActive(item: { active?: boolean }): boolean {
  return item.active !== false;
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('id-ID')
    .replace(/\s+/g, ' ')
    .trim();
}

function toFavoriteSet(favoriteIds?: ReadonlySet<number> | readonly number[]): ReadonlySet<number> {
  if (!favoriteIds) return new Set();
  return favoriteIds instanceof Set ? favoriteIds : new Set(favoriteIds);
}

/**
 * Cari item berdasarkan nama. Nama item Toram tidak unik, jadi semua hasil
 * dikembalikan bersama tipe & sumbernya agar bisa dibedakan.
 * Item favorit selalu diprioritaskan paling atas di antara hasil yang cocok.
 */
export function searchItems<T extends SearchableItem>(
  items: readonly T[],
  query: string,
  limit = 60,
  language: 'id' | 'en' = 'id',
  favoriteIds?: ReadonlySet<number> | readonly number[],
): T[] {
  const q = normalizeText(query);
  const favs = toFavoriteSet(favoriteIds);
  const usable = items.filter((item) => item.active !== false);
  if (!q) {
    // Tanpa kata kunci: tampilkan item favorit & item komunitas (non-seed) lebih dulu.
    return [...usable]
      .filter((i) => favs.has(i.id) || i.origin !== 'seed')
      .sort(
        (a, b) =>
          Number(favs.has(b.id)) - Number(favs.has(a.id)) ||
          itemDisplayName(a, language).localeCompare(itemDisplayName(b, language), 'id') ||
          a.id - b.id,
      )
      .slice(0, limit);
  }
  const tokens = q.split(' ');
  const scored: Array<{ item: T; score: number }> = [];
  for (const item of usable) {
    const names = [normalizeText(item.name), normalizeText(item.nameId ?? '')].filter((n) => n.length > 0);
    if (names.length === 0) continue;
    // Cocok bila semua kata kunci ada di salah satu nama (Inggris ATAU Indonesia).
    if (!names.some((name) => tokens.every((t) => name.includes(t)))) continue;
    let score = 4;
    for (const name of names) {
      if (name === q) score = Math.min(score, 0);
      else if (name.startsWith(q)) score = Math.min(score, 1);
      else if (tokens.every((t) => name.split(' ').some((w) => w.startsWith(t)))) score = Math.min(score, 2);
      else score = Math.min(score, 3);
    }
    scored.push({ item, score });
  }
  scored.sort((a, b) => {
    const byFav = Number(favs.has(b.item.id)) - Number(favs.has(a.item.id));
    if (byFav !== 0) return byFav;
    if (a.score !== b.score) return a.score - b.score;
    const byName = itemDisplayName(a.item, language).localeCompare(itemDisplayName(b.item, language), 'id');
    if (byName !== 0) return byName;
    const originRank = (o: T['origin']): number => (o === 'private' ? 0 : o === 'community' ? 1 : 2);
    if (a.item.origin !== b.item.origin) return originRank(a.item.origin) - originRank(b.item.origin);
    const byType = a.item.type.localeCompare(b.item.type, 'id');
    if (byType !== 0) return byType;
    return a.item.id - b.item.id;
  });
  return scored.slice(0, limit).map((s) => s.item);
}

export interface BrowseItemsOptions {
  language?: 'id' | 'en';
  stackFilter?: 'all' | 'with_stack' | 'without_stack';
  type?: string;
  favoriteIds?: ReadonlySet<number> | readonly number[];
  favoritesOnly?: boolean;
}

export type ItemSort = 'default' | 'name-asc' | 'name-desc' | 'id-asc' | 'id-desc' | 'type-asc';

/** Urutkan hasil katalog tanpa mengubah urutan relevansi default pencarian. */
export function sortItems<T extends SearchableItem>(
  items: readonly T[],
  sort: ItemSort,
  language: 'id' | 'en' = 'id',
): T[] {
  if (sort === 'default') return [...items];
  const locale = language === 'id' ? 'id' : 'en';
  return [...items].sort((a, b) => {
    if (sort === 'id-asc') return a.id - b.id;
    if (sort === 'id-desc') return b.id - a.id;
    if (sort === 'type-asc') {
      return (
        a.type.localeCompare(b.type, locale) ||
        itemDisplayName(a, language).localeCompare(itemDisplayName(b, language), locale) ||
        a.id - b.id
      );
    }
    const byName = itemDisplayName(a, language).localeCompare(itemDisplayName(b, language), locale);
    return (sort === 'name-desc' ? -byName : byName) || a.id - b.id;
  });
}

/**
 * Saring dan urutkan seluruh katalog item (termasuk item bawaan/seed) tanpa
 * memotong hasil, sehingga halaman daftar item dapat menampilkan paginasi penuh.
 */
export function browseItems<T extends SearchableItem>(
  items: readonly T[],
  query: string,
  options: BrowseItemsOptions = {},
): T[] {
  const language = options.language ?? 'id';
  const stackFilter = options.stackFilter ?? 'all';
  const typeFilter = options.type && options.type !== 'all' ? options.type : null;
  const favs = toFavoriteSet(options.favoriteIds);
  const favoritesOnly = options.favoritesOnly ?? false;
  const q = normalizeText(query);

  const filtered = items.filter((item) => {
    if (item.active === false) return false;
    if (favoritesOnly && !favs.has(item.id)) return false;
    if (stackFilter === 'with_stack' && item.stackSize === null) return false;
    if (stackFilter === 'without_stack' && item.stackSize !== null) return false;
    if (typeFilter && item.type !== typeFilter) return false;
    return true;
  });

  if (!q) {
    const originRank = (o: T['origin']): number => (o === 'community' ? 0 : o === 'private' ? 1 : 2);
    return filtered.sort((a, b) => {
      const byFav = Number(favs.has(b.id)) - Number(favs.has(a.id));
      if (byFav !== 0) return byFav;
      if (a.origin !== b.origin) return originRank(a.origin) - originRank(b.origin);
      const byName = itemDisplayName(a, language).localeCompare(itemDisplayName(b, language), 'id');
      if (byName !== 0) return byName;
      return a.id - b.id;
    });
  }

  return searchItems(filtered, query, filtered.length, language, favs);
}

/** Item dengan nama mirip (untuk peringatan usulan ganda; cocok dua bahasa). */
export function findSimilarItems<T extends SearchableItem>(
  items: readonly T[],
  name: string,
  limit = 5,
): T[] {
  const q = normalizeText(name);
  if (q.length < 2) return [];
  const tokens = q.split(' ').filter((t) => t.length >= 2);
  const scored: Array<{ item: T; score: number }> = [];
  for (const item of items) {
    let score = 0;
    const names = [normalizeText(item.name), normalizeText(item.nameId ?? '')].filter((n) => n.length > 0);
    for (const n of names) {
      if (n === q) score = Math.max(score, 100);
      else if (n.includes(q) || q.includes(n)) score = Math.max(score, 80);
      else if (tokens.length > 0 && tokens.every((t) => n.includes(t))) score = Math.max(score, 60);
      else if (n.startsWith(q.slice(0, Math.max(2, Math.floor(q.length * 0.6))))) score = Math.max(score, 40);
    }
    if (score > 0) scored.push({ item, score });
  }
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      itemDisplayName(a.item).localeCompare(itemDisplayName(b.item), 'id') ||
      a.item.id - b.item.id,
  );
  return scored.slice(0, limit).map((s) => s.item);
}

/* ------------------------------------------------------------------ */
/* Normalisasi data seed                                               */
/* ------------------------------------------------------------------ */

function toNullableString(value: unknown, maxLength?: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

function toNullableFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function normalizeSource(raw: unknown): ItemSource {
  if (!raw || typeof raw !== 'object') return { monster: null, level: null, map: null };
  const r = raw as Record<string, unknown>;
  const level = toNullableFiniteNumber(r.level);
  return {
    monster: toNullableString(r.monster),
    level: level === null ? null : Math.trunc(level),
    map: toNullableString(r.map),
  };
}

export function normalizeSources(raw: unknown): ItemSource[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 100)
    .map(normalizeSource)
    .filter((s) => s.monster !== null || s.level !== null || s.map !== null);
}

/**
 * Normalisasi satu baris file seed. Toleran terhadap null, field hilang, dan
 * `sellPrice: -1`. Mengembalikan null bila baris tidak punya id & nama valid.
 */
export function normalizeSeedItem(raw: unknown): SeedItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'number' && Number.isInteger(r.id) && r.id > 0 ? r.id : null;
  const name = toNullableString(r.name);
  if (id === null || name === null) return null;
  const stackSize = toNullableFiniteNumber(r.stackSize);
  const nexusId = toNullableFiniteNumber(r.nexusId);
  return {
    id,
    name,
    nameId: toNullableString(r.nameId, LIMITS.itemNameMax),
    nexusId: nexusId !== null && Number.isInteger(nexusId) && nexusId > 0 ? nexusId : null,
    type: toNullableString(r.type) ?? 'Unknown',
    processMaterial: toNullableString(r.processMaterial),
    processPoint: toNullableFiniteNumber(r.processPoint),
    sellPrice: toNullableFiniteNumber(r.sellPrice),
    stackSize:
      stackSize !== null && Number.isInteger(stackSize) && stackSize >= LIMITS.itemStackSizeMin
        ? stackSize
        : null,
    sources: normalizeSources(r.sources),
  };
}

export function normalizeSeedItems(raw: unknown): SeedItem[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<number, SeedItem>();
  for (const entry of raw) {
    const item = normalizeSeedItem(entry);
    if (item) byId.set(item.id, item);
  }
  return [...byId.values()];
}

/* ------------------------------------------------------------------ */
/* Seed lokal & sinkronisasi katalog                                   */
/* ------------------------------------------------------------------ */

export function seedItemToLocal(item: SeedItem, updatedAt: string): LocalItem {
  return {
    ...item,
    nameId: item.nameId ?? null,
    nexusId: item.nexusId ?? null,
    origin: 'seed',
    submissionId: null,
    catalogVersion: 0,
    updatedAt,
    active: true,
  };
}

/**
 * Impor/gabung item seed ke katalog lokal.
 *
 * Aturan:
 * - Item seed yang sudah ada: metadata diperbarui, tetapi `stackSize` yang
 *   sudah terisi tidak pernah ditimpa.
 * - Item komunitas/pribadi dengan id yang sama tidak pernah ditimpa.
 */
export function mergeSeedIntoLocal(
  existingItems: readonly LocalItem[],
  seedItems: readonly SeedItem[],
  nowIso: string,
): { puts: LocalItem[]; unchanged: number; skipped: number } {
  const existing = new Map(existingItems.map((i) => [i.id, i]));
  const puts: LocalItem[] = [];
  let unchanged = 0;
  let skipped = 0;

  for (const seed of seedItems) {
    const current = existing.get(seed.id);
    if (!current) {
      puts.push(seedItemToLocal(seed, nowIso));
      continue;
    }
    if (current.origin !== 'seed') {
      skipped += 1;
      continue;
    }
    const merged: LocalItem = {
      ...current,
      name: seed.name,
      nameId: seed.nameId ?? null,
      nexusId: seed.nexusId ?? null,
      type: seed.type,
      processMaterial: seed.processMaterial,
      processPoint: seed.processPoint,
      sellPrice: seed.sellPrice,
      sources: seed.sources,
      stackSize: current.stackSize ?? seed.stackSize,
      origin: 'seed',
      submissionId: null,
      active: current.active ?? true,
    };
    const changed =
      merged.name !== current.name ||
      merged.nameId !== (current.nameId ?? null) ||
      merged.nexusId !== (current.nexusId ?? null) ||
      merged.type !== current.type ||
      merged.processMaterial !== current.processMaterial ||
      merged.processPoint !== current.processPoint ||
      merged.sellPrice !== current.sellPrice ||
      merged.stackSize !== current.stackSize ||
      merged.submissionId !== current.submissionId ||
      merged.origin !== current.origin ||
      merged.catalogVersion !== current.catalogVersion ||
      (merged.active ?? true) !== (current.active ?? true) ||
      JSON.stringify(merged.sources) !== JSON.stringify(current.sources);
    if (changed) puts.push(merged);
    else unchanged += 1;
  }
  return { puts, unchanged, skipped };
}

export interface CatalogSyncPlan {
  /** Item katalog yang perlu disimpan (sudah digabung dengan data lokal). */
  puts: LocalItem[];
  /** Item pribadi yang dihapus karena usulannya sudah disetujui. */
  deleteItemIds: number[];
  /** Pindahkan referensi dari item pribadi (negatif) ke item komunitas. */
  remap: Array<{ from: number; to: number; submissionId: string }>;
  /** Cursor katalog baru. */
  cursor: number;
  /** Jumlah item katalog yang diproses. */
  received: number;
}

/**
 * Rencanakan hasil sinkronisasi katalog server ke katalog lokal.
 *
 * - Metadata katalog (nama, tipe, sumber, versi) mengikuti server.
 * - `stackSize` lokal yang sudah terisi dipertahankan.
 * - Item pribadi yang sedang menunggu review dan kemudian disetujui (cocok
 *   lewat `submissionId`) di-upgrade menjadi item komunitas; referensi di
 *   pesanan/ledger dialihkan lewat `remap`.
 */
export function planCatalogSync(
  localItems: readonly LocalItem[],
  cursor: number,
  response: Pick<CatalogResponse, 'version' | 'items'>,
): CatalogSyncPlan {
  const localById = new Map(localItems.map((i) => [i.id, i]));
  const putById = new Map<number, LocalItem>();
  const deleteIds = new Set<number>();
  const remap: CatalogSyncPlan['remap'] = [];

  // Item pribadi yang menunggu usulan, diindeks berdasarkan submissionId.
  const pendingBySubmission = new Map<string, LocalItem>();
  for (const item of localItems) {
    if (item.origin === 'private' && item.submissionId) {
      pendingBySubmission.set(item.submissionId, item);
    }
  }
  const consumedSubmissions = new Set<string>();

  for (const incoming of response.items) {
    const existing = localById.get(incoming.id) ?? putById.get(incoming.id);
    let pending: LocalItem | undefined;
    if (incoming.submissionId && !consumedSubmissions.has(incoming.submissionId)) {
      const privateCandidate = pendingBySubmission.get(incoming.submissionId);
      if (privateCandidate && privateCandidate.id !== incoming.id) {
        pending = privateCandidate;
        consumedSubmissions.add(incoming.submissionId);
        deleteIds.add(privateCandidate.id);
        remap.push({ from: privateCandidate.id, to: incoming.id, submissionId: incoming.submissionId });
      }
    }
    // stackSize lokal yang sudah terisi selalu menang; jika belum, pakai isian
    // item pribadi yang di-upgrade, lalu nilai dari server.
    const localStack = existing?.origin !== 'private' ? existing?.stackSize ?? null : null;
    const merged: LocalItem = {
      id: incoming.id,
      name: incoming.name,
      nameId: incoming.nameId ?? null,
      nexusId: incoming.nexusId ?? null,
      type: incoming.type,
      processMaterial: incoming.processMaterial,
      processPoint: incoming.processPoint,
      sellPrice: incoming.sellPrice,
      stackSize: localStack ?? pending?.stackSize ?? existing?.stackSize ?? incoming.stackSize,
      sources: incoming.sources,
      origin: incoming.origin,
      submissionId: incoming.submissionId,
      catalogVersion: incoming.version,
      updatedAt: incoming.updatedAt,
      active: incoming.active ?? true,
    };
    putById.set(incoming.id, merged);
  }

  return {
    puts: [...putById.values()],
    deleteItemIds: [...deleteIds],
    remap,
    cursor: Math.max(cursor, response.version),
    received: response.items.length,
  };
}

/**
 * Terapkan remap id item (item pribadi -> item komunitas) ke data pengguna.
 * Fungsi murni; dipakai repository di dalam satu transaksi.
 */
export function remapItemReferences(
  remap: ReadonlyArray<{ from: number; to: number }>,
  data: {
    orders: OrderLike[];
    ledger: LedgerLike[];
    stockTargets: StockTargetLike[];
    allocations: AllocationLike[];
  },
): {
  orders: OrderLike[];
  ledger: LedgerLike[];
  stockTargets: StockTargetLike[];
  allocations: AllocationLike[];
} {
  if (remap.length === 0) return data;
  const map = new Map(remap.map((r) => [r.from, r.to]));
  const mapId = (id: number): number => map.get(id) ?? id;
  return {
    orders: data.orders.map((o) => (map.has(o.itemId) ? { ...o, itemId: mapId(o.itemId) } : o)),
    ledger: data.ledger.map((e) => (map.has(e.itemId) ? { ...e, itemId: mapId(e.itemId) } : e)),
    stockTargets: data.stockTargets.map((t) => (map.has(t.itemId) ? { ...t, itemId: mapId(t.itemId) } : t)),
    allocations: data.allocations,
  };
}

/** Daftar pasangan id item lama -> pengganti untuk migrasi data v0.2. */
export function legacyItemRemapList(): Array<{ from: number; to: number }> {
  return Object.entries(LEGACY_ITEM_ID_REMAP).map(([from, to]) => ({ from: Number(from), to }));
}

/** Pindahkan rujukan item lama (duplikat yang dihapus) ke item pengganti. */
export function applyLegacyItemRemap<T>(data: T): { data: T; remapped: number } {
  const list = legacyItemRemapList();
  if (list.length === 0) return { data, remapped: 0 };
  const map = new Map(list.map((r) => [r.from, r.to]));
  let count = 0;
  const fix = (id: number): number => {
    const next = map.get(id);
    if (next === undefined) return id;
    count += 1;
    return next;
  };
  const d = data as unknown as { orders?: OrderLike[]; ledger?: LedgerLike[]; stockTargets?: StockTargetLike[] };
  const out: Record<string, unknown> = { ...(data as Record<string, unknown>) };
  if (Array.isArray(d.orders)) out.orders = d.orders.map((o) => (map.has(o.itemId) ? { ...o, itemId: fix(o.itemId) } : o));
  if (Array.isArray(d.ledger)) out.ledger = d.ledger.map((e) => (map.has(e.itemId) ? { ...e, itemId: fix(e.itemId) } : e));
  if (Array.isArray(d.stockTargets)) {
    out.stockTargets = d.stockTargets.map((t) => (map.has(t.itemId) ? { ...t, itemId: fix(t.itemId) } : t));
  }
  return { data: out as T, remapped: count };
}

interface OrderLike {
  itemId: number;
}
interface LedgerLike {
  itemId: number;
}
interface StockTargetLike {
  itemId: number;
}
interface AllocationLike {
  orderId: string;
}

/** Item lokal yang perlu ikut diekspor ke cadangan JSON. */
export function selectItemsForBackup(items: readonly LocalItem[]): LocalItem[] {
  return items.filter((i) => i.origin !== 'seed' || i.stackSize !== null);
}

/** Gabungkan item cadangan dengan katalog saat ini dan seed bawaan. */
export function mergeBackupItems(
  currentItems: readonly LocalItem[],
  seedItems: readonly SeedItem[],
  backupItems: readonly LocalItem[],
  nowIso: string,
): LocalItem[] {
  const map = new Map<number, LocalItem>();
  for (const seed of seedItems) map.set(seed.id, seedItemToLocal(seed, nowIso));
  for (const item of currentItems) {
    const seed = map.get(item.id);
    // Pertahankan stackSize lokal yang sudah ada untuk item seed.
    if (seed && seed.origin === 'seed' && item.origin === 'seed' && item.stackSize !== null) {
      map.set(item.id, { ...seed, stackSize: item.stackSize, catalogVersion: item.catalogVersion });
    } else {
      map.set(item.id, item);
    }
  }
  for (const item of backupItems) {
    map.set(item.id, item);
  }
  return [...map.values()];
}

/** Item baru dari usulan komunitas selalu memakai id positif; pribadi negatif. */
export function isPrivateItemId(id: number): boolean {
  return id < 0;
}

export function createPrivateLocalItem(
  fields: {
    name: string;
    type: string;
    stackSize: number | null;
    sources: ItemSource[];
  },
  id: number,
  nowIso: string,
  submissionId: string | null,
): LocalItem {
  return {
    id,
    name: fields.name,
    nameId: null,
    nexusId: null,
    type: fields.type,
    stackSize: fields.stackSize,
    sources: fields.sources,
    processMaterial: null,
    processPoint: null,
    sellPrice: null,
    origin: 'private',
    submissionId,
    catalogVersion: 0,
    updatedAt: nowIso,
    active: true,
  };
}

/** Id pribadi berikutnya: -1, -2, -3, ... tidak pernah bentrok dengan katalog. */
export function nextPrivateItemId(existingItems: ReadonlyArray<{ id: number }>): number {
  let min = 0;
  for (const item of existingItems) {
    if (item.id < min) min = item.id;
  }
  return min - 1;
}

/** Item katalog dari server selalu membawa versi & status aktif. */
export function catalogItemToLocal(item: CatalogItem): LocalItem {
  return {
    ...item,
    nameId: item.nameId ?? null,
    nexusId: item.nexusId ?? null,
    active: item.active ?? true,
    catalogVersion: item.version,
  };
}
