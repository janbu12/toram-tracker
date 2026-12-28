import { lazy, Suspense, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  buildAccountOverviews,
  buildPaidRevenueSeries,
  buildRevenueByItem,
  effectiveStackSize,
  formatNumber,
  formatQty,
  formatSpina,
  formatWibDateWithWeekday,
  formatWibTime,
  giftDayKey,
  itemDisplayName,
  ORDER_STATUS_LABELS,
  sortOrdersByPriority,
  wibDateKey,
} from '@toram/core';
import type { OrderStatus, RevenuePeriod, StockTarget } from '@toram/core';
import { Icon } from '../components/Icons.js';
import { ItemAvatar } from '../components/ItemPicker.js';
import { OrderCard } from '../components/OrderCard.js';
import { SuggestionBox } from '../components/SuggestionBox.js';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  PageHeader,
  ProgressBar,
  domainErrorText,
} from '../components/ui.js';
import { FarmingModal, TransferModal, DeliveryModal } from '../components/modals/RecordModals.js';
import { StockTargetModal, OrderFormModal } from '../components/modals/EntityModals.js';
import { useAppStore } from '../store/appStore.js';

const DashboardCharts = lazy(() =>
  import('../components/DashboardCharts.js').then((module) => ({ default: module.DashboardCharts })),
);
const RevenueTrendChart = lazy(() =>
  import('../components/DashboardCharts.js').then((module) => ({ default: module.RevenueTrendChart })),
);

