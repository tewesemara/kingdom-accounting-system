# Laporan implementasi KAS V0.1

**Status:** build KAS V0.1 tersedia di GitHub Pages dengan backend Supabase khusus KAS. Alur autentikasi dan akuntansi menggunakan sesi pengguna di URL publik masih perlu diuji.

| Area | Hasil |
| --- | --- |
| Infrastruktur | Proyek Supabase `KINGDOM-ACCOUNTING-SYSTEM` aktif pada paket gratis di Singapura. Migrasi `20261130142247` telah diterapkan. Repositori GitHub, lockfile, contoh environment, dan build Vite tersedia. |
| Database | Enam belas tabel publik dilindungi RLS. Skema mencakup organisasi, keanggotaan, kelas, siswa, periode, akun, jurnal, saldo awal, dan audit. Super Admin ditetapkan melalui database. |
| Aplikasi | Landing dan formulir autentikasi bilingual, dashboard berbasis keanggotaan, pemilih perusahaan, pengaturan sekolah/kelas, serta navigasi responsif tersedia. |
| Akuntansi | Tiga template COA, jurnal umum, saldo awal, posting atomik, pembalikan, buku besar, neraca saldo, laba rugi, neraca, penguncian, dan audit tersedia. |
| GitHub | Repositori `tewesemara/kingdom-accounting-system` dan branch `main` aktif. |
| Hostinger | Koneksi hPanel/hosting terautentikasi belum tersedia. Domain `kas.kingdombali.com` sudah merespons melalui HTTPS dan menampilkan halaman “Segera hadir”. Publikasi aplikasi, verifikasi koneksi dari domain akhir, dan pengujian produksi tertunda. |

## Pengujian

| Pemeriksaan | Hasil |
| --- | --- |
| TypeScript dan build produksi | Lulus dengan `npm run build`. |
| PostgreSQL lokal | Tiga rangkaian lulus dengan `npm test`. Cakupan meliputi peran owner, accountant, viewer, school admin, teacher, student, Super Admin, dan anon, isolasi, jurnal seimbang dan tidak seimbang, rollback baris gagal, idempotensi, saldo awal, buku besar, neraca saldo, laba rugi, neraca, pembalikan, audit, dan periode terkunci. |
| Supabase Auth dan PostgREST hosted | Akun uji sementara berhasil login dengan kata sandi, membaca profil sendiri, melihat daftar perusahaan kosong sesuai keanggotaan, dan logout. Akses anonim ditolak dengan HTTP 401. Akun uji dibersihkan. |
| Transaksi Supabase hosted | Dalam transaksi yang di-rollback, post seimbang dan neraca saldo terverifikasi. Posting periode terkunci ditolak dan akun kedua tidak dapat membaca jurnal perusahaan pertama. Pemeriksaan setelah rollback menemukan nol profil uji. |
| Supabase Security Advisor | Terdapat satu temuan INFO untuk tabel admin privat yang memiliki RLS tanpa kebijakan baca. Akses langsung ke tabel tersebut tertutup. |
| Audit dependensi produksi | `npm audit --omit=dev` melaporkan 0 kerentanan. |
| Chrome | Beranda dan perubahan bahasa, navigasi masuk/lupa kata sandi, registrasi Education pada lebar 390 piksel, serta penolakan konfirmasi kata sandi yang berbeda terverifikasi. Ini mencakup layar publik. Dasbor seluler dan alur browser penuh setelah login belum diuji. |
| Email dan domain publik | Pengiriman email konfirmasi/pemulihan, redirect produksi, dan pengujian end-to-end dari domain akhir masih tertunda. |

URL publik aplikasi adalah https://tewesemara.github.io/kingdom-accounting-system/.

## Pembaruan beranda dan konsep pengembangan

Baseline aplikasi tetap v0.1.0. Pembaruan ini menambahkan konsep pengembangan bilingual dan memperjelas jalur pendaftaran Education serta Business. Tiga rangkaian pengujian accounting dan build produksi lulus. Chromium memverifikasi pilihan edisi dan bahasa pada lebar 390 dan 1280 piksel. Pemeriksaan Supabase KAS mengonfirmasi RLS aktif pada 16 tabel publik. Rilis Hostinger menunggu autentikasi akun hosting.

## Verifikasi master task V0.1

