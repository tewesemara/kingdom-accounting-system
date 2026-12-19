import { test } from 'node:test'
import assert from 'node:assert/strict'

// Nota hasil baca naskah UKK (kas_048): dilengkapi dari teks soal dan kunci naskah, lalu dicocokkan dengan kunci naskah.
const b = await import('../src/bukti.ts')
const accounts = [
  ['1-1110', 'Cash in Bank', 'asset'], ['1-1210', 'Accounts Receivable', 'asset'], ['1-1310', 'Merchandise Inventory', 'asset'],
  ['1-1500', 'PPN Income', 'asset'], ['1-3301', 'Vehicle at Cost', 'asset'], ['1-3302', 'Vehicle Accumulated Depr.', 'asset'],
  ['2-1110', 'Credit Card', 'liability'], ['2-1210', 'Accounts Payable', 'liability'], ['2-1212', 'Income Tax Payable', 'liability'], ['2-1310', 'PPN Outcome', 'liability'],
  ['4-1100', 'Sales of Merchandise', 'revenue'], ['4-1200', 'Sales Discount', 'revenue'], ['5-1100', 'Cost of Good Sold', 'cost_of_sales'],
  ['5-3000', 'Purchase Discount', 'cost_of_sales'], ['6-3100', 'Wages & Salaries', 'expense'], ['8-3000', 'Freight Collected', 'other_income'],
  ['9-2000', 'Late fee expense', 'other_expense'], ['9-5000', 'Gain/loss sales vehicle', 'other_expense'],
].map(([code, name, kind]) => ({ code, name, kind }))
const contacts = [{ kind: 'customer', code: 'C01', name: 'Toko Rama', amount: '22000000' }, { kind: 'supplier', code: 'S01', name: 'PT Dewata', amount: '22000000' }]
const stock = [{ code: 'PR-1', name: 'Printer “', unit: 'Unit', method: 'average', qty: '40', unit_cost: '1000000' }]
const ctx = { accounts, inventory: 'perpetual', taxCode: 'PPN-SEPULUH', stock, contacts }
const L = (...rows) => rows.map(([account_code, debit, credit]) => ({ account_code, debit: String(debit), credit: String(credit) }))
const soal = [
  { prompt: 'Faktur Penjualan No. FJ12-1 tanggal 2 Desember 2026 kepada Toko Rama untuk penjualan kredit 10 unit Printer Rp1.600.000 dengan PPN 10% dan pendapatan angkut Rp250.000.',
    date: '2026-12-02', lines: L(['1-1210', 17850000, 0], ['4-1100', 0, 16000000], ['2-1310', 0, 1600000], ['8-3000', 0, 250000], ['5-1100', 10000000, 0], ['1-1310', 0, 10000000]) },
  { prompt: 'Faktur Pembelian No. FB12-1 tanggal 8 Desember 2026 dari PT Dewata atas pembelian kredit 9 unit Printer Rp1.100.000 dengan PPN 10%, syarat 3/10 net 50.',
    date: '2026-12-08', lines: L(['1-1310', 9900000, 0], ['1-1500', 990000, 0], ['2-1210', 0, 10890000]) },
  { prompt: 'Nota Kredit No. RB12-1 tanggal 9 Desember 2026 dari PT Dewata atas retur 1 unit Printer Rp1.100.000.',
    date: '2026-12-09', lines: L(['2-1210', 1210000, 0], ['1-1310', 0, 1100000], ['1-1500', 0, 110000]) },
  { prompt: 'Bukti Penerimaan Kas No. BKM12-1 tanggal 4 Desember 2026 menerima pelunasan piutang dari Toko Rama atas faktur FJ11-8 sebesar Rp22.000.000 dengan potongan Rp440.000.',
    date: '2026-12-04', lines: L(['1-1110', 21560000, 0], ['4-1200', 440000, 0], ['1-1210', 0, 22000000]) },
  { prompt: 'Bukti Pengeluaran Kas No. BKK12-1 tanggal 20 Desember 2026 membayar utang kepada PT Dewata sebesar Rp22.000.000 ditambah denda Rp220.000.',
    date: '2026-12-20', lines: L(['2-1210', 22000000, 0], ['9-2000', 220000, 0], ['1-1110', 0, 22220000]) },
  { prompt: 'Bukti Pengeluaran Kas No. BKK12-2 tanggal 21 Desember 2026 melunasi utang kartu kredit sebesar Rp4.200.000.',
    date: '2026-12-21', lines: L(['2-1110', 4200000, 0], ['1-1110', 0, 4200000]) },
  { prompt: 'Bukti Pengeluaran Kas No. BKK12-3 tanggal 28 Desember 2026 membayar gaji Rp13.500.000 dikurangi PPh 21 Rp277.000.',
    date: '2026-12-28', lines: L(['6-3100', 13500000, 0], ['1-1110', 0, 13223000], ['2-1212', 0, 277000]) },
  { prompt: 'Bukti Penerimaan Kas No. BKM12-2 tanggal 25 Desember 2026 menerima kas atas penjualan kendaraan Rp73.000.000.',
    date: '2026-12-25', lines: L(['1-1110', 73000000, 0], ['1-3302', 5000000, 0], ['9-5000', 2000000, 0], ['1-3301', 0, 80000000]) },
]

