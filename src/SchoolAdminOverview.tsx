import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, BookMarked, BookOpen, ClipboardList, GraduationCap, Library, Search, School as SchoolIcon, UserCheck, Users } from 'lucide-react'
import { supabase } from './data'
import { staffChanged } from './Approvals'
import { buildOverview, type Overview, type OverviewPeople, type OverviewTree } from './schoolOverview'
import { DataTable, Notice, errorText, useT } from './ui'
import { CreateClassForm } from './SchoolSetup'

// Data pantauan sekolah milik admin: guru, kelas, murid (kas_school_people per sekolah) dan
// mata pelajaran serta tugas (kas_practice_tree). Dimuat ulang saat guru disetujui/dikeluarkan.
export function useSchoolOverview(schools: { id: string; name: string }[], version: number) {
  const db = supabase!
  const [people, setPeople] = useState<Record<string, OverviewPeople>>({})
  const [tree, setTree] = useState<OverviewTree | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [again, setAgain] = useState(0)
  const ids = schools.map(s => s.id).join(',')
  useEffect(() => {
    const reload = () => setAgain(v => v + 1)
    window.addEventListener(staffChanged, reload)
    return () => window.removeEventListener(staffChanged, reload)
  }, [])
  useEffect(() => {
    let live = true
    const list = ids ? ids.split(',') : []
    void Promise.all([db.rpc('kas_practice_tree'), ...list.map(id => db.rpc('kas_school_people', { school: id }))]).then(([treeResult, ...results]) => {
      if (!live) return
      const failed = [treeResult, ...results].find(r => r.error)
      setError(failed?.error?.message ?? '')
      setTree(treeResult.error ? null : treeResult.data as OverviewTree)
      setPeople(Object.fromEntries(results.flatMap((r, i) => r.error ? [] : [[list[i], r.data as OverviewPeople]])))
      setLoaded(true)
    })
    return () => { live = false }
  }, [db, ids, version, again])
  const overview = useMemo(() => buildOverview(schools, people, tree), [schools, people, tree])
  return { overview, loaded, error }
}

type Go = (section: string) => void

