import { Link } from 'react-router-dom';
import { Icon } from '../components/Icons.js';
import { PageHeader } from '../components/ui.js';

/**
 * Halaman pemberitahuan privasi untuk pemain.
 * Menjelaskan apa yang tersimpan lokal (mode tamu) dan apa yang dikirim ke server
 * saat login dengan Google (sinkronisasi data + pencatatan aktivitas untuk admin).
 */
export function PrivacyPage() {
  return (
    <div className="page">
      <PageHeader
        title="Privasi & Data Pemain"
        subtitle="Ringkasan data apa yang tersimpan di perangkat, apa yang dikirim ke server, dan bagaimana menghapusnya."
      />

      <div className="settings-grid">
        <section className="card stack" aria-labelledby="privacy-guest-title">
          <div>
            <h2 className="card-title" id="privacy-guest-title">
              <Icon name="lock" size={18} /> Mode tamu (tanpa login)
            </h2>
            <div className="card-sub">Kamu bisa memakai Toram Tracker tanpa akun.</div>
          </div>
          <ul className="small stack-sm" style={{ margin: 0, paddingLeft: 18, color: 'var(--ink-2)' }}>
            <li>Akun game, pelanggan, pesanan, alokasi, catatan histori, target stok, dan preferensi bahasa tersimpan di IndexedDB perangkat ini.</li>
            <li>Tidak ada data pesanan atau catatan farming yang dikirim ke server.</li>
            <li>Mengirim usulan item (baru atau perubahan) membutuhkan login dengan Google.</li>
            <li>Keluar atau menghapus data peramban akan menghapus data tamu di perangkat ini; ekspor cadangan JSON bila ingin menyimpannya.</li>
          </ul>
        </section>

        <section className="card stack" aria-labelledby="privacy-auth-title">
          <div>
            <h2 className="card-title" id="privacy-auth-title">
              <Icon name="shield" size={18} /> Saat masuk dengan Google
            </h2>
            <div className="card-sub">Login hanya memakai akun Google; Toram Tracker tidak menyimpan kata sandi.</div>
          </div>
          <ul className="small stack-sm" style={{ margin: 0, paddingLeft: 18, color: 'var(--ink-2)' }}>
            <li>Server menyimpan nama, email, dan ID akun Google untuk mengenali datamu.</li>
            <li>Data akun game, pelanggan, pesanan, alokasi, histori, target stok, dan preferensi tersimpan di akunmu di server agar bisa disinkronkan antar perangkat.</li>
            <li>
              <b>Aktivitas dicatat:</b> saat login dan selama aplikasi terbuka, aplikasi mengirim sinyal kehadiran (heartbeat)
              paling lambat tiap 60 detik berisi jenis perangkat (desktop/mobile) dan waktu aktif terakhir. Admin dapat melihat
              nama, email, jenis perangkat, dan waktu aktif terakhir/terbaru untuk mengetahui pemain yang sedang aktif.
            </li>
            <li>Admin tidak dapat melihat isi pesanan, pelanggan, akun game, alokasi, histori, atau target stokmu lewat panel admin.</li>
            <li>Usulan item yang kamu kirim (nama, isi usulan, catatan, bukti, nama &amp; email) dapat dibaca admin untuk ditinjau.</li>
            <li>Cookie sesi bersifat httpOnly dan hanya dipakai untuk menjaga login; aplikasi memakai token CSRF untuk setiap perubahan data.</li>
          </ul>
        </section>

        <section className="card stack" aria-labelledby="privacy-delete-title">
          <div>
            <h2 className="card-title" id="privacy-delete-title">
              <Icon name="trash" size={18} /> Menghapus data &amp; akun
            </h2>
          </div>
          <ul className="small stack-sm" style={{ margin: 0, paddingLeft: 18, color: 'var(--ink-2)' }}>
            <li>
              <b>Keluar dari akun</b> (Pengaturan → Akun &amp; sinkronisasi) menghapus seluruh data akun dari perangkat ini.
              Bila masih ada catatan yang belum terkirim, kamu akan diminta menyinkronkan dulu atau keluar paksa.
            </li>
            <li>
              <b>Hapus data lokal</b>: hapus data situs Toram Tracker di pengaturan peramban, atau impor cadangan kosong.
            </li>
            <li>
              <b>Hapus akun dan data server</b>: minta penghapusan melalui kontak admin yang tercantum di komunitas Toram
              Tracker dengan menyebutkan email Google yang dipakai. Sesi login akun akan dicabut dan data akun di server dihapus.
            </li>
            <li>Salinan data milikmu bisa diunduh kapan saja lewat Pengaturan → Cadangan data (JSON).</li>
          </ul>
          <div>
            <Link to="/settings" className="btn btn-secondary btn-sm">
              <Icon name="settings" size={15} /> Buka Pengaturan
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
