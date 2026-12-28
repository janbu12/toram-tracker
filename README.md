# Toram Tracker

Toram Tracker adalah aplikasi PWA offline-first berbahasa Indonesia untuk mencatat farming spina Toram Online: akun game, pelanggan, pesanan, stok, pengiriman gift/trade, dan histori. Database item bersama dilengkapi lewat usulan yang ditinjau admin. Aplikasi tidak terhubung atau mengotomasi game.

## Status saat ini

- Aplikasi pemain, API Fastify, dan panel admin terpisah tersedia dalam satu monorepo. Deployment Vercel melayani pemain di `/`, API di `/api/*`, dan admin di `/admin/`.
- Lokal memakai SQLite secara default; deployment Vercel memakai Neon Postgres. Login pemain dan admin menggunakan Google.
- Data katalog Production telah di-seed dari `doc/`: 9.629 item, 1.304 monster, 1.141 map, 8.639 detail item, dan 7 referensi. Data akun/bisnis dari Neon Development juga telah digabung ke Production tanpa mengganti data Production. Sesi Development tidak dipindahkan.
- Sistem desain `doc/DESIGN.md` telah diterapkan pada aplikasi pemain dan admin: tema Terminal (default), Samudra, dan Violet; pilihan disimpan lintas kedua aplikasi pada perangkat.

## Persyaratan

- Node.js 24 atau lebih baru
- npm 10 atau lebih baru

## Menyiapkan proyek lokal

```powershell
npm install
Copy-Item .env.example .env
```

Isi konfigurasi lokal di `.env`. Untuk penggunaan default, `DATABASE_DRIVER=sqlite`; file database dan upload lokal berada di `apps/server/data` kecuali path-nya diubah. Untuk login Google dan fitur upload, isi kredensial yang sesuai. Jangan gunakan URL Production untuk development.

Jalankan semua aplikasi untuk development:

```powershell
npm run dev
```

Perintah tersebut menjalankan server API, aplikasi pemain, dan panel admin. Alamat lokal dicetak oleh Vite/server di terminal. Build production lokal:

```powershell
npm run build
npm run start
```

Server melayani hasil build di `apps/web/dist` dan `apps/admin/dist` jika tersedia.

## Perintah utama

| Perintah | Kegunaan |
|---|---|
| `npm run dev` | Menjalankan server, web, dan admin |
| `npm run dev:server` / `dev:web` / `dev:admin` | Menjalankan satu workspace |
| `npm run build` | Membuat seed web dan build web serta admin |
| `npm run typecheck` | Type-check core, server, web, dan admin |
| `npm run test` | Menjalankan tes unit core, server, dan web |
| `npm run test:e2e` | Menjalankan Playwright E2E web |
| `npm run seed:import` | Mengimpor katalog dan data game ke database server yang dikonfigurasi |
| `npm run sqlite:import` | Mengimpor database SQLite melalui CLI migrasi |

Script impor database menargetkan database sesuai konfigurasi environment. Periksa `DATABASE_DRIVER`, `VERCEL_ENV`, dan URL database sebelum menjalankannya; jangan arahkan impor development ke Production tanpa rencana dan backup.

## Struktur proyek

```text
apps/
  admin/       React + Vite untuk panel admin
  server/      Fastify API, SQLite/Postgres, autentikasi dan upload
  web/         React + Vite PWA untuk pemain
packages/
  core/        Model domain, validasi, dan logika bersama
doc/
  DESIGN.md    Sistem desain dan panduan UX
  PRD_*.md     Kebutuhan produk dan catatan deployment
  session-percakapan.json
  toram-*.json Data seed katalog dan data game
```

## Database dan environment

Salin `.env.example` sebagai daftar konfigurasi lengkap. Beberapa perilaku penting:

- `DATABASE_DRIVER=sqlite` memakai SQLite lokal secara default.
- `DATABASE_DRIVER=postgres` memakai Postgres. Di Vercel, Postgres wajib digunakan; `VERCEL_ENV=production` memilih `DATABASE_URL`, sedangkan local/preview memilih `DATABASE_URL_DEVELOPMENT`.
- `DATABASE_URL_UNPOOLED` disediakan untuk kebutuhan koneksi langsung seperti migrasi/backup; jangan masukkan kredensial database ke frontend.
- `DATA_DIR`, `DB_PATH`, dan `UPLOAD_DIR` menentukan penyimpanan lokal. Path relatif dihitung dari root repository.
- `GOOGLE_CLIENT_ID` dan `ADMIN_EMAIL` mengatur login Google serta identitas admin.
- `R2_*` mengatur penyimpanan bukti di Cloudflare R2.
- `AUTH_TEST_MODE` hanya untuk pengujian lokal; jangan aktifkan di Production.

Server tidak mengimpor seed secara otomatis ketika mulai. Gunakan `npm run seed:import` secara sengaja setelah memverifikasi target.

## Antarmuka dan tema

Pengaturan > **Tema warna** menyediakan Terminal (default), Samudra, dan Violet. Preferensi disimpan pada `localStorage` dengan kunci `toram-color-theme`, diterapkan pada kedua aplikasi, dan dipasang sebelum render untuk mencegah kilatan tema yang salah. Token, palet, komponen, dan pedoman aksesibilitas ada di [`doc/DESIGN.md`](doc/DESIGN.md).

## Validasi

```powershell
npm run typecheck
npm run test
npm run test:e2e
npm run build
```

Tes E2E memerlukan lingkungan server sesuai `apps/web/playwright.config.ts`. Tes web juga mencakup navigasi keyboard pada dialog: focus trap, Escape, dan pemulihan fokus. Untuk hasil per-workspace, jalankan `npm run test -w @toram/web`, `@toram/server`, atau `@toram/core`.

## Dokumentasi terkait

- [`doc/PRD_Toram_Tracker_v0.4.md`](doc/PRD_Toram_Tracker_v0.4.md) — kebutuhan produk serta status migrasi/deployment.
- [`doc/DESIGN.md`](doc/DESIGN.md) — sistem desain dan UX.
- [`FINAL_SUMMARY.md`](FINAL_SUMMARY.md) — ringkasan MVP historis dan catatan status terbaru.
