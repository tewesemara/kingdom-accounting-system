import test from 'node:test'
import assert from 'node:assert/strict'
import { strToU8, zipSync } from 'fflate'
import { amount, checkItems, isoDate, parseCsv, readDocxText, readXlsx, rowsToItems, templateHeader, templateRows } from '../src/questionImport.ts'
import { workbook } from '../src/excel.ts'

test('nominal rupiah dibaca dari berbagai format', () => {
  assert.equal(amount('Rp 5.000.000'), '5000000')
  assert.equal(amount('5,000,000'), '5000000')
  assert.equal(amount('1.250,50'), '1250.5')
  assert.equal(amount(750000), '750000')
  assert.equal(amount('5.000'), '5000')
  assert.equal(amount(''), '0')
  assert.equal(amount('abc'), '')
})

test('tanggal dibaca dari ISO, dd/mm/yyyy, dan nomor seri Excel', () => {
  assert.equal(isoDate('2026-1-5', 'x'), '2026-01-05')
  assert.equal(isoDate('31/01/2026', 'x'), '2026-01-31')
  assert.equal(isoDate(46023, 'x'), '2026-01-01')
  assert.equal(isoDate('', '2026-01-01'), '2026-01-01')
})

test('kunci jurnal tidak seimbang dan akun tak dikenal dilaporkan', () => {
  const { items, problems } = checkItems([
    { kind: 'case', prompt: 'Setor modal', tx_date: '2026-01-02', lines: [{ account_code: '1-1100', debit: 100, credit: 0 }, { account_code: '3-1000', debit: 0, credit: 90 }] },
    { kind: 'case', prompt: 'Beli peralatan', lines: [{ account_code: '1-2100', debit: 50, credit: 0 }, { account_code: '9-9999', debit: 0, credit: 50 }] },
    { kind: 'case', prompt: 'Seimbang', lines: [{ account_code: '1-1100', debit: 10, credit: 0 }, { account_code: '3-1000', debit: 0, credit: 10 }] },
  ], { accounts: ['1-1100', '3-1000', '1-2100'], date: '2026-01-01' })
  assert.equal(items.length, 3)
  assert.match(problems.join('\n'), /Soal 1: kunci jurnal belum seimbang/)
  assert.match(problems.join('\n'), /Soal 2: kode akun 9-9999/)
  assert.ok(!problems.some(p => p.startsWith('Soal 3')))
  assert.equal(items[1].tx_date, '2026-01-01')
})

test('pilihan ganda dan isian dirapikan', () => {
  const { items, problems } = checkItems([
    { kind: 'pg', prompt: 'Saldo normal kredit?', options: ['A. Kas', 'B. Utang', 'C. Beban'], correct: 'B' },
    { kind: 'pgk', prompt: 'Aset lancar?', options: ['Kas', 'Peralatan', 'Piutang'], correct: [0, 2] },
    { kind: 'isian', prompt: 'Laporan laba?', accepted: 'laba rugi | laporan laba rugi' },
    { kind: 'pg', prompt: 'Rusak', options: ['satu'] },
  ], { date: '2026-01-01' })
  assert.equal(items.length, 3)
  assert.deepEqual(items[0].options, ['Kas', 'Utang', 'Beban'])
  assert.deepEqual(items[0].answer, { choice: 1 })
  assert.deepEqual(items[1].answer, { choices: [0, 2] })
  assert.deepEqual(items[2].answer, { accepted: ['laba rugi', 'laporan laba rugi'] })
  assert.match(problems.join('\n'), /ke-4 di berkas dilewati/)
})

test('template Excel bisa diunduh lalu dibaca kembali tanpa masalah', () => {
  const bytes = workbook([{ name: 'Soal', header: templateHeader, rows: templateRows(2026) }])
  const raw = rowsToItems(readXlsx(bytes))
  const { items, problems } = checkItems(raw, { accounts: ['1-1100', '3-1000', '6-1300', '1-1400'], date: '2026-01-01' })
  assert.deepEqual(problems, [])
  assert.deepEqual(items.map(i => i.kind), ['case', 'case', 'choice', 'choice', 'short'])
  assert.equal(items[0].answer.lines.length, 2)
  assert.equal(items[1].entry_kind, 'adjusting')
  assert.deepEqual(items[3].answer, { choices: [0, 2, 3] })
})

test('CSV titik koma (Excel Indonesia) dengan tanda kutip', () => {
  const csv = 'No;Jenis;Soal;Tanggal;Poin;Kunci;Akun;Debit;Kredit\n1;jurnal;"Setor modal; tunai";02/01/2026;10;;1-1100;1.000.000;\n;;;;;;3-1000;;1.000.000\n'
  const { items, problems } = checkItems(rowsToItems(parseCsv(csv)), { date: '2026-01-01' })
  assert.deepEqual(problems, [])
  assert.equal(items[0].prompt, 'Setor modal; tunai')
  assert.equal(items[0].tx_date, '2026-01-02')
  assert.deepEqual(items[0].answer.lines, [{ account_code: '1-1100', debit: '1000000', credit: '0' }, { account_code: '3-1000', debit: '0', credit: '1000000' }])
})

test('teks Word (.docx) diambil per paragraf', () => {
  const xml = '<w:document><w:body><w:p><w:r><w:t>1. Setor modal Rp5.000.000</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">2. Kas &amp; bank</w:t></w:r></w:p></w:body></w:document>'
  const bytes = zipSync({ 'word/document.xml': strToU8(xml) })
  assert.equal(readDocxText(bytes), '1. Setor modal Rp5.000.000\n2. Kas & bank')
})

test('gambar nota ikut pada soal jurnal bila path-nya sah', () => {
  const path = '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.jpg'
  const lines = [{ account_code: '1-1400', debit: 500000, credit: 0 }, { account_code: '2-1100', debit: 0, credit: 500000 }]
  const { items } = checkItems([{ kind: 'case', prompt: 'Faktur F-1', lines, image: path }, { kind: 'case', prompt: 'Faktur F-2', lines, image: '../x.jpg' }], { date: '2026-01-01' })
  assert.equal(items[0].image, path)
  assert.equal(items[1].image, undefined)
})
