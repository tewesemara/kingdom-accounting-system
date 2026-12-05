# Rencana pengembangan KAS Education

KAS fokus sebagai aplikasi praktik akuntansi untuk SMK program keahlian Akuntansi dan Keuangan Lembaga (AKL), disusun mengikuti Capaian Pembelajaran dalam Keputusan Kepala BSKAP Nomor 046/H/KR/2025. Business Edition dipisahkan menjadi produk tersendiri dengan repositori dan database sendiri. Rincian lengkap ada di dokumen *Blueprint KAS Education* (4 Desember 2026).

## Tahap rilis

| Tahap | Isi | Status |
| --- | --- | --- |
| Fondasi | Login, sekolah, kelas, siswa, perusahaan latihan per siswa, jurnal, buku besar, neraca saldo, laba rugi, neraca, penguncian periode, jejak audit, Konsol Owner | Selesai |
| Tugas | Studi kasus jurnal, pilihan ganda, isian; penilaian otomatis; nilai diubah guru | Selesai (V0.3) |
| 1. Fokus Education | Business dihapus; label elemen CP dan laporan capaian; tingkat dan tahun ajaran kelas; impor siswa dari daftar email | Selesai (V0.3) |
| 2. Asesmen | Ujian berwaktu, bank soal per elemen, ekspor nilai ke Excel | Selesai (V0.4) |
| 3. Siklus jasa lengkap | Kertas kerja, perubahan ekuitas, arus kas, latihan mandiri, simulasi UKK jasa | Selesai (V0.5) |
| 4a. Dagang | Akun dagang (pembelian, retur, potongan, beban angkut), kas kecil, pelanggan dan pemasok, buku pembantu piutang/utang, jurnal khusus, kartu persediaan FIFO dan rata-rata | Selesai (V0.6) |
| 4b. Keuangan | Dana kas kecil (imprest), rekonsiliasi bank bentuk skontro, aset tetap dan penyusutan (garis lurus, saldo menurun ganda, jumlah angka tahun), tabel utang obligasi dan pinjaman bank, simulasi UKK dagang | Selesai (V0.7) |
| 5a. Manufaktur dan pajak | Laporan harga pokok produksi, harga pokok pesanan (tarif BOP, selisih BOP), harga pokok proses (rata-rata tertimbang), PPh 21 tahunan Pasal 17, faktur PPN 12% DPP 11/12, SPT Masa PPN dengan jurnal kompensasi | Selesai (V0.8) |
| 5b. Instansi pemerintah | Template Instansi pemerintah (SAP akrual PP 71/2010): akun LO dan LRA, anggaran, Laporan Realisasi Anggaran, Laporan Operasional, Perubahan Ekuitas, Neraca, panduan jurnal, paket latihan | Selesai (V0.9) |
| 6a. Simulasi TKA dan domain | Paket Simulasi TKA program keahlian AKL (30 soal, 60 menit, diacak; 18 PG, 7 benar/salah, 5 PG kompleks); soal pilihan ganda kompleks; KAS tayang di https://kas.kingdombali.com | Selesai (V0.11) |
| 6b. Uji coba dan rilis 1.0 | Sekolah percontohan, umpan balik guru dan siswa, perbaikan, rilis 1.0 | Berikutnya (perlu sekolah percontohan) |

## Peta elemen CP

| Kode | Elemen | Dukungan KAS |
| --- | --- | --- |
| E1–E4 | Dasar-dasar AKL fase E (nama elemen perlu dicocokkan dengan dokumen resmi) | Soal pilihan ganda dan isian |
| F1 | Ekonomi bisnis dan administrasi umum | Soal pilihan ganda dan isian |
| F2 | Akuntansi perusahaan jasa, dagang, dan manufaktur | Perusahaan latihan dan studi kasus jurnal; dagang (buku pembantu, jurnal khusus, persediaan) sejak V0.6; manufaktur (HPP produksi, pesanan, proses) sejak V0.8 |
| F3 | Akuntansi lembaga/instansi pemerintah | Template SAP akrual, LRA/LO/Neraca (V0.9) |
| F4 | Akuntansi keuangan | Kas kecil, rekonsiliasi bank, aset tetap, utang jangka panjang (V0.7) |
| F5 | Komputer akuntansi | Seluruh aplikasi KAS |
| F6 | Perpajakan | PPh 21, PPN, SPT Masa PPN (V0.8) |

## Batasan teknis

Simpan setiap perubahan skema sebagai migrasi SQL di `supabase/migrations` dengan versi yang sama seperti di proyek Supabase. Terapkan RLS dan pemeriksaan hak akses di backend, gunakan publishable key di frontend, simpan nilai uang sebagai `numeric`, posting jurnal seimbang secara atomik, dan pertahankan jejak audit serta penguncian periode.
