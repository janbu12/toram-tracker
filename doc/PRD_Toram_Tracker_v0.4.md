# PRD: Toram Tracker (Multi-akun, Pesanan, Pengiriman)

Disusun untuk Muhammad Mizan Al Mujadid · Draf v0.4 · 26 Desember 2026

## Ringkasan

Toram Tracker adalah buku catatan digital untuk pemain yang farming spina dengan banyak akun. Aplikasi ini menjawab dalam sekali lihat: hari ini harus mengerjakan pesanan siapa, stok di tiap akun berapa, sudah terkirim berapa, sisa kuota gift, serta pendapatan spina hari ini dan trennya.

Data farming dan pesanan dicatat manual oleh pemain. Aplikasi tidak terhubung ke game. Pemain login dengan Google dan datanya bisa dibuka di device mana saja. Database item terpusat di server, dan dilengkapi lewat usulan yang harus disetujui admin.

## Masalah

- Perkembangan farming di tiap akun sulit dipantau, termasuk total yang sudah terkumpul.
- Target harian tidak jelas: pesanan siapa yang dikerjakan, atau belum ada pelanggan.
- Pesanan besar (misalnya 500 stk) dikirim bertahap, sehingga jumlah terkirim mudah terlupa.
- Game tidak menyediakan histori pengiriman yang bisa dipakai untuk mengecek ulang.

## Aturan pengiriman

