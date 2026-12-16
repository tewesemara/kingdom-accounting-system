import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Modul TypeScript sederhana: anotasi tipe dibuang lalu dimuat sebagai ESM.
const source = (await readFile(new URL('../src/amount.ts', import.meta.url), 'utf8'))
  .replace(/\(value: string \| number \| null \| undefined\): string/, '(value)')
  .replace(/\(text: string, signed = false\): string/, '(text, signed = false)')
  .replace(/let whole: string, fraction: string \| null = null/, 'let whole, fraction = null')
  .replace(/\(before: string, caret: number, after: string\): number/, '(before, caret, after)')
const dir = await mkdtemp(join(tmpdir(), 'amount-'))
await writeFile(join(dir, 'amount.mjs'), source)
const { formatAmount, parseAmountInput, caretAfterFormat } = await import(join(dir, 'amount.mjs'))

test('stored amounts show Indonesian thousands separators', () => {
  assert.equal(formatAmount('1500000'), '1.500.000')
  assert.equal(formatAmount('1500000.50'), '1.500.000,50')
  assert.equal(formatAmount('1500000,5'), '1.500.000,5')
  assert.equal(formatAmount('150.00'), '150,00')
  assert.equal(formatAmount('999'), '999')
  assert.equal(formatAmount('-25000'), '-25.000')
  assert.equal(formatAmount(''), '')
  assert.equal(formatAmount('1500000.'), '1.500.000,')
  assert.equal(formatAmount(2500), '2.500')
})

test('typed text becomes a plain amount with a decimal point', () => {
  assert.equal(parseAmountInput('1.500.0000'), '15000000')
  assert.equal(parseAmountInput('1.50'), '150')
  assert.equal(parseAmountInput('1.500.000,5'), '1500000.5')
  assert.equal(parseAmountInput('1.500.000,567'), '1500000.56')
  assert.equal(parseAmountInput('1500000.50'), '1500000.50')
  assert.equal(parseAmountInput('Rp 2.000'), '2000')
  assert.equal(parseAmountInput('-5.000'), '5000')
  assert.equal(parseAmountInput('-5.000', true), '-5000')
  assert.equal(parseAmountInput('-', true), '-')
  assert.equal(parseAmountInput('(500.000)', true), '-500000')
  assert.equal(parseAmountInput('−7.500', true), '-7500')
  assert.equal(parseAmountInput('00012'), '12')
  assert.equal(parseAmountInput(',5'), '0.5')
  assert.equal(parseAmountInput(''), '')
  assert.equal(formatAmount(parseAmountInput('1.500.000,')), '1.500.000,')
})

test('the cursor stays after the same digit when separators are added', () => {
  assert.equal(caretAfterFormat('15000', 5, '15.000'), 6)
  assert.equal(caretAfterFormat('1.5000', 1, '15.000'), 1)
  assert.equal(caretAfterFormat('1.500.0000', 10, '15.000.000'), 10)
  assert.equal(caretAfterFormat('', 0, ''), 0)
})
