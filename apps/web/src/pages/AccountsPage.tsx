import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  buildAccountOverviews,
  formatNumber,
  formatQty,
  formatWibDate,
  formatWibDateTime,
  isTicketActive,
  itemDisplayName,
  MAX_PENDING_GIFTS_PER_ACCOUNT,
} from '@toram/core';
import type { Account } from '@toram/core';
import { Icon } from '../components/Icons.js';
import { ItemAvatar } from '../components/ItemPicker.js';
import { Badge, Button, ConfirmDialog, EmptyState, PageHeader, ProgressBar, domainErrorText } from '../components/ui.js';
import { AccountFormModal } from '../components/modals/EntityModals.js';
import {
  ClaimGiftModal,
  CorrectionModal,
  FarmingModal,
  MarkGiftPendingModal,
  TransferModal,
} from '../components/modals/RecordModals.js';
import { useAppStore } from '../store/appStore.js';

type AccountFilter = 'aktif' | 'arsip';

const ROLE_ORDER: Record<Account['role'], number> = { farming: 0, gudang: 1 };

function accountInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return (words[0] ?? '?').slice(0, 2).toUpperCase();
  return `${(words[0] ?? '?').charAt(0)}${(words[1] ?? '').charAt(0)}`.toUpperCase();
}

export function AccountsPage() {
  const accounts = useAppStore((s) => s.accounts);
  const items = useAppStore((s) => s.items);
  const language = useAppStore((s) => s.settings.language);
  const gameSettings = useAppStore((s) => s.gameSettings);
  const derived = useAppStore((s) => s.derived);
  const now = useAppStore((s) => s.now);
  const setAccountArchived = useAppStore((s) => s.setAccountArchived);
  const toast = useAppStore((s) => s.toast);

  const [filter, setFilter] = useState<AccountFilter>('aktif');
  const [formState, setFormState] = useState<{ account: Account | null } | null>(null);
  const [farmingPreset, setFarmingPreset] = useState<{ accountId?: string; itemId?: number | null } | null>(null);
  const [transferPreset, setTransferPreset] = useState<{ fromAccountId?: string; itemId?: number | null } | null>(null);
  const [claimGiftPreset, setClaimGiftPreset] = useState<{ accountId: string; itemId?: number | null } | null>(null);
  const [markGiftPreset, setMarkGiftPreset] = useState<{ accountId: string; itemId: number } | null>(null);
  const [correctionPreset, setCorrectionPreset] = useState<{ accountId?: string; itemId?: number | null } | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<{ account: Account; archive: boolean } | null>(null);
  const [archiving, setArchiving] = useState(false);

  const activeAccounts = useMemo(
    () =>
      accounts
        .filter((account) => !account.archivedAt)
        .sort(
          (a, b) =>
            ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
            a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }) ||
            a.createdAt.localeCompare(b.createdAt),
        ),
    [accounts],
  );
  const archivedAccounts = useMemo(
    () =>
      accounts
        .filter((account) => account.archivedAt)
        .sort((a, b) => (b.archivedAt ?? '').localeCompare(a.archivedAt ?? '') || a.name.localeCompare(b.name, 'id')),
    [accounts],
  );

  const itemById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const overviews = useMemo(() => buildAccountOverviews(accounts, items, derived), [accounts, items, derived]);
  const overviewByAccount = useMemo(() => new Map(overviews.map((o) => [o.account.id, o])), [overviews]);

  const summary = useMemo(() => {
    let farmingCount = 0;
    let gudangCount = 0;
    let storageEntries = 0;
    let pendingGiftEntries = 0;
    let pendingGiftSends = 0;
    for (const account of activeAccounts) {
      if (account.role === 'farming') farmingCount += 1;
      else gudangCount += 1;
      const stocks = overviewByAccount.get(account.id)?.stocks ?? [];
      for (const stock of stocks) {
        if (stock.stockUnits > 0) storageEntries += 1;
        if (stock.pendingGiftUnits > 0) {
          pendingGiftEntries += 1;
          pendingGiftSends += stock.pendingGiftSends;
        }
      }
    }
    return { farmingCount, gudangCount, storageEntries, pendingGiftEntries, pendingGiftSends };
  }, [activeAccounts, overviewByAccount]);

  const visible = filter === 'aktif' ? activeAccounts : archivedAccounts;

  async function confirmArchive() {
    if (!archiveTarget) return;
    setArchiving(true);
    const result = await setAccountArchived(archiveTarget.account.id, archiveTarget.archive);
    setArchiving(false);
    setArchiveTarget(null);
    if (!result.ok) toast(domainErrorText(result.errors), 'error');
  }

  function renderAccount(account: Account) {
    const overview = overviewByAccount.get(account.id);
    const quota = derived.quotas.get(account.id);
    const archived = Boolean(account.archivedAt);
    const ticketActive = !archived && isTicketActive(account, now);
    const ticketEnds = account.ticketActiveUntil ? Date.parse(account.ticketActiveUntil) : null;
    const ticketExpired = ticketEnds !== null && !Number.isNaN(ticketEnds) && ticketEnds <= now;
    const stocks = overview?.stocks ?? [];
    const pendingGiftSends = stocks.reduce((sum, stock) => sum + stock.pendingGiftSends, 0);
    const quotaWarn = Boolean(quota && quota.used > quota.limit);
    const isFarming = account.role === 'farming';

    return (
      <article
        className="card account-card"
        key={account.id}
        data-testid="account-card"
        data-account-id={account.id}
        data-role={account.role}
      >
        <div className="account-head">
          <div className={`account-avatar${account.role === 'gudang' ? ' gudang' : ''}`} aria-hidden="true">
            {accountInitials(account.name)}
          </div>
          <div className="grow">
            <div className="row wrap gap-sm">
              <h2 style={{ fontSize: 17, fontWeight: 720 }}>{account.name}</h2>
              <Badge tone={isFarming ? 'teal' : 'violet'}>
                <Icon name={isFarming ? 'sprout' : 'accounts'} size={12} /> {isFarming ? 'Farming' : 'Gudang'}
              </Badge>
              {archived ? (
                <Badge tone="slate">
                  <Icon name="archive" size={12} /> Diarsipkan
                </Badge>
              ) : ticketActive ? (
                <Badge tone="amber" title={ticketEnds !== null ? `Tiket aktif sampai ${formatWibDateTime(ticketEnds)}` : undefined}>
                  <Icon name="ticket" size={12} /> Tiket aktif
                </Badge>
              ) : ticketExpired ? (
                <Badge tone="slate">
                  <Icon name="ticket" size={12} /> Tiket berakhir
                </Badge>
              ) : (
                <Badge tone="slate">Tanpa tiket</Badge>
              )}
            </div>
            <div className="small muted">
              {archived
                ? `Diarsipkan ${account.archivedAt ? formatWibDate(account.archivedAt) : ''} · riwayat dan stok tetap tersimpan`
                : ticketActive && ticketEnds !== null
                  ? `30-Day Ticket aktif sampai ${formatWibDateTime(ticketEnds)} WIB — gift tanpa batas kuota`
                  : ticketExpired && ticketEnds !== null
                    ? `Tiket berakhir ${formatWibDateTime(ticketEnds)} — kembali memakai kuota gift harian`
                    : isFarming
                      ? 'Akun farming: kumpulkan hasil farming lalu transfer ke gudang atau kirim ke pelanggan.'
                      : 'Akun gudang: menyimpan stok hasil transfer dan bisa mengirim pesanan.'}
            </div>
            {!isFarming ? (
              <div className={`inbox-meter${pendingGiftSends >= MAX_PENDING_GIFTS_PER_ACCOUNT ? ' is-full' : pendingGiftSends > 0 ? ' has-pending' : ''}`} role="status" data-testid="account-gift-inbox-count">
                <div className="row-between wrap gap-xs small">
                  <span className="strong">
                    <Icon name="gift" size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                    Inbox gift belum diambil
                  </span>
                  <span className="mono">
                    {pendingGiftSends}/{MAX_PENDING_GIFTS_PER_ACCOUNT} kiriman
                  </span>
                </div>
                <ProgressBar
                  thin
                  value={Math.min(pendingGiftSends, MAX_PENDING_GIFTS_PER_ACCOUNT)}
                  max={MAX_PENDING_GIFTS_PER_ACCOUNT}
                  tone={pendingGiftSends >= MAX_PENDING_GIFTS_PER_ACCOUNT ? 'red' : pendingGiftSends > 0 ? 'amber' : 'teal'}
                  label={`Inbox gift ${account.name}`}
                />
                <div className="tiny muted">
                  Kapasitas tersisa {formatNumber(Math.max(0, MAX_PENDING_GIFTS_PER_ACCOUNT - pendingGiftSends), { integer: true })} kiriman · tidak reset berkala
                </div>
              </div>
            ) : null}
          </div>
          <div className="row gap-xs">
            <Button
              size="sm"
              variant="ghost"
              icon="edit"
              onClick={() => setFormState({ account })}
              aria-label={`Ubah akun ${account.name}`}
            />
            {archived ? (
              <Button
                size="sm"
                variant="soft"
                icon="undo"
                onClick={() => setArchiveTarget({ account, archive: false })}
                data-testid="account-restore"
              >
                Aktifkan
              </Button>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                icon="archive"
                onClick={() => setArchiveTarget({ account, archive: true })}
                aria-label={`Arsipkan akun ${account.name}`}
                data-testid="account-archive"
              />
            )}
          </div>
        </div>

        {!archived && quota ? (
          ticketActive ? (
            <div className="quota-box unlimited" data-testid="account-quota" data-unlimited="true">
              <div className="q-head">
                <span className="strong small">
                  <Icon name="ticket" size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                  Kuota gift — tanpa batas
                </span>
                <span className="q-value">∞</span>
              </div>
              <div className="small muted">
                Tiket 30 hari aktif. Gift dari akun ini tetap tercatat di histori, tetapi tidak memotong kuota harian.
              </div>
            </div>
          ) : (
            <div
              className={`quota-box${quotaWarn ? ' warn' : ''}`}
              data-testid="account-quota"
              data-used={quota.used}
              data-limit={quota.limit}
              data-remaining={quota.remaining}
            >
              <div className="q-head">
                <span className="strong small">Kuota gift hari ini</span>
                <span className="q-value">
                  {quotaWarn
                    ? `Melebihi kuota ${quota.used}/${quota.limit}`
                    : `Sisa ${formatNumber(quota.remaining, { integer: true })} dari ${formatNumber(quota.limit, { integer: true })}`}
                </span>
              </div>
              <ProgressBar
                thin
                value={Math.min(quota.used, quota.limit)}
                max={quota.limit}
                tone={quotaWarn ? 'red' : quota.remaining === 0 ? 'amber' : 'teal'}
                label={`Kuota gift ${account.name}`}
              />
              <div className="row-between wrap gap-sm small muted">
                <span>
                  Terpakai {formatNumber(quota.used, { integer: true })}/{formatNumber(quota.limit, { integer: true })} kiriman
                  {quotaWarn ? ` (lebih ${quota.overBy})` : ''}
                </span>
                <span>
                  <Icon name="clock" size={12} style={{ verticalAlign: '-2px', marginRight: 3 }} />
                  Reset pukul {gameSettings.giftResetTime} WIB
                </span>
              </div>
              {quotaWarn ? (
                <div className="hint warn" role="status">
                  <Icon name="alert" size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                  Kuota habis — pengiriman tetap boleh dicatat, tetapi sudah melewati batas harian. Kuota pulih pukul{' '}
                  {gameSettings.giftResetTime} WIB.
                </div>
              ) : null}
            </div>
          )
        ) : null}

        <div>
          <div className="row-between wrap gap-sm" style={{ marginBottom: 4 }}>
            <span className="small strong">Stok per item</span>
            {stocks.length > 0 ? (
              <Link to="/items" className="link-btn small">
                Cari item <Icon name="chevronRight" size={13} />
              </Link>
            ) : null}
          </div>
          {stocks.length === 0 ? (
            <div className="small muted">
              {archived
                ? 'Tidak ada stok tersisa di akun ini.'
                : isFarming
                  ? 'Belum ada stok. Catat hasil farming untuk akun ini.'
                  : 'Belum ada stok. Transfer stok dari akun farming ke akun gudang ini.'}
            </div>
          ) : (
            <div>
              {stocks.map((stock) => {
                const item = itemById.get(stock.itemId) ?? null;
                const stack = item?.stackSize ?? null;
                const displayName = item ? itemDisplayName(item, language) : `Item #${stock.itemId}`;
                return (
                  <div className="stock-row" key={stock.itemId} data-testid="account-stock-row" data-item-id={stock.itemId}>
                    <div className="stock-main">
                      <div className="row gap-sm" style={{ minWidth: 0 }}>
                        <ItemAvatar name={displayName} origin={item?.origin} size={34} />
                        <div className="grow" style={{ minWidth: 0 }}>
                          <div className="strong wrap-anywhere">{displayName}</div>
                          <div className="stock-pills">
                            <span className="stock-pill is-storage" data-testid="stock-pill-storage">
                              <Icon name="package" size={12} />
                              <span className="stock-pill-label">Storage</span>
                              <b className="numeric">{formatQty(stock.stockUnits, stack)}</b>
                              {stock.reservedUnits > 0 ? (
                                <span className="stock-pill-sub">
                                  · bebas {formatQty(stock.unreservedUnits, stack)} · dipesan {formatQty(stock.reservedUnits, stack)}
                                </span>
                              ) : null}
                            </span>
                            {stock.pendingGiftUnits > 0 ? (
                              <span className="stock-pill is-gift" data-testid="stock-pill-gift">
                                <Icon name="gift" size={12} />
                                <span className="stock-pill-label">Gift tertunda</span>
                                <b className="numeric">{formatQty(stock.pendingGiftUnits, stack)}</b>
                                <span className="stock-pill-sub">· {stock.pendingGiftSends} kiriman</span>
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    </div>
                    {!archived ? (
                      <div className="stock-actions">
                        {account.role === 'gudang' && stock.unreservedUnits > 0 ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            icon="gift"
                            onClick={() => setMarkGiftPreset({ accountId: account.id, itemId: stock.itemId })}
                            aria-label={`Tandai ${item ? displayName : 'item'} sebagai gift belum diambil`}
                            data-testid="account-stock-mark-gift"
                          >
                            Tandai Gift
                          </Button>
                        ) : null}
                        {stock.pendingGiftUnits > 0 ? (
                          <Button
                            size="sm"
                            variant="soft"
                            icon="gift"
                            onClick={() => setClaimGiftPreset({ accountId: account.id, itemId: stock.itemId })}
                            aria-label={`Ambil gift ${item ? displayName : 'item'} ke storage ${account.name}`}
                            data-testid="account-stock-claim-gift"
                          >
                            Ambil Gift
                          </Button>
                        ) : null}
                        {isFarming ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            icon="sprout"
                            onClick={() => setFarmingPreset({ accountId: account.id, itemId: stock.itemId })}
                            aria-label={`Catat farming ${item ? displayName : 'item'} di ${account.name}`}
                            data-testid="account-stock-farm"
                          />
                        ) : null}
                        <Button
                          size="sm"
                          variant="ghost"
                          icon="sliders"
                          onClick={() => setCorrectionPreset({ accountId: account.id, itemId: stock.itemId })}
                          aria-label={`Koreksi stok ${item ? displayName : 'item'} di ${account.name}`}
                          data-testid="account-stock-correct"
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {!archived ? (
          <div className="btn-group">
            {isFarming ? (
              <>
                <Button
                  size="sm"
                  variant="primary"
                  icon="sprout"
                  onClick={() => setFarmingPreset({ accountId: account.id })}
                  data-testid="account-action-farm"
                >
                  Catat Farming
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon="transfer"
                  onClick={() => setTransferPreset({ fromAccountId: account.id })}
                  data-testid="account-action-transfer"
                >
                  Transfer
                </Button>
              </>
            ) : null}
            <Button
              size="sm"
              variant="soft"
              icon="sliders"
              onClick={() => setCorrectionPreset({ accountId: account.id })}
              data-testid="account-action-correction"
            >
              Koreksi Stok
            </Button>
          </div>
        ) : null}
      </article>
    );
  }

  return (
    <div className="page">
      <PageHeader
        title="Akun"
        subtitle="Akun farming dan gudang: stok storage dan gift tertunda ditampilkan terpisah, bersama status tiket serta kuota gift."
        actions={
          <Button variant="primary" icon="plus" onClick={() => setFormState({ account: null })} data-testid="new-account">
            Tambah Akun
          </Button>
        }
      />

      {accounts.length === 0 ? (
        <EmptyState
          icon="accounts"
          title="Belum ada akun"
          description="Tambahkan akun farming untuk mengumpulkan hasil farming dan akun gudang untuk menyimpan stok. Tiket 30 hari bisa dicatat per akun agar kuota gift dihitung dengan benar."
          action={
            <Button variant="primary" icon="plus" onClick={() => setFormState({ account: null })}>
              Tambah Akun
            </Button>
          }
        />
      ) : (
        <>
          <section className="bento-kpis" aria-label="Ringkasan akun dan jenis stok">
            <div className="bento-kpi">
              <div className="bento-kpi-label">
                <Icon name="accounts" size={14} /> Akun aktif
              </div>
              <div className="bento-kpi-value numeric">{activeAccounts.length}</div>
              <div className="bento-kpi-sub">
                {summary.farmingCount} farming · {summary.gudangCount} gudang
              </div>
            </div>
            <div className="bento-kpi is-storage">
              <div className="bento-kpi-label">
                <Icon name="package" size={14} /> Stok Storage
              </div>
              <div className="bento-kpi-value numeric">{summary.storageEntries}</div>
              <div className="bento-kpi-sub">jenis item siap pakai</div>
            </div>
            <div className={`bento-kpi${summary.pendingGiftSends > 0 ? ' is-gift' : ''}`}>
              <div className="bento-kpi-label">
                <Icon name="gift" size={14} /> Gift tertunda
              </div>
              <div className="bento-kpi-value numeric">{formatNumber(summary.pendingGiftSends, { integer: true })}</div>
              <div className="bento-kpi-sub">
                {summary.pendingGiftSends > 0
                  ? `kiriman di ${summary.pendingGiftEntries} jenis item belum diambil`
                  : 'tidak ada gift menunggu'}
              </div>
            </div>
          </section>

          <div className="chips" role="tablist" aria-label="Filter akun">
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'aktif'}
              className={`chip${filter === 'aktif' ? ' active' : ''}`}
              onClick={() => setFilter('aktif')}
              data-testid="account-filter-aktif"
            >
              Aktif <span className="count">{activeAccounts.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'arsip'}
              className={`chip${filter === 'arsip' ? ' active' : ''}`}
              onClick={() => setFilter('arsip')}
              data-testid="account-filter-arsip"
            >
              Diarsipkan <span className="count">{archivedAccounts.length}</span>
            </button>
          </div>

          {visible.length === 0 ? (
            <EmptyState
              icon={filter === 'aktif' ? 'accounts' : 'archive'}
              title={filter === 'aktif' ? 'Tidak ada akun aktif' : 'Belum ada akun diarsipkan'}
              description={
                filter === 'aktif'
                  ? 'Semua akun sedang diarsipkan. Tambahkan akun baru atau aktifkan kembali akun dari tab Diarsipkan.'
                  : 'Akun yang diarsipkan tidak muncul di pilihan pencatatan, tetapi stok dan riwayatnya tetap tersimpan.'
              }
              action={
                filter === 'aktif' ? (
                  <Button variant="primary" icon="plus" onClick={() => setFormState({ account: null })}>
                    Tambah Akun
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="stack">{visible.map(renderAccount)}</div>
          )}
        </>
      )}

      {formState ? <AccountFormModal account={formState.account} onClose={() => setFormState(null)} /> : null}
      {farmingPreset ? (
        <FarmingModal
          onClose={() => setFarmingPreset(null)}
          initialAccountId={farmingPreset.accountId ?? null}
          initialItemId={farmingPreset.itemId ?? null}
        />
      ) : null}
      {transferPreset ? (
        <TransferModal
          onClose={() => setTransferPreset(null)}
          initialFromAccountId={transferPreset.fromAccountId ?? null}
          initialItemId={transferPreset.itemId ?? null}
        />
      ) : null}
      {claimGiftPreset ? (
        <ClaimGiftModal
          onClose={() => setClaimGiftPreset(null)}
          initialAccountId={claimGiftPreset.accountId}
          initialItemId={claimGiftPreset.itemId ?? null}
        />
      ) : null}
      {markGiftPreset ? (
        <MarkGiftPendingModal
          onClose={() => setMarkGiftPreset(null)}
          initialAccountId={markGiftPreset.accountId}
          initialItemId={markGiftPreset.itemId}
        />
      ) : null}
      {correctionPreset ? (
        <CorrectionModal
          onClose={() => setCorrectionPreset(null)}
          initialAccountId={correctionPreset.accountId ?? null}
          initialItemId={correctionPreset.itemId ?? null}
        />
      ) : null}

      <ConfirmDialog
        open={archiveTarget !== null}
        title={archiveTarget?.archive ? 'Arsipkan akun?' : 'Aktifkan kembali akun?'}
        message={
          archiveTarget?.archive ? (
            <>
              Akun <b>{archiveTarget.account.name}</b> akan diarsipkan. Akun ini tidak muncul di pilihan farming, transfer,
              pengiriman, dan alokasi pesanan. Stok, riwayat, dan pesanan yang sudah terkait tetap tersimpan dan bisa dilihat
              lagi kapan saja.
            </>
          ) : (
            <>
              Akun <b>{archiveTarget?.account.name}</b> akan aktif kembali dan bisa dipakai untuk mencatat farming, transfer,
              pengiriman, serta alokasi pesanan.
            </>
          )
        }
        confirmLabel={archiveTarget?.archive ? 'Arsipkan akun' : 'Aktifkan akun'}
        cancelLabel="Batal"
        tone={archiveTarget?.archive ? 'danger' : 'primary'}
        loading={archiving}
        onConfirm={() => void confirmArchive()}
        onClose={() => setArchiveTarget(null)}
      />
    </div>
  );
}
