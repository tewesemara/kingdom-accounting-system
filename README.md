# Kingdom Accounting System V0.1

KAS menyediakan pembukuan multi-perusahaan untuk Business Edition dan perusahaan latihan per siswa untuk Education Edition. Antarmuka tersedia dalam bahasa Indonesia dan Inggris. Frontend memakai React, TypeScript, Vite, dan Tailwind CSS. Penyimpanan, autentikasi, serta otorisasi transaksi memakai Supabase PostgreSQL.

## Menjalankan dari sumber

Gunakan Node.js 24 atau versi yang kompatibel dengan Vite dan npm. Salin `.env.example` ke `.env.local` dan isi URL Supabase khusus KAS serta publishable key dari panel Connect proyek.

```sh
npm ci
npm test
npm run dev
npm run build
npm run preview
```

Untuk proyek kosong, terapkan migrasi di `supabase/migrations`. Migrasi ini sudah tercatat pada proyek KAS hosted dengan versi `20261130142247`. Gunakan proyek KAS untuk setiap operasi migrasi, pengujian, dan konfigurasi. Dua variabel Vite sengaja terbaca browser. Simpan kata sandi, service-role key, dan secret key di luar frontend, riwayat Git, serta artefak.

## Penggunaan

- **Business.** Daftar, masuk, lalu buat perusahaan melalui Pengaturan. Buka tahun buku di Periode. Template jasa, dagang, dan manufaktur membentuk daftar akun awal. Pemilik dapat menambahkan akun dan memberikan peran akuntan atau pembaca dengan ID akun yang ditampilkan pada Ringkasan.
- **Education.** Buat sekolah dari Pengaturan. Gunakan ID akun guru untuk membuat kelas. Admin sekolah atau guru kelas mendaftarkan akun siswa dan membuat ruang praktik beserta tahun buku. Setiap siswa mendapat perusahaan terpisah untuk setiap kelas yang diikutinya. Tampilan Ringkasan, daftar perusahaan, dan kontrol kelas mengikuti keanggotaan.
- **Super Admin.** Operator database dapat menetapkan akun yang sudah terdaftar melalui `kas_private.platform_admins`. Dashboard menunjukkan jumlah perusahaan, sekolah, dan profil. Akses jurnal tetap mengikuti keanggotaan perusahaan.
- **Periode.** Tahun buku mengikuti kalender Januari–Desember. Saldo awal diajukan sebagai jurnal pertama pada 1 Januari dengan akun neraca dan jumlah debit serta kredit yang seimbang. Periode dapat dikunci oleh pengelola dan penguncian berlaku permanen melalui aplikasi.
- **Koreksi.** Jurnal yang sudah diposting bersifat tetap. Balik jurnal umum satu kali pada tanggal yang sama atau sesudahnya dalam periode terbuka. Posting pengganti sebagai jurnal baru bila diperlukan.
- **Laporan.** Neraca saldo dan neraca dihitung kumulatif sampai tanggal laporan. Laba rugi menggunakan rentang tanggal. Neraca memasukkan laba atau rugi yang belum ditutup ke ekuitas. Buku besar menampilkan saldo berjalan debit dikurangi kredit, termasuk transaksi sebelum awal rentang. Jurnal dan audit menampilkan 100 entri terbaru. V0.1 menggunakan satu satuan mata uang pembukuan per perusahaan tanpa konversi mata uang.

## Otorisasi dan konsistensi

RLS membatasi data perusahaan melalui keanggotaan dan akses kelas melalui penugasan. Peran aplikasi berasal dari tabel izin. Metadata pendaftaran hanya menentukan nama tampilan dan preferensi edisi. Super Admin ditetapkan melalui skema privat. Pengguna dengan sesi hanya mendapat akses baca langsung ke tabel sesuai RLS. Fungsi transaksi memeriksa peran sebelum menulis, dan fungsi internal memakai search path kosong.

Nominal disimpan sebagai `numeric(20,2)`. Browser menggunakan string desimal dan BigInt untuk penjumlahan serta format nominal. Jurnal, baris, indeks saldo awal, dan audit disimpan dalam satu transaksi. Penguncian baris periode menyelaraskan posting dan penutupan periode. ID permintaan memungkinkan pengulangan posting tanpa duplikasi. Foreign key gabungan menjaga akun dan jurnal tetap berada di perusahaan yang sama.

## Rilis Hostinger

1. Jalankan `npm ci`, `npm test`, dan `npm run build` dengan konfigurasi publik proyek KAS.
2. Siapkan situs khusus `kas.kingdombali.com` pada paket Hostinger yang sudah dimiliki dan dapat dipakai tanpa biaya baru. Gunakan document root milik subdomain KAS untuk isi `dist/`. Muat ulang halaman utama sebagai langkah verifikasi build statis.
3. Tambahkan hanya record DNS yang diperlukan untuk subdomain KAS. Aktifkan sertifikat TLS dan pengalihan HTTP ke HTTPS. Periksa resolusi DNS publik dan respons HTTPS.
4. Di Supabase Auth URL Configuration, gunakan `https://kas.kingdombali.com` sebagai Site URL dan izinkan redirect URL `https://kas.kingdombali.com/`. Verifikasi konfigurasi email konfirmasi dan pemulihan menggunakan akun uji yang berhak menerima email. Parameter URL pengembangan hanya perlu diizinkan pada alur pengujian yang relevan.
5. Uji landing, registrasi dan pemulihan email, login/logout, pemilihan perusahaan, jurnal, dan laporan dari domain akhir di desktop serta ponsel. Uji isolasi antarakun sebelum menyatakan deployment selesai.

Lihat [laporan implementasi](LAPORAN.md) untuk hasil pemeriksaan dan status rilis.

Lihat [konsep dan prioritas pengembangan](ROADMAP.md) untuk rencana kedua edisi.
