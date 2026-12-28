import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import { APP_NAME } from '@toram/core';
import {
  applyColorTheme,
  COLOR_THEME_STORAGE_KEY,
  DEFAULT_COLOR_THEME,
  isColorTheme,
} from './lib/colorTheme.js';
import { AuthModal, ConflictsModal, GuestPromptModal, StackNoticesModal } from './components/AuthModals.js';
import { Icon } from './components/Icons.js';
import { Layout } from './components/Layout.js';
import { Button, EmptyState } from './components/ui.js';
import { AccountsPage } from './pages/AccountsPage.js';
import { CustomersPage } from './pages/CustomersPage.js';
import { HistoryPage } from './pages/HistoryPage.js';
import { HomePage } from './pages/HomePage.js';
import { ItemsPage } from './pages/ItemsPage.js';
import { OrderDetailPage } from './pages/OrderDetailPage.js';
import { OrdersPage } from './pages/OrdersPage.js';
import { PrivacyPage } from './pages/PrivacyPage.js';
import { SettingsPage } from './pages/SettingsPage.js';
import { StockPage } from './pages/StockPage.js';
import { useAppStore } from './store/appStore.js';

/**
 * Penjaga inisialisasi tingkat modul: React StrictMode memanggil efek dua kali
 * di mode pengembangan, sedangkan `init()` cukup dijalankan sekali per muat halaman.
 */
let initStarted = false;

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function NotFoundPage() {
  return (
    <div className="page">
      <EmptyState
        icon="search"
        title="Halaman tidak ditemukan"
        description="Alamat yang kamu buka tidak tersedia di Toram Tracker. Periksa kembali tautannya atau kembali ke Beranda."
        action={
          <Link to="/" className="btn btn-primary">
            Kembali ke Beranda
          </Link>
        }
      />
    </div>
  );
}

function Splash({ children }: { children: ReactNode }) {
  return (
    <div className="splash">
      <img src="/icon-192.png" alt="" />
      <h1>{APP_NAME}</h1>
      {children}
    </div>
  );
}

export function App() {
  const status = useAppStore((s) => s.status);
  const error = useAppStore((s) => s.error);
  const init = useAppStore((s) => s.init);

  useEffect(() => {
    if (initStarted) return;
    initStarted = true;
    void init();
  }, [init]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== COLOR_THEME_STORAGE_KEY) return;
      const theme = isColorTheme(event.newValue) ? event.newValue : DEFAULT_COLOR_THEME;
      applyColorTheme(theme);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Jam aplikasi: perbarui `now` tiap 30 detik dan saat tab kembali aktif,
  // agar hari gift, tenggat, dan masa berlaku tiket mengikuti waktu nyata.
  useEffect(() => {
    const tick = () => useAppStore.getState().tick();
    const timer = window.setInterval(tick, 30_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') tick();
    };
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Heartbeat kehadiran tiap 60 detik selama login dan tab terlihat,
  // plus saat tab kembali aktif. Server menganggap "aktif sekarang" bila sinyal < 3 menit.
  useEffect(() => {
    const beat = () => {
      const state = useAppStore.getState();
      if (state.auth.authenticated && document.visibilityState === 'visible') void state.heartbeat();
    };
    const timer = window.setInterval(beat, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') beat();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Saat koneksi kembali: kirim antrean, segarkan katalog dan konfigurasi.
  useEffect(() => {
    const onOnline = () => {
      const state = useAppStore.getState();
      void state.refreshConfig();
      if (state.auth.authenticated) {
        void state.syncNow(false);
        void state.refreshMySubmissions();
      }
      void state.syncCatalog(true);
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);

  if (status === 'loading') {
    return (
      <Splash>
        <div className="row gap-sm small" role="status" data-testid="app-loading">
          <span className="spinner" aria-hidden="true" /> Menyiapkan katalog item dan data lokal…
        </div>
      </Splash>
    );
  }

  if (status === 'error') {
    return (
      <Splash>
        <div className="form-error" role="alert" style={{ maxWidth: 480 }} data-testid="app-init-error">
          <Icon name="alert" size={17} style={{ flex: 'none', marginTop: 1 }} />
          <span className="wrap-anywhere">Data lokal gagal dimuat: {error ?? 'Kesalahan tidak diketahui.'}</span>
        </div>
        <div className="hint" style={{ maxWidth: 480 }}>
          Pastikan penyimpanan peramban (IndexedDB) tidak diblokir dan ruang penyimpanan masih cukup, lalu coba lagi.
        </div>
        <Button
          variant="primary"
          icon="sync"
          onClick={() => {
            initStarted = true;
            void init();
          }}
          data-testid="app-retry"
        >
          Coba Lagi
        </Button>
      </Splash>
    );
  }

  return (
    <BrowserRouter>
      <ScrollToTop />
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="/orders/:orderId" element={<OrderDetailPage />} />
          <Route path="/accounts" element={<AccountsPage />} />
          <Route path="/customers" element={<CustomersPage />} />
          <Route path="/stock" element={<StockPage />} />
          <Route path="/items" element={<ItemsPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
      <AuthModal />
      <GuestPromptModal />
      <ConflictsModal />
      <StackNoticesModal />
    </BrowserRouter>
  );
}
