import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  DELIVERY_METHOD_LABELS,
  describeDueDate,
  effectiveStackSize,
  formatQty,
  formatSpina,
  getOrderDerived,
  itemDisplayName,
} from '@toram/core';
import type { Order } from '@toram/core';
import { Icon } from './Icons.js';
import { Badge, Button, DueBadge, ProgressBar, StatusBadge } from './ui.js';
import { useAppStore } from '../store/appStore.js';

/** Kartu ringkas satu pesanan: status, tenggat, progres, dan aksi pengiriman. */
export function OrderCard({
  order,
  onDeliver,
  extra,
}: {
  order: Order;
  onDeliver?: (order: Order) => void;
  extra?: ReactNode;
}) {
  const now = useAppStore((s) => s.now);
  const derived = useAppStore((s) => s.derived);
  const items = useAppStore((s) => s.items);
  const customers = useAppStore((s) => s.customers);
  const language = useAppStore((s) => s.settings.language);

  const item = items.find((candidate) => candidate.id === order.itemId) ?? null;
  const customer = customers.find((candidate) => candidate.id === order.customerId) ?? null;
  const stack = effectiveStackSize(item, order);
  const itemName = item ? itemDisplayName(item, language) : `Item #${order.itemId}`;
  const info = derived.orders.get(order.id) ?? getOrderDerived(derived, order.id);
  const active = !order.cancelledAt && info.status !== 'selesai';
  const dueTone = active ? describeDueDate(order.dueDate, now).tone : 'normal';
  const cardClass = `order-card${dueTone === 'overdue' ? ' is-overdue' : dueTone === 'today' ? ' is-today' : ''}`;
  const allocated = order.cancelledAt ? 0 : info.reservedTotalUnits;

  return (
    <article className={cardClass} data-testid="order-card" data-order-id={order.id}>
      <div className="oc-top">
        <div className="grow">
          <div className="oc-title">
            <span>{itemName}</span>
            <StatusBadge status={info.status} />
          </div>
          <div className="oc-meta">
            {customer?.nameIGN ?? 'Pelanggan tidak ditemukan'} · {DELIVERY_METHOD_LABELS[order.deliveryMethod]} ·{' '}
            {formatSpina(order.price)}
          </div>
        </div>
        {!order.cancelledAt ? <DueBadge dueDate={order.dueDate} now={now} /> : null}
      </div>

      <div className="oc-numbers">
        <span>
          Pesanan <b>{formatQty(order.quantityUnits, stack)}</b>
        </span>
        <span>
          Terkirim <b>{formatQty(info.deliveredUnits, stack)}</b>
        </span>
        <span>
          Sisa <b>{formatQty(info.remainingUnits, stack)}</b>
        </span>
        {active && allocated > 0 ? (
          <span>
            Dialokasikan <b>{formatQty(allocated, stack)}</b>
          </span>
        ) : null}
        {order.paidAt ? (
          <span>
            <Badge tone="teal">
              <Icon name="coin" size={12} /> Lunas
            </Badge>
          </span>
        ) : null}
      </div>

      <ProgressBar
        value={info.deliveredUnits}
        max={order.quantityUnits}
        tone={order.cancelledAt ? 'red' : info.status === 'selesai' ? 'teal' : 'teal'}
        label={`Progres pengiriman ${item ? itemName : 'pesanan'}`}
      />

      {extra}

      <div className="oc-foot">
        <Link to={`/orders/${order.id}`} className="btn btn-secondary btn-sm">
          Lihat detail <Icon name="chevronRight" size={15} />
        </Link>
        {onDeliver && active && info.remainingUnits > 0 ? (
          <Button variant="primary" size="sm" icon="send" onClick={() => onDeliver(order)}>
            Catat Kirim
          </Button>
        ) : null}
      </div>
    </article>
  );
}