export function HomePage() {
  const navigate = useNavigate();

  const now = useAppStore((s) => s.now);
  const accounts = useAppStore((s) => s.accounts);
  const orders = useAppStore((s) => s.orders);
  const allocations = useAppStore((s) => s.allocations);
  const items = useAppStore((s) => s.items);
  const language = useAppStore((s) => s.settings.language);
  const customers = useAppStore((s) => s.customers);
  const stockTargets = useAppStore((s) => s.stockTargets);
  const gameSettings = useAppStore((s) => s.gameSettings);
  const derived = useAppStore((s) => s.derived);
  const applySuggestedAllocations = useAppStore((s) => s.applySuggestedAllocations);
  const deleteStockTarget = useAppStore((s) => s.deleteStockTarget);
  const toast = useAppStore((s) => s.toast);

  const [farmingPreset, setFarmingPreset] = useState<{ itemId?: number | null; orderId?: string | null } | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [deliveryOrderId, setDeliveryOrderId] = useState<string | null>(null);
  const [orderFormOpen, setOrderFormOpen] = useState(false);
  const [targetModal, setTargetModal] = useState<{ target: StockTarget | null } | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [applyingOrderId, setApplyingOrderId] = useState<string | null>(null);
  const [revenuePeriod, setRevenuePeriod] = useState<RevenuePeriod>('week');

  const activeOrders = useMemo(
    () =>
      sortOrdersByPriority(
        orders.filter(
          (order) => !order.cancelledAt && (derived.orders.get(order.id)?.remainingUnits ?? order.quantityUnits) > 0,
        ),
      ),
    [orders, derived],
  );

  /* Statistik ringkas untuk hero */
  const readyCount = activeOrders.filter((order) => derived.orders.get(order.id)?.status === 'siap_kirim').length;

  const todayKey = giftDayKey(now, gameSettings.giftResetTime);
  // "Kirim hari ini" memakai hari kalender WIB; "hari gift" yang berganti pukul
  // reset hanya dipakai untuk kuota gift.
  const calendarDayKey = wibDateKey(now);
  const todayDeliveries = useMemo(() => {
    let sends = 0;
    let count = 0;
    for (const entry of derived.activeEntries) {
      if (entry.kind !== 'delivery') continue;
      const ts = Date.parse(entry.createdAt);
      if (Number.isNaN(ts) || wibDateKey(ts) !== calendarDayKey) continue;
      sends += entry.sends;
      count += 1;
    }
    return { sends, count };
  }, [derived.activeEntries, calendarDayKey]);

  const revenueToday = useMemo(
    () => buildPaidRevenueSeries(orders, now, 'week').at(-1)?.value ?? 0,
    [orders, now],
  );
  const revenuePoints = useMemo(
    () => buildPaidRevenueSeries(orders, now, revenuePeriod),
    [orders, now, revenuePeriod],
  );
  const revenuePeriodTotal = revenuePoints.reduce((sum, point) => sum + point.value, 0);
  const revenuePeriodLabel = revenuePeriod === 'week' ? '1 minggu' : revenuePeriod === 'month' ? '1 bulan' : '1 tahun';
  const revenueByItem = useMemo(
    () => buildRevenueByItem(orders, items, now, revenuePeriod, language),
    [orders, items, now, revenuePeriod, language],
  );
  const orderStatuses = useMemo(() => {
    const orderStatusOrder: OrderStatus[] = ['antre', 'farming', 'siap_kirim', 'sebagian_terkirim', 'selesai'];
    const counts = new Map<OrderStatus, number>();
    for (const order of orders) {
      if (order.cancelledAt) continue;
      const status = derived.orders.get(order.id)?.status;
      if (status) counts.set(status, (counts.get(status) ?? 0) + 1);
    }
    return orderStatusOrder
      .map((key) => ({ key, name: ORDER_STATUS_LABELS[key], value: counts.get(key) ?? 0 }))
      .filter((row) => row.value > 0);
  }, [orders, derived]);

  const farmingAccounts = useMemo(() => accounts.filter((a) => a.role === 'farming' && !a.archivedAt), [accounts]);
  const noTicketQuota = farmingAccounts
    .map((account) => derived.quotas.get(account.id))
    .filter((quota): quota is NonNullable<typeof quota> => Boolean(quota && !quota.unlimited));
  const ticketCount = farmingAccounts.length - noTicketQuota.length;
  const quotaRemaining = noTicketQuota.reduce((sum, quota) => sum + quota.remaining, 0);
  const quotaLimit = noTicketQuota.reduce((sum, quota) => sum + quota.limit, 0);
  const quotaUsed = noTicketQuota.reduce((sum, quota) => sum + quota.used, 0);

  let quotaValue = '—';
  let quotaSub = 'Belum ada akun farming';
  if (farmingAccounts.length > 0) {
    if (noTicketQuota.length === 0) {
      quotaValue = 'Tanpa batas';
      quotaSub = `Semua ${ticketCount} akun farming bertiket`;
    } else {
      quotaValue = formatNumber(quotaRemaining, { integer: true });
      quotaSub = `${quotaUsed}/${quotaLimit} terpakai${ticketCount > 0 ? ` · ${ticketCount} akun bertiket` : ''}`;
    }
  }

  const visibleOrders = activeOrders.slice(0, 4);

  const stockHighlight = useMemo(() => {
    const overviews = buildAccountOverviews(
      accounts.filter((a) => !a.archivedAt),
      items,
      derived,
    );
    let storageTypes = 0;
    let pendingGiftSends = 0;
    let pendingGiftTypes = 0;
    for (const ov of overviews) {
      for (const stock of ov.stocks) {
        if (stock.stockUnits > 0) storageTypes += 1;
        if (stock.pendingGiftUnits > 0) {
          pendingGiftTypes += 1;
          pendingGiftSends += stock.pendingGiftSends;
        }
      }
    }
    return { storageTypes, pendingGiftSends, pendingGiftTypes };
  }, [accounts, items, derived]);

  async function applySuggestion(orderId: string) {
    setApplyingOrderId(orderId);
    const result = await applySuggestedAllocations(orderId);
    setApplyingOrderId(null);
    if (!result.ok) toast(domainErrorText(result.errors), 'error');
  }

  async function confirmDeleteTarget() {
    if (!deleteTargetId) return;
    setDeleting(true);
    const result = await deleteStockTarget(deleteTargetId);
    setDeleting(false);
    setDeleteTargetId(null);
    if (!result.ok) toast(domainErrorText(result.errors), 'error');
  }

  const deleteTarget = deleteTargetId ? stockTargets.find((t) => t.id === deleteTargetId) ?? null : null;
  const deleteTargetItem = deleteTarget ? items.find((i) => i.id === deleteTarget.itemId) ?? null : null;

  return (
    <div className="page">
      <PageHeader
        title="Beranda"
        subtitle="Sekali lihat: target hari ini, stok, pengiriman, dan sisa kuota gift."
        actions={
          <>
            <Button variant="primary" icon="sprout" onClick={() => setFarmingPreset({})} data-testid="home-farm">
              Catat Farming
            </Button>
            <Button variant="secondary" icon="transfer" onClick={() => setTransferOpen(true)} data-testid="home-transfer">
              Catat Transfer
            </Button>
            {customers.length > 0 ? (
              <Button variant="secondary" icon="plus" onClick={() => setOrderFormOpen(true)} data-testid="home-new-order">
                Buat Pesanan
              </Button>
            ) : (
              <Button variant="secondary" icon="userPlus" onClick={() => navigate('/customers')}>
                Tambah Pelanggan
              </Button>
            )}
          </>
        }
      />

      <section className="bento-hero" aria-label="Ringkasan hari ini">
        <div className="hero bento-hero-main">
          <div className="hero-top">
            <div>
              <div className="eyebrow">
                {formatWibDateWithWeekday(now)} · {formatWibTime(now)}
              </div>
              <h1>Ringkasan hari ini</h1>
              <p className="hero-sub">
                Hari gift {todayKey} · kuota gift reset pukul {gameSettings.giftResetTime} WIB
              </p>
            </div>
          </div>
          <div className="hero-stats hero-stats-4">
            <div className="hero-stat">
              <div className="k">Pesanan aktif</div>
              <div className="v numeric">{activeOrders.length}</div>
              <div className="s">{readyCount} siap kirim</div>
            </div>
            <div className="hero-stat">
              <div className="k">Kirim hari ini</div>
              <div className="v numeric">{formatNumber(todayDeliveries.sends, { integer: true })}×</div>
              <div className="s">{todayDeliveries.count} pengiriman</div>
            </div>
            <div className="hero-stat">
              <div className="k">Sisa kuota gift</div>
              <div className="v numeric">{quotaValue}</div>
              <div className="s">{quotaSub}</div>
            </div>
            <div className={`hero-stat${stockHighlight.pendingGiftSends > 0 ? ' is-gift' : ''}`}>
              <div className="k">Gift tertunda</div>
              <div className="v numeric">{formatNumber(stockHighlight.pendingGiftSends, { integer: true })}</div>
              <div className="s">
                {stockHighlight.pendingGiftSends > 0 ? `${stockHighlight.pendingGiftTypes} item menunggu` : 'Inbox bersih'}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="card revenue-card stack-sm" aria-labelledby="revenue-heading">
        <div className="row-between wrap gap-sm">
          <div>
            <h2 className="card-title" id="revenue-heading">
              <Icon name="coin" size={17} /> Pendapatan spina
            </h2>
            <div className="card-sub">Dihitung dari pesanan yang ditandai lunas, berdasarkan tanggal WIB.</div>
          </div>
          <div className="segmented revenue-periods" role="group" aria-label="Rentang grafik pendapatan">
            {([
              ['week', '1 minggu'],
              ['month', '1 bulan'],
              ['year', '1 tahun'],
            ] as const).map(([period, label]) => (
              <button
                type="button"
                key={period}
                className={revenuePeriod === period ? 'active' : ''}
                aria-pressed={revenuePeriod === period}
                onClick={() => setRevenuePeriod(period)}
                data-testid={`revenue-period-${period}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="revenue-summary">
          <div>
            <div className="small muted">Pendapatan hari ini</div>
            <div className="revenue-today numeric" data-testid="revenue-today">
              {formatSpina(revenueToday)}
            </div>
          </div>
          <div className="revenue-period-total">
            <span className="small muted">Total {revenuePeriodLabel}</span>
            <strong className="numeric">{formatSpina(revenuePeriodTotal)}</strong>
          </div>
        </div>
        <Suspense fallback={<div className="chart-loading">Memuat grafik pendapatan…</div>}>
          <RevenueTrendChart points={revenuePoints} />
        </Suspense>
        {revenuePeriodTotal === 0 ? (
          <div className="hint">Belum ada pesanan yang ditandai lunas pada rentang ini.</div>
        ) : null}
      </section>
      <Suspense fallback={<div className="chart-loading card">Memuat ringkasan grafik…</div>}>
        <DashboardCharts orderStatuses={orderStatuses} revenueByItem={revenueByItem} />
      </Suspense>

      <div className="bento-layout">
        <section className="stack bento-primary">
          <div className="section-head">
            <h2>Target hari ini</h2>
            {orders.length > 0 ? (
              <Link to="/orders" className="link-btn">
                Semua pesanan <Icon name="chevronRight" size={15} />
              </Link>
            ) : null}
          </div>

          {activeOrders.length === 0 ? (
            <EmptyState
              icon="users"
              title="Belum ada pelanggan"
              description={
                customers.length === 0
                  ? 'Tambahkan pelanggan lalu buat pesanan pertama. Pesanan aktif akan muncul di sini lengkap dengan saran pembagian untuk tiap akun farming.'
                  : 'Belum ada pesanan aktif. Buat pesanan baru untuk pelanggan, atau tetapkan target stok sendiri di samping.'
              }
              action={
                <div className="btn-group" style={{ justifyContent: 'center' }}>
                  {customers.length === 0 ? (
                    <Button variant="amber" icon="userPlus" onClick={() => navigate('/customers')}>
                      Tambah Pelanggan
                    </Button>
                  ) : (
                    <Button variant="amber" icon="plus" onClick={() => setOrderFormOpen(true)}>
                      Buat Pesanan
                    </Button>
                  )}
                  <Button variant="secondary" icon="sprout" onClick={() => setFarmingPreset({})}>
                    Catat Farming
                  </Button>
                </div>
              }
            />
          ) : (
            <div className="order-list">
              {visibleOrders.map((order) => {
                const savedAllocations = allocations.filter((allocation) => allocation.orderId === order.id);
                const item = items.find((candidate) => candidate.id === order.itemId) ?? null;
                const stack = effectiveStackSize(item, order);
                return (
                  <OrderCard
                    key={order.id}
                    order={order}
                    onDeliver={(o) => setDeliveryOrderId(o.id)}
                    extra={
                      <>
                        <SuggestionBox
                          order={order}
                          onApply={() => void applySuggestion(order.id)}
                          applying={applyingOrderId === order.id}
                        />
                        {savedAllocations.length > 0 ? (
                          <div className="hint">
                            Target tersimpan:{' '}
                            {savedAllocations
                              .map((allocation) => {
                                const account = accounts.find((a) => a.id === allocation.accountId);
                                return `${account?.name ?? 'Akun'} ${formatQty(allocation.targetUnits, stack)}`;
                              })
                              .join(' · ')}
                          </div>
                        ) : null}
                      </>
                    }
                  />
                );
              })}
              {activeOrders.length > visibleOrders.length ? (
                <Link to="/orders" className="btn btn-secondary btn-block">
                  Lihat semua {activeOrders.length} pesanan aktif <Icon name="arrowRight" size={16} />
                </Link>
              ) : null}
            </div>
          )}
        </section>

        <div className="stack bento-side">
          <section className="card stack-sm" aria-label="Ringkasan stok storage dan gift">
            <div className="row-between wrap gap-xs">
              <h2 className="card-title">
                <Icon name="accounts" size={17} /> Status stok akun
              </h2>
              <Link to="/stock" className="link-btn small">
                Lihat Stok <Icon name="chevronRight" size={14} />
              </Link>
            </div>
            <div className="stock-overview-pair">
              <div className="stock-overview-box is-storage">
                <span className="stock-pill-label">
                  <Icon name="package" size={12} /> Storage
                </span>
                <strong className="numeric">{stockHighlight.storageTypes}</strong>
                <span className="tiny muted">item siap pakai</span>
              </div>
              <div className={`stock-overview-box${stockHighlight.pendingGiftSends > 0 ? ' is-gift' : ''}`}>
                <span className="stock-pill-label">
                  <Icon name="gift" size={12} /> Gift tertunda
                </span>
                <strong className="numeric">{formatNumber(stockHighlight.pendingGiftSends, { integer: true })}</strong>
                <span className="tiny muted">kiriman menunggu</span>
              </div>
            </div>
          </section>

          <section className="stack-sm">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <h2>Target stok sendiri</h2>
              <Button size="sm" variant="soft" icon="plus" onClick={() => setTargetModal({ target: null })} data-testid="add-stock-target">
                Tambah
              </Button>
            </div>

            {stockTargets.length === 0 ? (
              <div className="empty" style={{ padding: '22px 16px' }}>
                <div className="empty-icon">
                  <Icon name="target" size={24} />
                </div>
                <h3>Belum ada target stok</h3>
                <p>
                  Tetapkan item yang ingin dikumpulkan. Progres dihitung otomatis dari catatan farming sejak target dibuat.
                </p>
                <Button size="sm" variant="soft" icon="plus" onClick={() => setTargetModal({ target: null })}>
                  Tambah target stok
                </Button>
              </div>
            ) : (
              <div className="card">
                {stockTargets.map((target) => {
                  const item = items.find((candidate) => candidate.id === target.itemId) ?? null;
                  const stack = item?.stackSize ?? null;
                  const displayName = item ? itemDisplayName(item, language) : `Item #${target.itemId}`;
                  const progress = derived.targetProgress.get(target.id) ?? 0;
                  const reached = progress >= target.targetUnits;
                  return (
                    <div className="target-line" key={target.id} data-testid="stock-target-row">
                      <ItemAvatar name={displayName} origin={item?.origin} />
                      <div className="grow stack-sm" style={{ gap: 6 }}>
                        <div className="row-between wrap gap-sm">
                          <span className="strong">{displayName}</span>
                          <span className="small muted numeric">
                            {formatQty(progress, stack)} / {formatQty(target.targetUnits, stack)}
                          </span>
                        </div>
                        <ProgressBar
                          thin
                          value={progress}
                          max={target.targetUnits}
                          tone={reached ? 'teal' : 'amber'}
                          label={`Progres target ${item ? displayName : 'stok'}`}
                        />
                        <div className="row-between wrap gap-sm">
                          <span className={`small ${reached ? 'strong' : 'muted'}`}>
                            {reached ? 'Target tercapai!' : target.note ? target.note : 'Terus farming item ini'}
                          </span>
                          <span className="row gap-xs">
                            <Button
                              size="sm"
                              variant="ghost"
                              icon="edit"
                              onClick={() => setTargetModal({ target })}
                              aria-label={`Ubah target ${item ? displayName : ''}`}
                            />
                            <Button
                              size="sm"
                              variant="ghost"
                              icon="trash"
                              onClick={() => setDeleteTargetId(target.id)}
                              aria-label={`Hapus target ${item ? displayName : ''}`}
                            />
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {farmingPreset ? (
        <FarmingModal
          onClose={() => setFarmingPreset(null)}
          initialItemId={farmingPreset.itemId ?? null}
          initialOrderId={farmingPreset.orderId ?? null}
        />
      ) : null}
      {transferOpen ? <TransferModal onClose={() => setTransferOpen(false)} /> : null}
      {deliveryOrderId ? <DeliveryModal orderId={deliveryOrderId} onClose={() => setDeliveryOrderId(null)} /> : null}
      {orderFormOpen ? <OrderFormModal onClose={() => setOrderFormOpen(false)} /> : null}
      {targetModal ? <StockTargetModal target={targetModal.target} onClose={() => setTargetModal(null)} /> : null}

      <ConfirmDialog
        open={deleteTargetId !== null}
        title="Hapus target stok?"
        message={
          <>
            Target <b>{deleteTargetItem ? itemDisplayName(deleteTargetItem, language) : 'stok'}</b> akan dihapus. Catatan
            farming dan stok tidak ikut terhapus.
          </>
        }
        confirmLabel="Hapus target"
        tone="danger"
        loading={deleting}
        onConfirm={() => void confirmDeleteTarget()}
        onClose={() => setDeleteTargetId(null)}
      />
    </div>
  );
}
