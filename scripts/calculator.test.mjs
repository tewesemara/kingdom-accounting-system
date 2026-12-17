import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluate } from '../src/calc.ts'

test('calculator follows × ÷ before + −, Indonesian number style', () => {
  assert.equal(evaluate('1.500.000 + 250.000'), 1750000)
  assert.equal(evaluate('10 × 1.500.000 + 10%'), null)
  assert.equal(evaluate('2 + 3 × 4'), 14)
  assert.equal(evaluate('12.000.000 − 1.000.000 ÷ 4'), 11750000)
  assert.equal(evaluate('2,5 × 3'), 7.5)
  assert.equal(evaluate('-500 + 200'), -300)
  assert.equal(evaluate('5 ÷ 0'), null)
  assert.equal(evaluate('5 +'), null)
  assert.equal(evaluate(''), null)
})
