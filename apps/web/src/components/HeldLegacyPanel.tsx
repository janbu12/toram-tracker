import { useMemo, useState } from 'react';
import { displayItemType, itemAltName, itemDisplayName, searchItems } from '@toram/core';
import type { LocalItem } from '@toram/core';
import { Icon } from './Icons.js';
import { ItemAvatar, ItemMeta } from './ItemPicker.js';
import { Badge, Button } from './ui.js';
import type { HeldLegacyItem } from '../lib/repository.js';
import { useAppStore } from '../store/appStore.js';
import { useUiStore } from '../store/uiStore.js';

function legacyStatusLabel(status: HeldLegacyItem['status']): string {
  switch (status) {
    case 'belum_diusulkan':
      return 'Belum diusulkan';
    case 'menunggu':
      return 'Menunggu review';
    case 'disetujui':
      return 'Disetujui';
    case 'ditolak':
      return 'Ditolak';
    case 'dibatalkan':
      return 'Dibatalkan';
  }
}

function LegacyStatusTone(status: HeldLegacyItem['status']): 'slate' | 'amber' | 'teal' | 'red' {
  switch (status) {
    case 'belum_diusulkan':
      return 'slate';
    case 'menunggu':
      return 'amber';
    case 'disetujui':
      return 'teal';
    case 'ditolak':
    case 'dibatalkan':
      return 'red';
  }
}

