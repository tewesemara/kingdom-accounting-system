# Laporan implementasi KAS V0.1

**Status:** aplikasi dapat diuji di lingkungan pengembangan dengan backend Supabase khusus KAS. Publikasi Hostinger dan push GitHub masih tertunda.

| Area | Hasil |
| --- | --- |
| Infrastruktur | Proyek Supabase `KINGDOM-ACCOUNTING-SYSTEM` aktif pada paket gratis di Singapura. Migrasi `20261130142247` telah diterapkan. Repositori Git lokal, lockfile, contoh environment, dan build Vite tersedia. |
| Database | Enam belas tabel publik dilindungi RLS. Skema mencakup organisasi, keanggotaan, kelas, siswa, periode, akun, jurnal, saldo awal, dan audit. Super Admin ditetapkan melalui database. |
| Aplikasi | Landing dan formulir autentikasi bilingual, dashboard berbasis keanggotaan, pemilih perusahaan, pengaturan sekolah/kelas, serta navigasi responsif tersedia. |
| Akuntansi | Tiga template COA, jurnal umum, saldo awal, posting atomik, pembalikan, buku besar, neraca saldo, laba rugi, neraca, penguncian, dan audit tersedia. |
| GitHub | GitHub menolak pembuatan repositori melalui GraphQL dan REST dengan izin integrasi saat ini. Remote yang dituju adalah `tewesemara/kingdom-accounting-system`. |
| Hostinger | Koneksi hPanel/hosting terautentikasi belum tersedia. DNS publik mengembalikan NXDOMAIN untuk `kas.kingdombali.com`. Situs, DNS, sertifikat HTTPS, verifikasi koneksi dari domain akhir, dan pengujian produksi tertunda. |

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

Tidak ada URL produksi yang terverifikasi.

## Pembaruan beranda dan konsep pengembangan

Baseline aplikasi tetap v0.1.0. Pembaruan ini menambahkan konsep pengembangan bilingual dan memperjelas jalur pendaftaran Education serta Business. Tiga rangkaian pengujian accounting dan build produksi lulus. Chromium memverifikasi pilihan edisi dan bahasa pada lebar 390 dan 1280 piksel. Pemeriksaan Supabase KAS mengonfirmasi RLS aktif pada 16 tabel publik. Rilis Hostinger menunggu autentikasi akun hosting.
