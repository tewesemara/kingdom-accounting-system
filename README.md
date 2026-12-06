# Kingdom Accounting System V0.5 — KAS Education

KAS Education adalah aplikasi praktik akuntansi untuk SMK program keahlian Akuntansi dan Keuangan Lembaga: setiap siswa mendapat perusahaan latihan, guru membuat tugas yang dinilai otomatis, dan capaian dipetakan ke elemen Capaian Pembelajaran. Business Edition sudah dihapus dari KAS dan akan dibangun sebagai produk terpisah. Antarmuka tersedia dalam bahasa Indonesia dan Inggris. Frontend memakai React, TypeScript, Vite, dan Tailwind CSS. Penyimpanan, autentikasi, serta otorisasi transaksi memakai Supabase PostgreSQL.

## Menjalankan dari sumber

Gunakan Node.js 24 atau versi yang kompatibel dengan Vite dan npm. Salin `.env.example` ke `.env.local` dan isi URL Supabase khusus KAS serta publishable key dari panel Connect proyek.

```sh
npm ci
npm test
npm run dev
npm run build
npm run preview
```

Untuk proyek kosong, terapkan migrasi di `supabase/migrations` secara berurutan. Keempat migrasi sudah tercatat pada proyek KAS hosted dengan versi yang sama dengan nama berkasnya (`20261130142247`, `20261201005711`, `20261201020707`, `20261201025020`). Migrasi `20261201033544` (manajemen pengguna) dan `20261204100659` (tugas dan penilaian) juga sudah tercatat pada proyek hosted. Migrasi `20261204113302` (Tahap 1 Education), `20261204113349` (penghapusan Business), `20261204114759` (ujian dan bank soal), `20261204115559` (siklus jasa), `20261204121057` (dagang dan buku pembantu), `20261204124323` (wizard perusahaan baru), `20261204131220` (kelas dengan email guru), `20261204152848` (keuangan Tahap 4b), `20261204153721` (manufaktur dan pajak), `20261204160525` (instansi pemerintah), `20261205061718` (pilihan ganda kompleks), `20261205082646` (kertas kerja saldo awal), dan `20261206133233` (pendaftaran siswa tertunda) juga sudah tercatat pada proyek hosted. Gunakan proyek KAS untuk setiap operasi migrasi, pengujian, dan konfigurasi. Dua variabel Vite sengaja terbaca browser. Simpan kata sandi, service-role key, dan secret key di luar frontend, riwayat Git, serta artefak.

## Penggunaan

