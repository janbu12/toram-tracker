import { useMemo, useState } from 'react';
import { browseItems, displayItemType, formatWibDateTime, itemAltName, itemDisplayName, sortItems } from '@toram/core';
import type { ItemSort, ItemSubmission, LocalItem, SubmissionStatus } from '@toram/core';
import { HeldLegacyPanel } from '../components/HeldLegacyPanel.js';
import { Icon } from '../components/Icons.js';
import { ItemAvatar, ItemMeta, OriginBadge, StackBadge } from '../components/ItemPicker.js';
import { Badge, Button, EmptyState, PageHeader } from '../components/ui.js';
import { FarmingModal } from '../components/modals/RecordModals.js';
import { ItemDetailModal, SubmissionModal } from '../components/modals/ItemModals.js';
import { useOnline } from '../lib/hooks.js';
import { useAppStore } from '../store/appStore.js';
import { useUiStore } from '../store/uiStore.js';

const STATUS_META: Record<SubmissionStatus, { label: string; tone: 'amber' | 'teal' | 'red' | 'slate' }> = {
  menunggu: { label: 'Menunggu review', tone: 'amber' },
  disetujui: { label: 'Disetujui', tone: 'teal' },
  ditolak: { label: 'Ditolak', tone: 'red' },
  dibatalkan: { label: 'Dibatalkan', tone: 'slate' },
};

const PAGE_SIZE_OPTIONS = [15, 30, 60, 100] as const;
const PAGE_SIZE_STORAGE_KEY = 'toram-items-page-size';

function readInitialPageSize(): number {
  try {
    const raw = window.localStorage.getItem(PAGE_SIZE_STORAGE_KEY);
    const parsed = Number(raw);
    if (PAGE_SIZE_OPTIONS.includes(parsed as (typeof PAGE_SIZE_OPTIONS)[number])) return parsed;
  } catch {
    // abaikan
  }
  return 30;
}

function buildPageNumbers(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: Array<number | 'ellipsis'> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) pages.push('ellipsis');
  for (let p = start; p <= end; p += 1) pages.push(p);
  if (end < total - 1) pages.push('ellipsis');
  pages.push(total);
  return pages;
}

