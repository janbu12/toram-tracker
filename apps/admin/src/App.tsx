import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type {
  AdminDashboard,
  AdminSubmissionsResponse,
  AdminItemsResponse,
  AdminUsersResponse,
  AdminAuditResponse,
  AuthConfigResponse,
  AuthSessionInfo,
  GameSettings,
  Announcement,
  ItemSubmission,
  ItemImportPreview,
  LocalItem,
  ProposedItemFields,
} from '@toram/core';
import { readTheme, saveTheme, THEME_OPTIONS } from './theme.js';
import type { Theme } from './theme.js';
import {
  ApiError,
  adminLogout,
  approveSubmission,
  commitImport,
  createAnnouncement,
  deleteAnnouncement,
  getAnnouncements,
  getAudit,
  getDashboard,
  getAuthConfig,
  getAdminSession,
  getItems,
  getSettings,
  getSubmissions,
  getUsers,
  googleAdminLogin,
  patchAnnouncement,
  patchItem,
  previewImport,
  rejectSubmission,
  revokeSessions,
  setUserBlocked,
  testAdminLogin,
  putSettings,
} from './api.js';

type Tab = 'dashboard' | 'submissions' | 'items' | 'users' | 'audit' | 'settings' | 'import' | 'announcements';

declare global {
  interface Window {
    google?: {
      accounts?: {
        id: {
          initialize: (options: { client_id: string; callback: (result: { credential: string }) => void }) => void;
          renderButton: (element: HTMLElement, options: { theme: string; size: string; text: string }) => void;
        };
      };
    };
  }
}

function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'Terjadi kesalahan.';
}

function formatDate(value: string | null | undefined): string {
  if (!value) return '-';
  return new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export function App() {
  const [auth, setAuth] = useState<AuthSessionInfo | null>(null);
  const [authConfig, setAuthConfig] = useState<AuthConfigResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('dashboard');
  const [theme, setTheme] = useState<Theme>(() => readTheme());

  function chooseTheme(next: Theme) {
    setTheme(next);
    saveTheme(next);
  }

  useEffect(() => {
    void Promise.all([getAuthConfig(), getAdminSession()])
      .then(([config, session]) => {
        setAuthConfig(config);
        setAuth(session);
      })
      .catch((err: unknown) => setError(errorText(err)))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <main className="loading">Memuat aplikasi admin...</main>;
  if (!auth?.authenticated || auth.user?.role !== 'admin') {
    return <Login config={authConfig} error={error} onLogin={(session) => setAuth(session)} />;
  }

  const csrf = auth.csrfToken ?? '';
  return (
    <div className="shell">
      <a className="skip-link" href="#admin-main">Lewati ke konten</a>
      <aside className="sidebar">
        <div className="brand"><span>TT</span><div><b>Toram Tracker</b><small>Admin</small></div></div>
        <nav aria-label="Bagian admin">
          {([
            ['dashboard', 'Dasbor'],
            ['submissions', 'Antrean usulan'],
            ['items', 'Database item'],
            ['users', 'Pengguna'],
            ['audit', 'Log audit'],
            ['settings', 'Pengaturan game'],
            ['import', 'Impor & cadangan'],
            ['announcements', 'Pengumuman'],
          ] as [Tab, string][]).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={tab === key ? 'active' : ''}
              aria-current={tab === key ? 'page' : undefined}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </nav>
        <div className="admin-theme-strip" role="radiogroup" aria-label="Tema warna">
          {THEME_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={theme === option.id}
              className={`admin-theme-btn${theme === option.id ? ' active' : ''}`}
              onClick={() => chooseTheme(option.id)}
              title={option.name}
            >
              <span className="admin-theme-dot" style={{ background: option.color }} aria-hidden="true" />
              <span>{option.name}</span>
            </button>
          ))}
        </div>
        <a className="player-link" href="/">Aplikasi Pemain</a>
        <button className="logout" onClick={() => void adminLogout(csrf).then(setAuth).catch((err) => setError(errorText(err)))}>Keluar</button>
      </aside>
      <main className="content" id="admin-main" tabIndex={-1}>
        <header className="topbar"><div><span>Admin</span><b>{auth.user.name}</b></div></header>
        {error && <div className="alert error">{error}<button onClick={() => setError('')}>Tutup</button></div>}
        {tab === 'dashboard' && <Dashboard />}
        {tab === 'submissions' && <Submissions csrf={csrf} />}
        {tab === 'items' && <Items csrf={csrf} />}
        {tab === 'users' && <Users csrf={csrf} />}
        {tab === 'audit' && <Audit />}
        {tab === 'settings' && <Settings csrf={csrf} />}
        {tab === 'import' && <ImportBackup csrf={csrf} />}
        {tab === 'announcements' && <Announcements csrf={csrf} />}
      </main>
    </div>
  );
}

function Login({ config, error, onLogin }: { config: AuthConfigResponse | null; error: string; onLogin: (session: AuthSessionInfo) => void }) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(error);

  useEffect(() => {
    if (!config?.googleClientId) return;
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://accounts.google.com/gsi/client"]');
    const init = () => {
      const el = document.getElementById('google-admin-button');
      if (el && window.google?.accounts?.id) {
        window.google.accounts.id.initialize({
          client_id: config.googleClientId ?? '',
          callback: (result) => {
            setBusy(true);
            void googleAdminLogin(result.credential).then(onLogin).catch((err) => setMessage(errorText(err))).finally(() => setBusy(false));
          },
        });
        window.google.accounts.id.renderButton(el, { theme: 'outline', size: 'large', text: 'signin_with' });
      }
    };
    if (existing) init();
    else {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.onload = init;
      document.head.append(script);
    }
  }, [config?.googleClientId, onLogin]);

  return (
    <main className="login-page">
      <form className="login-card" onSubmit={(event) => {
        event.preventDefault();
        setBusy(true); setMessage('');
        void testAdminLogin(email, name).then(onLogin).catch((err) => setMessage(errorText(err))).finally(() => setBusy(false));
      }}>
        <div className="login-mark">TT</div>
        <h1>Admin Toram Tracker</h1>
        <p>Masuk menggunakan akun Google pemilik aplikasi.</p>
        {config?.testAuth && (
          <>
            <label>Email Google <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <label>Nama <input value={name} onChange={(e) => setName(e.target.value)} /></label>
            <button className="primary" type="submit" disabled={busy}>{busy ? 'Memproses...' : 'Masuk mode uji'}</button>
          </>
        )}
        {config?.googleClientId && <div id="google-admin-button" />}
        {message && <div className="alert error">{message}</div>}
      </form>
    </main>
  );
}

function PageTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return <div className="page-title"><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>;
}

