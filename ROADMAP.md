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
| 4. Dagang dan keuangan | Jurnal khusus, buku pembantu, persediaan dan HPP, kas kecil, rekonsiliasi bank, aset tetap, utang jangka panjang | Berikutnya |
| 5. Manufaktur dan pajak | Harga pokok pesanan dan proses, akuntansi instansi pemerintah, PPh, PPN, KUP | Direncanakan |
| 6. Uji coba dan rilis 1.0 | Sekolah percontohan, simulasi TKA AKL, domain kas.kingdombali.com | Direncanakan |

## Peta elemen CP

| Kode | Elemen | Dukungan KAS |
| --- | --- | --- |
| E1–E4 | Dasar-dasar AKL fase E (nama elemen perlu dicocokkan dengan dokumen resmi) | Soal pilihan ganda dan isian |
| F1 | Ekonomi bisnis dan administrasi umum | Soal pilihan ganda dan isian |
| F2 | Akuntansi perusahaan jasa, dagang, dan manufaktur | Perusahaan latihan dan studi kasus jurnal; dagang dan manufaktur di Tahap 4–5 |
| F3 | Akuntansi lembaga/instansi pemerintah | Tahap 5 |
| F4 | Akuntansi keuangan | Tahap 4 |
| F5 | Komputer akuntansi | Seluruh aplikasi KAS |
| F6 | Perpajakan | Tahap 5 |

## Batasan teknis

Simpan setiap perubahan skema sebagai migrasi SQL di `supabase/migrations` dengan versi yang sama seperti di proyek Supabase. Terapkan RLS dan pemeriksaan hak akses di backend, gunakan publishable key di frontend, simpan nilai uang sebagai `numeric`, posting jurnal seimbang secara atomik, dan pertahankan jejak audit serta penguncian periode.