test('settings and document types come from the paper text', () => {
  assert.deepEqual(b.settingsFromText('PPN 10%, sistem persediaan perpetual dengan rata-rata bergerak'), { inventory: 'perpetual', tax: 'PPN-SEPULUH' })
  const kinds = soal.map(s => b.guessBukti(s.prompt, s.date, contacts)?.kind ?? null)
  assert.deepEqual(kinds, ['sales_invoice', 'purchase_invoice', null, 'customer_receipt', 'supplier_payment', 'cash_out', 'cash_out', 'cash_in'])
})

test('a nota without item lines is completed from the question text and the key', () => {
  const doc = b.cleanBukti({ kind: 'sales_invoice', number: 'FJ12-1', date: '2026-12-02', party: 'Toko Rama', party_code: 'C01' }, 2026)
  const fixed = b.repairBukti(doc, { prompt: soal[0].prompt, lines: soal[0].lines }, ctx)
  assert.equal(fixed.tax_code, 'PPN-SEPULUH')
  assert.deepEqual(fixed.lines.map(l => [l.item_code ?? l.account_code, l.qty, l.price, l.tax_code ?? '']), [['PR-1', '10', '1600000', ''], ['8-3000', '1', '250000', 'BEBAS']])
})

test('only notas whose KAS journal equals the paper key are kept; the rest stay journal questions', () => {
  const items = soal.map(s => { const d = b.guessBukti(s.prompt, s.date, contacts); return { prompt: s.prompt, lines: s.lines, ...(d ? { document: d } : {}) } })
  const r = b.settleDocuments(items, ctx)
  assert.deepEqual(r.items.map(i => i.document?.kind ?? 'jurnal'), ['sales_invoice', 'purchase_invoice', 'jurnal', 'customer_receipt', 'cash_out', 'cash_out', 'jurnal', 'jurnal'])
  assert.deepEqual(r.dropped.map(d => d.number), ['BKK12-3', 'BKM12-2'])
  // Pelunasan dengan denda menjadi kas keluar dengan pemasoknya: utang + denda.
  assert.deepEqual(r.items[4].document.lines.map(l => [l.account_code, l.price]), [['2-1210', '22000000'], ['9-2000', '220000']])
  assert.equal(r.items[4].document.party, 'PT Dewata')
  const docs = r.items.filter(i => i.document)
  const keys = b.buktiKeys(docs.map(i => i.document), ctx)
  docs.forEach((it, n) => assert.deepEqual(keys[n].lines.map(l => [l.account_code, Number(l.debit), Number(l.credit)]).sort(),
    it.lines.map(l => [l.account_code, Number(l.debit), Number(l.credit)]).sort(), it.document.number))
})

test('paying a credit card or other liability needs no supplier: it becomes a cash-out nota', () => {
  const s = soal[5]
  // AI menganggapnya pelunasan utang pemasok "Hokky Bank" (bukan pemasok di daftar).
  const doc = b.cleanBukti({ kind: 'supplier_payment', number: 'BKK12-2', date: s.date, party: 'Hokky Bank', settles: [{ invoice: 'Master Card', amount: 4200000 }] }, 2026)
  const r = b.settleDocuments([{ prompt: s.prompt, lines: s.lines, document: doc }], ctx)
  assert.equal(r.items[0].document.kind, 'cash_out')
  assert.equal(r.items[0].document.party, undefined)
  assert.deepEqual(r.items[0].document.lines.map(l => [l.account_code, l.price]), [['2-1110', '4200000']])
  assert.deepEqual(b.buktiKeys([r.items[0].document], ctx)[0].problems, [])
})
