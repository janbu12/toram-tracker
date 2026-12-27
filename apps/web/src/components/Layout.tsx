import { useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { APP_NAME, APP_VERSION, formatWibDateTime } from '@toram/core';
import { Icon } from './Icons.js';
import type { IconName } from './Icons.js';
import { ToastViewport } from './ui.js';
import { pendingMutationCount, useAppStore } from '../store/appStore.js';
import { useUiStore } from '../store/uiStore.js';
import { useEscape, useOnline } from '../lib/hooks.js';

interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  end?: boolean;
}

const MAIN_NAV: NavItem[] = [
  { to: '/', label: 'Beranda', icon: 'home', end: true },
  { to: '/orders', label: 'Pesanan', icon: 'orders' },
  { to: '/accounts', label: 'Akun', icon: 'accounts' },
  { to: '/items', label: 'Item', icon: 'package' },
  { to: '/customers', label: 'Pelanggan', icon: 'users' },
  { to: '/history', label: 'Histori', icon: 'history' },
];

const MORE_NAV: NavItem[] = [
  { to: '/customers', label: 'Pelanggan', icon: 'users' },
  { to: '/history', label: 'Histori', icon: 'history' },
  { to: '/settings', label: 'Pengaturan', icon: 'settings' },
  { to: '/privacy', label: 'Privasi', icon: 'shield' },
];

const BOTTOM_NAV: NavItem[] = [
  { to: '/', label: 'Beranda', icon: 'home', end: true },
  { to: '/orders', label: 'Pesanan', icon: 'orders' },
  { to: '/accounts', label: 'Akun', icon: 'accounts' },
  { to: '/items', label: 'Item', icon: 'package' },
];

function SideLink({ item, badge }: { item: NavItem; badge?: number }) {
  return (
    <NavLink to={item.to} end={item.end} className={({ isActive }) => `side-link${isActive ? ' active' : ''}`}>
      <Icon name={item.icon} size={18} />
      <span>{item.label}</span>
      {badge && badge > 0 ? <span className="side-badge">{badge}</span> : null}
    </NavLink>
  );
}

function MoreSheet({ open, onClose, pendingCount }: { open: boolean; onClose: () => void; pendingCount: number }) {
  useEscape(open, onClose);
  if (!open) return null;
  return (
    <div
      className="more-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="more-sheet" role="dialog" aria-modal="true" aria-label="Menu lainnya">
        <div className="handle" />
        <div className="more-grid">
          {MORE_NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `more-link${isActive ? ' active' : ''}`}
              onClick={onClose}
            >
              <Icon name={item.icon} size={19} />
              <span>{item.label}</span>
              {item.to === '/items' && pendingCount > 0 ? (
                <span className="badge badge-amber" style={{ marginLeft: 'auto' }}>
                  {pendingCount}
                </span>
              ) : null}
            </NavLink>
          ))}
        </div>
      </div>
    </div>
  );
}

const DISMISSED_KEY = 'toram-dismissed-announcements';

