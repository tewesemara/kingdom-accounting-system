import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { Download, Printer, Shuffle, ArrowDownAZ, Eraser, Save } from 'lucide-react'
import { supabase, type Classroom } from './data'
import { workbook, download } from './excel'
import { Field, Notice, errorText, useT } from './ui'
import { BookLinks } from './StudentBooks'
import type { TreeBook } from './PracticeMenu'

// Halaman Daftar murid: pemantauan per kelas + denah meja (guru mengatur, murid hanya melihat).
type Student = {
  user_id: string; name: string; me: boolean; seat_row: number | null; seat_col: number | null
  nis: string | null; email: string | null; last_sign_in: string | null
  submitted: number | null; average: number | null; journals: number | null
}
type Roster = { can_edit: boolean; assignments: number | null; seat_rows: number; seat_cols: number; desk_size: number; saved: boolean; students: Student[] }
type Seats = Record<string, string> // "baris:kolom" -> user_id

const key = (r: number, c: number) => `${r}:${c}`
const rowLetter = (r: number) => String.fromCharCode(64 + r)
export const seatLabel = (r: number | null, c: number | null) => r && c ? `${rowLetter(r)}${c}` : '—'

export function seatsFrom(students: Student[], rows: number, cols: number): Seats {
  const seats: Seats = {}
  for (const s of students) if (s.seat_row && s.seat_col && s.seat_row <= rows && s.seat_col <= cols) seats[key(s.seat_row, s.seat_col)] = s.user_id
  return seats
}
// Isi meja kosong baris demi baris dari depan, mengikuti urutan murid yang diberikan.
export function fillSeats(order: string[], rows: number, cols: number): Seats {
  const seats: Seats = {}
  let i = 0
  for (let r = 1; r <= rows; r++) for (let c = 1; c <= cols; c++) if (i < order.length) seats[key(r, c)] = order[i++]
  return seats
}

