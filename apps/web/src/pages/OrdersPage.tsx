import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { sortOrdersByPriority } from '@toram/core';
import type { Order } from '@toram/core';
import { OrderCard } from '../components/OrderCard.js';
import { Button, EmptyState, PageHeader } from '../components/ui.js';
import { OrderFormModal } from '../components/modals/EntityModals.js';
import { DeliveryModal } from '../components/modals/RecordModals.js';
import { useAppStore } from '../store/appStore.js';

type OrderFilter = 'aktif' | 'selesai' | 'batal' | 'semua';

const FILTERS: Array<{ value: OrderFilter; label: string }> = [
  { value: 'aktif', label: 'Aktif' },
  { value: 'selesai', label: 'Selesai' },
  { value: 'batal', label: 'Batal' },
  { value: 'semua', label: 'Semua' },
];

export function OrdersPage() {
  const navigate = useNavigate();
  const orders = useAppStore((s) => s.orders);
  const customers = useAppStore((s) => s.customers);
  const derived = useAppStore((s) => s.derived);

  const [filter, setFilter] = useState<OrderFilter>('aktif');
  const [formOpen, setFormOpen] = useState(false);
  const [deliveryOrderId, setDeliveryOrderId] = useState<string | null>(null);

  const groups = useMemo(() => {
    const active: Order[] = [];
    const done: Order[] = [];
    const cancelled: Order[] = [];
    for (const order of orders) {
      const info = derived.orders.get(order.id);
      if (order.cancelledAt) cancelled.push(order);
      else if ((info?.remainingUnits ?? order.quantityUnits) <= 0) done.push(order);
      else active.push(order);
    }
    const byRecent = (a: Order, b: Order) => b.updatedAt.localeCompare(a.updatedAt);
    const sortedActive = sortOrdersByPriority(active);
    const sortedDone = [...done].sort(byRecent);
    const sortedCancelled = [...cancelled].sort(byRecent);
    const all: Record<OrderFilter, Order[]> = {
      aktif: sortedActive,
      selesai: sortedDone,
      batal: sortedCancelled,
      semua: [...sortedActive, ...sortedDone, ...sortedCancelled],
    };
    return { all, counts: { aktif: active.length, selesai: done.length, batal: cancelled.length, semua: orders.length } };
  }, [orders, derived]);

  const visible = groups.all[filter];

  return (
    <div className="page">
      <PageHeader
        title="Pesanan"
        subtitle="Pesanan pelanggan dengan pengiriman bertahap; urut berdasarkan tenggat terdekat."
        actions={
          <Button variant="amber" icon="plus" onClick={() => setFormOpen(true)} data-testid="new-order">
            Buat Pesanan
          </Button>
        }
      />

      <div className="chips" role="tablist" aria-label="Filter status pesanan">
        {FILTERS.map((item) => (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={filter === item.value}
            className={`chip${filter === item.value ? ' active' : ''}`}
            onClick={() => setFilter(item.value)}
            data-testid={`order-filter-${item.value}`}
          >
            {item.label} <span className="count">{groups.counts[item.value]}</span>
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        filter === 'aktif' && customers.length === 0 && orders.length === 0 ? (
          <EmptyState
            icon="users"
            title="Belum ada pelanggan"
            description="Tambahkan pelanggan (nama IGN) terlebih dahulu, lalu buat pesanan pertama. Sisa pesanan akan otomatis disarankan pembagiannya ke akun farming."
            action={
              <div className="btn-group" style={{ justifyContent: 'center' }}>
                <Button variant="amber" icon="userPlus" onClick={() => navigate('/customers')}>
                  Tambah Pelanggan
                </Button>
                <Button variant="secondary" icon="plus" onClick={() => setFormOpen(true)}>
                  Buat Pesanan
                </Button>
              </div>
            }
          />
        ) : (
          <EmptyState
            icon="orders"
            title={
              filter === 'aktif'
                ? 'Tidak ada pesanan aktif'
                : filter === 'selesai'
                  ? 'Belum ada pesanan selesai'
                  : filter === 'batal'
                    ? 'Tidak ada pesanan batal'
                    : 'Belum ada pesanan'
            }
            description={
              filter === 'aktif'
                ? 'Semua pesanan sudah selesai atau dibatalkan. Buat pesanan baru bila ada pelanggan yang memesan lagi.'
                : filter === 'selesai'
                  ? 'Pesanan akan berstatus selesai otomatis begitu semua jumlahnya terkirim.'
                  : filter === 'batal'
                    ? 'Pesanan yang dibatalkan tetap tersimpan di sini sebagai riwayat.'
                    : 'Buat pesanan pertama untuk pelanggan.'
            }
            action={
              filter === 'aktif' || filter === 'semua' ? (
                <Button variant="amber" icon="plus" onClick={() => setFormOpen(true)}>
                  Buat Pesanan
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <div className="order-list">
          {visible.map((order) => (
            <OrderCard key={order.id} order={order} onDeliver={(o) => setDeliveryOrderId(o.id)} />
          ))}
        </div>
      )}

      {formOpen ? <OrderFormModal onClose={() => setFormOpen(false)} /> : null}
      {deliveryOrderId ? <DeliveryModal orderId={deliveryOrderId} onClose={() => setDeliveryOrderId(null)} /> : null}
    </div>
  );
}