- **Beranda publik (V0.18).** Pengunjung yang belum masuk melihat beranda `src/Landing.tsx`: contoh jurnal yang berganti otomatis, demo penilaian jurnal per baris, fitur per peran, modul per elemen CP, cara memasang di HP (QR) dan laptop (pemasang Windows), unduhan panduan PDF, tanya jawab, serta kontak. Pengguna yang sudah masuk, termasuk yang membuka dari ikon aplikasi, langsung masuk ke ruang kerja. File unduhan ada di `public/unduh/`: `Pasang-KAS-Education.bat` (membuat ikon KAS di Desktop dan menu Start lewat Edge/Chrome mode aplikasi, dengan jendela loading PowerShell), `Tutorial-Penggunaan-KAS.pdf`, `KAS-Fungsi-dan-Penerapan.pdf`, dan `kas-qr.svg`. Hostinger mengirim file `.bat` sebagai lampiran (aturan di `.htaccess` yang dibuat workflow), dan service worker tidak menyimpan folder unduhan di cache.
- **Sekolah dan kelas.** Daftar akun KAS Education, lalu buat sekolah dari menu Sekolah baru (sekolah mendapat satu perusahaan contoh dengan template jasa, dagang, atau manufaktur). Gunakan ID akun guru untuk membuat kelas. Admin sekolah atau guru kelas mendaftarkan akun siswa dan membuat ruang praktik beserta tahun buku. Setiap siswa mendapat perusahaan terpisah untuk setiap kelas yang diikutinya. Tampilan Ringkasan, daftar perusahaan, dan kontrol kelas mengikuti keanggotaan.
- **Hanya Education (V0.3).** Business Edition, Company Setup Assistant, peran bisnis (Owner, Manager, Accounting, Kasir, Staff, Auditor, Pembaca), dan template hotel/restoran/travel/umum dihapus. Semua profil berstatus Education; template akun yang tersedia adalah perusahaan jasa, dagang, dan manufaktur sesuai kurikulum. Beranda ruang kerja menampilkan ringkasan perusahaan latihan dan modul yang direncanakan per tahap.
- **Kelas, tingkat, dan tahun ajaran.** Kelas menyimpan tingkat (X, XI, XII) dan tahun ajaran (mis. 2026/2027). Guru atau admin sekolah dapat mendaftarkan hingga 200 siswa sekaligus dari daftar email akun KAS (boleh email belajar.id); setiap siswa otomatis mendapat perusahaan latihan "Latihan <nama>". Hasil per email: terdaftar, sudah di kelas, belum punya akun, atau tidak dapat didaftarkan.
- **Elemen Capaian Pembelajaran.** Setiap soal dapat diberi label elemen CP (fase E: E1–E4, fase F: F1–F6 sesuai CP Akuntansi). Menu Tugas menampilkan capaian per elemen: poin diperoleh ÷ poin maksimum dari soal berlabel pada tugas yang sudah dikumpulkan, per siswa dan rata-rata kelas. Siswa melihat capaiannya sendiri. Nama elemen fase E perlu dicocokkan dengan dokumen CP resmi.
- **Tugas dan penilaian (Education).** Menu **Tugas dan penilaian** tersedia di ruang Education. Guru atau admin sekolah membuat tugas per kelas dengan tiga jenis soal: studi kasus transaksi (siswa menjurnal), pilihan ganda, dan isian singkat. Kunci jurnal memakai kode akun dari perusahaan latihan kelas. Tugas disimpan sebagai draf, lalu diterbitkan (soal terkunci), ditutup, atau dibuka lagi. Siswa menyimpan jawaban sementara dan mengumpulkan sekali sebelum batas waktu. Saat dikumpulkan, setiap jawaban jurnal yang seimbang diposting ke perusahaan latihan siswa sehingga tampil di buku besar dan laporan. Penilaian otomatis: studi kasus mendapat poin sebanding dengan baris yang tepat (akun, sisi debit/kredit, dan nominal) dibagi jumlah baris kunci atau jawaban yang terbanyak; pilihan ganda dan isian bernilai penuh atau nol (isian mengabaikan huruf besar/kecil dan spasi berlebih); cek hasil akhir memberi poin sebanding dengan akun yang saldo bersihnya sama dengan kunci. Nilai = total poin ÷ poin maksimum × 100. Guru melihat rekap nilai per siswa dan per soal, dapat mengganti nilai akhir, dan menulis catatan. Kunci jawaban tersembunyi dari siswa sampai tugas ditutup.
- **Ujian berwaktu (V0.4).** Saat membuat tugas, guru memilih jenis *Tugas* atau *Ujian berwaktu* (5–600 menit) dan dapat mengacak urutan soal serta pilihan jawaban per siswa. Waktu siswa dihitung sejak menekan **Mulai ujian** (dibatasi batas waktu tugas bila ada, dengan kelonggaran pengiriman 2 menit). Jawaban tersimpan otomatis tiap 30 detik dan dikumpulkan saat waktu habis. Nilai ujian terlihat oleh siswa setelah guru menutup ujian. Menutup tugas atau ujian mengumpulkan otomatis jawaban tersimpan yang belum dikumpulkan, termasuk memposting jurnalnya ke perusahaan latihan siswa.
- **Bank soal.** Guru menyimpan soal beserta kuncinya dari editor tugas (**Simpan ke bank**) dan mengambilnya kembali (**Ambil dari bank soal**) dengan filter elemen CP, jenis soal, dan kata kunci. Soal dapat dibagikan; soal yang dibagikan terlihat oleh semua guru dan admin sekolah KAS, tetapi tidak oleh siswa.
- **Ekspor nilai.** Rekap nilai tugas dan laporan capaian per elemen dapat diekspor ke Excel (.xlsx), termasuk poin per soal dan status setiap siswa.
- **Siklus perusahaan jasa lengkap (V0.5).** Menu Reports kini berisi **Kertas kerja** (neraca lajur 10 kolom: neraca saldo, penyesuaian, neraca saldo disesuaikan, laba rugi, neraca, beserta laba/rugi bersih penyeimbang), **Perubahan ekuitas** (modal awal, setoran, laba bersih, prive, modal akhir), dan **Arus kas** metode langsung (operasi, investasi, pendanaan; aset tetap 1-2xxx = investasi, ekuitas dan utang jangka panjang 2-2xxx = pendanaan). Jurnal penutup tidak dihitung di kertas kerja dan arus kas; saldo awal tidak dihitung di arus kas.
- **Jurnal penyesuaian dalam soal.** Soal studi kasus dapat ditandai sebagai *Jurnal penyesuaian* sehingga diposting sebagai penyesuaian dan tampil di kolom penyesuaian kertas kerja.
- **Latihan mandiri.** Jenis tugas ketiga: kunci jawaban terlihat segera setelah siswa mengumpulkan, siswa boleh **Ulangi latihan**, dan jurnalnya tidak diposting ke buku besar perusahaan latihan.
- **Paket simulasi UKK jasa.** Tombol **Paket UKK jasa** membuat draf ujian 120 menit "Laundry Bersih Kilat": 11 transaksi Januari, 4 jurnal penyesuaian, 3 pilihan ganda, dan 2 isian (laba bersih Rp3.550.000, modal akhir Rp52.550.000), total 100 poin. Tahun soal mengikuti tahun buku perusahaan latihan kelas.
- **Konsol Owner.** Konsol berada di luar ruang kerja perusahaan dengan login sendiri. Beranda tidak menampilkan tautan ke konsol: admin membukanya lewat tombol Konsol Owner di bilah atas ruang kerja, atau dengan menambahkan `/owner` di akhir alamat aplikasi: https://tewesemara.github.io/kingdom-accounting-system/owner (nanti https://kas.kingdombali.com/owner). Build menyalin `index.html` ke `owner/index.html` sehingga hosting statis seperti GitHub Pages dan Hostinger melayani alamat itu tanpa pengaturan server. Akun yang bukan admin ditolak. Admin yang sedang di ruang kerja melihat tombol Konsol Owner di bilah atas. Email owner di `kas_private.platform_owner_emails` otomatis menjadi Super Admin setelah email dikonfirmasi. Konsol Owner menampilkan jumlah pengguna, pengguna aktif, perusahaan, sekolah, dan jurnal; tren harian pendaftaran, pengguna aktif, dan jurnal; daftar pengguna dengan pencarian, filter, status konfirmasi, login terakhir, aktivitas terakhir, dan ekspor CSV; serta log aktivitas sesi dan transaksi. Data pengguna dan aktivitas diekspor ke Excel (.xlsx, dua sheet). Setiap baris pengguna memiliki aksi Edit (nama tampilan), Nonaktifkan/Aktifkan login, dan Hapus; akun yang sudah memiliki data akuntansi atau keanggotaan hanya dapat dinonaktifkan. Log aktivitas tidak dapat diubah atau dihapus agar jejak audit tetap utuh. Super Admin dapat memberi atau mencabut akses Admin KAS berdasarkan email. Admin KAS hanya mengelola pengguna biasa: tidak dapat menambah atau mencabut admin dan tidak dapat mengubah, menonaktifkan, atau menghapus akun Super Admin maupun admin lain. Tidak ada admin yang dapat bertindak atas akunnya sendiri atau email owner. Akses jurnal tetap mengikuti keanggotaan perusahaan.
- **Periode.** Tahun buku mengikuti kalender Januari–Desember. Saldo awal diajukan sebagai jurnal pertama pada 1 Januari dengan akun neraca dan jumlah debit serta kredit yang seimbang. Periode dapat dikunci oleh pengelola dan penguncian berlaku permanen melalui aplikasi.
- **Jurnal.** Jenis jurnal: umum, saldo awal, penyesuaian, penutup (31 Desember), dan pembalik. Akun induk dan akun nonaktif tidak dapat diposting.
- **Koreksi.** Jurnal yang sudah diposting bersifat tetap. Balik jurnal umum atau penyesuaian satu kali pada tanggal yang sama atau sesudahnya dalam periode terbuka. Posting pengganti sebagai jurnal baru bila diperlukan.
- **Laporan.** Neraca saldo dan neraca dihitung kumulatif sampai tanggal laporan. Laba rugi menggunakan rentang tanggal dan bertingkat: pendapatan, HPP, laba kotor, beban operasional, laba operasional, pendapatan dan beban lain-lain, laba bersih. Neraca memasukkan laba atau rugi yang belum ditutup ke ekuitas. Buku besar menampilkan saldo berjalan debit dikurangi kredit, termasuk transaksi sebelum awal rentang. Jurnal dan audit menampilkan 100 entri terbaru. V0.1 menggunakan satu satuan mata uang pembukuan per perusahaan tanpa konversi mata uang.

