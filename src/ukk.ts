import type { ReportSpec } from './ReportQuestion'
// Paket simulasi UKK Akuntansi — siklus perusahaan jasa (Tahap 3 blueprint KAS Education).
// Kode akun mengikuti template perusahaan jasa KAS (format MYOB). Total 100 poin:
// 11 transaksi × 4 + 4 penyesuaian × 5 + 3 pilihan ganda × 4 + 2 isian × 6 = 88, ditambah cek saldo akhir 12.
type Line = { account_code: string; debit: string; credit: string }
import type { Bukti } from './bukti'
export type PackageItem = {
  kind: 'case' | 'choice' | 'short' | 'report'; prompt: string; points: string; cp_element: string | null
  tx_date?: string; options?: string[]; entry_kind?: 'general' | 'adjusting'; image?: string; report?: ReportSpec; document?: Bukti
  answer: { lines?: Line[]; choice?: number; choices?: number[]; accepted?: string[] }
} | {
  // Soal "Siapkan data awal" (kas_050): dinilai dari data awal yang murid isi sendiri.
  kind: 'setup'; prompt: string; points: string; cp_element: string | null; answer: Record<string, never>
  setup: { sections: ('accounts' | 'opening' | 'contacts' | 'stock' | 'assets')[] }
}
const pair = (debit: string, credit: string, amount: string): Line[] => [
  { account_code: debit, debit: amount, credit: '0' }, { account_code: credit, debit: '0', credit: amount },
]

