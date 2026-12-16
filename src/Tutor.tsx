import { useEffect, useRef, useState } from 'react'
import { Bot, FileUp, Send, Trash2 } from 'lucide-react'
import { supabase } from './data'
import { readDocxText } from './questionImport'
import { Field, Notice, errorText, useT } from './ui'

// Tanya guru AI untuk satu mata pelajaran di satu kelas.
// Murid: kolom tanya-jawab; AI (Edge Function kas-guru-ai) menjawab hanya dari materi guru.
// Guru, admin sekolah, owner: nyalakan/matikan, batas harian, materi ajar, coba sendiri, dan baca semua tanya-jawab murid.
type Setting = { enabled: boolean; daily_limit: number }
type Material = { id: string; title: string; content: string; created_at: string }
type Message = { id: string; student_id: string; question: string; answer: string | null; status: string; created_at: string }
type Pupil = { user_id: string; name: string }

// Awal hari ini di Waktu Indonesia Tengah (UTC+8), sama dengan batas harian di database.
const dayStart = () => { const day = 86400_000, shift = 8 * 3600_000; return new Date(Math.floor((Date.now() + shift) / day) * day - shift).toISOString() }
const when = (iso: string) => new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export function TutorPanel({ classId, subject, staff, pupils }: { classId: string; subject: string; staff: boolean; pupils: Pupil[] }) {
  const db = supabase!
  const t = useT()
  const [setting, setSetting] = useState<Setting | null>(null)
  const [materials, setMaterials] = useState<Material[] | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [usedToday, setUsedToday] = useState(0)
  const [me, setMe] = useState('')
  const [version, setVersion] = useState(0)
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    let live = true
    void (async () => {
      const uid = (await db.auth.getUser()).data.user?.id ?? ''
      const [s, m, q, today] = await Promise.all([
        db.from('tutor_subjects').select('enabled,daily_limit').eq('class_id', classId).eq('subject', subject).maybeSingle(),
        db.from('tutor_materials').select('id,title,content,created_at').eq('class_id', classId).eq('subject', subject).order('created_at'),
        db.from('tutor_messages').select('id,student_id,question,answer,status,created_at').eq('class_id', classId).eq('subject', subject)
          .neq('status', 'failed').order('created_at', { ascending: false }).limit(300),
        db.from('tutor_messages').select('id', { count: 'exact', head: true }).eq('class_id', classId).eq('subject', subject)
          .eq('student_id', uid).neq('status', 'failed').gte('created_at', dayStart()),
      ])
      if (!live) return
      // Tabel belum ada (fitur belum dipasang di database): sembunyikan panel.
      if (m.error) { setMissing(true); return }
      setMe(uid)
      setSetting((s.data as Setting | null) ?? { enabled: false, daily_limit: 20 })
      setMaterials((m.data ?? []) as Material[])
      setMessages(((q.data ?? []) as Message[]))
      setUsedToday(today.count ?? 0)
    })()
    return () => { live = false }
  }, [db, classId, subject, version])
  if (missing || !setting || !materials) return null
  const reload = () => setVersion(v => v + 1)
  if (!staff) {
    if (!setting.enabled) return null
    return <section className="panel tutor">
      <h3><Bot size={18} aria-hidden="true"/> {t('Tanya guru AI', 'Ask the AI teacher')}</h3>
      {materials.length === 0
        ? <p className="muted">{t('Gurumu belum menambahkan materi untuk mata pelajaran ini.', 'Your teacher has not added material for this subject yet.')}</p>
        : <TutorChat classId={classId} subject={subject} history={messages.filter(m => m.student_id === me).reverse()}
            remaining={Math.max(setting.daily_limit - usedToday, 0)} onAsked={reload}/>}
    </section>
  }
  return <StaffTutor classId={classId} subject={subject} setting={setting} materials={materials} messages={messages} pupils={pupils} me={me}
    usedToday={usedToday} onChange={reload}/>
}

