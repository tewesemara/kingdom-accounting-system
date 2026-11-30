# Konsep pengembangan KAS / KAS development concept

Kingdom Accounting System menyediakan satu Accounting Engine untuk pembelajaran SMK kelas X–XII dan pembukuan perusahaan. Education Edition mengatur akses melalui sekolah, kelas, dan ruang praktik siswa. Business Edition mengatur akses melalui keanggotaan perusahaan. Kedua edisi memproses pencatatan dan laporan dengan aturan akuntansi yang sama.

Kingdom Accounting System provides a shared accounting engine for vocational education and business bookkeeping. Education Edition manages access through schools, classes, and individual practice companies. Business Edition manages access through company membership. Both editions apply the same ledger and reporting rules.

## Prioritas / Priorities

| Tahap | Lingkup dan kriteria penerimaan / Scope and acceptance criteria |
| --- | --- |
| 1 · Fondasi / Foundation | Verifikasi build dan konfigurasi Supabase KAS. Terbitkan ke Hostinger, lalu konfirmasi bahwa aplikasi publik memuat dan dapat menghubungi Supabase. / Verify the build and KAS Supabase configuration. Publish to Hostinger, then confirm the public app loads and reaches Supabase. |
| 2 · Antarmuka / Interface | Gunakan identitas KAS yang konsisten. Beranda bilingual menjelaskan kedua edisi, dan tombol pendaftaran memilih edisi yang sesuai pada layar desktop serta ponsel. / Apply consistent KAS branding. The bilingual landing page explains both editions, and registration buttons select the correct edition on desktop and mobile. |
| 3–5 · Akses dan akuntansi / Access and accounting | Verifikasi konfirmasi email dan pemulihan akun, hak akses sekolah dan perusahaan, serta alur dari tahun buku hingga laporan. Uji isolasi, posting atomik, koreksi, dan periode terkunci. / Verify account confirmation and recovery, school and company permissions, and workflows from fiscal setup to reports. Test isolation, atomic posting, corrections, and locked periods. |
| 6–13 · Modul operasional / Operations | Tambahkan kas dan bank, penjualan, pembelian, persediaan, aset tetap, manufaktur, pajak, dan laporan sesuai urutan master job list. Telusuri jurnal otomatis ke transaksi sumbernya. / Add banking, sales, purchases, inventory, fixed assets, manufacturing, tax, and reports in master job list order. Trace automatic journals to their source transactions. |
| 14–18 · Edisi dan administrasi / Editions and administration | Kembangkan alur sekolah, guru, siswa, bisnis, serta administrasi platform sesuai prioritas master job list. / Extend school, teacher, student, business, and platform administration workflows in master job list order. |
| 19–20 · Verifikasi rilis / Release verification | Jalankan pengujian keamanan, akuntansi, dan perangkat pada setiap rilis. Verifikasi HTTPS dan koneksi Supabase di produksi serta catat commit dan hasil uji. / Run security, accounting, and device checks for each release. Verify HTTPS and Supabase connectivity in production, then record the commit and test results. |

## Batasan teknis / Technical constraints

Gunakan GitHub sebagai sumber kode, Supabase PostgreSQL proyek `tvthkqfecskbxdgwyojc` untuk backend, dan Hostinger untuk `kas.kingdombali.com`. Simpan perubahan skema sebagai migrasi SQL, terapkan RLS dan pemeriksaan hak akses di backend, dan gunakan publishable key untuk frontend. Nilai uang menggunakan `numeric`. Jurnal harus seimbang dan diposting atomik. Pertahankan jejak audit untuk koreksi dan pembatasan perubahan pada periode terkunci.

Use GitHub as the source of code, Supabase PostgreSQL project `tvthkqfecskbxdgwyojc` as the backend, and Hostinger for `kas.kingdombali.com`. Track schema changes in SQL migrations, enforce RLS and backend authorization, and use a publishable key in the frontend. Store money as `numeric`. Journal entries must balance and post atomically. Preserve an audit trail for corrections and enforce locked periods.
