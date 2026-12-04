# Master Blueprint KAS V1.0 / KAS Master Blueprint V1.0

Kingdom Accounting System (KAS) adalah aplikasi akuntansi web dengan satu mesin akuntansi double-entry untuk dua edisi. Education Edition melayani SMK Akuntansi kelas X–XII. Business Edition melayani UMKM dan perusahaan. Desainnya terinspirasi MYOB dan Accurate dengan identitas KAS sendiri: dominan biru, bilingual Indonesia–Inggris, dan multi-company. Dokumen ini mengikuti *KAS Master Blueprint V1.0* tanggal 1 Desember 2026.

KAS is a web accounting application with one double-entry engine for two editions. Education Edition serves vocational accounting students in grades X–XII. Business Edition serves small businesses and companies. Edition separation is handled through permissions and features, not through separate engines.

## Arsitektur / Architecture

Website KAS → Login dan Role Management → Accounting Engine (validasi dan posting) → modul transaksi dan laporan → Supabase (database, RLS, audit trail).

| Komponen | Ketetapan |
| --- | --- |
| Kode / database / hosting | GitHub `tewesemara/kingdom-accounting-system` / Supabase `tvthkqfecskbxdgwyojc` / Hostinger `kas.kingdombali.com` (GitHub Pages sebagai rilis sementara) |
| Sistem | Multi-company, double-entry, posting atomik, debit = kredit |
| Mata uang | Rupiah; multi-currency direncanakan |
| Pemisahan | KAS terpisah dari Bali Driver & Guide (`driver.kingdombali.com`) |

## Pengguna dan hak akses / Users and permissions

| Peran | Kewenangan | Status |
| --- | --- | --- |
| Super Admin KAS | Seluruh platform, Konsol Owner, kelola Admin KAS | Tersedia |
| Admin KAS | Konsol Owner untuk operasional dan layanan | Tersedia |
| Admin Sekolah, Guru, Siswa | Sekolah dan kelas; praktik, tugas, dan penilaian | Tersedia (ujian dan UKK di V0.8) |
| Owner Perusahaan | Perusahaan, setup, dan pengguna | Tersedia |
| Manager, Accounting, Kasir, Staff | Pencatatan dan laporan sesuai peran | Tersedia; batasan per modul menyusul bersama modulnya |
| Auditor | Pemeriksaan dengan akses baca | Tersedia |

Akses selalu dibatasi pada perusahaan, sekolah, dan kelas yang menjadi kewenangan pengguna. Konsol Owner menampilkan data pengguna, tetapi akses jurnal tetap mengikuti keanggotaan perusahaan.

## Alur awal penggunaan / Onboarding flow

Website KAS → login atau pendaftaran → pilih atau buat perusahaan → **Company Setup Assistant** (9 langkah: identitas, jenis usaha, tahun buku, mata uang dan pajak, Chart of Accounts, saldo awal akun, saldo pelanggan dan pemasok, saldo persediaan, validasi dan aktivasi) → **Command Centre** → transaksi dan laporan.

## Command Centre dan modul / Command Centre and modules

| Command Centre | Isi | Versi |
| --- | --- | --- |
| Accounts | Daftar akun, jurnal (umum, saldo awal, penyesuaian, penutup, pembalik), buku besar, neraca saldo | Tersedia |
| Reports | Laba rugi bertingkat, neraca, neraca saldo | Tersedia; perubahan ekuitas, arus kas, ekspor Excel/PDF di V0.7 |
| Settings & Utilities | Setup perusahaan, pengguna dan hak akses, periode dan penguncian, jejak audit | Tersedia; import/export/backup menyusul |
| Banking, Card File | Spend/Receive Money, rekonsiliasi, kontak | V0.4 |
| Sales, Purchases | Penawaran, order, faktur, pembayaran, retur, piutang/utang | V0.5 |
| Inventory | Item, transfer, penyesuaian, opname, FIFO/average, HPP | V0.6 |
| Fixed Assets, Payroll | Register aset, penyusutan; gaji dan slip | V1.1 |
| Manufacturing, Tax | BOM, produksi, HPP produksi; PPN/PPh | V1.2 |

Business Insights pada Command Centre menghitung Kas dan bank, Piutang usaha, Utang usaha, dan Laba bersih tahun berjalan dari buku besar perusahaan aktif.

## Chart of Accounts

