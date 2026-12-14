import type { FaqItem } from "./faq.ts"

export const fold = (text: string) => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9-]+/g, ' ')
// Kata tanya dan kata sambung yang tidak membantu pencarian.
const stopwords = new Set(('apa apakah bagaimana gimana gmn cara caranya bisa bisakah yang di ke dari dan atau untuk utk saya aku kami kita ' +
  'ini itu dengan dgn mengapa kenapa kok ada adalah jika kalau kalo kapan mana dimana tolong mohon jelaskan pak bu ya tidak tak ' +
  'harus perlu mau ingin sudah belum akan sih dong deh nya pada oleh agar supaya juga lagi saja aja berapa saja the how what').split(' '))

// Bentuk dasar sederhana: buang awalan/akhiran umum agar "mencatat" cocok dengan "catat".
function stems(word: string) {
  const out = new Set([word])
  let w = word.replace(/(nya|kan|lah|an|i)$/, '')
  if (w.length >= 4) out.add(w)
  w = w.replace(/^(meng|meny|mem|men|me|peng|pem|pen|pe|ber|be|ter|di|ke|se)/, '')
  if (w.length >= 4) out.add(w)
  return [...out]
}

export function keywords(query: string) {
  return fold(query).split(/\s+/).filter(word => word.length > 1 && !stopwords.has(word))
}

// Skor 0..1. Kata yang muncul di judul pertanyaan bernilai 2,5, di kata kunci/kategori 2, di jawaban 1.
// Kata yang jarang muncul di FAQ (mis. "imprest") diberi bobot lebih besar daripada kata umum (mis. "jurnal").
export function rankFaq(items: FaqItem[], query: string) {
  const words = keywords(query)
  if (!words.length) return []
  const phrase = words.join(' ')
  const docs = items.map(item => ({ q: fold(item.q), head: fold(`${item.tags ?? ''} ${item.cat}`), body: fold(item.a) }))
  const forms = words.map(stems)
  const weights = forms.map(f => {
    const df = docs.filter(d => f.some(x => d.q.includes(x) || d.head.includes(x) || d.body.includes(x))).length
    return Math.log((items.length + 1) / (df + 0.5))
  })
  const total = weights.reduce((sum, w) => sum + 2.5 * Math.max(w, 0.1), 0)
  return items.map((item, index) => {
    const d = docs[index]
    let points = 0
    forms.forEach((f, i) => {
      const hit = f.some(x => d.q.includes(x)) ? 2.5 : f.some(x => d.head.includes(x)) ? 2 : f.some(x => d.body.includes(x)) ? 1 : 0
      points += hit * Math.max(weights[i], 0.1)
    })
    const bonus = words.length > 1 && `${d.q} ${d.head}`.includes(phrase) ? 0.2 : 0
    return { item, index, score: Math.min(1, points / total + bonus) }
  }).filter(r => r.score > 0).sort((a, b) => b.score - a.score || a.index - b.index)
}
