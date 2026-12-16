import { useEffect, useState } from 'react'
import { BookMarked, BookOpen, CheckCircle2, ChevronDown, ChevronRight, Library, School, Users } from 'lucide-react'
import type { ReactNode } from 'react'
import { supabase, type CpElement } from './data'
import { curriculumSubjects, noSubject, shortSubject } from './subjects'
import { useT } from './ui'

// Menu "Ruang praktik": Sekolah > Kelas > Mata pelajaran > Tugas > Murid.
// Isinya dari kas_practice_tree, yang sudah menyaring sesuai peran (owner semua sekolah, admin sekolahnya,
// guru kelas yang diajarnya, murid kelas dan bukunya sendiri).

export type TreeBook = { id: string; name: string; organization_id: string; template: string; class_id: string
  student_id: string; material_id: string | null }
type TreeClass = { id: string; school_id: string; name: string; grade: string | null; academic_year: string | null; staff: boolean }
type TreeWork = { id: string; class_id: string; title: string; mode: string; status: string; subject: string | null; material_id: string | null }
export type PracticeTree = { schools: { id: string; name: string }[]; classes: TreeClass[]; assignments: TreeWork[]; books: TreeBook[]
  students: { class_id: string; user_id: string; name: string }[] }
type Result = { student_id: string; display_name: string; status: string; final_grade: string | null }

const modeNames: Record<string, [string, string]> = { practice: ['Latihan', 'Practice'], task: ['Tugas', 'Assignment'], exam: ['Ujian', 'Exam'] }
const noSubjectKey = '\u0000'

