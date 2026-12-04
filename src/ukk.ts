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
