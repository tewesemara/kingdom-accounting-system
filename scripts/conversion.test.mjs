import test from 'node:test'
import assert from 'node:assert/strict'
import { accountStub, editOpeningLines, kasControlCodes, recodeDraft, cleanAssets, cleanContacts, cleanStock, draftIssues, missingCodes, draftToRaw, draftToSheets, matchCurrent, openingLinesWithContacts, sheetsToDraft, templateMark, toDraftItems } from '../src/conversion.ts'
import { checkItems } from '../src/questionImport.ts'

const sample = () => ({
  company: 'PT Mapan Jaya', companyType: 'Perusahaan dagang', template: 'trading', title: 'UKK PT Mapan Jaya', instructions: '- Baca transaksi',
  accounts: [
    { code: '1-1110', name: 'Kas', kind: 'asset', normal: 'debit' },
    { code: '1-1200', name: 'Piutang Usaha', kind: 'asset', normal: 'debit' },
    { code: '3-1000', name: 'Modal', kind: 'equity', normal: 'credit' },
    { code: '4-1000', name: 'Penjualan', kind: 'revenue', normal: 'credit' },
  ],
  opening: { date: '2026-12-01', label: 'Neraca saldo per 1 Desember', lines: [
    { account_code: '1-1110', debit: '5000000', credit: '0' }, { account_code: '3-1000', debit: '0', credit: '5000000' }] },
  items: toDraftItems([
    { kind: 'case', prompt: 'Faktur No. 1, penjualan kredit Rp1.000.000', tx_date: '2026-12-03', lines: [
      { account_code: '11200', debit: 1000000, credit: 0 }, { account_code: '4-1000', debit: 0, credit: 1000000 }] },
    { kind: 'choice', prompt: 'Akun bersaldo normal kredit?', options: ['Kas', 'Modal', 'Piutang'], correct: [1] },
  ], 2026),
})

test('soal hasil AI menjadi draf: kode diseragamkan, jurnal di depan', () => {
  const d = sample()
  assert.equal(d.items[0].kind, 'case')
  assert.equal(d.items[0].lines[0].account_code, '1-1200')
  assert.equal(d.items[1].kind, 'choice')
  assert.deepEqual(draftIssues(d, 2026), [])
})

test('masalah draf terdeteksi: kode ganda, saldo awal tidak seimbang, kunci tidak seimbang, akun asing', () => {
  const d = sample()
  d.accounts.push({ code: '1-1110', name: 'Kas lagi', kind: 'asset', normal: 'debit' })
  d.opening.lines[1].credit = '4000000'
  d.items[0].lines[1].credit = '900000'
  d.items[0].lines.push({ account_code: '9-9999', debit: '0', credit: '100000' })
  const texts = draftIssues(d, 2026).map(i => i.section + ':' + i.text)
  assert.ok(texts.some(t => t.includes('dipakai dua kali')))
  assert.ok(texts.some(t => t.startsWith('opening:') && t.includes('belum seimbang')))
  assert.ok(texts.some(t => t.startsWith('items:') && t.includes('9-9999')))
  assert.ok(!texts.some(t => t.startsWith('items:') && t.includes('kunci belum seimbang')))
})

test('templat Excel KAS: draf → lembar → draf sama persis', () => {
  const d = sample()
  const sheets = draftToSheets(d, 2026)
  assert.deepEqual(sheets.map(s => s.name), ['Naskah KAS', 'Daftar akun', 'Saldo awal', 'Pelanggan pemasok', 'Aset tetap', 'Persediaan awal', 'Soal'])
  const asText = Object.fromEntries(sheets.map(s => [s.name, [s.header, ...s.rows].map(r => r.map(c => c == null ? '' : String(c)))]))
  const back = sheetsToDraft(asText, 2020)
  assert.equal(back.year, 2026)
  assert.equal(back.draft.company, 'PT Mapan Jaya')
  assert.equal(back.draft.template, 'trading')
  assert.deepEqual(back.draft.accounts, d.accounts)
  assert.deepEqual(back.draft.opening, d.opening)
  assert.deepEqual(back.draft.items.map(i => [i.kind, i.prompt, i.tx_date, i.lines, i.options, i.correct]),
    d.items.map(i => [i.kind, i.prompt, i.tx_date, i.lines, i.options, i.correct]))
  assert.equal(sheetsToDraft({ Soal: [['No']] }, 2026), null)
  assert.ok(asText['Naskah KAS'].some(r => r[1] === templateMark))
})