type StackFilter = 'all' | 'with_stack' | 'without_stack';
export function ItemsPage() {
  const items = useAppStore((s) => s.items);
  const submissions = useAppStore((s) => s.submissions);
  const auth = useAppStore((s) => s.auth);
  const isAdmin = auth.authenticated && auth.user?.role === 'admin';
  const language = useAppStore((s) => s.settings.language);
  const favoriteItemIds = useAppStore((s) => s.settings.favoriteItemIds);
  const toggleFavoriteItem = useAppStore((s) => s.toggleFavoriteItem);
  const favoriteSet = useMemo(() => new Set(favoriteItemIds ?? []), [favoriteItemIds]);
  const syncCatalog = useAppStore((s) => s.syncCatalog);
  const refreshMySubmissions = useAppStore((s) => s.refreshMySubmissions);
  const cancelSubmission = useAppStore((s) => s.cancelSubmission);
  const toast = useAppStore((s) => s.toast);
  const openAuthModal = useUiStore((s) => s.openAuthModal);
  const online = useOnline();

  const [query, setQuery] = useState('');
  const [stackFilter, setStackFilter] = useState<StackFilter>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [sort, setSort] = useState<ItemSort>('default');
  const [pageSize, setPageSize] = useState<number>(() => readInitialPageSize());
  const [page, setPage] = useState(1);

  const [detailItemId, setDetailItemId] = useState<number | null>(null);
  const [submissionModal, setSubmissionModal] = useState<
    { mode: 'baru'; initialName: string } | { mode: 'perubahan'; item: LocalItem; initialFields?: { stackSize: string } } | null
  >(null);
  const [farmingItemId, setFarmingItemId] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const availableTypes = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (item.active !== false && item.type) set.add(item.type);
    }
    return [...set].sort((a, b) => displayItemType(a).localeCompare(displayItemType(b), 'id'));
  }, [items]);

  const stackCounts = useMemo(() => {
    let total = 0;
    let withoutStack = 0;
    let favorites = 0;
    for (const item of items) {
      if (item.active === false) continue;
      total += 1;
      if (item.stackSize === null) withoutStack += 1;
      if (favoriteSet.has(item.id)) favorites += 1;
    }
    return { total, withStack: total - withoutStack, withoutStack, favorites };
  }, [items, favoriteSet]);

  const allMatches = useMemo(
    () =>
      browseItems(items, query, {
        language,
        stackFilter,
        type: typeFilter,
        favoriteIds: favoriteItemIds,
        favoritesOnly,
      }),
    [items, query, language, stackFilter, typeFilter, favoriteItemIds, favoritesOnly],
  );

  const sortedMatches = useMemo(() => {
    return sortItems(allMatches, sort, language);
  }, [allMatches, language, sort]);

  const totalMatches = sortedMatches.length;
  const totalPages = Math.max(1, Math.ceil(totalMatches / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIndex = (safePage - 1) * pageSize;
  const results = useMemo(
    () => sortedMatches.slice(startIndex, startIndex + pageSize),
    [sortedMatches, startIndex, pageSize],
  );
  const endIndex = Math.min(startIndex + results.length, totalMatches);
  const trimmedQuery = query.trim();

  const sortedSubmissions = useMemo(
    () => [...submissions].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)),
    [submissions],
  );
  const pendingSubmissions = useMemo(() => sortedSubmissions.filter((sub) => sub.status === 'menunggu'), [sortedSubmissions]);

  function handleQueryChange(next: string) {
    setQuery(next);
    setPage(1);
  }

  function handleStackFilter(next: StackFilter) {
    setStackFilter(next);
    setPage(1);
  }

  function handleTypeFilter(next: string) {
    setTypeFilter(next);
    setPage(1);
  }

  function handlePageSizeChange(next: number) {
    setPageSize(next);
    setPage(1);
    try {
      window.localStorage.setItem(PAGE_SIZE_STORAGE_KEY, String(next));
    } catch {
      // abaikan
    }
  }

  function goToPage(next: number) {
    const clamped = Math.max(1, Math.min(totalPages, next));
    setPage(clamped);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function refreshStatuses() {
    if (!online) {
      toast('Kamu sedang offline. Status usulan hanya bisa diperiksa saat terhubung ke internet.', 'warning');
      return;
    }
    setChecking(true);
    await refreshMySubmissions();
    const sync = await syncCatalog(true);
    setChecking(false);
    const latest = useAppStore.getState().submissions;
    const approvedCount = latest.filter((sub) => sub.status === 'disetujui').length;
    if (!sync.ok) {
      toast('Status usulan diperbarui, tetapi katalog gagal disinkronkan.', 'warning');
      return;
    }
    if (approvedCount > 0) {
      toast('Status usulan diperbarui. Usulan yang disetujui sudah masuk katalog.', 'success');
    } else {
      toast('Status usulan diperbarui.', 'info');
    }
  }

  async function handleCancel(sub: ItemSubmission) {
    setCancellingId(sub.id);
    const result = await cancelSubmission(sub.id);
    setCancellingId(null);
    if (!result.ok) toast(result.errors.map((e) => e.message).join(' '), 'error');
  }

  const pageNumbers = buildPageNumbers(safePage, totalPages);

  return (
    <div className="page">
      <PageHeader
        title="Database Item"
        subtitle={
          isAdmin
            ? 'Jelajahi database item dua bahasa (Inggris & Indonesia). Pengajuan usulan hanya tersedia untuk pemain.'
            : 'Jelajahi database item dua bahasa (Inggris & Indonesia), usulkan item baru atau perubahan data, dan pantau usulanmu.'
        }
        actions={
          isAdmin ? (
            <a href="/admin" className="btn btn-secondary" data-testid="admin-panel-link">
              <Icon name="shield" size={16} /> Panel Admin
            </a>
          ) : (
            <Button
              variant="primary"
              icon="upload"
              onClick={() => setSubmissionModal({ mode: 'baru', initialName: '' })}
              data-testid="new-submission"
            >
              Usulkan Item
            </Button>
          )
        }
      />

      <section className="catalog-toolbar" aria-label="Pencarian dan filter item">
        <div className="search-bar">
          <span className="search-icon">
            <Icon name="search" size={18} />
          </span>
          <input
            className="input"
            type="search"
            placeholder={`Cari di ${stackCounts.total.toLocaleString('id-ID')} item (Inggris / Indonesia)…`}
            value={query}
            onChange={(event) => handleQueryChange(event.target.value)}
            aria-label="Cari item"
            autoComplete="off"
            spellCheck={false}
            data-testid="item-search-page"
          />
        </div>

        <div className="catalog-filters">
          <div className="chips" role="tablist" aria-label="Filter ukuran stack">
            <button
              type="button"
              role="tab"
              aria-selected={stackFilter === 'all'}
              className={`chip${stackFilter === 'all' ? ' active' : ''}`}
              onClick={() => handleStackFilter('all')}
              data-testid="item-filter-all"
            >
              Semua <span className="count">{stackCounts.total.toLocaleString('id-ID')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={stackFilter === 'with_stack'}
              className={`chip${stackFilter === 'with_stack' ? ' active' : ''}`}
              onClick={() => handleStackFilter('with_stack')}
              data-testid="item-filter-with-stack"
            >
              Punya stack <span className="count">{stackCounts.withStack.toLocaleString('id-ID')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={stackFilter === 'without_stack'}
              className={`chip${stackFilter === 'without_stack' ? ' active' : ''}`}
              onClick={() => handleStackFilter('without_stack')}
              data-testid="item-filter-without-stack"
            >
              Tanpa stack <span className="count">{stackCounts.withoutStack.toLocaleString('id-ID')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={favoritesOnly}
              className={`chip${favoritesOnly ? ' active' : ''}`}
              onClick={() => {
                setFavoritesOnly((prev) => !prev);
                setPage(1);
              }}
              data-testid="item-filter-favorites"
            >
              <Icon name="star" size={13} filled={favoritesOnly} />
              Favorit <span className="count">{stackCounts.favorites.toLocaleString('id-ID')}</span>
            </button>
          </div>

          <div className="catalog-selects">
            <label className="inline-select-label" htmlFor="item-type-filter">
              <span>Tipe</span>
              <select
                id="item-type-filter"
                className="select select-compact"
                value={typeFilter}
                onChange={(event) => handleTypeFilter(event.target.value)}
                data-testid="item-type-filter"
              >
                <option value="all">Semua tipe</option>
                {availableTypes.map((type) => (
                  <option key={type} value={type}>
                    {displayItemType(type)}
                  </option>
                ))}
              </select>
            </label>

            <label className="inline-select-label" htmlFor="item-page-size">
              <span>Per halaman</span>
              <select
                id="item-page-size"
                className="select select-compact"
                value={pageSize}
                onChange={(event) => handlePageSizeChange(Number(event.target.value))}
                data-testid="item-page-size"
              >
                {PAGE_SIZE_OPTIONS.map((size) => (
                  <option key={size} value={size}>
                    {size} item
                  </option>
                ))}
              </select>
            </label>

            <label className="inline-select-label" htmlFor="item-sort">
              <span>Urutkan</span>
              <select
                id="item-sort"
                className="select select-compact"
                value={sort}
                onChange={(event) => {
                  setSort(event.target.value as ItemSort);
                  setPage(1);
                }}
                data-testid="item-sort"
              >
                <option value="default">Relevansi / default</option>
                <option value="name-asc">Nama A–Z</option>
                <option value="name-desc">Nama Z–A</option>
                <option value="id-asc">ID terkecil</option>
                <option value="id-desc">ID terbesar</option>
                <option value="type-asc">Tipe A–Z</option>
              </select>
            </label>
          </div>
        </div>

        <div className="row-between wrap gap-xs">
          <div className="hint" data-testid="item-search-summary">
            {totalMatches === 0 ? (
              trimmedQuery ? (
                <>Tidak ada item yang cocok untuk “{trimmedQuery}”.</>
              ) : (
                <>Tidak ada item pada filter ini.</>
              )
            ) : (
              <>
                Menampilkan <b>{(startIndex + 1).toLocaleString('id-ID')}–{endIndex.toLocaleString('id-ID')}</b> dari{' '}
                <b>{totalMatches.toLocaleString('id-ID')}</b> item
                {trimmedQuery ? ` untuk “${trimmedQuery}”` : ''} · halaman {safePage} dari {totalPages}
              </>
            )}
          </div>
          {trimmedQuery || stackFilter !== 'all' || typeFilter !== 'all' || favoritesOnly ? (
            <button
              type="button"
              className="link-btn small"
              onClick={() => {
                setQuery('');
                setStackFilter('all');
                setFavoritesOnly(false);
                setTypeFilter('all');
                setPage(1);
              }}
            >
              Reset filter
            </button>
          ) : null}
        </div>
      </section>

      {results.length === 0 ? (
        items.length === 0 ? (
          <EmptyState
            icon="package"
            title="Belum ada item di katalog perangkat ini"
            description="Sinkronkan katalog untuk mengambil item dari server."
            action={
              <Button variant="primary" icon="sync" onClick={() => void syncCatalog(false)} disabled={!online}>
                Sinkronkan Katalog
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon="search"
            title="Item tidak ditemukan"
            description={
              isAdmin ? (
                <>Tidak ada item yang cocok dengan filter atau kata kunci saat ini.</>
              ) : (
                <>
                  Tidak ada item yang cocok dengan {trimmedQuery ? <b>“{trimmedQuery}”</b> : 'filter saat ini'}. Bila item ini
                  belum ada di database, kamu bisa mengusulkannya agar tersedia untuk semua pemain setelah disetujui admin.
                </>
              )
            }
            action={
              <div className="btn-group" style={{ justifyContent: 'center' }}>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setQuery('');
                    setStackFilter('all');
                    setFavoritesOnly(false);
                    setTypeFilter('all');
                    setPage(1);
                  }}
                >
                  Reset Filter
                </Button>
                {!isAdmin && trimmedQuery ? (
                  <Button
                    variant="primary"
                    icon="upload"
                    onClick={() => setSubmissionModal({ mode: 'baru', initialName: trimmedQuery })}
                    data-testid="empty-submit-item"
                  >
                    Usulkan “{trimmedQuery}”
                  </Button>
                ) : null}
              </div>
            }
          />
        )
      ) : (
        <>
          <div className="list">
            {results.map((item) => {
              const alt = itemAltName(item, language);
              const name = itemDisplayName(item, language);
              const isFav = favoriteSet.has(item.id);
              return (
                <div
                  key={item.id}
                  className="list-row clickable item-catalog-row"
                  data-testid="item-row"
                  data-item-id={item.id}
                >
                  <button
                    type="button"
                    className="item-row-main"
                    onClick={() => setDetailItemId(item.id)}
                  >
                    <ItemAvatar name={name} origin={item.origin} />
                    <span className="row-main">
                      <span className="row-title">
                        <span>{name}</span>
                        <OriginBadge origin={item.origin} />
                        <StackBadge stackSize={item.stackSize} />
                      </span>
                      {alt ? (
                        <span className="row-sub small muted" style={{ display: 'block' }}>
                          {alt}
                        </span>
                      ) : null}
                      <ItemMeta item={item} />
                    </span>
                    <Icon name="chevronRight" size={16} style={{ color: 'var(--faint)', flex: 'none' }} />
                  </button>
                  <button
                    type="button"
                    className={`fav-btn${isFav ? ' active' : ''}`}
                    onClick={() => void toggleFavoriteItem(item.id)}
                    aria-label={isFav ? `Hapus ${name} dari favorit` : `Favoritkan ${name}`}
                    aria-pressed={isFav}
                    title={isFav ? 'Hapus dari favorit' : 'Favoritkan agar muncul paling atas di pencarian'}
                    data-testid="item-fav-toggle"
                  >
                    <Icon name="star" size={17} filled={isFav} />
                  </button>
                </div>
              );
            })}
          </div>

          {totalPages > 1 ? (
            <nav className="pagination" aria-label="Paginasi daftar item" data-testid="items-pagination">
              <div className="small muted">
                Halaman <b>{safePage}</b> dari <b>{totalPages}</b> ({totalMatches.toLocaleString('id-ID')} item)
              </div>
              <div className="pagination-controls">
                <Button
                  size="sm"
                  variant="secondary"
                  icon="chevronLeft"
                  disabled={safePage <= 1}
                  onClick={() => goToPage(safePage - 1)}
                  data-testid="items-prev-page"
                >
                  Sebelumnya
                </Button>
                <div className="page-numbers">
                  {pageNumbers.map((entry, idx) =>
                    entry === 'ellipsis' ? (
                      <span key={`e-${idx}`} className="page-ellipsis" aria-hidden="true">
                        …
                      </span>
                    ) : (
                      <button
                        key={entry}
                        type="button"
                        className={`page-num${entry === safePage ? ' active' : ''}`}
                        aria-current={entry === safePage ? 'page' : undefined}
                        onClick={() => goToPage(entry)}
                        data-testid={`items-page-${entry}`}
                      >
                        {entry}
                      </button>
                    ),
                  )}
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  iconRight="chevronRight"
                  disabled={safePage >= totalPages}
                  onClick={() => goToPage(safePage + 1)}
                  data-testid="items-next-page"
                >
                  Berikutnya
                </Button>
              </div>
            </nav>
          ) : null}
        </>
      )}

      <HeldLegacyPanel />

      {!isAdmin ? (
        <section className="card stack-sm" data-testid="my-submissions">
          <div className="row-between wrap gap-sm">
            <div className="grow">
              <h2 className="card-title">
                <Icon name="upload" size={17} /> Usulan saya
              </h2>
              <div className="card-sub">
                Pantau status usulan item yang kamu kirim. Usulan berstatus menunggu belum mengubah database; item baru tersedia
                untuk semua pemain setelah admin menyetujui.
              </div>
            </div>
            {auth.authenticated ? (
              <Button
                variant="soft"
                size="sm"
                icon="sync"
                onClick={() => void refreshStatuses()}
                loading={checking}
                disabled={!online || checking}
                data-testid="my-submissions-sync"
              >
                Periksa status ({pendingSubmissions.length} menunggu)
              </Button>
            ) : null}
          </div>

          {!auth.authenticated ? (
            <div className="form-info">
              <Icon name="info" size={17} style={{ flex: 'none', marginTop: 1 }} />
              <span>
                Masuk dengan Google untuk mengirim usulan item dan melihat riwayat usulanmu.{' '}
                <button type="button" className="link-btn" onClick={openAuthModal} data-testid="submissions-login">
                  Masuk dengan Google
                </button>
              </span>
            </div>
          ) : sortedSubmissions.length === 0 ? (
            <div className="small muted">Belum ada usulan yang kamu kirim.</div>
          ) : (
            <div className="list" style={{ boxShadow: 'none' }}>
              {sortedSubmissions.map((sub) => {
                const meta = STATUS_META[sub.status];
                const pending = sub.status === 'menunggu';
                return (
                  <div
                    key={sub.id}
                    className="list-row static my-submission"
                    style={{ gap: 10 }}
                    data-testid="my-submission"
                    data-status={sub.status}
                    data-submission-id={sub.id}
                  >
                    <div className="row-between wrap gap-sm">
                      <div className="row wrap gap-xs" style={{ minWidth: 0 }}>
                        <span className="strong wrap-anywhere">{sub.proposed.name}</span>
                        {sub.proposed.nameId ? <span className="small muted wrap-anywhere">{sub.proposed.nameId}</span> : null}
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                        <Badge tone={sub.kind === 'baru' ? 'blue' : 'violet'}>
                          {sub.kind === 'baru' ? 'Item baru' : `Perubahan #${sub.itemId ?? '?'}`}
                        </Badge>
                        {sub.status === 'disetujui' && sub.resultingItemId !== null ? (
                          <span className="tiny muted">ID item #{sub.resultingItemId}</span>
                        ) : null}
                        {sub.status === 'disetujui' && sub.kind === 'perubahan' && sub.itemId !== null ? (
                          <span className="tiny muted">ID item #{sub.itemId}</span>
                        ) : null}
                      </div>
                      <div className="row wrap gap-xs">
                        <Button
                          size="sm"
                          variant="soft"
                          icon="search"
                          onClick={() => {
                            handleQueryChange(sub.proposed.nameId ?? sub.proposed.name);
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          data-testid={`my-submission-search-${sub.id}`}
                        >
                          Cari item
                        </Button>
                        {pending ? (
                          <Button
                            size="sm"
                            variant="danger-soft"
                            icon="x"
                            onClick={() => void handleCancel(sub)}
                            loading={cancellingId === sub.id}
                            disabled={!online || cancellingId !== null}
                            data-testid={`cancel-submission-${sub.id}`}
                          >
                            Batalkan usulan
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    <div className="review-meta">
                      <span>Dikirim {formatWibDateTime(sub.createdAt)}</span>
                      {sub.reviewedAt ? <span>Ditinjau {formatWibDateTime(sub.reviewedAt)}</span> : null}
                    </div>
                    {pending ? (
                      <div className="hint">
                        Menunggu review admin. Kamu bisa membatalkan usulan selama statusnya masih menunggu. Item yang diusulkan
                        belum bisa dipakai sampai disetujui.
                      </div>
                    ) : null}
                    {sub.status === 'ditolak' ? (
                      <div className="form-warn" role="note">
                        <Icon name="alert" size={17} style={{ flex: 'none', marginTop: 1 }} />
                        <span className="wrap-anywhere">
                          Ditolak admin{sub.rejectionReason ? `: ${sub.rejectionReason}` : '.'}
                        </span>
                      </div>
                    ) : null}
                    {sub.status === 'disetujui' ? (
                      <div className="hint">
                        {sub.kind === 'baru'
                          ? 'Sudah disetujui dan masuk ke katalog komunitas. Sinkronkan katalog agar item tersedia di perangkat ini.'
                          : 'Perubahan sudah disetujui dan diterapkan ke database item. Sinkronkan katalog untuk melihat data terbaru.'}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {detailItemId !== null ? (
        <ItemDetailModal
          itemId={detailItemId}
          onClose={() => setDetailItemId(null)}
          onFarm={(item) => {
            setDetailItemId(null);
            setFarmingItemId(item.id);
          }}
          onSuggestChange={
            isAdmin
              ? undefined
              : (item) => {
                  setDetailItemId(null);
                  setSubmissionModal({ mode: 'perubahan', item });
                }
          }
        />
      ) : null}
      {submissionModal ? (
        <SubmissionModal
          mode={submissionModal.mode}
          item={submissionModal.mode === 'perubahan' ? submissionModal.item : null}
          initialName={submissionModal.mode === 'baru' ? submissionModal.initialName : ''}
          initialFields={submissionModal.mode === 'perubahan' ? submissionModal.initialFields : undefined}
          onClose={() => setSubmissionModal(null)}
        />
      ) : null}
      {farmingItemId !== null ? <FarmingModal initialItemId={farmingItemId} onClose={() => setFarmingItemId(null)} /> : null}
    </div>
  );
}
