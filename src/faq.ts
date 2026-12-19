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
    a: 'Menu ada di panel kiri. Klik menu inti untuk membuka submenunya:\n- Beranda\n- Kelas & Tugas: Tugas dan penilaian, Panduan, Sekolah dan kelas, Daftar murid\n- Data awal: Daftar akun, Neraca saldo awal, Piutang per pelanggan, Utang per pemasok, Persediaan awal, Aset tetap\n- Mode Jurnal: Jurnal umum, Jurnal penyesuaian, Jurnal penutup dan pembalik\n- Mode Transaksi: Penjualan, Terima dari pelanggan, Pembelian, Bayar pemasok, Kas masuk & keluar, Daftar bukti, Kartu, Akun terhubung\n- Akuntansi (lihat hasil): Jurnal, Jurnal khusus, Buku besar, Buku pembantu, Kartu persediaan, Neraca saldo, Kertas kerja\n- Kas dan bank: Kas kecil, Rekonsiliasi bank, Aset tetap, Utang jangka panjang\n- Akuntansi khusus: Manufaktur, Perpajakan, Instansi pemerintah\n- Laporan: Laba rugi, Perubahan ekuitas, Neraca, Arus kas\n- Pengaturan: Informasi perusahaan, Buat perusahaan baru, Periode, Jejak audit\n\nDi HP, panel menu muncul lewat tombol Menu.' },
  { cat: 'Memulai', q: 'Apa itu "Ruang praktik aktif"?', tags: 'perusahaan latihan pilih ganti company',
    a: 'Ruang praktik adalah perusahaan latihan yang sedang Anda kerjakan. Pilihannya ada di bagian atas panel kiri. Semua menu akuntansi (Jurnal, Buku besar, laporan, dan lainnya) menampilkan data perusahaan yang dipilih di sini. Bila Anda punya beberapa perusahaan latihan (misalnya jasa dan dagang), pindah lewat pilihan ini.' },
  { cat: 'Memulai', q: 'Bisakah KAS dipasang di HP?', tags: 'android iphone install aplikasi layar utama',
    a: 'Bisa. Android: buka kas.kingdombali.com di Chrome, menu titik tiga, lalu Instal aplikasi. iPhone: buka di Safari, tombol Bagikan, lalu Tambah ke Layar Utama.' },

  // ---------- Kelas dan murid ----------
  { cat: 'Kelas dan murid', q: 'Bagaimana cara membuat kelas?', who: 'teacher', tags: 'buat kelas sekolah',
    a: 'Buka Kelas & Tugas, Sekolah dan kelas.\n- Bila sekolah Anda sudah ada di KAS: masukkan kode sekolah dari admin sekolah, lalu tunggu disetujui.\n- Bila sekolah Anda belum ada: setelah akun guru disetujui, isi nama sekolah saja lalu klik Buat sekolah. Anda tidak perlu membuat perusahaan; perusahaan latihan dibuat otomatis untuk tiap murid.\n\nSetelah itu isi formulir Buat kelas: nama kelas (misalnya XI AKL 1), tingkat, tahun ajaran, dan mata pelajaran. Kosongkan email guru bila Anda sendiri yang mengajar.' },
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
  { cat: 'Tugas dan nilai', q: 'Bisakah kunci jawaban (kertas kerja/neraca lajur, laporan) dikirim ke murid setelah ia mengumpulkan?', who: 'teacher', tags: 'kirim kunci jawaban setelah kumpul neraca lajur kertas kerja excel unduh belajar',
    a: 'Bisa, bila guru memilihnya (bawaan mati agar kunci tidak menyebar ke murid yang belum mengerjakan). Di editor tugas (jenis Tugas), centang "Kirim kunci jawaban ke murid setelah ia mengumpulkan". Untuk tugas yang sudah terbit, klik "Kirim kunci setelah mengumpulkan" di daftar tugas. Murid yang sudah mengumpulkan langsung melihat kunci di setiap soal dan bisa mengunduh semuanya (jurnal, kertas kerja, laporan) sebagai file Excel. Murid yang belum mengumpulkan tidak bisa melihatnya. Ujian berwaktu tetap membuka kunci setelah ditutup.' },
  { cat: 'Tugas dan nilai', q: 'Di mana saya mendapat kunci jawaban setelah mengumpulkan tugas?', tags: 'kunci jawaban unduh excel belajar setelah kumpul',
    a: 'Bila guru mengirim kunci, setelah Anda mengumpulkan tugas kunci muncul di bawah setiap soal, dan ada tombol "Unduh kunci jawaban (Excel)" di atas soal untuk bahan belajar. Bila belum muncul, kunci terbuka setelah guru menutup tugas.' },
  { cat: 'Tugas dan nilai', q: 'Apakah ada paket soal siap pakai?', who: 'teacher', tags: 'ukk tka bank soal paket',
    a: 'Ada: UKK jasa, UKK dagang, latihan instansi pemerintah, dan Simulasi TKA AKL (30 soal, 60 menit, urutan diacak). Guru juga bisa menyimpan soal ke bank soal dengan tombol "Simpan ke bank" dan memakai ulang soal yang dibagikan guru lain.' },
  { cat: 'Tugas dan nilai', q: 'Bagaimana melihat rekap nilai dan capaian CP?', who: 'teacher', tags: 'excel ekspor rekap capaian elemen cp',
    a: 'Di Tugas dan penilaian, gunakan Ekspor Excel untuk rekap nilai, dan Capaian per elemen untuk melihat persentase tiap murid per elemen CP. Warna hijau 75% ke atas, kuning 50 sampai 74%, merah di bawah 50%.' },

  // ---------- Jurnal ----------
  { cat: 'Jurnal', q: 'Bagaimana cara mencatat transaksi?', tags: 'input jurnal catat transaksi debit kredit nota faktur',
    a: 'Semua transaksi dicatat lewat input jurnal manual di menu Mode Jurnal (Jurnal umum, Jurnal penyesuaian, Jurnal penutup dan pembalik), atau lewat formulir bukti di menu Mode Transaksi. Menu Akuntansi hanya menampilkan hasilnya. Ini disengaja agar murid memahami proses akuntansi: membaca bukti transaksi, menentukan akun, lalu menentukan sisi debit dan kredit. KAS tidak membuat jurnal otomatis dari nota.\n\nPilih tanggal, isi keterangan, lalu tambahkan baris akun dengan debit atau kredit sampai total debit sama dengan total kredit, lalu posting.' },
  { cat: 'Jurnal', q: 'Apa saja jenis jurnal di KAS?', tags: 'jurnal umum penyesuaian penutup saldo awal',
    a: '- Jurnal umum: transaksi sehari-hari.\n- Saldo awal: saldo akun saat mulai periode.\n- Jurnal penyesuaian: penyesuaian akhir periode (perlengkapan terpakai, penyusutan, dan lainnya).\n- Jurnal penutup: menutup akun nominal ke Ikhtisar Laba Rugi dan modal.\n\nNeraca saldo memakai semua jurnal kecuali penyesuaian dan penutup; kertas kerja menampilkan penyesuaiannya.' },
  { cat: 'Jurnal', q: 'Bagaimana jika salah posting jurnal?', tags: 'salah input keliru koreksi hapus balik jurnal reverse',
    a: 'Jurnal yang sudah diposting tidak dihapus, tetapi dibalik. Buka Jurnal, klik Balik jurnal pada jurnal yang salah, lalu catat ulang jurnal yang benar. Dengan begitu jejak audit tetap lengkap.' },
  { cat: 'Jurnal', q: 'Mengapa jurnal saya ditolak?', tags: 'ditolak tidak seimbang error gagal',
    a: 'Penyebab umum:\n- Total debit tidak sama dengan total kredit, atau nol.\n- Memakai akun induk (header) yang tidak bisa diposting; pilih akun rinciannya.\n- Periode terkunci atau tahun buku belum dibuka (lihat Pengaturan, Periode).\n- Nominal lebih dari dua desimal.' },

  // ---------- Daftar akun ----------
  { cat: 'Daftar akun', q: 'Jenis perusahaan apa saja yang tersedia?', tags: 'template jenis perusahaan jasa dagang manufaktur pemerintah',
    a: 'Saat membuat perusahaan atau kode kelas, pilih daftar akun: Perusahaan jasa, Perusahaan dagang, Perusahaan manufaktur, atau Instansi pemerintah (SAP). Daftar akun bisa dilihat dan ditambah di Data awal, Daftar akun.' },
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
    a: 'Bisa, di Data awal, Daftar akun (bila peran Anda mengizinkan mengelola akun). Ikuti pola kode kelompoknya, misalnya beban baru di 6-xxxx. Akun yang tidak dipakai bisa dinonaktifkan.' },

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
  { cat: 'Aset dan utang', q: 'Bagaimana menghitung dan memposting penyusutan aset tetap?', tags: 'penyusutan aset tetap garis lurus saldo menurun jumlah angka tahun otomatis akumulasi awal aset lama saldo awal',
    a: 'Buka Kas dan bank, Aset tetap, lalu tambahkan aset: harga perolehan, nilai sisa, umur, dan metode (garis lurus, saldo menurun ganda, atau jumlah angka tahun). KAS membuat jadwal penyusutan; tahun pertama dihitung sejak bulan perolehan.\n\nKlik Posting penyusutan pada tahun yang diinginkan untuk membuat jurnal Beban Penyusutan (D) / Akumulasi Penyusutan (K).\n\nUntuk aset lama yang ada di jurnal saldo awal, klik Daftarkan pada bagian "Aset baru dari jurnal" lalu isi tanggal beli sebenarnya: akumulasi penyusutannya diambil dari saldo awal akun akumulasi. Bisa juga diisi sendiri lewat "Sudah disusutkan sampai tahun". Sisa nilai dibagi ke tahun-tahun berikutnya.' },
  { cat: 'Aset dan utang', q: 'Apa isi menu Utang jangka panjang?', tags: 'utang bank obligasi angsuran bunga anuitas',
    a: 'Kalkulator tabel angsuran pinjaman bank (anuitas, bunga menurun, atau flat) dan amortisasi obligasi (diskonto atau premium, bunga efektif). Jurnalnya dicatat murid sendiri di menu Jurnal, misalnya angsuran: Utang Bank (D) pokok, Beban Bunga (D) bunga, Kas/Bank (K).' },

  // ---------- Manufaktur ----------
  { cat: 'Manufaktur', q: 'Apa saja yang ada di menu Manufaktur?', tags: 'harga pokok produksi pesanan proses tarif bop',
    a: '- Laporan harga pokok produksi dan harga pokok penjualan\n- Tarif BOP (dasar BTKL atau jam kerja) dan BOP dibebankan\n- Harga pokok pesanan\n- Harga pokok proses (rata-rata tertimbang, unit ekuivalen)' },
  { cat: 'Manufaktur', q: 'Bagaimana alur jurnal manufaktur?', tags: 'jurnal manufaktur bahan baku dipakai bop dibebankan barang jadi',
    a: '- Beli bahan baku: Persediaan Bahan Baku 1-1710 (D) / Kas atau Utang (K)\n- Bahan baku dipakai: Barang Dalam Proses 1-1720 (D) / Bahan Baku 1-1710 (K)\n- BTKL: Barang Dalam Proses (D) / BTKL 5-2000 (K) setelah gaji dicatat ke BTKL\n- BOP dibebankan: Barang Dalam Proses (D) / BOP Dibebankan 5-3900 (K)\n- Produk selesai: Barang Jadi 1-1700 (D) / Barang Dalam Proses (K)\n- Penjualan: HPP 5-1000 (D) / Barang Jadi (K)' },

  // ---------- Perpajakan ----------
  { cat: 'Perpajakan', q: 'Apa saja yang ada di menu Perpajakan?', tags: 'pajak ppn tarif 12 persen pph 21 23 spt masa',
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

  // ---------- Tambahan: memulai dan pengaturan ----------
  { cat: 'Memulai', q: 'Bagaimana membuat perusahaan baru?', tags: 'buat perusahaan wizard tahun buku template',
    a: 'Buka Pengaturan, Buat perusahaan baru. Isi nama perusahaan, pilih sekolah (atau Sekolah baru), tahun buku, dan daftar akun awal (jasa, dagang, manufaktur, atau instansi pemerintah).\n\nTahun buku langsung dibuka dengan 12 periode bulanan. Saldo awal dicatat sebagai jurnal pertama bertanggal 1 Januari, dan jurnal penutup bertanggal 31 Desember. Tahun berikutnya dapat dibuka di menu Periode.' },
  { cat: 'Memulai', q: 'Bagaimana mengganti bahasa ke Inggris?', tags: 'bahasa english inggris language',
    a: 'Gunakan pilihan bahasa (ikon bola dunia) di bilah atas untuk berpindah antara Bahasa Indonesia dan English. Data akuntansi tidak berubah; hanya tampilan menu dan teks.' },
  { cat: 'Memulai', q: 'Apa itu kode sekolah dan bagaimana guru bergabung ke sekolah?', who: 'teacher', tags: 'kode sekolah gabung sekolah admin',
    a: 'Admin sekolah membagikan kode sekolah ke guru. Guru memasukkannya di Beranda, Gabung sekolah, lalu admin sekolah menyetujui permintaan itu. Setelah disetujui, guru bisa membuat kelas dan membagikan kode kelas ke murid.' },
  { cat: 'Memulai', q: 'Apa isi menu Informasi perusahaan, Periode, dan Jejak audit?', tags: 'informasi perusahaan periode jejak audit kunci',
    a: '- Informasi perusahaan: nama, alamat, telepon, email, dan NPWP perusahaan latihan.\n- Periode: membuka tahun buku dan melihat atau mengunci periode bulanan. Periode yang dikunci permanen tidak bisa diubah lagi.\n- Jejak audit: 100 aktivitas terakhir di perusahaan (siapa melakukan apa dan kapan), berguna bagi guru untuk memeriksa pekerjaan murid.' },
  { cat: 'Memulai', q: 'Apakah data murid satu dengan yang lain terpisah?', tags: 'data terpisah privasi contek',
    a: 'Ya. Setiap murid mengerjakan di perusahaan latihannya sendiri dan tidak bisa melihat perusahaan murid lain. Guru kelas dan admin sekolah bisa melihat perusahaan latihan murid di kelasnya.' },

  // ---------- Tambahan: jurnal dan siklus ----------
  { cat: 'Jurnal', q: 'Bagaimana mencatat saldo awal?', tags: 'saldo awal neraca awal opening myob piutang utang pelanggan pemasok',
    a: 'Buka menu Data awal:\n- Daftar akun: susun akun perusahaan (admin sekolah, atau murid bila materinya "data awal diisi sendiri").\n- Neraca saldo awal: isi saldo setiap akun neraca. Aset di debit, kewajiban dan modal di kredit (akumulasi penyusutan di kredit). Tanda "Seimbang" muncul bila total debit sama dengan total kredit.\n- Piutang per pelanggan dan Utang per pemasok: isi sisa piutang/utang tiap nama; totalnya otomatis menjadi saldo akun Piutang Usaha / Utang Usaha dan muncul di buku pembantu.\n- Persediaan awal: isi barang di gudang (jumlah dan harga satuan); masuk ke kartu persediaan sebagai saldo awal.\n- Aset tetap: cek bahwa harga perolehan aset lama di menu Aset tetap sama dengan saldo awal akun asetnya.\n\nSaat disimpan KAS membuat satu jurnal saldo awal pada tanggal yang dipilih (tanggal 1 suatu bulan). Saldo awal bisa diubah lagi selama bulannya belum dikunci dan belum ada jurnal sebelum tanggal itu. Neraca saldo akhir otomatis = saldo awal + semua jurnal. Saldo awal tidak ikut dihitung dalam laporan arus kas dan jurnal khusus.' },
  { cat: 'Jurnal', q: 'Apa urutan siklus akuntansi di KAS?', tags: 'siklus akuntansi urutan tahap',
    a: '- Catat saldo awal (bila ada).\n- Catat transaksi di Jurnal (jurnal umum).\n- Lihat Buku besar dan Neraca saldo.\n- Catat jurnal penyesuaian akhir periode.\n- Periksa Kertas kerja (neraca lajur).\n- Lihat laporan: Laba rugi, Perubahan ekuitas, Neraca, Arus kas.\n- Catat jurnal penutup.\n\nBuku besar, neraca saldo, kertas kerja, dan laporan dihitung otomatis dari jurnal.' },
  { cat: 'Jurnal', q: 'Contoh jurnal penyesuaian yang umum', tags: 'jurnal penyesuaian contoh perlengkapan sewa asuransi gaji pendapatan diterima dimuka',
    a: '- Perlengkapan terpakai: Beban Perlengkapan 6-1300 (D) / Perlengkapan 1-1400 (K)\n- Sewa dibayar di muka yang lewat: Beban Sewa 6-1100 (D) / Sewa Dibayar di Muka 1-1500 (K)\n- Asuransi yang lewat: Beban Asuransi 6-1600 (D) / Asuransi Dibayar di Muka 1-1600 (K)\n- Gaji terutang: Beban Gaji 6-1000 (D) / Utang Gaji 2-1200 (K)\n- Pendapatan diterima di muka yang sudah dikerjakan: Pendapatan Diterima di Muka 2-1300 (D) / Pendapatan Jasa 4-1000 (K)\n- Penyusutan: Beban Penyusutan (D) / Akumulasi Penyusutan (K)\n\nPilih jenis "Jurnal penyesuaian" saat mencatatnya.' },
  { cat: 'Jurnal', q: 'Bagaimana membuat jurnal penutup?', tags: 'jurnal penutup ikhtisar laba rugi closing prive',
    a: 'Pilih jenis "Jurnal penutup" bertanggal akhir periode:\n- Tutup pendapatan: Pendapatan (D) / Ikhtisar Laba Rugi 3-9000 (K)\n- Tutup beban: Ikhtisar Laba Rugi (D) / masing-masing Beban (K)\n- Tutup laba: Ikhtisar Laba Rugi (D) / Modal Pemilik 3-1000 (K); bila rugi sebaliknya\n- Tutup prive: Modal Pemilik (D) / Prive 3-2000 (K)\n\nSetelah penutup, saldo akun nominal menjadi nol.' },
  { cat: 'Jurnal', q: 'Contoh jurnal transaksi perusahaan jasa', tags: 'contoh jurnal jasa setoran modal pendapatan beban',
    a: '- Pemilik menyetor modal: Kas 1-1100 (D) / Modal Pemilik 3-1000 (K)\n- Membeli perlengkapan tunai: Perlengkapan 1-1400 (D) / Kas (K)\n- Membeli peralatan secara kredit: Peralatan 1-2100 (D) / Utang Usaha 2-1100 (K)\n- Menerima pendapatan jasa tunai: Kas (D) / Pendapatan Jasa 4-1000 (K)\n- Jasa selesai, belum dibayar: Piutang Usaha 1-1300 (D) / Pendapatan Jasa (K)\n- Membayar gaji: Beban Gaji 6-1000 (D) / Kas (K)\n- Pemilik mengambil uang pribadi: Prive 3-2000 (D) / Kas (K)' },
  { cat: 'Jurnal', q: 'Bisakah memakai akun Bank selain Kas?', tags: 'bank kas transfer',
    a: 'Bisa. Pakai 1-1200 Bank untuk transaksi lewat rekening bank (transfer, cek, giro) dan 1-1100 Kas untuk uang tunai. Saldo 1-1200 dipakai di Rekonsiliasi bank.' },

  // ---------- Tambahan: dagang ----------
  { cat: 'Dagang dan persediaan', q: 'Contoh jurnal perusahaan dagang (metode periodik)', tags: 'jurnal dagang periodik pembelian penjualan retur potongan angkut',
    a: 'Dengan akun Pembelian (metode periodik):\n- Beli barang kredit: Pembelian 5-1100 (D) / Utang Usaha 2-1100 (K)\n- Ongkos angkut pembelian: Beban Angkut Pembelian 5-1400 (D) / Kas (K)\n- Retur pembelian: Utang Usaha (D) / Retur Pembelian 5-1200 (K)\n- Bayar utang dengan potongan: Utang Usaha (D) / Potongan Pembelian 5-1300 (K), Kas (K)\n- Jual barang kredit: Piutang Usaha (D) / Penjualan 4-1000 (K)\n- Retur penjualan: Retur Penjualan 4-1100 (D) / Piutang Usaha (K)\n- Terima pelunasan dengan potongan: Kas (D), Potongan Penjualan 4-1200 (D) / Piutang Usaha (K)\n\nPada akhir periode, HPP dihitung lewat penyesuaian persediaan akhir.' },
  { cat: 'Dagang dan persediaan', q: 'Contoh jurnal perusahaan dagang (metode perpetual)', tags: 'jurnal dagang perpetual hpp persediaan',
    a: 'Dengan metode perpetual, persediaan dicatat langsung:\n- Beli barang: Persediaan Barang Dagang 1-1700 (D) / Kas atau Utang Usaha (K)\n- Jual barang: Piutang atau Kas (D) / Penjualan 4-1000 (K), lalu HPP 5-1000 (D) / Persediaan 1-1700 (K) sebesar harga pokoknya\n\nHarga pokok barang keluar bisa dihitung di Kartu persediaan (FIFO atau rata-rata bergerak).' },
  { cat: 'Dagang dan persediaan', q: 'Bagaimana menghitung HPP perusahaan dagang?', tags: 'hpp harga pokok penjualan rumus',
    a: 'HPP = persediaan awal + pembelian bersih - persediaan akhir.\n\nPembelian bersih = pembelian + beban angkut pembelian - retur pembelian - potongan pembelian. Di KAS, HPP tampil di laporan Laba rugi dari saldo akun kelompok 5.' },
  { cat: 'Dagang dan persediaan', q: 'Mengapa kartu persediaan menolak pengeluaran barang?', tags: 'stok minus kartu persediaan ditolak',
    a: 'Pengeluaran melebihi jumlah persediaan pada tanggal tersebut. Periksa urutan tanggal: barang harus dicatat masuk sebelum dikeluarkan.' },

  // ---------- Tambahan: kas kecil dan bank ----------
  { cat: 'Kas dan bank', q: 'Contoh lengkap kas kecil sistem imprest', tags: 'contoh kas kecil imprest pengisian kembali',
    a: 'Contoh dana kas kecil Rp1.000.000:\n- 1 Mar, bentuk dana: Kas Kecil 1-1110 (D) / Kas 1-1100 (K) Rp1.000.000 (dicatat di Jurnal).\n- 5 Mar, beli perlengkapan Rp200.000 dan 9 Mar ongkos lain Rp150.000: catat sebagai bukti kas keluar di menu Kas kecil (tidak dijurnal).\n- 31 Mar, pengisian kembali: klik Posting jurnal pengisian kembali. KAS membuat Beban Perlengkapan (D) Rp200.000, Beban Operasional Lain-lain (D) Rp150.000 / Kas (K) Rp350.000.\n\nSaldo Kas Kecil tetap Rp1.000.000.' },
  { cat: 'Kas dan bank', q: 'Bagaimana menambah atau mengurangi dana kas kecil?', tags: 'tambah dana kas kecil ubah imprest',
    a: 'Perubahan jumlah dana dicatat lewat Jurnal. Menambah dana: Kas Kecil 1-1110 (D) / Kas (K). Mengurangi dana: Kas (D) / Kas Kecil (K).' },
  { cat: 'Kas dan bank', q: 'Jurnal apa yang dibuat dari rekonsiliasi bank?', tags: 'jurnal rekonsiliasi bank biaya administrasi jasa giro',
    a: 'Hanya penyesuaian sisi buku yang dijurnal:\n- Nota kredit atau inkaso piutang: Bank (D) / Piutang Usaha (K)\n- Jasa giro: Bank (D) / Pendapatan Bunga 8-1000 (K)\n- Biaya administrasi bank: Beban Administrasi Bank 9-1000 (D) / Bank (K)\n- Cek kosong dari pelanggan: Piutang Usaha (D) / Bank (K)\n\nSetoran dalam perjalanan dan cek beredar tidak dijurnal karena hanya selisih waktu.' },

  // ---------- Tambahan: aset ----------
  { cat: 'Aset dan utang', q: 'Bagaimana rumus metode penyusutan?', tags: 'rumus penyusutan garis lurus saldo menurun jumlah angka tahun',
    a: '- Garis lurus: (harga perolehan - nilai sisa) / umur ekonomis per tahun.\n- Saldo menurun ganda: nilai buku awal tahun x (2 / umur).\n- Jumlah angka tahun: (harga perolehan - nilai sisa) x sisa umur / jumlah angka tahun.\n\nDi KAS, tahun pertama dihitung sejak bulan perolehan, jadi aset yang dibeli bulan April hanya disusutkan 9 bulan di tahun pertama.' },
  { cat: 'Aset dan utang', q: 'Bagaimana mencatat pembelian aset tetap?', tags: 'beli aset tetap peralatan kendaraan',
    a: 'Catat di Jurnal: Peralatan 1-2100 atau Kendaraan 1-2200 (D) / Kas, Bank, atau Utang (K). Setelah jurnal diposting, aset itu muncul di Kas dan bank, Aset tetap pada bagian "Aset baru dari jurnal". Klik Daftarkan: tanggal, harga, dan akun sudah terisi, tinggal isi umur, nilai sisa, dan metode agar jadwal penyusutan terbentuk. Klik Abaikan untuk aset yang tidak disusutkan, misalnya tanah.' },

  // ---------- Tambahan: manufaktur ----------
  { cat: 'Manufaktur', q: 'Bagaimana menghitung tarif BOP?', tags: 'tarif bop dianggarkan btkl jam kerja selisih',
    a: 'Tarif BOP = BOP dianggarkan / dasar pembebanan (BTKL dianggarkan atau jam kerja dianggarkan). BOP dibebankan = tarif x dasar sesungguhnya.\n\nBila BOP dibebankan lebih kecil dari BOP sesungguhnya, terjadi selisih kurang dibebankan; bila lebih besar, lebih dibebankan. Menu Manufaktur menghitung tarif dan selisihnya.' },
  { cat: 'Manufaktur', q: 'Apa beda harga pokok pesanan dan harga pokok proses?', tags: 'job order process costing pesanan proses unit ekuivalen',
    a: '- Harga pokok pesanan: biaya dikumpulkan per pesanan (bahan, BTKL, BOP dibebankan), cocok untuk produk sesuai pesanan pelanggan.\n- Harga pokok proses: biaya dikumpulkan per departemen dalam satu periode, lalu dibagi unit ekuivalen. KAS memakai metode rata-rata tertimbang.' },

  // ---------- Tambahan: pajak ----------
  { cat: 'Perpajakan', q: 'Contoh jurnal PPN penjualan dan pembelian', tags: 'jurnal ppn keluaran masukan contoh',
    a: '- Penjualan kena PPN: Piutang atau Kas (D) / Penjualan (K), PPN Keluaran 2-1500 (K)\n- Pembelian kena PPN: Pembelian atau Persediaan (D), PPN Masukan 1-1800 (D) / Kas atau Utang (K)\n- Akhir masa, PPN kurang bayar: PPN Keluaran (D) / PPN Masukan (K), Utang PPN 2-1800 (K), lalu setor Utang PPN (D) / Kas (K).' },
  { cat: 'Perpajakan', q: 'Bagaimana mencatat PPh Pasal 21 dan 23?', tags: 'pph 21 23 potong gaji jasa jurnal',
    a: '- PPh 21 atas gaji: Beban Gaji (D) / Utang PPh Pasal 21 2-1600 (K), Kas (K) sebesar gaji bersih.\n- PPh 23 atas jasa yang dibayar: Beban jasa (D) / Utang PPh Pasal 23 2-1700 (K), Kas (K).\n- Saat disetor: Utang PPh (D) / Kas (K).' },

  // ---------- Tambahan: pemerintah ----------
  { cat: 'Instansi pemerintah', q: 'Contoh jurnal instansi pemerintah', tags: 'contoh jurnal pemerintah belanja pendapatan lra lo',
    a: 'Penerimaan pendapatan pajak daerah tunai, dalam satu jurnal:\n- Jurnal finansial: Kas di Kas Daerah 1-1100 (D) / Pendapatan Pajak Daerah-LO 4-1000 (K)\n- Jurnal anggaran: Estimasi Perubahan SAL 9-1000 (D) / Pendapatan Pajak Daerah-LRA 7-1000 (K)\n\nBelanja pegawai tunai:\n- Beban Pegawai 6-1000 (D) / Kas di Kas Daerah (K)\n- Belanja Pegawai 8-1000 (D) / Estimasi Perubahan SAL 9-1000 (K)' },
  { cat: 'Instansi pemerintah', q: 'Laporan apa saja untuk instansi pemerintah?', tags: 'lra lo neraca pemerintah laporan',
    a: 'Menu Instansi pemerintah menampilkan Laporan Realisasi Anggaran (LRA, basis kas, dengan kolom anggaran yang diisi sesuai DPA/APBD), Laporan Operasional (LO, basis akrual), dan Neraca. Bila neraca tidak seimbang, periksa apakah setiap jurnal LRA berpasangan dengan 9-1000.' },

  // ---------- Tambahan: laporan ----------
  { cat: 'Laporan', q: 'Bisakah laporan dicetak atau diunduh?', tags: 'cetak print pdf excel unduh',
    a: 'Bisa dicetak lewat fitur cetak browser (Ctrl+P, lalu pilih Simpan sebagai PDF bila ingin berkas). Rekap nilai tugas bisa diunduh lewat Ekspor Excel di Tugas dan penilaian.' },
  { cat: 'Laporan', q: 'Mengapa neraca tidak seimbang?', tags: 'neraca tidak balance seimbang selisih',
    a: 'Neraca dihitung dari jurnal yang seimbang, jadi biasanya penyebabnya laba tahun berjalan belum ditutup (cek baris "Laba (rugi) yang belum ditutup") atau saldo awal tidak lengkap. Periksa juga apakah ada jurnal yang tertukar sisi debit dan kreditnya.' },

  // ---------- Tambahan: tugas ----------
  { cat: 'Tugas dan nilai', q: 'Bagaimana murid mengerjakan soal jurnal?', tags: 'murid kerjakan soal jurnal kumpulkan simpan',
    a: 'Buka Tugas dan penilaian, pilih tugas. Untuk soal jurnal, pilih akun dan isi debit atau kredit sampai seimbang. Klik Simpan jawaban sementara bila ingin melanjutkan nanti, dan Kumpulkan tugas bila selesai. Setelah dikumpulkan, jawaban tidak bisa diubah dan jurnal diposting ke perusahaan latihan.' },
  { cat: 'Tugas dan nilai', q: 'Bisakah urutan soal diacak?', who: 'teacher', tags: 'acak soal pilihan contek',
    a: 'Bisa. Saat membuat tugas, centang "Acak urutan soal dan pilihan jawaban untuk setiap siswa".' },
]
