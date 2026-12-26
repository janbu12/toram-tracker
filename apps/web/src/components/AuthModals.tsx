import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { formatWibDate, itemDisplayName } from '@toram/core';
import type { Order, SyncConflict } from '@toram/core';
import { Icon } from './Icons.js';
import { Button, Field, FormError, Modal, domainErrorText } from './ui.js';
import { useAppStore } from '../store/appStore.js';
import { useUiStore } from '../store/uiStore.js';

/* ------------------------------------------------------------------ */
/* Google Identity Services (GIS)                                      */
/* ------------------------------------------------------------------ */

interface GoogleCredentialResponse {
  credential?: string;
}

interface GoogleIdentityServices {
  accounts: {
    id: {
      initialize(config: {
        client_id: string;
        callback: (response: GoogleCredentialResponse) => void;
        ux_mode?: 'popup' | 'redirect';
        auto_select?: boolean;
      }): void;
      renderButton(parent: HTMLElement, options: Record<string, unknown>): void;
      cancel?: () => void;
      disableAutoSelect?: () => void;
    };
  };
}

function getGoogleIdentity(): GoogleIdentityServices | undefined {
  return (window as unknown as { google?: GoogleIdentityServices }).google;
}

const GIS_SCRIPT_ID = 'google-gsi-client';

function loadGisScript(): Promise<void> {
  if (getGoogleIdentity()?.accounts?.id) return Promise.resolve();
  const existing = document.getElementById(GIS_SCRIPT_ID) as HTMLScriptElement | null;
  if (existing) {
    return new Promise((resolve, reject) => {
      if (getGoogleIdentity()?.accounts?.id) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Skrip Google gagal dimuat.')), { once: true });
    });
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.id = GIS_SCRIPT_ID;
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Skrip Google gagal dimuat.'));
    document.head.appendChild(script);
  });
}

/* ------------------------------------------------------------------ */
/* Modal login                                                         */
/* ------------------------------------------------------------------ */

