import { useId, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  DAY_MS,
  LIMITS,
  addDaysToDateKey,
  describeDueDate,
  effectiveStackSize,
  formatQty,
  formatSpina,
  formatWibDateTime,
  isStackKnown,
  isoToWibInput,
  isValidDateKey,
  itemDisplayName,
  stkToUnits,
  todayWib,
  wibInputToIso,
} from '@toram/core';
import type { Account, AccountRole, Customer, DeliveryMethod, Order, StockTarget } from '@toram/core';
import { Icon } from '../Icons.js';
import { DueBadge, Button, Field, FormError, Modal, domainErrorText } from '../ui.js';
import { ItemPicker } from '../ItemPicker.js';
import { SubmissionModal } from './ItemModals.js';
import { itemHasStack, useAppStore } from '../../store/appStore.js';

function InfoLine({ tone, children }: { tone: 'info' | 'warn'; children: ReactNode }) {
  return (
    <div className={tone === 'warn' ? 'form-warn' : 'form-info'} role={tone === 'warn' ? 'alert' : undefined}>
      <Icon name={tone === 'warn' ? 'alert' : 'info'} size={17} style={{ flex: 'none', marginTop: 1 }} />
      <span>{children}</span>
    </div>
  );
}

function parseDecimal(value: string): number | null {
  const normalized = value.trim().replace(',', '.');
  if (!normalized) return null;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

function formatStkInput(stk: number): string {
  return String(Number(stk.toFixed(6)));
}

/** Isian stk -> unit bulat; untuk jumlah pesanan/target harus > 0. */
function positiveStkToUnits(value: string, stackSize: number): number | null {
  const stk = parseDecimal(value);
  if (stk === null || stk <= 0) return null;
  const units = stkToUnits(stk, stackSize);
  return units >= 1 ? units : null;
}

/** Isian satuan item bulat > 0 (dipakai saat ukuran stack belum diketahui). */
function positiveUnits(value: string): number | null {
  const units = parseDecimal(value);
  if (units === null || !Number.isInteger(units) || units <= 0) return null;
  return units;
}

/** Isian ukuran stack khusus pesanan: kosong / tidak valid -> null. */
function parseStackOverride(value: string): number | null {
  const raw = value.trim();
  if (raw === '') return null;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < LIMITS.itemStackSizeMin || parsed > LIMITS.itemStackSizeMax) return null;
  return parsed;
}

/* ------------------------------------------------------------------ */
/* Form Akun                                                           */
/* ------------------------------------------------------------------ */

