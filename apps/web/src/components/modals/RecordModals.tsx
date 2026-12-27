import { useEffect, useId, useMemo, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  DELIVERY_METHOD_LABELS,
  JALUR_LABELS,
  LIMITS,
  MAX_PENDING_GIFTS_PER_ACCOUNT,
  calculateSends,
  effectiveStackSize,
  formatQty,
  formatWibDate,
  getAvailableUnits,
  getStockInfo,
  isTicketActive,
  itemDisplayName,
  sortOrdersByPriority,
  stkToUnits,
} from '@toram/core';
import type { Jalur, Order } from '@toram/core';
import { Icon } from '../Icons.js';
import { ItemPicker } from '../ItemPicker.js';
import { Button, Field, FormError, Modal, domainErrorText } from '../ui.js';
import { itemHasStack, useAppStore } from '../../store/appStore.js';

/* ------------------------------------------------------------------ */
/* Helper bersama                                                      */
/* ------------------------------------------------------------------ */

function parseDecimal(value: string): number | null {
  const normalized = value.trim().replace(',', '.');
  if (!normalized) return null;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

/** Format angka stk untuk nilai input (tanpa nol berlebih). */
function formatStkInput(stk: number): string {
  return String(Number(stk.toFixed(6)));
}

/** Ubah isian stk menjadi unit item bulat; null bila tidak valid / nol. */
function stkInputToUnits(value: string, stackSize: number, allowZero = false): number | null {
  const stk = parseDecimal(value);
  if (stk === null || stk < 0 || (!allowZero && stk === 0)) return null;
  const units = stkToUnits(stk, stackSize);
  if (units < 0) return null;
  if (!allowZero && units < 1) return null;
  return units;
}

/** Ubah isian satuan item (bilangan bulat) menjadi unit; null bila tidak valid / nol. */
function unitsInputToUnits(value: string, allowZero = false): number | null {
  const units = parseDecimal(value);
  if (units === null || !Number.isInteger(units) || units < 0) return null;
  if (!allowZero && units < 1) return null;
  return units;
}

interface QuickPick {
  label: string;
  onClick: () => void;
}

function StkInput({
  id,
  label,
  value,
  onChange,
  hint,
  error,
  quick,
  disabled = false,
  autoFocus = false,
  unit = 'stk',
}: {
  id: string;
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  error?: string | null;
  quick?: QuickPick[];
  disabled?: boolean;
  autoFocus?: boolean;
  unit?: 'stk' | 'item';
}) {
  return (
    <Field label={label} htmlFor={id} hint={hint} error={error}>
      <div className="input-suffix">
        <input
          id={id}
          className="input"
          type="number"
          inputMode={unit === 'stk' ? 'decimal' : 'numeric'}
          step={unit === 'stk' ? 'any' : 1}
          min={0}
          placeholder="0"
          value={value}
          disabled={disabled}
          autoFocus={autoFocus}
          onChange={(event) => onChange(event.target.value)}
          data-testid={id}
        />
        <span className="suffix">{unit}</span>
      </div>
      {quick && quick.length > 0 ? (
        <div className="quick-picks">
          {quick.map((item) => (
            <button key={item.label} type="button" className="quick-pick" onClick={item.onClick} disabled={disabled}>
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </Field>
  );
}

function InfoBox({ tone, children }: { tone: 'info' | 'warn'; children: ReactNode }) {
  return (
    <div className={tone === 'warn' ? 'form-warn' : 'form-info'} role={tone === 'warn' ? 'alert' : undefined}>
      <Icon name={tone === 'warn' ? 'alert' : 'info'} size={17} style={{ flex: 'none', marginTop: 1 }} />
      <span>{children}</span>
    </div>
  );
}

/** Pesanan aktif yang itemnya sama dan masih punya sisa, urut prioritas. */
function useEligibleOrders(itemId: number | null): Array<{ order: Order; remainingUnits: number }> {
  const orders = useAppStore((s) => s.orders);
  const derived = useAppStore((s) => s.derived);
  return useMemo(() => {
    if (itemId === null) return [];
    const list: Order[] = [];
    for (const order of orders) {
      if (order.cancelledAt || order.itemId !== itemId) continue;
      const remaining = derived.orders.get(order.id)?.remainingUnits ?? order.quantityUnits;
      if (remaining > 0) list.push(order);
    }
    return sortOrdersByPriority(list).map((order) => ({
      order,
      remainingUnits: derived.orders.get(order.id)?.remainingUnits ?? order.quantityUnits,
    }));
  }, [orders, derived, itemId]);
}

function customerNameOf(customers: ReadonlyArray<{ id: string; nameIGN: string }>, customerId: string): string {
  return customers.find((c) => c.id === customerId)?.nameIGN ?? 'Pelanggan';
}

function MethodSegmented({ method, onChange, idPrefix }: { method: Jalur; onChange: (method: Jalur) => void; idPrefix: string }) {
  return (
    <div className="segmented" role="group" aria-label="Jalur pengiriman">
      <button
        type="button"
        className={method === 'gift' ? 'active' : ''}
        aria-pressed={method === 'gift'}
        onClick={() => onChange('gift')}
        data-testid={`${idPrefix}-method-gift`}
      >
        <Icon name="gift" size={15} /> Gift
      </button>
      <button
        type="button"
        className={method === 'trade' ? 'active' : ''}
        aria-pressed={method === 'trade'}
        onClick={() => onChange('trade')}
        data-testid={`${idPrefix}-method-trade`}
      >
        <Icon name="trade" size={15} /> Trade
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 1. Catat Farming                                                    */
/* ------------------------------------------------------------------ */

export interface FarmingModalProps {
  onClose: () => void;
  initialAccountId?: string | null;
  initialItemId?: number | null;
  initialOrderId?: string | null;
}

export function FarmingModal({ onClose, initialAccountId = null, initialItemId = null, initialOrderId = null }: FarmingModalProps) {
  const accounts = useAppStore((s) => s.accounts);
  const orders = useAppStore((s) => s.orders);
  const customers = useAppStore((s) => s.customers);
  const items = useAppStore((s) => s.items);
  const derived = useAppStore((s) => s.derived);
  const language = useAppStore((s) => s.settings.language);
  const now = useAppStore((s) => s.now);
  const recordEntry = useAppStore((s) => s.recordEntry);

  const formId = useId();
  const farmingAccounts = useMemo(() => accounts.filter((a) => a.role === 'farming' && !a.archivedAt), [accounts]);
  const linkedOrder = initialOrderId ? orders.find((o) => o.id === initialOrderId) ?? null : null;

  const [accountId, setAccountId] = useState<string>(() => {
    if (initialAccountId && farmingAccounts.some((a) => a.id === initialAccountId)) return initialAccountId;
    return farmingAccounts.length === 1 && farmingAccounts[0] ? farmingAccounts[0].id : '';
  });
  const [itemId, setItemId] = useState<number | null>(() => linkedOrder?.itemId ?? initialItemId ?? null);
  const [orderId, setOrderId] = useState<string>('');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const item = itemId !== null ? items.find((i) => i.id === itemId) ?? null : null;
  const account = farmingAccounts.find((a) => a.id === accountId) ?? null;
  const eligibleOrders = useEligibleOrders(itemId);
  const selectedOrder = eligibleOrders.find((entry) => entry.order.id === orderId) ?? null;
  const contextOrder = linkedOrder ?? selectedOrder?.order ?? null;
  const stack = item ? effectiveStackSize(item, contextOrder) : null;
  const units = item ? (stack !== null ? stkInputToUnits(qty, stack) : unitsInputToUnits(qty)) : null;

  const linkedDerived = linkedOrder ? derived.orders.get(linkedOrder.id) : undefined;
  const linkedRemaining = linkedOrder ? linkedDerived?.remainingUnits ?? linkedOrder.quantityUnits : 0;
  const linkedUnavailable = Boolean(linkedOrder && (linkedOrder.cancelledAt || linkedRemaining <= 0));

  const currentStock = account && item ? getStockInfo(derived, account.id, item.id).stockUnits : 0;

  function handleItemChange(nextId: number | null) {
    setItemId(nextId);
    setOrderId('');
  }

  function setQtyFromStk(stk: number) {
    setQty(formatStkInput(stk));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!account) {
      setError('Pilih akun farming dulu. Tambahkan akun farming bila belum ada.');
      return;
    }
    if (!item) {
      setError('Pilih item yang di-farming dulu.');
      return;
    }
    if (units === null) {
      setError(stack !== null ? 'Jumlah farming harus lebih dari 0 stk.' : 'Jumlah farming harus bilangan bulat lebih dari 0 item.');
      return;
    }
    if (linkedOrder && linkedUnavailable) {
      setError('Pesanan tujuan sudah selesai atau dibatalkan.');
      return;
    }
    setSaving(true);
    const result = await recordEntry({
      kind: 'farming',
      itemId: item.id,
      accountId: account.id,
      orderId: linkedOrder ? linkedOrder.id : selectedOrder?.order.id ?? null,
      units,
      note,
    });
    setSaving(false);
    if (result.ok) onClose();
    else setError(domainErrorText(result.errors));
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Catat Farming"
      subtitle="Tambahkan hasil farming ke stok akun."
      testId="farming-modal"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Batal
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            icon="sprout"
            loading={saving}
            disabled={farmingAccounts.length === 0 || linkedUnavailable}
            data-testid="farming-submit"
          >
            Simpan Farming
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit} noValidate>
        {farmingAccounts.length === 0 ? (
          <InfoBox tone="warn">
            Belum ada akun farming aktif.{' '}
            <Link to="/accounts" onClick={onClose}>
              Tambahkan akun farming
            </Link>{' '}
            dulu.
          </InfoBox>
        ) : null}

        <Field label="Akun farming" htmlFor="farming-account">
          <select
            id="farming-account"
            className="select"
            value={accountId}
            onChange={(event) => setAccountId(event.target.value)}
            data-testid="farming-account"
          >
            <option value="">Pilih akun farming…</option>
            {farmingAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {isTicketActive(a, now) ? ' · tiket aktif' : ''}
              </option>
            ))}
          </select>
        </Field>

        <ItemPicker
          label={linkedOrder ? 'Item (sesuai pesanan)' : 'Item'}
          value={itemId}
          onChange={handleItemChange}
          locked={Boolean(linkedOrder)}
          testId="farming-item"
        />

        <StkInput
          id="farming-qty"
          label="Jumlah didapat"
          value={qty}
          onChange={setQty}
          disabled={!item}
          unit={stack !== null ? 'stk' : 'item'}
          hint={
            !item
              ? undefined
              : stack === null
                ? 'Ukuran stack belum diketahui; jumlah farming ditulis dalam satuan item (bilangan bulat).'
                : undefined
          }
          quick={
            stack === null
              ? undefined
              : [
                  { label: '1 stk', onClick: () => setQtyFromStk(1) },
                  { label: '5 stk', onClick: () => setQtyFromStk(5) },
                  { label: '10 stk', onClick: () => setQtyFromStk(10) },
                ]
          }
        />

        {item && units !== null && account ? (
          <InfoBox tone="info">
            = <b>{formatQty(units, stack)}</b> ({units.toLocaleString('id-ID')} item). Stok {account.name} sekarang{' '}
            {formatQty(currentStock, stack)}
            {selectedOrder
              ? ` · sisa pesanan ${formatQty(selectedOrder.remainingUnits, stack)}`
              : linkedOrder && !linkedUnavailable
                ? ` · sisa pesanan ${formatQty(linkedRemaining, stack)}`
                : ''}
            .
          </InfoBox>
        ) : null}

        {linkedOrder ? (
          linkedUnavailable ? (
            <InfoBox tone="warn">
              Pesanan {customerNameOf(customers, linkedOrder.customerId)} untuk{' '}
              {item ? itemDisplayName(item, language) : 'item ini'} sudah selesai atau dibatalkan, jadi hasil farming tidak
              bisa dialokasikan ke pesanan ini.
            </InfoBox>
          ) : (
            <InfoBox tone="info">
              Hasil farming akan dialokasikan untuk pesanan{' '}
              <b>{customerNameOf(customers, linkedOrder.customerId)}</b> · sisa {formatQty(linkedRemaining, stack ?? null)}.
            </InfoBox>
          )
        ) : eligibleOrders.length > 0 ? (
          <Field
            label="Alokasikan ke pesanan"
            htmlFor="farming-order"
            optional
            hint="Stok yang ditautkan ke pesanan akan dicadangkan untuk pesanan itu dan tidak bisa dipakai pesanan lain."
          >
            <select
              id="farming-order"
              className="select"
              value={selectedOrder?.order.id ?? ''}
              onChange={(event) => setOrderId(event.target.value)}
              data-testid="farming-order"
            >
              <option value="">Tidak ditautkan ke pesanan</option>
              {eligibleOrders.map(({ order, remainingUnits }) => (
                <option key={order.id} value={order.id}>
                  {customerNameOf(customers, order.customerId)} · sisa{' '}
                  {formatQty(remainingUnits, effectiveStackSize(item, order))} · tenggat {formatWibDate(order.dueDate)}
                </option>
              ))}
            </select>
          </Field>
        ) : item ? (
          <div className="hint">Belum ada pesanan aktif untuk item ini. Hasil farming masuk sebagai stok bebas akun.</div>
        ) : null}

        <Field label="Catatan" htmlFor="farming-note" optional>
          <input
            id="farming-note"
            className="input"
            type="text"
            maxLength={LIMITS.ledgerNoteMax}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="mis. sesi pagi di map X"
          />
        </Field>

        <FormError message={error} />
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* 2. Catat Transfer (farming -> gudang)                               */
/* ------------------------------------------------------------------ */

export interface TransferModalProps {
  onClose: () => void;
  initialFromAccountId?: string | null;
  initialToAccountId?: string | null;
  initialItemId?: number | null;
}

export function TransferModal({
  onClose,
  initialFromAccountId = null,
  initialToAccountId = null,
  initialItemId = null,
}: TransferModalProps) {
  const accounts = useAppStore((s) => s.accounts);
  const customers = useAppStore((s) => s.customers);
  const items = useAppStore((s) => s.items);
  const derived = useAppStore((s) => s.derived);
  const gameSettings = useAppStore((s) => s.gameSettings);
  const now = useAppStore((s) => s.now);
  const recordEntry = useAppStore((s) => s.recordEntry);

  const formId = useId();
  const farmingAccounts = useMemo(() => accounts.filter((a) => a.role === 'farming' && !a.archivedAt), [accounts]);
  const gudangAccounts = useMemo(() => accounts.filter((a) => a.role === 'gudang' && !a.archivedAt), [accounts]);

  const [fromAccountId, setFromAccountId] = useState<string>(() => {
    if (initialFromAccountId && farmingAccounts.some((a) => a.id === initialFromAccountId)) return initialFromAccountId;
    return farmingAccounts.length === 1 && farmingAccounts[0] ? farmingAccounts[0].id : '';
  });
  const [toAccountId, setToAccountId] = useState<string>(() => {
    if (initialToAccountId && gudangAccounts.some((a) => a.id === initialToAccountId)) return initialToAccountId;
    return gudangAccounts.length === 1 && gudangAccounts[0] ? gudangAccounts[0].id : '';
  });
  const [itemId, setItemId] = useState<number | null>(initialItemId);
  const [qty, setQty] = useState('');
  const [method, setMethod] = useState<Jalur>('trade');
  const [pendingGift, setPendingGift] = useState(false);
  const [orderId, setOrderId] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const fromAccount = farmingAccounts.find((a) => a.id === fromAccountId) ?? null;
  const toAccount = gudangAccounts.find((a) => a.id === toAccountId) ?? null;
  const item = itemId !== null ? items.find((i) => i.id === itemId) ?? null : null;
  const eligibleOrders = useEligibleOrders(itemId);
  const selectedOrder = eligibleOrders.find((entry) => entry.order.id === orderId) ?? null;
  const stack = item ? effectiveStackSize(item, selectedOrder?.order ?? null) : null;
  const units = item && stack !== null ? stkInputToUnits(qty, stack) : null;

  const stockInfo = fromAccount && item ? getStockInfo(derived, fromAccount.id, item.id) : null;
  const orderReserved = stockInfo && selectedOrder ? stockInfo.reservedByOrder[selectedOrder.order.id] ?? 0 : 0;
  const available = stockInfo ? stockInfo.unreservedUnits + orderReserved : 0;
  const ticketActive = fromAccount ? isTicketActive(fromAccount, now) : false;
  const quota = fromAccount ? derived.quotas.get(fromAccount.id) : undefined;

  const sends =
    item && stack !== null && units !== null
      ? calculateSends(units, stack, method, gameSettings.tradeMaxStacksPerTrade)
      : null;
  const exceedsAvailable = units !== null && units > available;
  const pendingSendsAtTarget = toAccount
    ? items.reduce((sum, entry) => sum + getStockInfo(derived, toAccount.id, entry.id).pendingGiftSends, 0)
    : 0;
  const exceedsGiftInboxLimit =
    pendingGift &&
    sends !== null &&
    pendingSendsAtTarget + sends > MAX_PENDING_GIFTS_PER_ACCOUNT;

  function handleItemChange(nextId: number | null) {
    setItemId(nextId);
    setOrderId('');
  }

  function fillAvailable() {
    if (stack === null || available <= 0) return;
    setQty(formatStkInput(available / stack));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!fromAccount) {
      setError('Pilih akun farming sebagai asal transfer.');
      return;
    }
    if (!toAccount) {
      setError('Pilih akun gudang sebagai tujuan transfer.');
      return;
    }
    if (!item) {
      setError('Pilih item yang ditransfer dulu.');
      return;
    }
    if (stack === null) {
      setError(
        'Ukuran stack item ini belum ada di database. Transfer belum bisa dicatat sebelum ukuran stack diketahui; usulkan lewat halaman Item atau pakai pesanan dengan ukuran stack khusus.',
      );
      return;
    }
    if (units === null) {
      setError('Jumlah transfer harus lebih dari 0 stk.');
      return;
    }
    if (pendingGift && sends !== null && pendingSendsAtTarget + sends > MAX_PENDING_GIFTS_PER_ACCOUNT) {
      setError(`Inbox gift akun tujuan sudah mencapai batas ${MAX_PENDING_GIFTS_PER_ACCOUNT} kiriman.`);
      return;
    }
    setSaving(true);
    const result = await recordEntry({
      kind: 'transfer',
      itemId: item.id,
      fromAccountId: fromAccount.id,
      toAccountId: toAccount.id,
      orderId: selectedOrder?.order.id ?? null,
      units,
      method,
      ...(pendingGift ? { pendingGift: true } : {}),
      note,
    });
    setSaving(false);
    if (result.ok) onClose();
    else setError(domainErrorText(result.errors));
  }

  const missingAccounts = farmingAccounts.length === 0 || gudangAccounts.length === 0;

  return (
    <Modal
      open
      onClose={onClose}
      title="Catat Transfer"
      subtitle="Pindahkan stok dari akun farming ke akun gudang."
      testId="transfer-modal"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Batal
          </Button>
          <Button variant="primary" type="submit" form={formId} icon="transfer" loading={saving} disabled={missingAccounts || exceedsGiftInboxLimit} data-testid="transfer-submit">
            Simpan Transfer
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit} noValidate>
        {missingAccounts ? (
          <InfoBox tone="warn">
            Transfer membutuhkan minimal satu akun farming dan satu akun gudang.{' '}
            <Link to="/accounts" onClick={onClose}>
              Kelola akun
            </Link>
            .
          </InfoBox>
        ) : null}

        <div className="form-grid cols-2">
          <Field label="Dari akun farming" htmlFor="transfer-from">
            <select
              id="transfer-from"
              className="select"
              value={fromAccountId}
              onChange={(event) => setFromAccountId(event.target.value)}
              data-testid="transfer-from"
            >
              <option value="">Pilih akun farming…</option>
              {farmingAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Ke akun gudang" htmlFor="transfer-to">
            <select
              id="transfer-to"
              className="select"
              value={toAccountId}
              onChange={(event) => setToAccountId(event.target.value)}
              data-testid="transfer-to"
            >
              <option value="">Pilih akun gudang…</option>
              {gudangAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <ItemPicker
          label="Item"
          value={itemId}
          onChange={handleItemChange}
          testId="transfer-item"
          hint={
            item && stack === null
              ? 'Ukuran stack item ini belum ada di database maupun di pesanan, jadi transfer belum bisa dicatat. Usulkan ukuran stack lewat halaman Item.'
              : undefined
          }
        />

        <StkInput
          id="transfer-qty"
          label="Jumlah transfer"
          value={qty}
          onChange={setQty}
          disabled={!item || stack === null}
          hint={stack === null ? 'Transfer membutuhkan ukuran stack item yang sudah diketahui.' : undefined}
          quick={
            stack === null
              ? undefined
              : [
                  { label: '1 stk', onClick: () => setQty('1') },
                  { label: '5 stk', onClick: () => setQty('5') },
                  ...(available > 0 ? [{ label: 'Isi stok bebas', onClick: fillAvailable }] : []),
                ]
          }
        />

        {item && stack !== null && fromAccount && stockInfo ? (
          <InfoBox tone={exceedsAvailable ? 'warn' : 'info'}>
            Stok {fromAccount.name}: <b>{formatQty(stockInfo.stockUnits, stack)}</b> · bebas{' '}
            {formatQty(stockInfo.unreservedUnits, stack)}
            {selectedOrder && orderReserved > 0 ? ` · khusus pesanan ini ${formatQty(orderReserved, stack)}` : ''}.
            {exceedsAvailable
              ? ` Jumlah yang diminta melebihi stok yang bisa dipakai (${formatQty(available, stack)}).`
              : ''}
          </InfoBox>
        ) : null}

        <Field label="Jalur transfer" hint="Hanya gift yang memakai kuota gift harian. Trade dibatasi jumlah stk per trade di Pengaturan.">
          <MethodSegmented
            method={method}
            onChange={(nextMethod) => {
              setMethod(nextMethod);
              setPendingGift(nextMethod === 'gift');
            }}
            idPrefix="transfer"
          />
        </Field>

        {method === 'gift' ? (
          <label className="pending-gift-toggle">
            <input
              type="checkbox"
              checked={pendingGift}
              onChange={(event) => {
                setPendingGift(event.target.checked);
                if (event.target.checked) setOrderId('');
              }}
              data-testid="transfer-pending-gift"
            />
            <span>
              <span className="strong">Belum diambil dari Gift</span>
              <span className="small muted">
                Default untuk Gift. Inbox tujuan dibatasi 1.000 kiriman; kapasitas kembali tersedia setelah gift diambil.
              </span>
            </span>
          </label>
        ) : null}

        {item && stack !== null && units !== null && sends !== null && fromAccount ? (
          method === 'gift' ? (
            ticketActive ? (
              <InfoBox tone="info">
                Tiket 30 hari aktif — gift tanpa batas kuota. Butuh <b>{sends}</b> kiriman gift.
              </InfoBox>
            ) : quota ? (
              (() => {
                const projected = quota.used + sends;
                return projected > quota.limit ? (
                  <InfoBox tone="warn">
                    Butuh <b>{sends}</b> kiriman gift. Kuota {fromAccount.name} akan terlampaui ({projected}/{quota.limit} hari
                    ini). Pengiriman tetap boleh dicatat.
                  </InfoBox>
                ) : (
                  <InfoBox tone="info">
                    Butuh <b>{sends}</b> kiriman gift. Kuota {fromAccount.name}: {quota.used}/{quota.limit} terpakai, sisa{' '}
                    {quota.remaining} → {Math.max(0, quota.remaining - sends)} setelah transfer ini.
                  </InfoBox>
                );
              })()
            ) : null
          ) : (
            <InfoBox tone="info">
              Butuh <b>{sends}</b> kali trade ({gameSettings.tradeMaxStacksPerTrade} stk per trade). Tidak memakai kuota gift.
            </InfoBox>
          )
        ) : null}

        {pendingGift && toAccount && sends !== null ? (
          <InfoBox tone={exceedsGiftInboxLimit ? 'warn' : 'info'}>
            Inbox {toAccount.name}: {pendingSendsAtTarget}/{MAX_PENDING_GIFTS_PER_ACCOUNT} gift menunggu. Kiriman ini menambah{' '}
            {sends}; sisa kapasitas {Math.max(0, MAX_PENDING_GIFTS_PER_ACCOUNT - pendingSendsAtTarget)}.
          </InfoBox>
        ) : null}

        {!pendingGift && eligibleOrders.length > 0 ? (
          <Field
            label="Tautkan ke pesanan"
            htmlFor="transfer-order"
            optional
            hint="Klaim stok untuk pesanan ikut berpindah ke akun gudang. Sisa pesanan dan total stok tidak berubah."
          >
            <select
              id="transfer-order"
              className="select"
              value={selectedOrder?.order.id ?? ''}
              onChange={(event) => setOrderId(event.target.value)}
              data-testid="transfer-order"
            >
              <option value="">Tidak ditautkan ke pesanan</option>
              {eligibleOrders.map(({ order, remainingUnits }) => (
                <option key={order.id} value={order.id}>
                  {customerNameOf(customers, order.customerId)} · sisa{' '}
                  {formatQty(remainingUnits, effectiveStackSize(item, order))} · tenggat {formatWibDate(order.dueDate)}
                </option>
              ))}
            </select>
          </Field>
        ) : null}

        <div className="hint">
          {pendingGift
            ? 'Gift tertunda mengurangi stok akun asal, tetapi belum menambah stok storage atau bisa dipakai untuk pesanan sampai diambil.'
            : 'Transfer internal tidak mengubah total stok semua akun. Hanya gift dari akun tanpa tiket yang memakai kuota.'}
        </div>

        <Field label="Catatan" htmlFor="transfer-note" optional>
          <input
            id="transfer-note"
            className="input"
            type="text"
            maxLength={LIMITS.ledgerNoteMax}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="mis. titip ke gudang untuk stok siap kirim"
          />
        </Field>

        <FormError message={error} />
      </form>
    </Modal>
  );
}

export interface ClaimGiftModalProps {
  onClose: () => void;
  initialAccountId: string;
  initialItemId?: number | null;
}

export function ClaimGiftModal({ onClose, initialAccountId, initialItemId = null }: ClaimGiftModalProps) {
  const accounts = useAppStore((s) => s.accounts);
  const items = useAppStore((s) => s.items);
  const derived = useAppStore((s) => s.derived);
  const language = useAppStore((s) => s.settings.language);
  const recordEntry = useAppStore((s) => s.recordEntry);
  const formId = useId();
  const account = accounts.find((entry) => entry.id === initialAccountId && entry.role === 'gudang' && !entry.archivedAt) ?? null;
  const pendingItems = useMemo(
    () =>
      account
        ? items.filter((entry) => getStockInfo(derived, account.id, entry.id).pendingGiftUnits > 0)
        : [],
    [account, items, derived],
  );
  const [itemId, setItemId] = useState<number | null>(initialItemId);
  const [qty, setQty] = useState('');
  const [giftCount, setGiftCount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const item = itemId === null ? null : pendingItems.find((entry) => entry.id === itemId) ?? null;
  const stack = item && itemHasStack(item) ? item.stackSize : null;
  const pendingUnits = account && item ? getStockInfo(derived, account.id, item.id).pendingGiftUnits : 0;
  const pendingSends = account && item ? getStockInfo(derived, account.id, item.id).pendingGiftSends : 0;
  const units = item && qty.trim() !== ''
    ? stack !== null
      ? stkInputToUnits(qty, stack)
      : unitsInputToUnits(qty)
    : null;
  const claimedSends =
    stack !== null && units !== null ? calculateSends(units, stack, 'gift', 1) : unitsInputToUnits(giftCount);
  const exceedsPending = (units !== null && units > pendingUnits) || (claimedSends !== null && claimedSends > pendingSends);

  useEffect(() => {
    if (initialItemId !== null && pendingItems.some((entry) => entry.id === initialItemId)) {
      setItemId(initialItemId);
    } else if (!pendingItems.some((entry) => entry.id === itemId)) {
      setItemId(pendingItems[0]?.id ?? null);
    }
  }, [initialItemId, itemId, pendingItems]);

  useEffect(() => {
    setQty('');
    setGiftCount('');
  }, [itemId]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!account) {
      setError('Akun gudang tidak ditemukan atau sudah diarsipkan.');
      return;
    }
    if (!item) {
      setError('Tidak ada item gift tertunda untuk diambil.');
      return;
    }
    if (units === null) {
      setError(stack !== null ? 'Jumlah pengambilan harus lebih dari 0 stk.' : 'Jumlah harus berupa bilangan bulat lebih dari 0 item.');
      return;
    }
    if (claimedSends === null) {
      setError('Masukkan jumlah kiriman gift yang benar-benar diambil.');
      return;
    }
    if (units > pendingUnits) {
      setError(`Jumlah pengambilan melebihi gift tertunda (${formatQty(pendingUnits, stack)}).`);
      return;
    }
    if (claimedSends > pendingSends) {
      setError(`Jumlah kiriman melebihi gift yang masih tertunda (${pendingSends}).`);
      return;
    }
    setSaving(true);
    const result = await recordEntry({ kind: 'gift_claim', itemId: item.id, accountId: account.id, units, sends: claimedSends });
    setSaving(false);
    if (result.ok) onClose();
    else setError(domainErrorText(result.errors));
  }

  function fillPending() {
    if (!item) return;
    setQty(stack !== null ? formatStkInput(pendingUnits / stack) : String(pendingUnits));
    setGiftCount(String(pendingSends));
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Ambil Gift ke Storage"
      subtitle={account ? `Catat item yang sudah diklaim ke storage akun ${account.name}.` : 'Akun gudang tidak tersedia.'}
      testId="claim-gift-modal"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Batal</Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            icon="gift"
            loading={saving}
            disabled={!account || pendingItems.length === 0 || exceedsPending}
            data-testid="claim-gift-submit"
          >
            Catat Pengambilan
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit} noValidate>
        {!account || pendingItems.length === 0 ? (
          <InfoBox tone="info">Tidak ada gift tertunda pada akun gudang ini.</InfoBox>
        ) : (
          <>
            <Field label="Item yang diambil" htmlFor="claim-gift-item">
              <select
                id="claim-gift-item"
                className="select"
                value={itemId ?? ''}
                onChange={(event) => setItemId(event.target.value ? Number(event.target.value) : null)}
                data-testid="claim-gift-item"
              >
                {pendingItems.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {itemDisplayName(entry, language)} · {getStockInfo(derived, account.id, entry.id).pendingGiftSends} gift · {formatQty(getStockInfo(derived, account.id, entry.id).pendingGiftUnits, entry.stackSize)}
                  </option>
                ))}
              </select>
            </Field>
            <InfoBox tone="info">
              Menunggu di Gift: <b>{pendingSends} gift</b> ({formatQty(pendingUnits, stack)}). Pengambilan mengurangi jumlah gift tertunda dan memindahkan item ke storage.
            </InfoBox>
            {stack === null ? (
              <Field
                label="Jumlah kiriman gift yang diambil"
                htmlFor="claim-gift-count"
                hint={`Ukuran stack belum diketahui, jadi jumlah kiriman perlu diisi terpisah. Maksimal ${pendingSends}.`}
              >
                <input
                  id="claim-gift-count"
                  className="input"
                  type="number"
                  min={1}
                  max={pendingSends}
                  step={1}
                  inputMode="numeric"
                  value={giftCount}
                  onChange={(event) => setGiftCount(event.target.value)}
                  data-testid="claim-gift-count"
                />
              </Field>
            ) : units !== null ? (
              <InfoBox tone={claimedSends !== null && claimedSends > pendingSends ? 'warn' : 'info'}>
                Jumlah ini memakai <b>{claimedSends} gift</b> dari {pendingSends} yang menunggu.
              </InfoBox>
            ) : null}
            <StkInput
              id="claim-gift-qty"
              label="Jumlah yang diambil"
              value={qty}
              onChange={setQty}
              unit={stack !== null ? 'stk' : 'item'}
              hint={stack !== null ? 'Jumlah gift dihitung otomatis dari jumlah stk.' : 'Ukuran stack belum diketahui, masukkan jumlah item bulat.'}
              quick={[{ label: 'Ambil semua', onClick: fillPending }]}
            />
            {exceedsPending ? <InfoBox tone="warn">Jumlah melebihi gift yang masih menunggu diambil.</InfoBox> : null}
          </>
        )}
        <FormError message={error} />
      </form>
    </Modal>
  );
}

export interface MarkGiftPendingModalProps {
  onClose: () => void;
  initialAccountId: string;
  initialItemId?: number | null;
}

export function MarkGiftPendingModal({
  onClose,
  initialAccountId,
  initialItemId = null,
}: MarkGiftPendingModalProps) {
  const accounts = useAppStore((s) => s.accounts);
  const items = useAppStore((s) => s.items);
  const derived = useAppStore((s) => s.derived);
  const language = useAppStore((s) => s.settings.language);
  const recordEntry = useAppStore((s) => s.recordEntry);
  const formId = useId();
  const account = accounts.find((entry) => entry.id === initialAccountId && entry.role === 'gudang' && !entry.archivedAt) ?? null;
  const availableItems = useMemo(
    () =>
      account
        ? items.filter((entry) => getStockInfo(derived, account.id, entry.id).unreservedUnits > 0)
        : [],
    [account, items, derived],
  );
  const [itemId, setItemId] = useState<number | null>(initialItemId);
  const [qty, setQty] = useState('');
  const [giftCount, setGiftCount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const item = itemId === null ? null : availableItems.find((entry) => entry.id === itemId) ?? null;
  const stack = item && itemHasStack(item) ? item.stackSize : null;
  const availableUnits = account && item ? getStockInfo(derived, account.id, item.id).unreservedUnits : 0;
  const pendingSendsAtAccount = account
    ? items.reduce((sum, entry) => sum + getStockInfo(derived, account.id, entry.id).pendingGiftSends, 0)
    : 0;
  const units =
    item && qty.trim() !== ''
      ? stack !== null
        ? stkInputToUnits(qty, stack)
        : unitsInputToUnits(qty)
      : null;
  const newGiftCount =
    stack !== null && units !== null ? calculateSends(units, stack, 'gift', 1) : unitsInputToUnits(giftCount);
  const exceedsGiftInboxLimit =
    newGiftCount !== null && pendingSendsAtAccount + newGiftCount > MAX_PENDING_GIFTS_PER_ACCOUNT;
  const exceedsAvailable = units !== null && units > availableUnits;

  useEffect(() => {
    if (initialItemId !== null && availableItems.some((entry) => entry.id === initialItemId)) {
      setItemId(initialItemId);
    } else if (!availableItems.some((entry) => entry.id === itemId)) {
      setItemId(availableItems[0]?.id ?? null);
    }
  }, [initialItemId, itemId, availableItems]);

  useEffect(() => {
    setQty('');
    setGiftCount('');
  }, [itemId]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!account) {
      setError('Akun gudang tidak ditemukan atau sudah diarsipkan.');
      return;
    }
    if (!item) {
      setError('Tidak ada stok storage bebas untuk ditandai.');
      return;
    }
    if (units === null) {
      setError(stack !== null ? 'Jumlah harus lebih dari 0 stk.' : 'Jumlah harus berupa bilangan bulat lebih dari 0 item.');
      return;
    }
    if (newGiftCount === null) {
      setError('Masukkan jumlah gift yang masih menunggu di inbox.');
      return;
    }
    if (units > availableUnits) {
      setError(`Jumlah melebihi stok storage yang bebas (${formatQty(availableUnits, stack)}).`);
      return;
    }
    if (exceedsGiftInboxLimit) {
      setError(`Inbox gift hanya dapat menampung ${MAX_PENDING_GIFTS_PER_ACCOUNT} kiriman.`);
      return;
    }
    setSaving(true);
    const result = await recordEntry({
      kind: 'gift_pending',
      itemId: item.id,
      accountId: account.id,
      units,
      sends: newGiftCount,
    });
    setSaving(false);
    if (result.ok) onClose();
    else setError(domainErrorText(result.errors));
  }

  function fillAvailable() {
    if (!item) return;
    setQty(stack !== null ? formatStkInput(availableUnits / stack) : String(availableUnits));
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Tandai Gift Belum Diambil"
      subtitle={account ? `Pindahkan status stok ${account.name} dari storage ke gift tertunda.` : 'Akun gudang tidak tersedia.'}
      testId="mark-gift-pending-modal"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Batal</Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            icon="gift"
            loading={saving}
            disabled={!account || availableItems.length === 0 || exceedsAvailable || exceedsGiftInboxLimit}
            data-testid="mark-gift-pending-submit"
          >
            Tandai Belum Diambil
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit} noValidate>
        {!account || availableItems.length === 0 ? (
          <InfoBox tone="info">Tidak ada stok storage bebas yang bisa ditandai sebagai gift tertunda.</InfoBox>
        ) : (
          <>
            <Field label="Item" htmlFor="mark-gift-pending-item">
              <select
                id="mark-gift-pending-item"
                className="select"
                value={itemId ?? ''}
                onChange={(event) => setItemId(event.target.value ? Number(event.target.value) : null)}
                data-testid="mark-gift-pending-item"
              >
                {availableItems.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {itemDisplayName(entry, language)} · bebas {formatQty(getStockInfo(derived, account.id, entry.id).unreservedUnits, entry.stackSize)}
                  </option>
                ))}
              </select>
            </Field>
            <InfoBox tone="warn">
              Ini untuk menyelaraskan stok yang sebelumnya dicatat keliru sebagai storage. Jumlah yang ditandai tidak akan tersedia untuk pesanan sampai gift diambil.
            </InfoBox>
            <InfoBox tone={exceedsGiftInboxLimit ? 'warn' : 'info'}>
              Inbox {account.name}: {pendingSendsAtAccount}/{MAX_PENDING_GIFTS_PER_ACCOUNT} gift menunggu.
            </InfoBox>
            {stack === null ? (
              <Field
                label="Jumlah kiriman gift yang masih menunggu"
                htmlFor="mark-gift-count"
                hint="Ukuran stack belum diketahui, jadi jumlah kiriman perlu diisi terpisah."
              >
                <input
                  id="mark-gift-count"
                  className="input"
                  type="number"
                  min={1}
                  step={1}
                  inputMode="numeric"
                  value={giftCount}
                  onChange={(event) => setGiftCount(event.target.value)}
                  data-testid="mark-gift-count"
                />
              </Field>
            ) : units !== null ? (
              <InfoBox tone={exceedsGiftInboxLimit ? 'warn' : 'info'}>
                Jumlah ini akan memakai <b>{newGiftCount} slot inbox</b>.
              </InfoBox>
            ) : null}
            <StkInput
              id="mark-gift-pending-qty"
              label="Jumlah yang masih ada di Gift"
              value={qty}
              onChange={setQty}
              unit={stack !== null ? 'stk' : 'item'}
              hint={stack !== null ? 'Jumlah kiriman gift dihitung otomatis dari jumlah stk.' : 'Ukuran stack belum diketahui, masukkan jumlah item bulat.'}
              quick={[{ label: 'Semua stok bebas', onClick: fillAvailable }]}
            />
            {exceedsAvailable ? <InfoBox tone="warn">Jumlah melebihi stok storage yang bebas.</InfoBox> : null}
            {exceedsGiftInboxLimit ? <InfoBox tone="warn">Jumlah ini akan melampaui batas 1.000 gift yang menunggu.</InfoBox> : null}
          </>
        )}
        <FormError message={error} />
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* 3. Catat Pengiriman                                                 */
/* ------------------------------------------------------------------ */

export interface DeliveryModalProps {
  onClose: () => void;
  orderId: string;
  /** Preselect an account (e.g. from the order detail availability list). */
  initialAccountId?: string | null;
}

export function DeliveryModal({ onClose, orderId, initialAccountId = null }: DeliveryModalProps) {
  const accounts = useAppStore((s) => s.accounts);
  const customers = useAppStore((s) => s.customers);
  const orders = useAppStore((s) => s.orders);
  const items = useAppStore((s) => s.items);
  const derived = useAppStore((s) => s.derived);
  const gameSettings = useAppStore((s) => s.gameSettings);
  const language = useAppStore((s) => s.settings.language);
  const now = useAppStore((s) => s.now);
  const recordEntry = useAppStore((s) => s.recordEntry);

  const formId = useId();
  const order = orders.find((o) => o.id === orderId) ?? null;
  const item = order ? items.find((i) => i.id === order.itemId) ?? null : null;
  const stack = item ? effectiveStackSize(item, order) : null;
  const orderDerived = order ? derived.orders.get(order.id) : undefined;
  const remaining = order ? orderDerived?.remainingUnits ?? order.quantityUnits : 0;
  const customerName = order ? customerNameOf(customers, order.customerId) : 'Pelanggan';

  const accountOptions = useMemo(() => {
    if (!order) return [];
    const active = accounts.filter((a) => !a.archivedAt);
    return active
      .map((account) => ({
        account,
        available: getAvailableUnits(derived, account.id, order.itemId, order.id),
      }))
      .sort((a, b) => Number(b.available > 0) - Number(a.available > 0));
  }, [accounts, derived, order]);

  const [method, setMethod] = useState<Jalur>(() => (order?.deliveryMethod === 'trade' ? 'trade' : 'gift'));
  const [fromAccountId, setFromAccountId] = useState<string>(() => {
    if (initialAccountId && accountOptions.some((entry) => entry.account.id === initialAccountId)) return initialAccountId;
    return accountOptions.find((entry) => entry.available > 0)?.account.id ?? '';
  });
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!order || !item) {
    return (
      <Modal
        open
        onClose={onClose}
        title="Catat Pengiriman"
        testId="delivery-modal"
        footer={
          <Button variant="ghost" onClick={onClose}>
            Tutup
          </Button>
        }
      >
        <InfoBox tone="warn">Pesanan tidak ditemukan. Mungkin data sudah berubah.</InfoBox>
      </Modal>
    );
  }

  const deliveryOrderId = order.id;
  const deliveryItemId = item.id;
  const closedMessage = order.cancelledAt ? 'Pesanan sudah dibatalkan.' : 'Pesanan sudah selesai.';

  const selectedEntry = accountOptions.find((entry) => entry.account.id === fromAccountId) ?? null;
  const fromAccount = selectedEntry?.account ?? null;
  const available = selectedEntry?.available ?? 0;
  const stockInfo = fromAccount ? getStockInfo(derived, fromAccount.id, item.id) : null;
  const orderReserved = stockInfo ? stockInfo.reservedByOrder[order.id] ?? 0 : 0;
  const units = stack !== null ? stkInputToUnits(qty, stack) : null;
  const methodAllowed = order.deliveryMethod === 'either' || order.deliveryMethod === method;
  const ticketActive = fromAccount ? isTicketActive(fromAccount, now) : false;
  const quota = fromAccount ? derived.quotas.get(fromAccount.id) : undefined;
  const sends =
    stack !== null && units !== null ? calculateSends(units, stack, method, gameSettings.tradeMaxStacksPerTrade) : null;
  const exceedsRemaining = units !== null && units > remaining;
  const exceedsAvailable = units !== null && units > available;
  const orderClosed = Boolean(order.cancelledAt) || remaining <= 0;
  const afterRemaining = units !== null ? Math.max(0, remaining - units) : null;

  function addStk(delta: number) {
    const current = parseDecimal(qty) ?? 0;
    setQty(formatStkInput(Math.max(0, current + delta)));
  }

  function fillRemaining() {
    if (stack === null) return;
    setQty(formatStkInput(remaining / stack));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (orderClosed) {
      setError(closedMessage);
      return;
    }
    if (!fromAccount) {
      setError('Pilih akun pengirim yang punya stok tersedia untuk pesanan ini.');
      return;
    }
    if (stack === null) {
      setError(
        'Ukuran stack item ini belum ada di database maupun di pesanan, jadi pengiriman belum bisa dicatat. Usulkan ukuran stack dulu lewat halaman Item atau buat pesanan dengan ukuran stack khusus.',
      );
      return;
    }
    if (units === null) {
      setError('Jumlah kirim harus lebih dari 0 stk.');
      return;
    }
    setSaving(true);
    const result = await recordEntry({
      kind: 'delivery',
      itemId: deliveryItemId,
      fromAccountId: fromAccount.id,
      orderId: deliveryOrderId,
      units,
      method,
      note,
    });
    setSaving(false);
    if (result.ok) onClose();
    else setError(domainErrorText(result.errors));
  }

  const tradeMax = gameSettings.tradeMaxStacksPerTrade;

  return (
    <Modal
      open
      onClose={onClose}
      title="Catat Pengiriman"
      subtitle={`${itemDisplayName(item, language)} · ${customerName}`}
      testId="delivery-modal"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Batal
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            icon="send"
            loading={saving}
            disabled={orderClosed || accountOptions.every((entry) => entry.available <= 0)}
            data-testid="delivery-submit"
          >
            Simpan Pengiriman
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit} noValidate>
        <div className="card-flat card" style={{ padding: '11px 13px', background: 'var(--surface-2)' }}>
          <div className="kv">
            <span className="k">Pelanggan</span>
            <span className="v">{customerName}</span>
          </div>
          <div className="kv">
            <span className="k">Item</span>
            <span className="v">
              {itemDisplayName(item, language)} · {formatQty(order.quantityUnits, stack)}
            </span>
          </div>
          <div className="kv">
            <span className="k">Sudah terkirim</span>
            <span className="v">{formatQty(orderDerived?.deliveredUnits ?? 0, stack)}</span>
          </div>
          <div className="kv">
            <span className="k">Sisa pesanan</span>
            <span className="v">{formatQty(remaining, stack)}</span>
          </div>
        </div>

        {orderClosed ? (
          <InfoBox tone="warn">
            {order.cancelledAt ? 'Pesanan ini sudah dibatalkan.' : 'Pesanan ini sudah selesai; semua jumlah sudah terkirim.'}
          </InfoBox>
        ) : null}

        <Field
          label="Jalur pengiriman"
          hint={
            order.deliveryMethod === 'either'
              ? 'Pesanan ini menerima gift maupun trade. Pilih salah satu untuk pengiriman ini.'
              : `Pesanan ini hanya bisa dikirim lewat ${DELIVERY_METHOD_LABELS[order.deliveryMethod]}.`
          }
        >
          {order.deliveryMethod === 'either' ? (
            <MethodSegmented method={method} onChange={setMethod} idPrefix="delivery" />
          ) : (
            <div>
              <span className={`badge ${order.deliveryMethod === 'gift' ? 'badge-amber' : 'badge-blue'}`}>
                <Icon name={order.deliveryMethod === 'gift' ? 'gift' : 'trade'} size={13} />{' '}
                {DELIVERY_METHOD_LABELS[order.deliveryMethod]}
              </span>
            </div>
          )}
        </Field>

        <Field
          label="Akun pengirim"
          htmlFor="delivery-account"
          hint="Hanya stok yang bebas atau dialokasikan untuk pesanan ini yang boleh dikirim."
        >
          <select
            id="delivery-account"
            className="select"
            value={fromAccountId}
            onChange={(event) => setFromAccountId(event.target.value)}
            disabled={orderClosed}
            data-testid="delivery-account"
          >
            <option value="">Pilih akun pengirim…</option>
            {accountOptions.map(({ account, available: avail }) => (
              <option key={account.id} value={account.id} disabled={avail <= 0 && account.id !== fromAccountId}>
                {account.name} ({account.role === 'gudang' ? 'Gudang' : 'Farming'}) · tersedia {formatQty(avail, stack)}
                {avail <= 0 ? ' — kosong' : ''}
              </option>
            ))}
          </select>
        </Field>

        {!orderClosed && accountOptions.every((entry) => entry.available <= 0) ? (
          <InfoBox tone="warn">
            Belum ada stok {itemDisplayName(item, language)} yang tersedia untuk pesanan ini. Catat farming dulu, atau
            alokasikan stok dari akun yang punya item ini.
          </InfoBox>
        ) : null}

        {fromAccount && stockInfo && stack !== null ? (
          <div className="hint">
            {fromAccount.name}: stok {formatQty(stockInfo.stockUnits, stack)} · bebas {formatQty(stockInfo.unreservedUnits, stack)}
            {orderReserved > 0 ? ` · dialokasikan ke pesanan ini ${formatQty(orderReserved, stack)}` : ''} · tersedia untuk
            pengiriman ini <b>{formatQty(available, stack)}</b>.
          </div>
        ) : null}

        <StkInput
          id="delivery-qty"
          label={`Jumlah kirim (${JALUR_LABELS[method]})`}
          value={qty}
          onChange={setQty}
          disabled={orderClosed || stack === null}
          hint={
            stack === null
              ? 'Ukuran stack item ini belum diketahui, jadi pengiriman belum bisa dicatat. Usulkan ukuran stack dulu lewat halaman Item atau buat pesanan dengan ukuran stack khusus.'
              : undefined
          }
          quick={
            stack === null || orderClosed
              ? undefined
              : [
                  { label: '+1 gift', onClick: () => addStk(1) },
                  { label: '+10 gift', onClick: () => addStk(10) },
                  { label: `+1 trade (${tradeMax} stk)`, onClick: () => addStk(tradeMax) },
                  { label: 'Isi sisa', onClick: fillRemaining },
                ]
          }
        />

        {stack !== null && units !== null && sends !== null ? (
          <>
            {exceedsRemaining ? (
              <InfoBox tone="warn">
                Jumlah kirim ({formatQty(units, stack)}) melebihi sisa pesanan ({formatQty(remaining, stack)}).
              </InfoBox>
            ) : null}
            {exceedsAvailable && !exceedsRemaining ? (
              <InfoBox tone="warn">
                Melebihi stok yang tersedia untuk pesanan ini ({formatQty(available, stack)}).
              </InfoBox>
            ) : null}
            <InfoBox tone="info">
              Mengirim <b>{formatQty(units, stack)}</b> lewat {JALUR_LABELS[method]} · <b>{sends}</b>{' '}
              {method === 'gift' ? 'kiriman gift' : 'kali trade'} · sisa pesanan menjadi{' '}
              <b>{formatQty(afterRemaining ?? remaining, stack)}</b>.
            </InfoBox>
            {!methodAllowed ? (
              <InfoBox tone="warn">
                Pesanan ini memakai jalur {DELIVERY_METHOD_LABELS[order.deliveryMethod]}; pilih jalur tersebut.
              </InfoBox>
            ) : null}
            {method === 'gift' && fromAccount ? (
              ticketActive ? (
                <InfoBox tone="info">
                  Tiket 30 hari {fromAccount.name} aktif — kuota gift tidak terpakai.
                </InfoBox>
              ) : quota ? (
                (() => {
                  const projected = quota.used + sends;
                  return projected > quota.limit ? (
                    <InfoBox tone="warn">
                      Kuota gift {fromAccount.name} akan terlampaui ({projected}/{quota.limit} kiriman hari ini). Pengiriman tetap
                      boleh dicatat dan akan muncul peringatan.
                    </InfoBox>
                  ) : (
                    <InfoBox tone="info">
                      Kuota gift {fromAccount.name}: {quota.used}/{quota.limit} terpakai, sisa {quota.remaining} →{' '}
                      {Math.max(0, quota.remaining - sends)} setelah pengiriman ini.
                    </InfoBox>
                  );
                })()
              ) : null
            ) : null}
            {method === 'trade' ? (
              <div className="hint">
                Trade tidak memakai kuota gift. Satu kali trade membawa maksimal {tradeMax} stk ({tradeMax * stack} item).
              </div>
            ) : null}
          </>
        ) : null}

        <Field label="Catatan" htmlFor="delivery-note" optional>
          <input
            id="delivery-note"
            className="input"
            type="text"
            maxLength={LIMITS.ledgerNoteMax}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="mis. dikirim bertahap via trade"
          />
        </Field>

        <FormError message={error} />
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* 4. Koreksi Stok                                                     */
/* ------------------------------------------------------------------ */

export interface CorrectionModalProps {
  onClose: () => void;
  initialAccountId?: string | null;
  initialItemId?: number | null;
}

export function CorrectionModal({ onClose, initialAccountId = null, initialItemId = null }: CorrectionModalProps) {
  const accounts = useAppStore((s) => s.accounts);
  const items = useAppStore((s) => s.items);
  const derived = useAppStore((s) => s.derived);
  const language = useAppStore((s) => s.settings.language);
  const recordEntry = useAppStore((s) => s.recordEntry);

  const formId = useId();
  const activeAccounts = useMemo(() => accounts.filter((a) => !a.archivedAt), [accounts]);

  const [accountId, setAccountId] = useState<string>(() => {
    if (initialAccountId && activeAccounts.some((a) => a.id === initialAccountId)) return initialAccountId;
    return activeAccounts.length === 1 && activeAccounts[0] ? activeAccounts[0].id : '';
  });
  const [itemId, setItemId] = useState<number | null>(initialItemId);
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const account = activeAccounts.find((a) => a.id === accountId) ?? null;
  const item = itemId !== null ? items.find((i) => i.id === itemId) ?? null : null;
  const stack = item && itemHasStack(item) ? item.stackSize : null;
  const info = account && item ? getStockInfo(derived, account.id, item.id) : null;
  const currentStock = info?.stockUnits ?? 0;
  const reservedUnits = info?.reservedUnits ?? 0;

  // Prefill jumlah dengan stok aplikasi saat ini setiap kali akun/item/stack berubah.
  useEffect(() => {
    if (item && accountId) {
      const stockUnits = getStockInfo(useAppStore.getState().derived, accountId, item.id).stockUnits;
      setQty(stack !== null ? formatStkInput(stockUnits / stack) : String(stockUnits));
    }
    // Hanya dipicu perubahan pilihan akun/item/stack, bukan setiap perubahan stok.
  }, [accountId, item, stack]);

  const actualUnits =
    item && qty.trim() !== '' ? (stack !== null ? stkInputToUnits(qty, stack, true) : unitsInputToUnits(qty, true)) : null;
  const delta = actualUnits !== null ? actualUnits - currentStock : null;

  function handleItemChange(nextId: number | null) {
    setItemId(nextId);
    if (nextId === null) setQty('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!account) {
      setError('Pilih akun dulu.');
      return;
    }
    if (!item) {
      setError('Pilih item dulu.');
      return;
    }
    if (actualUnits === null) {
      setError(
        stack !== null
          ? 'Stok aktual harus berupa angka 0 atau lebih (dalam stk).'
          : 'Stok aktual harus berupa bilangan bulat 0 atau lebih (dalam item).',
      );
      return;
    }
    if (delta === 0) {
      setError('Stok aplikasi sudah sama dengan stok aktual; tidak ada koreksi yang perlu dicatat.');
      return;
    }
    setSaving(true);
    const result = await recordEntry({
      kind: 'correction',
      itemId: item.id,
      accountId: account.id,
      actualStockUnits: actualUnits,
      note,
    });
    setSaving(false);
    if (result.ok) onClose();
    else setError(domainErrorText(result.errors));
  }

  const title = item && account ? `Koreksi Stok ${itemDisplayName(item, language)}` : 'Koreksi Stok';

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      subtitle={account ? `Cocokkan stok ${account.name} dengan yang ada di game.` : 'Cocokkan stok aplikasi dengan stok di game.'}
      testId="correction-modal"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Batal
          </Button>
          <Button variant="primary" type="submit" form={formId} icon="sliders" loading={saving} disabled={activeAccounts.length === 0} data-testid="correction-submit">
            Simpan Koreksi
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit} noValidate>
        {activeAccounts.length === 0 ? (
          <InfoBox tone="warn">
            Belum ada akun aktif.{' '}
            <Link to="/accounts" onClick={onClose}>
              Tambahkan akun
            </Link>{' '}
            dulu.
          </InfoBox>
        ) : null}

        <Field label="Akun" htmlFor="correction-account">
          <select
            id="correction-account"
            className="select"
            value={accountId}
            onChange={(event) => setAccountId(event.target.value)}
            data-testid="correction-account"
          >
            <option value="">Pilih akun…</option>
            {activeAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.role === 'gudang' ? 'Gudang' : 'Farming'})
              </option>
            ))}
          </select>
        </Field>

        <ItemPicker
          label="Item"
          value={itemId}
          onChange={handleItemChange}
          testId="correction-item"
          hint={
            item && stack === null
              ? 'Ukuran stack item ini belum ada di database; koreksi stok dicatat dalam satuan item.'
              : undefined
          }
        />

        {item && stack !== null && account ? (
          <div className="card card-flat" style={{ padding: '10px 12px', background: 'var(--surface-2)' }}>
            <div className="kv">
              <span className="k">Stok aplikasi saat ini</span>
              <span className="v">{formatQty(currentStock, stack)}</span>
            </div>
            <div className="kv">
              <span className="k">Dialokasikan ke pesanan</span>
              <span className="v">{formatQty(reservedUnits, stack)}</span>
            </div>
          </div>
        ) : null}

        <StkInput
          id="correction-qty"
          label="Stok aktual di game"
          value={qty}
          onChange={setQty}
          disabled={!item || !account}
          unit={stack !== null ? 'stk' : 'item'}
          hint={
            !item
              ? 'Pilih item dulu untuk mengisi stok aktual.'
              : stack === null
                ? 'Ukuran stack belum diketahui; isi stok aktual dalam satuan item (bilangan bulat). Selisihnya dicatat sebagai koreksi.'
                : 'Isi jumlah stok yang benar-benar ada di akun game. Selisihnya dicatat sebagai koreksi.'
          }
        />

        {item && stack !== null && account && delta !== null ? (
          delta === 0 ? (
            <div className="hint">Stok aplikasi sudah sama dengan stok aktual — tidak ada selisih yang dicatat.</div>
          ) : (
            <InfoBox tone="info">
              Akan {delta > 0 ? 'menambah' : 'mengurangi'} <b>{formatQty(Math.abs(delta), stack)}</b> (
              {Math.abs(delta).toLocaleString('id-ID')} item) {delta > 0 ? 'ke' : 'dari'} stok {account.name}.
            </InfoBox>
          )
        ) : null}

        {actualUnits !== null && info && actualUnits < reservedUnits ? (
          <InfoBox tone="warn">
            Stok aktual lebih kecil dari stok yang sudah dialokasikan ke pesanan ({formatQty(reservedUnits, stack ?? null)}).
            Sesuaikan alokasi pesanan setelah koreksi bila perlu.
          </InfoBox>
        ) : null}

        <div className="hint">Koreksi tidak memakai kuota gift dan tidak mengubah sisa pesanan.</div>

        <Field label="Catatan" htmlFor="correction-note" optional>
          <input
            id="correction-note"
            className="input"
            type="text"
            maxLength={LIMITS.ledgerNoteMax}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="mis. hasil cek stok di game"
          />
        </Field>

        <FormError message={error} />
      </form>
    </Modal>
  );
}