export function ukkJasa(year: number) {
  const day = (d: number) => `${year}-01-${String(d).padStart(2, '0')}`
  const tx = (d: number, prompt: string, debit: string, credit: string, amount: string): PackageItem =>
    ({ kind: 'case', prompt, tx_date: day(d), points: '4', cp_element: 'F2', entry_kind: 'general', answer: { lines: pair(debit, credit, amount) } })
  const adj = (prompt: string, debit: string, credit: string, amount: string): PackageItem =>
    ({ kind: 'case', prompt, tx_date: day(31), points: '5', cp_element: 'F2', entry_kind: 'adjusting', answer: { lines: pair(debit, credit, amount) } })
  const items: PackageItem[] = [
    tx(2, 'Tuan Arya mendirikan usaha "Laundry Bersih Kilat" dan menyetorkan uang tunai sebagai modal Rp50.000.000.', '1-1100', '3-1000', '50000000'),
    tx(3, 'Membayar sewa tempat usaha untuk 1 tahun di muka secara tunai Rp12.000.000.', '1-1500', '1-1100', '12000000'),
    tx(4, 'Membeli peralatan laundry (mesin cuci dan pengering) secara tunai Rp18.000.000.', '1-2100', '1-1100', '18000000'),
    tx(5, 'Membeli perlengkapan (deterjen, pewangi, plastik) secara kredit dari Toko Sumber Rejeki Rp3.000.000.', '1-1400', '2-1100', '3000000'),
    tx(8, 'Menerima pendapatan jasa laundry secara tunai Rp6.500.000.', '1-1100', '4-1000', '6500000'),
    tx(12, 'Menyelesaikan jasa laundry untuk Hotel Melati, ditagih bulan depan, Rp4.000.000.', '1-1300', '4-1000', '4000000'),
    tx(15, 'Membayar gaji karyawan untuk paruh pertama bulan Januari Rp2.500.000.', '6-1000', '1-1100', '2500000'),
    tx(18, 'Membayar sebagian utang kepada Toko Sumber Rejeki Rp1.500.000.', '2-1100', '1-1100', '1500000'),
    tx(20, 'Menerima pembayaran sebagian piutang dari Hotel Melati Rp2.500.000.', '1-1100', '1-1300', '2500000'),
    tx(25, 'Membayar tagihan listrik, air, dan telepon bulan Januari Rp850.000.', '6-1200', '1-1100', '850000'),
    tx(28, 'Tuan Arya mengambil uang tunai untuk keperluan pribadi Rp1.000.000.', '3-2000', '1-1100', '1000000'),
    adj('Penyesuaian 31 Januari: sewa yang sudah terpakai selama 1 bulan (dari sewa 1 tahun Rp12.000.000).', '6-1100', '1-1500', '1000000'),
    adj('Penyesuaian 31 Januari: hasil perhitungan fisik, perlengkapan yang tersisa Rp1.200.000.', '6-1300', '1-1400', '1800000'),
    adj('Penyesuaian 31 Januari: penyusutan peralatan untuk bulan Januari Rp300.000.', '6-1400', '1-2110', '300000'),
    adj('Penyesuaian 31 Januari: gaji karyawan yang masih harus dibayar Rp500.000.', '6-1000', '2-1200', '500000'),
    { kind: 'choice', prompt: 'Akun Prive dilaporkan sebagai pengurang modal pada laporan…', points: '4', cp_element: 'F2',
      options: ['Laba rugi', 'Perubahan ekuitas (modal)', 'Arus kas aktivitas operasi', 'Neraca saldo setelah penutupan'], answer: { choice: 1 } },
    { kind: 'choice', prompt: 'Saldo normal akun Akumulasi Penyusutan Peralatan adalah…', points: '4', cp_element: 'F2',
      options: ['Debit', 'Kredit', 'Debit dan kredit', 'Tidak memiliki saldo normal'], answer: { choice: 1 } },
    { kind: 'choice', prompt: 'Jurnal penyesuaian dibuat pada…', points: '4', cp_element: 'F2',
      options: ['Awal periode akuntansi', 'Setiap terjadi transaksi tunai', 'Akhir periode, sebelum laporan keuangan disusun', 'Setelah jurnal penutup'], answer: { choice: 2 } },
    { kind: 'short', prompt: 'Berapa laba bersih Laundry Bersih Kilat bulan Januari? (tulis angka tanpa "Rp", contoh 1250000)', points: '6', cp_element: 'F2',
      answer: { accepted: ['3550000', '3.550.000', '3,550,000', 'Rp3.550.000', 'Rp 3.550.000'] } },
    { kind: 'short', prompt: 'Berapa modal akhir Tuan Arya per 31 Januari? (tulis angka tanpa "Rp", contoh 1250000)', points: '6', cp_element: 'F2',
      answer: { accepted: ['52550000', '52.550.000', '52,550,000', 'Rp52.550.000', 'Rp 52.550.000'] } },
  ]
  return {
    title: `Simulasi UKK Perusahaan Jasa — Laundry Bersih Kilat (Januari ${year})`,
    instructions: 'Kerjakan siklus akuntansi Laundry Bersih Kilat bulan Januari: jurnal umum untuk setiap transaksi, jurnal penyesuaian per 31 Januari, '
      + 'lalu hitung laba bersih dan modal akhir. Gunakan akun yang tersedia pada daftar akun perusahaan jasa. '
      + 'Setelah dikumpulkan, jurnal Anda masuk ke perusahaan latihan sehingga Kertas kerja, Laba rugi, Perubahan ekuitas, Neraca, dan Arus kas dapat dilihat di menu Laporan.',
    final_points: '12',
    items,
  }
}

