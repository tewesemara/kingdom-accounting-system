import { useEffect, useState } from 'react'
import { BookMarked, BookOpen, CheckCircle2, ChevronDown, ChevronRight, Library, PenLine, School, Users } from 'lucide-react'
import type { ReactNode } from 'react'
import { supabase } from './data'
import { noSubject } from './subjects'
import { useT } from './ui'
import { TutorPanel } from './Tutor'

// Menu "Ruang praktik": Sekolah > Kelas > Mata pelajaran. Klik mata pelajaran membuka isinya (tugas dan murid) di panel kanan.
// Isinya dari kas_practice_tree, yang sudah menyaring sesuai peran (owner semua sekolah, admin sekolahnya,
// guru kelas yang diajarnya, murid kelas dan bukunya sendiri).

export type TreeBook = { id: string; name: string; organization_id: string; template: string; class_id: string
  student_id: string; material_id: string | null }
type TreeClass = { id: string; school_id: string; name: string; grade: string | null; academic_year: string | null; staff: boolean; subjects?: string[] }
type TreeWork = { id: string; class_id: string; title: string; mode: string; status: string; subject: string | null; material_id: string | null }
export type PracticeTree = { schools: { id: string; name: string }[]; classes: TreeClass[]; assignments: TreeWork[]; books: TreeBook[]
  students: { class_id: string; user_id: string; name: string }[]; tutors?: { class_id: string; subject: string }[] }
type Result = { student_id: string; display_name: string; status: string; final_grade: string | null }

const modeNames: Record<string, [string, string]> = { practice: ['Latihan', 'Practice'], task: ['Tugas', 'Assignment'], exam: ['Ujian', 'Exam'] }
const noSubjectKey = '\u0000'

export type PracticeView = { classId: string; subject: string }

// Isi menu plus mata pelajaran yang Tanya guru AI-nya sudah dinyalakan guru (agar murid melihatnya walau belum ada tugas).
export async function fetchTree() {
  const db = supabase!
  const [tree, tutors] = await Promise.all([db.rpc('kas_practice_tree'), db.from('tutor_subjects').select('class_id,subject').eq('enabled', true)])
  if (tree.error) return { data: null, error: tree.error }
  return { data: { ...(tree.data as PracticeTree), tutors: tutors.error ? [] : tutors.data ?? [] }, error: null }
}

// Mata pelajaran satu kelas: yang diketik guru dulu, lalu mata pelajaran lain yang dipakai tugas, lalu "Belum ada mata pelajaran".
export function classSubjects(tree: PracticeTree, classId: string) {
  const room = tree.classes.find(r => r.id === classId)
  const works = tree.assignments.filter(w => w.class_id === classId)
  const typed = room?.staff ? room.subjects ?? []
    : (tree.tutors ?? []).filter(x => x.class_id === classId).map(x => x.subject)
  const used = [...new Set(works.map(w => w.subject ?? noSubjectKey))]
  return [...typed, ...used.filter(x => x !== noSubjectKey && !typed.includes(x)).sort((a, b) => a.localeCompare(b)),
    ...(used.includes(noSubjectKey) ? [noSubjectKey] : [])]
}
export const subjectLabel = (subject: string, t: ReturnType<typeof useT>) => subject === noSubjectKey ? t(...noSubject) : subject
const worksIn = (tree: PracticeTree, classId: string, subject: string) =>
  tree.assignments.filter(w => w.class_id === classId && (w.subject ?? noSubjectKey) === subject)
const bookFor = (tree: PracticeTree, room: string, student: string, material: string | null) => {
  const mine = tree.books.filter(book => book.class_id === room && book.student_id === student)
  return mine.find(book => book.material_id === material) ?? mine.find(book => book.material_id === null) ?? mine[0]
}

