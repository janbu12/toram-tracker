import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { APP_NAME, APP_VERSION, formatWibDateTime } from '@toram/core';
import { Icon } from './Icons.js';
import type { IconName } from './Icons.js';
import { ThemePopover, ThemeStrip } from './ThemeSwitcher.js';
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
  { to: '/customers', label: 'Pelanggan', icon: 'users' },
  { to: '/stock', label: 'Stok', icon: 'package' },
  { to: '/accounts', label: 'Akun', icon: 'accounts' },
  { to: '/items', label: 'Database Item', icon: 'database' },
  { to: '/history', label: 'Histori', icon: 'history' },
];

const SYSTEM_NAV: NavItem[] = [
  { to: '/settings', label: 'Pengaturan', icon: 'settings' },
  { to: '/privacy', label: 'Privasi', icon: 'shield' },
];

const BOTTOM_NAV: NavItem[] = [
  { to: '/', label: 'Beranda', icon: 'home', end: true },
  { to: '/orders', label: 'Pesanan', icon: 'orders' },
  { to: '/customers', label: 'Pelanggan', icon: 'users' },
  { to: '/stock', label: 'Stok', icon: 'package' },
  { to: '/accounts', label: 'Akun', icon: 'accounts' },
];

const MOBILE_MENU_NAV: NavItem[] = [
  { to: '/items', label: 'Database Item', icon: 'database' },
  { to: '/history', label: 'Histori', icon: 'history' },
  { to: '/settings', label: 'Pengaturan', icon: 'settings' },
  { to: '/privacy', label: 'Privasi', icon: 'shield' },
];

const ROUTE_TITLES: Array<{ match: (path: string) => boolean; title: string }> = [
  { match: (p) => p === '/', title: 'Beranda' },
  { match: (p) => p.startsWith('/orders/'), title: 'Detail Pesanan' },
  { match: (p) => p.startsWith('/orders'), title: 'Pesanan' },
  { match: (p) => p.startsWith('/customers'), title: 'Pelanggan' },
  { match: (p) => p.startsWith('/stock'), title: 'Stok' },
  { match: (p) => p.startsWith('/accounts'), title: 'Akun' },
  { match: (p) => p.startsWith('/items'), title: 'Database Item' },
  { match: (p) => p.startsWith('/history'), title: 'Histori' },
  { match: (p) => p.startsWith('/settings'), title: 'Pengaturan' },
  { match: (p) => p.startsWith('/privacy'), title: 'Privasi' },
];

function pageTitleFor(pathname: string): string {
  return ROUTE_TITLES.find((entry) => entry.match(pathname))?.title ?? APP_NAME;
}

function SideLink({ item, badge }: { item: NavItem; badge?: number }) {
  return (
    <NavLink to={item.to} end={item.end} className={({ isActive }) => `side-link${isActive ? ' active' : ''}`}>
      <Icon name={item.icon} size={18} />
      <span>{item.label}</span>
      {badge && badge > 0 ? <span className="side-badge">{badge}</span> : null}
    </NavLink>
  );
}

interface MoreSheetProps {
  open: boolean;
  onClose: () => void;
  isAdmin: boolean;
  pendingCount: number;
  authenticated: boolean;
  userName: string;
  userEmail: string;
  syncLabel: string;
  dotClass: string;
  catalogCursor: number;
  lastSyncAt: string | null;
  syncing: boolean;
  online: boolean;
  onLogin: () => void;
  onSync: () => void;
}

