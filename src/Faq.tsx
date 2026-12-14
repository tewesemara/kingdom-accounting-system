import { useMemo, useState } from 'react'
import { CircleHelp, Search, X } from 'lucide-react'
import { faq, faqCategories, type FaqItem } from './faq'
import { useT } from './ui'

const fold = (text: string) => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

// Cocok bila semua kata pencarian ada di pertanyaan, jawaban, atau kata kunci.
export function searchFaq(items: FaqItem[], query: string, category: string) {
  const words = fold(query).split(/\s+/).filter(Boolean)
  const phrase = words.join(' ')
  const score = (item: FaqItem) => {
    const head = fold(`${item.q} ${item.tags ?? ''}`)
    return (phrase && head.includes(phrase) ? 10 : 0) + words.filter(word => head.includes(word)).length
  }
  return items.filter(item => (!category || item.cat === category) &&
    words.every(word => fold(`${item.q} ${item.a} ${item.tags ?? ''} ${item.cat}`).includes(word)))
    .map((item, i) => ({ item, i, s: score(item) })).sort((a, b) => b.s - a.s || a.i - b.i).map(r => r.item)
}

function Answer({ text }: { text: string }) {
  return <>{text.split('\n\n').map((block, i) => {
    const lines = block.split('\n')
    const list = lines.filter(line => line.startsWith('- '))
    const intro = lines.filter(line => !line.startsWith('- '))
    return <div key={i}>
      {intro.length > 0 && <p>{intro.join(' ')}</p>}
      {list.length > 0 && <ul>{list.map(line => <li key={line}>{line.slice(2)}</li>)}</ul>}
    </div>
  })}</>
}

// Tombol FAQ kanan bawah: tanya jawab seputar KAS yang bisa dicari. Isi ada di src/faq.ts.
export function FaqPanel({ staff }: { staff: boolean }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const items = useMemo(() => faq.filter(item => staff || item.who !== 'teacher'), [staff])
  const categories = faqCategories.filter(cat => items.some(item => item.cat === cat))
  const results = searchFaq(items, query, category)
  if (!open) return <button className="assistant-fab primary" onClick={() => setOpen(true)} aria-label={t('Buka FAQ KAS', 'Open KAS FAQ')}>
    <CircleHelp size={20}/>FAQ</button>
  return <section className="assistant-panel faq-panel" aria-label={t('FAQ KAS', 'KAS FAQ')}>
    <header><div><strong>{t('FAQ KAS', 'KAS FAQ')}</strong><small>{t('Tanya jawab seputar aplikasi KAS', 'Questions about the KAS app')}</small></div>
      <button className="icon-button" onClick={() => setOpen(false)} aria-label={t('Tutup', 'Close')}><X size={18}/></button></header>
    <div className="faq-tools">
      <label className="faq-search"><Search size={16} aria-hidden="true"/>
        <input type="search" value={query} autoFocus placeholder={t('Cari, misalnya: kas kecil', 'Search, e.g. petty cash')}
          aria-label={t('Cari FAQ', 'Search FAQ')} onChange={e => setQuery(e.target.value)}/></label>
      <div className="faq-cats">
        <button className={category ? 'chip' : 'chip active'} onClick={() => setCategory('')}>{t('Semua', 'All')}</button>
        {categories.map(cat => <button key={cat} className={category === cat ? 'chip active' : 'chip'} onClick={() => setCategory(category === cat ? '' : cat)}>{cat}</button>)}
      </div>
    </div>
    <div className="faq-list" aria-live="polite">
      {results.map(item => <details key={item.q}>
        <summary>{item.q}</summary>
        <div className="faq-answer"><Answer text={item.a}/></div>
      </details>)}
      {!results.length && <p className="muted">{t('Belum ada jawaban untuk pencarian ini. Coba kata lain, atau buka menu Kelas › Panduan.',
        'No answer for this search yet. Try other words, or open Classroom › Guide.')}</p>}
    </div>
  </section>
}
