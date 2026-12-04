// Paket simulasi UKK Akuntansi — siklus perusahaan jasa (Tahap 3 blueprint KAS Education).
// Kode akun mengikuti template perusahaan jasa KAS (format MYOB). Total 100 poin:
// 11 transaksi × 4 + 4 penyesuaian × 5 + 3 pilihan ganda × 4 + 2 isian × 6 = 88, ditambah cek saldo akhir 12.
type Line = { account_code: string; debit: string; credit: string }
export type PackageItem = {
  kind: 'case' | 'choice' | 'short'; prompt: string; points: string; cp_element: string | null
  tx_date?: string; options?: string[]; entry_kind?: 'general' | 'adjusting'
  answer: { lines?: Line[]; choice?: number; accepted?: string[] }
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
      + 'Setelah dikumpulkan, jurnal Anda masuk ke perusahaan latihan sehingga Kertas kerja, Laba rugi, Perubahan ekuitas, Neraca, dan Arus kas dapat dilihat di menu Reports.',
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
