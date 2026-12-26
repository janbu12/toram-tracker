import { useMemo } from 'react';
import { effectiveStackSize, formatQty, isTicketActive, suggestAllocations } from '@toram/core';
import type { Order } from '@toram/core';
import { Icon } from './Icons.js';
import { Button } from './ui.js';
import { useAppStore } from '../store/appStore.js';

/**
 * Kotak saran pembagian sisa pesanan ke akun farming (water-filling, dibatasi
 * kuota gift untuk pesanan jalur gift). Dipakai di Beranda dan detail pesanan.
 */
export function SuggestionBox({
  order,
  onApply,
  applying = false,
  showApply = true,
}: {
  order: Order;
  onApply?: () => void;
  applying?: boolean;
  showApply?: boolean;
}) {
  const accounts = useAppStore((s) => s.accounts);
  const orders = useAppStore((s) => s.orders);
  const ledger = useAppStore((s) => s.ledger);
  const stockTargets = useAppStore((s) => s.stockTargets);
  const gameSettings = useAppStore((s) => s.gameSettings);
  const items = useAppStore((s) => s.items);
  const now = useAppStore((s) => s.now);

  const suggestion = useMemo(
    () =>
      suggestAllocations({
        accounts,
        orders,
        ledger,
        stockTargets,
        settings: gameSettings,
        items,
        orderId: order.id,
        now,
      }),
    [accounts, orders, ledger, stockTargets, gameSettings, items, order.id, now],
  );

  const item = items.find((candidate) => candidate.id === order.itemId) ?? null;
  const stack = effectiveStackSize(item, order);
  if (order.cancelledAt) return null;

  const farmingAccounts = accounts.filter((a) => a.role === 'farming' && !a.archivedAt);
  if (farmingAccounts.length === 0) {
    return (
      <div className="form-info">
        <Icon name="info" size={17} style={{ flex: 'none', marginTop: 1 }} />
        <span>Belum ada akun farming aktif. Tambahkan akun farming agar sisa pesanan bisa disarankan pembagiannya.</span>
      </div>
    );
  }
  if (suggestion.remainingUnits <= 0) return null;

  const accountName = (accountId: string): string => accounts.find((a) => a.id === accountId)?.name ?? 'Akun';
  const targets = suggestion.targets.filter((target) => target.targetUnits > 0);
  const cappedAccounts = suggestion.targets.filter((target) => target.capped);
  const giftCapped = order.deliveryMethod === 'gift' && stack !== null;

  return (
    <div
      style={{
        background: 'var(--surface-2)',
        border: '1px solid var(--border)',
        borderRadius: 12,
        padding: '10px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
      data-testid="suggestion-box"
    >
      <div className="row-between wrap gap-sm">
        <div className="small">
          <span className="strong">Saran target hari ini</span>{' '}
          <span className="muted">
            · sisa {formatQty(suggestion.remainingUnits, stack)} dibagi rata ke {farmingAccounts.length} akun farming
          </span>
        </div>
        {showApply && onApply ? (
          <Button
            size="sm"
            variant="soft"
            icon="target"
            onClick={onApply}
            loading={applying}
            data-testid="apply-suggestion"
          >
            Terapkan saran
          </Button>
        ) : null}
      </div>

      {targets.length > 0 ? (
        <div className="chips">
          {targets.map((target) => {
            const account = accounts.find((a) => a.id === target.accountId);
            const ticket = account ? isTicketActive(account, now) : false;
            return (
              <span
                key={target.accountId}
                className={`badge ${target.capped ? 'badge-amber' : 'badge-slate'}`}
                title={
                  target.capped
                    ? `Dibatasi sisa kuota gift hari ini${giftCapped ? '' : ' (tidak berlaku untuk jalur ini)'}`
                    : ticket
                      ? 'Tiket 30 hari aktif'
                      : undefined
                }
              >
                {accountName(target.accountId)} <b>{formatQty(target.targetUnits, stack)}</b>
                {target.capped ? ' · kuota' : ''}
              </span>
            );
          })}
        </div>
      ) : (
        <div className="small muted">Belum ada akun yang bisa diberi target untuk sisa pesanan ini.</div>
      )}

      {suggestion.capacityLimited ? (
        <div className="hint warn">
          <Icon name="alert" size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
          Kuota gift tidak cukup:{' '}
          {cappedAccounts.length > 0
            ? `${cappedAccounts.map((t) => accountName(t.accountId)).join(', ')} mencapai batas kuota hari ini sehingga `
            : ''}
          {formatQty(suggestion.unassignedUnits, stack)} belum terbagi. Tambah akun bertiket, ubah jalur ke trade, atau
          tunggu reset pukul {gameSettings.giftResetTime} WIB.
        </div>
      ) : null}
    </div>
  );
}