export function AccountFormModal({ onClose, account = null }: { onClose: () => void; account?: Account | null }) {
  const saveAccount = useAppStore((s) => s.saveAccount);
  const formId = useId();
  const editing = account !== null;

  const [name, setName] = useState(account?.name ?? '');
  const [role, setRole] = useState<AccountRole>(account?.role ?? 'farming');
  const [ticketInput, setTicketInput] = useState(isoToWibInput(account?.ticketActiveUntil ?? null));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const ticketIso = ticketInput.trim() ? wibInputToIso(ticketInput) : null;
  const ticketTs = ticketIso ? Date.parse(ticketIso) : null;

  function setTicketFromNow(days: number) {
    setTicketInput(isoToWibInput(new Date(Date.now() + days * DAY_MS).toISOString()));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError('Nama akun wajib diisi.');
      return;
    }
    if (ticketInput.trim() && !ticketIso) {
      setError('Tanggal berakhir tiket tidak valid.');
      return;
    }
    setSaving(true);
    const result = await saveAccount({ name, role, ticketActiveUntil: ticketIso }, account?.id);
    setSaving(false);
    if (result.ok) onClose();
    else setError(domainErrorText(result.errors));
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? 'Ubah Akun' : 'Tambah Akun'}
      subtitle="Akun gudang menyimpan stok; akun farming mengumpulkan hasil farming."
      testId="account-modal"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Batal
          </Button>
          <Button variant="primary" type="submit" form={formId} icon="check" loading={saving} data-testid="account-submit">
            {editing ? 'Simpan Perubahan' : 'Tambah Akun'}
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit} noValidate>
        <Field label="Nama karakter" htmlFor="account-name">
          <input
            id="account-name"
            className="input"
            type="text"
            maxLength={LIMITS.accountNameMax}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="mis. FarmerA"
            autoFocus
            autoComplete="off"
            data-testid="account-name"
          />
        </Field>

        <Field label="Peran akun">
          <div className="segmented" role="group" aria-label="Peran akun">
            <button
              type="button"
              className={role === 'farming' ? 'active' : ''}
              aria-pressed={role === 'farming'}
              onClick={() => setRole('farming')}
              data-testid="account-role-farming"
            >
              <Icon name="sprout" size={15} /> Farming
            </button>
            <button
              type="button"
              className={role === 'gudang' ? 'active' : ''}
              aria-pressed={role === 'gudang'}
              onClick={() => setRole('gudang')}
              data-testid="account-role-gudang"
            >
              <Icon name="accounts" size={15} /> Gudang
            </button>
          </div>
          <div className="hint">
            {role === 'farming'
              ? 'Akun farming bisa farming, mengirim ke pelanggan, dan mentransfer stok ke akun gudang.'
              : 'Akun gudang menerima transfer dari akun farming dan bisa mengirim pesanan ke pelanggan.'}
          </div>
        </Field>

        <Field
          label="30-Day Ticket aktif sampai"
          htmlFor="account-ticket"
          optional
          hint="Waktu dalam WIB. Selama tiket aktif, gift dari akun ini tidak memakai kuota harian."
        >
          <input
            id="account-ticket"
            className="input"
            type="datetime-local"
            value={ticketInput}
            onChange={(event) => setTicketInput(event.target.value)}
            data-testid="account-ticket"
          />
          <div className="quick-picks">
            <button type="button" className="quick-pick" onClick={() => setTicketFromNow(30)}>
              <Icon name="ticket" size={13} /> Aktif 30 hari dari sekarang
            </button>
            <button type="button" className="quick-pick" onClick={() => setTicketInput('')}>
              Hapus tiket
            </button>
          </div>
        </Field>

        {ticketTs !== null ? (
          ticketTs > Date.now() ? (
            <InfoLine tone="info">
              Tiket aktif sampai <b>{formatWibDateTime(ticketTs)}</b>. Gift tidak dibatasi kuota harian.
            </InfoLine>
          ) : (
            <InfoLine tone="warn">Tiket sudah berakhir pada {formatWibDateTime(ticketTs)}; akun kembali memakai kuota gift harian.</InfoLine>
          )
        ) : ticketInput.trim() ? (
          <InfoLine tone="warn">Tanggal tiket belum lengkap atau tidak valid.</InfoLine>
        ) : null}

        {editing ? (
          <div className="hint">Mengubah peran tidak memindahkan stok yang sudah tercatat di akun ini.</div>
        ) : null}

        <FormError message={error} />
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Form Pelanggan                                                      */
/* ------------------------------------------------------------------ */

