import { useEffect, useMemo, useState } from 'react'
import { BookOpen, BookOpenCheck, LayoutDashboard, School as SchoolIcon, ShieldCheck, UserCheck, Users } from 'lucide-react'
import { ConsoleLayout, openBookKey, shownSection, useConsoleSection, type ConsoleItem } from './ConsoleLayout'
import { SchoolTeachers } from './Approvals'
import { SchoolStaffPanel } from './SchoolList'
import { leaveOwner } from './OwnerGate'
import { supabase } from './data'
import { DataTable, Field, Notice, useT } from './ui'

// Konsol per peran (keputusan Tewe, 16 Des 2026): admin sekolah mendapat Konsol Admin Sekolah untuk sekolahnya sendiri,
// guru mendapat Konsol Guru untuk kelas yang ia ajar. Owner/admin KAS tetap memakai Konsol Owner; murid tidak punya konsol.
const base = import.meta.env.BASE_URL.endsWith('/') ? import.meta.env.BASE_URL : import.meta.env.BASE_URL + '/'
export const consolePath = base + 'konsol'
export function isConsoleRoute() { return /\/konsol\/?$/.test(window.location.pathname) }

export type StaffRole = 'school_admin' | 'teacher'
// Peran yang berhak atas konsol: admin sekolah atau guru yang sudah disetujui.
export function staffConsoleRole(profile: { account_role: string | null; approval: string | null } | null): StaffRole | null {
  if (!profile || profile.approval !== 'approved') return null
  return profile.account_role === 'school_admin' || profile.account_role === 'teacher' ? profile.account_role : null
}
export function consoleName(t: (id: string, en: string) => string, role: StaffRole) {
  return role === 'school_admin' ? t('Konsol Admin Sekolah', 'School admin console') : t('Konsol Guru', 'Teacher console')
}

export function StaffConsoleHome({ user }: { user: string }) {
  const db = supabase!
  const t = useT()
  const [role, setRole] = useState<StaffRole | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void db.from('profiles').select('account_role,approval').eq('id', user).single()
      .then(r => { if (live) setRole(r.error ? null : staffConsoleRole(r.data as { account_role: string | null; approval: string | null })) })
    return () => { live = false }
  }, [db, user])
  useEffect(() => { if (role) document.title = consoleName(t, role) + ' · Kingdom Accounting System' }, [role, t])
  if (role === undefined) return <main className="owner-main" role="status">{t('Memeriksa akses…', 'Checking access…')}</main>
  if (role === null) return <main className="owner-login"><section className="owner-login-card">
    <span className="owner-badge"><ShieldCheck size={26} aria-hidden="true"/></span>
    <h1>{t('Konsol tidak tersedia', 'No console for this account')}</h1>
    <Notice>{t('Konsol hanya untuk admin sekolah dan guru yang sudah disetujui.', 'The console is only for approved school admins and teachers.')}</Notice>
    <div className="actions"><button className="primary" onClick={leaveOwner}><LayoutDashboard size={16}/>{t('Buka ruang kerja', 'Open workspace')}</button></div>
  </section></main>
  return role === 'school_admin' ? <SchoolAdminConsole user={user}/> : <TeacherConsole/>
}

type OwnedSchool = { id: string; name: string; organization_id: string; join_code: string | null }

