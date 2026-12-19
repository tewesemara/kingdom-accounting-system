import { test } from 'node:test'
import assert from 'node:assert/strict'

// Hitungan layar Mode Transaksi harus sama dengan server (scripts/transaction-mode.test.mjs).
const m = await import('../src/transaksi.ts')
const codes = [
  { code: 'PPN', name: 'PPN 12%', rate: '0.12', dpp_num: 1, dpp_den: 1 },
  { code: 'PPN-DPP', name: 'PPN 12% DPP 11/12', rate: '0.12', dpp_num: 11, dpp_den: 12 },
  { code: 'BEBAS', name: 'Bebas', rate: '0', dpp_num: 0, dpp_den: 1 },
]
const links = { cash: '1-1100', receivable: '1-1300', payable: '2-1100', sales: '4-1000', sales_discount: '4-1200', output_vat: '2-1500',
  input_vat: '1-1800', inventory: '1-1700', cogs: '5-1000', purchases: '5-1100', purchase_discount: '5-1300', freight_in: '5-1400' }
const rows = list => list.map(r => [r.account, m.plain(r.debit), m.plain(r.credit), r.contact ? 'kontak' : ''])

test('line amount and rounding match PostgreSQL', () => {
  assert.equal(m.lineAmount({ qty: '10', price: '110000', discount_pct: '10' }), 99000000n)
  assert.equal(m.lineAmount({ qty: '3', price: '3333.33', discount_pct: '' }), 999999n)
  assert.equal(m.lineAmount({ qty: '1', price: '0.05', discount_pct: '50' }), 3n)
  assert.equal(m.lineAmount({ qty: 'x', price: '1', discount_pct: '' }), 0n)
  assert.equal(m.roundDiv(5n, 2n), 3n)
  assert.equal(m.roundDiv(-5n, 2n), -3n)
  assert.equal(m.plain(1234550n), '12345.50')
})

test('purchase with freight and PPN 12% (FB-0001)', () => {
  const lines = [{ qty: '30', price: '75000', discount_pct: '', tax_code: 'PPN', account: '' }]
  const t = m.invoiceTotals(lines, codes, 15000000n)
  assert.equal(m.plain(t.total), '2670000.00')
  assert.equal(m.plain(t.tax), '270000.00')
  assert.deepEqual(rows(m.invoiceJournal('purchase_invoice', lines, codes, links, { cash: false, cashAccount: '1-1100', perpetual: false, freight: 15000000n })),
    [['5-1100','2250000.00','0.00',''], ['5-1400','150000.00','0.00',''], ['1-1800','270000.00','0.00',''], ['2-1100','0.00','2670000.00','kontak']])
})

test('sale with discount and PPN DPP 11/12', () => {
  const lines = [{ qty: '10', price: '110000', discount_pct: '10', tax_code: 'PPN-DPP', account: '' }]
  const t = m.invoiceTotals(lines, codes)
  assert.equal(m.plain(t.taxes[0].dpp), '907500.00')
  assert.deepEqual(rows(m.invoiceJournal('sales_invoice', lines, codes, links, { cash: false, cashAccount: '1-1100', perpetual: false })),
    [['1-1300','1098900.00','0.00','kontak'], ['4-1000','0.00','990000.00',''], ['2-1500','0.00','108900.00','']])
})

test('perpetual cash sale adds COGS, tax-free lines skip PPN', () => {
  const lines = [{ qty: '8', price: '100000', discount_pct: '', tax_code: 'BEBAS', account: '' },
    { qty: '4', price: '100000', discount_pct: '', tax_code: 'BEBAS', account: '' }]
  assert.deepEqual(rows(m.invoiceJournal('sales_invoice', lines, codes, links, { cash: true, cashAccount: '1-1100', perpetual: true, cost: 85200000n })),
    [['1-1100','1200000.00','0.00',''], ['4-1000','0.00','1200000.00',''], ['5-1000','852000.00','0.00',''], ['1-1700','0.00','852000.00','']])
})

test('receipt, payment, cash in/out journals', () => {
  assert.deepEqual(rows(m.settlementJournal('customer_receipt', 109890000n, 1980000n, links, { cashAccount: '1-1100', perpetual: false })),
    [['1-1100','1079100.00','0.00',''], ['4-1200','19800.00','0.00',''], ['1-1300','0.00','1098900.00','kontak']])
  assert.deepEqual(rows(m.settlementJournal('supplier_payment', 100000000n, 2000000n, links, { cashAccount: '1-1200', perpetual: true })),
    [['2-1100','1000000.00','0.00','kontak'], ['1-1200','0.00','980000.00',''], ['5-1300','0.00','20000.00','']])
  // Perpetual tanpa akun Potongan Pembelian: potongan mengurangi Persediaan (kas_048).
  assert.deepEqual(rows(m.settlementJournal('supplier_payment', 100000000n, 2000000n, { ...links, purchase_discount: '' }, { cashAccount: '1-1200', perpetual: true })),
    [['2-1100','1000000.00','0.00','kontak'], ['1-1200','0.00','980000.00',''], ['1-1700','0.00','20000.00','']])
  assert.deepEqual(rows(m.cashJournal('cash_out', [{ account: '6-1700', amount: 5000000n }], '1-1200')),
    [['6-1700','50000.00','0.00',''], ['1-1200','0.00','50000.00','']])
})

test('early payment discount only inside the discount days', () => {
  assert.equal(m.earlyDiscount(109890000n, '2', 10, '2026-03-05', '2026-03-15'), 2197800n)
  assert.equal(m.earlyDiscount(109890000n, '2', 10, '2026-03-05', '2026-03-16'), 0n)
  assert.equal(m.earlyDiscount(109890000n, null, null, '2026-03-05', '2026-03-06'), 0n)
})