export function PracticeMenu({ tree, currentId, view, onPick, onOpenSubject }: {
  tree: PracticeTree; currentId: string; view: PracticeView | null
  onPick: (book: TreeBook | string) => void; onOpenSubject: (view: PracticeView) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(true)
  const [openSchool, setOpenSchool] = useState<string | null>(null)
  const [openClass, setOpenClass] = useState<string | null>(null)
  const [openBooks, setOpenBooks] = useState('')
  const current = tree.books.find(book => book.id === currentId)
  const currentClass = tree.classes.find(room => room.id === (view?.classId ?? current?.class_id))
  const shownSchool = openSchool ?? currentClass?.school_id ?? (tree.schools.length === 1 ? tree.schools[0].id : '')
  const shownClass = openClass ?? currentClass?.id ?? ''
  const narrow = () => window.matchMedia('(max-width: 760px)').matches
  const toggle = (level: string, opened: boolean, icon: ReactNode, label: string, onClick: () => void, count?: number) =>
    <button className="practice-toggle" data-level={level} aria-expanded={opened} onClick={onClick} data-empty={count === 0 || undefined}>
      <span className="practice-chevron">{opened ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}</span>
      <span className="practice-icon">{icon}</span>
      <span className="practice-name">{label}</span>
      {count !== undefined && <span className="practice-count">{count}</span>}</button>

  return <div className="nav-group practice-menu">
    <button className="nav-core" aria-expanded={open} data-active={Boolean(view) || undefined}
      onClick={() => setOpen(!open)}><BookOpen size={18}/>{t('Ruang praktik', 'Practice rooms')}<ChevronDown className="nav-chevron" size={16}/></button>
    {open && <div className="nav-sub">
      {tree.schools.map(school => {
        const schoolOpen = shownSchool === school.id
        const rooms = tree.classes.filter(room => room.school_id === school.id)
        return <div key={school.id} className="practice-school">
          {toggle('school', schoolOpen, <School size={15}/>, school.name, () => setOpenSchool(schoolOpen ? '' : school.id), rooms.length)}
          {schoolOpen && <div className="practice-children">{rooms.map(room => {
            const classOpen = shownClass === room.id
            const pupils = tree.students.filter(s => s.class_id === room.id)
            const subjects = classSubjects(tree, room.id)
            // Murid tetap bisa membuka bukunya sendiri dari sini; daftar buku murid untuk guru tidak ditampilkan lagi.
            const mine = room.staff ? [] : tree.books.filter(book => book.class_id === room.id)
            const booksOpen = openBooks === room.id
            return <div key={room.id} className="practice-class">
              {toggle('class', classOpen, <Users size={14}/>, room.name, () => { setOpenSchool(school.id); setOpenClass(classOpen ? '' : room.id) },
                room.staff ? pupils.length : undefined)}
              {classOpen && <div className="practice-children">
                {subjects.length === 0 && <p className="practice-note">{room.staff
                  ? t('Belum ada mata pelajaran. Tambahkan di Sekolah dan kelas > Ubah kelas.', 'No subjects yet. Add them under Schools and classes > Edit class.')
                  : t('Belum ada tugas di kelas ini.', 'No assignments in this class yet.')}</p>}
                {subjects.map(subject => {
                  const active = view?.classId === room.id && view.subject === subject
                  const count = worksIn(tree, room.id, subject).length
                  return <button key={subject} className="practice-toggle practice-leaf" data-level="subject" aria-current={active ? 'page' : undefined}
                    data-empty={count === 0 || undefined} title={subjectLabel(subject, t)}
                    onClick={() => { onOpenSubject({ classId: room.id, subject }); if (narrow()) setOpen(false) }}>
                    <span className="practice-icon"><BookMarked size={14}/></span>
                    <span className="practice-name">{subjectLabel(subject, t)}</span>
                    <span className="practice-count">{count}</span></button>
                })}
                {mine.length > 0 && <div className="practice-subject">
                  {toggle('books', booksOpen, <Library size={14}/>, t('Buku saya', 'My books'), () => setOpenBooks(booksOpen ? '' : room.id), mine.length)}
                  {booksOpen && <div className="practice-panel"><div className="practice-students">{mine.map(book =>
                    <button key={book.id} aria-current={book.id === currentId ? 'page' : undefined} onClick={() => { onPick(book); if (narrow()) setOpen(false) }}>
                      <span className="practice-name">{book.name}</span></button>)}</div></div>}
                </div>}
              </div>}
            </div>
          })}</div>}
        </div>
      })}
    </div>}
  </div>
}

// Isi satu mata pelajaran di panel kanan: tugas-tugasnya, dan untuk guru/admin/owner status pengumpulan tiap murid.
export function SubjectPage({ tree, view, currentId, gradable, onPick, onOpenWork, onNewTask }: {
  tree: PracticeTree; view: PracticeView; currentId: string; gradable: string[]
  onPick: (book: TreeBook) => void; onOpenWork: (bookId: string | null) => void; onNewTask: () => void
}) {
  const db = supabase!
  const t = useT()
  const room = tree.classes.find(r => r.id === view.classId)
  const school = tree.schools.find(s => s.id === room?.school_id)
  const works = worksIn(tree, view.classId, view.subject)
  const [results, setResults] = useState<Record<string, Result[]>>({})
  const [query, setQuery] = useState('')
  useEffect(() => {
    if (!room?.staff) return
    let live = true
    for (const work of works) if (!results[work.id])
      void db.rpc('kas_practice_task', { target: work.id }).then(r => { if (live && !r.error) setResults(all => ({ ...all, [work.id]: r.data as Result[] })) })
    return () => { live = false }
  }, [db, view.classId, view.subject, tree]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!room) return <p className="muted">{t('Kelas tidak ditemukan.', 'Class not found.')}</p>
  const needle = query.trim().toLowerCase()
  const pupils = tree.students.filter(s => s.class_id === room.id).length
  return <div className="stack subject-page">
    <section className="panel subject-head">
      <div><p className="muted">{school?.name} · {room.name}{room.academic_year ? ` · ${room.academic_year}` : ''}</p>
        <p className="muted">{works.length} {t('tugas', works.length === 1 ? 'assignment' : 'assignments')}{room.staff ? ` · ${pupils} ${t('murid', 'students')}` : ''}</p></div>
      {room.staff && gradable.includes(room.id) && <button className="primary" onClick={onNewTask}><PenLine size={16}/>{t('Buat tugas', 'New assignment')}</button>}
    </section>
    {view.subject !== noSubjectKey && <TutorPanel classId={room.id} subject={view.subject} staff={room.staff}
      pupils={tree.students.filter(s => s.class_id === room.id)}/>}
    {works.length === 0 && <section className="panel"><p className="muted">{t('Belum ada tugas untuk mata pelajaran ini.', 'No assignments for this subject yet.')}
      {room.staff && ' ' + t('Buat tugas baru, atau pilih mata pelajaran ini di bawah judul tugas yang sudah ada di Tugas dan penilaian.',
        'Create one, or pick this subject under an existing assignment in Assignments and grading.')}</p></section>}
    {room.staff && pupils > 6 && works.length > 0 && <input className="subject-search" type="search" value={query} onChange={e => setQuery(e.target.value)}
      placeholder={t('Cari nama murid', 'Find a student')} aria-label={t('Cari nama murid', 'Find a student')}/>}
    {works.map(work => {
      const kind = <span className="practice-kind" data-mode={work.mode}>{t(...(modeNames[work.mode] ?? [work.mode, work.mode]))}</span>
      if (!room.staff) {
        const mine = tree.books.find(book => book.class_id === room.id && book.material_id === work.material_id) ?? tree.books.find(book => book.class_id === room.id)
        return <section key={work.id} className="panel subject-work">
          <div className="subject-work-head">{kind}<h3>{work.title}</h3>
            <button className="primary" onClick={() => onOpenWork(mine?.id ?? null)}>{t('Kerjakan', 'Open')}</button></div>
        </section>
      }
      const all = results[work.id]
      const done = (all ?? []).filter(r => r.status === 'submitted').length
      const list = (all ?? []).filter(r => !needle || r.display_name.toLowerCase().includes(needle))
      return <section key={work.id} className="panel subject-work">
        <div className="subject-work-head">{kind}<h3>{work.title}{work.status === 'draft' ? ` (${t('draf', 'draft')})` : ''}</h3>
          {gradable.includes(room.id) && <button className="secondary" onClick={() => onOpenWork(bookFor(tree, room.id, all?.[0]?.student_id ?? '', work.material_id)?.id ?? null)}>
            {t('Nilai di Tugas dan penilaian', 'Grade in Assignments')}</button>}</div>
        <p className="muted">{all ? `${done} ${t('dari', 'of')} ${all.length} ${t('murid sudah mengumpulkan', 'students submitted')}` : t('Memuat…', 'Loading…')}</p>
        {list.length > 0 && <div className="subject-students">{list.map(r => {
          const book = bookFor(tree, room.id, r.student_id, work.material_id)
          return <button key={r.student_id} className="subject-student" disabled={!book} title={book?.name}
            aria-current={book && book.id === currentId ? 'page' : undefined} onClick={() => book && onPick(book)}>
            <span className="practice-name">{r.display_name}</span>
            {r.status === 'submitted' ? <span className="subject-grade"><CheckCircle2 size={14}/>{r.final_grade !== null ? Number(r.final_grade) : t('terkumpul', 'submitted')}</span>
              : <span className="subject-missing">{r.status === 'draft' ? t('dikerjakan', 'in progress') : t('belum', 'not yet')}</span>}
          </button>
        })}</div>}
      </section>
    })}
  </div>
}