## Otorisasi dan konsistensi

RLS membatasi data perusahaan melalui keanggotaan dan akses kelas melalui penugasan. Peran aplikasi berasal dari tabel izin. Metadata pendaftaran hanya menentukan nama tampilan dan preferensi edisi. Super Admin ditetapkan melalui skema privat. Pengguna dengan sesi hanya mendapat akses baca langsung ke tabel sesuai RLS. Fungsi transaksi memeriksa peran sebelum menulis, dan fungsi internal memakai search path kosong.

Nominal disimpan sebagai `numeric(20,2)`. Browser menggunakan string desimal dan BigInt untuk penjumlahan serta format nominal. Jurnal, baris, indeks saldo awal, dan audit disimpan dalam satu transaksi. Penguncian baris periode menyelaraskan posting dan penutupan periode. ID permintaan memungkinkan pengulangan posting tanpa duplikasi. Foreign key gabungan menjaga akun dan jurnal tetap berada di perusahaan yang sama.

## Rilis GitHub Pages

URL aplikasi: https://tewesemara.github.io/kingdom-accounting-system/

1. Jalankan `npm ci`, `npm test`, dan `npm run build -- --base=/kingdom-accounting-system/` dengan konfigurasi publik proyek KAS.
2. Workflow GitHub Pages menjalankan tes sebelum menerbitkan `dist/` dari `main` jika sumber Pages diatur ke GitHub Actions. Cabang `gh-pages` menyimpan build statis yang dapat dipilih sebagai sumber pemulihan.
3. Di Supabase Auth URL Configuration, gunakan URL aplikasi di atas sebagai Site URL dan izinkan URL yang sama untuk redirect email. Uji email konfirmasi dan pemulihan dengan akun uji yang berhak menerima email.
4. Verifikasi HTTPS, aset, login/logout, pemilihan perusahaan, jurnal, dan laporan dari URL publik.