function TutorChat({ classId, subject, history, remaining, onAsked, trial = false }: {
  classId: string; subject: string; history: Message[]; remaining: number; onAsked: () => void; trial?: boolean
}) {
  const db = supabase!
  const t = useT()
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState('')
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }) }, [history.length, busy])
  const errors: Record<string, string> = {
    tutor_off: t('Guru AI belum dinyalakan gurumu untuk mata pelajaran ini.', 'The AI teacher is not turned on for this subject.'),
    no_material: t('Gurumu belum menambahkan materi.', 'Your teacher has not added material yet.'),
    exam_active: t('Guru AI tidak bisa dipakai selama kamu mengerjakan ujian. Selesaikan ujianmu dulu.', 'The AI teacher is off while you are taking an exam.'),
    daily_limit: t('Jatah pertanyaan hari ini sudah habis. Coba lagi besok, atau tanyakan langsung ke gurumu.', "Today's question limit is used up. Try again tomorrow."),
    busy: t('Guru AI sedang sibuk. Tunggu beberapa detik lalu coba lagi.', 'The AI teacher is busy. Wait a few seconds and try again.'),
    not_configured: t('Guru AI belum diaktifkan oleh owner KAS.', 'The AI teacher is not enabled yet.'),
  }
  async function ask() {
    const question = draft.trim()
    if (!question || busy) return
    setBusy(true); setError(''); setPending(question); setDraft('')
    const { data, error: fail } = await db.functions.invoke('kas-guru-ai', { body: { class_id: classId, subject, question } })
    let code = (data as { error?: string } | null)?.error ?? ''
    if (fail && 'context' in fail && fail.context instanceof Response) {
      try { code = ((await fail.context.json()) as { error?: string }).error ?? code } catch { /* biarkan */ }
    }
    setBusy(false); setPending('')
    if ((data as { answer?: string } | null)?.answer) { onAsked(); return }
    setDraft(question)
    setError(errors[code] ?? t('Guru AI gagal menjawab. Periksa koneksi lalu coba lagi.', 'The AI teacher could not answer. Try again.'))
  }
  return <div className="tutor-chat">
    <p className="muted">{trial
      ? t('Uji coba guru: pertanyaan Anda tercatat seperti pertanyaan murid.', 'Teacher trial: your questions are logged like student questions.')
      : t('Guru AI menjawab dari materi gurumu. Gurumu bisa membaca semua pertanyaanmu, dan soal tugas atau ujian tidak akan dijawab.',
        "The AI teacher answers from your teacher's material. Your teacher can read all your questions; assignment and exam questions are not answered.")}</p>
    <div className="assistant-log tutor-log" aria-live="polite">
      {history.length === 0 && !pending && <p className="muted">{t('Belum ada pertanyaan. Tanyakan bagian materi yang belum kamu pahami.', 'No questions yet. Ask about the part you do not understand.')}</p>}
      {history.map(m => <div key={m.id} className="tutor-turn">
        <p className="assistant-msg user">{m.question}</p>
        <p className="assistant-msg assistant">{m.answer ?? t('(belum dijawab)', '(not answered)')}</p>
      </div>)}
      {pending && <p className="assistant-msg user">{pending}</p>}
      {busy && <p className="assistant-msg assistant muted" role="status">{t('Guru AI sedang menulis…', 'The AI teacher is typing…')}</p>}
      {error && <p className="assistant-msg error" role="alert">{error}</p>}
      <div ref={end}/>
    </div>
    <form className="tutor-form" onSubmit={e => { e.preventDefault(); void ask() }}>
      <textarea value={draft} rows={2} maxLength={1000} disabled={remaining <= 0} placeholder={remaining > 0 ? t('Tulis pertanyaanmu…', 'Type your question…') : t('Jatah hari ini habis', "Today's limit is used up")}
        aria-label={t('Pertanyaan', 'Question')} onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask() } }}/>
      <button className="primary" disabled={busy || !draft.trim() || remaining <= 0} aria-label={t('Kirim', 'Send')}><Send size={18}/></button>
    </form>
    <p className="muted tutor-left">{t(`Sisa pertanyaan hari ini: ${remaining}`, `Questions left today: ${remaining}`)}</p>
  </div>
}