export function AuthModal() {
  const open = useUiStore((s) => s.authModalOpen);
  const close = useUiStore((s) => s.closeAuthModal);
  const authConfig = useAppStore((s) => s.authConfig);
  const blockedMessage = useAppStore((s) => s.blockedMessage);
  const loginWithGoogle = useAppStore((s) => s.loginWithGoogle);
  const loginWithTest = useAppStore((s) => s.loginWithTest);
  const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;

  const googleSlotRef = useRef<HTMLDivElement>(null);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [googleReady, setGoogleReady] = useState(false);
  const [testEmail, setTestEmail] = useState('');
  const [testName, setTestName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const googleClientId = authConfig.googleClientId;

  useEffect(() => {
    if (!open) {
      setError(null);
      setGoogleError(null);
      return;
    }
    if (!googleClientId) {
      setGoogleReady(false);
      return;
    }
    let cancelled = false;
    setGoogleError(null);
    loadGisScript()
      .then(() => {
        if (cancelled) return;
        const google = getGoogleIdentity();
        const slot = googleSlotRef.current;
        if (!google?.accounts?.id || !slot) {
          setGoogleError('Tombol login Google belum siap. Tutup lalu buka kembali dialog ini.');
          return;
        }
        google.accounts.id.initialize({
          client_id: googleClientId,
          callback: (response) => {
            const credential = response.credential;
            if (!credential) {
              setError('Google tidak mengirimkan kredensial login. Coba lagi.');
              return;
            }
            setBusy(true);
            setError(null);
            void loginWithGoogle(credential).then((result) => {
              setBusy(false);
              if (result.ok) close();
              else setError(domainErrorText(result.errors));
            });
          },
        });
        slot.innerHTML = '';
        google.accounts.id.renderButton(slot, {
          theme: 'outline',
          size: 'large',
          text: 'signin_with',
          shape: 'pill',
          width: 280,
        });
        setGoogleReady(true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setGoogleError(err instanceof Error ? err.message : 'Skrip Google gagal dimuat.');
      });
    return () => {
      cancelled = true;
    };
  }, [open, googleClientId, close, loginWithGoogle]);

  async function submitTest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const email = testEmail.trim();
    if (email === '') {
      setError('Isi email untuk login mode uji.');
      return;
    }
    setBusy(true);
    const result = await loginWithTest(email, testName.trim() === '' ? undefined : testName.trim());
    setBusy(false);
    if (result.ok) close();
    else setError(domainErrorText(result.errors));
  }

  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : close}
      title="Masuk dengan Google"
      subtitle="Sinkronkan catatan lintas perangkat dan kirim usulan item. Tanpa login kamu tetap bisa memakai semua fitur pencatatan secara lokal (mode tamu)."
      size="md"
      testId="auth-modal"
      footer={
        <Button variant="ghost" onClick={close} disabled={busy}>
          Nanti saja
        </Button>
      }
    >
      <div className="stack">
        {blockedMessage ? (
          <div className="form-warn" role="alert" data-testid="auth-blocked">
            <Icon name="alert" size={17} style={{ flex: 'none', marginTop: 1 }} />
            <span>{blockedMessage}</span>
          </div>
        ) : null}

        {!online ? (
          <div className="form-warn" role="alert">
            <Icon name="alert" size={17} style={{ flex: 'none', marginTop: 1 }} />
            <span>Kamu sedang offline. Login membutuhkan koneksi internet.</span>
          </div>
        ) : null}

        <div className="stack-sm">
          <div className="small strong">Masuk dengan akun Google</div>
          {googleClientId ? (
            <>
              <div ref={googleSlotRef} data-testid="google-signin-slot" style={{ minHeight: 44 }} />
              {googleError ? (
                <div className="form-warn" role="alert">
                  <Icon name="alert" size={17} style={{ flex: 'none', marginTop: 1 }} />
                  <span>{googleError}</span>
                </div>
              ) : !googleReady ? (
                <div className="hint">Memuat tombol login Google…</div>
              ) : null}
            </>
          ) : (
            <div className="form-info">
              <Icon name="info" size={17} style={{ flex: 'none', marginTop: 1 }} />
              <span>Login Google belum dikonfigurasi di server ini (GOOGLE_CLIENT_ID belum diisi).</span>
            </div>
          )}
        </div>

        {authConfig.testAuth ? (
          <form className="stack card card-flat" style={{ background: 'var(--surface-2)' }} onSubmit={submitTest} noValidate data-testid="test-login-form">
            <div>
              <div className="small strong">Login mode uji (server pengembangan)</div>
              <div className="hint">Hanya tersedia saat AUTH_TEST_MODE=true. Masukkan email untuk membuat/memakai akun pemain uji.</div>
            </div>
            <div className="form-grid cols-2">
              <Field label="Email" htmlFor="auth-test-email">
                <input
                  id="auth-test-email"
                  className="input"
                  type="email"
                  value={testEmail}
                  onChange={(event) => setTestEmail(event.target.value)}
                  placeholder="pemain@example.com"
                  autoComplete="off"
                  disabled={busy}
                  data-testid="test-login-email"
                />
              </Field>
              <Field label="Nama" htmlFor="auth-test-name" optional>
                <input
                  id="auth-test-name"
                  className="input"
                  type="text"
                  value={testName}
                  onChange={(event) => setTestName(event.target.value)}
                  placeholder="Nama pemain"
                  autoComplete="off"
                  disabled={busy}
                  data-testid="test-login-name"
                />
              </Field>
            </div>
            <Button
              variant="secondary"
              type="submit"
              icon="logout"
              loading={busy}
              disabled={!online}
              data-testid="test-login-submit"
            >
              Masuk dengan email uji
            </Button>
          </form>
        ) : null}

        <div className="hint">
          Dengan masuk, kamu menyetujui bahwa nama, email, jenis perangkat, dan waktu aktiftas terakhir dicatat agar admin
          bisa melihat daftar pemain aktif. Isi pesanan dan catatan farming-mu tidak dilihat admin. Baca{' '}
          <a href="/privacy">kebijakan privasi</a>.
        </div>

        <FormError message={error} />
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Modal data tamu saat login                                          */
/* ------------------------------------------------------------------ */

export function GuestPromptModal() {
  const guestPrompt = useAppStore((s) => s.guestPrompt);
  const resolveGuestPrompt = useAppStore((s) => s.resolveGuestPrompt);
  const accounts = useAppStore((s) => s.accounts.length);
  const customers = useAppStore((s) => s.customers.length);
  const orders = useAppStore((s) => s.orders.length);
  const ledger = useAppStore((s) => s.ledger.length);
  const [busy, setBusy] = useState<'upload' | 'discard' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function choose(upload: boolean) {
    setError(null);
    setBusy(upload ? 'upload' : 'discard');
    const result = await resolveGuestPrompt(upload);
    setBusy(null);
    if (!result.ok) setError(domainErrorText(result.errors));
  }

  return (
    <Modal
      open={guestPrompt}
      onClose={busy ? () => undefined : () => setGuestPromptDismissed()}
      title="Ada data tamu di perangkat ini"
      subtitle="Kamu masuk dengan akun yang berbeda dari pemilik data lokal ini. Pilih mau diapakan data yang tersimpan di perangkat."
      size="md"
      testId="guest-prompt-modal"
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => void choose(false)}
            loading={busy === 'discard'}
            disabled={busy !== null}
            data-testid="guest-discard"
          >
            Pakai data server saja
          </Button>
          <Button
            variant="primary"
            icon="upload"
            onClick={() => void choose(true)}
            loading={busy === 'upload'}
            disabled={busy !== null}
            data-testid="guest-upload"
          >
            Unggah data tamu
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="form-info">
          <Icon name="info" size={17} style={{ flex: 'none', marginTop: 1 }} />
          <span>
            Data di perangkat ini: <b>{accounts}</b> akun, <b>{customers}</b> pelanggan, <b>{orders}</b> pesanan,{' '}
            <b>{ledger}</b> catatan histori.
          </span>
        </div>
        <div className="small" style={{ color: 'var(--ink-2)' }}>
          <b>Unggah data tamu</b> akan mengirim data lokal ini ke akunmu. Data yang sudah ada di server tidak ditimpa; entri
          dengan ID yang sama dilewati. <b>Pakai data server saja</b> akan menghapus data tamu di perangkat ini lalu memuat
          data akunmu dari server.
        </div>
        <div className="hint">
          Bila kamu masuk dengan akun yang sama seperti sebelumnya, data lokal langsung dipakai dan disinkronkan tanpa dialog
          ini.
        </div>
        <FormError message={error} />
      </div>
    </Modal>
  );
}