export function CustomerFormModal({ onClose, customer = null }: { onClose: () => void; customer?: Customer | null }) {
  const saveCustomer = useAppStore((s) => s.saveCustomer);
  const formId = useId();
  const editing = customer !== null;

  const [nameIGN, setNameIGN] = useState(customer?.nameIGN ?? '');
  const [note, setNote] = useState(customer?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!nameIGN.trim()) {
      setError('Nama pelanggan (IGN) wajib diisi.');
      return;
    }
    setSaving(true);
    const result = await saveCustomer({ nameIGN, note }, customer?.id);
    setSaving(false);
    if (result.ok) onClose();
    else setError(domainErrorText(result.errors));
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? 'Ubah Pelanggan' : 'Tambah Pelanggan'}
      subtitle="Nama IGN dipakai di ringkasan pesanan yang bisa disalin sebagai bukti."
      testId="customer-modal"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Batal
          </Button>
          <Button variant="primary" type="submit" form={formId} icon="check" loading={saving} data-testid="customer-submit">
            {editing ? 'Simpan Perubahan' : 'Tambah Pelanggan'}
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit} noValidate>
        <Field label="Nama pelanggan (IGN)" htmlFor="customer-name">
          <input
            id="customer-name"
            className="input"
            type="text"
            maxLength={LIMITS.customerNameMax}
            value={nameIGN}
            onChange={(event) => setNameIGN(event.target.value)}
            placeholder="mis. Mizan"
            autoFocus
            autoComplete="off"
            data-testid="customer-name"
          />
        </Field>
        <Field label="Catatan" htmlFor="customer-note" optional hint="mis. kontak, cara pembayaran, atau ciri pelanggan.">
          <textarea
            id="customer-note"
            className="textarea"
            maxLength={LIMITS.customerNoteMax}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Catatan tambahan tentang pelanggan ini"
            data-testid="customer-note"
          />
        </Field>
        <FormError message={error} />
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Form Pesanan                                                        */
/* ------------------------------------------------------------------ */

const DELIVERY_OPTIONS: Array<{ value: DeliveryMethod; label: string; icon: 'gift' | 'trade' | 'sliders' }> = [
  { value: 'gift', label: 'Gift', icon: 'gift' },
  { value: 'trade', label: 'Trade', icon: 'trade' },
  { value: 'either', label: 'Gift / Trade', icon: 'sliders' },
];

