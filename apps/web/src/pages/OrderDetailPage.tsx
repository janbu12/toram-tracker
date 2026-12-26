import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  DELIVERY_METHOD_LABELS,
  effectiveStackSize,
  formatCustomerSummary,
  formatOrderSummary,
  formatQty,
  formatSpina,
  formatWibDateTime,
  getAvailableUnits,
  getOrderDerived,
  getStockInfo,
  itemDisplayName,
  stkToUnits,
} from '@toram/core';
import type { Account, LedgerEntry, Order, SummaryOrder } from '@toram/core';
import { Icon } from '../components/Icons.js';
import { ItemAvatar } from '../components/ItemPicker.js';
import { LedgerRow } from '../components/LedgerRow.js';
import { SuggestionBox } from '../components/SuggestionBox.js';
import {
  Badge,
  Button,
  ConfirmDialog,
  DueBadge,
  EmptyState,
  FormError,
  PageHeader,
  ProgressBar,
  StatusBadge,
  domainErrorText,
} from '../components/ui.js';
import { OrderFormModal } from '../components/modals/EntityModals.js';
import { DeliveryModal, FarmingModal } from '../components/modals/RecordModals.js';
import { copyText } from '../lib/clipboard.js';
import { describeLedgerEntry } from '../lib/ledgerView.js';
import { useAppStore } from '../store/appStore.js';

