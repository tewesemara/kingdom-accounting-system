import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// joinText dari src/pdfPages.ts diuji tanpa pdf.js: anotasi tipe dibuang, fungsinya dimuat sendiri.
const source = await readFile(new URL('../src/pdfPages.ts', import.meta.url), 'utf8')
const body = source.match(/export function joinText[\s\S]*?\n}\n/)[0]
  .replace('export ', '').replace(/\(items: [^)]*\): string/, '(items)').replace(/let prev: [^=]*=/, 'let prev =').replace(/ as TextPiece/, '')
const joinText = new Function(`${body}; return joinText`)()
const piece = (str, x, y, width, extra = {}) => ({ str, transform: [10, 0, 0, 10, x, y], width, ...extra })

test('angka yang terpotong pdf.js digabung tanpa spasi', () => {
  assert.equal(joinText([piece('16.5', 100, 500, 20), piece('00.000', 120, 500, 30), piece('330.000', 200, 500, 35)]), '16.500.000 330.000')
})

test('baris baru mengikuti posisi vertikal dan tidak ada baris kosong ganda', () => {
  assert.equal(joinText([piece('Nomor : BKM12-1', 10, 700, 80, { hasEOL: true }), piece('', 0, 0, 0, { hasEOL: true }), piece('Tanggal', 10, 685, 40), piece('4 Desember', 10, 670, 50)]),
    'Nomor : BKM12-1\nTanggal\n4 Desember')
})