Ringkasan sekolah, guru, siswa, dan bisnis kini tampil berdasarkan profil dan keanggotaan yang dapat dibaca oleh sesi pengguna. Tombol jurnal latihan memilih perusahaan dengan peran siswa. Chromium memverifikasi ringkasan lima peran, login, logout, dan navigasi jurnal latihan pada 390 dan 1280 piksel dengan respons Auth dan Data API simulasi. Tiga rangkaian pengujian PostgreSQL dan build produksi lulus. RLS aktif pada 16 tabel publik di proyek Supabase KAS. Pengiriman email konfirmasi dan pemulihan serta pengujian dari domain produksi masih tertunda.

## Rilis GitHub Pages V0.1

Build kode `4f6eed89a71cd0d67ee5e752bd7ad3808349a647` diterbitkan melalui commit `8f1614c7d5f3944eeb995267543a250d6cdcefca` di cabang `gh-pages`. HTTPS merespons HTTP 200. Aset CSS dan JavaScript identik dengan build yang diuji. Pemeriksaan HTTP dengan Origin GitHub Pages memverifikasi CORS Supabase, penolakan login uji yang sengaja tidak valid, dan penolakan akses anonim ke profil.

Tes akuntansi dan build lulus secara lokal dan di GitHub Actions. API GitHub menolak perubahan sumber Pages dengan HTTP 403. Job deploy Actions belum berhasil, sementara mekanisme publikasi cabang yang sudah aktif berhasil. Commit `2173705` menyimpan build publik sebelumnya untuk pemulihan.

Chromium di lingkungan pengujian menolak sertifikat proxy ketika membuka URL publik. Konfigurasi Site URL/redirect Supabase Auth, pengiriman email, dan alur login hingga neraca saldo dari browser produksi masih perlu diverifikasi. Skema dan data Supabase tidak diubah.

## Pemisahan Education dan Business V0.1

Pendaftaran meminta pilihan edisi sebelum menampilkan formulir. Dashboard awal mengikuti edisi profil Supabase. Identitas, navigasi, daftar perusahaan, dan pengaturan menyesuaikan ruang yang terbuka. Pengguna dengan keanggotaan lintas edisi dapat membuka ruang lain melalui tombol khusus. Kedua ruang memakai mesin akuntansi dan izin backend yang sama.

Build GitHub Pages dan tiga rangkaian tes akuntansi lulus. Chromium dengan respons Supabase simulasi memverifikasi pilihan sebelum formulir, edisi yang dikirim saat pendaftaran, dashboard awal, pemisahan daftar perusahaan, serta perpindahan ruang untuk akun yang memiliki akses pada lebar 390 dan 1280 piksel. Skema serta data Supabase tidak diubah.

### Tombol akun per edisi

Beranda menempatkan tombol Buat akun dan Masuk di kartu Education dan Business. Formulir pendaftaran mengikuti edisi kartu, termasuk saat dibuka dari halaman Masuk. Build dan tiga rangkaian tes akuntansi lulus. Chromium memverifikasi kedua alur dengan API simulasi pada lebar 390 dan 1280 piksel. Tidak ada migrasi Supabase.

### Satu akun untuk kedua edisi

Email yang sudah terdaftar dapat dipakai masuk dari kartu Education maupun Business. Supabase Auth tetap menyimpan satu identitas per email. Edisi yang dipilih saat masuk menentukan dashboard sesi, dan tombol pindah ruang tersedia untuk kedua edisi. Akses data tetap mengikuti keanggotaan dan RLS. Build, tiga rangkaian tes akuntansi, dan uji Chromium dengan respons Auth simulasi lulus untuk kedua arah, termasuk respons pendaftaran email yang sudah dipakai. Tidak ada migrasi atau perubahan data Supabase.

### Judul halaman sesuai edisi

Halaman masuk menampilkan judul KAS Education atau KAS Business. Tab browser dan kepala ruang kerja menunjukkan edisi yang aktif. Build dan tiga rangkaian tes akuntansi lulus. Judul halaman masuk, dashboard, dan jurnal diverifikasi di Chromium untuk kedua edisi dengan respons Supabase simulasi. Tidak ada perubahan database.

## V0.2 — Master Blueprint KAS V1.0 dan Konsol Owner

Pembaruan ini mengikuti *KAS Master Blueprint V1.0* (1 Desember 2026) dan menambahkan dashboard khusus owner aplikasi.