test('draf dipakai di editor tugas dan dipetakan ke akun sekarang lewat nama', () => {
  const d = sample()
  const { items, problems } = checkItems(draftToRaw(d.items), { accounts: d.accounts.map(a => a.code), date: '2026-01-01' })
  assert.equal(items.length, 2)
  assert.deepEqual(problems, [])
  const map = matchCurrent(d, [{ code: '1-1100', name: 'Kas' }, { code: '4-1100', name: 'penjualan' }])
  assert.equal(map.get('1-1110'), '1-1100')
  assert.equal(map.get('4-1000'), '4-1100')
  assert.equal(map.has('1-1200'), false)
})

// Saldo awal lengkap ala MYOB: piutang per pelanggan, utang per pemasok, aset tetap.
const full = () => {
  const d = sample()
  d.accounts.push({ code: '1-1300', name: 'Piutang Usaha', kind: 'asset', normal: 'debit' }, { code: '2-1100', name: 'Utang Usaha', kind: 'liability', normal: 'credit' },
    { code: '1-2100', name: 'Peralatan', kind: 'asset', normal: 'debit' }, { code: '1-2110', name: 'Akumulasi Penyusutan Peralatan', kind: 'asset', normal: 'credit' },
    { code: '6-1400', name: 'Beban Penyusutan Peralatan', kind: 'expense', normal: 'debit' })
  d.opening = { date: '2026-01-01', label: 'Neraca saldo awal', lines: [
    { account_code: '1-1110', debit: '5000000', credit: '0' }, { account_code: '1-1300', debit: '3000000', credit: '0' },
    { account_code: '1-2100', debit: '4000000', credit: '0' }, { account_code: '1-2110', debit: '0', credit: '1000000' },
    { account_code: '2-1100', debit: '0', credit: '2000000' }, { account_code: '3-1000', debit: '0', credit: '9000000' }] }
  d.contacts = cleanContacts([{ kind: 'pelanggan', code: 'P01', name: 'Toko Sinar', amount: '1.000.000' }, { kind: 'Pelanggan', code: '', name: 'UD Bulan', amount: 2000000 },
    { kind: 'pemasok', code: 'S 01', name: 'PT Grosir', amount: 'Rp2.000.000' }, { kind: 'lain', name: 'X' }])
  d.assets = cleanAssets([{ code: 'AT-01', name: 'Komputer', acquired_on: '2024-03-01', cost: '4.000.000', residual: 0, life_years: '4', method: 'garis lurus',
    asset_account: '12100', accum_account: '1-2110', expense_account: '6-1400' }])
  return d
}

test('daftar pelanggan/pemasok dan aset tetap dibersihkan, saldo kontrol dirinci per kontak', () => {
  const d = full()
  assert.deepEqual(d.contacts, [{ kind: 'customer', code: 'P01', name: 'Toko Sinar', amount: '1000000' }, { kind: 'customer', code: 'P02', name: 'UD Bulan', amount: '2000000' },
    { kind: 'supplier', code: 'S01', name: 'PT Grosir', amount: '2000000' }])
  assert.equal(d.assets[0].asset_account, '1-2100')
  assert.equal(d.assets[0].method, 'straight_line')
  assert.deepEqual(draftIssues(d, 2026), [])
  const lines = openingLinesWithContacts(d)
  assert.deepEqual(lines.filter(l => l.contact).map(l => [l.account_code, l.debit, l.credit, l.contact]),
    [['1-1300', '1000000', '0', 'P01'], ['1-1300', '2000000', '0', 'P02'], ['2-1100', '0', '2000000', 'S01']])
  assert.equal(lines.length, 7)
})

test('rincian yang tidak cocok dan aset yang salah terdeteksi', () => {
  const d = full()
  d.contacts[0].amount = '500000'
  d.assets[0].acquired_on = '2026-02-01'
  d.assets[0].expense_account = '9-9999'
  const texts = draftIssues(d, 2026).map(i => i.text)
  assert.ok(texts.some(t => t.includes('piutang per pelanggan') && t.includes('1-1300')))
  assert.ok(texts.some(t => t.includes('sebelum tanggal saldo awal')))
  assert.ok(texts.some(t => t.includes('9-9999')))
  assert.equal(openingLinesWithContacts(d).filter(l => l.contact && l.account_code === '1-1300').length, 0)
})