| Jalur | Batas | Sumber |
| --- | --- | --- |
| Gift | 100 kali kirim per hari per akun, satu jenis item per kiriman, reset 05.00 JST (03.00 WIB). Batas tidak berlaku selama 30-Day Ticket aktif. | [FAQ resmi Toram](https://en.toram.jp/faq/category/?type=game) |
| Trade | Maksimal 4 stk per trade | Dikonfirmasi pengguna, berlaku untuk semua item |

Halaman FAQ tersebut sudah cukup lama, jadi angka dan jam reset harus bisa diubah di pengaturan. Aplikasi menghitung **jumlah kiriman** dan **jumlah stk** secara terpisah.

Stk berarti stack, dan satu gift bisa berisi satu stack penuh. Isi stack berbeda per item (misalnya 99, 30, atau 10), jadi wajib diisi saat menambah item. Sebagai contoh, 500 stk berarti 49.500, 15.000, atau 5.000 item. Untuk 500 stk: satu akun butuh 5 hari lewat gift, lima akun dengan stok cukup bisa selesai dalam 1 hari, dan lewat trade butuh minimal 125 kali trade.

## Pengguna dan tujuan

| Peran | Bisa |
| --- | --- |
| Tamu | Memakai pencatatan di satu device dan melihat database item |
| Pemain | Login Google, mengelola akun game, pesanan, dan catatannya sendiri, melihat database item, mengusulkan item baru atau perubahan item |
| Admin (satu orang, pemilik aplikasi) | Semua hal di halaman admin: meninjau usulan, mengelola database item dan pengguna, melihat pengguna aktif |

Skala awal sekitar 100 pemain, dan tiap pemain bisa memakai lebih dari satu device.

Target keberhasilan:

- Mencatat satu pengiriman selesai dalam 10 detik atau kurang.
- Sisa pesanan dan sisa kuota selalu terlihat tanpa menghitung sendiri.
- Selisih stok aplikasi dan stok di game bisa ditemukan dan dikoreksi.

Di luar cakupan: bot, auto-farming, membaca memori atau paket game, menyimpan password akun, dan transaksi uang asli.

## Fitur MVP

### 1. Akun

Daftar akun berisi nama karakter, peran (gudang atau farming), status 30-Day Ticket, stok per item, dan sisa kuota gift hari ini.

### 2. Pesanan

Isi pesanan: pelanggan, item, jumlah, harga dalam spina, tenggat, jalur kirim, dan status (antre, farming, siap kirim, sebagian terkirim, selesai, batal). Satu pesanan bisa dikerjakan oleh beberapa akun.

### 3. Target hari ini

Halaman utama mengurutkan pesanan berdasarkan tenggat, lalu membagi sisa jumlah ke tiap akun. Jika tidak ada pesanan, tampil “Belum ada pelanggan” dan pengguna bisa membuat target stok sendiri.

Dasbor juga menampilkan pendapatan spina hari ini, grafik tren untuk 1 minggu, 1 bulan, atau 1 tahun, diagram status pesanan, dan item dengan pendapatan tertinggi. Pendapatan dihitung dari harga pesanan yang ditandai lunas (`paidAt`), dikelompokkan menurut tanggal kalender WIB; catatan pengiriman bukan transaksi pembayaran. Grafik tren dan peringkat item mengikuti rentang yang dipilih.

### 4. Catat farming

Pilih akun dan item, lalu isi jumlah yang didapat. Stok akun dan progres target langsung bertambah.

### 5. Catat pengiriman dan transfer

Tombol cepat: +1 gift, +10 gift, +1 trade (4 stk), atau jumlah bebas. Transfer dari akun farming ke gudang bisa lewat gift atau trade, dipilih saat mencatat. Hanya gift yang memakai kuota harian pengirim. Inbox tiap akun gudang dapat menampung maksimal 1.000 kiriman gift yang belum diambil; batas ini tidak reset berkala, tetapi kapasitas terbuka kembali saat gift diambil. Jika ukuran stack item diketahui, aplikasi menghitung jumlah kiriman gift dari jumlah item; jumlah kiriman hanya perlu diisi manual jika ukuran stack belum tersedia. Gift tertunda tercatat terpisah dari stok storage dan baru bisa dipakai setelah diambil. Stok lama yang terlanjur dicatat sebagai storage bisa ditandai sebagai gift tertunda. Kesalahan input bisa dibatalkan selama tidak membuat saldo stok atau gift tertunda menjadi negatif.

### 6. Histori

Semua farming, transfer, perubahan status gift, pengambilan gift, pengiriman, dan koreksi tersimpan dengan waktu, akun, dan pesanan terkait. Ada ringkasan per pelanggan yang bisa disalin sebagai bukti, misalnya “Pesanan 500 stk, terkirim 320, sisa 180”.

### 7. Usulan item (baru dan perubahan)

Pemain **tidak bisa** membuat item pribadi atau mengubah database. Pemain hanya bisa mengusulkan, dan semua pemain memakai database item yang sama.

Pencarian katalog mencocokkan nama Inggris maupun Indonesia terlepas dari bahasa tampilan. Daftar item dapat diurutkan berdasarkan nama, ID, atau tipe.

| Jenis usulan | Isi |
| --- | --- |
| Item baru | Nama dan tipe (wajib). Ukuran stack, jenis dan poin proses, harga jual, sumber drop (opsional) |
| Perubahan item | Pilih item yang ada, lalu ubah atau lengkapi: nama Inggris, nama Indonesia, tipe, ukuran stack, jenis dan poin proses, harga jual, sumber drop (monster, level, map) |

Bukti (screenshot atau tautan) dan catatan boleh dilampirkan.

**Alur**

1. Pemain mengirim usulan. Aplikasi memperingatkan bila ada item bernama serupa atau usulan yang masih menunggu untuk item itu.
2. Status usulan **menunggu**. Pemain bisa melihat status dan membatalkannya.
3. Admin melihat perbandingan nilai lama dan nilai usulan, boleh memperbaikinya, lalu **setujui** atau **tolak** dengan alasan.
4. Hanya usulan yang disetujui yang mengubah database. Perubahan dicatat di riwayat item.
5. Jika item sudah berubah sejak usulan dibuat, admin diperingatkan sebelum menyetujui.

Usulan dibatasi jumlahnya per pengguna untuk mencegah spam. Login Google menggantikan captcha.

Item yang belum disetujui belum bisa dipakai di pesanan atau catatan farming.

**Item tanpa ukuran stack**

- Saat membuat pesanan, pemain boleh mengisi ukuran stack untuk pesanan itu saja. Database item tidak berubah.
- Di bawah isian ada tombol **Sekaligus ajukan usulan** dengan catatan "Bantu kembangkan web ini: usulkan ukuran stack agar pemain lain tidak perlu mengisi lagi."
- Di luar pesanan tersebut, jumlah item itu ditampilkan dalam satuan item.
- Jika ukuran stack yang disetujui berbeda dengan isian pesanan, pesanan lama tidak diubah otomatis. Pemain diberi tahu dan memilih apakah mau menyesuaikan.

**Ucapan terima kasih**

Setiap usulan yang berhasil terkirim, dari halaman mana pun, memunculkan toast: "Terima kasih sudah mengajukan usulan untuk mengembangkan web ini."

### 8. Login dan sinkronisasi antar device

- Login hanya dengan Google. Aplikasi tidak menyimpan password. Login pertama butuh internet.
- **Mode tamu:** aplikasi bisa dipakai tanpa login. Data tamu hanya tersimpan di device, tidak tersinkron, dan bisa hilang bila data browser dihapus. Mengirim usulan tetap harus login.
- Saat tamu login, aplikasi menawarkan mengunggah data tamu ke akunnya tanpa menimpa data yang sudah ada.
- Data akun game, pesanan, alokasi, dan histori disimpan di server per pengguna. Server selalu menyaring data berdasarkan pengguna yang login.
- Catatan tetap bisa dibuat saat offline, masuk antrean, lalu dikirim saat online.
- Entri histori digabung berdasarkan ID unik, sehingga pengiriman ulang tidak membuat catatan ganda.
- Bila pesanan yang sama diubah di dua device, server menolak versi lama dan meminta pengguna memilih.
- Saat login pertama, data lokal dari versi lama bisa diunggah ke akun. Item pribadi lama diubah menjadi usulan, dan data yang memakainya ditahan sampai pengguna memilih item pengganti atau usulan disetujui.
- Aplikasi menampilkan status sinkronisasi, dan memperingatkan sebelum logout bila masih ada catatan belum terkirim. Data lokal dihapus saat logout.

## Halaman admin

**Pemisahan akses**

- Frontend: aplikasi admin terpisah (alamat `/admin`, bundel sendiri, layout sendiri). Kode admin tidak ikut di aplikasi pemain.
- Backend: semua endpoint `/api/admin/*` memeriksa sesi dan peran admin di server. Tanpa login dijawab 401, bukan admin dijawab 403. Menyembunyikan menu tidak dianggap pengamanan.
- Hanya ada satu admin, yaitu pemilik aplikasi, ditentukan dari alamat email Google di konfigurasi server. Login admin dengan username dan password dihapus.
- Sesi admin berakhir lebih cepat daripada sesi pemain, dan permintaan yang mengubah data dilindungi dari CSRF.

**Menu**

| Menu | Kegunaan | Rilis |
| --- | --- | --- |
| Dasbor | Jumlah pengguna, aktif sekarang, aktif hari ini, usulan menunggu, item tanpa ukuran stack | v0.3 |
| Antrean usulan | Bandingkan, perbaiki, setujui, tolak | v0.3 |
| Database item | Cari, tambah, ubah, nonaktifkan (tidak dihapus karena dipakai pesanan) | v0.3 |
| Pengguna | Daftar pengguna, terakhir aktif, blokir atau aktifkan, keluarkan dari semua sesi | v0.3 |
| Log audit | Siapa mengubah apa dan kapan | v0.3 |
| Pengaturan game | Batas gift, jam reset, batas trade, batas usulan | v0.4 |
| Impor dan cadangan | Impor file item dengan pratinjau perubahan, unduh cadangan | v0.4 |
| Pengumuman | Pesan ke semua pemain, misalnya jadwal pemeliharaan | v0.4 |

**Pengguna aktif**

- Selama aplikasi terbuka dan online, aplikasi mengirim sinyal tiap 60 detik.
- "Aktif sekarang" berarti ada sinyal dalam 3 menit terakhir. Pengguna offline tidak terhitung.
- Admin melihat nama, email, jenis device, dan waktu terakhir aktif. Admin tidak melihat isi pesanan atau catatan farming pemain.
- Pemain diberi tahu lewat halaman privasi bahwa aktivitas ini dicatat.

## Aturan hitung

- Stok akun = farming + transfer masuk − transfer keluar − terkirim ± koreksi.
- Sisa pesanan = jumlah pesanan − total terkirim. Stok yang sudah terkumpul belum dihitung terkirim.
- Stok yang sudah dialokasikan ke satu pesanan tidak boleh dipakai pesanan lain.
- “Hari gift” berganti pukul 03.00 WIB. Kiriman pukul 02.59 masuk kuota hari sebelumnya.
- Kuota habis memunculkan peringatan, bukan memblokir pencatatan.
- Inbox akun gudang dibatasi hingga 1.000 kiriman gift yang masih menunggu; pengambilan membebaskan kapasitas tanpa reset berkala.
- Histori tidak dihapus. Pembatalan dicatat sebagai entri pembalik.

## Alur utama

1. Pelanggan memesan 500 stk, lalu pengguna membuat pesanan.
2. Aplikasi menyarankan pembagian target ke akun farming.
3. Pengguna farming dan mencatat hasil per akun.
4. Pengguna mengirim lewat gift atau trade, lalu menekan tombol catat.
5. Saat sisa 0, pesanan ditandai selesai dan pembayaran dicatat.

## Masalah lain di komunitas

Hasil penelusuran singkat. Sumbernya terbatas dan sebagian sudah lama, jadi perlu divalidasi ke pemain.

| Masalah | Temuan | Ide solusi | Prioritas |
| --- | --- | --- | --- |
| Penipuan saat trade | Ada [laporan item ditukar](https://toramonline.com/index.php?threads%2Fbug-while-trade.32118%2F=) setelah beberapa kali batal-ulang trade (2017) | Checklist sebelum konfirmasi: nama item, slot, refine, jumlah, harga | v2 |
| Tidak bisa mengecek riwayat trade | Disebut di utas yang sama | Histori dan ringkasan per pelanggan | MVP |
| Slot jual terbatas | Slot lapak [mulai 3, bisa sampai 9](https://en.toram.jp/information/detail/?information_id=455) (2016) | Catat barang yang dipajang, harga, dan status laku | v2 |
| Inventori farming berantakan | Ada [trik menyisakan 1 item](https://raffydb.com/guides/ultimate-newbie-spina-farming-guide-luk-mage-farmer/) agar posisi tumpukan tetap | Pengingat jumlah aman saat mencatat kirim | v2 |
| Tidak tahu item mana yang paling untung | Hipotesis, belum ada sumber | Catat durasi sesi, hitung spina per jam per item | v2 |

## Risiko dan kepatuhan

- Asobimo [menindak RMT dan bot](https://en.toram.jp/information/detail/?information_id=11378). Aplikasi hanya mencatat spina dalam game dan tidak mengotomasi apa pun.
- [Berbagi akun dilarang](https://id.toram.jp/outline/penalty/). Aplikasi tidak pernah meminta ID atau password game.
- Aturan soal satu orang memiliki banyak akun belum saya verifikasi. Cek ketentuan layanan sebelum aplikasi dibagikan ke publik.
- Input manual bisa terlewat. Mitigasinya tombol cepat, undo, dan fitur cocokkan stok dengan game.
- Data awal berasal dari Toram Nexus. Minta izin pengelolanya dan cantumkan sumbernya sebelum aplikasi dibuka untuk umum.
- Aplikasi menyimpan email Google pengguna. Perlu halaman privasi dan cara menghapus akun beserta datanya.

## Rancangan teknis

Implementasi saat ini memakai PWA React, server Fastify, Neon Postgres di deployment, serta SQLite untuk lokal dan pengujian. Vercel melayani API pada `/api/*`, panel admin terpisah pada `/admin/`, dan aplikasi pemain pada path lainnya. IndexedDB di device tetap menjadi salinan offline dan antrean sinkronisasi, bukan sumber data utama. Salinan katalog item di device bersifat baca saja dan diperbarui dari server. Login memakai Google OpenID Connect dan token Google diverifikasi di server. File bukti menggunakan Cloudflare R2.

Sistem desain aplikasi pemain dan admin didokumentasikan di [`DESIGN.md`](DESIGN.md). Implementasinya menyediakan tema gelap Terminal sebagai default, serta Samudra dan Violet; pilihan disimpan per perangkat dan dibaca kedua aplikasi.

| Entitas | Kolom utama |
| --- | --- |
| User | id, googleSub, email, nama, peran (pemain, admin), status, terakhirAktif |
| Session | id, userId, device, kedaluwarsa |
| Account | id, userId, nama, peran, ticketAktifSampai |
| Customer | id, userId, namaIGN, catatan |
| Order | id, userId, customerId, itemId, ukuranStackPesanan, jumlah, harga, tenggat, status, versi |
| Allocation | userId, orderId, accountId, jumlahTarget |
| Ledger | id, userId, waktu, tipe, itemId, dariAkun, keAkun, orderId, jumlahItem, jumlahKiriman, jalur |
| Item | id, nexusId, nama, namaId, tipe, ukuranStack, jenisProses, poinProses, hargaJual, sumber, aktif, versi |
| ItemSubmission | id, userId, jenis (baru, perubahan), itemId, versiItemAsal, nilaiUsulan, bukti, status, alasanTolak, reviewerId, waktuReview |
| Monster, Map | id, namaEn, namaId |
| AuditLog | id, userId, aksi, objek, nilaiLama, nilaiBaru, waktu |

Stok, progres, dan kuota dihitung dari Ledger agar tidak ada angka ganda yang bisa berbeda.

## Rencana migrasi dan deployment

**Status per 27 Desember 2026:** baseline migrasi dan cutover Production sudah selesai. Lapisan database async mendukung SQLite untuk lokal/pengujian dan Neon Postgres untuk deployment; skema Postgres serta constraint foreign key sudah tersedia. Data seed katalog/game telah diimpor ke branch Production Neon. Data akun dan transaksi dari Development digabung tanpa mengganti data Production: user dipadankan berdasarkan identitas Google, akun baru ditambahkan, kunci transaksi yang bentrok diperiksa, dan sessions Development tidak dipindahkan. Snapshot Production dibuat sebelum perubahan.

Deployment Vercel melayani aplikasi pemain, API, dan panel admin terpisah. Masalah routing halaman `/admin/` yang sebelumnya menghasilkan 404 sudah diperbaiki. Login Google sudah berjalan menurut verifikasi pemilik aplikasi. Service R2 dan upload bukti dari UI tersedia; CORS bucket telah diatur untuk origin lokal Vite. SQLite tetap menjadi default lokal, sedangkan deployment Vercel diwajibkan memakai Postgres. Referensi yang disimpan di dalam JSON masih belum dinormalisasi.

### Target layanan dan batas paket gratis

- **Neon Postgres:** menyimpan akun pengguna, akun game, pelanggan, pesanan, alokasi, ledger, pengaturan, katalog, dan usulan. Gunakan koneksi server-side melalui environment variable `DATABASE_URL` di production dan `DATABASE_URL_DEVELOPMENT` untuk lokal/preview; jangan mengirim kredensial database ke browser atau memakai URL production saat pengujian.
- **Cloudflare R2:** menyimpan bukti gambar dan file upload. Bucket privat, akses melalui URL bertanda tangan, dan database hanya menyimpan object key serta metadata file. Jangan menyimpan file di disk function Vercel karena disk tersebut tidak persisten.
- **Vercel:** satu project untuk API Fastify, aplikasi pemain, dan panel admin. API dirutekan pada `/api/*`, panel admin pada `/admin/*`, dan aplikasi pemain pada path lainnya.
- Batas gratis yang dijadikan asumsi awal (periksa kembali sebelum rilis karena kuota dan harga provider dapat berubah): Neon menyediakan 1 GB per project dan compute otomatis sleep setelah 5 menit tanpa aktivitas; query berikutnya membangunkannya kembali. R2 Standard menyediakan 10 GB-bulan penyimpanan, 1 juta operasi Class A, 10 juta operasi Class B, dan tanpa biaya egress per bulan. Pemakaian di atas kuota dapat menimbulkan biaya.

### Tahapan

1. **Audit dan backup (selesai):** skema dan tabel ditinjau sebelum migrasi; snapshot Neon Production dibuat sebelum impor.
2. **Migrasi lapisan database (selesai):** akses service dan route memakai interface async dengan adapter SQLite untuk lokal/tes dan driver Postgres untuk Neon. Skema serta constraint foreign key telah diuji.
3. **Penyimpanan file R2 (tersedia):** server memakai bucket S3-compatible privat dengan validasi upload dan URL bertanda tangan; CORS lokal Vite sudah dikonfigurasi.
4. **Impor data (selesai untuk Development dan Production):** SQLite lokal telah diimpor ke Development. Katalog kanonis dari `doc/` dan data bisnis yang dipilih dari Development telah ditambahkan ke Production secara aditif; user Production yang sudah ada dipertahankan, data Development tidak menggantikan Production, dan sessions tidak disalin.
5. **Konfigurasi Vercel (selesai):** `vercel.json` mendefinisikan tiga Services: admin Vite pada `/admin`, server Fastify pada `/api`, dan web Vite sebagai catch-all. Perbaikan routing `/admin/` sudah masuk ke `main`. Production memakai `DATABASE_DRIVER=postgres` dan `DATABASE_URL`; local/preview memakai `DATABASE_URL_DEVELOPMENT`. Nilai rahasia hanya disimpan di konfigurasi environment, bukan repository.
6. **Uji preview dan cutover (baseline selesai):** deployment Production sudah melayani login Google dan halaman admin. Lanjutkan smoke test alur pemain/admin, sinkronisasi multi-device/offline, dan upload bukti setelah perubahan aplikasi; pantau backup serta penggunaan Neon/R2.

### Kriteria selesai migrasi

- Tidak ada query aplikasi yang bergantung pada SQLite atau data persisten di disk lokal Vercel.
- Data SQLite yang dipindahkan cocok jumlahnya dan lolos pemeriksaan relasi/integritas; backup lama tetap tersedia untuk rollback.
- Data pengguna tidak dapat diakses lintas akun, termasuk melalui endpoint API.
- Upload bukti tetap privat dan dapat diakses pengguna/admin yang berwenang melalui mekanisme bertanda tangan.
- Aplikasi pemain, panel admin, API, autentikasi Google, serta sinkronisasi berfungsi pada deployment Vercel satu project.
- Pemakaian Neon dan R2 dapat dipantau terhadap batas paket gratis; tersedia peringatan atau prosedur jika kuota mendekati batas.

## Sumber data game

Data awal disusun dari data Toram Nexus yang digabung dengan database item sebelumnya (26 Desember 2026). Bila nama Inggris berbeda, nama Toram Nexus yang dipakai. File diimpor ke database server, dan setelah itu database server adalah satu-satunya sumber data.

| File | Isi |
| --- | --- |
| `toram-items.json` | 9.629 item |
| `toram-item-details.json` | 8.639 detail item: deskripsi, sumber drop, resep, stat (dihubungkan lewat `nexusId`) |
| `toram-monsters.json` | 1.304 monster |
| `toram-maps.json` | 1.141 map |
| `toram-reference.json` | Material, elemen, label stat, skill tree, quest, daftar kode |

**Kolom `toram-items.json`**

| Kolom | Isi |
| --- | --- |
| id | Nomor unik item di aplikasi, dipakai sebagai acuan. Item tambahan dari Toram Nexus memakai 1.000.000 + nexusId |
| nexusId | ID di Toram Nexus, `null` bila tidak ada padanannya |
| name, nameId | Nama Inggris dan Indonesia |
| type | Kategori item |
| processMaterial, processPoint | Jenis dan poin material hasil proses |
| sellPrice | Harga jual ke NPC |
| stackSize | Ukuran stack |
| sources | Daftar sumber: monster, level, map |

**Kondisi data yang harus ditangani aplikasi**

- 9.441 item punya nama Indonesia dan 9.240 punya ukuran stack. Sisanya `null`.
- 188 item tidak ada padanannya di Toram Nexus (124 di antaranya Registlet) dan memakai data lama.
- Nama item tidak unik. Acuan data harus memakai `id`.
- Kolom kosong (`null`) harus diterima tanpa error.
- Data tidak dijamin lengkap atau selalu terbaru.
- Impor ulang memperbarui berdasarkan `id` tanpa menimpa perubahan admin atau usulan yang disetujui. Database lama yang sudah terisi perlu migrasi, termasuk memindahkan rujukan dari item ganda yang dihapus (daftar di `perubahan_nama.csv`).

**Dua bahasa (Inggris dan Indonesia)**

- Pemain memilih bahasa tampilan. Bila nama atau deskripsi Indonesia kosong, tampilkan Inggris. Bila Inggris yang kosong, tampilkan Indonesia.
- Pencarian mencocokkan nama di kedua bahasa.
- Pemain bisa mengusulkan atau memperbaiki nama Indonesia lewat usulan perubahan item.
- Data monster, map, dan referensi disimpan sekarang untuk pengembangan berikutnya. Belum perlu halaman sendiri.

## Rilis bertahap

1. **Sudah diimplementasikan (v0.2):** fitur catatan lokal dan usulan item baru.
2. **v0.3:** login Google, database terpusat, sinkronisasi antar device, usulan perubahan item, aplikasi admin terpisah, pengguna aktif, hapus item pribadi, data game dua bahasa.
3. **v0.4:** pengaturan game, impor dan cadangan, pengumuman.
4. **Berikutnya:** checklist trade, lapak, spina per jam.

## Kriteria terima

- Pesanan 500 stk dengan kiriman 100 menampilkan sisa 400.
- Akun tanpa tiket yang sudah mengirim 100 gift menampilkan sisa kuota 0, lalu kembali 100 setelah 03.00 WIB.
- Transfer farming ke gudang tidak mengubah total stok semua akun.
- Gift yang belum diambil ditampilkan terpisah, tidak ikut stok storage yang bisa dipakai untuk pesanan, dan masuk ke storage setelah dicatat diambil.
- Inbox satu akun gudang tidak menerima lebih dari 1.000 kiriman gift tertunda; pengambilan gift membebaskan kapasitas tanpa reset harian.
- Undo mengembalikan stok, kuota, dan sisa pesanan.
- Catatan yang dibuat di HP muncul di laptop setelah keduanya online.
- Catatan yang dibuat offline terkirim tepat satu kali saat online lagi.
- Pemain A tidak bisa membaca atau mengubah data pemain B, termasuk dengan memanggil API langsung.
- Pemain yang membuka endpoint admin mendapat 403.
- Pemain tidak punya cara membuat atau mengubah item tanpa persetujuan admin.
- Ukuran stack yang diisi pada pesanan tidak mengubah database item.
- Setiap usulan yang berhasil terkirim memunculkan toast terima kasih.
- Tamu bisa mencatat pesanan, tetapi diminta login saat mengirim usulan.
- Usulan perubahan poin proses atau sumber drop baru terlihat semua pemain setelah disetujui.
- Pemain yang diblokir tidak bisa mengakses API.
- Daftar pengguna aktif berkurang dalam 3 menit setelah pengguna menutup aplikasi.
- Item dengan nama Indonesia tampil dalam bahasa Indonesia, dan yang tidak punya tampil dalam bahasa Inggris.
- Mencari "Buku Penari" atau "Book of Dancer" menemukan item yang sama.
- Ukuran stack yang sudah ada di database terisi otomatis saat membuat pesanan.
