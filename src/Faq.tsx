import { useEffect, useMemo, useRef, useState } from 'react'
import { Send, Sparkles, X } from 'lucide-react'
import { faq, faqCategories, type FaqItem } from './faq'
import { supabase } from './data'
import { useT } from './ui'
import { rankFaq } from './faqSearch'

const strongMatch = 0.6

// Kepala robot untuk tombol Asisten KAS.
function RobotIcon() {
  return <svg viewBox="0 0 64 64" width="24" height="24" aria-hidden="true">
    <defs>
      <linearGradient id="kasRobotHead" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f4fbff"/><stop offset="1" stopColor="#b9dcf5"/></linearGradient>
      <linearGradient id="kasRobotFace" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1d3f75"/><stop offset="1" stopColor="#0d2148"/></linearGradient>
    </defs>
    <line x1="32" y1="9" x2="32" y2="15" stroke="#9fd3f5" strokeWidth="2.5" strokeLinecap="round"/>
    <circle cx="32" cy="7.5" r="3.2" fill="#7fe3ff"/>
    <rect x="5" y="27" width="6" height="14" rx="3" fill="#8cc8ef"/>
    <rect x="53" y="27" width="6" height="14" rx="3" fill="#8cc8ef"/>
    <rect x="9" y="14" width="46" height="40" rx="15" fill="url(#kasRobotHead)"/>
    <rect x="15" y="22" width="34" height="25" rx="10" fill="url(#kasRobotFace)"/>
    <ellipse cx="25" cy="32" rx="3.6" ry="4.2" fill="#6ff0ff"/>
    <ellipse cx="39" cy="32" rx="3.6" ry="4.2" fill="#6ff0ff"/>
    <path d="M26.5 39.5q5.5 4 11 0" stroke="#6ff0ff" strokeWidth="2.4" fill="none" strokeLinecap="round"/>
  </svg>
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


// Versi HP: tombol Asisten KAS bulat yang bisa digeser, lalu menempel ke tepi kiri atau kanan. Letaknya diingat di perangkat ini.
const mobileQuery = '(max-width: 780px)'
const posKey = 'kas-asisten-pos'
const fabSize = 56, edge = 10

type FabPos = { side: 'left' | 'right'; y: number }

function readPos(): FabPos | null {
  try {
    const v = JSON.parse(localStorage.getItem(posKey) ?? 'null') as FabPos | null
    return v && (v.side === 'left' || v.side === 'right') && typeof v.y === 'number' ? v : null
  } catch { return null }
}

function useMobile() {
  const [mobile, setMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia(mobileQuery).matches)
  useEffect(() => {
    const mq = window.matchMedia(mobileQuery)
    const on = () => setMobile(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return mobile
}

function useDraggableFab(enabled: boolean, onTap: () => void) {
  const [pos, setPos] = useState<FabPos | null>(() => readPos())
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null)
  const start = useRef<{ px: number; py: number; x: number; y: number; moved: boolean } | null>(null)
  const [, force] = useState(0)
  useEffect(() => {
    if (!enabled) return
    const on = () => force(n => n + 1)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [enabled])
  const clampY = (y: number) => Math.min(Math.max(y, edge + 60), window.innerHeight - fabSize - edge)
  const rest = () => {
    const p = pos ?? { side: 'right' as const, y: 1 }
    const y = clampY(p.y * window.innerHeight)
    return { x: p.side === 'left' ? edge : window.innerWidth - fabSize - edge, y }
  }
  if (!enabled) return { style: undefined, handlers: { onClick: onTap }, dragging: false }
  const at = drag ?? rest()
  const handlers = {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      const r = rest()
      start.current = { px: e.clientX, py: e.clientY, x: r.x, y: r.y, moved: false }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove: (e: React.PointerEvent<HTMLButtonElement>) => {
      const s = start.current
      if (!s) return
      const dx = e.clientX - s.px, dy = e.clientY - s.py
      if (!s.moved && Math.hypot(dx, dy) < 8) return
      s.moved = true
      setDrag({
        x: Math.min(Math.max(s.x + dx, edge), window.innerWidth - fabSize - edge),
        y: Math.min(Math.max(s.y + dy, edge), window.innerHeight - fabSize - edge),
      })
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      const s = start.current
      start.current = null
      if (!s?.moved) { onTap(); return }
      const x = drag?.x ?? s.x, y = drag?.y ?? s.y
      const next: FabPos = { side: x + fabSize / 2 < window.innerWidth / 2 ? 'left' : 'right', y: clampY(y) / window.innerHeight }
      setPos(next)
      setDrag(null)
      try { localStorage.setItem(posKey, JSON.stringify(next)) } catch { /* biarkan */ }
      e.preventDefault()
    },
    onPointerCancel: () => { start.current = null; setDrag(null) },
    onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onTap() } },
  }
  return { style: { left: at.x, top: at.y, right: 'auto', bottom: 'auto' } as React.CSSProperties, handlers, dragging: !!drag }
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
  const mobile = useMobile()
  const fab = useDraggableFab(mobile, () => setOpen(true))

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

  if (!open) return <div className={`kas-fab-wrap${mobile ? ' kas-fab-mobile' : ''}${fab.dragging ? ' dragging' : ''}`} style={fab.style}>
    <button className="kas-fab" {...fab.handlers} aria-label={t('Buka Asisten KAS', 'Open KAS Assistant')}
      title={mobile ? t('Ketuk untuk membuka, tahan dan geser untuk memindahkan', 'Tap to open, hold and drag to move') : undefined}>
      <span className="kas-fab-avatar"><RobotIcon/></span>
      <span className="kas-fab-text"><strong>Asisten KAS</strong><small>Tanya Pak Tewe</small></span>
    </button>
  </div>
  const chips = (list: FaqItem[]) => <div className="faq-chips">{list.map(item =>
    <button key={item.q} className="chip" onClick={() => showItem(item)}>{item.q}</button>)}</div>
  return <section className="assistant-panel faq-panel" aria-label={t('FAQ KAS', 'KAS FAQ')}>
    <header><div><strong>{t('🤖 Asisten KAS', '🤖 KAS Assistant')}</strong><small>Tanya Pak Tewe</small></div>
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
