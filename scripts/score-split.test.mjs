import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Modul TypeScript sederhana: anotasi tipe dibuang lalu dimuat sebagai ESM.
const source = (await readFile(new URL('../src/scoreSplit.ts', import.meta.url), 'utf8'))
  .replace(/\(weights: number\[\], total: number, mode: 'weight' \| 'equal'\): string\[\]/, '(weights, total, mode)').replace(/ as const/g, '')
const dir = await mkdtemp(join(tmpdir(), 'split-'))
await writeFile(join(dir, 'split.mjs'), source)
const { splitScore } = await import(join(dir, 'split.mjs'))
const sum = list => Math.round(list.reduce((a, b) => a + Number(b), 0) * 100) / 100

test('weighted split keeps ratios and sums exactly to the total', () => {
  const out = splitScore([10, 10, 10, 5, 5, 20, 20, 20, 20, 10], 100, 'weight')
  assert.equal(sum(out), 100)
  assert.deepEqual(out.slice(0, 4), ['7.69', '7.69', '7.69', '3.85'])
})
test('equal split and remainders', () => {
  assert.deepEqual(splitScore([10, 5, 20], 100, 'equal'), ['33.34', '33.33', '33.33'])
  assert.deepEqual(splitScore([1, 1, 1, 1], 100, 'equal'), ['25', '25', '25', '25'])
  assert.equal(sum(splitScore([3, 7, 0], 50, 'weight')), 50)
})
