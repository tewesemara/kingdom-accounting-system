import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanAccountMap, cleanDocAccounts, cleanOpening, docCode, recodeItems } from '../src/docAccounts.ts'

test('kode akun naskah diseragamkan ke format 1-1110', () => {
  assert.equal(docCode('11110'), '1-1110')
  assert.equal(docCode('1-1110'), '1-1110')
  assert.equal(docCode(' 1.1110 '), '1-1110')
  assert.equal(docCode('12'), '')
})

test('daftar akun naskah: akun ganda dan jenis tidak sah dibuang, saldo normal diisi', () => {
  const list = cleanDocAccounts([
    { code: '1-3401', name: 'Equipment', kind: 'asset' },
    { code: '1-3401', name: 'Equipment Accum Dep', kind: 'asset', normal: 'credit' },
    { code: '13402', name: 'Equipment Accum Dep', kind: 'asset', normal: 'credit' },
    { code: '4-1200', name: 'Sales Discount', kind: 'revenue', normal: 'debit' },
    { code: '9-9', name: 'Aneh', kind: 'other' },
  ])
  assert.deepEqual(list.map(a => [a.code, a.normal]), [['1-3401', 'debit'], ['1-3402', 'credit'], ['4-1200', 'debit']])
})

test('neraca saldo: kode dicocokkan, tahun diganti, total dihitung', () => {
  const accounts = cleanDocAccounts([{ code: '1-1110', name: 'Cash', kind: 'asset' }, { code: '3-1100', name: 'Stock', kind: 'equity' }])
  const o = cleanOpening({ date: '2018-12-01', label: 'Neraca saldo per 1 Desember', lines: [
    { account_code: '11110', debit: 136060000, credit: 0 }, { account_code: '3-1100', debit: 0, credit: 136060000 },
    { account_code: '9-9999', debit: 5, credit: 0 } ] }, accounts, 2026)
  assert.equal(o.date, '2026-12-01')
  assert.deepEqual(o.lines, [{ account_code: '1-1110', debit: '136060000', credit: '0' }, { account_code: '3-1100', debit: '0', credit: '136060000' }])
  assert.equal(o.debit, o.credit)
  assert.equal(cleanOpening({ lines: [] }, accounts, 2026), null)
})

test('kunci jurnal bisa dipetakan ke daftar akun tujuan', () => {
  const map = cleanAccountMap([{ from: '11210', to: '1-1300' }, { from: '4-1100', to: 'tidak-ada' }], ['1-1300', '4-1000'])
  const [item] = recodeItems([{ kind: 'case', lines: [{ account_code: '11210', debit: 110, credit: 0 }, { account_code: '4-1100', debit: 0, credit: 110 }] }], map)
  assert.deepEqual(item.lines.map(l => l.account_code), ['1-1300', '4-1100'])
  const [same] = recodeItems([{ kind: 'case', lines: [{ account_code: '11210' }] }])
  assert.equal(same.lines[0].account_code, '1-1210')
})