function Dashboard() {
  const [data, setData] = useState<AdminDashboard | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { void getDashboard().then(setData).catch((err) => setError(errorText(err))); }, []);
  if (error) return <div className="alert error">{error}</div>;
  if (!data) return <div className="skeleton">Memuat dasbor...</div>;
  return (
    <section>
      <PageTitle title="Dasbor" subtitle={`Waktu server: ${formatDate(data.serverTime)}`} />
      <div className="stats">
        <Stat label="Pengguna" value={data.users.total} detail={`${data.users.activeNow} aktif sekarang`} />
        <Stat label="Aktif hari ini" value={data.users.activeToday} detail={`${data.users.blocked} diblokir`} />
        <Stat label="Usulan menunggu" value={data.submissions.pending} detail={`${data.submissions.pendingNew} baru`} />
        <Stat label="Item tanpa stack" value={data.items.withoutStack} detail={`${data.items.total} total`} />
        <Stat label="Komunitas" value={data.items.community} detail={`${data.items.inactive} nonaktif`} />
        <Stat label="Pengumuman aktif" value={data.announcements.active} detail="Terlihat pemain" />
      </div>
    </section>
  );
}

function Stat({ label, value, detail }: { label: string; value: number; detail: string }) {
  return <article className="stat"><span>{label}</span><strong>{value}</strong><small>{detail}</small></article>;
}

