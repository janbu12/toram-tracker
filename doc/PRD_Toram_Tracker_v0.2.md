# PRD: Toram Tracker (Multi-akun, Pesanan, Pengiriman)

Disusun untuk Muhammad Mizan Al Mujadid · Draf v0.2 · 25 Desember 2026

## Ringkasan

Toram Tracker adalah buku catatan digital untuk pemain yang farming spina dengan banyak akun. Aplikasi ini menjawab empat pertanyaan dalam sekali lihat: hari ini harus mengerjakan pesanan siapa, stok di tiap akun berapa, sudah terkirim berapa, dan sisa kuota gift tiap akun berapa.

Data farming dan pesanan dicatat manual oleh pemain. Aplikasi tidak terhubung ke game. Database item bisa dilengkapi bersama lewat usulan yang harus disetujui admin.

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

Pengguna utama adalah pemilik 2 akun atau lebih (contoh: 1 akun gudang dan 4 akun farming) yang menerima pesanan material. Rilis pertama untuk dipakai sendiri, dengan kemungkinan dibuka untuk pemain lain nanti.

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

### 4. Catat farming

Pilih akun dan item, lalu isi jumlah yang didapat. Stok akun dan progres target langsung bertambah.

### 5. Catat pengiriman dan transfer

Tombol cepat: +1 gift, +10 gift, +1 trade (4 stk), atau jumlah bebas. Transfer dari akun farming ke gudang bisa lewat gift atau trade, dipilih saat mencatat. Hanya gift yang memakai kuota. Kesalahan input bisa dibatalkan.

### 6. Histori

Semua farming, transfer, pengiriman, dan koreksi tersimpan dengan waktu, akun, dan pesanan terkait. Ada ringkasan per pelanggan yang bisa disalin sebagai bukti, misalnya “Pesanan 500 stk, terkirim 320, sisa 180”.

### 7. Tambah item (kontribusi komunitas)

Database item selalu tertinggal setiap kali game diperbarui, jadi siapa saja boleh mengusulkan item tanpa login dan tanpa hak akses. Usulan **tidak langsung masuk** ke database item.

**Form usulan**

| Kolom | Wajib |
| --- | --- |
| Nama item | Ya |
| Tipe (Material, Usable, senjata, dan lainnya) | Ya |
| Ukuran stack | Ya untuk item yang bisa ditumpuk |
| Sumber drop (monster, map) | Tidak |
| Bukti (screenshot atau tautan) | Tidak, disarankan |
| Nama pengusul (IGN) | Tidak |

**Alur**

1. Pengguna mengisi form. Aplikasi menampilkan item dengan nama serupa untuk mencegah usulan ganda.
2. Usulan tersimpan dengan status **menunggu**.
3. Admin memeriksa antrean, boleh memperbaiki isinya, lalu memilih **setujui** atau **tolak** (dengan alasan).
4. Hanya usulan yang disetujui yang masuk ke database item dan terlihat oleh semua pengguna.

**Aturan**

- Mengusulkan terbuka untuk semua orang. Menyetujui, menolak, dan mengubah database item hanya bisa dilakukan admin yang login. Pemeriksaan hak ini dilakukan di server.
- Karena tanpa login, usulan dibatasi jumlahnya per perangkat atau IP dan diberi perlindungan anti-spam (captcha).
- Ukuran dan format file bukti dibatasi.
- Selagi menunggu, pengusul tetap bisa memakai item itu sebagai item pribadi di perangkatnya.

## Aturan hitung

- Stok akun = farming + transfer masuk − transfer keluar − terkirim ± koreksi.
- Sisa pesanan = jumlah pesanan − total terkirim. Stok yang sudah terkumpul belum dihitung terkirim.
- Stok yang sudah dialokasikan ke satu pesanan tidak boleh dipakai pesanan lain.
- “Hari gift” berganti pukul 03.00 WIB. Kiriman pukul 02.59 masuk kuota hari sebelumnya.
- Kuota habis memunculkan peringatan, bukan memblokir pencatatan.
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

## Rancangan teknis