function parseDecimal(value: string): number | null {
  const normalized = value.trim().replace(',', '.');
  if (!normalized) return null;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

function formatStkInput(stk: number): string {
  return String(Number(stk.toFixed(6)));
}

interface AllocationRow {
  accountId: string;
  account: Account | null;
}

export function OrderDetailPage() {
  const { orderId = '' } = useParams();
  const now = useAppStore((s) => s.now);
  const accounts = useAppStore((s) => s.accounts);
  const customers = useAppStore((s) => s.customers);
  const orders = useAppStore((s) => s.orders);
  const allocations = useAppStore((s) => s.allocations);
  const ledger = useAppStore((s) => s.ledger);
  const items = useAppStore((s) => s.items);
  const language = useAppStore((s) => s.settings.language);
  const derived = useAppStore((s) => s.derived);
  const setOrderAllocations = useAppStore((s) => s.setOrderAllocations);
  const applySuggestedAllocations = useAppStore((s) => s.applySuggestedAllocations);
  const markOrderPaid = useAppStore((s) => s.markOrderPaid);
  const cancelOrder = useAppStore((s) => s.cancelOrder);
  const reverseEntry = useAppStore((s) => s.reverseEntry);
  const toast = useAppStore((s) => s.toast);

  const order: Order | null = useMemo(() => orders.find((o) => o.id === orderId) ?? null, [orders, orderId]);
  const item = order ? items.find((candidate) => candidate.id === order.itemId) ?? null : null;
  const stack = effectiveStackSize(item, order);
  const info = order ? derived.orders.get(order.id) ?? getOrderDerived(derived, order.id) : null;
  const customer = order ? customers.find((c) => c.id === order.customerId) ?? null : null;

  const [editOpen, setEditOpen] = useState(false);
  const [deliveryPreset, setDeliveryPreset] = useState<{ accountId: string | null } | null>(null);
  const [farmingOpen, setFarmingOpen] = useState(false);
  const [payLoading, setPayLoading] = useState(false);
  const [copyingOrder, setCopyingOrder] = useState(false);
  const [copyingCustomer, setCopyingCustomer] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [undoTarget, setUndoTarget] = useState<LedgerEntry | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [applyingSuggestion, setApplyingSuggestion] = useState(false);
  const [savingAlloc, setSavingAlloc] = useState(false);
  const [clearingAlloc, setClearingAlloc] = useState(false);
  const [allocError, setAllocError] = useState<string | null>(null);

  /* Alokasi tersimpan untuk pesanan ini */
  const savedAllocations = useMemo(
    () => allocations.filter((allocation) => allocation.orderId === orderId),
    [allocations, orderId],
  );
  const allocSignature = useMemo(
    () =>
      savedAllocations
        .map((allocation) => `${allocation.accountId}:${allocation.targetUnits}`)
        .sort()
        .join('|'),
    [savedAllocations],
  );
  const syncKey = `${orderId}|${stack ?? 'none'}|${allocSignature}`;

  /** Nilai input alokasi sesuai data tersimpan. */
  const serverDraft = useMemo(() => {
    const next: Record<string, string> = {};
    if (stack === null) return next;
    for (const allocation of savedAllocations) {
      next[allocation.accountId] = formatStkInput(allocation.targetUnits / stack);
    }
    return next;
  }, [savedAllocations, stack]);

  // Draf edit hanya berlaku selama data tersimpan belum berubah; begitu
  // alokasi tersimpan berubah (mis. saran diterapkan), input kembali sinkron.
  const [draftEdit, setDraftEdit] = useState<{ key: string; values: Record<string, string> } | null>(null);
  const draftValues = draftEdit && draftEdit.key === syncKey ? draftEdit.values : serverDraft;
  const allocDirty =
    draftEdit !== null &&
    draftEdit.key === syncKey &&
    Object.keys({ ...serverDraft, ...draftValues }).some((key) => (serverDraft[key] ?? '') !== (draftValues[key] ?? ''));

  /* Baris akun untuk editor alokasi: semua akun farming aktif + akun yang masih punya alokasi tersimpan. */
  const allocRows = useMemo<AllocationRow[]>(() => {
    const map = new Map<string, Account | null>();
    for (const account of accounts) {
      if (account.role === 'farming' && !account.archivedAt) map.set(account.id, account);
    }
    for (const allocation of savedAllocations) {
      if (map.has(allocation.accountId)) continue;
      map.set(allocation.accountId, accounts.find((account) => account.id === allocation.accountId) ?? null);
    }
    return [...map.entries()].map(([accountId, account]) => ({ accountId, account }));
  }, [accounts, savedAllocations]);

  /* Hitung total alokasi dari draf input */
  const parsedDraft = useMemo(() => {
    const unitsByAccount: Record<string, number> = {};
    let totalUnits = 0;
    let invalid: string | null = null;
    if (stack !== null) {
      for (const row of allocRows) {
        const raw = (draftValues[row.accountId] ?? '').trim();
        if (raw === '') {
          unitsByAccount[row.accountId] = 0;
          continue;
        }
        const stk = parseDecimal(raw);
        if (stk === null || stk < 0) {
          invalid = `Target untuk ${row.account?.name ?? 'akun'} harus berupa angka 0 atau lebih.`;
          break;
        }
        const units = stkToUnits(stk, stack);
        if (stk > 0 && units < 1) {
          invalid = `Target untuk ${row.account?.name ?? 'akun'} terlalu kecil; minimal 1 item.`;
          break;
        }
        unitsByAccount[row.accountId] = units;
        totalUnits += units;
      }
    }
    return { unitsByAccount, totalUnits, invalid };
  }, [allocRows, draftValues, stack]);

  /* Ringkasan semua pesanan untuk salinan per pelanggan */
  const summaryOrders = useMemo<SummaryOrder[]>(() => {
    const list: SummaryOrder[] = [];
    for (const candidate of orders) {
      const candidateItem = items.find((it) => it.id === candidate.itemId);
      if (!candidateItem) continue;
      const candidateInfo = derived.orders.get(candidate.id) ?? getOrderDerived(derived, candidate.id);
      list.push({
        order: candidate,
        derived: {
          deliveredUnits: candidateInfo.deliveredUnits,
          remainingUnits: candidateInfo.remainingUnits,
          status: candidateInfo.status,
        },
        item: {
          id: candidateItem.id,
          name: itemDisplayName(candidateItem, language),
          stackSize: effectiveStackSize(candidateItem, candidate),
        },
      });
    }
    return list;
  }, [orders, items, derived, language]);

  /* Riwayat transaksi pesanan ini, terbaru lebih dulu */
  const orderEntries = useMemo(
    () =>
      ledger
        .filter((entry) => entry.orderId === orderId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)),
    [ledger, orderId],
  );

  /* Akun dengan stok yang bisa dikirim untuk pesanan ini */
  const availability = useMemo(() => {
    if (!order) return [];
    return accounts
      .filter((account) => !account.archivedAt)
      .map((account) => {
        const stockInfo = getStockInfo(derived, account.id, order.itemId);
        return {
          account,
          available: getAvailableUnits(derived, account.id, order.itemId, order.id),
          reservedHere: stockInfo.reservedByOrder[order.id] ?? 0,
          stockUnits: stockInfo.stockUnits,
        };
      })
      .sort(
        (a, b) =>
          Number(b.available > 0) - Number(a.available > 0) ||
          b.available - a.available ||
          a.account.name.localeCompare(b.account.name, 'id'),
      );
  }, [accounts, derived, order]);

  if (!order || !info) {
    return (
      <div className="page">
        <PageHeader title="Detail Pesanan" back={{ to: '/orders', label: 'Semua pesanan' }} />
        <EmptyState
          icon="orders"
          title="Pesanan tidak ditemukan"
          description="Pesanan ini mungkin sudah tidak ada di perangkat ini. Kembali ke daftar pesanan untuk melihat pesanan lainnya."
          action={
            <Link to="/orders" className="btn btn-primary">
              Kembali ke daftar pesanan
            </Link>
          }
        />
      </div>
    );
  }

  const itemName = item ? itemDisplayName(item, language) : `Item #${order.itemId}`;
  const customerName = customer?.nameIGN ?? 'Pelanggan tidak ditemukan';
  const cancelled = Boolean(order.cancelledAt);
  const remaining = info.remainingUnits;
  const closed = cancelled || remaining <= 0;
  const canCancel = !cancelled && info.deliveredUnits === 0;
  const availableAccounts = availability.filter((entry) => entry.available > 0);

  function updateDraft(accountId: string, value: string) {
    setDraftEdit({ key: syncKey, values: { ...draftValues, [accountId]: value } });
    setAllocError(null);
  }

  async function saveAllocations() {
    if (!order || stack === null || !info) return;
    setAllocError(null);
    if (parsedDraft.invalid) {
      setAllocError(parsedDraft.invalid);
      return;
    }
    if (parsedDraft.totalUnits > info.remainingUnits) {
      setAllocError(
        `Total alokasi (${formatQty(parsedDraft.totalUnits, stack)}) melebihi sisa pesanan (${formatQty(info.remainingUnits, stack)}).`,
      );
      return;
    }
    setSavingAlloc(true);
    const targets = allocRows
      .map((row) => ({ accountId: row.accountId, targetUnits: parsedDraft.unitsByAccount[row.accountId] ?? 0 }))
      .filter((target) => target.targetUnits > 0);
    const result = await setOrderAllocations(order.id, targets);
    setSavingAlloc(false);
    if (!result.ok) {
      setAllocError(domainErrorText(result.errors));
      return;
    }
    setDraftEdit(null);
    toast(
      targets.length > 0
        ? `Alokasi pesanan disimpan: ${formatQty(parsedDraft.totalUnits, stack)} dibagi ke ${targets.length} akun.`
        : 'Alokasi pesanan dikosongkan; seluruh stok kembali bebas.',
      'success',
    );
  }

  async function clearAllocations() {
    if (!order) return;
    setAllocError(null);
    setClearingAlloc(true);
    const result = await setOrderAllocations(order.id, []);
    setClearingAlloc(false);
    if (!result.ok) {
      setAllocError(domainErrorText(result.errors));
      return;
    }
    setDraftEdit(null);
    toast('Alokasi pesanan dikosongkan; seluruh stok kembali bebas.', 'success');
  }

  async function applySuggestion() {
    if (!order) return;
    setAllocError(null);
    setApplyingSuggestion(true);
    const result = await applySuggestedAllocations(order.id);
    setApplyingSuggestion(false);
    if (!result.ok) {
      setAllocError(domainErrorText(result.errors));
      return;
    }
    setDraftEdit(null);
  }

  async function togglePaid() {
    if (!order) return;
    setPayLoading(true);
    const result = await markOrderPaid(order.id, !order.paidAt);
    setPayLoading(false);
    if (!result.ok) toast(domainErrorText(result.errors), 'error');
  }

  async function confirmCancel() {
    if (!order) return;
    setCancelling(true);
    const result = await cancelOrder(order.id);
    setCancelling(false);
    setCancelOpen(false);
    if (!result.ok) toast(domainErrorText(result.errors), 'error');
  }

  async function confirmUndo() {
    if (!undoTarget) return;
    setUndoing(true);
    const result = await reverseEntry(undoTarget.id);
    setUndoing(false);
    setUndoTarget(null);
    if (!result.ok) toast(domainErrorText(result.errors), 'error');
  }

  async function copyOrderSummary() {
    if (!order || !info) return;
    setCopyingOrder(true);
    const text = formatOrderSummary(
      order,
      { deliveredUnits: info.deliveredUnits, remainingUnits: info.remainingUnits, status: info.status },
      { id: order.itemId, name: itemName, stackSize: stack },
      customer,
    );
    const ok = await copyText(text);
    setCopyingOrder(false);
    toast(
      ok ? 'Ringkasan pesanan disalin — siap ditempel ke chat.' : 'Gagal menyalin ke papan klip. Coba lagi dari peramban lain.',
      ok ? 'success' : 'error',
    );
  }

  async function copyCustomerSummary() {
    if (!customer) return;
    setCopyingCustomer(true);
    const ok = await copyText(formatCustomerSummary(customer, summaryOrders));
    setCopyingCustomer(false);
    toast(
      ok
        ? `Ringkasan pelanggan ${customer.nameIGN} disalin — siap ditempel ke chat.`
        : 'Gagal menyalin ke papan klip. Coba lagi dari peramban lain.',
      ok ? 'success' : 'error',
    );
  }

  const undoTargetView = undoTarget
    ? describeLedgerEntry(undoTarget, { items, accounts, orders, customers, ledger }, { showDate: true })
    : null;

  const totalAlloc = parsedDraft.totalUnits;
  const overAllocated = stack !== null && totalAlloc > remaining;

  return (
    <div className="page" data-testid="order-detail" data-order-id={order.id}>
      <PageHeader
        back={{ to: '/orders', label: 'Semua pesanan' }}
        title={itemName}
        subtitle={
          <>
            Pesanan <b>{customerName}</b> · dibuat {formatWibDateTime(order.createdAt)}
          </>
        }
        actions={
          <Button
            variant="secondary"
            icon="edit"
            onClick={() => setEditOpen(true)}
            disabled={cancelled}
            data-testid="order-edit"
          >
            Ubah Pesanan
          </Button>
        }
      />

      <div className="detail-grid">
        <div className="stack">
          {/* ------------------------------------------------------ */}
          {/* Ringkasan pesanan                                       */}
          {/* ------------------------------------------------------ */}
          <section className="card stack" aria-label="Ringkasan pesanan">
            <div className="row-between wrap gap-sm">
              <div className="row gap-sm grow" style={{ minWidth: 0 }}>
                <ItemAvatar name={itemName} origin={item?.origin} size={42} />
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="row wrap gap-sm">
                    <h2 style={{ fontSize: 18, fontWeight: 740 }} className="wrap-anywhere">
                      {itemName}
                    </h2>
                    <StatusBadge status={info.status} />
                    {order.paidAt ? (
                      <Badge tone="teal">
                        <Icon name="coin" size={12} /> Lunas
                      </Badge>
                    ) : (
                      <Badge tone="slate">Belum lunas</Badge>
                    )}
                  </div>
                  <div className="small muted">
                    {customerName} · {DELIVERY_METHOD_LABELS[order.deliveryMethod]} · {formatSpina(order.price)}
                  </div>
                </div>
              </div>
              {!cancelled ? <DueBadge dueDate={order.dueDate} now={now} /> : <Badge tone="red">Dibatalkan</Badge>}
            </div>

            {cancelled && order.cancelledAt ? (
              <div className="form-warn" role="status">
                <Icon name="alert" size={17} style={{ flex: 'none', marginTop: 1 }} />
                <span>
                  Pesanan dibatalkan pada <b>{formatWibDateTime(order.cancelledAt)}</b>. Riwayat dan pengiriman yang sudah
                  tercatat tetap tersimpan; stok yang sempat dialokasikan kembali bebas.
                </span>
              </div>
            ) : null}

            <div className="tile-grid three">
              <div className="stat-tile" data-testid="order-stat-ordered">
                <div className="label">Jumlah pesanan</div>
                <div className="value">{formatQty(order.quantityUnits, stack)}</div>
                <div className="hint">{order.quantityUnits.toLocaleString('id-ID')} item</div>
              </div>
              <div className="stat-tile" data-testid="order-stat-delivered">
                <div className="label">Sudah terkirim</div>
                <div className="value">{formatQty(info.deliveredUnits, stack)}</div>
                <div className="hint">
                  {order.quantityUnits > 0 ? `${Math.round((info.deliveredUnits / order.quantityUnits) * 100)}% dari pesanan` : '—'}
                </div>
              </div>
              <div className="stat-tile" data-testid="order-stat-remaining">
                <div className="label">Sisa pesanan</div>
                <div className="value">{formatQty(remaining, stack)}</div>
                <div className="hint">
                  {cancelled ? 'Pesanan dibatalkan' : remaining <= 0 ? 'Semua jumlah sudah terkirim' : 'Belum terkirim'}
                </div>
              </div>
            </div>

            <div>
              <ProgressBar
                value={info.deliveredUnits}
                max={order.quantityUnits}
                tone={cancelled ? 'red' : info.status === 'selesai' ? 'teal' : 'teal'}
                label={`Progres pengiriman ${itemName}`}
              />
              <div className="progress-labels">
                <span>
                  Terkirim {formatQty(info.deliveredUnits, stack)} dari {formatQty(order.quantityUnits, stack)}
                </span>
                <span>{Math.round(order.quantityUnits > 0 ? (info.deliveredUnits / order.quantityUnits) * 100 : 0)}%</span>
              </div>
            </div>

            <div className="kv-list">
              <div className="kv">
                <span className="k">Pelanggan</span>
                <span className="v">{customerName}</span>
              </div>
              <div className="kv">
                <span className="k">Jalur kirim</span>
                <span className="v">{DELIVERY_METHOD_LABELS[order.deliveryMethod]}</span>
              </div>
              <div className="kv">
                <span className="k">Harga total</span>
                <span className="v">{formatSpina(order.price)}</span>
              </div>
              <div className="kv">
                <span className="k">Tenggat</span>
                <span className="v">{order.dueDate}</span>
              </div>
              <div className="kv">
                <span className="k">Pembayaran</span>
                <span className="v">
                  {order.paidAt ? `Lunas ${formatWibDateTime(order.paidAt)}` : 'Belum ditandai lunas'}
                </span>
              </div>
              {order.notes ? (
                <div className="kv">
                  <span className="k">Catatan</span>
                  <span className="v">{order.notes}</span>
                </div>
              ) : null}
            </div>

            <div className="btn-group">
              {!closed ? (
                <Button
                  variant="primary"
                  icon="send"
                  onClick={() => setDeliveryPreset({ accountId: null })}
                  data-testid="order-deliver"
                >
                  Catat Kirim
                </Button>
              ) : null}
              {!cancelled ? (
                <Button
                  variant={order.paidAt ? 'secondary' : 'soft'}
                  icon="coin"
                  onClick={() => void togglePaid()}
                  loading={payLoading}
                  data-testid="order-mark-paid"
                >
                  {order.paidAt ? 'Batalkan Tanda Lunas' : 'Tandai Lunas'}
                </Button>
              ) : null}
              <Button
                variant="secondary"
                icon={copyingOrder ? 'check' : 'copy'}
                onClick={() => void copyOrderSummary()}
                loading={copyingOrder}
                data-testid="order-copy"
              >
                Salin Ringkasan
              </Button>
              {canCancel ? (
                <Button
                  variant="danger-soft"
                  icon="x"
                  onClick={() => setCancelOpen(true)}
                  data-testid="order-cancel"
                >
                  Batalkan Pesanan
                </Button>
              ) : null}
            </div>
            {!canCancel && !cancelled && info.deliveredUnits > 0 ? (
              <div className="hint">
                Pesanan yang sudah ada pengirimannya tidak bisa dibatalkan. Batalkan pengiriman satu per satu dari histori
                bila terjadi kesalahan input, atau ubah jumlah pesanan.
              </div>
            ) : null}
          </section>

          {/* ------------------------------------------------------ */}
          {/* Alokasi ke akun farming                                 */}
          {/* ------------------------------------------------------ */}
          {!closed ? (
            <section className="card stack" aria-label="Alokasi pesanan" data-testid="order-allocation">
              <div className="section-head" style={{ marginBottom: 0 }}>
                <h2>Alokasi ke akun farming</h2>
                <span className="small muted">
                  Tersimpan: {formatQty(info.reservedTotalUnits, stack)}
                </span>
              </div>
              <div className="hint">
                Tetapkan berapa stk yang dikerjakan tiap akun untuk pesanan ini. Stok yang dialokasikan ke pesanan ini tidak
                bisa dipakai pesanan lain, dan hanya stok bebas atau stok pesanan ini yang bisa dikirim.
              </div>

              <SuggestionBox
                order={order}
                onApply={() => void applySuggestion()}
                applying={applyingSuggestion}
              />

              {allocRows.length === 0 ? (
                <div className="form-info">
                  <Icon name="info" size={17} style={{ flex: 'none', marginTop: 1 }} />
                  <span>
                    Belum ada akun farming aktif. Tambahkan akun farming di halaman{' '}
                    <Link to="/accounts">Akun</Link> agar sisa pesanan bisa dibagi ke tiap akun.
                  </span>
                </div>
              ) : (
                <>
                  <div>
                    {allocRows.map(({ accountId, account }) => {
                      const stockInfo = getStockInfo(derived, accountId, order.itemId);
                      const reservedHere = stockInfo.reservedByOrder[order.id] ?? 0;
                      const deliveredHere = info.deliveredByAccount[accountId] ?? 0;
                      const progressHere = info.progressByAccount[accountId] ?? 0;
                      const label = account?.name ?? 'Akun tidak ditemukan';
                      const inactive = Boolean(account?.archivedAt) || (account !== null && account.role !== 'farming');
                      return (
                        <div className="alloc-row" key={accountId} data-testid="alloc-row" data-account-id={accountId}>
                          <div className="grow" style={{ minWidth: 0 }}>
                            <div className="row wrap gap-sm">
                              <span className="strong">{label}</span>
                              {account ? (
                                <Badge tone={account.role === 'farming' ? 'teal' : 'violet'}>
                                  {account.role === 'farming' ? 'Farming' : 'Gudang'}
                                </Badge>
                              ) : null}
                              {account?.archivedAt ? <Badge tone="slate">Diarsipkan</Badge> : null}
                              {inactive ? <span className="tiny muted">tidak menerima alokasi baru</span> : null}
                            </div>
                            <div className="small muted">
                              Stok {formatQty(stockInfo.stockUnits, stack)} · terkirim {formatQty(deliveredHere, stack)} ·
                              terkunci di pesanan ini {formatQty(reservedHere, stack)} · progres{' '}
                              {formatQty(progressHere, stack)}
                            </div>
                          </div>
                          <div className="input-suffix" style={{ width: 132, flex: 'none' }}>
                            <input
                              className="input input-sm"
                              type="number"
                              inputMode="decimal"
                              step="any"
                              min={0}
                              value={draftValues[accountId] ?? ''}
                              onChange={(event) => updateDraft(accountId, event.target.value)}
                              disabled={stack === null}
                              placeholder="0"
                              aria-label={`Target alokasi ${label}`}
                              data-testid={`alloc-input-${accountId}`}
                            />
                            <span className="suffix">stk</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="row-between wrap gap-sm small">
                    <span>
                      Total target <b>{stack !== null ? formatQty(totalAlloc, stack) : '—'}</b> dari sisa pesanan{' '}
                      <b>{formatQty(remaining, stack)}</b>
                    </span>
                    {stack !== null && totalAlloc > 0 ? (
                      <span className={overAllocated ? 'strong' : 'muted'}>
                        {overAllocated
                          ? `Kelebihan ${formatQty(totalAlloc - remaining, stack)}`
                          : `Sisa belum dialokasikan ${formatQty(remaining - totalAlloc, stack)}`}
                      </span>
                    ) : null}
                  </div>

                  {overAllocated && stack !== null ? (
                    <div className="form-warn" role="alert">
                      <Icon name="alert" size={17} style={{ flex: 'none', marginTop: 1 }} />
                      <span>
                        Total alokasi melebihi sisa pesanan sebanyak {formatQty(totalAlloc - remaining, stack)}. Kurangi target
                        sebelum menyimpan.
                      </span>
                    </div>
                  ) : null}

                  <FormError message={allocError} />

                  <div className="btn-group">
                    <Button
                      variant="primary"
                      icon="check"
                      onClick={() => void saveAllocations()}
                      loading={savingAlloc}
                      disabled={!allocDirty || Boolean(parsedDraft.invalid) || overAllocated || stack === null}
                      data-testid="alloc-save"
                    >
                      Simpan Alokasi
                    </Button>
                    <Button
                      variant="secondary"
                      icon="undo"
                      onClick={() => setDraftEdit(null)}
                      disabled={!allocDirty || savingAlloc || clearingAlloc}
                      data-testid="alloc-reset"
                    >
                      Urungkan Perubahan
                    </Button>
                    <Button
                      variant="ghost"
                      icon="trash"
                      onClick={() => void clearAllocations()}
                      loading={clearingAlloc}
                      disabled={savedAllocations.length === 0 || savingAlloc}
                      data-testid="alloc-clear"
                    >
                      Kosongkan Alokasi
                    </Button>
                  </div>
                </>
              )}
            </section>
          ) : savedAllocations.length > 0 && !cancelled ? (
            <div className="hint">
              Pesanan selesai — alokasi {formatQty(info.reservedTotalUnits, stack)} yang tersimpan sudah tidak mengunci stok.
            </div>
          ) : null}

          {/* ------------------------------------------------------ */}
          {/* Histori transaksi pesanan                               */}
          {/* ------------------------------------------------------ */}
          <section className="stack-sm" aria-label="Histori pesanan" data-testid="order-history">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <h2>Histori pesanan</h2>
              <span className="small muted">{orderEntries.length} catatan</span>
            </div>
            {orderEntries.length === 0 ? (
              <div className="card card-flat">
                <div className="small muted">
                  Belum ada transaksi untuk pesanan ini. Hasil farming yang dialokasikan ke pesanan ini, pengiriman, dan
                  pembatalannya akan tercatat di sini.
                </div>
              </div>
            ) : (
              <div className="list">
                {orderEntries.map((entry) => (
                  <LedgerRow
                    key={entry.id}
                    entry={entry}
                    showDate
                    onUndo={(target) => setUndoTarget(target)}
                    undoing={undoing && undoTarget?.id === entry.id}
                  />
                ))}
              </div>
            )}
          </section>
        </div>

        {/* -------------------------------------------------------- */}
        {/* Kolom kanan: ketersediaan pengirim & pelanggan            */}
        {/* -------------------------------------------------------- */}
        <div className="stack">
          <section className="card stack-sm" aria-label="Ketersediaan pengirim">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <h2>Stok siap kirim</h2>
              {!closed && availableAccounts.length > 0 ? (
                <Button
                  size="sm"
                  variant="primary"
                  icon="send"
                  onClick={() => setDeliveryPreset({ accountId: null })}
                  data-testid="order-deliver-side"
                >
                  Catat Kirim
                </Button>
              ) : null}
            </div>
            <div className="hint">
              Hanya stok bebas atau stok yang dialokasikan untuk pesanan ini yang bisa dikirim. Pengiriman lewat gift dari akun
              tanpa tiket memakai kuota gift harian.
            </div>

            {availableAccounts.length === 0 ? (
              <div className="stack-sm">
                <div className="small muted">
                  {cancelled
                    ? 'Pesanan sudah dibatalkan.'
                    : remaining <= 0
                      ? 'Semua jumlah pesanan sudah terkirim.'
                      : `Belum ada stok ${itemName} yang tersedia untuk pesanan ini. Catat farming dulu, atau alokasikan stok dari akun yang punya item ini.`}
                </div>
                {!closed ? (
                  <Button
                    size="sm"
                    variant="soft"
                    icon="sprout"
                    onClick={() => setFarmingOpen(true)}
                    data-testid="order-farm"
                  >
                    Catat Farming untuk Pesanan Ini
                  </Button>
                ) : null}
              </div>
            ) : (
              <div>
                {availableAccounts.map(({ account, available, reservedHere, stockUnits }) => (
                  <div className="stock-row" key={account.id} data-testid="order-availability-row" data-account-id={account.id}>
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="row wrap gap-sm">
                        <span className="strong">{account.name}</span>
                        <Badge tone={account.role === 'farming' ? 'teal' : 'violet'}>
                          {account.role === 'farming' ? 'Farming' : 'Gudang'}
                        </Badge>
                      </div>
                      <div className="small muted">
                        Tersedia <b>{formatQty(available, stack)}</b>
                        {reservedHere > 0 ? ` · khusus pesanan ini ${formatQty(reservedHere, stack)}` : ''} · stok{' '}
                        {formatQty(stockUnits, stack)}
                      </div>
                    </div>
                    {!closed ? (
                      <Button
                        size="sm"
                        variant="soft"
                        icon="send"
                        onClick={() => setDeliveryPreset({ accountId: account.id })}
                        data-testid={`order-deliver-${account.id}`}
                        aria-label={`Catat kirim dari ${account.name}`}
                      >
                        Catat Kirim
                      </Button>
                    ) : null}
                  </div>
                ))}
                {!closed ? (
                  <div className="row wrap gap-sm" style={{ marginTop: 8 }}>
                    <Button size="sm" variant="ghost" icon="sprout" onClick={() => setFarmingOpen(true)} data-testid="order-farm">
                      Catat Farming
                    </Button>
                    <Link to="/accounts" className="link-btn small">
                      Lihat stok semua akun <Icon name="chevronRight" size={13} />
                    </Link>
                  </div>
                ) : null}
              </div>
            )}
          </section>

          <section className="card stack-sm" aria-label="Informasi pelanggan">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <h2>Pelanggan</h2>
              <Link to="/customers" className="link-btn small">
                Semua pelanggan <Icon name="chevronRight" size={13} />
              </Link>
            </div>
            {customer ? (
              <>
                <div className="kv-list">
                  <div className="kv">
                    <span className="k">Nama IGN</span>
                    <span className="v">{customer.nameIGN}</span>
                  </div>
                  {customer.note ? (
                    <div className="kv">
                      <span className="k">Catatan</span>
                      <span className="v">{customer.note}</span>
                    </div>
                  ) : null}
                </div>
                <div className="small muted">
                  Pesanan pelanggan ini:{' '}
                  {summaryOrders.filter((entry) => entry.order.customerId === customer.id && entry.derived.status !== 'batal').length}{' '}
                  (tidak termasuk yang dibatalkan)
                </div>
                <Button
                  size="sm"
                  variant="soft"
                  icon={copyingCustomer ? 'check' : 'copy'}
                  onClick={() => void copyCustomerSummary()}
                  loading={copyingCustomer}
                  data-testid="order-copy-customer"
                >
                  Salin Ringkasan Pelanggan
                </Button>
              </>
            ) : (
              <div className="small muted">
                Data pelanggan tidak ditemukan di perangkat ini. Pesanan tetap bisa dicatat, tetapi ringkasan pelanggan tidak
                tersedia.
              </div>
            )}
          </section>
        </div>
      </div>

      {editOpen ? <OrderFormModal order={order} onClose={() => setEditOpen(false)} /> : null}
      {deliveryPreset ? (
        <DeliveryModal
          orderId={order.id}
          initialAccountId={deliveryPreset.accountId}
          onClose={() => setDeliveryPreset(null)}
        />
      ) : null}
      {farmingOpen ? (
        <FarmingModal
          initialItemId={order.itemId}
          initialOrderId={order.id}
          onClose={() => setFarmingOpen(false)}
        />
      ) : null}

      <ConfirmDialog
        open={cancelOpen}
        title="Batalkan pesanan?"
        message={
          <>
            Pesanan <b>{itemName}</b> untuk <b>{customerName}</b> akan dibatalkan. Pesanan tetap tersimpan di riwayat, alokasi
            stoknya dilepas kembali, dan tindakan ini tidak bisa diurungkan.
          </>
        }
        confirmLabel="Batalkan Pesanan"
        cancelLabel="Tidak Jadi"
        tone="danger"
        loading={cancelling}
        onConfirm={() => void confirmCancel()}
        onClose={() => setCancelOpen(false)}
      />

      <ConfirmDialog
        open={undoTarget !== null}
        title="Batalkan transaksi ini?"
        message={
          <>
            <b>{undoTargetView?.kindLabel ?? 'Transaksi'}</b> {undoTargetView?.itemName ? `untuk ${undoTargetView.itemName}` : ''}{' '}
            ({undoTargetView?.flow ?? ''}) akan dibatalkan. Stok, kuota gift, dan sisa pesanan dihitung ulang otomatis. Entri asal
            tidak dihapus — pembatalan dicatat sebagai entri baru di histori.
          </>
        }
        confirmLabel="Batalkan Transaksi"
        cancelLabel="Tidak Jadi"
        tone="danger"
        loading={undoing}
        onConfirm={() => void confirmUndo()}
        onClose={() => setUndoTarget(null)}
      />
    </div>
  );
}