function Submissions({ csrf }: { csrf: string }) {
  const [data, setData] = useState<AdminSubmissionsResponse | null>(null);
  const [status, setStatus] = useState('menunggu');
  const [selected, setSelected] = useState<ItemSubmission | null>(null);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const reload = () => { void getSubmissions(status).then(setData).catch((err) => setMessage(errorText(err))); };
  useEffect(reload, [status]);

  async function approve(item: ItemSubmission) {
    setMessage('');
    try {
      await approveSubmission(item.id, {}, csrf);
      setSelected(null); reload();
      setMessage('Usulan berhasil disetujui.');
    } catch (err) { setMessage(errorText(err)); }
  }
  async function reject(item: ItemSubmission) {
    if (!reason.trim()) { setMessage('Alasan penolakan wajib diisi.'); return; }
    try {
      await rejectSubmission(item.id, reason, csrf);
      setSelected(null); setReason(''); reload();
      setMessage('Usulan berhasil ditolak.');
    } catch (err) { setMessage(errorText(err)); }
  }

  return (
    <section>
      <PageTitle title="Antrean usulan" subtitle="Bandingkan nilai lama dan usulan sebelum menyetujui." />
      <div className="toolbar">
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="menunggu">Menunggu</option><option value="semua">Semua</option>
          <option value="disetujui">Disetujui</option><option value="ditolak">Ditolak</option>
        </select>
        <button onClick={reload}>Segarkan</button>
      </div>
      {message && <div className="notice">{message}</div>}
      <div className="table-wrap"><table><thead><tr><th>Jenis</th><th>Nama</th><th>Pengusul</th><th>Status</th><th>Waktu</th><th></th></tr></thead>
        <tbody>{data?.submissions.map((item) => <tr key={item.id}>
          <td>{item.kind}</td><td><b>{item.proposed.name}</b><small>{item.proposed.type}</small></td>
          <td>{item.proposerName || item.proposerEmail || '-'}</td><td><span className={`badge ${item.status}`}>{item.status}</span></td>
          <td>{formatDate(item.createdAt)}</td><td><button onClick={() => setSelected(item)}>Tinjau</button></td>
        </tr>)}</tbody></table></div>
      {selected && <SubmissionModal item={selected} reason={reason} setReason={setReason} onApprove={() => void approve(selected)} onReject={() => void reject(selected)} onClose={() => setSelected(null)} />}
    </section>
  );
}

