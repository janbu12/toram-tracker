import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  buildItemStockOverviews,
  displayItemType,
  formatNumber,
  formatQty,
  itemAltName,
  itemDisplayName,
} from '@toram/core';
import { Icon } from '../components/Icons.js';
import { ItemAvatar, OriginBadge } from '../components/ItemPicker.js';
import { Badge, Button, EmptyState, PageHeader } from '../components/ui.js';
import {
  ClaimGiftModal,
  CorrectionModal,
  FarmingModal,
  MarkGiftPendingModal,
  TransferModal,
} from '../components/modals/RecordModals.js';
import { useAppStore } from '../store/appStore.js';

type StockFilter = 'semua' | 'storage' | 'gift_tertunda' | 'dipesan';

export function StockPage() {
  const accounts = useAppStore((s) => s.accounts);
  const items = useAppStore((s) => s.items);
  const language = useAppStore((s) => s.settings.language);
  const derived = useAppStore((s) => s.derived);

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StockFilter>('semua');

  const [farmingPreset, setFarmingPreset] = useState<{ accountId?: string | null; itemId?: number | null } | null>(null);
  const [transferPreset, setTransferPreset] = useState<{ fromAccountId?: string | null; itemId?: number | null } | null>(null);
  const [claimGiftPreset, setClaimGiftPreset] = useState<{ accountId: string; itemId?: number | null } | null>(null);
  const [markGiftPreset, setMarkGiftPreset] = useState<{ accountId: string; itemId: number } | null>(null);
  const [correctionPreset, setCorrectionPreset] = useState<{ accountId?: string | null; itemId?: number | null } | null>(null);

  const itemById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);

  const allOverviews = useMemo(() => buildItemStockOverviews(accounts, derived), [accounts, derived]);

  const summary = useMemo(() => {
    let storageItems = 0;
    let pendingGiftItems = 0;
    let pendingGiftSends = 0;
    let reservedItems = 0;
    for (const ov of allOverviews) {
      if (ov.storageUnits > 0) storageItems += 1;
      if (ov.pendingGiftUnits > 0) {
        pendingGiftItems += 1;
        pendingGiftSends += ov.pendingGiftSends;
      }
      if (ov.reservedUnits > 0) reservedItems += 1;
    }
    return {
      totalItems: allOverviews.length,
      storageItems,
      pendingGiftItems,
      pendingGiftSends,
      reservedItems,
    };
  }, [allOverviews]);

  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('id-ID');
    return allOverviews
      .filter((ov) => {
        if (filter === 'storage' && ov.storageUnits <= 0) return false;
        if (filter === 'gift_tertunda' && ov.pendingGiftUnits <= 0) return false;
        if (filter === 'dipesan' && ov.reservedUnits <= 0) return false;
        if (!q) return true;
        const item = itemById.get(ov.itemId);
        if (!item) return `item #${ov.itemId}`.includes(q);
        const en = item.name.toLocaleLowerCase('id-ID');
        const id = (item.nameId ?? '').toLocaleLowerCase('id-ID');
        const type = displayItemType(item.type).toLocaleLowerCase('id-ID');
        return en.includes(q) || id.includes(q) || type.includes(q);
      })
      .sort((a, b) => {
        const itemA = itemById.get(a.itemId);
        const itemB = itemById.get(b.itemId);
        const nameA = itemA ? itemDisplayName(itemA, language) : `Item #${a.itemId}`;
        const nameB = itemB ? itemDisplayName(itemB, language) : `Item #${b.itemId}`;
        return b.totalUnits - a.totalUnits || nameA.localeCompare(nameB, 'id');
      });
  }, [allOverviews, filter, query, itemById, language]);

  return (
    <div className="page">
      <PageHeader
        title="Stok"
        subtitle="Total stok tiap item lintas semua akun: lihat sebaran di gudang, gift belum diambil, dan akun farming."
        actions={
          <>
            <Button variant="primary" icon="sprout" onClick={() => setFarmingPreset({})} data-testid="stock-farm">
              Catat Farming
            </Button>
            <Button variant="secondary" icon="transfer" onClick={() => setTransferPreset({})} data-testid="stock-transfer">
              Transfer Stok
            </Button>
            <Button variant="soft" icon="sliders" onClick={() => setCorrectionPreset({})} data-testid="stock-correction">
              Koreksi Stok
            </Button>
          </>
        }
      />

      {allOverviews.length === 0 ? (
        <EmptyState
          icon="package"
          title="Belum ada stok tercatat"
          description={
            accounts.length === 0
              ? 'Tambahkan akun farming atau gudang terlebih dahulu, lalu catat hasil farming untuk melihat total stok per item di sini.'
              : 'Catat hasil farming atau koreksi stok untuk mulai memantau total item dan sebarannya di tiap akun.'
          }
          action={
            <div className="btn-group" style={{ justifyContent: 'center' }}>
              {accounts.length === 0 ? (
                <Link to="/accounts" className="btn btn-primary">
                  <Icon name="accounts" size={16} /> Kelola Akun
                </Link>
              ) : (
                <Button variant="primary" icon="sprout" onClick={() => setFarmingPreset({})}>
                  Catat Farming
                </Button>
              )}
              <Link to="/items" className="btn btn-secondary">
                <Icon name="package" size={16} /> Buka Database Item
              </Link>
            </div>
          }
        />
      ) : (
        <>
          <section className="bento-kpis" aria-label="Ringkasan aset stok">
            <div className="bento-kpi">
              <div className="bento-kpi-label">
                <Icon name="package" size={14} /> Jenis item dimiliki
              </div>
              <div className="bento-kpi-value numeric">{summary.totalItems}</div>
              <div className="bento-kpi-sub">{accounts.filter((a) => !a.archivedAt).length} akun aktif</div>
            </div>
            <div className="bento-kpi is-storage">
              <div className="bento-kpi-label">
                <Icon name="check" size={14} /> Siap di Storage
              </div>
              <div className="bento-kpi-value numeric">{summary.storageItems}</div>
              <div className="bento-kpi-sub">jenis item sudah diklaim</div>
            </div>
            <div className={`bento-kpi${summary.pendingGiftSends > 0 ? ' is-gift' : ''}`}>
              <div className="bento-kpi-label">
                <Icon name="gift" size={14} /> Gift belum diambil
              </div>
              <div className="bento-kpi-value numeric">{formatNumber(summary.pendingGiftSends, { integer: true })}</div>
              <div className="bento-kpi-sub">
                {summary.pendingGiftSends > 0
                  ? `kiriman di ${summary.pendingGiftItems} jenis item`
                  : 'tidak ada gift tertunda'}
              </div>
            </div>
          </section>

          <div className="catalog-toolbar">
            <div className="search-bar">
              <span className="search-icon">
                <Icon name="search" size={18} />
              </span>
              <input
                className="input"
                type="search"
                placeholder="Cari item di stok milikmu (Inggris / Indonesia)…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="Cari stok item"
                autoComplete="off"
                spellCheck={false}
                data-testid="stock-search"
              />
            </div>

            <div className="chips" role="tablist" aria-label="Filter stok item">
              <button
                type="button"
                role="tab"
                aria-selected={filter === 'semua'}
                className={`chip${filter === 'semua' ? ' active' : ''}`}
                onClick={() => setFilter('semua')}
                data-testid="stock-filter-all"
              >
                Semua <span className="count">{summary.totalItems}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filter === 'storage'}
                className={`chip${filter === 'storage' ? ' active' : ''}`}
                onClick={() => setFilter('storage')}
                data-testid="stock-filter-storage"
              >
                Di Storage <span className="count">{summary.storageItems}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filter === 'gift_tertunda'}
                className={`chip${filter === 'gift_tertunda' ? ' active' : ''}`}
                onClick={() => setFilter('gift_tertunda')}
                data-testid="stock-filter-gift"
              >
                Gift Tertunda <span className="count">{summary.pendingGiftItems}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filter === 'dipesan'}
                className={`chip${filter === 'dipesan' ? ' active' : ''}`}
                onClick={() => setFilter('dipesan')}
                data-testid="stock-filter-reserved"
              >
                Dialokasikan <span className="count">{summary.reservedItems}</span>
              </button>
            </div>
          </div>

          {visible.length === 0 ? (
            <EmptyState
              icon="search"
              title="Tidak ada stok yang cocok"
              description="Coba ubah kata kunci atau pilih filter stok lain."
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    setQuery('');
                    setFilter('semua');
                  }}
                >
                  Reset Filter
                </Button>
              }
            />
          ) : (
            <div className="stack">
              {visible.map((ov) => {
                const item = itemById.get(ov.itemId) ?? null;
                const stack = item?.stackSize ?? null;
                const displayName = item ? itemDisplayName(item, language) : `Item #${ov.itemId}`;
                const altName = item ? itemAltName(item, language) : null;

                return (
                  <article className="card stock-item-card" key={ov.itemId} data-testid="stock-item-card" data-item-id={ov.itemId}>
                    <div className="row-between wrap gap-sm">
                      <div className="row gap-sm grow" style={{ minWidth: 0 }}>
                        <ItemAvatar name={displayName} origin={item?.origin} size={40} />
                        <div className="grow" style={{ minWidth: 0 }}>
                          <div className="row wrap gap-xs">
                            <h2 style={{ fontSize: 17, fontWeight: 720 }} className="wrap-anywhere">
                              {displayName}
                            </h2>
                            {item ? <OriginBadge origin={item.origin} /> : null}
                            {item ? <Badge tone="slate">{displayItemType(item.type)}</Badge> : null}
                          </div>
                          {altName ? <div className="tiny muted wrap-anywhere">{altName}</div> : null}
                        </div>
                      </div>

                      <div className="stock-item-total">
                        <span className="tiny muted">Total aset</span>
                        <strong className="numeric">{formatQty(ov.totalUnits, stack)}</strong>
                      </div>
                    </div>

                    <div className="stock-pills">
                      <span className="stock-pill is-storage">
                        <Icon name="package" size={12} />
                        <span className="stock-pill-label">Storage</span>
                        <b className="numeric">{formatQty(ov.storageUnits, stack)}</b>
                        {ov.reservedUnits > 0 ? (
                          <span className="stock-pill-sub">
                            · bebas {formatQty(ov.unreservedUnits, stack)} · dipesan {formatQty(ov.reservedUnits, stack)}
                          </span>
                        ) : null}
                      </span>
                      {ov.pendingGiftUnits > 0 ? (
                        <span className="stock-pill is-gift">
                          <Icon name="gift" size={12} />
                          <span className="stock-pill-label">Gift tertunda</span>
                          <b className="numeric">{formatQty(ov.pendingGiftUnits, stack)}</b>
                          <span className="stock-pill-sub">· {ov.pendingGiftSends} kiriman</span>
                        </span>
                      ) : null}
                    </div>

                    <div className="stock-breakdown">
                      {ov.accounts.map(({ account, stockUnits, unreservedUnits, reservedUnits, pendingGiftUnits, pendingGiftSends }) => {
                        const isFarming = account.role === 'farming';
                        const archived = Boolean(account.archivedAt);
                        return (
                          <div className="stock-breakdown-row" key={account.id} data-testid="stock-breakdown-row">
                            <div className="grow" style={{ minWidth: 0 }}>
                              <div className="row wrap gap-xs">
                                <span className="strong">{account.name}</span>
                                <Badge tone={isFarming ? 'teal' : 'violet'}>{isFarming ? 'Farming' : 'Gudang'}</Badge>
                                {archived ? <Badge tone="slate">Diarsipkan</Badge> : null}
                              </div>
                              <div className="stock-pills" style={{ marginTop: 4 }}>
                                {stockUnits > 0 ? (
                                  <span className="stock-pill is-storage">
                                    <span className="stock-pill-label">Storage</span>
                                    <b className="numeric">{formatQty(stockUnits, stack)}</b>
                                    {reservedUnits > 0 ? (
                                      <span className="stock-pill-sub">· bebas {formatQty(unreservedUnits, stack)}</span>
                                    ) : null}
                                  </span>
                                ) : null}
                                {pendingGiftUnits > 0 ? (
                                  <span className="stock-pill is-gift">
                                    <span className="stock-pill-label">Gift tertunda</span>
                                    <b className="numeric">{formatQty(pendingGiftUnits, stack)}</b>
                                    <span className="stock-pill-sub">· {pendingGiftSends} kiriman</span>
                                  </span>
                                ) : null}
                              </div>
                            </div>

                            {!archived ? (
                              <div className="stock-actions">
                                {pendingGiftUnits > 0 ? (
                                  <Button
                                    size="sm"
                                    variant="soft"
                                    icon="gift"
                                    onClick={() => setClaimGiftPreset({ accountId: account.id, itemId: ov.itemId })}
                                  >
                                    Ambil Gift
                                  </Button>
                                ) : null}
                                {account.role === 'gudang' && unreservedUnits > 0 ? (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    icon="gift"
                                    onClick={() => setMarkGiftPreset({ accountId: account.id, itemId: ov.itemId })}
                                  >
                                    Tandai Gift
                                  </Button>
                                ) : null}
                                {isFarming ? (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      icon="sprout"
                                      onClick={() => setFarmingPreset({ accountId: account.id, itemId: ov.itemId })}
                                      aria-label={`Catat farming ${displayName} di ${account.name}`}
                                    />
                                    {unreservedUnits > 0 ? (
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        icon="transfer"
                                        onClick={() => setTransferPreset({ fromAccountId: account.id, itemId: ov.itemId })}
                                        aria-label={`Transfer ${displayName} dari ${account.name}`}
                                      />
                                    ) : null}
                                  </>
                                ) : null}
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  icon="sliders"
                                  onClick={() => setCorrectionPreset({ accountId: account.id, itemId: ov.itemId })}
                                  aria-label={`Koreksi stok ${displayName} di ${account.name}`}
                                />
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>

                    <div className="btn-group">
                      <Button
                        size="sm"
                        variant="soft"
                        icon="sprout"
                        onClick={() => setFarmingPreset({ itemId: ov.itemId })}
                      >
                        + Farming
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon="transfer"
                        onClick={() => setTransferPreset({ itemId: ov.itemId })}
                      >
                        Transfer
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {farmingPreset ? (
        <FarmingModal
          onClose={() => setFarmingPreset(null)}
          initialAccountId={farmingPreset.accountId ?? null}
          initialItemId={farmingPreset.itemId ?? null}
        />
      ) : null}
      {transferPreset ? (
        <TransferModal
          onClose={() => setTransferPreset(null)}
          initialFromAccountId={transferPreset.fromAccountId ?? null}
          initialItemId={transferPreset.itemId ?? null}
        />
      ) : null}
      {claimGiftPreset ? (
        <ClaimGiftModal
          onClose={() => setClaimGiftPreset(null)}
          initialAccountId={claimGiftPreset.accountId}
          initialItemId={claimGiftPreset.itemId ?? null}
        />
      ) : null}
      {markGiftPreset ? (
        <MarkGiftPendingModal
          onClose={() => setMarkGiftPreset(null)}
          initialAccountId={markGiftPreset.accountId}
          initialItemId={markGiftPreset.itemId}
        />
      ) : null}
      {correctionPreset ? (
        <CorrectionModal
          onClose={() => setCorrectionPreset(null)}
          initialAccountId={correctionPreset.accountId ?? null}
          initialItemId={correctionPreset.itemId ?? null}
        />
      ) : null}
    </div>
  );
}