// Penutupan paksa hanya lewat aksi store (tombol di footer); backdrop tidak menutup diam-diam.
function setGuestPromptDismissed(): void {
  // Sengaja tidak melakukan apa-apa: pengguna harus memilih salah satu tombol.
}

/* ------------------------------------------------------------------ */
/* Konflik sinkronisasi                                                */
/* ------------------------------------------------------------------ */

const COLLECTION_LABELS: Record<string, string> = {
  accounts: 'Akun',
  customers: 'Pelanggan',
  orders: 'Pesanan',
  allocations: 'Alokasi',
  ledger: 'Catatan histori',
  stockTargets: 'Target stok',
};

function conflictSummary(conflict: SyncConflict): string {
  if (conflict.collection === 'orders') {
    const server = conflict.server as Order | null;
    if (!server) return 'Pesanan ini sudah tidak ada di server.';
    return `Versi server: jumlah ${server.quantityUnits.toLocaleString('id-ID')} item, harga ${server.price.toLocaleString('id-ID')} spina, tenggat ${server.dueDate}.`;
  }
  return `Versi server (versi ${conflict.version}) lebih baru dari dasar perubahanmu.`;
}

export function ConflictsModal() {
  const conflicts = useAppStore((s) => s.conflicts);
  const resolveConflict = useAppStore((s) => s.resolveConflict);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const open = conflicts.length > 0;

  async function choose(mutationId: string, choice: 'server' | 'mine') {
    setError(null);
    setBusyId(mutationId);
    const result = await resolveConflict(mutationId, choice);
    setBusyId(null);
    if (!result.ok) setError(domainErrorText(result.errors));
  }

  return (
    <Modal
      open={open}
      onClose={() => undefined}
      title="Perubahan bentrok dengan data server"
      subtitle="Pesanan yang sama sudah diubah di perangkat lain. Pilih versi mana yang dipakai agar data tidak saling menimpa."
      size="lg"
      testId="conflicts-modal"
      footer={
        conflicts.length > 0 ? (
          <span className="small muted">Selesaikan semua konflik untuk melanjutkan sinkronisasi.</span>
        ) : null
      }
    >
      <div className="stack" data-testid="conflicts-list">
        {conflicts.map((conflict) => {
          const label = COLLECTION_LABELS[conflict.collection] ?? conflict.collection;
          return (
            <div key={conflict.mutationId} className="card card-flat stack-sm" data-testid="conflict-item">
              <div className="row-between wrap gap-sm">
                <div className="row wrap gap-xs">
                  <span className="strong">{label}</span>
                  <span className="tiny mono muted">{conflict.entityId}</span>
                </div>
                <div className="row wrap gap-xs">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void choose(conflict.mutationId, 'server')}
                    loading={busyId === conflict.mutationId}
                    disabled={busyId !== null}
                    data-testid="conflict-use-server"
                  >
                    Pakai versi server
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => void choose(conflict.mutationId, 'mine')}
                    loading={busyId === conflict.mutationId}
                    disabled={busyId !== null}
                    data-testid="conflict-use-mine"
                  >
                    Pakai perubahanku
                  </Button>
                </div>
              </div>
              <div className="small" style={{ color: 'var(--ink-2)' }}>
                {conflictSummary(conflict)}
              </div>
              <div className="hint">
                <b>Pakai versi server</b> membatalkan perubahan lokalmu. <b>Pakai perubahanku</b> mengirim ulang perubahanmu
                di atas versi server terbaru.
              </div>
            </div>
          );
        })}
        <FormError message={error} />
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Pemberitahuan ukuran stack pesanan lama                             */
/* ------------------------------------------------------------------ */

