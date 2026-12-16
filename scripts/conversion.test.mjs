import test from 'node:test'
import assert from 'node:assert/strict'
import { draftIssues, draftToRaw, draftToSheets, matchCurrent, sheetsToDraft, templateMark, toDraftItems } from '../src/conversion.ts'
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
  assert.deepEqual(sheets.map(s => s.name), ['Naskah KAS', 'Daftar akun', 'Saldo awal', 'Soal'])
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