function StaffTutor({ classId, subject, setting, materials, messages, pupils, me, usedToday, onChange }: {
  classId: string; subject: string; setting: Setting; materials: Material[]; messages: Message[]; pupils: Pupil[]; me: string
  usedToday: number; onChange: () => void
}) {
  const db = supabase!
  const t = useT()
  const [limit, setLimit] = useState(String(setting.daily_limit))
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState({ title: '', text: '' })
  const [who, setWho] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const nameOf = (id: string) => pupils.find(p => p.user_id === id)?.name ?? (id === me ? t('Anda (uji coba)', 'You (trial)') : t('Guru (uji coba)', 'Teacher (trial)'))
  const fromPupils = messages.filter(m => m.student_id !== me && pupils.some(p => p.user_id === m.student_id))
  const shown = messages.filter(m => !who || m.student_id === who)
  const run = async (work: () => Promise<string>) => {
    setBusy(true); setNote(null)
    try { setNote({ text: await work(), error: false }); onChange() }
    catch (e) { setNote({ text: errorText(t, e instanceof Error ? e.message : String(e)), error: true }) }
    setBusy(false)
  }
  const save = (on: boolean) => run(async () => {
    const perDay = Math.round(Number(limit))
    if (!(perDay >= 1 && perDay <= 100)) throw new Error(t('Batas harian harus 1 sampai 100.', 'Daily limit must be 1 to 100.'))
    const r = await db.rpc('kas_tutor_set', { classroom: classId, subject_name: subject, turn_on: on, per_day: perDay })
    if (r.error) throw new Error(r.error.message)
    return on ? t('Guru AI menyala untuk murid kelas ini.', 'The AI teacher is on for this class.') : t('Guru AI dimatikan untuk murid.', 'The AI teacher is off for students.')
  })
  const readFile = async (file: File) => {
    setNote(null)
    const name = file.name.toLowerCase()
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error(t('Berkas lebih dari 25 MB.', 'File is larger than 25 MB.'))
      let text = ''
      if (name.endsWith('.pdf') || file.type === 'application/pdf') {
        const { pdfText } = await import('./pdfPages')
        text = await pdfText(file)
        if (text.replace(/\s/g, '').length < 200) throw new Error(t('PDF ini sepertinya hasil scan (berupa gambar), jadi teksnya tidak terbaca. Salin teks materinya lalu tempel di kotak bawah.',
          'This PDF looks scanned, so its text cannot be read. Paste the text below instead.'))
      } else if (name.endsWith('.docx')) text = readDocxText(new Uint8Array(await file.arrayBuffer()))
      else if (name.endsWith('.txt') || name.endsWith('.md')) text = await file.text()
      else throw new Error(t('Pakai PDF, Word (.docx), atau teks (.txt).', 'Use PDF, Word (.docx) or text (.txt).'))
      const clean = text.replace(/\n{3,}/g, '\n\n').trim()
      setDraft({ title: draft.title || file.name.replace(/\.[^.]+$/, '').slice(0, 120), text: clean.slice(0, 60000) })
      if (clean.length > 60000) setNote({ text: t('Materi lebih dari 60.000 huruf, jadi hanya bagian awalnya yang disimpan. Pecah jadi beberapa materi bila perlu.',
        'Material is over 60,000 characters; only the start is kept.'), error: true })
    } catch (e) { setNote({ text: e instanceof Error ? e.message : String(e), error: true }) }
  }
  const addMaterial = () => run(async () => {
    const r = await db.rpc('kas_tutor_material_add', { classroom: classId, subject_name: subject, material_title: draft.title.trim(), material_text: draft.text.trim() })
    if (r.error) throw new Error(r.error.message.includes('too_many') ? t('Paling banyak 10 materi per mata pelajaran.', 'At most 10 materials per subject.')
      : r.error.message.includes('invalid_input') ? t('Isi judul, dan materi minimal 40 huruf.', 'Fill in a title and at least 40 characters.') : r.error.message)
    setDraft({ title: '', text: '' })
    return t('Materi disimpan.', 'Material saved.')
  })
  const remove = (m: Material) => {
    if (!window.confirm(t(`Hapus materi "${m.title}"? Guru AI tidak akan memakainya lagi.`, `Delete material "${m.title}"?`))) return
    void run(async () => {
      const r = await db.rpc('kas_tutor_material_remove', { material: m.id })
      if (r.error) throw new Error(r.error.message)
      return t('Materi dihapus.', 'Material deleted.')
    })
  }
  return <details className="panel tutor" open={setting.enabled || undefined}>
    <summary><Bot size={18} aria-hidden="true"/> <strong>{t('Tanya guru AI', 'Ask the AI teacher')}</strong>
      <span className="tutor-state" data-on={setting.enabled || undefined}>{setting.enabled ? t('menyala', 'on') : t('mati', 'off')}</span>
      <span className="muted">{materials.length} {t('materi', 'materials')} · {fromPupils.length} {t('pertanyaan murid', 'student questions')}</span></summary>
    <div className="stack">
      <p className="muted">{t('Murid bertanya tentang mata pelajaran ini dan AI menjawab hanya dari materi di bawah. Soal tugas yang sedang berjalan tidak dijawab, dan guru AI mati selama murid mengerjakan ujian.',
        'Students ask about this subject and the AI answers only from the material below. Running assignment questions are not answered, and it is off during exams.')}</p>
      <div className="tutor-switch">
        <Field label={t('Pertanyaan per murid per hari', 'Questions per student per day')}>
          <input type="number" min={1} max={100} value={limit} onChange={e => setLimit(e.target.value)}/></Field>
        {setting.enabled
          ? <><button className="secondary" disabled={busy} onClick={() => void save(true)}>{t('Simpan batas', 'Save limit')}</button>
              <button className="secondary" disabled={busy} onClick={() => void save(false)}>{t('Matikan untuk murid', 'Turn off for students')}</button></>
          : <button className="primary" disabled={busy || materials.length === 0} onClick={() => void save(true)}>{t('Nyalakan untuk murid', 'Turn on for students')}</button>}
      </div>
      {!setting.enabled && materials.length === 0 && <p className="muted">{t('Tambahkan materi dulu sebelum menyalakannya.', 'Add material before turning it on.')}</p>}

      <h4>{t('Materi ajar', 'Teaching material')}</h4>
      {materials.length > 0 && <ul className="tutor-materials">{materials.map(m => <li key={m.id}>
        <span><strong>{m.title}</strong> <span className="muted">{m.content.length.toLocaleString('id-ID')} {t('huruf', 'chars')}</span></span>
        <button className="link-button" disabled={busy} onClick={() => remove(m)} aria-label={t(`Hapus ${m.title}`, `Delete ${m.title}`)}><Trash2 size={15}/>{t('Hapus', 'Delete')}</button></li>)}</ul>}
      {materials.length < 10 && <div className="tutor-add">
        <div className="badges">
          <button type="button" className="secondary" onClick={() => fileInput.current?.click()}><FileUp size={16}/>{t('Ambil dari berkas (PDF, Word, TXT)', 'From a file (PDF, Word, TXT)')}</button>
          <input ref={fileInput} type="file" hidden accept=".pdf,application/pdf,.docx,.txt,.md" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void readFile(f) }}/>
        </div>
        <Field label={t('Judul materi', 'Material title')}><input maxLength={120} value={draft.title} placeholder={t('Bab 1 Teks eksposisi', 'Chapter 1')}
          onChange={e => setDraft(d => ({ ...d, title: e.target.value }))}/></Field>
        <Field label={t('Isi materi (bisa ditempel)', 'Material text (you can paste)')}><textarea rows={6} maxLength={60000} value={draft.text}
          onChange={e => setDraft(d => ({ ...d, text: e.target.value }))}/></Field>
        <button className="primary" disabled={busy || !draft.title.trim() || draft.text.trim().length < 40} onClick={() => void addMaterial()}>{t('Simpan materi', 'Save material')}</button>
      </div>}
      {note && <Notice error={note.error}>{note.text}</Notice>}

      {materials.length > 0 && <details className="tutor-trial"><summary>{t('Coba tanya sebagai guru', 'Try it as the teacher')}</summary>
        <TutorChat classId={classId} subject={subject} trial history={messages.filter(m => m.student_id === me).reverse()}
          remaining={Math.max(setting.daily_limit - usedToday, 0)} onAsked={onChange}/></details>}

      <h4>{t('Tanya-jawab murid', 'Student questions')}</h4>
      {messages.length === 0 ? <p className="muted">{t('Belum ada pertanyaan.', 'No questions yet.')}</p> : <>
        <select value={who} onChange={e => setWho(e.target.value)} aria-label={t('Saring murid', 'Filter by student')}>
          <option value="">{t('Semua murid', 'All students')}</option>
          {[...new Set(messages.map(m => m.student_id))].map(id => <option key={id} value={id}>{nameOf(id)}</option>)}
        </select>
        <div className="tutor-log-list">{shown.map(m => <details key={m.id} className="tutor-qa">
          <summary><span className="tutor-who">{nameOf(m.student_id)}</span> <span className="muted">{when(m.created_at)}</span>
            <span className="tutor-q">{m.question}</span></summary>
          <p className="tutor-a">{m.answer ?? t('(belum dijawab)', '(not answered)')}</p></details>)}</div>
      </>}
    </div>
  </details>
}
