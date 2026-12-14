import { useEffect, useRef, useState } from 'react'
import { MessageCircle, Send, X } from 'lucide-react'
import { supabase } from './data'
import { useT } from './ui'

type Turn = { role: 'user' | 'assistant'; content: string }
const storeKey = 'kas-asisten-chat'

// Kolom chat Asisten KAS (Claude) untuk guru dan admin sekolah. Jawaban dibuat oleh Edge Function kas-asisten.
export function AssistantChat() {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [turns, setTurns] = useState<Turn[]>(() => {
    try { return JSON.parse(sessionStorage.getItem(storeKey) ?? '[]') as Turn[] } catch { return [] }
  })
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { sessionStorage.setItem(storeKey, JSON.stringify(turns.slice(-40))) }, [turns])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [turns, busy, open])

  const errors: Record<string, string> = {
    not_configured: t('Asisten belum diaktifkan oleh owner KAS (kunci API Claude belum dipasang).', 'The assistant is not enabled yet (Claude API key missing).'),
    forbidden: t('Asisten hanya untuk guru dan admin sekolah yang sudah disetujui.', 'The assistant is only for approved teachers and school admins.'),
    busy: t('Asisten sedang sibuk. Coba lagi sebentar lagi.', 'The assistant is busy. Try again shortly.'),
    refusal: t('Asisten tidak dapat menjawab pertanyaan itu. Coba ubah pertanyaannya.', 'The assistant cannot answer that. Try rephrasing.'),
  }
  async function ask(text: string) {
    const question = text.trim()
    if (!question || busy || !supabase) return
    const next: Turn[] = [...turns, { role: 'user', content: question }]
    setTurns(next); setDraft(''); setBusy(true); setError('')
    const { data, error: fail } = await supabase.functions.invoke('kas-asisten', { body: { messages: next } })
    let code = (data as { error?: string } | null)?.error ?? ''
    if (fail && 'context' in fail && fail.context instanceof Response) {
      try { code = ((await fail.context.json()) as { error?: string }).error ?? code } catch { /* biarkan */ }
    }
    const reply = (data as { reply?: string } | null)?.reply
    if (reply) setTurns([...next, { role: 'assistant', content: reply }])
    else setError(errors[code] ?? t('Asisten gagal menjawab. Periksa koneksi lalu coba lagi.', 'The assistant could not answer. Check your connection and try again.'))
    setBusy(false)
  }
  const examples = [
    t('Bagaimana cara murid bergabung ke kelas saya?', 'How do students join my class?'),
    t('Jelaskan jurnal penyesuaian untuk perlengkapan yang terpakai.', 'Explain the adjusting entry for supplies used.'),
    t('Buatkan contoh soal jurnal perusahaan dagang.', 'Make a sample trading-company journal exercise.'),
  ]
  if (!open) return <button className="assistant-fab primary" onClick={() => setOpen(true)} aria-label={t('Buka Asisten KAS', 'Open KAS Assistant')}>
    <MessageCircle size={20}/>{t('Tanya Asisten', 'Ask Assistant')}</button>
  return <section className="assistant-panel" aria-label={t('Asisten KAS', 'KAS Assistant')}>
    <header><div><strong>{t('Asisten KAS', 'KAS Assistant')}</strong><small>{t('Didukung Claude · untuk guru', 'Powered by Claude · for teachers')}</small></div>
      <div className="assistant-actions">{turns.length > 0 && <button className="link-button" onClick={() => { setTurns([]); setError('') }}>{t('Mulai baru', 'New chat')}</button>}
        <button className="icon-button" onClick={() => setOpen(false)} aria-label={t('Tutup', 'Close')}><X size={18}/></button></div></header>
    <div className="assistant-log" aria-live="polite">
      {!turns.length && <div className="assistant-intro"><p>{t('Halo! Tanyakan materi akuntansi atau cara memakai KAS. Contoh:', 'Hi! Ask about accounting topics or how to use KAS. For example:')}</p>
        {examples.map(q => <button key={q} className="chip" onClick={() => void ask(q)}>{q}</button>)}</div>}
      {turns.map((turn, i) => <p key={i} className={`assistant-msg ${turn.role}`}>{turn.content}</p>)}
      {busy && <p className="assistant-msg assistant muted" role="status">{t('Asisten sedang menulis…', 'Assistant is typing…')}</p>}
      {error && <p className="assistant-msg error" role="alert">{error}</p>}
      <div ref={end}/>
    </div>
    <form onSubmit={e => { e.preventDefault(); void ask(draft) }}>
      <textarea value={draft} rows={2} maxLength={4000} placeholder={t('Tulis pertanyaan…', 'Type a question…')} onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask(draft) } }}/>
      <button className="primary" disabled={busy || !draft.trim()} aria-label={t('Kirim', 'Send')}><Send size={18}/></button>
    </form>
  </section>
}