function ago(iso: string | null, t: (id: string, en: string) => string) {
  if (!iso) return t('Belum pernah', 'Never')
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000)
  if (days <= 0) return t('Hari ini', 'Today')
  if (days === 1) return t('Kemarin', 'Yesterday')
  if (days < 30) return t(`${days} hari lalu`, `${days} days ago`)
  return new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function ClassRoster({ classes, books = [] }: { classes: Classroom[]; books?: TreeBook[] }) {
  const t = useT()
  const db = supabase!
  const [classId, setClassId] = useState(classes[0]?.id ?? '')
  const [data, setData] = useState<Roster | null>(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<'list' | 'seats'>('list')
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState(5)
  const [cols, setCols] = useState(6)
  const [desk, setDesk] = useState(2)
  const [seats, setSeats] = useState<Seats>({})
  const [picked, setPicked] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const tRef = useRef(t)
  tRef.current = t

  const load = useCallback(async () => {
    if (!classId) return
    setError(''); setMessage('')
    const r = await db.rpc('kas_class_roster', { classroom: classId })
    if (r.error) { setError(errorText(tRef.current, r.error.message)); setData(null); return }
    const d = r.data as Roster
    setData(d); setRows(d.seat_rows); setCols(d.seat_cols); setDesk(d.desk_size)
    setSeats(seatsFrom(d.students, d.seat_rows, d.seat_cols)); setDirty(false); setPicked(null)
    if (!d.can_edit) setTab('seats')
  }, [db, classId])
  useEffect(() => { void load() }, [load])

  const byId = useMemo(() => new Map((data?.students ?? []).map(s => [s.user_id, s])), [data])
  const seatOf = useMemo(() => {
    const m = new Map<string, [number, number]>()
    for (const [k, id] of Object.entries(seats)) { const [r, c] = k.split(':').map(Number); m.set(id, [r, c]) }
    return m
  }, [seats])
  const unseated = (data?.students ?? []).filter(s => !seatOf.has(s.user_id))

  // Denah tersimpan otomatis (permintaan Tewe 19 Des 2026): perubahan guru dikirim ~0,8 detik setelah berhenti mengubah,
  // dan perubahan yang tertunda tetap dikirim saat pindah kelas atau meninggalkan halaman.
  const pending = useRef<{ classroom: string; rows: number; cols: number; desk: number; seats: Seats; version: number } | null>(null)
  const version = useRef(0)
  const flush = useCallback(async () => {
    const job = pending.current
    if (!job) return
    pending.current = null
    setSaving(true); setError('')
    const list = Object.entries(job.seats).map(([k, user_id]) => { const [seat_row, seat_col] = k.split(':').map(Number); return { user_id, seat_row, seat_col } })
    const r = await db.rpc('kas_seats_save', { classroom: job.classroom, rows_count: job.rows, cols_count: job.cols, desk: job.desk, seats: list })
    setSaving(false)
    if (r.error) { setError(errorText(tRef.current, r.error.message)); return }
    if (job.version === version.current) { setDirty(false); setMessage(tRef.current('Denah tersimpan otomatis.', 'Seating plan saved automatically.')) }
  }, [db])
  useEffect(() => {
    if (!dirty || !data?.can_edit) return
    pending.current = { classroom: classId, rows, cols, desk, seats, version: version.current }
    const timer = window.setTimeout(() => { void flush() }, 800)
    return () => window.clearTimeout(timer)
  }, [dirty, data, classId, rows, cols, desk, seats, flush])
  useEffect(() => () => { void flush() }, [classId, flush])
  useEffect(() => {
    const leave = () => { void flush() }
    window.addEventListener('pagehide', leave)
    return () => window.removeEventListener('pagehide', leave)
  }, [flush])

  if (!classes.length) return <section className="panel"><p>{t('Belum ada kelas. Buat kelas di menu Sekolah dan kelas, atau gabung kelas dengan kode dari guru.', 'No classes yet. Create one under Schools and classes, or join with a code from your teacher.')}</p></section>

  const change = (next: Seats) => { version.current++; setSeats(next); setDirty(true); setMessage('') }
  function resize(r: number, c: number) {
    setRows(r); setCols(c)
    change(Object.fromEntries(Object.entries(seats).filter(([k]) => { const [a, b] = k.split(':').map(Number); return a <= r && b <= c })))
  }
  // Taruh murid di meja; bila meja terisi, murid yang lama bertukar ke meja asal (atau ke daftar belum dapat meja).
  function place(id: string, r: number, c: number) {
    const next = { ...seats }
    const from = seatOf.get(id)
    const other = next[key(r, c)]
    if (from) delete next[key(from[0], from[1])]
    next[key(r, c)] = id
    if (other && other !== id && from) next[key(from[0], from[1])] = other
    change(next); setPicked(null)
  }
  function unseat(id: string) {
    const from = seatOf.get(id)
    if (!from) return
    const next = { ...seats }; delete next[key(from[0], from[1])]
    change(next); setPicked(null)
  }
  function clickSeat(r: number, c: number) {
    if (!data?.can_edit) return
    const here = seats[key(r, c)]
    if (picked) { if (picked === here) setPicked(null); else place(picked, r, c) }
    else if (here) setPicked(here)
  }
  const drop = (e: DragEvent, r: number, c: number) => { e.preventDefault(); const id = e.dataTransfer.getData('text/plain'); if (id) place(id, r, c) }
  const dragStart = (e: DragEvent, id: string) => { e.dataTransfer.setData('text/plain', id); e.dataTransfer.effectAllowed = 'move' }

  const capacity = rows * cols
  const students = data?.students ?? []
  function autoFill(mode: 'az' | 'random') {
    const order = students.map(s => s.user_id)
    if (mode === 'random') for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]] }
    change(fillSeats(order, rows, cols))
  }
  const room = classes.find(c => c.id === classId)
  function exportExcel() {
    if (!data) return
    const header = ['No', t('Nama', 'Name'), 'NIS', 'Email', t('Meja', 'Seat'), t('Tugas dikumpulkan', 'Submitted'), t('Nilai rata-rata', 'Average'), t('Jurnal', 'Journals'), t('Terakhir masuk', 'Last sign-in')]
    const body = students.map((s, i) => { const p = seatOf.get(s.user_id)
      return [i + 1, s.name, s.nis ?? '', s.email ?? '', p ? seatLabel(p[0], p[1]) : '', `${s.submitted ?? 0}/${data.assignments ?? 0}`, s.average ?? '', s.journals ?? 0, s.last_sign_in ? new Date(s.last_sign_in) : ''] })
    download(workbook([{ name: t('Daftar murid', 'Students'), header, rows: body, widths: [5, 28, 14, 30, 8, 16, 14, 9, 16] }]), `Daftar murid ${room?.name ?? ''}.xlsx`)
  }

  const shown = students.filter(s => !query || `${s.name} ${s.nis ?? ''} ${s.email ?? ''}`.toLowerCase().includes(query.toLowerCase()))
  const graded = students.filter(s => s.average !== null)
  const classAverage = graded.length ? Math.round(graded.reduce((a, s) => a + Number(s.average), 0) / graded.length * 10) / 10 : null
  const quiet = students.filter(s => !s.last_sign_in || Date.now() - new Date(s.last_sign_in).getTime() > 7 * 86400000).length

  const grid = <div className="seat-plan" data-editing={data?.can_edit || undefined}>
    <div className="seat-front"><span>{t('Papan tulis', 'Whiteboard')}</span><span className="seat-teacher">{t('Meja guru', "Teacher's desk")}</span></div>
    <div className="seat-grid" style={{ gridTemplateColumns: Array.from({ length: cols }, (_, i) => (i > 0 && i % desk === 0 ? 'var(--aisle) ' : '') + 'minmax(0,1fr)').join(' ') }}>
      {Array.from({ length: rows }, (_, ri) => Array.from({ length: cols }, (_, ci) => {
        const r = ri + 1, c = ci + 1
        const id = seats[key(r, c)]
        const s = id ? byId.get(id) : undefined
        const cells = []
        if (ci > 0 && ci % desk === 0) cells.push(<span key={`a${r}-${c}`} aria-hidden="true"/>)
        cells.push(<button key={key(r, c)} type="button" className="seat" data-filled={s ? true : undefined} data-me={s?.me || undefined}
          data-picked={id && picked === id ? true : undefined} data-desk-start={(ci % desk === 0) || undefined} data-desk-end={(ci % desk === desk - 1 || c === cols) || undefined}
          disabled={!data?.can_edit && !s} draggable={!!(data?.can_edit && s)}
          onDragStart={s ? e => dragStart(e, s.user_id) : undefined}
          onDragOver={data?.can_edit ? e => e.preventDefault() : undefined} onDrop={data?.can_edit ? e => drop(e, r, c) : undefined}
          onClick={() => clickSeat(r, c)} title={s ? `${s.name} · ${seatLabel(r, c)}` : seatLabel(r, c)}>
          <small>{seatLabel(r, c)}</small>{s ? <strong>{s.name}</strong> : <em>{t('kosong', 'empty')}</em>}
        </button>)
        return cells
      }))}
    </div>
  </div>

  return <div className="stack roster">
    <section className="panel stack roster-head">
      <div className="fields">
        <Field label={t('Kelas', 'Class')}><select value={classId} onChange={e => setClassId(e.target.value)}>
          {classes.map(c => <option key={c.id} value={c.id}>{c.name}{c.academic_year ? ` · ${c.academic_year}` : ''}</option>)}</select></Field>
      </div>
      {data && data.can_edit && <div className="roster-stats">
        <div><b>{students.length}</b><span>{t('murid', 'students')}</span></div>
        <div><b>{students.length - unseated.length}</b><span>{t('sudah dapat meja', 'seated')}</span></div>
        <div><b>{classAverage ?? '—'}</b><span>{t('rata-rata nilai kelas', 'class average')}</span></div>
        <div><b>{quiet}</b><span>{t('tidak masuk 7 hari', 'inactive 7 days')}</span></div>
      </div>}
      {data?.can_edit && <div className="roster-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'list'} onClick={() => setTab('list')}>{t('Daftar murid', 'Student list')}</button>
        <button role="tab" aria-selected={tab === 'seats'} onClick={() => setTab('seats')}>{t('Denah meja', 'Seating plan')}</button>
      </div>}
    </section>
    {error && <Notice error>{error}</Notice>}
    {!data && !error && <p role="status">{t('Memuat daftar murid…', 'Loading students…')}</p>}

    {data && tab === 'list' && data.can_edit && <section className="panel stack">
      <div className="roster-toolbar">
        <input type="search" placeholder={t('Cari nama, NIS, atau email', 'Search name, student number or email')} value={query} onChange={e => setQuery(e.target.value)}/>
        <button className="secondary" onClick={exportExcel}><Download size={15}/>{t('Unduh Excel', 'Download Excel')}</button>
        <button className="secondary" onClick={() => window.print()}><Printer size={15}/>{t('Cetak', 'Print')}</button>
      </div>
      {!students.length ? <p className="empty">{t('Belum ada murid di kelas ini. Bagikan kode kelas di menu Sekolah dan kelas.', 'No students yet. Share the class code under Schools and classes.')}</p>
      : <div className="table-scroll" tabIndex={0}><table className="roster-table">
        <thead><tr><th>No</th><th>{t('Nama', 'Name')}</th><th>NIS</th><th>Email</th><th>{t('Meja', 'Seat')}</th>
          <th>{t('Tugas', 'Tasks')}</th><th>{t('Nilai', 'Score')}</th><th>{t('Jurnal', 'Journals')}</th><th>{t('Terakhir masuk', 'Last sign-in')}</th></tr></thead>
        <tbody>{shown.map((s, i) => { const p = seatOf.get(s.user_id)
          const avg = s.average === null ? null : Number(s.average)
          return <tr key={s.user_id}>
            <td>{i + 1}</td><td><span className="user-cell"><strong>{s.name}</strong><BookLinks books={books} classId={classId} studentId={s.user_id} name={s.name}/></span></td><td>{s.nis ?? '—'}</td><td className="muted">{s.email ?? '—'}</td>
            <td><button className="link-button" onClick={() => setTab('seats')}>{p ? seatLabel(p[0], p[1]) : t('belum', 'none')}</button></td>
            <td>{s.submitted ?? 0}/{data.assignments ?? 0}</td>
            <td><span className="score-pill" data-level={avg === null ? undefined : avg >= 75 ? 'good' : avg >= 60 ? 'mid' : 'low'}>{avg ?? '—'}</span></td>
            <td>{s.journals ?? 0}</td><td className="nowrap">{ago(s.last_sign_in, t)}</td>
          </tr> })}</tbody>
      </table></div>}
      <p className="muted">{t('Nilai = rata-rata nilai akhir tugas yang sudah dikumpulkan (nilai guru bila diubah). Jurnal = jumlah jurnal di perusahaan latihan kelas ini.',
        'Score = average final grade of submitted assignments (teacher grade when overridden). Journals = entries in this class\'s practice companies.')}</p>
    </section>}

    {data && tab === 'seats' && <section className="panel stack">
      {data.can_edit ? <>
        <div className="roster-toolbar">
          <Field label={t('Baris', 'Rows')}><input type="number" min={1} max={12} value={rows} onChange={e => resize(Math.min(12, Math.max(1, Number(e.target.value) || 1)), cols)}/></Field>
          <Field label={t('Kursi per baris', 'Seats per row')}><input type="number" min={1} max={12} value={cols} onChange={e => resize(rows, Math.min(12, Math.max(1, Number(e.target.value) || 1)))}/></Field>
          <Field label={t('Satu meja', 'Desk')}><select value={desk} onChange={e => { version.current++; setDesk(Number(e.target.value)); setDirty(true) }}>
            <option value={1}>{t('1 murid', '1 student')}</option><option value={2}>{t('2 murid (berpasangan)', '2 students (pairs)')}</option><option value={3}>{t('3 murid', '3 students')}</option></select></Field>
        </div>
        <div className="roster-toolbar">
          <button className="secondary" onClick={() => autoFill('az')}><ArrowDownAZ size={15}/>{t('Isi urut abjad', 'Fill A–Z')}</button>
          <button className="secondary" onClick={() => autoFill('random')}><Shuffle size={15}/>{t('Acak tempat duduk', 'Shuffle')}</button>
          <button className="secondary" onClick={() => change({})}><Eraser size={15}/>{t('Kosongkan', 'Clear')}</button>
          <button className="secondary" onClick={() => window.print()}><Printer size={15}/>{t('Cetak denah', 'Print')}</button>
          <span className="muted" role="status"><Save size={15}/> {saving || dirty ? t('Menyimpan…', 'Saving…') : t('Tersimpan otomatis', 'Saved automatically')}</span>
        </div>
        <p className="muted">{t('Seret nama ke meja, atau klik nama lalu klik meja tujuan. Meja yang sudah terisi akan bertukar tempat.',
          'Drag a name onto a desk, or click a name then the target desk. Occupied desks swap places.')}</p>
        {capacity < students.length && <Notice>{t(`Kursi (${capacity}) lebih sedikit dari murid (${students.length}). Tambah baris atau kursi.`, `Fewer seats (${capacity}) than students (${students.length}). Add rows or seats.`)}</Notice>}
        {message && !dirty && <p className="muted">{message}</p>}
      </> : <p className="muted">{seatOf.size ? t('Denah tempat duduk kelas Anda. Meja Anda ditandai.', 'Your class seating plan. Your seat is highlighted.')
        : t('Guru belum mengatur denah meja. Daftar teman sekelas ada di samping.', 'Your teacher has not arranged the seats yet. Your classmates are listed alongside.')}</p>}
      <div className="seat-layout">
        {grid}
        {data.can_edit && <aside className="seat-waiting" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); unseat(e.dataTransfer.getData('text/plain')) }}
          onClick={() => { if (picked && seatOf.has(picked)) unseat(picked) }}>
          <h3>{t('Belum dapat meja', 'Not seated')} ({unseated.length})</h3>
          {unseated.length ? unseated.map(s => <button key={s.user_id} type="button" className="seat-chip" draggable data-picked={picked === s.user_id || undefined}
            onDragStart={e => dragStart(e, s.user_id)} onClick={e => { e.stopPropagation(); setPicked(picked === s.user_id ? null : s.user_id) }}>{s.name}</button>)
            : <p className="muted">{t('Semua murid sudah dapat meja.', 'Everyone has a seat.')}</p>}
          {picked && seatOf.has(picked) && <p className="muted">{t('Klik di sini untuk melepas murid dari meja.', 'Click here to unseat the student.')}</p>}
        </aside>}
        {/* Murid melihat semua teman sekelasnya (keputusan Tewe 19 Des 2026), juga sebelum guru mengatur meja. */}
        {!data.can_edit && <aside className="seat-waiting seat-classmates">
          <h3>{t('Teman sekelas', 'Classmates')} ({students.length})</h3>
          {students.map(s => { const p = seatOf.get(s.user_id)
            return <span key={s.user_id} className="seat-chip" data-me={s.me || undefined}>{s.name}{s.me ? t(' (Anda)', ' (you)') : ''}{p ? ` · ${seatLabel(p[0], p[1])}` : ''}</span> })}
        </aside>}
      </div>
    </section>}
  </div>
}
