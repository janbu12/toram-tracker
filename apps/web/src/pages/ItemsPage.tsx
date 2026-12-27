import { useMemo, useState } from 'react';
import { formatWibDateTime, itemAltName, itemDisplayName, searchItems } from '@toram/core';
import type { ItemSubmission, LocalItem, SubmissionStatus } from '@toram/core';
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

const PAGE_LIMIT = 30;

export function ItemsPage() {
  const items = useAppStore((s) => s.items);
  const submissions = useAppStore((s) => s.submissions);
  const auth = useAppStore((s) => s.auth);
  const isAdmin = auth.authenticated && auth.user?.role === 'admin';
  const language = useAppStore((s) => s.settings.language);
  const syncCatalog = useAppStore((s) => s.syncCatalog);
  const refreshMySubmissions = useAppStore((s) => s.refreshMySubmissions);
  const cancelSubmission = useAppStore((s) => s.cancelSubmission);
  const toast = useAppStore((s) => s.toast);
  const openAuthModal = useUiStore((s) => s.openAuthModal);
  const online = useOnline();

  const [query, setQuery] = useState('');
  const [detailItemId, setDetailItemId] = useState<number | null>(null);
  const [submissionModal, setSubmissionModal] = useState<
    { mode: 'baru'; initialName: string } | { mode: 'perubahan'; item: LocalItem; initialFields?: { stackSize: string } } | null
  >(null);
  const [farmingItemId, setFarmingItemId] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const found = useMemo(() => searchItems(items, query, PAGE_LIMIT + 1, language), [items, query, language]);
  const results = useMemo(() => found.slice(0, PAGE_LIMIT), [found]);
  const truncated = found.length > PAGE_LIMIT;
  const trimmedQuery = query.trim();

  const sortedSubmissions = useMemo(
    () => [...submissions].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)),
    [submissions],
  );
  const pendingSubmissions = useMemo(() => sortedSubmissions.filter((sub) => sub.status === 'menunggu'), [sortedSubmissions]);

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

  return (
    <div className="page">
      <PageHeader
        title="Item"
        subtitle={
          isAdmin
            ? 'Cari item dari database dua bahasa (Inggris & Indonesia). Pengajuan usulan item hanya tersedia untuk pemain.'
            : 'Cari item dari database dua bahasa (Inggris & Indonesia), usulkan item baru atau perubahan data, dan pantau usulanmu.'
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

      <div className="search-bar">
        <span className="search-icon">
          <Icon name="search" size={18} />
        </span>
        <input
          className="input"
          type="search"
          placeholder={`Cari di ${items.length.toLocaleString('id-ID')} item (nama Inggris atau Indonesia)…`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Cari item"
          autoComplete="off"
          spellCheck={false}
          data-testid="item-search-page"
        />
      </div>

      <div className="hint" data-testid="item-search-summary">
        {trimmedQuery === '' ? (
          <>
            Menampilkan {results.length.toLocaleString('id-ID')} item
            {items.length > results.length ? ` dari ${items.length.toLocaleString('id-ID')}` : ''}. Ketik nama item dalam
            bahasa Inggris atau Indonesia untuk mencari di seluruh katalog.
          </>
        ) : truncated ? (
          <>
            Menampilkan {PAGE_LIMIT} hasil teratas untuk “{trimmedQuery}” — persempit kata kunci untuk melihat item lain.
          </>
        ) : (
          <>
            {found.length.toLocaleString('id-ID')} hasil untuk “{trimmedQuery}”.
          </>
        )}
      </div>

      {results.length === 0 ? (
        trimmedQuery === '' ? (
          <EmptyState
            icon="package"
            title="Belum ada item di katalog perangkat ini"
            description="Sinkronkan katalog untuk mengambil item dari server."
            action={
              <Button variant="primary" icon="sync" onClick={() => void syncCatalog(false)} loading={false} disabled={!online}>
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
                <>Tidak ada item yang cocok dengan <b>“{trimmedQuery}”</b> di katalog perangkat ini.</>
              ) : (
                <>
                  Tidak ada item yang cocok dengan <b>“{trimmedQuery}”</b> di katalog perangkat ini. Bila item ini belum ada di
                  database, kamu bisa mengusulkannya agar tersedia untuk semua pemain setelah disetujui admin.
                </>
              )
            }
            action={isAdmin ? undefined : (
              <Button
                variant="primary"
                icon="upload"
                onClick={() => setSubmissionModal({ mode: 'baru', initialName: trimmedQuery })}
                data-testid="empty-submit-item"
              >
                Usulkan “{trimmedQuery}”
              </Button>
            )}
          />
        )
      ) : (
        <div className="list">
          {results.map((item) => {
            const alt = itemAltName(item, language);
            return (
              <button
                key={item.id}
                type="button"
                className="list-row clickable"
                style={{
                  width: '100%',
                  borderTop: 'none',
                  borderLeft: 'none',
                  borderRight: 'none',
                  textAlign: 'left',
                  font: 'inherit',
                  cursor: 'pointer',
                }}
                onClick={() => setDetailItemId(item.id)}
                data-testid="item-row"
                data-item-id={item.id}
              >
                <ItemAvatar name={itemDisplayName(item, language)} origin={item.origin} />
                <span className="row-main">
                  <span className="row-title">
                    <span>{itemDisplayName(item, language)}</span>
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
            );
          })}
        </div>
      )}

      <HeldLegacyPanel />

      {!isAdmin ? <section className="card stack-sm" data-testid="my-submissions">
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
                          setQuery(sub.proposed.nameId ?? sub.proposed.name);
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
      </section> : null}

      {detailItemId !== null ? (
        <ItemDetailModal
          itemId={detailItemId}
          onClose={() => setDetailItemId(null)}
          onFarm={(item) => {
            setDetailItemId(null);
            setFarmingItemId(item.id);
          }}
          onSuggestChange={isAdmin ? undefined : (item) => {
            setDetailItemId(null);
            setSubmissionModal({ mode: 'perubahan', item });
          }}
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