export function SchoolOverviewPanel({ overview, loaded, error, onGo }: { overview: Overview; loaded: boolean; error: string; onGo: Go }) {
  const t = useT()
  if (!loaded) return <p className="muted" role="status">{t('Memuat ringkasan sekolah…', 'Loading school overview…')}</p>
  const { totals, attention } = overview
  const issues = attention.pendingTeachers.length + attention.emptyClasses.length + attention.noSubjectClasses.length + attention.quietClasses.length
  const names = (list: { name: string }[]) => list.slice(0, 6).map(c => c.name).join(', ') + (list.length > 6 ? t(` dan ${list.length - 6} lainnya`, ` and ${list.length - 6} more`) : '')
  return <div className="stack">
    {error && <Notice error>{errorText(t, error)}</Notice>}
    <section className="kpis kpis-five" aria-label={t('Ringkasan sekolah', 'School summary')}>
      <button type="button" className="kpi kpi-link" onClick={() => onGo('orang')}><Users/><span>{t('Guru aktif', 'Active teachers')}</span><strong>{totals.teachers}</strong>
        {totals.pending > 0 && <small>{t(`${totals.pending} menunggu persetujuan`, `${totals.pending} awaiting approval`)}</small>}</button>
      <button type="button" className="kpi kpi-link" onClick={() => onGo('kelas-sekolah')}><BookOpen/><span>{t('Kelas', 'Classes')}</span><strong>{totals.classes}</strong></button>
      <button type="button" className="kpi kpi-link" onClick={() => onGo('orang')}><GraduationCap/><span>{t('Murid', 'Students')}</span><strong>{totals.students}</strong></button>
      <button type="button" className="kpi kpi-link" onClick={() => onGo('mapel')}><Library/><span>{t('Mata pelajaran', 'Subjects')}</span><strong>{totals.subjects}</strong></button>
      <button type="button" className="kpi kpi-link" onClick={() => onGo('kelas-sekolah')}><ClipboardList/><span>{t('Tugas diterbitkan', 'Published assignments')}</span><strong>{totals.published}</strong>
        {totals.drafts > 0 && <small>{t(`${totals.drafts} masih draf`, `${totals.drafts} still drafts`)}</small>}</button>
    </section>

    <section className="panel stack">
      <h2><AlertTriangle size={20} aria-hidden="true"/> {t('Perlu perhatian', 'Needs attention')}</h2>
      {issues === 0 ? <p className="muted">{t('Semua beres: tidak ada guru yang menunggu, dan setiap kelas sudah punya murid, mata pelajaran, dan tugas.',
        'All good: no teachers waiting, and every class has students, subjects and assignments.')}</p>
        : <ul className="attention-list">
          {attention.pendingTeachers.length > 0 && <li><UserCheck size={16} aria-hidden="true"/><span>
            {t(`${attention.pendingTeachers.length} guru menunggu persetujuan Anda: `, `${attention.pendingTeachers.length} teachers await your approval: `)}
            <strong>{names(attention.pendingTeachers)}</strong>. <button className="link-button" onClick={() => onGo('persetujuan')}>{t('Buka persetujuan', 'Open approvals')}</button></span></li>}
          {attention.emptyClasses.length > 0 && <li><GraduationCap size={16} aria-hidden="true"/><span>
            {t(`${attention.emptyClasses.length} kelas belum punya murid: `, `${attention.emptyClasses.length} classes have no students: `)}<strong>{names(attention.emptyClasses)}</strong>.</span></li>}
          {attention.noSubjectClasses.length > 0 && <li><Library size={16} aria-hidden="true"/><span>
            {t(`${attention.noSubjectClasses.length} kelas belum diisi mata pelajaran oleh gurunya: `, `${attention.noSubjectClasses.length} classes have no subject yet: `)}<strong>{names(attention.noSubjectClasses)}</strong>.</span></li>}
          {attention.quietClasses.length > 0 && <li><ClipboardList size={16} aria-hidden="true"/><span>
            {t(`${attention.quietClasses.length} kelas sudah punya murid tetapi belum ada tugas yang diterbitkan: `, `${attention.quietClasses.length} classes have students but no published assignment: `)}<strong>{names(attention.quietClasses)}</strong>.</span></li>}
        </ul>}
    </section>

    <section className="panel stack">
      <h2><SchoolIcon size={20} aria-hidden="true"/> {overview.schools.length > 1 ? t('Sekolah Anda', 'Your schools') : t('Sekolah', 'School')}</h2>
      <DataTable headers={[t('Sekolah', 'School'), t('Guru', 'Teachers'), t('Kelas', 'Classes'), t('Murid', 'Students'), t('Mata pelajaran', 'Subjects'), t('Tugas terbit', 'Published')]}
        rows={overview.schools.map(s => ({ key: s.school_id, cells: [<strong>{s.school_name}</strong>,
          <span>{s.teachers}{s.pending > 0 && <> <span className="badge warn">{t(`${s.pending} menunggu`, `${s.pending} pending`)}</span></>}</span>,
          String(s.classes), String(s.students), String(s.subjects), String(s.published)] }))}/>
    </section>
  </div>
}