// Admin sekolah: hanya sekolahnya sendiri. Menu: persetujuan guru, guru dan murid (per sekolah), kelas yang ia ajar.
function SchoolAdminConsole({ user }: { user: string }) {
  const db = supabase!
  const t = useT()
  const [schools, setSchools] = useState<OwnedSchool[] | null>(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const [taught, setTaught] = useState<TeacherClass[]>([])
  const [rawSection, setSection] = useConsoleSection('persetujuan')
  useEffect(() => {
    let live = true
    void db.rpc('kas_teacher_classes').then(r => { if (live && !r.error) setTaught((r.data ?? []) as TeacherClass[]) })
    return () => { live = false }
  }, [db, user, version])
  useEffect(() => {
    let live = true
    void Promise.all([db.from('organizations').select('id').eq('owner_id', user), db.from('schools').select('id,name,organization_id,join_code').order('name')])
      .then(([orgs, list]) => {
        if (!live) return
        if (orgs.error || list.error) { setError((orgs.error ?? list.error)!.message); setSchools([]); return }
        const mine = new Set((orgs.data ?? []).map(o => o.id as string))
        setSchools(((list.data ?? []) as OwnedSchool[]).filter(s => mine.has(s.organization_id)))
      })
    return () => { live = false }
  }, [db, user, version])
  const own = schools ?? []
  const items: ConsoleItem[] = [
    ...(own.length ? [
      { key: 'persetujuan', label: t('Persetujuan guru', 'Teacher approvals'), icon: UserCheck },
      { key: 'orang', label: t('Guru dan murid', 'Teachers and students'), icon: Users,
        sub: own.length > 1 ? own.map(s => ({ key: 'orang:' + s.id, label: s.name })) : undefined },
    ] : [{ key: 'persetujuan', label: t('Sekolah Anda', 'Your school'), icon: SchoolIcon }]),
    ...(taught.length ? [{ key: 'kelas-saya', label: t('Kelas yang saya ajar', 'Classes I teach'), icon: BookOpen,
      sub: taught.length > 1 ? taught.map(c => ({ key: 'kelas:' + c.class_id, label: c.name, count: c.students.length })) : undefined }] : []),
  ]
  const section = shownSection(items, rawSection)
  const picked = section.startsWith('orang:') ? own.filter(s => 'orang:' + s.id === section) : own
  const pickedClasses = section.startsWith('kelas:') ? taught.filter(c => 'kelas:' + c.class_id === section) : taught
  return <ConsoleLayout icon={SchoolIcon} name={consoleName(t, 'school_admin')} items={items} section={section} onSection={setSection}
    eyebrow={own.length === 1 ? `KAS EDUCATION · ${own[0].name}` : 'KAS EDUCATION'}>
    <div className="stack">
      {error && <Notice error>{error}</Notice>}
      {schools === null ? <p role="status">{t('Memuat…', 'Loading…')}</p>
        : section === 'persetujuan' ? own.length === 0
          ? <section className="panel"><p className="muted">{t('Anda belum memiliki sekolah. Buat sekolah di ruang kerja, menu Sekolah dan kelas.',
            'You have no school yet. Create one in the workspace under Schools and classes.')}</p></section>
          : <section className="panel stack"><SchoolTeachers schools={own}/></section>
        : section === 'orang' || section.startsWith('orang:')
          ? <section className="panel"><SchoolStaffPanel schools={picked} onChanged={() => setVersion(v => v + 1)}/></section>
        : <TaughtClasses classes={pickedClasses} title={section === 'kelas-saya' ? t('Semua kelas yang saya ajar', 'All classes I teach') : pickedClasses[0]?.name ?? ''}
            note={t('Kelas yang Anda ajar sebagai guru, termasuk di sekolah lain. Hanya untuk dilihat.', 'Classes you teach, including at other schools. View only.')}/>}
    </div>
  </ConsoleLayout>
}

type TeacherClass = { class_id: string; name: string; grade: string | null; academic_year: string | null; school_name: string
  students: { user_id: string; name: string; nis: string | null; email: string | null }[] }

// Guru: hanya kelas yang ia ajar dan muridnya, satu kelas per menu. Tanpa tombol nonaktifkan atau hapus.
function TeacherConsole() {
  const db = supabase!
  const t = useT()
  const [classes, setClasses] = useState<TeacherClass[] | null>(null)
  const [error, setError] = useState('')
  const [rawSection, setSection] = useConsoleSection('ringkasan')
  useEffect(() => {
    let live = true
    void db.rpc('kas_teacher_classes').then(r => { if (!live) return; if (r.error) { setError(r.error.message); setClasses([]) } else setClasses((r.data ?? []) as TeacherClass[]) })
    return () => { live = false }
  }, [db])
  const total = useMemo(() => new Set((classes ?? []).flatMap(c => c.students.map(s => s.user_id))).size, [classes])
  const items: ConsoleItem[] = [{ key: 'ringkasan', label: t('Semua kelas', 'All classes'), icon: LayoutDashboard,
    sub: (classes ?? []).map(c => ({ key: 'kelas:' + c.class_id, label: c.name, count: c.students.length })) }]
  const section = shownSection(items, rawSection)
  const one = (classes ?? []).filter(c => 'kelas:' + c.class_id === section)
  return <ConsoleLayout icon={BookOpen} name={consoleName(t, 'teacher')} eyebrow="KAS EDUCATION" items={items} section={section} onSection={setSection}>
    <div className="stack">
      {error && <Notice error>{error}</Notice>}
      {classes === null ? <p role="status">{t('Memuat…', 'Loading…')}</p> : section === 'ringkasan' ? <>
        <section className="kpis" aria-label={t('Ringkasan', 'Summary')}>
          <div className="kpi"><BookOpen/><span>{t('Kelas yang Anda ajar', 'Classes you teach')}</span><strong>{classes.length}</strong></div>
          <div className="kpi"><Users/><span>{t('Murid', 'Students')}</span><strong>{total}</strong></div>
        </section>
        <TaughtClasses classes={classes} title={t('Kelas dan murid', 'Classes and students')}
          note={classes.length > 1 ? t('Pilih kelas di menu kiri untuk melihat satu kelas saja.', 'Pick a class in the menu to see just that class.') : undefined}/>
      </> : <TaughtClasses classes={one} title={one[0] ? `${one[0].name} · ${one[0].school_name}` : ''}/>}
    </div>
  </ConsoleLayout>
}

// Daftar kelas yang diajar dan muridnya, hanya untuk dilihat. Dipakai Konsol Guru dan Konsol Admin Sekolah.
function TaughtClasses({ classes, title, note }: { classes: TeacherClass[]; title: string; note?: string }) {
  const db = supabase!
  const t = useT()
  const [query, setQuery] = useState('')
  const [books, setBooks] = useState<Record<string, string>>({})
  const needle = query.trim().toLowerCase()
  const classIds = classes.map(c => c.class_id).join(',')
  // Buku latihan tiap murid (perusahaan latihan kelas itu). Yang tanpa judul materi didahulukan sebagai buku utama.
  useEffect(() => {
    let live = true
    if (!classIds) { setBooks({}); return }
    void db.from('companies').select('id,name,practice_class,practice_student').in('practice_class', classIds.split(',')).order('name').then(r => {
      if (!live || r.error) return
      const found: Record<string, string> = {}
      const rows = (r.data ?? []) as { id: string; name: string; practice_class: string; practice_student: string }[]
      for (const row of [...rows].sort((a, b) => Number(a.name.includes(' – ')) - Number(b.name.includes(' – ')))) {
        const key = row.practice_class + ':' + row.practice_student
        if (!found[key]) found[key] = row.id
      }
      setBooks(found)
    })
    return () => { live = false }
  }, [db, classIds])
  const openBook = (id: string) => { sessionStorage.setItem(openBookKey, id); leaveOwner() }
  return <section className="panel stack school-people">
      <div className="actions spread"><h2><BookOpen size={20} aria-hidden="true"/> {title}</h2>
        <Field label={t('Cari murid', 'Search students')}><input type="search" value={query} onChange={e => setQuery(e.target.value)}/></Field></div>
      {note && <p className="muted">{note}</p>}
      {classes.length === 0 ? <p className="muted">{t('Belum ada kelas yang Anda ajar.', 'You are not teaching any class yet.')}</p>
        : classes.map(c => {
          const shown = needle ? c.students.filter(s => [s.name, s.nis, s.email].some(v => v?.toLowerCase().includes(needle))) : c.students
          return <details key={c.class_id} className="class-block" open={classes.length <= 3 || Boolean(needle)}>
            <summary><strong>{c.name}</strong> · {c.school_name}{c.academic_year ? ` · ${c.academic_year}` : ''} · {c.students.length} {t('murid', 'students')}</summary>
            {shown.length === 0 ? <p className="muted">{needle ? t('Tidak ada murid yang cocok.', 'No matching students.') : t('Belum ada murid.', 'No students yet.')}</p>
              : <DataTable headers={[t('Nama', 'Name'), 'NIS', 'Email', '']}
                rows={shown.map(s => {
                  const book = books[c.class_id + ':' + s.user_id]
                  return { key: s.user_id, cells: [s.name, s.nis ?? '—', s.email ?? '—',
                    book ? <button className="link-button" onClick={() => openBook(book)}
                      aria-label={t('Buka buku latihan ', 'Open practice book of ') + s.name}><BookOpenCheck size={15}/> {t('Buka buku', 'Open book')}</button> : '—'] }
                })}/>}
          </details>
        })}
    </section>
}
