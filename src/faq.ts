// Isi FAQ KAS. Untuk menambah pertanyaan, salin satu blok { ... } lalu ubah isinya.
// cat   : kategori (lihat faqCategories di bawah; boleh menambah kategori baru)
// q     : pertanyaan
// a     : jawaban (pisahkan paragraf dengan baris kosong; baris yang diawali "- " tampil sebagai daftar)
// who   : 'teacher' = hanya tampil untuk guru/admin sekolah; kosongkan = tampil untuk semua
// tags  : kata kunci tambahan untuk pencarian (opsional)
export type FaqItem = { cat: string; q: string; a: string; who?: 'teacher'; tags?: string }

export const faqCategories = [
  'Memulai', 'Kelas dan murid', 'Tugas dan nilai', 'Jurnal', 'Daftar akun', 'Dagang dan persediaan',
  'Kas dan bank', 'Aset dan utang', 'Manufaktur', 'Perpajakan', 'Instansi pemerintah', 'Laporan', 'Kendala',
]

export const faq: FaqItem[] = [
  // ---------- Memulai ----------
  { cat: 'Memulai', q: 'Apa itu KAS?', tags: 'kingdom accounting system aplikasi',
    a: 'KAS (Kingdom Accounting System) Education adalah aplikasi praktik akuntansi untuk SMK jurusan Akuntansi dan Keuangan Lembaga (AKL). Guru membuat kelas dan tugas, murid mencatat transaksi lewat jurnal di perusahaan latihannya sendiri, lalu KAS menyusun buku besar, neraca saldo, kertas kerja, dan laporan keuangan secara otomatis.' },
  { cat: 'Memulai', q: 'Bagaimana cara mendaftar akun?', tags: 'daftar register sign up login masuk google',
    a: 'Buka kas.kingdombali.com, pilih Daftar, lalu pilih peran: Murid, Guru, atau Admin sekolah. Isi nama, email, dan kata sandi, lalu klik tautan konfirmasi di email. Anda juga bisa masuk dengan akun Google.\n\nMurid bisa langsung mengisi kode kelas saat mendaftar agar otomatis masuk kelas.' },
  { cat: 'Memulai', q: 'Mengapa akun guru saya masih menunggu persetujuan?', who: 'teacher', tags: 'pending approval kode sekolah admin',
    a: 'Akun guru perlu disetujui agar bisa membuat kelas. Di Beranda, masukkan kode sekolah yang Anda dapat dari admin sekolah, lalu admin sekolah akan menyetujui Anda. Owner KAS juga bisa menyetujui guru.\n\nAkun admin sekolah disetujui oleh owner KAS. Setelah disetujui, admin sekolah bisa membuat sekolah, kelas, dan menyetujui guru.' },
  { cat: 'Memulai', q: 'Menu apa saja yang ada di KAS?', tags: 'menu panel kiri navigasi',
    a: 'Menu ada di panel kiri. Klik menu inti untuk membuka submenunya:\n- Beranda\n- Kelas: Tugas dan penilaian, Panduan, Sekolah dan kelas\n- Akuntansi: Daftar akun, Jurnal, Buku besar, Neraca saldo, Kertas kerja\n- Dagang: Buku pembantu, Jurnal khusus, Kartu persediaan\n- Kas dan bank: Kas kecil, Rekonsiliasi bank, Aset tetap, Utang jangka panjang\n- Akuntansi khusus: Manufaktur, Perpajakan, Instansi pemerintah\n- Laporan: Laba rugi, Perubahan ekuitas, Neraca, Arus kas\n- Pengaturan: Informasi perusahaan, Buat perusahaan baru, Periode, Jejak audit\n\nDi HP, panel menu muncul lewat tombol Menu.' },
  { cat: 'Memulai', q: 'Apa itu "Ruang praktik aktif"?', tags: 'perusahaan latihan pilih ganti company',
    a: 'Ruang praktik adalah perusahaan latihan yang sedang Anda kerjakan. Pilihannya ada di bagian atas panel kiri. Semua menu akuntansi (Jurnal, Buku besar, laporan, dan lainnya) menampilkan data perusahaan yang dipilih di sini. Bila Anda punya beberapa perusahaan latihan (misalnya jasa dan dagang), pindah lewat pilihan ini.' },
  { cat: 'Memulai', q: 'Bisakah KAS dipasang di HP?', tags: 'android iphone install aplikasi layar utama',
    a: 'Bisa. Android: buka kas.kingdombali.com di Chrome, menu titik tiga, lalu Instal aplikasi. iPhone: buka di Safari, tombol Bagikan, lalu Tambah ke Layar Utama.' },

  // ---------- Kelas dan murid ----------
  { cat: 'Kelas dan murid', q: 'Bagaimana cara membuat kelas?', who: 'teacher', tags: 'buat kelas sekolah',
    a: 'Bila belum punya sekolah, buka Pengaturan, Buat perusahaan baru, pilih Sekolah baru dan isi nama sekolah. Lalu buka Kelas, Sekolah dan kelas, Buat kelas: pilih sekolah, isi nama kelas (misalnya XI AKL 1), tingkat, dan tahun ajaran. Kosongkan email guru bila Anda sendiri yang mengajar.' },
  { cat: 'Kelas dan murid', q: 'Bagaimana murid bergabung ke kelas dengan kode kelas?', tags: 'kode kelas join gabung undang link tautan',
    a: 'Guru membuka Sekolah dan kelas, lalu membagikan kode kelas atau tautan undangan (berisi ?kode=) ke murid.\n\nMurid bisa:\n- mengisi kode kelas saat mendaftar, atau\n- membuka tautan undangan, atau\n- membuka Beranda, Gabung kelas, lalu mengetik kode.\n\nSetiap murid otomatis mendapat perusahaan latihan sesuai pengaturan kode kelas (jenis perusahaan dan tahun buku).' },
  { cat: 'Kelas dan murid', q: 'Bagaimana jika kode kelas tersebar ke orang lain?', who: 'teacher', tags: 'kode baru ganti reset',
    a: 'Buat kode baru di Sekolah dan kelas. Kode lama langsung tidak berlaku, tetapi murid yang sudah bergabung tetap ada di kelas.' },
  { cat: 'Kelas dan murid', q: 'Bisakah saya mendaftarkan murid lewat email?', who: 'teacher', tags: 'email daftarkan banyak siswa sekaligus',
    a: 'Bisa. Di Sekolah dan kelas, gunakan Daftarkan banyak siswa sekaligus: tempelkan email murid (satu per baris), pilih daftar akun dan tahun buku. Murid yang sudah punya akun langsung masuk kelas; yang belum berstatus "Menunggu siswa mendaftar" dan otomatis masuk begitu mendaftar dengan email itu dan mengonfirmasinya.' },
  { cat: 'Kelas dan murid', q: 'Apa itu materi kelas?', who: 'teacher', tags: 'materi baru perusahaan dagang manufaktur ganti materi',
    a: 'Materi kelas dipakai untuk memulai bab baru (misalnya dari perusahaan jasa ke perusahaan dagang) di kelas yang sama. Kode kelas tetap sama dan murid tidak perlu diundang lagi.\n\nSaat guru menambah materi, setiap murid langsung mendapat perusahaan latihan baru, termasuk murid yang bergabung nanti. Nama perusahaan diisi guru dan bisa ditambah nama murid agar mudah dibedakan. Perusahaan lama tetap tersimpan; murid berpindah lewat "Ruang praktik aktif".' },
  { cat: 'Kelas dan murid', q: 'Bagaimana memeriksa pekerjaan akuntansi murid?', who: 'teacher', tags: 'cek periksa murid jurnal laporan',
    a: 'Pilih perusahaan latihan murid di "Ruang praktik aktif", lalu buka Jurnal, Buku besar, Neraca saldo, Kertas kerja, atau laporan keuangan. Semua laporan dihitung dari jurnal yang diposting.' },

  // ---------- Tugas dan nilai ----------
  { cat: 'Tugas dan nilai', q: 'Bagaimana membuat tugas atau ujian?', who: 'teacher', tags: 'tugas ujian soal buat terbitkan',
    a: 'Buka Kelas, Tugas dan penilaian, pilih kelas, lalu Tugas baru. Tambahkan soal:\n- Studi kasus jurnal (isi kunci jurnal)\n- Pilihan ganda (bisa pilihan ganda kompleks)\n- Isian singkat\n\nPilih elemen CP tiap soal, pilih mode Tugas, Ujian (dengan durasi), atau Latihan mandiri, lalu Simpan draf dan Terbitkan. Setelah terbit, soal tidak dapat diubah.' },
  { cat: 'Tugas dan nilai', q: 'Bagaimana KAS menilai jawaban jurnal?', tags: 'nilai otomatis skor kunci jurnal',
    a: 'Nilai dihitung otomatis saat murid mengumpulkan. Jawaban jurnal mendapat poin sebanding dengan baris yang tepat (akun, sisi debit/kredit, dan nominal), ditambah poin cek hasil akhir. Nilai = poin diperoleh dibagi total poin dikali 100. Guru tetap bisa mengubah nilai akhir dan memberi catatan.' },
  { cat: 'Tugas dan nilai', q: 'Apa beda Tugas, Ujian, dan Latihan mandiri?', tags: 'mode ujian latihan waktu durasi',
    a: '- Tugas: dikerjakan dan dikumpulkan; jurnal diposting ke perusahaan latihan murid.\n- Ujian: berwaktu sejak murid menekan Mulai ujian; jawaban tersimpan otomatis tiap 30 detik dan dikumpulkan saat waktu habis.\n- Latihan mandiri: kunci jawaban langsung terlihat setelah dikumpulkan, boleh diulang, dan jurnalnya tidak diposting ke buku besar.' },
  { cat: 'Tugas dan nilai', q: 'Apa yang terjadi saat tugas ditutup?', who: 'teacher', tags: 'tutup tugas kunci jawaban',
    a: 'Jawaban tersimpan yang belum dikumpulkan akan dikumpulkan otomatis, murid tidak bisa mengerjakan lagi, dan kunci jawaban terlihat oleh murid.' },
  { cat: 'Tugas dan nilai', q: 'Apakah ada paket soal siap pakai?', who: 'teacher', tags: 'ukk tka bank soal paket',
    a: 'Ada: UKK jasa, UKK dagang, latihan instansi pemerintah, dan Simulasi TKA AKL (30 soal, 60 menit, urutan diacak). Guru juga bisa menyimpan soal ke bank soal dengan tombol "Simpan ke bank" dan memakai ulang soal yang dibagikan guru lain.' },
  { cat: 'Tugas dan nilai', q: 'Bagaimana melihat rekap nilai dan capaian CP?', who: 'teacher', tags: 'excel ekspor rekap capaian elemen cp',
    a: 'Di Tugas dan penilaian, gunakan Ekspor Excel untuk rekap nilai, dan Capaian per elemen untuk melihat persentase tiap murid per elemen CP. Warna hijau 75% ke atas, kuning 50 sampai 74%, merah di bawah 50%.' },

  // ---------- Jurnal ----------
  { cat: 'Jurnal', q: 'Bagaimana cara mencatat transaksi?', tags: 'input jurnal catat transaksi debit kredit nota faktur',
    a: 'Semua transaksi dicatat lewat input jurnal manual di menu Akuntansi, Jurnal. Ini disengaja agar murid memahami proses akuntansi: membaca bukti transaksi, menentukan akun, lalu menentukan sisi debit dan kredit. KAS tidak membuat jurnal otomatis dari nota.\n\nPilih tanggal, jenis jurnal, isi keterangan, lalu tambahkan baris akun dengan debit atau kredit sampai total debit sama dengan total kredit, lalu posting.' },
  { cat: 'Jurnal', q: 'Apa saja jenis jurnal di KAS?', tags: 'jurnal umum penyesuaian penutup saldo awal',
    a: '- Jurnal umum: transaksi sehari-hari.\n- Saldo awal: saldo akun saat mulai periode.\n- Jurnal penyesuaian: penyesuaian akhir periode (perlengkapan terpakai, penyusutan, dan lainnya).\n- Jurnal penutup: menutup akun nominal ke Ikhtisar Laba Rugi dan modal.\n\nNeraca saldo memakai semua jurnal kecuali penyesuaian dan penutup; kertas kerja menampilkan penyesuaiannya.' },
  { cat: 'Jurnal', q: 'Bagaimana jika salah posting jurnal?', tags: 'salah koreksi hapus balik jurnal reverse',
    a: 'Jurnal yang sudah diposting tidak dihapus, tetapi dibalik. Buka Jurnal, klik Balik jurnal pada jurnal yang salah, lalu catat ulang jurnal yang benar. Dengan begitu jejak audit tetap lengkap.' },
  { cat: 'Jurnal', q: 'Mengapa jurnal saya ditolak?', tags: 'ditolak tidak seimbang error gagal',
    a: 'Penyebab umum:\n- Total debit tidak sama dengan total kredit, atau nol.\n- Memakai akun induk (header) yang tidak bisa diposting; pilih akun rinciannya.\n- Periode terkunci atau tahun buku belum dibuka (lihat Pengaturan, Periode).\n- Nominal lebih dari dua desimal.' },

  // ---------- Daftar akun ----------
  { cat: 'Daftar akun', q: 'Jenis perusahaan apa saja yang tersedia?', tags: 'template jenis perusahaan jasa dagang manufaktur pemerintah',
    a: 'Saat membuat perusahaan atau kode kelas, pilih daftar akun: Perusahaan jasa, Perusahaan dagang, Perusahaan manufaktur, atau Instansi pemerintah (SAP). Daftar akun bisa dilihat dan ditambah di Akuntansi, Daftar akun.' },
  { cat: 'Daftar akun', q: 'Bagaimana pola kode akun di KAS?', tags: 'kode akun nomor penomoran',
    a: '- 1-xxxx Aset (1-1100 Kas, 1-1110 Kas Kecil, 1-1200 Bank, 1-1300 Piutang Usaha, 1-1400 Perlengkapan, 1-2100 Peralatan)\n- 2-xxxx Kewajiban (2-1100 Utang Usaha, 2-2100 Utang Bank)\n- 3-xxxx Ekuitas (3-1000 Modal Pemilik, 3-2000 Prive, 3-9000 Ikhtisar Laba Rugi)\n- 4-xxxx Pendapatan\n- 5-xxxx Harga pokok (dagang dan manufaktur)\n- 6-xxxx Beban\n- 8-xxxx Pendapatan lain-lain, 9-xxxx Beban lain-lain\n\nAkun berakhiran 0000 adalah akun induk dan tidak bisa diposting.' },
  { cat: 'Daftar akun', q: 'Akun apa saja di perusahaan jasa?', tags: 'jasa pendapatan jasa',
    a: 'Perusahaan jasa memakai 4-1000 Pendapatan Jasa dan tidak memiliki akun Harga Pokok Penjualan (kelompok 5) maupun persediaan barang dagang. Beban memakai kelompok 6, misalnya 6-1000 Beban Gaji, 6-1100 Beban Sewa, 6-1300 Beban Perlengkapan, 6-1400 Beban Penyusutan Peralatan.' },
  { cat: 'Daftar akun', q: 'Akun apa saja di perusahaan dagang?', tags: 'dagang penjualan pembelian retur potongan hpp angkut',
    a: '- 1-1700 Persediaan Barang Dagang\n- 4-1000 Penjualan, 4-1100 Retur Penjualan, 4-1200 Potongan Penjualan\n- 5-1000 Harga Pokok Penjualan\n- 5-1100 Pembelian, 5-1200 Retur Pembelian, 5-1300 Potongan Pembelian, 5-1400 Beban Angkut Pembelian\n- 6-1700 Beban Angkut Penjualan\n\nRetur dan potongan penjualan bersaldo normal debit; retur dan potongan pembelian bersaldo normal kredit.' },
  { cat: 'Daftar akun', q: 'Akun apa saja di perusahaan manufaktur?', tags: 'manufaktur bahan baku btkl bop barang dalam proses barang jadi',
    a: '- 1-1710 Persediaan Bahan Baku\n- 1-1720 Persediaan Barang Dalam Proses\n- 1-1700 Persediaan Barang Jadi\n- 5-1000 Harga Pokok Penjualan\n- 5-2000 Biaya Tenaga Kerja Langsung (BTKL)\n- 5-3000 Biaya Overhead Pabrik (BOP)\n- 5-3900 BOP Dibebankan (saldo normal kredit)' },
  { cat: 'Daftar akun', q: 'Mengapa manufaktur tidak punya akun Pembelian Bahan Baku?', tags: 'pembelian bahan baku perpetual',
    a: 'Template manufaktur memakai metode perpetual. Pembelian bahan baku langsung dicatat ke 1-1710 Persediaan Bahan Baku (D) / Kas atau Utang Usaha (K), sehingga akun Pembelian Bahan Baku tidak diperlukan. Laporan harga pokok produksi tetap menampilkan baris pembelian bahan baku sebagai perhitungan.' },
  { cat: 'Daftar akun', q: 'Bisakah menambah akun sendiri?', tags: 'tambah akun baru nonaktif',
    a: 'Bisa, di Akuntansi, Daftar akun (bila peran Anda mengizinkan mengelola akun). Ikuti pola kode kelompoknya, misalnya beban baru di 6-xxxx. Akun yang tidak dipakai bisa dinonaktifkan.' },

  // ---------- Dagang dan persediaan ----------
  { cat: 'Dagang dan persediaan', q: 'Bagaimana memakai buku pembantu piutang dan utang?', tags: 'buku pembantu pelanggan pemasok piutang utang',
    a: 'Tambahkan pelanggan dan pemasok di Dagang, Buku pembantu. Saat mencatat jurnal, pilih pelanggan pada baris Piutang Usaha (1-13xx) dan pemasok pada baris Utang Usaha (2-11xx). Buku pembantu menampilkan saldo tiap pelanggan dan pemasok.' },
  { cat: 'Dagang dan persediaan', q: 'Bagaimana jurnal khusus dibuat?', tags: 'jurnal khusus penerimaan pengeluaran kas penjualan pembelian',
    a: 'Jurnal khusus disusun otomatis dari jurnal umum yang Anda catat:\n- Kas/bank didebit: jurnal penerimaan kas\n- Kas/bank dikredit: jurnal pengeluaran kas\n- Piutang didebit dan pendapatan dikredit: jurnal penjualan\n- Utang usaha dikredit: jurnal pembelian\n- Lainnya: jurnal umum\n\nJurnal saldo awal, penyesuaian, dan penutup tidak ditampilkan.' },
  { cat: 'Dagang dan persediaan', q: 'Bagaimana memakai kartu persediaan?', tags: 'kartu persediaan stok fifo rata-rata',
    a: 'Di Dagang, Kartu persediaan, tambahkan barang dan pilih metodenya: FIFO atau Rata-rata bergerak. Catat setiap barang masuk dan keluar beserta jumlah dan harga; KAS menghitung harga pokok keluar dan saldo persediaan.\n\nKartu persediaan adalah catatan pembantu. Jurnalnya tetap dicatat di menu Jurnal (misalnya Persediaan atau Pembelian, dan HPP).' },

  // ---------- Kas dan bank ----------
  { cat: 'Kas dan bank', q: 'Bagaimana sistem kas kecil di KAS?', tags: 'kas kecil imprest dana tetap petty cash',
    a: 'KAS memakai sistem dana tetap (imprest):\n- Pembentukan dana: catat di Jurnal, Kas Kecil 1-1110 (D) / Kas atau Bank (K).\n- Setiap pengeluaran dicatat sebagai bukti kas keluar di Kas dan bank, Kas kecil (belum dijurnal).\n- Saat pengisian kembali, KAS otomatis membuat jurnal Beban terkait (D) / Kas atau Bank (K) sebesar bukti yang belum diganti.\n\nKarena itu saldo akun Kas Kecil tetap sama dengan dana awal.' },
  { cat: 'Kas dan bank', q: 'Bagaimana membuat rekonsiliasi bank?', tags: 'rekonsiliasi bank rekening koran setoran cek beredar',
    a: 'Buka Kas dan bank, Rekonsiliasi bank. Bentuknya skontro: kiri saldo menurut rekening koran, kanan saldo menurut buku (1-1200 Bank, diambil otomatis dari jurnal).\n- Sisi bank: setoran dalam perjalanan, cek yang masih beredar, kesalahan bank.\n- Sisi buku: nota kredit, jasa giro, biaya administrasi bank, cek kosong.\n\nBila sudah seimbang, posting jurnal penyesuaian. Hanya penyesuaian sisi buku yang dijurnal.' },

  // ---------- Aset dan utang ----------
  { cat: 'Aset dan utang', q: 'Bagaimana menghitung dan memposting penyusutan aset tetap?', tags: 'penyusutan aset tetap garis lurus saldo menurun jumlah angka tahun',
    a: 'Buka Kas dan bank, Aset tetap, lalu tambahkan aset: harga perolehan, nilai sisa, umur, dan metode (garis lurus, saldo menurun ganda, atau jumlah angka tahun). KAS membuat jadwal penyusutan; tahun pertama dihitung sejak bulan perolehan.\n\nKlik Posting penyusutan pada tahun yang diinginkan untuk membuat jurnal Beban Penyusutan (D) / Akumulasi Penyusutan (K).' },
  { cat: 'Aset dan utang', q: 'Apa isi menu Utang jangka panjang?', tags: 'utang bank obligasi angsuran bunga anuitas',
    a: 'Kalkulator tabel angsuran pinjaman bank (anuitas, bunga menurun, atau flat) dan amortisasi obligasi (diskonto atau premium, bunga efektif). Jurnalnya dicatat murid sendiri di menu Jurnal, misalnya angsuran: Utang Bank (D) pokok, Beban Bunga (D) bunga, Kas/Bank (K).' },

  // ---------- Manufaktur ----------
  { cat: 'Manufaktur', q: 'Apa saja yang ada di menu Manufaktur?', tags: 'harga pokok produksi pesanan proses tarif bop',
    a: '- Laporan harga pokok produksi dan harga pokok penjualan\n- Tarif BOP (dasar BTKL atau jam kerja) dan BOP dibebankan\n- Harga pokok pesanan\n- Harga pokok proses (rata-rata tertimbang, unit ekuivalen)' },
  { cat: 'Manufaktur', q: 'Bagaimana alur jurnal manufaktur?', tags: 'jurnal manufaktur bahan baku dipakai bop dibebankan barang jadi',
    a: '- Beli bahan baku: Persediaan Bahan Baku 1-1710 (D) / Kas atau Utang (K)\n- Bahan baku dipakai: Barang Dalam Proses 1-1720 (D) / Bahan Baku 1-1710 (K)\n- BTKL: Barang Dalam Proses (D) / BTKL 5-2000 (K) setelah gaji dicatat ke BTKL\n- BOP dibebankan: Barang Dalam Proses (D) / BOP Dibebankan 5-3900 (K)\n- Produk selesai: Barang Jadi 1-1700 (D) / Barang Dalam Proses (K)\n- Penjualan: HPP 5-1000 (D) / Barang Jadi (K)' },

  // ---------- Perpajakan ----------
  { cat: 'Perpajakan', q: 'Apa saja yang ada di menu Perpajakan?', tags: 'pajak ppn pph 21 23 spt masa',
    a: 'Kalkulator PPh Pasal 21, PPh Pasal 23, PPN (12% dengan DPP nilai lain 11/12 untuk barang/jasa tidak mewah), dan SPT Masa PPN dari mutasi PPN Keluaran (2-1500) dan PPN Masukan (1-1800). Catat setiap faktur dengan akun PPN di menu Jurnal. Periksa kembali peraturan terbaru sebelum dipakai untuk kewajiban pajak sungguhan.' },

  // ---------- Instansi pemerintah ----------
  { cat: 'Instansi pemerintah', q: 'Bagaimana akuntansi instansi pemerintah (SAP) di KAS?', tags: 'pemerintah sap lra lo sal belanja pendapatan',
    a: 'Buat perusahaan dengan daftar akun "Instansi pemerintah (SAP)". Kelompok akunnya:\n- 4-xxxx Pendapatan-LO dan 6-xxxx Beban (basis akrual, untuk Laporan Operasional)\n- 7-xxxx Pendapatan-LRA dan 8-xxxx Belanja (basis kas, untuk LRA)\n- 9-1000 Estimasi Perubahan SAL sebagai pasangan jurnal anggaran\n\nSetiap transaksi kas dicatat dua kali dalam satu jurnal: jurnal finansial dan jurnal anggaran yang dipasangkan dengan 9-1000.' },

  // ---------- Laporan ----------
  { cat: 'Laporan', q: 'Bagaimana laporan keuangan dibuat?', tags: 'laporan laba rugi neraca perubahan ekuitas arus kas',
    a: 'Semua laporan (Buku besar, Neraca saldo, Kertas kerja, Laba rugi, Perubahan ekuitas, Neraca, Arus kas) dihitung otomatis dari jurnal yang diposting. Tidak perlu mengisi laporan secara manual.' },
  { cat: 'Laporan', q: 'Metode apa yang dipakai laporan arus kas?', tags: 'arus kas metode langsung operasi investasi pendanaan',
    a: 'Metode langsung: setiap jurnal yang menyentuh Kas atau Bank (1-11xx, 1-12xx) digolongkan menurut akun lawannya. Aset tetap (1-2xxx) masuk investasi; ekuitas dan utang jangka panjang (2-2xxx) masuk pendanaan; lainnya operasi.' },
  { cat: 'Laporan', q: 'Mengapa kertas kerja saya tidak seimbang?', tags: 'kertas kerja neraca lajur tidak balance',
    a: 'Kolom laba rugi dan neraca seimbang setelah laba atau rugi bersih ditambahkan. Bila masih selisih, periksa jurnal penyesuaian (jenis jurnal harus "Jurnal penyesuaian") dan pastikan saldo awal sudah lengkap.' },

  // ---------- Kendala ----------
  { cat: 'Kendala', q: 'Muncul pesan "Periode terkunci" atau "Buka tahun buku"', tags: 'periode terkunci tahun buku',
    a: 'Tahun buku belum dibuka atau periodenya sudah dikunci. Buka Pengaturan, Periode untuk membuka tahun buku. Murid: minta guru membukanya. Periode yang dikunci permanen tidak bisa diubah lagi.' },
  { cat: 'Kendala', q: 'Saya tidak melihat kelas atau perusahaan latihan', tags: 'tidak muncul kelas hilang',
    a: 'Pastikan Anda masuk dengan email yang sama dengan yang didaftarkan guru, atau gabung dengan kode kelas di Beranda. Bila sudah, pilih perusahaan di "Ruang praktik aktif" di bagian atas panel kiri.' },
  { cat: 'Kendala', q: 'Muncul banner offline', tags: 'offline koneksi internet tidak tersimpan',
    a: 'Data tidak tersimpan selama koneksi terputus. Tunggu sampai banner hilang, lalu ulangi langkah terakhir.' },
]