Lihat [laporan implementasi](LAPORAN.md) untuk hasil pemeriksaan dan status rilis.

Lihat [konsep dan prioritas pengembangan](ROADMAP.md) untuk rencana kedua edisi.


## Deploy ke kas.kingdombali.com (Hostinger)

Setiap push ke `main`, workflow *Deploy KAS to GitHub Pages* juga membangun KAS dengan base `/` dan mengirim hasilnya ke cabang `hostinger-dist` (file build) serta `hostinger-zip` (arsip `kas-dist.zip`). Untuk menerbitkan ke https://kas.kingdombali.com jalankan dua operasi Hostinger:

1. *Deploy website Git repository*: repositori `https://github.com/tewesemara/kingdom-accounting-system.git`, cabang `hostinger-zip`, direktori `kas-deploy`.
2. *Deploy static site archive*: `kas-deploy/kas-dist.zip` (menimpa isi situs dengan build terbaru).

GitHub Pages (https://tewesemara.github.io/kingdom-accounting-system/) tetap diperbarui otomatis.

## Aplikasi terpasang (PWA)

KAS bisa dipasang di HP seperti aplikasi: di Android buka situsnya di Chrome lalu pilih *Instal aplikasi* / *Tambahkan ke layar utama*; di iPhone buka di Safari, ketuk *Bagikan* › *Tambah ke Layar Utama*. File terkait ada di `public/`: `manifest.webmanifest` (nama KAS, tampilan standalone), ikon 192/512 biasa dan maskable di `public/icons/`, `apple-touch-icon-v2.png` (180×180), dan `sw.js` (service worker yang hanya menyimpan file aplikasi; data Supabase selalu diambil langsung). Ikon KAS (monogram K dengan grafik batang, latar navy #102039 ke #0b0b0b) bersumber dari `design/kas-icon.svg` dan `design/kas-icon-maskable.svg`, dirender dengan `rsvg-convert`.