function MoreSheet({
  open,
  onClose,
  isAdmin,
  pendingCount,
  authenticated,
  userName,
  userEmail,
  syncLabel,
  dotClass,
  catalogCursor,
  lastSyncAt,
  syncing,
  online,
  onLogin,
  onSync,
}: MoreSheetProps) {
  useEscape(open, onClose);
  const sheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const timer = window.setTimeout(() => sheetRef.current?.focus(), 0);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.clearTimeout(timer);
      if (prevFocus?.isConnected) prevFocus.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="more-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="more-sheet" role="dialog" aria-modal="true" aria-label="Menu & akun" tabIndex={-1} ref={sheetRef}>
        <div className="handle" />
        <div className="row-between" style={{ marginBottom: 12 }}>
          <div className="row gap-sm">
            <img src="/icon-192.png" alt="" width={28} height={28} style={{ borderRadius: 6 }} />
            <div>
              <div className="small strong">{APP_NAME}</div>
              <div className="tiny muted">v{APP_VERSION}</div>
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={onClose} aria-label="Tutup menu">
            <Icon name="x" size={18} />
          </button>
        </div>

        <div className="sheet-account">
          {authenticated ? (
            <div className="stack-sm">
              <div className="row gap-sm">
                <span className="item-avatar" style={{ width: 34, height: 34, fontSize: 13 }} aria-hidden="true">
                  {(userName || userEmail || '?').slice(0, 1).toUpperCase()}
                </span>
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="small strong wrap-anywhere">{userName || 'Pemain'}</div>
                  <div className="tiny muted wrap-anywhere">{userEmail}</div>
                </div>
              </div>
              <div className="row wrap gap-xs">
                <NavLink to="/settings" className="btn btn-secondary btn-sm" onClick={onClose}>
                  <Icon name="settings" size={14} /> Kelola Akun
                </NavLink>
                {isAdmin ? (
                  <a href="/admin" className="btn btn-primary btn-sm" data-testid="mobile-menu-admin-link">
                    <Icon name="shield" size={14} /> Panel Admin
                  </a>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="row-between wrap gap-sm">
              <div>
                <div className="small strong">Mode tamu</div>
                <div className="tiny muted">Login Google untuk sinkronisasi</div>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  onClose();
                  onLogin();
                }}
                data-testid="mobile-menu-login"
              >
                <Icon name="logIn" size={15} /> Masuk
              </button>
            </div>
          )}
        </div>

        <div className="sheet-section-label">Menu lainnya</div>
        <div className="more-grid">
          {MOBILE_MENU_NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `more-link${isActive ? ' active' : ''}`}
              onClick={onClose}
            >
              <Icon name={item.icon} size={18} />
              <span>{item.label}</span>
              {item.to === '/items' && pendingCount > 0 ? (
                <span className="badge badge-amber" style={{ marginLeft: 'auto' }}>
                  {pendingCount}
                </span>
              ) : null}
            </NavLink>
          ))}
          {isAdmin ? (
            <a href="/admin" className="more-link more-link-admin">
              <Icon name="shield" size={18} />
              <span>Panel Admin</span>
            </a>
          ) : null}
        </div>

        <div className="sheet-section-label">Tema warna</div>
        <ThemeStrip />

        <div className="sheet-sync">
          <div className="row-between wrap gap-xs">
            <div className="sync-line">
              <span className={`dot ${dotClass}`} />
              <span className="tiny">{syncLabel}</span>
            </div>
            <button
              type="button"
              className="link-btn tiny"
              onClick={onSync}
              disabled={syncing || !online}
            >
              <Icon name="sync" size={13} /> Sinkronkan
            </button>
          </div>
          <div className="tiny muted">
            Katalog v{catalogCursor}
            {lastSyncAt ? ` · ${formatWibDateTime(lastSyncAt)}` : ''}
          </div>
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
  const isAdmin = Boolean(auth.authenticated && auth.user?.role === 'admin');
  const currentTitle = pageTitleFor(location.pathname);

  // Tutup sheet menu setiap kali rute berubah.
  useEffect(() => {
    setMoreOpen(false);
  }, [location.pathname]);

  const dotClass =
    syncing || !online ? 'warn' : syncError || conflictCount > 0 ? 'err' : lastSyncAt ? 'ok' : '';
  const syncLabel = !online
    ? 'Offline — lokal aman'
    : auth.authenticated
      ? syncing
        ? 'Menyinkronkan…'
        : conflictCount > 0
          ? `${conflictCount} konflik sinkron`
          : syncError
            ? 'Sinkron gagal'
            : pendingMutations > 0
              ? `${pendingMutations} belum terkirim`
              : lastSyncAt
                ? 'Tersinkron'
                : 'Siap sinkron'
      : syncing
        ? 'Memperbarui katalog…'
        : syncError
          ? 'Sinkron katalog gagal'
          : 'Mode tamu (lokal)';

  return (
    <div className="app-frame">
      <a className="skip-link" href="#main-content">
        Lewati ke konten
      </a>

      <aside className="sidebar" aria-label="Navigasi utama">
        <Link to="/" className="brand" style={{ textDecoration: 'none', color: 'inherit' }}>
          <img src="/icon-192.png" alt="" width={34} height={34} />
          <div>
            <div className="brand-name">{APP_NAME}</div>
            <div className="brand-tag">Catatan farmer spina</div>
          </div>
        </Link>

        <nav className="side-nav">
          <div className="side-section first">Utama</div>
          {MAIN_NAV.map((item) => (
            <SideLink key={item.to} item={item} badge={item.to === '/items' ? pendingCount : undefined} />
          ))}

          <div className="side-section">Sistem</div>
          {SYSTEM_NAV.map((item) => (
            <SideLink key={item.to} item={item} />
          ))}
          {isAdmin ? (
            <a href="/admin" className="side-link side-link-admin" data-testid="admin-panel-link">
              <Icon name="shield" size={18} />
              <span>Panel Admin</span>
              <Icon name="external" size={13} style={{ marginLeft: 'auto', opacity: 0.75 }} />
            </a>
          ) : null}
        </nav>

        <div className="side-theme">
          <div className="side-section">Tema</div>
          <ThemeStrip />
        </div>

        <div className="side-foot">
          <div className="row-between gap-xs">
            <div className="sync-line" data-testid="sync-status">
              <span className={`dot ${dotClass}`} />
              <span>{syncLabel}</span>
            </div>
            <button
              type="button"
              className="btn-sync-icon"
              onClick={() => void syncCatalog(false)}
              disabled={syncing || !online}
              title="Sinkronkan katalog"
              aria-label="Sinkronkan katalog"
            >
              <Icon name="sync" size={14} />
            </button>
          </div>
          <div className="tiny muted">
            Katalog v{catalogCursor} · app v{APP_VERSION}
          </div>
          {lastSyncAt ? <div className="tiny faint">Terakhir {formatWibDateTime(lastSyncAt)}</div> : null}
        </div>
      </aside>

      <div className="app-content">
        <header className="topbar" aria-label="Bilah atas">
          <div className="topbar-left">
            <Link to="/" className="topbar-brand" aria-label={APP_NAME}>
              <img src="/icon-192.png" alt="" width={28} height={28} />
              <span className="topbar-title">{currentTitle}</span>
            </Link>
            <span className="topbar-crumb" aria-hidden="true">
              {currentTitle}
            </span>
          </div>

          <div className="topbar-right">
            <div className="topbar-sync hide-mobile" title={lastSyncAt ? `Terakhir ${formatWibDateTime(lastSyncAt)}` : undefined}>
              <span className={`dot ${dotClass}`} />
              <span>{syncLabel}</span>
            </div>

            <ThemePopover compact={false} />

            {isAdmin ? (
              <a
                href="/admin"
                className="btn btn-soft btn-sm topbar-admin"
                aria-label="Buka Panel Admin"
                data-testid="topbar-admin-link"
              >
                <Icon name="shield" size={15} />
                <span className="hide-mobile">Panel Admin</span>
              </a>
            ) : null}

            <div data-testid="account-chip" className="topbar-account">
              {auth.authenticated && auth.user ? (
                <Link to="/settings" className="account-pill" title={auth.user.email}>
                  <span className="account-pill-avatar" aria-hidden="true">
                    {(auth.user.name || auth.user.email || '?').slice(0, 1).toUpperCase()}
                  </span>
                  <span className="account-pill-name hide-mobile" data-testid="account-chip-name">
                    {auth.user.name || 'Pemain'}
                  </span>
                </Link>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={openAuthModal}
                  data-testid="sidebar-login"
                >
                  <Icon name="logIn" size={15} />
                  <span>Masuk</span>
                </button>
              )}
            </div>

            <button
              type="button"
              className="btn btn-ghost btn-icon topbar-menu-btn"
              onClick={() => setMoreOpen(true)}
              aria-label="Buka menu dan pengaturan"
              aria-expanded={moreOpen}
              data-testid="mobile-menu-trigger"
            >
              <Icon name="menu" size={20} />
              {pendingCount > 0 ? <span className="topbar-menu-dot" aria-hidden="true" /> : null}
            </button>
          </div>
        </header>

        <main className="main" id="main-content" tabIndex={-1}>
          {!online ? (
            <div className="conn-bar" role="status" data-testid="offline-banner">
              <Icon name="info" size={15} /> Kamu sedang offline. Semua data tetap tersimpan di perangkat ini.
            </div>
          ) : null}
          {blockedMessage && !auth.authenticated ? (
            <div className="conn-bar conn-bar-err" role="alert">
              <Icon name="alert" size={15} /> {blockedMessage}
            </div>
          ) : null}
          <AnnouncementsBanner />
          <Outlet />
        </main>
      </div>

      <nav className="bottom-nav" aria-label="Navigasi bawah">
        {BOTTOM_NAV.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => (isActive ? 'active' : '')}>
            <Icon name={item.icon} size={20} />
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>

      <MoreSheet
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        isAdmin={isAdmin}
        pendingCount={pendingCount}
        authenticated={Boolean(auth.authenticated && auth.user)}
        userName={auth.user?.name ?? ''}
        userEmail={auth.user?.email ?? ''}
        syncLabel={syncLabel}
        dotClass={dotClass}
        catalogCursor={catalogCursor}
        lastSyncAt={lastSyncAt}
        syncing={syncing}
        online={online}
        onLogin={openAuthModal}
        onSync={() => void syncCatalog(false)}
      />
      <ToastViewport />
    </div>
  );
}