export function StackNoticesModal() {
  const notices = useAppStore((s) => s.stackNotices);
  const items = useAppStore((s) => s.items);
  const orders = useAppStore((s) => s.orders);
  const customers = useAppStore((s) => s.customers);
  const language = useAppStore((s) => s.settings.language);
  const resolveStackNotice = useAppStore((s) => s.resolveStackNotice);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);

  const open = notices.length > 0;

  async function choose(orderId: string, adjust: boolean) {
    setBusyOrderId(orderId);
    await resolveStackNotice(orderId, adjust);
    setBusyOrderId(null);
  }

  return (
    <Modal
      open={open}
      onClose={() => undefined}
      title="Ukuran stack di database sudah diperbarui"
      subtitle="Pesanan lama yang memakai ukuran stack khusus tidak diubah otomatis. Kamu bisa menyesuaikannya atau membiarkannya."
      size="lg"
      testId="stack-notices-modal"
      footer={<span className="small muted">Pesanan lama tetap memakai ukuran stack khusus sampai kamu memilih untuk menyesuaikan.</span>}
    >
      <div className="stack">
        {notices.map((notice) => {
          const item = items.find((candidate) => candidate.id === notice.itemId) ?? null;
          const order = orders.find((candidate) => candidate.id === notice.orderId) ?? null;
          const customer = order ? customers.find((c) => c.id === order.customerId) : null;
          const name = item ? itemDisplayName(item, language) : `Item #${notice.itemId}`;
          return (
            <div key={notice.orderId} className="card card-flat stack-sm" data-testid="stack-notice-item">
              <div className="strong wrap-anywhere">{name}</div>
              <div className="small" style={{ color: 'var(--ink-2)' }}>
                Pesanan <b>{customer?.nameIGN ?? 'Pelanggan'}</b> (tenggat {order ? formatWibDate(order.dueDate) : '-'}) memakai
                ukuran stack khusus{' '}
                <b>{notice.orderStackSize} item/stk</b>, sedangkan database sekarang mencatat <b>{notice.itemStackSize} item/stk</b>.
              </div>
              <div className="hint">
                Bila disesuaikan, ukuran stack khusus pesanan dihapus sehingga pesanan memakai ukuran stack database. Jumlah
                item pesanan tidak berubah. Bila dibiarkan, pesanan lama tetap memakai ukuran stack khususnya.
              </div>
              <div className="row wrap gap-sm">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => void choose(notice.orderId, true)}
                  loading={busyOrderId === notice.orderId}
                  data-testid="stack-notice-adjust"
                >
                  Sesuaikan pesanan ke ukuran database
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void choose(notice.orderId, false)}
                  loading={busyOrderId === notice.orderId}
                  data-testid="stack-notice-keep"
                >
                  Biarkan pesanan lama
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