// Paket simulasi UKK — perusahaan dagang metode periodik (Tahap 4 blueprint KAS Education).
// 12 transaksi × 4 + 4 penyesuaian × 5 + 3 pilihan ganda × 4 + 2 isian × 4 = 88, ditambah cek saldo akhir 12.
export function ukkDagang(year: number) {
  const day = (d: number) => `${year}-01-${String(d).padStart(2, '0')}`
  const lines = (...entries: [string, string, string][]): Line[] => entries.map(([account_code, debit, credit]) => ({ account_code, debit, credit }))
  const tx = (d: number, prompt: string, answer: Line[]): PackageItem =>
    ({ kind: 'case', prompt, tx_date: day(d), points: '4', cp_element: 'F2', entry_kind: 'general', answer: { lines: answer } })
  const adj = (prompt: string, debit: string, credit: string, amount: string): PackageItem =>
    ({ kind: 'case', prompt, tx_date: day(31), points: '5', cp_element: 'F2', entry_kind: 'adjusting', answer: { lines: pair(debit, credit, amount) } })
  const items: PackageItem[] = [
    tx(2, 'Ibu Sari mendirikan toko "UD Sinar Jaya" dan menyetorkan uang tunai sebagai modal Rp60.000.000.', pair('1-1100', '3-1000', '60000000')),
    tx(3, 'Membeli peralatan toko Rp12.000.000 dan perlengkapan Rp1.500.000, semuanya dibayar tunai.',
      lines(['1-2100', '12000000', '0'], ['1-1400', '1500000', '0'], ['1-1100', '0', '13500000'])),
    tx(4, 'Membayar sewa toko untuk 1 tahun di muka secara tunai Rp9.600.000.', pair('1-1500', '1-1100', '9600000')),
    tx(5, 'Membeli barang dagang secara kredit dari PT Grosir Makmur Rp20.000.000, syarat 2/10, n/30.', pair('5-1100', '2-1100', '20000000')),
    tx(6, 'Membayar ongkos angkut pembelian barang dagang tanggal 5 Januari secara tunai Rp400.000.', pair('5-1400', '1-1100', '400000')),
    tx(8, 'Mengembalikan barang dagang yang rusak kepada PT Grosir Makmur Rp1.000.000.', pair('2-1100', '5-1200', '1000000')),
    tx(10, 'Menjual barang dagang secara tunai Rp15.000.000.', pair('1-1100', '4-1000', '15000000')),
    tx(12, 'Menjual barang dagang secara kredit kepada Toko Berkah Rp10.000.000, syarat 2/10, n/30.', pair('1-1300', '4-1000', '10000000')),
    tx(14, 'Melunasi utang kepada PT Grosir Makmur (setelah retur) dalam masa potongan 2%.',
      lines(['2-1100', '19000000', '0'], ['5-1300', '0', '380000'], ['1-1100', '0', '18620000'])),
    tx(15, 'Toko Berkah mengembalikan barang yang tidak sesuai pesanan Rp500.000.', pair('4-1100', '1-1300', '500000')),
    tx(20, 'Menerima pelunasan piutang dari Toko Berkah (setelah retur) dalam masa potongan 2%.',
      lines(['1-1100', '9310000', '0'], ['4-1200', '190000', '0'], ['1-1300', '0', '9500000'])),
    tx(25, 'Membayar gaji karyawan toko Rp3.000.000.', pair('6-1000', '1-1100', '3000000')),
    adj('Penyesuaian 31 Januari: sewa toko yang sudah terpakai selama 1 bulan (dari sewa 1 tahun Rp9.600.000).', '6-1100', '1-1500', '800000'),
    adj('Penyesuaian 31 Januari: penyusutan peralatan toko untuk bulan Januari Rp250.000.', '6-1400', '1-2110', '250000'),
    adj('Penyesuaian 31 Januari: gaji karyawan yang masih harus dibayar Rp600.000.', '6-1000', '2-1200', '600000'),
    adj('Penyesuaian 31 Januari: hasil perhitungan fisik, perlengkapan yang tersisa Rp900.000.', '6-1300', '1-1400', '600000'),
    { kind: 'choice', prompt: 'Syarat pembayaran 2/10, n/30 berarti…', points: '4', cp_element: 'F2',
      options: ['Potongan 10% jika dibayar dalam 2 hari', 'Potongan 2% jika dibayar dalam 10 hari, paling lambat 30 hari', 'Bunga 2% per 10 hari keterlambatan', 'Dibayar dua kali dalam 30 hari'], answer: { choice: 1 } },
    { kind: 'choice', prompt: 'Transaksi penjualan barang dagang secara kredit dicatat dalam jurnal khusus…', points: '4', cp_element: 'F2',
      options: ['Jurnal penerimaan kas', 'Jurnal pembelian', 'Jurnal penjualan', 'Jurnal pengeluaran kas'], answer: { choice: 2 } },
    { kind: 'choice', prompt: 'Dalam metode periodik, akun Retur Pembelian dan Potongan Pembelian akan…', points: '4', cp_element: 'F2',
      options: ['Menambah harga pokok penjualan', 'Mengurangi pembelian dalam perhitungan pembelian bersih', 'Menambah penjualan bersih', 'Dilaporkan sebagai pendapatan lain-lain'], answer: { choice: 1 } },
    { kind: 'short', prompt: 'Persediaan barang dagang 31 Januari menurut perhitungan fisik Rp6.020.000 (persediaan awal Rp0). Berapa harga pokok penjualan bulan Januari? (tulis angka tanpa "Rp")', points: '4', cp_element: 'F2',
      answer: { accepted: ['13000000', '13.000.000', '13,000,000', 'Rp13.000.000', 'Rp 13.000.000'] } },
    { kind: 'short', prompt: 'Berapa laba bersih UD Sinar Jaya bulan Januari? (tulis angka tanpa "Rp")', points: '4', cp_element: 'F2',
      answer: { accepted: ['6060000', '6.060.000', '6,060,000', 'Rp6.060.000', 'Rp 6.060.000'] } },
  ]
  return {
    title: `Simulasi UKK Perusahaan Dagang — UD Sinar Jaya (Januari ${year})`,
    instructions: 'Kerjakan siklus akuntansi UD Sinar Jaya (metode periodik) bulan Januari: jurnal setiap transaksi, jurnal penyesuaian per 31 Januari, '
      + 'lalu hitung harga pokok penjualan dan laba bersih. Gunakan akun pada daftar akun perusahaan dagang (Pembelian, Retur Pembelian, Potongan Pembelian, '
      + 'Beban Angkut Pembelian, Retur Penjualan, Potongan Penjualan). Setelah dikumpulkan, jurnal masuk ke perusahaan latihan dan dapat dilihat di Jurnal khusus dan laporan.',
    final_points: '12',
    items,
  }
}