function SubmissionModal({ item, reason, setReason, onApprove, onReject, onClose }: {
  item: ItemSubmission; reason: string; setReason: (value: string) => void;
  onApprove: () => void; onReject: () => void; onClose: () => void;
}) {
  const fields: (keyof ProposedItemFields)[] = ['name', 'nameId', 'type', 'stackSize', 'processMaterial', 'processPoint', 'sellPrice'];
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusableSelector =
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(focusableSelector) ?? []);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) {
        event.preventDefault();
        dialogRef.current?.focus();
        return;
      }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last || !dialogRef.current?.contains(document.activeElement))
      ) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    const timer = window.setTimeout(() => {
      const first = dialogRef.current?.querySelector<HTMLElement>(focusableSelector);
      (first ?? dialogRef.current)?.focus();
    });
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      window.clearTimeout(timer);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="modal"
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Tinjau usulan ${item.proposed.name}`}
        tabIndex={-1}
      ><div className="modal-head"><h2>{item.proposed.name}</h2><button onClick={onClose} aria-label="Tutup">×</button></div>
        {item.stale && <div className="alert warn">Item database sudah berubah sejak usulan dibuat. Periksa perubahan sebelum menyetujui.</div>}
        <div className="compare">{fields.map((field) => <div key={field}><span>{field}</span><b>{item.baseSnapshot ? String(item.baseSnapshot[field] ?? '-') : '-'}</b><b>{String(item.proposed[field] ?? '-')}</b></div>)}</div>
        {item.note && <p className="note">{item.note}</p>}
        {item.proofUrl && <a href={item.proofUrl} target="_blank" rel="noreferrer">Buka bukti tautan</a>}
        {item.proofImageUrl && <a href={item.proofImageUrl} target="_blank" rel="noreferrer">Buka bukti gambar</a>}
        {item.status === 'menunggu' && <>
          <label>Alasan tolak<textarea value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <div className="modal-actions"><button className="danger" onClick={onReject}>Tolak</button><button className="primary" onClick={onApprove}>Setujui</button></div>
        </>}
      </div>
    </div>
  );
}

function Items({ csrf }: { csrf: string }) {
  const [data, setData] = useState<AdminItemsResponse | null>(null);
  const [q, setQ] = useState('');
  const [message, setMessage] = useState('');
  const reload = () => { void getItems(q).then(setData).catch((err) => setMessage(errorText(err))); };
  useEffect(reload, []);
  async function toggle(item: LocalItem) {
    try {
      await patchItem(item.id, { active: item.active === false }, csrf);
      reload();
    } catch (err) { setMessage(errorText(err)); }
  }
  return (
    <section>
      <PageTitle title="Database item" subtitle={`${data?.total ?? 0} item pada katalog server.`} />
      <div className="toolbar"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nama atau tipe..." /><button onClick={reload}>Cari</button></div>
      {message && <div className="notice">{message}</div>}
      <div className="table-wrap"><table><thead><tr><th>ID</th><th>Nama</th><th>Type</th><th>Stack</th><th>Asal</th><th>Status</th><th></th></tr></thead>
        <tbody>{data?.items.map((item) => <tr key={item.id}>
          <td>{item.id}</td><td><b>{item.name}</b><small>{item.nameId ?? '-'}</small></td><td>{item.type}</td><td>{item.stackSize ?? '-'}</td><td>{item.origin}</td>
          <td>{item.active === false ? 'Nonaktif' : 'Aktif'}</td><td><button onClick={() => void toggle(item)}>{item.active === false ? 'Aktifkan' : 'Nonaktifkan'}</button></td>
        </tr>)}</tbody></table></div>
    </section>
  );
}

function Users({ csrf }: { csrf: string }) {
  const [data, setData] = useState<AdminUsersResponse | null>(null);
  const [message, setMessage] = useState('');
  const reload = () => { void getUsers().then(setData).catch((err) => setMessage(errorText(err))); };
  useEffect(reload, []);
  async function block(id: string, blocked: boolean) {
    try { await setUserBlocked(id, blocked, csrf); reload(); } catch (err) { setMessage(errorText(err)); }
  }
  async function revoke(id: string) {
    try { await revokeSessions(id, csrf); setMessage('Semua sesi pengguna telah dicabut.'); } catch (err) { setMessage(errorText(err)); }
  }
  return (
    <section>
      <PageTitle title="Pengguna" subtitle="Aktivitas dan pengendalian akses akun." />
      {message && <div className="notice">{message}</div>}
      <div className="table-wrap"><table><thead><tr><th>Nama</th><th>Email</th><th>Peran</th><th>Status</th><th>Terakhir aktif</th><th>Aksi</th></tr></thead>
        <tbody>{data?.users.map((user) => <tr key={user.id}>
          <td>{user.name}</td><td>{user.email}</td><td>{user.role}</td><td>{user.status}</td><td>{formatDate(user.lastSeenAt)}</td>
          <td><button onClick={() => void block(user.id, user.status !== 'diblokir')}>{user.status === 'diblokir' ? 'Aktifkan' : 'Blokir'}</button>{' '}<button onClick={() => void revoke(user.id)}>Cabut sesi</button></td>
        </tr>)}</tbody></table></div>
    </section>
  );
}

function Audit() {
  const [data, setData] = useState<AdminAuditResponse | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { void getAudit().then(setData).catch((err) => setError(errorText(err))); }, []);
  if (error) return <div className="alert error">{error}</div>;
  return (
    <section>
      <PageTitle title="Log audit" subtitle="Jejak perubahan administrasi." />
      <div className="table-wrap"><table><thead><tr><th>Waktu</th><th>Aktor</th><th>Aksi</th><th>Objek</th><th>Nilai baru</th></tr></thead>
        <tbody>{data?.logs.map((log) => <tr key={log.id}><td>{formatDate(log.at)}</td><td>{log.actorEmail ?? '-'}</td><td>{log.action}</td><td>{log.objectType}/{log.objectId ?? '-'}</td><td className="wrap">{log.newValue ?? log.detail ?? '-'}</td></tr>)}</tbody></table></div>
    </section>
  );
}

function Settings({ csrf }: { csrf: string }) {
  const [data, setData] = useState<GameSettings | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => { void getSettings().then((r) => setData(r.gameSettings)).catch((err) => setMessage(errorText(err))); }, []);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!data) return;
    try {
      const result = await putSettings(data, csrf);
      setData(result.gameSettings); setMessage('Pengaturan game berhasil disimpan.');
    } catch (err) { setMessage(errorText(err)); }
  }
  if (!data) return <div className="skeleton">Memuat pengaturan...</div>;
  return (
    <section>
      <PageTitle title="Pengaturan game" subtitle="Batas kirim dan waktu reset bisa diubah tanpa update aplikasi." />
      <form className="panel form-grid" onSubmit={(e) => void save(e)}>
        <label>Batas gift per hari<input type="number" min="1" value={data.giftLimitPerDay} onChange={(e) => setData({ ...data, giftLimitPerDay: Number(e.target.value) })} /></label>
        <label>Reset gift (HH:mm)<input value={data.giftResetTime} onChange={(e) => setData({ ...data, giftResetTime: e.target.value })} /></label>
        <label>Maksimal stk per trade<input type="number" min="1" value={data.tradeMaxStacksPerTrade} onChange={(e) => setData({ ...data, tradeMaxStacksPerTrade: Number(e.target.value) })} /></label>
        <label>Batas usulan per hari<input type="number" min="1" value={data.submissionLimitPerDay} onChange={(e) => setData({ ...data, submissionLimitPerDay: Number(e.target.value) })} /></label>
        <div><button className="primary" type="submit">Simpan</button></div>
      </form>
      {message && <div className="notice">{message}</div>}
    </section>
  );
}

function ImportBackup({ csrf }: { csrf: string }) {
  const [preview, setPreview] = useState<ItemImportPreview | null>(null);
  const [items, setItems] = useState<unknown[] | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function readFile(file: File) {
    setMessage('');
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const values = Array.isArray(parsed) ? parsed : (parsed as { items?: unknown }).items;
      if (!Array.isArray(values)) { setMessage('Berkas harus berisi array item atau objek dengan field items.'); return; }
      setItems(values);
      setPreview(await previewImport(values));
    } catch (err) { setMessage(errorText(err)); }
  }

  async function commit() {
    if (!items) return;
    setBusy(true); setMessage('');
    try {
      const result = await commitImport(items, csrf);
      setMessage(`Impor selesai: ${result.inserted} ditambah, ${result.updated} diperbarui, ${result.skipped} dilewati.`);
      setPreview(null); setItems(null);
    } catch (err) { setMessage(errorText(err)); }
    finally { setBusy(false); }
  }

  async function downloadBackup() {
    try {
      const response = await fetch('/api/admin/backup', { credentials: 'include' });
      if (!response.ok) throw new Error(`Gagal mengunduh cadangan (HTTP ${response.status}).`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `toram-tracker-backup-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) { setMessage(errorText(err)); }
  }

  return (
    <section>
      <PageTitle title="Impor & cadangan" subtitle="Pratinjau impor item sebelum menyimpan perubahan." />
      <div className="panel">
        <h2>Impor item</h2>
        <input type="file" accept=".json,application/json" onChange={(e) => { const file = e.target.files?.[0]; if (file) void readFile(file); }} />
        {preview && <div className="preview">
          <div><b>{preview.total}</b><span>Total</span></div><div><b>{preview.inserted}</b><span>Ditambah</span></div>
          <div><b>{preview.updated}</b><span>Diperbarui</span></div><div><b>{preview.invalid}</b><span>Invalid</span></div>
          <button className="primary" onClick={() => void commit()} disabled={busy}>{busy ? 'Mengimpor...' : 'Commit impor'}</button>
        </div>}
      </div>
      <div className="panel"><h2>Cadangan admin</h2><p>Unduh item, pengguna, usulan, pengaturan, pengumuman, dan log audit.</p><button onClick={() => void downloadBackup()}>Unduh cadangan JSON</button></div>
      {message && <div className="notice">{message}</div>}
    </section>
  );
}

