import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { effectiveStackSize, formatCustomerSummary, formatSpina, getOrderDerived, itemDisplayName, orderSummaryLine } from '@toram/core';
import type { Customer, SummaryOrder } from '@toram/core';
import { Icon } from '../components/Icons.js';
import { Button, DueBadge, EmptyState, PageHeader, StatusBadge } from '../components/ui.js';
import { CustomerFormModal } from '../components/modals/EntityModals.js';
import { copyText } from '../lib/clipboard.js';
import { useAppStore } from '../store/appStore.js';

export function CustomersPage() {
  const customers = useAppStore((s) => s.customers);
  const orders = useAppStore((s) => s.orders);
  const items = useAppStore((s) => s.items);
  const derived = useAppStore((s) => s.derived);
  const language = useAppStore((s) => s.settings.language);
  const now = useAppStore((s) => s.now);
  const toast = useAppStore((s) => s.toast);

  const [formState, setFormState] = useState<{ customer: Customer | null } | null>(null);
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  /** Semua pesanan (kecuali batal) dalam bentuk ringkasan siap salin. */
  const summaryOrders = useMemo<SummaryOrder[]>(() => {
    const list: SummaryOrder[] = [];
    for (const order of orders) {
      const item = items.find((candidate) => candidate.id === order.itemId);
      if (!item) continue;
      const info = derived.orders.get(order.id) ?? getOrderDerived(derived, order.id);
      list.push({
        order,
        derived: { deliveredUnits: info.deliveredUnits, remainingUnits: info.remainingUnits, status: info.status },
        item: {
          id: item.id,
          name: itemDisplayName(item, language),
          stackSize: effectiveStackSize(item, order),
        },
      });
    }
    return list;
  }, [orders, items, derived, language]);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('id-ID');
    const sorted = [...customers].sort((a, b) => a.nameIGN.localeCompare(b.nameIGN, 'id'));
    if (!q) return sorted;
    return sorted.filter(
      (customer) =>
        customer.nameIGN.toLocaleLowerCase('id-ID').includes(q) || customer.note.toLocaleLowerCase('id-ID').includes(q),
    );
  }, [customers, query]);

  async function copySummary(customer: Customer) {
    const text = formatCustomerSummary(customer, summaryOrders);
    const ok = await copyText(text);
    if (ok) {
      setCopiedId(customer.id);
      window.setTimeout(() => setCopiedId((current) => (current === customer.id ? null : current)), 2000);
      toast(`Ringkasan ${customer.nameIGN} disalin — siap ditempel ke chat.`, 'success');
    } else {
      toast('Gagal menyalin ke papan klip. Coba lagi dari peramban yang mendukung.', 'error');
    }
  }

  return (
    <div className="page">
      <PageHeader
        title="Pelanggan"
        subtitle="Daftar pelanggan dan ringkasan semua pesanannya yang bisa disalin sebagai bukti."
        actions={
          <Button variant="primary" icon="userPlus" onClick={() => setFormState({ customer: null })} data-testid="new-customer">
            Tambah Pelanggan
          </Button>
        }
      />

      {customers.length === 0 ? (
        <EmptyState
          icon="users"
          title="Belum ada pelanggan"
          description="Tambahkan pelanggan dengan nama IGN-nya. Setelah itu kamu bisa membuat pesanan dan menyalin ringkasan pengiriman per pelanggan."
          action={
            <Button variant="primary" icon="userPlus" onClick={() => setFormState({ customer: null })}>
              Tambah Pelanggan
            </Button>
          }
        />
      ) : (
        <>
          {customers.length > 3 ? (
            <div className="search-bar">
              <span className="search-icon">
                <Icon name="search" size={18} />
              </span>
              <input
                className="input"
                type="search"
                placeholder="Cari nama IGN atau catatan pelanggan…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="Cari pelanggan"
                data-testid="customer-search"
              />
            </div>
          ) : null}

          {filtered.length === 0 ? (
            <EmptyState
              icon="search"
              title="Pelanggan tidak ditemukan"
              description={`Tidak ada pelanggan yang cocok dengan “${query.trim()}”.`}
              action={
                <Button variant="secondary" onClick={() => setQuery('')}>
                  Hapus pencarian
                </Button>
              }
            />
          ) : (
            <div className="stack">
              {filtered.map((customer) => {
                const customerOrders = summaryOrders
                  .filter((entry) => entry.order.customerId === customer.id && entry.derived.status !== 'batal')
                  .sort(
                    (a, b) =>
                      a.order.dueDate.localeCompare(b.order.dueDate) ||
                      a.order.createdAt.localeCompare(b.order.createdAt) ||
                      a.order.id.localeCompare(b.order.id),
                  );
                const activeCount = customerOrders.filter((entry) => entry.derived.status !== 'selesai').length;
                const doneCount = customerOrders.length - activeCount;
                return (
                  <article className="card stack-sm" key={customer.id} data-testid="customer-card" data-customer-id={customer.id}>
                    <div className="row-between wrap gap-sm">
                      <div className="grow">
                        <div className="row wrap gap-sm">
                          <h2 style={{ fontSize: 17, fontWeight: 720 }}>{customer.nameIGN}</h2>
                          {activeCount > 0 ? <span className="badge badge-blue">{activeCount} aktif</span> : null}
                          {doneCount > 0 ? <span className="badge badge-teal">{doneCount} selesai</span> : null}
                        </div>
                        {customer.note ? <div className="small muted">{customer.note}</div> : null}
                      </div>
                      <div className="row gap-xs">
                        <Button
                          variant="soft"
                          size="sm"
                          icon={copiedId === customer.id ? 'check' : 'copy'}
                          onClick={() => void copySummary(customer)}
                          data-testid={`copy-customer-${customer.id}`}
                        >
                          {copiedId === customer.id ? 'Tersalin' : 'Salin ringkasan'}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="edit"
                          onClick={() => setFormState({ customer })}
                          aria-label={`Ubah pelanggan ${customer.nameIGN}`}
                        />
                      </div>
                    </div>

                    {customerOrders.length === 0 ? (
                      <div className="small muted">Belum ada pesanan untuk pelanggan ini.</div>
                    ) : (
                      <div className="list" style={{ boxShadow: 'none' }}>
                        {customerOrders.map(({ order, derived: info, item }) => (
                          <Link
                            key={order.id}
                            to={`/orders/${order.id}`}
                            className="list-row clickable"
                            data-testid="customer-order-row"
                          >
                            <div className="row-main">
                              <div className="row-title">
                                <span>{item.name}</span>
                                <StatusBadge status={info.status} />
                                {info.status !== 'selesai' ? <DueBadge dueDate={order.dueDate} now={now} /> : null}
                              </div>
                              <div className="row-sub">{orderSummaryLine(order, info, item)}</div>
                            </div>
                            <div className="right">
                              <div className="small strong nowrap">{formatSpina(order.price)}</div>
                              {order.paidAt ? <div className="tiny muted">Lunas</div> : null}
                            </div>
                            <Icon name="chevronRight" size={16} style={{ color: 'var(--faint)', flex: 'none' }} />
                          </Link>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {formState ? <CustomerFormModal customer={formState.customer} onClose={() => setFormState(null)} /> : null}
    </div>
  );
}