// Paket latihan akuntansi instansi pemerintah (SAP akrual, PP 71/2010) — Tahap 5b blueprint KAS Education.
// Kelas harus memakai template "Instansi pemerintah". 8 kasus × 8 + 4 pilihan ganda × 4 + 2 isian × 4 = 88, cek saldo akhir 12.
export function ukkPemerintah(year: number) {
  const day = (d: number) => `${year}-01-${String(d).padStart(2, '0')}`
  const lines = (...entries: [string, string, string][]): Line[] => entries.map(([account_code, debit, credit]) => ({ account_code, debit, credit }))
  const both = (lo: [string, string], lra: [string, string], amount: string) =>
    lines([lo[0], amount, '0'], [lo[1], '0', amount], [lra[0], amount, '0'], [lra[1], '0', amount])
  const tx = (d: number, prompt: string, answer: Line[], kind: 'general' | 'adjusting' = 'general'): PackageItem =>
    ({ kind: 'case', prompt, tx_date: day(d), points: '8', cp_element: 'F3', entry_kind: kind, answer: { lines: answer } })
  const items: PackageItem[] = [
    tx(5, 'Dinas membayar gaji pegawai bulan Januari dari Kas di Kas Daerah Rp120.000.000. Catat jurnal finansial dan jurnal anggaran (LRA).',
      both(['6-1000', '1-1100'], ['8-1000', '9-1000'], '120000000')),
    tx(8, 'Bendahara pengeluaran membeli alat tulis kantor yang langsung habis dipakai secara tunai Rp4.500.000.',
      both(['6-2000', '1-1110'], ['8-2000', '9-1000'], '4500000')),
    tx(10, 'Dinas membeli 3 unit komputer (belanja modal) dibayar dari Kas di Kas Daerah Rp36.000.000.',
      both(['1-2100', '1-1100'], ['8-3000', '9-1000'], '36000000')),
    tx(12, 'Bendahara penerimaan menerima retribusi parkir secara tunai Rp8.000.000.',
      both(['1-1120', '4-2000'], ['9-1000', '7-2000'], '8000000')),
    tx(15, 'Diterbitkan surat ketetapan pajak hotel Rp25.000.000 yang belum diterima kasnya.', pair('1-1300', '4-1000', '25000000')),
    tx(25, 'Bendahara penerimaan menerima pelunasan pajak hotel yang ditetapkan tanggal 15 Januari Rp25.000.000.',
      lines(['1-1120', '25000000', '0'], ['1-1300', '0', '25000000'], ['9-1000', '25000000', '0'], ['7-1000', '0', '25000000'])),
    tx(31, 'Penyesuaian 31 Januari: penyusutan komputer bulan Januari Rp750.000.', pair('6-3000', '1-2110', '750000'), 'adjusting'),
    tx(31, 'Penyesuaian 31 Januari: tagihan listrik bulan Januari Rp3.200.000 belum dibayar (utang belanja).', pair('6-2000', '2-1100', '3200000'), 'adjusting'),
    { kind: 'choice', prompt: 'Dalam SAP berbasis akrual, Laporan Realisasi Anggaran (LRA) disusun dengan basis…', points: '4', cp_element: 'F3',
      options: ['Akrual', 'Kas', 'Kas menuju akrual', 'Komitmen'], answer: { choice: 1 } },
    { kind: 'choice', prompt: 'Laporan yang menyajikan pendapatan-LO, beban, dan surplus/defisit operasional dengan basis akrual adalah…', points: '4', cp_element: 'F3',
      options: ['Laporan Realisasi Anggaran', 'Laporan Arus Kas', 'Laporan Operasional', 'Laporan Perubahan SAL'], answer: { choice: 2 } },
    { kind: 'choice', prompt: 'Standar Akuntansi Pemerintahan berbasis akrual ditetapkan dengan…', points: '4', cp_element: 'F3',
      options: ['PP Nomor 24 Tahun 2005', 'PP Nomor 71 Tahun 2010', 'UU Nomor 17 Tahun 2003', 'PMK Nomor 131 Tahun 2024'], answer: { choice: 1 } },
    { kind: 'choice', prompt: 'Pada jurnal anggaran pemerintah daerah, akun lawan Belanja adalah…', points: '4', cp_element: 'F3',
      options: ['Kas di Kas Daerah', 'Beban', 'Estimasi Perubahan SAL', 'Ekuitas'], answer: { choice: 2 } },
    { kind: 'short', prompt: 'Berapa total realisasi belanja (LRA) bulan Januari? (tulis angka tanpa "Rp")', points: '4', cp_element: 'F3',
      answer: { accepted: ['160500000', '160.500.000', '160,500,000', 'Rp160.500.000', 'Rp 160.500.000'] } },
    { kind: 'short', prompt: 'Berapa surplus/(defisit)-LO bulan Januari? Tulis defisit dengan tanda minus, contoh -1250000.', points: '4', cp_element: 'F3',
      answer: { accepted: ['-95450000', '-95.450.000', '(95.450.000)', '(95450000)', 'defisit 95450000', 'defisit 95.450.000', '-Rp95.450.000'] } },
  ]
  return {
    title: `Latihan Akuntansi Instansi Pemerintah — Dinas Contoh (Januari ${year})`,
    instructions: 'Catat transaksi Dinas Contoh bulan Januari sesuai SAP berbasis akrual (PP 71/2010). Untuk transaksi kas, buat jurnal finansial (LO/neraca) '
      + 'dan jurnal anggaran (LRA, berpasangan dengan 9-1000 Estimasi Perubahan SAL) dalam satu jurnal. Perusahaan latihan harus memakai template Instansi pemerintah. '
      + 'Hasilnya dapat dilihat di menu Keuangan › Instansi pemerintah (LRA, LO, Perubahan Ekuitas, Neraca).',
    final_points: '12',
    items,
  }
}