export function OrderFormModal({
  onClose,
  order = null,
  initialCustomerId = null,
}: {
  onClose: () => void;
  order?: Order | null;
  initialCustomerId?: string | null;
}) {
  const navigate = useNavigate();
  const customers = useAppStore((s) => s.customers);
  const items = useAppStore((s) => s.items);
  const orders = useAppStore((s) => s.orders);
  const ledger = useAppStore((s) => s.ledger);
  const derived = useAppStore((s) => s.derived);
  const now = useAppStore((s) => s.now);
  const saveOrder = useAppStore((s) => s.saveOrder);
  const applySuggestedAllocations = useAppStore((s) => s.applySuggestedAllocations);
  const auth = useAppStore((s) => s.auth);
  const canSubmitItemProposal = auth.user?.role !== 'admin';
  const formId = useId();
  const editing = order !== null;

  const language = useAppStore((s) => s.settings.language);
  const initialItem = order ? items.find((i) => i.id === order.itemId) ?? null : null;
  const initialEffective = effectiveStackSize(initialItem, order);
  const initialOverride = initialItem && !isStackKnown(initialItem.stackSize) ? order?.stackSize ?? null : null;

  const [customerId, setCustomerId] = useState<string>(() => {
    if (order) return order.customerId;
    if (initialCustomerId && customers.some((c) => c.id === initialCustomerId)) return initialCustomerId;
    return customers.length === 1 && customers[0] ? customers[0].id : '';
  });
  const [itemId, setItemId] = useState<number | null>(order?.itemId ?? null);
  const [qty, setQty] = useState(() =>
    order && initialEffective !== null ? formatStkInput(order.quantityUnits / initialEffective) : order ? String(order.quantityUnits) : '',
  );
  const [stackOverrideInput, setStackOverrideInput] = useState(() => (initialOverride !== null ? String(initialOverride) : ''));
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [price, setPrice] = useState(() => (order ? String(order.price) : ''));
  const [dueDate, setDueDate] = useState(() => order?.dueDate ?? addDaysToDateKey(todayWib(Date.now()), 3));
  const [deliveryMethod, setDeliveryMethod] = useState<DeliveryMethod>(order?.deliveryMethod ?? 'gift');
  const [notes, setNotes] = useState(order?.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const item = itemId !== null ? items.find((i) => i.id === itemId) ?? null : null;
  const dbStack = item && isStackKnown(item.stackSize) ? item.stackSize : null;
  const overrideStack = dbStack === null ? parseStackOverride(stackOverrideInput) : null;
  const overrideInvalid = dbStack === null && stackOverrideInput.trim() !== '' && overrideStack === null;
  const stack = dbStack ?? overrideStack;
  const quantityUnits = stack !== null ? positiveStkToUnits(qty, stack) : positiveUnits(qty);
  const priceNumber = parseDecimal(price);
  const priceValid = priceNumber !== null && priceNumber >= 0 && Number.isFinite(priceNumber);
  const deliveredUnits = order ? derived.orders.get(order.id)?.deliveredUnits ?? 0 : 0;
  const belowDelivered = editing && quantityUnits !== null && quantityUnits < deliveredUnits;
  const itemLocked = editing && ledger.some((entry) => entry.orderId === order.id);
  const dueInfo = isValidDateKey(dueDate) ? describeDueDate(dueDate, now) : null;
  const remainingAfter = quantityUnits !== null ? Math.max(0, quantityUnits - deliveredUnits) : null;
  // Pesan tentang pesanan lain yang sudah ada (hanya informasi).
  const otherOrders = editing ? orders.filter((o) => o.id !== order.id && !o.cancelledAt && o.customerId === customerId).length : 0;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!customerId) {
      setError('Pilih pelanggan dulu. Tambahkan pelanggan bila belum ada.');
      return;
    }
    if (!item) {
      setError('Pilih item pesanan dulu.');
      return;
    }
    if (overrideInvalid) {
      setError(`Ukuran stack khusus pesanan harus bilangan bulat ${LIMITS.itemStackSizeMin}–${LIMITS.itemStackSizeMax}, atau kosongkan.`);
      return;
    }
    if (quantityUnits === null) {
      setError(stack !== null ? 'Jumlah pesanan harus lebih dari 0 stk.' : 'Jumlah pesanan harus bilangan bulat lebih dari 0 item.');
      return;
    }
    if (editing && quantityUnits < deliveredUnits) {
      setError(`Jumlah pesanan tidak boleh lebih kecil dari yang sudah terkirim (${formatQty(deliveredUnits, stack)}).`);
      return;
    }
    if (!priceValid || priceNumber === null) {
      setError('Harga pesanan harus berupa angka 0 atau lebih (dalam spina).');
      return;
    }
    if (!isValidDateKey(dueDate)) {
      setError('Tanggal tenggat wajib diisi dengan benar.');
      return;
    }
    setSaving(true);
    const result = await saveOrder(
      {
        customerId,
        itemId: item.id,
        quantityUnits,
        stackSize: dbStack !== null ? null : overrideStack,
        price: priceNumber,
        dueDate,
        deliveryMethod,
        notes,
      },
      order?.id,
    );
    if (!result.ok) {
      setSaving(false);
      setError(domainErrorText(result.errors));
      return;
    }
    const saved = result.value;
    if (!editing) {
      const suggested = await applySuggestedAllocations(saved.id);
      if (!suggested.ok) {
        useAppStore
          .getState()
          .toast('Pesanan dibuat. Tambahkan akun farming agar sisa pesanan bisa dibagi otomatis ke akun.', 'info');
      }
    }
    setSaving(false);
    onClose();
    if (!editing) navigate(`/orders/${saved.id}`);
  }

  return (
    <>
    <Modal
      open
      onClose={onClose}
      title={editing ? 'Ubah Pesanan' : 'Buat Pesanan'}
      subtitle={editing ? 'Perubahan jumlah tidak boleh lebih kecil dari yang sudah terkirim.' : 'Sisa pesanan akan otomatis disarankan pembagiannya ke akun farming.'}
      size="lg"
      testId="order-modal"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Batal
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            icon="check"
            loading={saving}
            disabled={customers.length === 0}
            data-testid="order-submit"
          >
            {editing ? 'Simpan Perubahan' : 'Buat Pesanan'}
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit} noValidate>
        {customers.length === 0 ? (
          <InfoLine tone="warn">
            Belum ada pelanggan.{' '}
            <Link to="/customers" onClick={onClose}>
              Tambahkan pelanggan
            </Link>{' '}
            dulu sebelum membuat pesanan.
          </InfoLine>
        ) : null}

        <div className="form-grid cols-2">
          <Field label="Pelanggan" htmlFor="order-customer">
            <select
              id="order-customer"
              className="select"
              value={customerId}
              onChange={(event) => setCustomerId(event.target.value)}
              data-testid="order-customer"
            >
              <option value="">Pilih pelanggan…</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.nameIGN}
                  {customer.note ? ` — ${customer.note}` : ''}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Tenggat (WIB)" htmlFor="order-due" hint={dueInfo ? `${dueInfo.label}. Tanggal kalender WIB.` : 'Tanggal kalender WIB.'}>
            <input
              id="order-due"
              className="input"
              type="date"
              value={dueDate}
              onChange={(event) => setDueDate(event.target.value)}
              data-testid="order-due"
            />
          </Field>
        </div>

        <ItemPicker
          label="Item pesanan"
          value={itemId}
          onChange={(nextId) => {
            setItemId(nextId);
            setStackOverrideInput('');
          }}
          locked={itemLocked}
          testId="order-item"
          hint={itemLocked ? 'Item tidak bisa diubah karena sudah ada catatan farming atau pengiriman untuk pesanan ini.' : undefined}
        />

        {item && dbStack === null ? (
          <div className="stack-inline" data-testid="order-stack-override">
            <div className="grow" style={{ minWidth: 170 }}>
              <div className="small strong">
                <Icon name="alert" size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                Ukuran stack {itemDisplayName(item, language)} belum diatur di database
              </div>
              <div className="hint">
                Isi ukuran stack khusus untuk pesanan ini (tidak mengubah database). Bila dikosongkan, jumlah pesanan ditulis
                dalam satuan item.
                {canSubmitItemProposal ? ' Bantu kembangkan web ini: usulkan ukuran stack agar pemain lain tidak perlu mengisi lagi.' : ''}
              </div>
            </div>
            <div className="field" style={{ maxWidth: 170 }}>
              <label htmlFor="order-stack-override">Item per stack (khusus pesanan)</label>
              <input
                id="order-stack-override"
                className="input input-sm"
                type="number"
                inputMode="numeric"
                min={LIMITS.itemStackSizeMin}
                max={LIMITS.itemStackSizeMax}
                step={1}
                value={stackOverrideInput}
                placeholder="mis. 99"
                onChange={(event) => setStackOverrideInput(event.target.value)}
                data-testid="order-stack-input"
              />
            </div>
            {canSubmitItemProposal ? (
              <Button size="sm" variant="soft" icon="upload" onClick={() => setSuggestOpen(true)} data-testid="order-suggest-stack">
                Sekaligus ajukan usulan
              </Button>
            ) : null}
            {overrideInvalid ? (
              <div className="field-error" style={{ flexBasis: '100%' }} role="alert">
                Ukuran stack harus bilangan bulat {LIMITS.itemStackSizeMin}–{LIMITS.itemStackSizeMax}.
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="form-grid cols-2">
          <Field
            label="Jumlah pesanan"
            htmlFor="order-qty"
            hint={
              stack !== null && quantityUnits !== null
                ? `= ${quantityUnits.toLocaleString('id-ID')} item.${remainingAfter !== null ? ` Sisa setelah dikurangi yang terkirim: ${formatQty(remainingAfter, stack)}.` : ''}`
                : stack === null
                  ? item
                    ? 'Ukuran stack belum diketahui; jumlah ditulis dalam satuan item (bilangan bulat). Isi ukuran stack khusus pesanan di atas bila ingin memakai stk.'
                    : 'Pilih item dulu untuk mengisi jumlah.'
                  : 'Jumlah dalam stk; boleh pecahan (mis. 0,5 stk).'
            }
          >
            <div className="input-suffix">
              <input
                id="order-qty"
                className="input"
                type="number"
                inputMode={stack !== null ? 'decimal' : 'numeric'}
                step={stack !== null ? 'any' : 1}
                min={0}
                placeholder={stack !== null ? 'mis. 500' : 'mis. 100'}
                value={qty}
                disabled={!item}
                onChange={(event) => setQty(event.target.value)}
                data-testid="order-qty"
              />
              <span className="suffix">{stack !== null ? 'stk' : 'item'}</span>
            </div>
          </Field>

          <Field
            label="Harga total"
            htmlFor="order-price"
            hint={priceValid && priceNumber !== null ? `= ${formatSpina(priceNumber)}` : 'Harga total pesanan dalam spina.'}
          >
            <div className="input-suffix">
              <input
                id="order-price"
                className="input"
                type="number"
                inputMode="numeric"
                step="1"
                min={0}
                placeholder="mis. 5000000"
                value={price}
                onChange={(event) => setPrice(event.target.value)}
                data-testid="order-price"
              />
              <span className="suffix">spina</span>
            </div>
          </Field>
        </div>

        {editing && deliveredUnits > 0 ? (
          <div className="hint">
            Sudah terkirim <b>{formatQty(deliveredUnits, stack)}</b> untuk pesanan ini. Jumlah pesanan minimal{' '}
            {formatQty(deliveredUnits, stack)}.
          </div>
        ) : null}
        {belowDelivered && stack !== null ? (
          <InfoLine tone="warn">
            Jumlah baru lebih kecil dari yang sudah terkirim ({formatQty(deliveredUnits, stack)}).
          </InfoLine>
        ) : null}

        <Field
          label="Jalur kirim"
          hint={
            deliveryMethod === 'gift'
              ? 'Hanya bisa dikirim lewat gift (dibatasi kuota gift harian akun tanpa tiket).'
              : deliveryMethod === 'trade'
                ? 'Hanya bisa dikirim lewat trade (maksimal sejumlah stk per trade).'
                : 'Pengiriman boleh lewat gift atau trade; dipilih saat mencatat pengiriman.'
          }
        >
          <div className="segmented" role="group" aria-label="Jalur kirim">
            {DELIVERY_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={deliveryMethod === option.value ? 'active' : ''}
                aria-pressed={deliveryMethod === option.value}
                onClick={() => setDeliveryMethod(option.value)}
                data-testid={`order-method-${option.value}`}
              >
                <Icon name={option.icon} size={15} /> {option.label}
              </button>
            ))}
          </div>
        </Field>

        {dueInfo && isValidDateKey(dueDate) ? (
          <div className="row wrap gap-sm">
            <DueBadge dueDate={dueDate} now={now} />
            {otherOrders > 0 ? (
              <span className="hint">
                Pelanggan ini masih punya {otherOrders} pesanan aktif lain.
              </span>
            ) : null}
          </div>
        ) : null}

        <Field label="Catatan" htmlFor="order-notes" optional>
          <textarea
            id="order-notes"
            className="textarea"
            rows={2}
            maxLength={LIMITS.orderNotesMax}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="mis. janji kirim bertahap, kontak, atau permintaan khusus"
            data-testid="order-notes"
          />
        </Field>

        <FormError message={error} />
      </form>
    </Modal>
    {suggestOpen && item ? (
      <SubmissionModal
        mode="perubahan"
        item={item}
        initialFields={{ stackSize: stackOverrideInput }}
        onClose={() => setSuggestOpen(false)}
      />
    ) : null}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Form Target Stok                                                    */
/* ------------------------------------------------------------------ */

export function StockTargetModal({
  onClose,
  target = null,
  initialItemId = null,
}: {
  onClose: () => void;
  target?: StockTarget | null;
  initialItemId?: number | null;
}) {
  const items = useAppStore((s) => s.items);
  const derived = useAppStore((s) => s.derived);
  const saveStockTarget = useAppStore((s) => s.saveStockTarget);
  const formId = useId();
  const editing = target !== null;

  const initialItem = target ? items.find((i) => i.id === target.itemId) ?? null : null;
  const initialStack = initialItem && itemHasStack(initialItem) ? initialItem.stackSize : null;

  const [itemId, setItemId] = useState<number | null>(target?.itemId ?? initialItemId ?? null);
  const [qty, setQty] = useState(() =>
    target ? (initialStack !== null ? formatStkInput(target.targetUnits / initialStack) : String(target.targetUnits)) : '',
  );
  const [note, setNote] = useState(target?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const item = itemId !== null ? items.find((i) => i.id === itemId) ?? null : null;
  const stack = item && itemHasStack(item) ? item.stackSize : null;
  const targetUnits = stack !== null ? positiveStkToUnits(qty, stack) : positiveUnits(qty);
  const progress = target ? derived.targetProgress.get(target.id) ?? 0 : 0;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!item) {
      setError('Pilih item untuk target stok.');
      return;
    }
    if (targetUnits === null) {
      setError(stack !== null ? 'Target stok harus lebih dari 0 stk.' : 'Target stok harus bilangan bulat lebih dari 0 item.');
      return;
    }
    if (targetUnits > 1_000_000_000) {
      setError('Target stok terlalu besar.');
      return;
    }
    if (note.length > LIMITS.stockTargetNoteMax) {
      setError(`Catatan maksimal ${LIMITS.stockTargetNoteMax} karakter.`);
      return;
    }
    setSaving(true);
    const result = await saveStockTarget({ itemId: item.id, targetUnits, note }, target?.id);
    setSaving(false);
    if (result.ok) onClose();
    else setError(domainErrorText(result.errors));
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? 'Ubah Target Stok' : 'Tambah Target Stok'}
      subtitle="Tetapkan item yang ingin dikumpulkan; progres dihitung dari hasil farming sejak target dibuat."
      testId="stock-target-modal"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Batal
          </Button>
          <Button variant="primary" type="submit" form={formId} icon="target" loading={saving} data-testid="stock-target-submit">
            {editing ? 'Simpan Perubahan' : 'Tambah Target'}
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit} noValidate>
        <ItemPicker label="Item target" value={itemId} onChange={setItemId} testId="stock-target-item" />

        <Field
          label="Target stok"
          htmlFor="stock-target-qty"
          hint={
            stack !== null && targetUnits !== null
              ? `= ${targetUnits.toLocaleString('id-ID')} item.`
              : stack === null
                ? item
                  ? 'Ukuran stack belum diketahui; target ditulis dalam satuan item (bilangan bulat).'
                  : 'Pilih item dulu untuk mengisi target.'
                : 'Jumlah dalam stk; boleh pecahan.'
          }
        >
          <div className="input-suffix">
            <input
              id="stock-target-qty"
              className="input"
              type="number"
              inputMode={stack !== null ? 'decimal' : 'numeric'}
              step={stack !== null ? 'any' : 1}
              min={0}
              placeholder="mis. 100"
              value={qty}
              disabled={!item}
              onChange={(event) => setQty(event.target.value)}
              data-testid="stock-target-qty"
            />
            <span className="suffix">{stack !== null ? 'stk' : 'item'}</span>
          </div>
          {editing ? (
            <div className="hint">
              Sudah terkumpul {formatQty(progress, stack)} dari {formatQty(target?.targetUnits ?? 0, stack)} sejak target dibuat.
            </div>
          ) : null}
        </Field>

        <Field label="Catatan" htmlFor="stock-target-note" optional>
          <input
            id="stock-target-note"
            className="input"
            type="text"
            maxLength={LIMITS.stockTargetNoteMax}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="mis. stok cadangan untuk event"
            data-testid="stock-target-note"
          />
        </Field>

        <FormError message={error} />
      </form>
    </Modal>
  );
}
