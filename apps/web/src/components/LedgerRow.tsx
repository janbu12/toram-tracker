import type { LedgerEntry } from '@toram/core';
import { Badge, Button } from './ui.js';
import { ItemAvatar } from './ItemPicker.js';
import { describeLedgerEntry } from '../lib/ledgerView.js';
import { useAppStore } from '../store/appStore.js';

export interface LedgerRowProps {
  entry: LedgerEntry;
  /** Tampilkan tanggal lengkap (bukan hanya jam) — dipakai di detail pesanan. */
  showDate?: boolean;
  /** Bila diisi, entri yang masih aktif mendapat tombol "Batalkan". */
  onUndo?: (entry: LedgerEntry) => void;
  undoing?: boolean;
}

/** Satu baris histori transaksi (dipakai di halaman Histori dan detail pesanan). */
export function LedgerRow({ entry, showDate = false, onUndo, undoing = false }: LedgerRowProps) {
  const items = useAppStore((s) => s.items);
  const accounts = useAppStore((s) => s.accounts);
  const orders = useAppStore((s) => s.orders);
  const customers = useAppStore((s) => s.customers);
  const ledger = useAppStore((s) => s.ledger);
  const language = useAppStore((s) => s.settings.language);

  const view = describeLedgerEntry(entry, { items, accounts, orders, customers, ledger }, { showDate, language });
  const canUndo = Boolean(onUndo) && !view.isReversal && !view.isReversed;

  return (
    <div
      className={`list-row static${view.isReversed ? ' reversed' : ''}`}
      data-testid="ledger-row"
      data-entry-id={entry.id}
      data-kind={entry.kind}
    >
      <ItemAvatar name={view.itemName} origin={view.item?.origin ?? 'seed'} />
      <div className="row-main">
        <div className="row-title">
          <Badge tone={view.tone}>{view.kindLabel}</Badge>
          <span>{view.itemName}</span>
          {view.isReversed ? <Badge tone="slate">Dibatalkan</Badge> : null}
        </div>
        <div className="row-sub">{view.summary}</div>
        {entry.note ? <div className="row-sub">Catatan: {entry.note}</div> : null}
      </div>
      {canUndo && onUndo ? (
        <Button variant="ghost" size="sm" icon="undo" onClick={() => onUndo(entry)} loading={undoing} aria-label={`Batalkan ${view.kindLabel} ${view.itemName}`}>
          Batalkan
        </Button>
      ) : null}
    </div>
  );
}
