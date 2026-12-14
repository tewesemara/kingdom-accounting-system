import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleHelp, Send, Sparkles, X } from 'lucide-react'
import { faq, faqCategories, type FaqItem } from './faq'
import { supabase } from './data'
import { useT } from './ui'
import { rankFaq } from './faqSearch'

const strongMatch = 0.6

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

type Msg =
  | { role: 'user'; text: string }
  | { role: 'faq'; item: FaqItem; related: FaqItem[]; question?: string }
  | { role: 'ai'; text: string }
  | { role: 'list'; text: string; items: FaqItem[] }
  | { role: 'note'; text: string; items?: FaqItem[] }

// Tombol FAQ kanan bawah: chat yang menjawab dari FAQ (src/faq.ts), dengan cadangan AI Gemini gratis (Edge Function kas-faq-ai).
export function FaqPanel({ staff }: { staff: boolean }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const items = useMemo(() => faq.filter(item => staff || item.who !== 'teacher'), [staff])
  const categories = faqCategories.filter(cat => items.some(item => item.cat === cat))
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [msgs, busy, open])

  const showItem = (item: FaqItem) => {
    const related = rankFaq(items.filter(i => i !== item), `${item.q} ${item.tags ?? ''}`).slice(0, 2).map(r => r.item)
    setMsgs(m => [...m, { role: 'user', text: item.q }, { role: 'faq', item, related }])
  }
  const showCategory = (cat: string) => setMsgs(m => [...m, { role: 'user', text: cat },
    { role: 'list', text: t(`Pertanyaan tentang ${cat}:`, `Questions about ${cat}:`), items: items.filter(i => i.cat === cat) }])

  async function askAi(question: string, suggestions: FaqItem[]) {
    setBusy(true)
    const context = items.map(i => `T: ${i.q}\nJ: ${i.a}`).join('\n\n')
    let reply = '', code = ''
    if (supabase) {
      const { data, error } = await supabase.functions.invoke('kas-faq-ai', { body: { question, context } })
      reply = (data as { reply?: string } | null)?.reply ?? ''
      code = (data as { error?: string } | null)?.error ?? ''
      if (error && 'context' in error && error.context instanceof Response) {
        try { code = ((await error.context.json()) as { error?: string }).error ?? code } catch { /* biarkan */ }
      }
    }
    if (reply) setMsgs(m => [...m, { role: 'ai', text: reply }])
    else setMsgs(m => [...m, { role: 'note', items: suggestions, text: code === 'busy'
      ? t('Kuota AI gratis sedang habis. Coba lagi nanti, atau lihat pertanyaan yang mirip:', 'The free AI quota is used up for now. Try later, or see similar questions:')
      : t('Maaf, jawabannya belum ada di FAQ. Mungkin pertanyaan ini membantu:', 'Sorry, this is not in the FAQ yet. These may help:') }])
    setBusy(false)
  }

  function ask(text: string) {
    const question = text.trim()
    if (!question || busy) return
    setDraft('')
    const ranked = rankFaq(items, question)
    const best = ranked[0]
    if (best && best.score >= strongMatch) {
      const related = ranked.slice(1, 3).filter(r => r.score >= 0.4).map(r => r.item)
      setMsgs(m => [...m, { role: 'user', text: question }, { role: 'faq', item: best.item, related, question }])
      return
    }
    setMsgs(m => [...m, { role: 'user', text: question }])
    void askAi(question, ranked.slice(0, 3).map(r => r.item))
  }

  if (!open) return <button className="assistant-fab primary" onClick={() => setOpen(true)} aria-label={t('Buka FAQ KAS', 'Open KAS FAQ')}>
    <CircleHelp size={20}/>{t('Tanya FAQ', 'Ask FAQ')}</button>
  const chips = (list: FaqItem[]) => <div className="faq-chips">{list.map(item =>
    <button key={item.q} className="chip" onClick={() => showItem(item)}>{item.q}</button>)}</div>
  return <section className="assistant-panel faq-panel" aria-label={t('FAQ KAS', 'KAS FAQ')}>
    <header><div><strong>{t('Tanya FAQ KAS', 'KAS FAQ chat')}</strong><small>{t('Jawaban dari FAQ, dibantu AI bila belum ada', 'Answers from the FAQ, with AI backup')}</small></div>
      <div className="assistant-actions">{msgs.length > 0 && <button className="link-button" onClick={() => setMsgs([])}>{t('Mulai baru', 'New chat')}</button>}
        <button className="icon-button" onClick={() => setOpen(false)} aria-label={t('Tutup', 'Close')}><X size={18}/></button></div></header>
    <div className="assistant-log" aria-live="polite">
      <div className="assistant-msg assistant"><p>{t('Halo! Ketik pertanyaan tentang KAS, misalnya "cara pengisian kembali kas kecil", atau pilih topik:',
        'Hi! Type a question about KAS, e.g. "petty cash replenishment", or pick a topic:')}</p>
        <div className="faq-chips">{categories.map(cat => <button key={cat} className="chip" onClick={() => showCategory(cat)}>{cat}</button>)}</div></div>
      {msgs.map((msg, i) => {
        if (msg.role === 'user') return <p key={i} className="assistant-msg user">{msg.text}</p>
        if (msg.role === 'faq') return <div key={i} className="assistant-msg assistant faq-answer"><strong>{msg.item.q}</strong><Answer text={msg.item.a}/>
          {msg.related.length > 0 && <><small className="muted">{t('Pertanyaan terkait:', 'Related:')}</small>{chips(msg.related)}</>}
          {msg.question && <button className="link-button faq-ai-link" disabled={busy} onClick={() => void askAi(msg.question!, [])}><Sparkles size={14}/>{t('Bukan ini? Tanya AI', 'Not it? Ask AI')}</button>}</div>
        if (msg.role === 'ai') return <div key={i} className="assistant-msg assistant faq-answer"><small className="faq-ai-tag"><Sparkles size={13}/>{t('Jawaban AI (Gemini), periksa kembali', 'AI answer (Gemini), double-check')}</small><Answer text={msg.text}/></div>
        if (msg.role === 'list') return <div key={i} className="assistant-msg assistant"><p>{msg.text}</p>{chips(msg.items)}</div>
        return <div key={i} className="assistant-msg assistant"><p>{msg.text}</p>{msg.items && chips(msg.items)}</div>
      })}
      {busy && <p className="assistant-msg assistant muted" role="status">{t('Mencari jawaban…', 'Looking for an answer…')}</p>}
      <div ref={end}/>
    </div>
    <form onSubmit={e => { e.preventDefault(); ask(draft) }}>
      <textarea value={draft} rows={2} maxLength={1000} placeholder={t('Tulis pertanyaan…', 'Type a question…')} onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(draft) } }}/>
      <button className="primary" disabled={busy || !draft.trim()} aria-label={t('Kirim', 'Send')}><Send size={18}/></button>
    </form>
  </section>
}
