import test from 'node:test'
import assert from 'node:assert/strict'
import { faq, faqCategories } from '../src/faq.ts'
import { rankFaq } from '../src/faqSearch.ts'

test('setiap FAQ punya kategori yang terdaftar dan pertanyaan unik', () => {
  for (const item of faq) assert.ok(faqCategories.includes(item.cat), item.q)
  assert.equal(new Set(faq.map(item => item.q)).size, faq.length)
})

test('pertanyaan umum dijawab dari FAQ yang tepat', () => {
  const cases = [
    ['cara pengisian kembali kas kecil', /kas kecil/i],
    ['bagaimana murid gabung kelas', /bergabung ke kelas/i],
    ['akun manufaktur apa saja', /manufaktur/i],
    ['salah input jurnal', /salah posting/i],
    ['cara hitung bop', /tarif BOP/i],
    ['lupa kata sandi', /lupa kata sandi/i],
    ['cara membatalkan bukti transaksi', /membatalkan bukti/i],
    ['beda mode jurnal dan mode transaksi', /Mode Transaksi/i],
    ['impor soal dari pdf', /mengimpor soal/i],
  ]
  for (const [query, expected] of cases) {
    const [best] = rankFaq(faq, query)
    assert.ok(best && best.score >= 0.6, query)
    assert.match(best.item.q, expected, query)
  }
})

test('pertanyaan di luar FAQ tidak dianggap cocok (diteruskan ke AI)', () => {
  const [best] = rankFaq(faq, 'bagaimana cuaca di bali hari ini')
  assert.ok(!best || best.score < 0.6)
})