export function PracticeMenu({ tree, currentId, gradable, onPick, onOpenWork }: {
  tree: PracticeTree; currentId: string; gradable: string[]
  onPick: (book: TreeBook | string) => void; onOpenWork: (bookId: string | null) => void
}) {
  const db = supabase!
  const t = useT()
  const [open, setOpen] = useState(true)
  const [openSchool, setOpenSchool] = useState<string | null>(null)
  const [openClass, setOpenClass] = useState<string | null>(null)
  const [openSubject, setOpenSubject] = useState('')
  const [openWork, setOpenWork] = useState('')
  const [results, setResults] = useState<Record<string, Result[]>>({})
  const [query, setQuery] = useState('')
  const [elements, setElements] = useState<CpElement[]>([])
  useEffect(() => {
    let live = true
    void db.from('cp_elements').select('code,phase,name,sort').order('sort').then(r => { if (live && !r.error) setElements((r.data ?? []) as CpElement[]) })
    return () => { live = false }
  }, [db])
  const current = tree.books.find(book => book.id === currentId)
  const currentClass = tree.classes.find(room => room.id === current?.class_id)
  const shownSchool = openSchool ?? currentClass?.school_id ?? (tree.schools.length === 1 ? tree.schools[0].id : '')
  const shownClass = openClass ?? currentClass?.id ?? ''

  useEffect(() => {
    const work = tree.assignments.find(w => w.id === openWork)
    if (!work || results[work.id] || !tree.classes.find(room => room.id === work.class_id)?.staff) return
    let live = true
    void db.rpc('kas_practice_task', { target: work.id }).then(r => {
      if (live && !r.error) setResults(all => ({ ...all, [work.id]: r.data as Result[] }))
    })
    return () => { live = false }
  }, [db, openWork, results, tree])

  const pick = (book: TreeBook | string) => { onPick(book); if (window.matchMedia('(max-width: 760px)').matches) setOpen(false) }
  const bookFor = (room: string, student: string, material: string | null) => {
    const mine = tree.books.filter(book => book.class_id === room && book.student_id === student)
    return mine.find(book => book.material_id === material) ?? mine.find(book => book.material_id === null) ?? mine[0]
  }
  const needle = query.trim().toLowerCase()
  const search = (count: number) => count > 6 && <input className="practice-search" type="search" value={query} onChange={e => setQuery(e.target.value)}
    placeholder={t('Cari nama murid', 'Find a student')} aria-label={t('Cari nama murid', 'Find a student')}/>
  const toggle = (level: string, opened: boolean, icon: ReactNode, label: string, onClick: () => void, count?: number, title?: string) =>
    <button className="practice-toggle" data-level={level} aria-expanded={opened} onClick={onClick} title={title} data-empty={count === 0 || undefined}>
      <span className="practice-chevron">{opened ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}</span>
      <span className="practice-icon">{icon}</span>
      <span className="practice-name">{label}</span>
      {count !== undefined && <span className="practice-count">{count}</span>}</button>

  return <div className="nav-group practice-menu">
    <button className="nav-core" aria-expanded={open} data-active={tree.books.some(book => book.id === currentId) || undefined}
      onClick={() => setOpen(!open)}><BookOpen size={18}/>{t('Ruang praktik', 'Practice rooms')}<ChevronDown className="nav-chevron" size={16}/></button>
    {open && <div className="nav-sub">
      {tree.schools.map(school => {
        const schoolOpen = shownSchool === school.id
        const rooms = tree.classes.filter(room => room.school_id === school.id)
        return <div key={school.id} className="practice-school">
          {toggle('school', schoolOpen, <School size={15}/>, school.name, () => { setOpenSchool(schoolOpen ? '' : school.id); setQuery('') }, rooms.length)}
          {schoolOpen && <div className="practice-children">{rooms.map(room => {
            const classOpen = shownClass === room.id
            const pupils = tree.students.filter(s => s.class_id === room.id)
            const works = tree.assignments.filter(w => w.class_id === room.id)
            // Guru dan admin melihat semua mata pelajaran kurikulum kelas ini (juga yang belum ada tugasnya); murid hanya yang ada tugasnya.
            const curriculum = room.staff ? curriculumSubjects(elements, room.grade) : []
            const used = [...new Set(works.map(w => w.subject ?? noSubjectKey))]
            const subjects = [...curriculum, ...used.filter(x => x !== noSubjectKey && !curriculum.includes(x)).sort((a, b) => a.localeCompare(b)),
              ...(used.includes(noSubjectKey) ? [noSubjectKey] : [])]
            const booksKey = room.id + ':buku'
            return <div key={room.id} className="practice-class">
              {toggle('class', classOpen, <Users size={14}/>, room.name, () => { setOpenSchool(school.id); setOpenClass(classOpen ? '' : room.id); setQuery('') },
                room.staff ? pupils.length : undefined)}
              {classOpen && <div className="practice-children">
                {subjects.length === 0 && <p className="practice-note">{t('Belum ada tugas di kelas ini.', 'No assignments in this class yet.')}</p>}
                {subjects.map(subject => {
                  const key = room.id + ':' + subject
                  const subjectOpen = openSubject === key
                  const inSubject = works.filter(w => (w.subject ?? noSubjectKey) === subject)
                  return <div key={key} className="practice-subject">
                    {toggle('subject', subjectOpen, <BookMarked size={14}/>, subject === noSubjectKey ? t(...noSubject) : shortSubject(subject), () => { setOpenSubject(subjectOpen ? '' : key); setOpenWork('') },
                      inSubject.length, subject === noSubjectKey ? undefined : subject)}
                    {subjectOpen && inSubject.length === 0 && <p className="practice-note practice-empty">{t('Belum ada tugas untuk mata pelajaran ini.', 'No assignments for this subject yet.')}</p>}
                    {subjectOpen && inSubject.length > 0 && <ul className="practice-children practice-works">{inSubject.map(work => {
                      const workOpen = openWork === work.id
                      const label = <><span className="practice-kind" data-mode={work.mode}>{t(...(modeNames[work.mode] ?? [work.mode, work.mode]))}</span>
                        <span className="practice-name">{work.title}{work.status === 'draft' ? ` (${t('draf', 'draft')})` : ''}</span></>
                      if (!room.staff) {
                        const mine = tree.books.find(book => book.class_id === room.id && book.material_id === work.material_id) ?? tree.books.find(book => book.class_id === room.id)
                        return <li key={work.id}><button className="practice-work" onClick={() => onOpenWork(mine?.id ?? null)}>{label}</button></li>
                      }
                      const list = (results[work.id] ?? []).filter(r => !needle || r.display_name.toLowerCase().includes(needle))
                      const done = (results[work.id] ?? []).filter(r => r.status === 'submitted').length
                      return <li key={work.id}>
                        <button className="practice-work" aria-expanded={workOpen} onClick={() => { setOpenWork(workOpen ? '' : work.id); setQuery('') }}>{label}</button>
                        {workOpen && <div className="practice-panel">
                          {results[work.id] ? <p className="practice-note">{done} {t('dari', 'of')} {results[work.id].length} {t('murid sudah mengumpulkan', 'students submitted')}</p>
                            : <p className="practice-note">{t('Memuat…', 'Loading…')}</p>}
                          {gradable.includes(room.id) && <button className="practice-link" onClick={() => onOpenWork(bookFor(room.id, results[work.id]?.[0]?.student_id ?? '', work.material_id)?.id ?? null)}>
                            {t('Buka di Tugas dan penilaian', 'Open in Assignments and grading')}</button>}
                          {search(results[work.id]?.length ?? 0)}
                          <div className="practice-students">{list.map(r => {
                            const book = bookFor(room.id, r.student_id, work.material_id)
                            return <button key={r.student_id} aria-current={book && book.id === currentId ? 'page' : undefined} disabled={!book}
                              title={book?.name} onClick={() => book && pick(book)}>
                              <span className="practice-name">{r.display_name}</span>
                              {r.status === 'submitted' ? <span className="practice-grade"><CheckCircle2 size={13}/>{r.final_grade !== null ? Number(r.final_grade) : ''}</span>
                                : <span className="practice-missing">{r.status === 'draft' ? t('dikerjakan', 'in progress') : t('belum', 'not yet')}</span>}
                            </button>
                          })}</div>
                        </div>}
                      </li>
                    })}</ul>}
                  </div>
                })}
                {(() => {
                  const booksOpen = openSubject === booksKey
                  const mine = tree.books.filter(book => book.class_id === room.id)
                  if (!mine.length) return null
                  const listed = room.staff
                    ? pupils.filter(p => !needle || p.name.toLowerCase().includes(needle)).map(p => ({ key: p.user_id, name: p.name, book: bookFor(room.id, p.user_id, null) }))
                    : mine.map(book => ({ key: book.id, name: book.name, book }))
                  return <div className="practice-subject">
                    {toggle('books', booksOpen, <Library size={14}/>, room.staff ? t('Buku murid', 'Student books') : t('Buku saya', 'My books'),
                      () => { setOpenSubject(booksOpen ? '' : booksKey); setOpenWork(''); setQuery('') }, room.staff ? pupils.length : mine.length)}
                    {booksOpen && <div className="practice-panel">
                      {room.staff && search(pupils.length)}
                      <div className="practice-students">{listed.map(({ key, name, book }) =>
                        <button key={key} disabled={!book} aria-current={book && book.id === currentId ? 'page' : undefined} title={book?.name}
                          onClick={() => book && pick(book)}><span className="practice-name">{name}</span></button>)}</div>
                    </div>}
                  </div>
                })()}
              </div>}
            </div>
          })}</div>}
        </div>
      })}
    </div>}
  </div>
}
