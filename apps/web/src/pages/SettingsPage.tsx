import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Link } from 'react-router-dom';
import { APP_VERSION, formatWibDateTime, parseBackup, settingsSchema, todayWib } from '@toram/core';
import type { BackupV1, Settings } from '@toram/core';
import { Icon } from '../components/Icons.js';
import { Badge, Button, ConfirmDialog, Field, FormError, PageHeader, domainErrorText } from '../components/ui.js';
import { downloadTextFile } from '../lib/files.js';
import { useOnline } from '../lib/hooks.js';
import { useAppStore } from '../store/appStore.js';
import { useUiStore } from '../store/uiStore.js';
import {
  applyColorTheme,
  COLOR_THEME_STORAGE_KEY,
  COLOR_THEMES,
  DEFAULT_COLOR_THEME,
  isColorTheme,
  readSavedColorTheme,
  saveColorTheme,
} from '../lib/colorTheme.js';
import type { ColorTheme } from '../lib/colorTheme.js';

interface PendingImport {
  fileName: string;
  backup: BackupV1;
}

function ErrorList({ errors }: { errors: string[] }) {
  if (errors.length === 0) return null;
  return (
    <ul className="form-error" role="alert" style={{ margin: 0, flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
      {errors.map((message, index) => (
        <li key={index} className="wrap-anywhere">
          {message}
        </li>
      ))}
    </ul>
  );
}

export function SettingsPage() {
  const settings = useAppStore((s) => s.settings);
  const gameSettings = useAppStore((s) => s.gameSettings);
  const now = useAppStore((s) => s.now);
  const saveSettings = useAppStore((s) => s.saveSettings);
  const syncCatalog = useAppStore((s) => s.syncCatalog);
  const syncNow = useAppStore((s) => s.syncNow);
  const logout = useAppStore((s) => s.logout);
  const exportBackup = useAppStore((s) => s.exportBackup);
  const importBackup = useAppStore((s) => s.importBackup);
  const toast = useAppStore((s) => s.toast);
  const openAuthModal = useUiStore((s) => s.openAuthModal);

  const auth = useAppStore((s) => s.auth);
  const syncing = useAppStore((s) => s.syncing);
  const catalogCursor = useAppStore((s) => s.catalogCursor);
  const lastSyncAt = useAppStore((s) => s.lastSyncAt);
  const syncError = useAppStore((s) => s.syncError);
  const outboxCount = useAppStore((s) => s.outbox.length);
  const conflictCount = useAppStore((s) => s.conflicts.length);
  const heldLegacy = useAppStore((s) => s.heldLegacy);
  const itemCount = useAppStore((s) => s.items.length);
  const submissionCount = useAppStore((s) => s.submissions.length);
  const deviceId = useAppStore((s) => s.deviceId);
  const accountCount = useAppStore((s) => s.accounts.length);
  const orderCount = useAppStore((s) => s.orders.length);
  const ledgerCount = useAppStore((s) => s.ledger.length);

  const online = useOnline();
  const [colorTheme, setColorTheme] = useState<ColorTheme>(() => readSavedColorTheme());

  /* Bahasa ------------------------------------------------------- */
  const [languageDraft, setLanguageDraft] = useState<Settings['language']>(settings.language);
  const [languageError, setLanguageError] = useState<string | null>(null);
  const [savingLanguage, setSavingLanguage] = useState(false);

  useEffect(() => {
    setLanguageDraft(settings.language);
  }, [settings.language]);

  async function submitLanguage() {
    setLanguageError(null);
    const parsed = settingsSchema.safeParse({ ...settings, language: languageDraft });
    if (!parsed.success) {
      setLanguageError('Pilihan bahasa tidak valid.');
      return;
    }
    setSavingLanguage(true);
    const result = await saveSettings(parsed.data);
    setSavingLanguage(false);
    if (!result.ok) setLanguageError(domainErrorText(result.errors));
  }

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== COLOR_THEME_STORAGE_KEY) return;
      const theme = isColorTheme(event.newValue) ? event.newValue : DEFAULT_COLOR_THEME;
      setColorTheme(theme);
      applyColorTheme(theme);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  function chooseColorTheme(theme: ColorTheme) {
    setColorTheme(theme);
    try {
      saveColorTheme(theme);
    } catch {
      applyColorTheme(theme);
      toast('Tema diterapkan, tetapi tidak dapat disimpan di perangkat ini.', 'error');
    }
  }

  /* Keluar ------------------------------------------------------- */
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [forceLogoutOpen, setForceLogoutOpen] = useState(false);

  async function attemptLogout(force: boolean) {
    setLogoutError(null);
    setLoggingOut(true);
    const result = await logout({ force });
    setLoggingOut(false);
    if (!result.ok) {
      if (!force && result.errors.some((e) => e.code === 'PENDING_SYNC')) {
        setForceLogoutOpen(true);
        return;
      }
      setForceLogoutOpen(false);
      setLogoutError(domainErrorText(result.errors));
      return;
    }
    setForceLogoutOpen(false);
  }

  /* Cadangan ----------------------------------------------------- */
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [importing, setImporting] = useState(false);

  const backupSummary = useMemo(() => {
    if (!pendingImport) return null;
    const data = pendingImport.backup.data;
    return {
      exportedAt: pendingImport.backup.exportedAt,
      appVersion: pendingImport.backup.appVersion,
      accounts: data.accounts.length,
      customers: data.customers.length,
      orders: data.orders.length,
      ledger: data.ledger.length,
      stockTargets: data.stockTargets.length,
      items: data.items.length,
    };
  }, [pendingImport]);

  function handleExport() {
    try {
      const backup = exportBackup();
      const filename = `toram-tracker-backup-${todayWib(now)}.json`;
      downloadTextFile(filename, JSON.stringify(backup, null, 2));
      toast(`Cadangan lengkap diunduh sebagai ${filename}.`, 'success');
    } catch (err) {
      toast(`Gagal membuat cadangan: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  }

  async function handleImportFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setImportError(null);
    setImportErrors([]);
    let text: string;
    try {
      text = await file.text();
    } catch {
      setImportError('Berkas cadangan gagal dibaca. Coba pilih ulang berkasnya.');
      return;
    }
    let json: unknown;
    try {
      json = JSON.parse(text) as unknown;
    } catch {
      setImportError('Berkas bukan JSON yang valid. Pilih berkas cadangan Toram Tracker (.json) yang belum diubah.');
      return;
    }
    const parsed = parseBackup(json);
    if (!parsed.ok) {
      setImportError('Cadangan tidak valid dan tidak dipulihkan. Perbaiki berkas atau gunakan cadangan lain.');
      setImportErrors(parsed.errors);
      return;
    }
    setPendingImport({ fileName: file.name, backup: parsed.value.backup });
  }

  async function confirmImport() {
    if (!pendingImport) return;
    setImporting(true);
    setImportError(null);
    setImportErrors([]);
    const result = await importBackup(pendingImport.backup);
    setImporting(false);
    setPendingImport(null);
    if (!result.ok) {
      setImportError(domainErrorText(result.errors));
      return;
    }
  }

  const heldPendingCount = heldLegacy
    ? heldLegacy.items.filter((item) => item.status !== 'disetujui').length
    : 0;

  return (
    <div className="page">
      <PageHeader
        title="Pengaturan"
        subtitle="Akun & sinkronisasi, bahasa tampilan, aturan game dari admin, cadangan data, dan informasi perangkat."
      />

      <div className="settings-grid">
        <section className="card stack" aria-labelledby="settings-theme-title">
          <div>
            <h2 className="card-title" id="settings-theme-title">
              <Icon name="target" size={18} /> Tema warna
            </h2>
            <div className="card-sub">
              Pilih aksen warna aplikasi. Tema diterapkan langsung dan disimpan di perangkat ini, termasuk untuk panel admin.
            </div>
          </div>
          <fieldset className="theme-picker">
            <legend className="sr-only">Pilih tema warna</legend>
            <div className="theme-options">
              {COLOR_THEMES.map((theme) => (
                <label key={theme.id} className={`theme-option${colorTheme === theme.id ? ' selected' : ''}`}>
                  <input
                    type="radio"
                    name="color-theme"
                    value={theme.id}
                    checked={colorTheme === theme.id}
                    onChange={() => chooseColorTheme(theme.id)}
                    data-testid={`theme-${theme.id}`}
                  />
                  <span className={`theme-swatch theme-swatch-${theme.id}`} aria-hidden="true" />
                  <span className="theme-option-copy">
                    <span className="strong">{theme.name}</span>
                    <span className="tiny muted">{theme.description}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </section>

        {/* Akun & sinkronisasi */}
        <section className="card stack" aria-labelledby="settings-account-title">
          <div>
            <h2 className="card-title" id="settings-account-title">
              <Icon name="shield" size={18} /> Akun &amp; sinkronisasi
            </h2>
            <div className="card-sub">
              Tanpa login kamu memakai mode tamu (data hanya di perangkat ini). Masuk dengan Google agar data tersinkron
              antar perangkat dan bisa mengirim usulan item.
            </div>
          </div>

          {auth.authenticated && auth.user ? (
            <>
              <div className="card card-flat stack-sm" style={{ background: 'var(--surface-2)' }} data-testid="settings-account">
                <div className="row-between wrap gap-sm">
                  <div style={{ minWidth: 0 }}>
                    <div className="strong wrap-anywhere" data-testid="settings-user-name">
                      {auth.user.name || 'Pemain'}
                    </div>
                    <div className="small muted wrap-anywhere" data-testid="settings-user-email">
                      {auth.user.email}
                    </div>
                  </div>
                  <Badge tone="teal">Tersambung</Badge>
                </div>
                <div className="hint">
                  Data akun game, pelanggan, pesanan, histori, dan target stokmu disimpan di server untuk akun ini dan
                  disinkronkan otomatis. Aplikasi mengirim sinyal kehadiran tiap 60 detik selama terbuka; admin hanya melihat
                  nama, email, jenis perangkat, dan waktu aktif terakhir.
                </div>
              </div>

              {outboxCount > 0 ? (
                <div className="form-warn" role="status" data-testid="settings-pending-sync">
                  <Icon name="alert" size={17} style={{ flex: 'none', marginTop: 1 }} />
                  <span>
                    Ada <b>{outboxCount}</b> perubahan yang belum terkirim ke server{conflictCount > 0 ? ` (${conflictCount} di antaranya bentrok dan perlu kamu pilih versinya)` : ''}. Data tetap aman di perangkat ini dan akan dikirim saat online.
                  </span>
                </div>
              ) : (
                <div className="hint">Semua perubahan sudah terkirim ke server.</div>
              )}

              <div className="row wrap gap-sm">
                <Button
                  variant="primary"
                  icon="sync"
                  onClick={() => void syncNow(true)}
                  loading={syncing}
                  disabled={!online || syncing}
                  data-testid="settings-sync-now"
                >
                  Sinkronkan Sekarang
                </Button>
                <Button
                  variant="secondary"
                  icon="logout"
                  onClick={() => void attemptLogout(false)}
                  loading={loggingOut}
                  data-testid="settings-logout"
                >
                  Keluar
                </Button>
              </div>
              <FormError message={logoutError} />
              <div className="hint">
                Keluar akan menghapus data akun ini dari perangkat. Bila masih ada catatan yang belum terkirim, kamu diminta
                menyinkronkan dulu atau keluar paksa.
              </div>
            </>
          ) : (
            <>
              <div className="form-info">
                <Icon name="info" size={17} style={{ flex: 'none', marginTop: 1 }} />
                <span>
                  Kamu sedang memakai <b>mode tamu</b>. Semua fitur pencatatan (akun game, pelanggan, pesanan, farming, transfer,
                  pengiriman, koreksi) bisa dipakai offline dan tersimpan di perangkat ini. Login dengan Google diperlukan untuk
                  sinkronisasi dan mengirim usulan item.
                </span>
              </div>
              <div className="row wrap gap-sm">
                <Button variant="primary" icon="logIn" onClick={openAuthModal} data-testid="settings-login">
                  Masuk dengan Google
                </Button>
              </div>
              <div className="hint">
                Setelah login, kamu bisa memilih untuk mengunggah data tamu di perangkat ini ke akunmu tanpa menimpa data yang
                sudah ada di server.
              </div>
            </>
          )}
        </section>

        {/* Bahasa tampilan */}
        <section className="card stack" aria-labelledby="settings-language-title">
          <div>
            <h2 className="card-title" id="settings-language-title">
              <Icon name="link" size={18} /> Bahasa tampilan
            </h2>
            <div className="card-sub">
              Pilihan bahasa hanya tersimpan di perangkat ini. Nama item ditampilkan dalam bahasa Indonesia bila tersedia,
              atau bahasa Inggris bila belum ada; pencarian item selalu mencocokkan kedua nama.
            </div>
          </div>

          <Field label="Bahasa nama item" htmlFor="settings-language" hint="Menampilkan nama Indonesia bila tersedia, jika tidak memakai nama Inggris.">
            <select
              id="settings-language"
              className="select"
              style={{ maxWidth: 240 }}
              value={languageDraft}
              onChange={(event) => setLanguageDraft(event.target.value === 'en' ? 'en' : 'id')}
              data-testid="settings-language"
            >
              <option value="id">Bahasa Indonesia (nama item Indonesia)</option>
              <option value="en">English (item names in English)</option>
            </select>
          </Field>

          <FormError message={languageError} />

          <div className="row wrap gap-sm">
            <Button
              variant="primary"
              icon="check"
              onClick={() => void submitLanguage()}
              loading={savingLanguage}
              disabled={languageDraft === settings.language}
              data-testid="settings-save-language"
            >
              Simpan Bahasa
            </Button>
            {languageDraft !== settings.language ? (
              <span className="small muted" style={{ alignSelf: 'center' }}>
                Ada perubahan yang belum disimpan.
              </span>
            ) : null}
          </div>
        </section>

        {/* Aturan game (read-only dari admin) */}
        <section className="card stack" aria-labelledby="settings-rules-title">
          <div>
            <h2 className="card-title" id="settings-rules-title">
              <Icon name="gift" size={18} /> Aturan game
            </h2>
            <div className="card-sub">
              Aturan pengiriman dan batas usulan ditetapkan admin lewat panel admin dan diikuti semua perangkat. Di sini hanya
              bisa dilihat.
            </div>
          </div>

          <div className="kv-list" data-testid="settings-game-rules">
            <div className="kv">
              <span className="k">Batas gift per hari per akun</span>
              <span className="v strong">{gameSettings.giftLimitPerDay} kiriman/hari</span>
            </div>
            <div className="kv">
              <span className="k">Jam reset harian</span>
              <span className="v strong">{gameSettings.giftResetTime} WIB</span>
            </div>
            <div className="kv">
              <span className="k">Maksimal stack per trade</span>
              <span className="v strong">{gameSettings.tradeMaxStacksPerTrade} stk/trade</span>
            </div>
            <div className="kv">
              <span className="k">Batas usulan item per hari</span>
              <span className="v strong">{gameSettings.submissionLimitPerDay} usulan/hari</span>
            </div>
          </div>
          <div className="hint">
            Hari gift berganti pada pukul {gameSettings.giftResetTime} WIB (standar 03:00 WIB / 05:00 JST). Akun dengan tiket 30
            hari aktif tidak dibatasi kuota gift.
          </div>
        </section>

        {/* Katalog & sinkronisasi */}
        <section className="card stack" aria-labelledby="settings-catalog-title">
          <div>
            <h2 className="card-title" id="settings-catalog-title">
              <Icon name="sync" size={18} /> Katalog &amp; sinkronisasi
            </h2>
            <div className="card-sub">
              Item bawaan sudah tersimpan di perangkat. Sinkronisasi mengambil perubahan katalog yang disetujui admin tanpa
              menghapus data lokalmu.
            </div>
          </div>

          <div className="kv-list">
            <div className="kv">
              <span className="k">Item di perangkat</span>
              <span className="v strong">{itemCount.toLocaleString('id-ID')}</span>
            </div>
            <div className="kv">
              <span className="k">Versi katalog lokal</span>
              <span className="v mono">v{catalogCursor}</span>
            </div>
            <div className="kv">
              <span className="k">Sinkron terakhir</span>
              <span className="v">{lastSyncAt ? formatWibDateTime(lastSyncAt) : 'Belum pernah'}</span>
            </div>
            <div className="kv">
              <span className="k">Usulan item milik akun ini</span>
              <span className="v">{submissionCount}</span>
            </div>
            <div className="kv">
              <span className="k">Perubahan menunggu terkirim</span>
              <span className="v" data-testid="settings-outbox-count">
                {outboxCount}
              </span>
            </div>
            <div className="kv">
              <span className="k">Konflik sinkronisasi</span>
              <span className="v">{conflictCount}</span>
            </div>
            <div className="kv">
              <span className="k">Status koneksi</span>
              <span className="v">
                {online ? <Badge tone="teal">Online</Badge> : <Badge tone="amber">Offline</Badge>}
              </span>
            </div>
          </div>

          {syncError ? (
            <div className="form-warn" role="alert">
              <Icon name="alert" size={17} style={{ flex: 'none', marginTop: 1 }} />
              <span className="wrap-anywhere">
                Sinkronisasi terakhir gagal: {syncError}. Data lokal tetap aman dan bisa dipakai seperti biasa.
              </span>
            </div>
          ) : heldPendingCount > 0 ? (
            <div className="form-warn" role="status">
              <Icon name="alert" size={17} style={{ flex: 'none', marginTop: 1 }} />
              <span>
                Ada {heldPendingCount} item pribadi lama yang diubah menjadi usulan dan datanya tertahan. Buka halaman{' '}
                <Link to="/items">Item</Link> untuk melihat statusnya.
              </span>
            </div>
          ) : (
            <div className="hint">
              Item komunitas yang disetujui otomatis tersimpan di perangkat dan tetap bisa dipakai saat offline. Usulan yang
              disetujui admin masuk ke katalog setelah sinkronisasi.
            </div>
          )}

          <div className="row wrap gap-sm">
            <Button
              variant="secondary"
              icon="sync"
              onClick={() => void syncCatalog(false)}
              loading={syncing}
              disabled={!online}
              data-testid="settings-sync"
            >
              Sinkronkan Katalog Sekarang
            </Button>
          </div>
          {!online ? (
            <div className="hint">Kamu sedang offline. Sinkronisasi bisa dilakukan setelah terhubung ke internet.</div>
          ) : null}
        </section>

        {/* Cadangan data */}
        <section className="card stack" aria-labelledby="settings-backup-title">
          <div>
            <h2 className="card-title" id="settings-backup-title">
              <Icon name="download" size={18} /> Cadangan data (JSON)
            </h2>
            <div className="card-sub">
              Cadangan berisi data di perangkat ini: akun game, pelanggan, pesanan, alokasi, histori, target stok, preferensi
              bahasa, dan item komunitas. Ekspor cadangan secara berkala agar data aman bila peramban dibersihkan atau ganti
              perangkat.
            </div>
          </div>

          <div className="tile-grid three">
            <div className="stat-tile">
              <div className="tiny muted">Akun</div>
              <div className="strong">{accountCount}</div>
            </div>
            <div className="stat-tile">
              <div className="tiny muted">Pesanan</div>
              <div className="strong">{orderCount}</div>
            </div>
            <div className="stat-tile">
              <div className="tiny muted">Catatan histori</div>
              <div className="strong">{ledgerCount}</div>
            </div>
          </div>

          <div className="row wrap gap-sm">
            <Button variant="primary" icon="download" onClick={handleExport} data-testid="export-backup">
              Ekspor Cadangan (.json)
            </Button>
            <Button
              variant="secondary"
              icon="upload"
              onClick={() => fileInputRef.current?.click()}
              loading={importing}
              data-testid="import-backup-pick"
            >
              Impor Cadangan
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              tabIndex={-1}
              aria-label="Pilih berkas cadangan JSON"
              onChange={(event) => void handleImportFile(event)}
              data-testid="import-backup-file"
            />
          </div>

          <div className="hint">
            Berkas cadangan memakai format <span className="mono">toram-tracker-backup</span> versi 1. Impor akan{' '}
            <b>mengganti seluruh data di perangkat ini</b> dengan isi cadangan. Item pribadi dari cadangan versi lama tidak
            disimpan sebagai item pribadi: item itu diubah menjadi usulan item baru, dan pesanan/histori/target yang
            memakainya ditahan di halaman Item sampai usulan disetujui atau dihubungkan ke item pengganti.
          </div>

          <FormError message={importError} />
          <ErrorList errors={importErrors} />
        </section>

        {/* Privasi */}
        <section className="card stack" aria-labelledby="settings-privacy-title">
          <div>
            <h2 className="card-title" id="settings-privacy-title">
              <Icon name="lock" size={18} /> Privasi &amp; data
            </h2>
            <div className="card-sub">Ringkasan data yang tersimpan lokal, dikirim saat login, dan cara menghapusnya.</div>
          </div>
          <div className="hint">
            Saat login dengan Google, aktivitas dicatat (nama, email, jenis perangkat, waktu aktif terakhir) agar admin bisa
            melihat pemain yang sedang aktif. Isi pesanan dan catatan farming-mu tidak dilihat admin. Kamu bisa keluar untuk
            menghapus data akun dari perangkat ini, mengunduh cadangan, atau meminta penghapusan akun/data server lewat admin.
          </div>
          <div>
            <Link to="/privacy" className="btn btn-secondary btn-sm" data-testid="settings-privacy-link">
              <Icon name="shield" size={15} /> Baca Kebijakan Privasi
            </Link>
          </div>
        </section>

        {/* Perangkat & aplikasi */}
        <section className="card stack" aria-labelledby="settings-device-title">
          <div>
            <h2 className="card-title" id="settings-device-title">
              <Icon name="info" size={18} /> Perangkat &amp; aplikasi
            </h2>
            <div className="card-sub">Informasi teknis untuk mengenali perangkat dan versi aplikasi yang kamu pakai.</div>
          </div>

          <div className="kv-list">
            <div className="kv">
              <span className="k">Versi aplikasi</span>
              <span className="v mono">v{APP_VERSION}</span>
            </div>
            <div className="kv">
              <span className="k">ID perangkat</span>
              <span className="v mono wrap-anywhere" data-testid="settings-device-id">
                {deviceId || '—'}
              </span>
            </div>
            <div className="kv">
              <span className="k">Penyimpanan</span>
              <span className="v">IndexedDB lokal (offline-first)</span>
            </div>
            <div className="kv">
              <span className="k">Zona waktu</span>
              <span className="v">WIB (UTC+7), tanpa daylight saving</span>
            </div>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={pendingImport !== null}
        title="Pulihkan cadangan ini?"
        message={
          pendingImport && backupSummary ? (
            <>
              Berkas <b className="wrap-anywhere">{pendingImport.fileName}</b> berisi cadangan dari{' '}
              {formatWibDateTime(backupSummary.exportedAt)} (aplikasi v{backupSummary.appVersion}):{' '}
              {backupSummary.accounts} akun, {backupSummary.customers} pelanggan, {backupSummary.orders} pesanan,{' '}
              {backupSummary.ledger} catatan histori, {backupSummary.stockTargets} target stok, dan {backupSummary.items} item.
              <div style={{ marginTop: 8 }}>
                Semua data yang ada di perangkat ini saat ini akan <b>diganti</b> dengan isi cadangan. Tindakan ini tidak bisa
                dibatalkan kecuali dengan cadangan lain.
              </div>
            </>
          ) : null
        }
        confirmLabel="Pulihkan Cadangan"
        cancelLabel="Batal"
        tone="danger"
        loading={importing}
        onConfirm={() => void confirmImport()}
        onClose={() => setPendingImport(null)}
      />

      <ConfirmDialog
        open={forceLogoutOpen}
        title="Masih ada catatan yang belum terkirim"
        message={
          <>
            Ada <b>{outboxCount}</b> perubahan yang belum tersimpan di server. Bila kamu keluar paksa, data lokal di perangkat
            ini akan dihapus dan perubahan yang belum terkirim tidak bisa dipulihkan dari server.
            <div style={{ marginTop: 8 }}>
              Sebaiknya tunggu sampai online lalu tekan <b>Sinkronkan Sekarang</b> sebelum keluar.
            </div>
          </>
        }
        confirmLabel="Keluar Paksa"
        cancelLabel="Batal"
        tone="danger"
        loading={loggingOut}
        onConfirm={() => void attemptLogout(true)}
        onClose={() => setForceLogoutOpen(false)}
      />
    </div>
  );
}
