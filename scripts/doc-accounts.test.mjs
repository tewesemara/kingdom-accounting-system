import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanAccountMap, cleanDocAccounts, cleanOpening, docCode, mergeOpening, openingAccounts, recodeItems, whole } from '../src/docAccounts.ts'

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
  // Akun yang tidak ada di daftar tetap ikut (ditandai di tabel periksa), tidak dibuang diam-diam.
  assert.deepEqual(o.lines, [{ account_code: '1-1110', debit: '136060000', credit: '0' }, { account_code: '3-1100', debit: '0', credit: '136060000' },
    { account_code: '9-9999', debit: '5', credit: '0' }])
  assert.equal(o.debit, o.credit + 5)
  assert.equal(cleanOpening({ lines: [] }, accounts, 2026), null)
})

test('kunci jurnal bisa dipetakan ke daftar akun tujuan', () => {
  const map = cleanAccountMap([{ from: '11210', to: '1-1300' }, { from: '4-1100', to: 'tidak-ada' }], ['1-1300', '4-1000'])
  const [item] = recodeItems([{ kind: 'case', lines: [{ account_code: '11210', debit: 110, credit: 0 }, { account_code: '4-1100', debit: 0, credit: 110 }] }], map)
  assert.deepEqual(item.lines.map(l => l.account_code), ['1-1300', '4-1100'])
  const [same] = recodeItems([{ kind: 'case', lines: [{ account_code: '11210' }] }])
  assert.equal(same.lines[0].account_code, '1-1210')
})

test('neraca saldo: akun yang kodenya beda dicocokkan lewat nama, akun baru ditambahkan, total naskah disimpan', () => {
  const accounts = cleanDocAccounts([{ code: '1-1100', name: 'Kas', kind: 'asset' }, { code: '1-1200', name: 'Piutang Usaha', kind: 'asset' },
    { code: '3-1000', name: 'Modal Pemilik', kind: 'equity' }, { code: '4-1000', name: 'Penjualan', kind: 'revenue' }, { code: '6-1100', name: 'Beban Gaji', kind: 'expense' }])
  const raw = { date: '2025-01-01', label: 'Neraca saldo', total_debit: 'Rp 12.000.000', total_credit: 12000000, lines: [
    { account_code: '1-1110', account_name: 'Kas', debit: 5000000, credit: 0 },
    { account_code: '1-1300', account_name: 'Peralatan', debit: 7000000, credit: 0 },
    { account_code: '1-1310', account_name: 'Akumulasi Penyusutan Peralatan', debit: 0, credit: 1000000 },
    { account_code: '3-1000', account_name: 'Modal Pemilik', debit: 0, credit: 11000000 } ] }
  const fixed = openingAccounts(raw, accounts)
  assert.deepEqual(fixed.accounts.filter(a => !accounts.some(b => b.code === a.code)).map(a => [a.code, a.name, a.normal]),
    [['1-1300', 'Peralatan', 'debit'], ['1-1310', 'Akumulasi Penyusutan Peralatan', 'credit']])
  const o = cleanOpening(fixed.opening, fixed.accounts, 2026)
  assert.deepEqual(o.lines.map(l => l.account_code), ['1-1100', '1-1300', '1-1310', '3-1000'])
  assert.equal(o.debit, 12000000); assert.equal(o.credit, 12000000)
  assert.deepEqual(o.printed, { debit: 12000000, credit: 12000000 })
})

test('angka bertitik ribuan terbaca utuh, neraca saldo dua bagian digabung', () => {
  assert.equal(whole('1.500.000'), 1500000)
  assert.equal(whole('1,500,000'), 1500000)
  assert.equal(whole('1.500.000,00'), 1500000)
  assert.equal(whole(2500), 2500)
  const merged = mergeOpening({ lines: [{ account_code: '1-1100', debit: 5 }], total_debit: 0 },
    { lines: [{ account_code: '1-1100', debit: 5 }, { account_code: '3-1000', credit: 5 }], total_debit: 5, total_credit: 5 })
  assert.equal(merged.lines.length, 2)
  assert.equal(merged.total_debit, 5)
})