function loadDismissed(): string[] {
  try {
    const raw = window.localStorage.getItem(DISMISSED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function AnnouncementsBanner() {
  const announcements = useAppStore((s) => s.announcements);
  const now = useAppStore((s) => s.now);
  const [dismissed, setDismissed] = useState<string[]>(() => loadDismissed());

  const visible = useMemo(
    () =>
      announcements.filter((a) => {
        if (!a.active) return false;
        if (a.expiresAt && new Date(a.expiresAt).getTime() <= now) return false;
        return !dismissed.includes(a.id);
      }),
    [announcements, now, dismissed],
  );

  if (visible.length === 0) return null;

  function dismiss(id: string) {
    setDismissed((current) => {
      const next = [...current, id];
      try {
        window.localStorage.setItem(DISMISSED_KEY, JSON.stringify(next.slice(-50)));
      } catch {
        // abaikan bila penyimpanan diblokir
      }
      return next;
    });
  }

  return (
    <div className="stack-sm" style={{ marginBottom: 12 }} data-testid="announcement-banner">
      {visible.map((announcement) => (
        <div key={announcement.id} className="form-info" role="status" style={{ alignItems: 'flex-start' }}>
          <Icon name="info" size={17} style={{ flex: 'none', marginTop: 1 }} />
          <span className="grow wrap-anywhere">{announcement.message}</span>
          <button
            type="button"
            className="toast-close"
            aria-label="Tutup pengumuman"
            onClick={() => dismiss(announcement.id)}
            data-testid="announcement-dismiss"
          >
            <Icon name="x" size={15} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function Layout() {
  const online = useOnline();
  const location = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);

  const syncing = useAppStore((s) => s.syncing);
  const lastSyncAt = useAppStore((s) => s.lastSyncAt);
  const syncError = useAppStore((s) => s.syncError);
  const catalogCursor = useAppStore((s) => s.catalogCursor);
  const pendingSubmissions = useAppStore((s) => s.submissions.filter((sub) => sub.status === 'menunggu').length);
  const pendingMutations = useAppStore((s) => pendingMutationCount(s));
  const conflictCount = useAppStore((s) => s.conflicts.length);
  const auth = useAppStore((s) => s.auth);
  const blockedMessage = useAppStore((s) => s.blockedMessage);
  const syncCatalog = useAppStore((s) => s.syncCatalog);
  const openAuthModal = useUiStore((s) => s.openAuthModal);

  const pendingCount = pendingSubmissions + pendingMutations;

  // Tutup sheet "Lainnya" setiap kali rute berubah.
  useEffect(() => {
    setMoreOpen(false);
  }, [location.pathname]);

  const catalogSyncing = syncing && !auth.authenticated;
  const dotClass =
    syncing || !online ? 'warn' : syncError || conflictCount > 0 ? 'err' : lastSyncAt ? 'ok' : '';
  const syncLabel = !online
    ? 'Offline — data lokal aman'
    : auth.authenticated
      ? syncing
        ? 'Menyinkronkan data…'
        : conflictCount > 0
          ? `${conflictCount} konflik perlu diselesaikan`
          : syncError
            ? 'Sinkron data gagal'
            : pendingMutations > 0
              ? `${pendingMutations} perubahan menunggu terkirim`
              : lastSyncAt
                ? 'Data tersinkron'
                : 'Siap sinkron'
      : catalogSyncing
        ? 'Menyinkronkan katalog…'
        : syncError
          ? 'Sinkron katalog gagal'
          : 'Mode tamu — data hanya di perangkat ini';

  const catalogLabel = syncing
    ? 'Menyinkronkan katalog…'
    : !online
      ? 'Katalog lokal'
      : syncError
        ? 'Sinkron katalog gagal'
        : lastSyncAt
          ? 'Katalog tersinkron'
          : 'Katalog lokal siap';

  return (
    <div className="app-frame">
      <a className="skip-link" href="#main-content">
        Lewati ke konten
      </a>
      <aside className="sidebar" aria-label="Navigasi utama">
        <div className="brand">
          <img src="/icon-192.png" alt="" width={38} height={38} />
          <div>
            <div className="brand-name">{APP_NAME}</div>
            <div className="brand-tag">Catatan farmer spina</div>
          </div>
        </div>

        <div className="card card-flat stack-sm" style={{ padding: '9px 11px', background: 'var(--surface-2)' }} data-testid="account-chip">
          {auth.authenticated && auth.user ? (
            <>
              <div className="row gap-sm" style={{ alignItems: 'center', minWidth: 0 }}>
                <span className="item-avatar" style={{ width: 30, height: 30, fontSize: 13 }} aria-hidden="true">
                  {(auth.user.name || auth.user.email || '?').slice(0, 1).toUpperCase()}
                </span>
                <div style={{ minWidth: 0 }}>
                  <div className="small strong wrap-anywhere" data-testid="account-chip-name">
                    {auth.user.name || 'Pemain'}
                  </div>
                  <div className="tiny muted wrap-anywhere">{auth.user.email}</div>
                </div>
              </div>
              <div className="tiny muted">
                Tersinkron ke akun Google ·{' '}
                <NavLink to="/settings" className="link-btn">
                  Kelola akun
                </NavLink>
              </div>
              {auth.user.role === 'admin' ? (
                <a href="/admin" className="btn btn-secondary btn-sm" data-testid="admin-panel-link">
                  <Icon name="shield" size={15} /> Buka Panel Admin
                </a>
              ) : null}
            </>
          ) : (
            <>
              <div className="row gap-sm" style={{ alignItems: 'center' }}>
                <span className="item-avatar" style={{ width: 30, height: 30, fontSize: 13 }} aria-hidden="true">
                  <Icon name="shield" size={15} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div className="small strong">Mode tamu</div>
                  <div className="tiny muted">Data tersimpan lokal</div>
                </div>
              </div>
              {blockedMessage ? (
                <div className="tiny wrap-anywhere" style={{ color: 'var(--red)' }} role="alert">
                  {blockedMessage}
                </div>
              ) : null}
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={openAuthModal}
                data-testid="sidebar-login"
              >
                <Icon name="logout" size={15} /> Masuk dengan Google
              </button>
            </>
          )}
        </div>

        <nav className="side-nav">
          {MAIN_NAV.map((item) => (
            <SideLink key={item.to} item={item} badge={item.to === '/items' ? pendingCount : undefined} />
          ))}
          <div className="side-section">Lainnya</div>
          <SideLink item={{ to: '/settings', label: 'Pengaturan', icon: 'settings' }} />
          <SideLink item={{ to: '/privacy', label: 'Privasi', icon: 'shield' }} />
        </nav>
        <div className="side-foot">
          <div className="sync-line" data-testid="sync-status">
            <span className={`dot ${dotClass}`} />
            <span>{syncLabel}</span>
          </div>
          <div className="sync-line">
            <span className={`dot ${catalogSyncing || !online ? 'warn' : syncError ? 'err' : 'ok'}`} />
            <span>{catalogLabel}</span>
          </div>
          <span>
            Katalog v{catalogCursor}
            {lastSyncAt ? ` · ${formatWibDateTime(lastSyncAt)}` : ''}
          </span>
          <span>
            v{APP_VERSION} · data tersimpan lokal
          </span>
          <button
            type="button"
            className="link-btn"
            onClick={() => void syncCatalog(false)}
            disabled={syncing || !online}
            style={{ alignSelf: 'flex-start', marginTop: 2 }}
          >
            <Icon name="sync" size={13} /> Sinkronkan katalog
          </button>
        </div>
      </aside>

      <main className="main" id="main-content" tabIndex={-1}>
        {!online ? (
          <div className="conn-bar" role="status" data-testid="offline-banner">
            <Icon name="info" size={15} /> Kamu sedang offline. Semua data tetap tersimpan di perangkat ini.
          </div>
        ) : null}
        <AnnouncementsBanner />
        <Outlet />
      </main>

      <nav className="bottom-nav" aria-label="Navigasi bawah">
        {BOTTOM_NAV.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => (isActive ? 'active' : '')}>
            <Icon name={item.icon} size={21} />
            <span>{item.label}</span>
          </NavLink>
        ))}
        <button type="button" onClick={() => setMoreOpen(true)} aria-label="Menu lainnya" aria-expanded={moreOpen}>
          <Icon name="menu" size={21} />
          <span>Lainnya</span>
          {pendingCount > 0 ? <span className="nav-badge">{pendingCount}</span> : null}
        </button>
      </nav>

      <MoreSheet open={moreOpen} onClose={() => setMoreOpen(false)} pendingCount={pendingCount} />
      <ToastViewport />
    </div>
  );
}