test('templat Excel membawa pelanggan, pemasok, dan aset tetap', () => {
  const d = full()
  const sheets = draftToSheets(d, 2026)
  const asText = Object.fromEntries(sheets.map(s => [s.name, [s.header, ...s.rows].map(r => r.map(c => c == null ? '' : String(c)))]))
  const back = sheetsToDraft(asText, 2026).draft
  assert.deepEqual(back.contacts, d.contacts)
  assert.deepEqual(back.assets, d.assets)
})

test('persediaan awal dibersihkan, dicek terhadap akun persediaan, dan ikut templat Excel', () => {
  const d = sample()
  d.accounts.push({ code: '1-1700', name: 'Persediaan Barang Dagang', kind: 'asset', normal: 'debit' })
  d.opening.lines = [{ account_code: '1-1110', debit: '4000000', credit: '0' }, { account_code: '1-1700', debit: '1000000', credit: '0' },
    { account_code: '3-1000', debit: '0', credit: '5000000' }]
  d.stock = cleanStock([{ name: 'Buku tulis', unit: 'pak', method: 'rata-rata', qty: 100, unit_cost: 6000 }, { code: 'X 1', name: 'Pulpen', qty: '20', unit_cost: '20.000' }, { name: '' }])
  assert.deepEqual(d.stock, [{ code: 'BRG-01', name: 'Buku tulis', unit: 'pak', method: 'average', qty: '100', unit_cost: '6000' },
    { code: 'X1', name: 'Pulpen', unit: 'unit', method: 'fifo', qty: '20', unit_cost: '20000' }])
  assert.deepEqual(draftIssues(d, 2026), [])
  d.stock[1].qty = '10'
  assert.ok(draftIssues(d, 2026).some(i => i.section === 'stock' && i.text.includes('belum sama')))
  const sheets = draftToSheets(d, 2026)
  const asText = Object.fromEntries(sheets.map(s => [s.name, [s.header, ...s.rows].map(r => r.map(c => c == null ? '' : String(c)))]))
  assert.deepEqual(sheetsToDraft(asText, 2026).draft.stock, d.stock)
})

test('akun yang dipakai kunci tetapi tidak ada di daftar akun bisa ditambahkan cepat', () => {
  const d = sample()
  d.items[0].lines.push({ account_code: '6-1000', debit: '1', credit: '0' }, { account_code: '2-1110', debit: '0', credit: '1' })
  assert.deepEqual(missingCodes(d), ['2-1110', '6-1000'])
  assert.deepEqual(accountStub('6-1000'), { code: '6-1000', name: '', kind: 'expense', normal: 'debit' })
  assert.deepEqual(accountStub('2-1110'), { code: '2-1110', name: '', kind: 'liability', normal: 'credit' })
  d.accounts.push(...missingCodes(d).map(accountStub))
  assert.deepEqual(missingCodes(d), [])
})

test('total neraca saldo di naskah dibandingkan dengan baris yang terbaca', () => {
  const d = sample()
  d.opening.printed = { debit: 5000000, credit: 5000000 }
  assert.deepEqual(draftIssues(d, 2026), [])
  d.opening.printed = { debit: 7000000, credit: 7000000 }
  const texts = draftIssues(d, 2026).filter(i => i.section === 'opening').map(i => i.text)
  assert.equal(texts.length, 1)
  assert.match(texts[0], /Total di naskah: debit Rp7\.000\.000, kredit Rp7\.000\.000\. Jumlah baris yang terbaca: debit Rp5\.000\.000, kredit Rp5\.000\.000/)
  assert.match(texts[0], /baris Total di naskah yang salah/)
})

test('setelah guru mengubah saldo awal sampai seimbang, catatan total naskah hilang', () => {
  const d = sample()
  d.opening.printed = { debit: 825000000, credit: 825000000 }
  d.opening.lines = [{ account_code: '1-1110', debit: '779500000', credit: '0' }, { account_code: '3-1000', debit: '0', credit: '805000000' }]
  assert.equal(draftIssues(d, 2026).filter(i => i.section === 'opening').length, 2)
  d.opening = editOpeningLines(d.opening, [d.opening.lines[0], { account_code: '3-1000', debit: '0', credit: '779500000' }])
  assert.deepEqual(draftIssues(d, 2026).filter(i => i.section === 'opening'), [])
})

