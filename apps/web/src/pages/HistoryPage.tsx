import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatWibDateWithWeekday, wibDateKey } from '@toram/core';
import type { LedgerEntry } from '@toram/core';
import { LedgerRow } from '../components/LedgerRow.js';
import { Button, ConfirmDialog, EmptyState, PageHeader, domainErrorText } from '../components/ui.js';
import { describeLedgerEntry } from '../lib/ledgerView.js';
import { useAppStore } from '../store/appStore.js';

type HistoryFilter = 'semua' | LedgerEntry['kind'];

const FILTERS: Array<{ value: HistoryFilter; label: string }> = [
  { value: 'semua', label: 'Semua' },
  { value: 'farming', label: 'Farming' },
  { value: 'transfer', label: 'Transfer' },
  { value: 'gift_pending', label: 'Tandai Gift' },
  { value: 'gift_claim', label: 'Pengambilan Gift' },
  { value: 'delivery', label: 'Pengiriman' },
  { value: 'correction', label: 'Koreksi' },
  { value: 'reversal', label: 'Pembatalan' },
];

const PAGE_SIZE = 60;

interface DayGroup {
  key: string;
  label: string;
  entries: LedgerEntry[];
}

export function HistoryPage() {
  const ledger = useAppStore((s) => s.ledger);
  const items = useAppStore((s) => s.items);
  const accounts = useAppStore((s) => s.accounts);
  const orders = useAppStore((s) => s.orders);
  const customers = useAppStore((s) => s.customers);
  const reverseEntry = useAppStore((s) => s.reverseEntry);
  const toast = useAppStore((s) => s.toast);

  const [filter, setFilter] = useState<HistoryFilter>('semua');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [undoTarget, setUndoTarget] = useState<LedgerEntry | null>(null);
  const [undoing, setUndoing] = useState(false);

  const counts = useMemo(() => {
    const result: Record<HistoryFilter, number> = {
      semua: ledger.length,
      farming: 0,
      transfer: 0,
      gift_pending: 0,
      gift_claim: 0,
      delivery: 0,
      correction: 0,
      reversal: 0,
    };
    for (const entry of ledger) result[entry.kind] += 1;
    return result;
  }, [ledger]);

  const sorted = useMemo(
    () =>
      [...ledger]
        .filter((entry) => filter === 'semua' || entry.kind === filter)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)),
    [ledger, filter],
  );

  const visible = useMemo(() => sorted.slice(0, visibleCount), [sorted, visibleCount]);

  const groups = useMemo<DayGroup[]>(() => {
    const list: DayGroup[] = [];
    let current: DayGroup | null = null;
    for (const entry of visible) {
      const ts = Date.parse(entry.createdAt);
      const key = Number.isNaN(ts) ? 'tidak-diketahui' : wibDateKey(ts);
      const label = Number.isNaN(ts) ? 'Tanggal tidak diketahui' : formatWibDateWithWeekday(ts);
      if (!current || current.key !== key) {
        current = { key, label, entries: [] };
        list.push(current);
      }
      current.entries.push(entry);
    }
    return list;
  }, [visible]);

  function changeFilter(next: HistoryFilter) {
    setFilter(next);
    setVisibleCount(PAGE_SIZE);
  }

  async function confirmUndo() {
    if (!undoTarget) return;
    setUndoing(true);
    const result = await reverseEntry(undoTarget.id);
    setUndoing(false);
    setUndoTarget(null);
    if (!result.ok) toast(domainErrorText(result.errors), 'error');
  }

  const activeFilterLabel = FILTERS.find((entry) => entry.value === filter)?.label ?? 'Semua';
  const remaining = sorted.length - visible.length;
  const undoTargetView = undoTarget
    ? describeLedgerEntry(undoTarget, { items, accounts, orders, customers, ledger }, { showDate: true })
    : null;

  return (
    <div className="page">
      <PageHeader
        title="Histori"
        subtitle="Semua farming, transfer, status gift, pengiriman, koreksi stok, dan pembatalan tercatat permanen."
      />

      {ledger.length === 0 ? (
        <EmptyState
          icon="history"
          title="Belum ada histori"
          description="Setiap transaksi yang kamu catat — farming, transfer, status gift, pengiriman, koreksi stok, dan pembatalan — akan muncul di sini secara permanen. Histori tidak pernah dihapus; kesalahan input dibatalkan dengan mencatat entri pembalik."
          action={
            <Link to="/" className="btn btn-primary">
              Mulai dari Beranda
            </Link>
          }
        />
      ) : (
        <>
          <div className="chips" role="tablist" aria-label="Filter jenis transaksi">
            {FILTERS.map((entry) => (
              <button
                key={entry.value}
                type="button"
                role="tab"
                aria-selected={filter === entry.value}
                className={`chip${filter === entry.value ? ' active' : ''}`}
                onClick={() => changeFilter(entry.value)}
                data-testid={`history-filter-${entry.value}`}
              >
                {entry.label} <span className="count">{counts[entry.value]}</span>
              </button>
            ))}
          </div>

          <div className="hint">
            Menampilkan {sorted.length.toLocaleString('id-ID')} dari {ledger.length.toLocaleString('id-ID')} catatan
            {filter !== 'semua' ? ` · jenis ${activeFilterLabel}` : ''}, terbaru lebih dulu. Tekan <b>Batalkan</b> pada entri
            yang masih aktif untuk mengoreksi kesalahan input; entri asal tetap tersimpan.
          </div>

          {sorted.length === 0 ? (
            <EmptyState
              icon="history"
              title={`Belum ada transaksi ${activeFilterLabel.toLowerCase()}`}
              description="Pilih filter lain untuk melihat jenis transaksi yang berbeda."
              action={
                <Button variant="secondary" onClick={() => changeFilter('semua')}>
                  Lihat semua histori
                </Button>
              }
            />
          ) : (
            <div className="stack">
              {groups.map((group) => (
                <section className="stack-sm" key={group.key} data-testid="history-group" data-day={group.key}>
                  <div className="row-between wrap gap-sm">
                    <h2 style={{ fontSize: 15, fontWeight: 730 }}>{group.label}</h2>
                    <span className="small muted">
                      {group.entries.length} catatan
                    </span>
                  </div>
                  <div className="list">
                    {group.entries.map((entry) => (
                      <LedgerRow
                        key={entry.id}
                        entry={entry}
                        onUndo={(target) => setUndoTarget(target)}
                        undoing={undoing && undoTarget?.id === entry.id}
                      />
                    ))}
                  </div>
                </section>
              ))}

              {remaining > 0 ? (
                <div className="center stack-sm">
                  <Button
                    variant="secondary"
                    icon="chevronDown"
                    onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
                    data-testid="history-more"
                  >
                    Tampilkan lebih banyak ({remaining.toLocaleString('id-ID')} lagi)
                  </Button>
                  <span className="small muted">
                    Menampilkan {visible.length.toLocaleString('id-ID')} dari {sorted.length.toLocaleString('id-ID')} catatan
                  </span>
                </div>
              ) : null}
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={undoTarget !== null}
        title="Batalkan transaksi ini?"
        message={
          <>
            <b>{undoTargetView?.kindLabel ?? 'Transaksi'}</b>
            {undoTargetView?.itemName ? ` untuk ${undoTargetView.itemName}` : ''} ({undoTargetView?.flow ?? ''}) akan
            dibatalkan. Stok, kuota gift, dan sisa pesanan dihitung ulang otomatis. Entri asal tidak dihapus — pembatalan
            dicatat sebagai entri baru di histori.
            {undoTarget?.kind === 'delivery' ? (
              <div style={{ marginTop: 8 }}>
                Pengiriman yang dibatalkan mengembalikan stok ke akun pengirim, memulihkan sisa pesanan, dan mengembalikan kuota
                gift bila kiriman itu memakai kuota.
              </div>
            ) : null}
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
