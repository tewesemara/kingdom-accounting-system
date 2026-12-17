import { test } from 'node:test'
import assert from 'node:assert/strict'
// Node 22 membuang anotasi tipe sendiri; src/opening.ts tidak mengimpor modul lain.
const { buildOpeningItems, readOpening, netByAccount } = await import('../src/opening.ts')

let k = 0
const key = () => 'k' + ++k
const codes = ['1-1100', '1-1300', '1-2110', '2-1100', '3-1000']

test('form amounts and customer/supplier details become opening journal lines', () => {
  const amounts = { '1-1100': { debit: '5000000', credit: '' }, '1-1300': { debit: '999', credit: '' }, '1-2110': { debit: '', credit: '1000000' }, '3-1000': { debit: '', credit: '6500000' } }
  const details = [
    { key: 'a', contact_id: 'c1', account_code: '1-1300', amount: '2000000' },
    { key: 'b', contact_id: 'c2', account_code: '1-1300', amount: '1000000,50' },
    { key: 'c', contact_id: 's1', account_code: '2-1100', amount: '500000.50' },
  ]
  assert.deepEqual(buildOpeningItems(codes, amounts, details), [
    { account_code: '1-1100', debit: '5000000', credit: '0' },
    { account_code: '1-1300', debit: '2000000', credit: '0', contact_id: 'c1' },
    { account_code: '1-1300', debit: '1000000.50', credit: '0', contact_id: 'c2' },
    { account_code: '1-2110', debit: '0', credit: '1000000' },
    { account_code: '2-1100', debit: '0', credit: '500000.50', contact_id: 's1' },
    { account_code: '3-1000', debit: '0', credit: '6500000' },
  ])
  const net = netByAccount(codes, amounts, details)
  assert.equal(net['1-1300'], 300000050n)
  assert.equal(net['2-1100'], -50000050n)
})

test('an existing opening journal reads back into the form', () => {
  const lines = [
    { account_code: '1-1100', debit: '5000000.00', credit: '0.00', contact_id: null },
    { account_code: '1-1300', debit: '2000000.00', credit: '0.00', contact_id: 'c1' },
    { account_code: '1-1300', debit: '300000.00', credit: '0.00', contact_id: null },
    { account_code: '2-1100', debit: '0.00', credit: '500000.00', contact_id: 's1' },
    { account_code: '3-1000', debit: '0.00', credit: '6800000.00', contact_id: null },
  ]
  const { amounts, details } = readOpening(lines, key)
  assert.deepEqual(amounts, { '1-1100': { debit: '5000000', credit: '' }, '3-1000': { debit: '', credit: '6800000' } })
  assert.deepEqual(details.map(d => [d.account_code, d.contact_id, d.amount]),
    [['1-1300', 'c1', '2000000'], ['2-1100', 's1', '500000'], ['1-1300', '', '300000']])
  const items = buildOpeningItems(codes, amounts, details)
  const sum = side => items.reduce((s, i) => s + Number(i[side]), 0)
  assert.equal(sum('debit'), sum('credit'))
})