Saran awal: PWA agar bisa dibuka di HP di samping game, berjalan offline, dengan data lokal (IndexedDB) dan ekspor/impor JSON sebagai cadangan. Data farming dan pesanan tetap lokal, dan sinkronisasi cloud menyusul. Fitur usulan item butuh server kecil (database item bersama, antrean usulan, dan login admin) serta koneksi internet. Daftar item yang sudah disetujui disimpan di perangkat agar tetap bisa dipakai offline. Semua data selain item memakai ID unik (UUID) agar mudah dipindahkan ke versi multi-pengguna. Jumlah disimpan dalam satuan item, lalu ditampilkan sebagai stk.

| Entitas | Kolom utama |
| --- | --- |
| Account | id, nama, peran, ticketAktifSampai |
| Item | id, nama, tipe, ukuranStack |
| ItemSubmission | id, waktu, nama, tipe, ukuranStack, sumber, bukti, namaPengusul, status (menunggu, disetujui, ditolak), alasanTolak, waktuReview, itemId |
| Customer | id, namaIGN, catatan |
| Order | id, customerId, itemId, jumlah, harga, tenggat, status |
| Allocation | orderId, accountId, jumlahTarget |
| Ledger | id, waktu, tipe, itemId, dariAkun, keAkun, orderId, jumlahItem, jumlahKiriman, jalur |

Stok, progres, dan kuota dihitung dari Ledger agar tidak ada angka ganda yang bisa berbeda.

## Sumber data item

Database item awal diambil dari file `toram-items.json` (versi 25 Desember 2026, 8.490 item). File ini diimpor sekali sebagai isi awal. Setelah itu item baru masuk lewat usulan yang disetujui admin.

| Kolom di file | Isi |
| --- | --- |
| id | Nomor unik item, dipakai sebagai acuan di seluruh aplikasi |
| name | Nama item |
| type | Kategori item |
| processMaterial, processPoint | Jenis dan poin material hasil proses |
| sellPrice | Harga jual ke NPC |
| stackSize | Ukuran stack, dipakai sebagai ukuranStack |
| sources | Daftar sumber: monster, level, map |

**Kondisi data yang harus ditangani aplikasi**

- File belum lengkap dan belum mencakup semua item terbaru.
- `stackSize` kosong di semua item. Ukuran stack diminta saat item pertama kali dipakai, lalu disimpan. Sebelum terisi, jumlah ditampilkan dalam satuan item, bukan stk.
- 46 item tambahan (id 900001 sampai 900046) hanya punya nama dan id sementara. Sebagian kategorinya bertipe `Unknown`.
- Nama item tidak unik. Acuan data harus memakai `id`, dan pencarian menampilkan tipe serta sumber agar item yang senama bisa dibedakan.
- Kolom kosong (`null`) harus diterima tanpa error.
- Item memakai `id` angka dari file, bukan UUID. Item baru dari usulan mendapat id dari server yang tidak bentrok dengan id yang sudah ada.
- Impor ulang file tidak boleh menimpa ukuran stack yang sudah diisi atau item yang sudah disetujui.

## Rilis bertahap

1. **MVP:** akun, pesanan, catat farming, transfer dan kirim, kuota gift, histori, ekspor data, tambah item pribadi (lokal).
2. **v1.1:** target harian otomatis, ringkasan pelanggan, cocokkan stok, tambah item komunitas dengan persetujuan admin.
3. **v2:** checklist trade, lapak, spina per jam, sinkronisasi cloud, akun pengguna untuk pemain lain.

## Kriteria terima MVP

- Pesanan 500 stk dengan kiriman 100 menampilkan sisa 400.
- Akun tanpa tiket yang sudah mengirim 100 gift menampilkan sisa kuota 0, lalu kembali 100 setelah 03.00 WIB.
- Transfer farming ke gudang tidak mengubah total stok semua akun.
- Undo mengembalikan stok, kuota, dan sisa pesanan.
- Data tetap ada setelah aplikasi ditutup saat offline.

## Kriteria terima tambah item komunitas (v1.1)

- Orang tanpa akun bisa mengirim usulan item.
- Usulan berstatus menunggu atau ditolak tidak muncul di database item.
- Setelah admin menyetujui, item muncul di pencarian semua pengguna.
- Orang tanpa login admin tidak bisa menyetujui usulan atau mengubah database item.
