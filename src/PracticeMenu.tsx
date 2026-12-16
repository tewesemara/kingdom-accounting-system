import { useEffect, useState } from 'react'
import { BookOpen, ChevronDown, ChevronRight } from 'lucide-react'
import { supabase, type Classroom } from './data'
import { useT } from './ui'

// Menu "Ruang praktik" di ruang kerja guru dan admin sekolah: Kelas > Materi > Murid.
// Tiap materi menampilkan pola nama perusahaannya serta latihan, tugas dan ujian yang memakainya.

export type PracticeBook = { id: string; name: string; practice_class: string | null; practice_student: string | null; practice_material: string | null }
type Material = { id: string; class_id: string; title: string; company_name: string | null; add_student_name: boolean }
type Work = { id: string; class_id: string; title: string; mode: string; status: string; material_id: string | null }
type Pupil = { user_id: string; name: string }

const initial = 'awal'
const modeNames: Record<string, [string, string]> = { practice: ['Latihan', 'Practice'], task: ['Tugas', 'Assignment'], exam: ['Ujian', 'Exam'] }

export function PracticeMenu({ classes, books, own, currentId, onPick, onOpenWork }: {
  classes: Classroom[]; books: PracticeBook[]; own: PracticeBook[]; currentId: string
  onPick: (id: string) => void; onOpenWork: (bookId: string) => void
}) {
  const db = supabase!
  const t = useT()
  const [open, setOpen] = useState(true)
  const [materials, setMaterials] = useState<Material[]>([])
  const [works, setWorks] = useState<Work[]>([])
  const [pupils, setPupils] = useState<Record<string, Pupil[]>>({})
  const [openClass, setOpenClass] = useState<string | null>(null)
  const [openMaterial, setOpenMaterial] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const classIds = classes.map(room => room.id).join(',')
  const current = books.find(book => book.id === currentId)
  // Kelas dan materi buku yang sedang dibuka terbuka dengan sendirinya, sampai guru menutupnya.
  const shownClass = openClass ?? current?.practice_class ?? ''
  const materialKey = (book: PracticeBook) => book.practice_class + ':' + (book.practice_material ?? initial)
  const shownMaterial = openMaterial ?? (current ? materialKey(current) : '')

  useEffect(() => {
    if (!classIds) return
    let live = true
    const ids = classIds.split(',')
    void Promise.all([
      db.from('class_materials').select('id,class_id,title,company_name,add_student_name').in('class_id', ids).order('created_at'),
      db.from('assignments').select('id,class_id,title,mode,status,material_id').in('class_id', ids).order('created_at'),
    ]).then(([found, given]) => {
      if (!live) return
      if (!found.error) setMaterials(found.data as Material[])
      if (!given.error) setWorks(given.data as Work[])
    })
    return () => { live = false }
  }, [db, classIds])

  useEffect(() => {
    if (!shownClass || pupils[shownClass]) return
    let live = true
    void db.rpc('kas_class_roster', { classroom: shownClass }).then(r => {
      if (!live || r.error) return
      const list = ((r.data as { students?: Pupil[] } | null)?.students ?? []).map(p => ({ user_id: p.user_id, name: p.name }))
      setPupils(all => ({ ...all, [shownClass]: list }))
    })
    return () => { live = false }
  }, [db, shownClass, pupils])

  const nameOf = (book: PracticeBook) => pupils[book.practice_class ?? '']?.find(p => p.user_id === book.practice_student)?.name ?? book.name
  const pick = (id: string) => { onPick(id); if (window.matchMedia('(max-width: 760px)').matches) setOpen(false) }
  const companyPattern = (material: Material | null) => {
    const person = t('nama murid', 'student name')
    if (!material) return `Latihan ${person}`
    if (!material.company_name) return `Latihan ${person} – ${material.title}`
    return material.add_student_name ? `${material.company_name} – ${person}` : material.company_name
  }

  return <div className="nav-group practice-menu">
    <button className="nav-core" aria-expanded={open} data-active={books.some(book => book.id === currentId) || undefined}
      onClick={() => setOpen(!open)}><BookOpen size={18}/>{t('Ruang praktik', 'Practice books')}<ChevronDown className="nav-chevron" size={16}/></button>
    {open && <div className="nav-sub">
      {own.length > 0 && <>
        <p className="practice-label">{t('Perusahaan saya', 'My companies')}</p>
        {own.map(book => <button key={book.id} aria-current={book.id === currentId ? 'page' : undefined} onClick={() => pick(book.id)}>{book.name}</button>)}
      </>}
      {classes.map(room => {
        const inClass = books.filter(book => book.practice_class === room.id)
        const students = new Set(inClass.map(book => book.practice_student)).size
        const classOpen = shownClass === room.id
        const groups = [null, ...materials.filter(m => m.class_id === room.id)]
          .map(material => ({ material, key: room.id + ':' + (material?.id ?? initial),
            books: inClass.filter(book => (book.practice_material ?? null) === (material?.id ?? null)) }))
          .filter(group => group.books.length > 0)
        return <div key={room.id} className="practice-class">
          <button className="practice-toggle" aria-expanded={classOpen} onClick={() => { setOpenClass(classOpen ? '' : room.id); setQuery('') }}>
            {classOpen ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}<span className="practice-name">{room.name}</span>
            <span className="practice-count" title={t('Jumlah murid', 'Students')}>{students}</span></button>
          {classOpen && groups.map(({ material, key, books: inMaterial }) => {
            const materialOpen = shownMaterial === key
            const related = works.filter(work => work.class_id === room.id && (work.material_id ?? null) === (material?.id ?? null))
            const needle = query.trim().toLowerCase()
            const listed = inMaterial
              .map(book => ({ book, name: nameOf(book) }))
              .filter(({ book, name }) => !needle || name.toLowerCase().includes(needle) || book.id === currentId)
              .sort((a, b) => a.name.localeCompare(b.name))
            return <div key={key} className="practice-material">
              <button className="practice-toggle" aria-expanded={materialOpen} onClick={() => { setOpenClass(room.id); setOpenMaterial(materialOpen ? '' : key); setQuery('') }}>
                {materialOpen ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}
                <span className="practice-name">{material ? material.title : t('Materi awal', 'First material')}</span></button>
              {materialOpen && <div className="practice-detail">
                <p className="practice-note">{t('Perusahaan', 'Company')}: {companyPattern(material)}</p>
                {related.length > 0 && <ul className="practice-works">
                  {related.map(work => <li key={work.id}><button className="practice-work" onClick={() => onOpenWork(inMaterial[0].id)}>
                    <span className="practice-kind" data-mode={work.mode}>{t(...(modeNames[work.mode] ?? [work.mode, work.mode]))}</span>
                    {work.title}{work.status === 'draft' ? ` (${t('draf', 'draft')})` : ''}</button></li>)}
                </ul>}
                {inMaterial.length > 6 && <input className="practice-search" type="search" value={query} onChange={e => setQuery(e.target.value)}
                  placeholder={t('Cari nama murid', 'Find a student')} aria-label={t('Cari nama murid', 'Find a student')}/>}
                <div className="practice-students">
                  {listed.map(({ book, name }) => <button key={book.id} aria-current={book.id === currentId ? 'page' : undefined}
                    title={book.name} onClick={() => pick(book.id)}>{name}</button>)}
                  {needle && listed.length === 0 && <p className="practice-note">{t('Tidak ada murid yang cocok.', 'No matching student.')}</p>}
                </div>
              </div>}
            </div>
          })}
        </div>
      })}
    </div>}
  </div>
}
