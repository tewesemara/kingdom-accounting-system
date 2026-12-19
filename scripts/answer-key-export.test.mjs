import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answerKeySheets } from '../src/answerKeyExport.ts'

// File Excel kunci jawaban untuk murid: ringkasan, jurnal, dan kertas kerja berkolom seperti neraca lajur.
const labels = {
  t: id => id, accountName: code => ({ '1-1100': 'Kas', '3-1000': 'Modal', '4-1000': 'Pendapatan jasa', '6-1100': 'Beban sewa' })[code] ?? '',
  section: k => k, total: k => k, report: k => ({ worksheet: 'Kertas kerja', income: 'Laba rugi' })[k] ?? k,
  totalsOf: k => ({ worksheet: ['net_income'], income: ['net_income'] })[k] ?? [],
}
const line = (account_code, debit, credit = '0') => ({ account_code, debit, credit })
const items = [
  { item_no: 1, kind: 'case', prompt: 'Setor modal', tx_date: '2026-01-02', options: null, report: null },
  { item_no: 2, kind: 'choice', prompt: 'Kas termasuk?', tx_date: null, options: ['Aset', 'Kewajiban'], report: null },
  { item_no: 3, kind: 'report', prompt: 'Susun kertas kerja', tx_date: null, options: null, report: { type: 'worksheet' } },
  { item_no: 4, kind: 'report', prompt: 'Susun laba rugi', tx_date: null, options: null, report: { type: 'income' } },
]
const keys = new Map([[1, { lines: [line('1-1100', '10000000'), line('3-1000', '0', '10000000')] }], [2, { choice: 0 }]])
const reports = new Map([
  [3, { rows: [{ section: 'nr_d', account_code: '1-1100', amount: '11000000' }, { section: 'nr_k', account_code: '3-1000', amount: '10000000' },
    { section: 'lr_k', account_code: '4-1000', amount: '2000000' }, { section: 'lr_d', account_code: '6-1100', amount: '1000000' }], totals: { net_income: '1000000' } }],
  [4, { rows: [{ section: 'revenue', account_code: '4-1000', amount: '2000000' }], totals: { net_income: '1000000' } }],
])

test('answer key workbook has summary, journal and one sheet per report', () => {
  const sheets = answerKeySheets(items, keys, reports, labels)
  assert.deepEqual(sheets.map(s => s.name), ['Ringkasan', 'Jurnal', 'Soal 3 Kertas kerja', 'Soal 4 Laba rugi'])
  assert.equal(sheets[0].rows[1][2], 'Aset')
  assert.deepEqual(sheets[1].rows[0], [1, '2026-01-02', '1-1100', 'Kas', 10000000, null])
  assert.deepEqual(sheets[1].rows.at(-1), [null, '', '', 'Jumlah', 10000000, 10000000])
})

test('worksheet sheet is laid out like a neraca lajur with column totals', () => {
  const ws = answerKeySheets(items, keys, reports, labels)[2]
  assert.deepEqual(ws.header, ['Kode akun', 'Nama akun', 'lr_d', 'lr_k', 'nr_d', 'nr_k'])
  assert.deepEqual(ws.rows[0], ['1-1100', 'Kas', null, null, 11000000, null])
  assert.deepEqual(ws.rows[4], ['', 'Jumlah', 1000000, 2000000, 11000000, 10000000])
  assert.deepEqual(ws.rows.at(-1), ['', 'net_income', null, null, null, 1000000])
})

test('shuffled numbering follows what the student saw', () => {
  const sheets = answerKeySheets(items, keys, reports, labels, no => 5 - no)
  assert.deepEqual(sheets[0].rows.map(r => r[0]), [1, 2, 3, 4])
  assert.equal(sheets[0].rows[0][1], 'Susun laba rugi')
  assert.equal(sheets[2].name, 'Soal 1 Laba rugi')
})