Kode mengikuti format MYOB: `1-0000` Aset, `2-0000` Kewajiban, `3-0000` Ekuitas, `4-0000` Pendapatan, `5-0000` HPP, `6-0000` Beban, `8-0000` Pendapatan lain, `9-0000` Beban lain. Akun induk (header) tidak dapat diposting. Akun dapat dinonaktifkan. Setiap akun menyimpan saldo normal, termasuk akun kontra seperti akumulasi penyusutan. Template tersedia untuk perusahaan jasa, dagang, manufaktur, hotel, restoran, travel, dan umum.

## Rencana versi / Release plan

| Versi | Target | Status |
| --- | --- | --- |
| V0.1 | Fondasi dan dashboard | Selesai |
| V0.2 | Company Setup dan COA | Selesai: setup 9 langkah, COA format MYOB, 7 template, peran bisnis, Konsol Owner |
| V0.3 | Accounting Engine | Sebagian: jurnal penyesuaian/penutup, akun induk/nonaktif tersedia; penutupan tahun otomatis menyusul |
| V0.4 | Banking dan Card File | Berikutnya |
| V0.5 | Sales dan Purchases | Direncanakan |
| V0.6 | Inventory | Direncanakan |
| V0.7 | Financial Reporting | Direncanakan |
| V0.8 | Education Edition (tugas, ujian, penilaian, UKK) | Sebagian: tugas dan penilaian otomatis tersedia; ujian berwaktu dan simulasi UKK berikutnya |
| V0.9 | Pengujian terintegrasi | Direncanakan |
| V1.0 | Official Release | Direncanakan |
| V1.1 | Fixed Assets dan Payroll | Direncanakan |
| V1.2 | Manufacturing dan fitur lanjutan | Direncanakan |
| V2.0 | Enterprise dan integrasi eksternal | Direncanakan |

## Checklist fase / Phase checklist

- **Phase 1 Fondasi:** [x] repository GitHub · [x] Supabase khusus KAS · [ ] subdomain Hostinger · [x] login dan registrasi · [x] dashboard biru · [x] multi-company dan hak akses
- **Phase 2 Core Accounting Engine:** [x] Company Setup Assistant · [x] Chart of Accounts · [x] Opening Balance · [x] General Journal · [x] posting debit kredit · [x] General Ledger dan Trial Balance
- **Phase 3 Operasional:** [ ] Banking · [ ] Card File · [ ] Sales · [ ] Purchases · [ ] utang dan piutang · [ ] Inventory dan HPP
- **Phase 4 Financial Reporting:** [x] neraca saldo · [x] laba rugi · [x] neraca · [ ] perubahan ekuitas · [ ] arus kas · [ ] closing period otomatis · [ ] ekspor Excel dan PDF
- **Phase 5 Education Edition:** [x] admin sekolah dan guru · [x] kelas dan siswa · [x] Virtual Company · [x] tugas · [ ] ujian berwaktu · [x] penilaian otomatis · [ ] simulasi UKK
- **Phase 6 Advanced Business:** [ ] Fixed Assets · [ ] Payroll · [ ] Tax Management · [ ] Manufacturing · [ ] Multi-currency · [ ] analisis bisnis
- **Phase 7 Komersialisasi:** [ ] paket berlangganan (Education Student/School, Business Starter/Professional/Enterprise) · [ ] payment gateway · [ ] lisensi · [ ] website pemasaran · [ ] dokumentasi · [ ] customer support
- **Phase 8 Final QA & Release:** [ ] siklus akuntansi · [ ] keamanan RLS · [ ] isolasi antarperusahaan · [ ] performa · [ ] uji coba sekolah dan perusahaan · [ ] publikasi V1.0

## Visi jangka panjang / Long-term vision

KAS Education, KAS Business, KAS POS, KAS Mobile (Android dan iOS), KAS AI (Accounting Assistant), dan KAS Academy membentuk ekosistem produk digital Kingdom Bali di bidang akuntansi, pendidikan, dan manajemen bisnis.

## Batasan teknis / Technical constraints

Simpan setiap perubahan skema sebagai migrasi SQL di `supabase/migrations` dengan versi yang sama seperti di proyek Supabase. Terapkan RLS dan pemeriksaan hak akses di backend, gunakan publishable key di frontend, simpan nilai uang sebagai `numeric`, posting jurnal seimbang secara atomik, dan pertahankan jejak audit serta penguncian periode. Prioritas blueprint: dashboard, Company Setup Assistant, Chart of Accounts, dan Accounting Engine sebelum modul penjualan dan pembelian.