export function SchoolClassesPanel({ overview, loaded, error, schools, onChanged }: { overview: Overview; loaded: boolean; error: string
  schools: { id: string; name: string }[]; onChanged: () => void }) {
  const t = useT()
  const [query, setQuery] = useState('')
  if (!loaded) return <p className="muted" role="status">{t('Memuat kelas…', 'Loading classes…')}</p>
  const q = query.trim().toLowerCase()
  const many = overview.schools.length > 1
  const shown = q ? overview.classes.filter(c => [c.name, c.teacher_name, c.school_name, c.grade, c.academic_year, ...c.subjects].some(v => v?.toLowerCase().includes(q))) : overview.classes
  return <section className="panel stack">
    <div className="actions spread">
      <h2><BookOpen size={20} aria-hidden="true"/> {t('Semua kelas di sekolah', 'All classes at the school')} ({overview.classes.length})</h2>
      <label className="search-box"><Search size={15} aria-hidden="true"/><input type="search" value={query} onChange={e => setQuery(e.target.value)}
        placeholder={t('Cari kelas, guru, atau mapel', 'Search class, teacher or subject')} aria-label={t('Cari kelas, guru, atau mapel', 'Search class, teacher or subject')}/></label>
    </div>
    <p className="muted">{t('Setiap kelas beserta guru pengajar, mata pelajaran, jumlah murid, dan tugasnya. Untuk mengeluarkan murid atau guru, buka menu Guru dan murid.',
      'Every class with its teacher, subjects, students and assignments. To remove a student or teacher, open Teachers and students.')}</p>
    {error && <Notice error>{errorText(t, error)}</Notice>}
    {schools.length > 0 && <details><summary>{t('Buat kelas baru', 'Create a new class')}</summary>
      <CreateClassForm schools={schools} canPickTeacher onSaved={onChanged}/></details>}
    {overview.classes.length === 0 ? <p className="muted">{t('Belum ada kelas. Buat kelas di atas, atau guru membuatnya di ruang kerja.', 'No classes yet. Teachers create classes in the workspace.')}</p>
      : <DataTable headers={[t('Kelas', 'Class'), ...(many ? [t('Sekolah', 'School')] : []), t('Guru', 'Teacher'), t('Mata pelajaran', 'Subjects'), t('Murid', 'Students'), t('Tugas', 'Assignments')]}
        rows={shown.map(c => ({ key: c.class_id, cells: [
          <span className="user-cell"><strong>{c.name}</strong><small>{[c.grade, c.academic_year].filter(Boolean).join(' · ') || '—'}</small></span>,
          ...(many ? [c.school_name] : []),
          c.teacher_name ?? '—',
          c.subjects.length ? <span className="badges">{c.subjects.map(s => <span key={s} className="badge admin">{s}</span>)}</span>
            : <span className="badge warn">{t('Belum diisi', 'Not set')}</span>,
          String(c.students),
          <span className="user-cell"><span>{t(`${c.published} terbit`, `${c.published} published`)}{c.closed ? t(` · ${c.closed} ditutup`, ` · ${c.closed} closed`) : ''}</span>
            {c.drafts > 0 && <small>{t(`${c.drafts} draf`, `${c.drafts} drafts`)}</small>}</span>] }))}/>}
  </section>
}

export function SchoolSubjectsPanel({ overview, loaded, error }: { overview: Overview; loaded: boolean; error: string }) {
  const t = useT()
  if (!loaded) return <p className="muted" role="status">{t('Memuat mata pelajaran…', 'Loading subjects…')}</p>
  const many = overview.schools.length > 1
  const missing = overview.attention.noSubjectClasses
  return <section className="panel stack">
    <h2><BookMarked size={20} aria-hidden="true"/> {t('Mata pelajaran', 'Subjects')} ({overview.subjects.length})</h2>
    <p className="muted">{t('Mata pelajaran diketik oleh guru di tiap kelas (ruang kerja, Kelas & Tugas). Di sini Anda melihat mapel apa saja yang diajarkan, di kelas mana, oleh siapa, dan berapa tugasnya.',
      'Teachers type the subjects for each class in the workspace. Here you see which subjects are taught, in which class, by whom, and how many assignments they have.')}</p>
    {error && <Notice error>{errorText(t, error)}</Notice>}
    {overview.subjects.length === 0 ? <p className="muted">{t('Belum ada mata pelajaran di kelas mana pun.', 'No subjects in any class yet.')}</p>
      : <DataTable headers={[t('Mata pelajaran', 'Subject'), t('Kelas', 'Classes'), t('Guru', 'Teachers'), t('Murid', 'Students'), t('Tugas', 'Assignments')]}
        rows={overview.subjects.map(s => ({ key: s.key, cells: [<strong>{s.name}</strong>,
          <span className="badges">{s.classes.map(c => <span key={c.class_id} className="badge">{c.name}{many ? ` · ${c.school_name}` : ''}</span>)}</span>,
          s.teachers.join(', ') || '—', String(s.students),
          <span className="user-cell"><span>{t(`${s.published} terbit`, `${s.published} published`)}</span>{s.drafts > 0 && <small>{t(`${s.drafts} draf`, `${s.drafts} drafts`)}</small>}</span>] }))}/>}
    {missing.length > 0 && <Notice>{t(`Kelas tanpa mata pelajaran: ${missing.map(c => c.name).join(', ')}. Minta guru kelasnya mengisi mata pelajaran.`,
      `Classes without a subject: ${missing.map(c => c.name).join(', ')}. Ask their teachers to add subjects.`)}</Notice>}
  </section>
}