function HeldItemCard({ item, dataCount }: { item: HeldLegacyItem; dataCount: number }) {
  const items = useAppStore((s) => s.items);
  const auth = useAppStore((s) => s.auth);
  const isAdmin = auth.authenticated && auth.user?.role === 'admin';
  const language = useAppStore((s) => s.settings.language);
  const favoriteItemIds = useAppStore((s) => s.settings.favoriteItemIds);
  const submitHeldLegacyItem = useAppStore((s) => s.submitHeldLegacyItem);
  const resolveHeldLegacyItem = useAppStore((s) => s.resolveHeldLegacyItem);
  const refreshMySubmissions = useAppStore((s) => s.refreshMySubmissions);
  const openAuthModal = useUiStore((s) => s.openAuthModal);
  const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;

  const [busy, setBusy] = useState<'submit' | 'replace' | 'refresh' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [confirmItem, setConfirmItem] = useState<LocalItem | null>(null);

  const found = useMemo(
    () => (pickerOpen ? searchItems(items, query, 7, language, favoriteItemIds) : []),
    [items, query, language, pickerOpen, favoriteItemIds],
  );

  const displayName = language === 'id' && item.nameId?.trim() ? item.nameId.trim() : item.name;
  const altName = language === 'id' ? (item.nameId?.trim() ? item.name : null) : item.nameId?.trim() || null;
  const typeLabel = displayItemType(item.type);

  async function handleSubmit() {
    if (!auth.authenticated) {
      openAuthModal();
      return;
    }
    setError(null);
    setBusy('submit');
    const result = await submitHeldLegacyItem(item.localId);
    setBusy(null);
    if (!result.ok) setError(result.errors.map((e) => e.message).join(' '));
  }

  async function handleRefresh() {
    setError(null);
    setBusy('refresh');
    await refreshMySubmissions();
    setBusy(null);
  }

  async function handleReplace(target: LocalItem) {
    setError(null);
    setBusy('replace');
    const result = await resolveHeldLegacyItem(item.localId, target.id);
    setBusy(null);
    if (!result.ok) {
      setError(result.errors.map((e) => e.message).join(' '));
      return;
    }
    setConfirmItem(null);
    setPickerOpen(false);
    setQuery('');
  }

  return (
    <div className="card card-flat stack-sm" data-testid="held-legacy-item" data-local-id={item.localId}>
      <div className="row-between wrap gap-sm">
        <div className="row gap-sm" style={{ minWidth: 0 }}>
          <ItemAvatar name={displayName} origin="seed" size={34} />
          <div style={{ minWidth: 0 }}>
            <div className="strong wrap-anywhere">{displayName}</div>
            {altName ? <div className="small muted wrap-anywhere">{altName}</div> : null}
            <div className="small muted">
              {typeLabel} · #{item.localId} · {item.stackSize !== null ? `${item.stackSize} item/stk` : 'stack belum diisi'}
            </div>
          </div>
        </div>
        <div className="row wrap gap-xs">
          <Badge tone={LegacyStatusTone(item.status)}>{legacyStatusLabel(item.status)}</Badge>
          {dataCount > 0 ? <Badge tone="amber">{dataCount} data tertahan</Badge> : null}
        </div>
      </div>

      {item.status === 'belum_diusulkan' ? (
        <div className="hint">
          Item pribadi dari data versi lama diubah menjadi usulan item baru. {isAdmin
            ? 'Akun admin tidak dapat mengirim usulan; hubungkan ke item katalog yang ada agar data tertahan bisa dipulihkan.'
            : 'Kirim usulan agar bisa ditinjau admin; data yang memakai item ini ditahan sampai usulan disetujui atau dihubungkan ke item pengganti.'}
        </div>
      ) : null}
      {item.status === 'menunggu' ? (
        <div className="hint">
          Usulan sudah dikirim dan menunggu review admin. Setelah disetujui, data yang tertahan otomatis dipulihkan memakai
          item baru. Kamu juga bisa menghubungkannya ke item yang sudah ada di katalog.
        </div>
      ) : null}
      {item.status === 'ditolak' || item.status === 'dibatalkan' ? (
        <div className="form-warn" role="note">
          <Icon name="alert" size={17} style={{ flex: 'none', marginTop: 1 }} />
          <span className="wrap-anywhere">
            Usulan {item.status === 'ditolak' ? 'ditolak admin' : 'dibatalkan'}
            {item.rejectionReason ? `: ${item.rejectionReason}` : '.'} Hubungkan ke item yang sudah ada di katalog agar datanya
            bisa dipakai lagi.
          </span>
        </div>
      ) : null}

      <div className="row wrap gap-sm">
        {item.status === 'belum_diusulkan' && !isAdmin ? (
          <Button
            size="sm"
            variant="primary"
            icon={auth.authenticated ? 'upload' : 'logIn'}
            onClick={() => void handleSubmit()}
            loading={busy === 'submit'}
            disabled={busy !== null || (auth.authenticated && !online)}
            data-testid="held-submit"
          >
            {auth.authenticated ? 'Kirim Usulan' : 'Masuk untuk Mengusulkan'}
          </Button>
        ) : null}
        {item.status === 'menunggu' && auth.authenticated ? (
          <Button
            size="sm"
            variant="soft"
            icon="sync"
            onClick={() => void handleRefresh()}
            loading={busy === 'refresh'}
            disabled={busy !== null || !online}
            data-testid="held-refresh"
          >
            Periksa Status
          </Button>
        ) : null}
        {item.status !== 'disetujui' ? (
          <Button
            size="sm"
            variant="secondary"
            icon="link"
            onClick={() => {
              setConfirmItem(null);
              setPickerOpen((open) => !open);
            }}
            disabled={busy !== null}
            data-testid="held-pick-replacement"
          >
            Hubungkan ke item yang ada
          </Button>
        ) : null}
      </div>

      {pickerOpen ? (
        <div className="stack-sm" data-testid="held-replacement-picker">
          <div className="search-bar">
            <span className="search-icon">
              <Icon name="search" size={16} />
            </span>
            <input
              className="input input-sm"
              type="search"
              placeholder="Cari item pengganti di katalog (Inggris / Indonesia)…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              autoComplete="off"
              data-testid="held-replacement-search"
            />
          </div>
          {query.trim() === '' ? (
            <div className="hint">Ketik nama item yang sudah ada di database untuk menghubungkan data lama ini.</div>
          ) : found.length === 0 ? (
            <div className="small muted">Tidak ada item yang cocok.</div>
          ) : (
            <div className="similar-list">
              {found.map((candidate) => (
                <div key={candidate.id} className="similar-item">
                  <ItemAvatar name={itemDisplayName(candidate, language)} origin={candidate.origin} size={30} />
                  <span className="grow" style={{ minWidth: 0 }}>
                    <span className="strong" style={{ display: 'block' }}>
                      {itemDisplayName(candidate, language)}
                    </span>
                    <ItemMeta item={candidate} />
                    {itemAltName(candidate, language) ? (
                      <span className="tiny muted">{itemAltName(candidate, language)}</span>
                    ) : null}
                  </span>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setConfirmItem(candidate)}
                    disabled={busy !== null}
                    data-testid="held-replacement-choose"
                  >
                    Pilih
                  </Button>
                </div>
              ))}
            </div>
          )}
          {confirmItem ? (
            <div className="form-info" role="status">
              <Icon name="info" size={17} style={{ flex: 'none', marginTop: 1 }} />
              <span className="grow">
                Hubungkan data yang memakai <b>{displayName}</b> ke{' '}
                <b>
                  {itemDisplayName(confirmItem, language)} (#{confirmItem.id})
                </b>
                ? Referensi item di pesanan, histori, dan target akan diganti.
              </span>
              <Button
                size="sm"
                variant="primary"
                onClick={() => void handleReplace(confirmItem)}
                loading={busy === 'replace'}
                disabled={busy !== null}
                data-testid="held-replacement-confirm"
              >
                Hubungkan
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <div className="form-error" role="alert">
          <Icon name="alert" size={17} style={{ flex: 'none', marginTop: 1 }} />
          <span className="wrap-anywhere">{error}</span>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Panel item pribadi lama yang diubah menjadi usulan. Ditampilkan di halaman Item
 * bila cadangan versi lama berisi item pribadi.
 */
export function HeldLegacyPanel() {
  const heldLegacy = useAppStore((s) => s.heldLegacy);

  if (!heldLegacy || heldLegacy.items.length === 0) return null;

  const totalHeld = heldLegacy.orders.length + heldLegacy.ledger.length + heldLegacy.stockTargets.length + heldLegacy.allocations.length;

  return (
    <section className="card stack-sm" data-testid="held-legacy-panel">
      <div>
        <h2 className="card-title">
          <Icon name="alert" size={17} /> Item pribadi lama yang perlu ditinjau
        </h2>
        <div className="card-sub">
          Item pribadi tidak lagi disimpan di database. Item dari cadangan versi lama diubah menjadi usulan item baru
          {totalHeld > 0 ? ` dan ${totalHeld} data (pesanan, alokasi, histori, target) ditahan sampai selesai` : ''}.
          Usulan berstatus menunggu belum mengubah database dan item yang belum disetujui tidak bisa dipakai di pesanan atau
          farming baru.
        </div>
      </div>
      <div className="stack-sm">
        {heldLegacy.items.map((item) => {
          const relatedOrders = heldLegacy.orders.filter((order) => order.itemId === item.localId).length;
          const relatedLedger = heldLegacy.ledger.filter((entry) => entry.itemId === item.localId).length;
          const relatedTargets = heldLegacy.stockTargets.filter((target) => target.itemId === item.localId).length;
          const relatedAllocations = heldLegacy.allocations.filter((allocation) =>
            heldLegacy.orders.some((order) => order.id === allocation.orderId && order.itemId === item.localId),
          ).length;
          return (
            <HeldItemCard
              key={item.localId}
              item={item}
              dataCount={relatedOrders + relatedLedger + relatedTargets + relatedAllocations}
            />
          );
        })}
      </div>
      <div className="hint">
        Total data tertahan: {heldLegacy.orders.length} pesanan, {heldLegacy.allocations.length} alokasi,{' '}
        {heldLegacy.ledger.length} catatan histori, {heldLegacy.stockTargets.length} target stok. Data ini muncul kembali di
        halaman masing-masing setelah usulan disetujui atau dihubungkan ke item pengganti.
      </div>
    </section>
  );
}