function Announcements({ csrf }: { csrf: string }) {
  const [items, setItems] = useState<Announcement[]>([]);
  const [message, setMessage] = useState('');
  const [text, setText] = useState('');
  const [active, setActive] = useState(true);
  const reload = () => { void getAnnouncements().then((r) => setItems(r.announcements)).catch((err) => setMessage(errorText(err))); };
  useEffect(reload, []);
  async function add(event: FormEvent) {
    event.preventDefault();
    try {
      await createAnnouncement({ message: text, active }, csrf);
      setText(''); reload();
      setMessage('Pengumuman berhasil dibuat.');
    } catch (err) { setMessage(errorText(err)); }
  }
  async function toggle(item: Announcement) {
    try { await patchAnnouncement(item.id, { message: item.message, active: !item.active }, csrf); reload(); } catch (err) { setMessage(errorText(err)); }
  }
  async function remove(item: Announcement) {
    try { await deleteAnnouncement(item.id, csrf); reload(); } catch (err) { setMessage(errorText(err)); }
  }
  return (
    <section>
      <PageTitle title="Pengumuman" subtitle="Pesan pemeliharaan atau informasi terlihat oleh semua pemain." />
      <form className="panel form-grid" onSubmit={(e) => void add(e)}>
        <label className="wide">Pesan<textarea required value={text} onChange={(e) => setText(e.target.value)} /></label>
        <label><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Aktif</label>
        <div><button className="primary" type="submit">Publikasikan</button></div>
      </form>
      {message && <div className="notice">{message}</div>}
      <div className="announcement-list">{items.map((item) => <article key={item.id}>
        <div><b>{item.active ? 'Aktif' : 'Nonaktif'}</b><small>{formatDate(item.createdAt)}</small></div>
        <p>{item.message}</p>
        <div className="row-actions"><button onClick={() => void toggle(item)}>{item.active ? 'Nonaktifkan' : 'Aktifkan'}</button><button className="danger" onClick={() => void remove(item)}>Hapus</button></div>
      </article>)}</div>
    </section>
  );
}