// Simulasi TKA Program Keahlian AKL (Tahap 6 blueprint KAS Education). Muatan mengikuti kerangka asesmen TKA AKL:
// elemen Wawasan Dunia Kerja bidang AKL (jenis/bentuk usaha, konsep dasar, siklus, jurnal, buku besar, laporan keuangan,
// etika profesi, dasar ekonomi) dan Kecakapan Kerja Dasar, K3, Budaya Kerja (5R, perbankan dasar, spreadsheet).
// 30 soal, 60 menit, mengikuti komposisi bentuk soal TKA: 18 pilihan ganda (10 hitungan/analisis × 4 + 8 × 3),
// 7 benar/salah × 3, dan 5 pilihan ganda kompleks × 3 = 100.
export function tkaAkl() {
  const pg = (points: '3' | '4', cp: string, prompt: string, options: string[], choice: number): PackageItem =>
    ({ kind: 'choice', prompt, points, cp_element: cp, options, answer: { choice } })
  const pgk = (cp: string, prompt: string, options: string[], choices: number[]): PackageItem =>
    ({ kind: 'choice', prompt: `${prompt} (pilih semua jawaban yang benar)`, points: '3', cp_element: cp, options, answer: { choices } })
  const bs = (cp: string, prompt: string, truth: boolean): PackageItem =>
    ({ kind: 'choice', prompt: `Benar atau salah: ${prompt}`, points: '3', cp_element: cp, options: ['Benar', 'Salah'], answer: { choice: truth ? 0 : 1 } })
  const items: PackageItem[] = [
    pg('4', 'E1', 'Total aset sebuah usaha Rp80.000.000 dan total kewajibannya Rp25.000.000. Berapa modal pemilik?',
      ['Rp105.000.000', 'Rp55.000.000', 'Rp25.000.000', 'Rp80.000.000'], 1),
    pg('4', 'E1', 'Transaksi "membeli peralatan secara kredit" berpengaruh pada persamaan dasar akuntansi, yaitu…',
      ['Aset bertambah, modal bertambah', 'Aset bertambah, kewajiban bertambah', 'Aset berkurang, kewajiban berkurang', 'Aset tetap, kewajiban bertambah'], 1),
    pg('4', 'E1', 'Jurnal untuk transaksi "membayar sebagian utang usaha secara tunai Rp2.000.000" adalah…',
      ['Kas (D) / Utang Usaha (K)', 'Utang Usaha (D) / Kas (K)', 'Beban (D) / Kas (K)', 'Utang Usaha (D) / Modal (K)'], 1),
    pg('4', 'E1', 'Saldo normal akun Prive adalah…', ['Debit', 'Kredit', 'Tidak memiliki saldo normal', 'Mengikuti saldo modal'], 0),
    pg('4', 'E1', 'Saldo akun Perlengkapan sebelum penyesuaian Rp4.000.000. Hasil perhitungan fisik akhir periode, perlengkapan tersisa Rp1.500.000. Beban perlengkapan yang dicatat adalah…',
      ['Rp1.500.000', 'Rp4.000.000', 'Rp2.500.000', 'Rp5.500.000'], 2),
    pg('4', 'E1', 'Pendapatan jasa selama sebulan Rp15.000.000 dan total beban Rp9.500.000. Laba bersih bulan itu adalah…',
      ['Rp24.500.000', 'Rp9.500.000', 'Rp15.000.000', 'Rp5.500.000'], 3),
    pg('4', 'E1', 'Modal awal Rp50.000.000, laba bersih Rp5.500.000, dan prive Rp1.500.000. Modal akhir adalah…',
      ['Rp54.000.000', 'Rp57.000.000', 'Rp55.500.000', 'Rp51.500.000'], 0),
    pg('4', 'E2', 'Rumus spreadsheet untuk menjumlahkan sel B2 sampai B10 adalah…', ['=SUM(B2:B10)', '=COUNT(B2:B10)', '=AVERAGE(B2:B10)', '=SUM(B2;B10)'], 0),
    pg('4', 'E2', 'Sel D2 berisi rumus =IF(C2>=75,"Lulus","Remedial"). Jika C2 berisi 80, hasil di D2 adalah…', ['Remedial', 'Lulus', '80', 'TRUE'], 1),
    pg('4', 'E4', 'Saldo tabungan Rp10.000.000 dengan bunga 3% per tahun (bunga sederhana, sebelum pajak). Bunga selama 1 tahun adalah…',
      ['Rp30.000', 'Rp3.000.000', 'Rp300.000', 'Rp10.300.000'], 2),
    pg('3', 'E1', 'Urutan tahap siklus akuntansi yang benar adalah…',
      ['Jurnal – bukti transaksi – buku besar – neraca saldo', 'Bukti transaksi – jurnal – buku besar – neraca saldo', 'Bukti transaksi – buku besar – jurnal – neraca saldo', 'Neraca saldo – jurnal – buku besar – laporan keuangan'], 1),
    pg('3', 'F1', 'Bentuk badan usaha yang tanggung jawab pemiliknya terbatas pada modal yang disetor adalah…',
      ['Perusahaan perseorangan', 'Firma', 'Perseroan Terbatas (PT)', 'Persekutuan komanditer, sekutu komplementer'], 2),
    pg('3', 'E1', 'Konsep yang memisahkan catatan keuangan perusahaan dari keuangan pribadi pemiliknya disebut…',
      ['Konsep kesatuan usaha (entitas ekonomi)', 'Konsep kelangsungan usaha', 'Konsep periode akuntansi', 'Konsep biaya historis'], 0),
    pg('3', 'E3', 'Prinsip etika profesi akuntan yang melarang mengungkapkan informasi klien tanpa izin adalah…',
      ['Objektivitas', 'Kerahasiaan', 'Kompetensi', 'Perilaku profesional'], 1),
    pg('3', 'F1', 'Menurut hukum permintaan (ceteris paribus), jika harga suatu barang naik maka…',
      ['Jumlah barang yang diminta naik', 'Jumlah barang yang diminta turun', 'Jumlah barang yang ditawarkan turun', 'Permintaan tidak berubah'], 1),
    pg('3', 'E4', 'Budaya kerja 5R terdiri atas…',
      ['Ringkas, Rapi, Resik, Rawat, Rajin', 'Rapi, Rajin, Ramah, Rela, Resik', 'Ringkas, Ramah, Rapi, Rela, Rawat', 'Rajin, Rapi, Ramah, Rawat, Rela'], 0),
    pg('3', 'E4', 'Penarikan dana tunai dari rekening giro dilakukan dengan menggunakan…', ['Bilyet giro', 'Slip setoran', 'Cek', 'Buku tabungan'], 2),
    pg('3', 'E4', 'Tujuan utama penerapan K3 (Keselamatan dan Kesehatan Kerja) di tempat kerja adalah…',
      ['Meningkatkan penjualan', 'Mencegah kecelakaan kerja dan penyakit akibat kerja', 'Mengurangi jumlah karyawan', 'Mempercepat penyusunan laporan keuangan'], 1),
    pgk('E1', 'Akun yang termasuk akun riil (tidak ditutup pada akhir periode) adalah…', ['Beban Sewa', 'Kas', 'Pendapatan Jasa', 'Utang Usaha', 'Modal'], [1, 3, 4]),
    pgk('E1', 'Akun yang memiliki saldo normal kredit adalah…', ['Utang Usaha', 'Prive', 'Pendapatan Jasa', 'Perlengkapan', 'Akumulasi Penyusutan Peralatan'], [0, 2, 4]),
    pgk('E4', 'Produk bank yang termasuk kegiatan menghimpun dana dari masyarakat adalah…', ['Kredit modal kerja', 'Tabungan', 'Giro', 'Kredit pemilikan rumah', 'Deposito berjangka'], [1, 2, 4]),
    pgk('E1', 'Dokumen berikut yang dapat menjadi bukti transaksi adalah…', ['Kuitansi', 'Brosur promosi', 'Faktur', 'Kartu nama', 'Nota kontan'], [0, 2, 4]),
    pgk('E3', 'Prinsip dasar etika profesi akuntan meliputi…', ['Popularitas', 'Integritas', 'Objektivitas', 'Kerahasiaan', 'Kekayaan pribadi'], [1, 2, 3]),
    bs('E1', 'Akun Sewa Dibayar di Muka termasuk kelompok aset.', true),
    bs('E1', 'Neraca saldo yang seimbang menjamin tidak ada kesalahan pencatatan.', false),
    bs('E1', 'Akumulasi Penyusutan Peralatan memiliki saldo normal kredit.', true),
    bs('E1', 'Prive dilaporkan sebagai beban dalam laporan laba rugi.', false),
    bs('E4', 'Deposito berjangka dapat dicairkan sewaktu-waktu tanpa memperhatikan jatuh tempo, sama seperti tabungan.', false),
    bs('E2', 'Dalam spreadsheet, alamat sel absolut ditulis dengan tanda $, misalnya $B$2.', true),
    bs('E4', 'Uang kartal terdiri atas uang kertas dan uang logam.', true),
  ]
  return {
    title: 'Simulasi TKA Program Keahlian Akuntansi dan Keuangan Lembaga',
    instructions: 'Simulasi Tes Kemampuan Akademik (TKA) program keahlian AKL: 30 soal, 60 menit. Materi: wawasan dunia kerja bidang AKL '
      + '(jenis dan bentuk usaha, konsep dasar dan siklus akuntansi, jurnal, buku besar, laporan keuangan, etika profesi, dasar ekonomi) serta '
      + 'kecakapan kerja dasar, K3, dan budaya kerja (5R, perbankan dasar, spreadsheet). Pilih satu jawaban paling tepat, kecuali soal bertanda "pilih semua jawaban yang benar".',
    final_points: '0',
    items,
  }
}