| Area | Hasil |
| --- | --- |
| Sinkronisasi skema | Dua migrasi yang sudah diterapkan di Supabase tetapi belum ada di repositori, `20261201005711` (COA format MYOB, delapan kelompok akun, akun induk/nonaktif, jurnal penyesuaian/penutup) dan `20261201020707` (log aktivitas dan RPC monitoring admin), kini disimpan apa adanya. Hash isinya identik dengan yang tercatat di Supabase. |
| Migrasi baru | `20261201025020`: tabel `company_settings` dan RPC Company Setup Assistant, template hotel/restoran/travel/umum, peran Manager/Kasir/Staff/Auditor, kelola anggota via email, dan level Admin KAS. Diterapkan ke proyek KAS; isi berkas identik dengan yang tercatat. |
| Antarmuka | Tema biru terinspirasi MYOB. Command Centre dengan Business Insights dari buku besar dan sepuluh Command Centre (modul yang belum tersedia ditandai dengan versi targetnya). Company Setup Assistant sembilan langkah. Laba rugi bertingkat dan neraca rinci per akun. Halaman pengguna dan hak akses. |
| Konsol Owner | KPI platform, tren harian 7/30/90 hari, daftar pengguna dengan filter dan ekspor CSV, log aktivitas per pengguna, kelola Admin KAS. Login, logout, membuka perusahaan, dan melihat laporan dicatat ke `activity_logs`. |

### Pengujian

| Pemeriksaan | Hasil |
| --- | --- |
| `npm test` (PGlite, keempat migrasi) | Enam rangkaian lulus, termasuk COA blueprint, jurnal penyesuaian/penutup, akun induk/nonaktif, setup assistant, template industri, peran bisnis, serta Konsol Owner yang hanya dapat diakses admin dan pengelolaan level admin oleh Super Admin. |
| `npm run build` | Lulus. |
| Chromium dengan respons Supabase simulasi | Command Centre, Konsol Owner (termasuk tooltip grafik), setup assistant, laba rugi, neraca, daftar akun, dan pengguna pada lebar 1280 dan 390 piksel tanpa error konsol dan tanpa overflow horizontal. Neraca simulasi seimbang. |
| Supabase hosted (transaksi di-rollback) | Akun owner terbaca sebagai Super Admin dan dapat membaca ringkasan, daftar pengguna, dan tren harian. Akun lain ditolak dengan `not_allowed`. RLS aktif pada semua tabel publik. |
| Security Advisor | Tiga temuan INFO untuk tabel yang sengaja hanya diakses lewat fungsi admin. Satu WARN: *Leaked Password Protection* di Supabase Auth belum aktif (pengaturan dasbor). |

Publikasi ke GitHub Pages terjadi setelah perubahan digabungkan ke `main`. Pengiriman email konfirmasi dan pemulihan serta pengujian dari domain produksi masih tertunda.

### Login Owner terpisah

Konsol Owner dipindahkan keluar dari ruang kerja perusahaan. Beranda memiliki tautan Login Owner menuju halaman login khusus di alamat `/owner` di akhir alamat aplikasi (alamat lama `#owner` dialihkan otomatis); setelah masuk, konsol tampil penuh tanpa sidebar perusahaan. Akun non-admin melihat pesan akses ditolak. Admin yang berada di ruang kerja memakai tombol Konsol Owner di bilah atas. Tes (6/6) dan build lulus. Chromium dengan respons Supabase simulasi memverifikasi tautan beranda, login gagal, kembali ke beranda, konsol admin tanpa sidebar, penolakan non-admin, dan tombol bilah atas pada lebar 1280 dan 390 piksel. Server uji yang meniru GitHub Pages (tanpa fallback SPA) memverifikasi akses langsung, muat ulang, dan pengalihan dari `#owner`. Tidak ada perubahan database.

### Ekspor Excel dan kelola pengguna

Migrasi `20261201033544` (diterapkan; isi berkas identik dengan yang tercatat) menambahkan edit profil, blokir/buka login (`banned_until`), dan hapus akun tanpa data akuntansi. Aturan hak akses ditegakkan di database: Admin KAS hanya mengelola pengguna biasa, hanya Super Admin yang mengelola akun admin, dan tidak ada yang dapat bertindak atas diri sendiri atau email owner. Setiap tindakan admin dicatat sebagai `admin_action`. Ekspor CSV diganti berkas Excel `.xlsx` (sheet Pengguna dan Aktivitas, tanggal sebagai nilai tanggal Excel, header beku dan filter) yang dibuat di browser dengan `fflate`.

Tujuh rangkaian tes lulus. Di Supabase hosted, dalam transaksi yang di-rollback, owner tidak dapat memblokir dirinya sendiri, dapat memblokir akun lain, dan tindakan tersebut tercatat. Chromium dengan Supabase simulasi memverifikasi unduhan Excel, tombol aksi per baris (tidak tampil pada baris Super Admin), panggilan edit dan blokir, batal hapus, serta tampilan Admin KAS tanpa formulir admin. Berkas Excel dibaca ulang dengan openpyxl dan LibreOffice.