test('piutang/utang usaha naskah dipindah ke kode 1-13xx / 2-11xx, akun yang tertukar ikut diganti', () => {
  const d = {
    company: 'UD Mitra', companyType: 'Perusahaan dagang', template: 'trading', title: 't', instructions: '',
    accounts: [
      { code: '1-1100', name: 'Kas', kind: 'asset', normal: 'debit' },
      { code: '1-1200', name: 'Piutang Dagang', kind: 'asset', normal: 'debit' },
      { code: '1-1300', name: 'Persediaan Barang Dagang', kind: 'asset', normal: 'debit' },
      { code: '2-1100', name: 'Utang Dagang', kind: 'liability', normal: 'credit' },
      { code: '3-1100', name: 'Modal', kind: 'equity', normal: 'credit' },
    ],
    opening: { date: '2026-12-01', label: 'NS', lines: [
      { account_code: '1-1200', debit: '42', credit: '0' }, { account_code: '1-1300', debit: '64', credit: '0' }, { account_code: '3-1100', debit: '0', credit: '106' }] },
    items: toDraftItems([{ kind: 'case', prompt: 'x', tx_date: '2026-12-02', lines: [{ account_code: '1-1100', debit: 1, credit: 0 }, { account_code: '1-1200', debit: 0, credit: 1 }] }], 2026),
    contacts: [{ kind: 'customer', code: 'C-01', name: 'Toko', amount: '42' }], assets: [], stock: [],
  }
  const { draft, swaps } = kasControlCodes(d)
  assert.deepEqual(swaps.map(s => s.slice(0, 2)), [['1-1200', '1-1300'], ['1-1300', '1-1200']])
  assert.equal(draft.accounts.find(a => a.code === '1-1300').name, 'Piutang Dagang')
  assert.equal(draft.accounts.find(a => a.code === '1-1200').name, 'Persediaan Barang Dagang')
  assert.deepEqual(draft.items[0].lines.map(l => l.account_code), ['1-1100', '1-1300'])
  assert.equal(draft.opening.lines.find(l => l.account_code === '1-1300').debit, '42')
  assert.equal(draftIssues(draft, 2026).filter(i => i.section === 'contacts').length, 0)
  assert.equal(openingLinesWithContacts(draft).find(l => l.contact === 'C-01').account_code, '1-1300')
  assert.equal(kasControlCodes(draft).swaps.length, 0)
})

test('data awal diisi murid: pertukaran kode dibatalkan, piutang naskah tetap dikenali dari namanya', () => {
  const d = {
    title: 'x', instructions: '', company: 'UD', template: 'trading',
    accounts: [
      { code: '1-1100', name: 'Kas', kind: 'asset', normal: 'debit' },
      { code: '1-1200', name: 'Piutang Dagang', kind: 'asset', normal: 'debit' },
      { code: '1-1300', name: 'Persediaan Barang Dagang', kind: 'asset', normal: 'debit' },
      { code: '3-1100', name: 'Modal', kind: 'equity', normal: 'credit' },
    ],
    opening: { date: '2026-12-01', label: 'NS', lines: [
      { account_code: '1-1200', debit: '42', credit: '0' }, { account_code: '1-1300', debit: '64', credit: '0' }, { account_code: '3-1100', debit: '0', credit: '106' }] },
    items: toDraftItems([{ kind: 'case', prompt: 'x', tx_date: '2026-12-02', lines: [{ account_code: '1-1100', debit: 1, credit: 0 }, { account_code: '1-1200', debit: 0, credit: 1 }] }], 2026),
    contacts: [{ kind: 'customer', code: 'C-01', name: 'Toko', amount: '42' }], assets: [], stock: [],
  }
  const { draft, swaps } = kasControlCodes(d)
  const back = recodeDraft(draft, new Map(swaps.map(([from, to]) => [to, from])))
  assert.equal(back.accounts.find(a => a.code === '1-1200').name, 'Piutang Dagang')
  assert.deepEqual(back.items[0].lines.map(l => l.account_code), ['1-1100', '1-1200'])
  assert.equal(openingLinesWithContacts(back).find(l => l.contact === 'C-01').account_code, '1-1200')
  assert.equal(draftIssues(back, 2026).filter(i => i.section === 'contacts').length, 0)
})
