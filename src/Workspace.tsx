import { useEffect, useRef, useState } from 'react'
import { BookOpen, Building2, CalendarDays, ClipboardCheck, ClipboardList, FileChartColumn, GraduationCap, LayoutDashboard, List, Plus, Scale, ScrollText,
  UserCog, Wand2 } from 'lucide-react'
import { Accounting } from './Accounting'
import { Assignments } from './Assignments'
import { CommandCentre } from './CommandCentre'
import { SetupAssistant, templateNames, type Settings } from './SetupAssistant'
import { supabase, today, unwrap, type Classroom, type Edition, type School } from './data'
import { ActionForm, DataTable, Field, Notice, useT } from './ui'

const links = [
  ['home','Command Centre','Command Centre',LayoutDashboard,'main'], ['setup','Setup perusahaan','Company setup',Wand2,'main'],
  ['tasks','Tugas dan penilaian','Assignments and grading',ClipboardCheck,'education'],
  ['accounts','Daftar akun','Accounts list',List,'accounts'], ['journal','Jurnal','Journal',BookOpen,'accounts'],
  ['ledger','Buku besar','General ledger',ClipboardList,'accounts'], ['trial','Neraca saldo','Trial balance',Scale,'accounts'],
  ['income','Laba rugi','Income statement',FileChartColumn,'reports'], ['balance','Neraca','Balance sheet',FileChartColumn,'reports'],
  ['periods','Periode','Periods',CalendarDays,'settings'], ['members','Pengguna dan hak akses','Users and permissions',UserCog,'settings'],
  ['audit','Jejak audit','Audit trail',ScrollText,'settings'], ['company','Perusahaan baru','New company',Plus,'settings'],
  ['school','Sekolah dan kelas','Schools and classes',GraduationCap,'settings'],
] as const
const groups: Record<string, [string, string]> = {
  main: ['', ''], education: ['Kelas', 'Classroom'], accounts: ['Accounts', 'Accounts'], reports: ['Reports', 'Reports'],
  settings: ['Settings & Utilities', 'Settings & Utilities'],
}
type Section = typeof links[number][0]
type Company = { id: string; name: string; organization_id: string; template: string }
type Membership = { company_id: string; role_id: string }
type Member = { user_id: string; display_name: string; role_id: string }
type Profile = { display_name: string; edition: Edition }
const reports: Section[] = ['trial', 'income', 'balance', 'ledger']
const uuidPattern = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'
const get = (form: FormData, key: string) => String(form.get(key) ?? '').trim()
export const roleNames: Record<string, [string,string]> = {
  owner: ['Owner Perusahaan','Company Owner'], manager: ['Manager','Manager'], accountant: ['Accounting','Accounting'],
  cashier: ['Kasir','Cashier'], staff: ['Staff','Staff'], auditor: ['Auditor','Auditor'], viewer: ['Pembaca','Viewer'],
  school_admin: ['Admin Sekolah','School Admin'], teacher: ['Guru','Teacher'], student: ['Siswa','Student'],
}
const businessRoles = ['manager','accountant','cashier','staff','auditor','viewer'] as const
const roleHelp: Record<string, [string, string]> = {
  manager: ['Pengawasan dan persetujuan; dapat posting.', 'Oversight and approval; can post.'],
  accountant: ['Pencatatan dan laporan.', 'Recording and reports.'],
  cashier: ['Penerimaan dan pembayaran; dapat posting.', 'Receipts and payments; can post.'],
  staff: ['Pencatatan sesuai tugas; dapat posting.', 'Task-based recording; can post.'],
  auditor: ['Pemeriksaan dengan akses baca.', 'Read-only review.'],
  viewer: ['Hanya melihat.', 'View only.'],
}
function membershipEdition(role: string): Edition {
  return role === 'school_admin' || role === 'teacher' || role === 'student' ? 'education' : 'business'
}
function Templates({ education }: { education: boolean }) {
  const t = useT()
  const options = education ? ['service','trading','manufacturing'] : Object.keys(templateNames)
  return <Field label={t('Jenis usaha / template akun', 'Business type / account template')}><select name="template">
    {options.map(key => <option key={key} value={key}>{t(templateNames[key][0], templateNames[key][1])}</option>)}</select></Field>
}
const gradeOptions = ['X', 'XI', 'XII'] as const
function currentYearLabel() {
  const now = new Date(), year = now.getFullYear()
  return now.getMonth() >= 6 ? `${year}/${year + 1}` : `${year - 1}/${year}`
}
type EnrollResult = { email: string; status: string; user_id: string | null }
const enrollStatus: Record<string, [string, string]> = {
  enrolled: ['Terdaftar', 'Enrolled'], already: ['Sudah di kelas', 'Already in class'],
  not_found: ['Belum punya akun KAS', 'No KAS account yet'], invalid_student: ['Guru/admin tidak bisa jadi siswa', 'Teacher/admin cannot be a student'],
  error: ['Gagal', 'Failed'],
}
function SchoolTools({ user, schools, classes, refresh }: { user: string; schools: School[]; classes: Classroom[]; refresh: () => void }) {
  const db = supabase!
  const t = useT()
  const manageable = classes.filter(room => room.teacher_id === user || schools.some(s => s.id === room.school_id))
  const [results, setResults] = useState<EnrollResult[]>([])
  return <section className="panel stack">
    <DataTable headers={[t('Kelas','Class'),t('Tingkat','Grade'),t('Tahun ajaran','Academic year'),t('ID guru','Teacher ID')]}
      rows={classes.map(room => ({ key: room.id, cells: [room.name, room.grade ?? '—', room.academic_year ?? '—', room.teacher_id] }))}/>
    {schools.length > 0 && <details><summary>{t('Buat kelas','Create class')}</summary>
      <ActionForm label={t('Simpan kelas','Save class')} onSubmit={async form => {
        const id = unwrap(await db.rpc('kas_class', { school: get(form,'school'), teacher: get(form,'teacher'), class_name: get(form,'name') }))
        unwrap(await db.rpc('kas_class_details', { classroom: id, class_grade: get(form,'grade') || null, year_label: get(form,'year') || null }))
        refresh()
      }}><div className="fields">
        <Field label={t('Sekolah','School')}><select name="school">{schools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label={t('Nama kelas','Class name')}><input name="name" required maxLength={120} placeholder="XI AKL 1"/></Field>
        <Field label={t('Tingkat','Grade')}><select name="grade">{gradeOptions.map(g => <option key={g} value={g}>{g}</option>)}</select></Field>
        <Field label={t('Tahun ajaran','Academic year')}><input name="year" required pattern="[0-9]{4}/[0-9]{4}" defaultValue={currentYearLabel()}/></Field>
        <Field label={t('ID akun guru','Teacher account ID')}><input name="teacher" required pattern={uuidPattern}/></Field>
      </div></ActionForm></details>}
    {manageable.length > 0 && <details><summary>{t('Ubah tingkat dan tahun ajaran kelas','Edit class grade and academic year')}</summary>
      <ActionForm label={t('Simpan','Save')} onSubmit={async form => {
        unwrap(await db.rpc('kas_class_details', { classroom: get(form,'classroom'), class_grade: get(form,'grade') || null, year_label: get(form,'year') || null }))
        refresh()
      }}><div className="fields">
        <Field label={t('Kelas','Class')}><select name="classroom">{manageable.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label={t('Tingkat','Grade')}><select name="grade">{gradeOptions.map(g => <option key={g} value={g}>{g}</option>)}</select></Field>
        <Field label={t('Tahun ajaran','Academic year')}><input name="year" required pattern="[0-9]{4}/[0-9]{4}" defaultValue={currentYearLabel()}/></Field>
      </div></ActionForm></details>}
    {manageable.length > 0 && <details><summary>{t('Daftarkan banyak siswa sekaligus (dari daftar email)','Enroll many students at once (from an email list)')}</summary>
      <p className="muted">{t('Siswa harus sudah membuat akun KAS (boleh memakai email belajar.id). Setiap siswa otomatis mendapat perusahaan latihan "Latihan <nama>".',
        'Students must already have a KAS account (belajar.id email is fine). Each student automatically gets a practice company "Latihan <name>".')}</p>
      <ActionForm label={t('Daftarkan siswa','Enroll students')} onSubmit={async form => {
        const emails = get(form,'emails').split(/[\s,;]+/).map(e => e.trim()).filter(Boolean)
        if (!emails.length) throw new Error(t('Masukkan minimal satu email.', 'Enter at least one email.'))
        if (emails.length > 200) throw new Error(t('Maksimal 200 email sekali daftar.', 'At most 200 emails at a time.'))
        const data = unwrap(await db.rpc('kas_enroll_many', { classroom: get(form,'classroom'), emails,
          account_template: get(form,'template'), fiscal_year: Number(get(form,'year')) })) as EnrollResult[]
        setResults(data)
        refresh()
      }}><div className="fields">
        <Field label={t('Kelas','Class')}><select name="classroom">{manageable.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Templates education/>
        <Field label={t('Tahun buku perusahaan latihan','Practice fiscal year')}><input name="year" type="number" required min={1900} max={9998} defaultValue={today().slice(0,4)}/></Field>
      </div>
      <Field label={t('Email siswa (satu per baris, atau dipisah koma)','Student emails (one per line, or comma-separated)')}><textarea name="emails" rows={6} required/></Field>
      </ActionForm>
      {results.length > 0 && <DataTable headers={['Email', t('Hasil','Result')]} rows={results.map((r, i) => ({ key: r.email + i, cells: [
        r.email, <span className={r.status === 'enrolled' ? 'badge good' : r.status === 'already' ? 'badge' : 'badge warn'}>{t(...(enrollStatus[r.status] ?? [r.status, r.status]))}</span>,
      ] }))}/>}
    </details>}
    {manageable.length > 0 && <details><summary>{t('Daftarkan satu siswa dengan ID akun','Enroll one student by account ID')}</summary>
      <ActionForm label={t('Daftarkan siswa','Enroll student')} onSubmit={async form => {
        unwrap(await db.rpc('kas_enroll', { classroom: get(form,'classroom'), student: get(form,'student'),
          company_name: get(form,'name'), account_template: get(form,'template'), fiscal_year: Number(get(form,'year')) }))
        refresh()
      }}><div className="fields">
        <Field label={t('Kelas','Class')}><select name="classroom">{manageable.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label={t('ID akun siswa','Student account ID')}><input name="student" required pattern={uuidPattern}/></Field>
        <Field label={t('Nama perusahaan latihan','Practice company name')}><input name="name" required maxLength={120}/></Field>
        <Templates education/>
        <Field label={t('Tahun buku','Fiscal year')}><input name="year" type="number" required min={1900} max={9998} defaultValue={today().slice(0,4)}/></Field>
      </div></ActionForm></details>}
  </section>
}

function Members({ company, canManage, me }: { company: string; canManage: boolean; me: string }) {
  const db = supabase!
  const t = useT()
  const [members, setMembers] = useState<Member[]>([])
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let live = true
    void (async () => {
      try { const data = unwrap(await db.rpc('kas_members', { target: company })) as Member[]; if (live) setMembers(data) }
      catch (error) { if (live) setError(error instanceof Error ? error.message : String(error)) }
    })()
    return () => { live = false }
  }, [company, db, version])
  return <section className="panel stack">
    {error && <Notice error>{error}</Notice>}
    <DataTable headers={[t('Pengguna', 'User'), t('Peran', 'Role'), '']} rows={members.map(member => ({ key: member.user_id, cells: [
      member.display_name + (member.user_id === me ? ' (' + t('Anda', 'you') + ')' : ''),
      roleNames[member.role_id] ? t(...roleNames[member.role_id]) : member.role_id,
      canManage && (businessRoles as readonly string[]).includes(member.role_id) ? <button className="link-button" onClick={async () => {
        if (!window.confirm(t('Cabut akses pengguna ini?', 'Remove this user\'s access?'))) return
        try { unwrap(await db.rpc('kas_member_remove', { target: company, member: member.user_id })); setVersion(v => v + 1) }
        catch (error) { setError(error instanceof Error ? error.message : String(error)) }
      }}>{t('Cabut akses', 'Remove')}</button> : '—',
    ] }))}/>
    {canManage && <details><summary>{t('Tambah atau ubah pengguna', 'Add or change a user')}</summary>
      <ActionForm label={t('Simpan peran', 'Save role')} onSubmit={async form => {
        const who = get(form, 'member')
        unwrap(who.includes('@')
          ? await db.rpc('kas_member_email', { target: company, member_email: who, member_role: get(form, 'role') })
          : await db.rpc('kas_member', { target: company, member: who, member_role: get(form, 'role') }))
        setVersion(v => v + 1)
      }}><div className="fields">
        <Field label={t('Email atau ID akun pengguna terdaftar', 'Registered user email or account ID')}><input name="member" required/></Field>
        <Field label={t('Peran', 'Role')}><select name="role">{businessRoles.map(role => <option key={role} value={role}>{t(...roleNames[role])}</option>)}</select></Field>
      </div><ul className="role-help">{businessRoles.map(role => <li key={role}><strong>{t(...roleNames[role])}</strong> — {t(...roleHelp[role])}</li>)}</ul></ActionForm></details>}
  </section>
}

function DashboardCard({ title, description, action, onOpen }: {
  title: string; description: string; action: string; onOpen: () => void
}) {
  return <section className="panel stack">
    <h2>{title}</h2>
    <p>{description}</p>
    <div><button className="secondary" onClick={onOpen}>{action}</button></div>
  </section>
}

export function Workspace({ user, entryEdition }: { user: string; entryEdition?: Edition }) {
  const db = supabase!
  const t = useT()
  const [section, setSection] = useState<Section>('home')
  const [editionOverride, setEditionOverride] = useState<Edition | null>(null)
  const [selected, setSelected] = useState('')
  const [profile, setProfile] = useState<Profile | null>(null)
  const [availableCompanies, setAvailableCompanies] = useState<Company[]>([])
  const [members, setMembers] = useState<Membership[]>([])
  const [settings, setSettings] = useState<Pick<Settings, 'company_id' | 'setup_step' | 'setup_completed_at'>[]>([])
  const [schools, setSchools] = useState<School[]>([])
  const [classes, setClasses] = useState<Classroom[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [version, setVersion] = useState(0)
  const refresh = () => setVersion(v => v + 1)
  const edition = editionOverride ?? entryEdition ?? profile?.edition
  const education = edition === 'education'
  const alternate = education ? 'business' : 'education'
  // KAS fokus Education: ruang Business hanya muncul bagi akun yang sudah punya data Business.
  const hasAlternate = members.some(member => membershipEdition(member.role_id) === alternate)
  const companies = availableCompanies.filter(company => members.some(member =>
    member.company_id === company.id && membershipEdition(member.role_id) === edition))
  const currentId = companies.some(c => c.id === selected) ? selected : companies[0]?.id ?? ''
  const current = companies.find(c => c.id === currentId)
  const currentSettings = settings.find(s => s.company_id === currentId)
  const role = members.find(m => m.company_id === currentId)?.role_id
  const canManage = role === 'owner' || role === 'school_admin'
  const canPost = Boolean(role && !['viewer', 'auditor'].includes(role))
  const taughtClasses = classes.filter(room => room.teacher_id === user).length
  const studentCompanies = companies.filter(company =>
    members.some(member => member.company_id === company.id && member.role_id === 'student'))
  const logged = useRef('')
  const log = (event: string, target: string | null = null, info: Record<string, string> = {}) => {
    void db.rpc('kas_log_activity', { event_name: event, target, info }).then(() => undefined, () => undefined)
  }
  useEffect(() => { log('login', null, { edition: entryEdition ?? '' }) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (currentId && logged.current !== currentId) { logged.current = currentId; log('open_company', currentId) }
  }, [currentId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (currentId && reports.includes(section)) log('view_report', currentId, { report: section })
  }, [section, currentId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let live = true
    async function load() {
      setError('')
      try {
        const [person, available, membership, campus, grade, setup, owned] = await Promise.all([
          db.from('profiles').select('display_name,edition').eq('id',user).single(),
          db.from('companies').select('id,name,organization_id,template').order('name'),
          db.from('company_members').select('company_id,role_id').eq('user_id',user),
          db.from('schools').select('id,name,organization_id').order('name'), db.from('classes').select('id,name,teacher_id,school_id,grade,academic_year').order('name'),
          db.from('company_settings').select('company_id,setup_step,setup_completed_at'),
          db.from('organizations').select('id'),
        ])
        if (!live) return
        const personData = unwrap(person) as Profile
        const membershipData = unwrap(membership)
        const availableData = (unwrap(available) as Company[]).filter(c => membershipData.some(m => m.company_id === c.id))
        setProfile(personData); setAvailableCompanies(availableData); setMembers(membershipData)
        const ownedIds = new Set(unwrap(owned).map(org => org.id))
        setSchools(unwrap(campus).filter(school => ownedIds.has(school.organization_id)))
        setClasses(unwrap(grade)); setSettings(setup.data ?? [])
      } catch (error) { if (live) setError(error instanceof Error ? error.message : String(error)) }
      finally { if (live) setLoading(false) }
    }
    void load()
    return () => { live = false }
  }, [db, user, version])
  const title = links.find(link => link[0] === section)!
  const editionName = education ? 'Education' : 'Business'
  const heading = section === 'home' ? t('Command Centre','Command Centre') : t(title[1],title[2])
  const browserTitle = profile ? `${heading} · KAS ${editionName}` : 'Kingdom Accounting System'
  useEffect(() => {
    document.title = browserTitle
  }, [browserTitle])
  if (!profile) return <main className="workspace-main">
    {error
      ? <Notice error>{error} <button className="link-button" onClick={refresh}>{t('Coba lagi','Retry')}</button></Notice>
      : <p role="status">{t('Memuat ruang kerja…','Loading workspace…')}</p>}
  </main>
  const visible = links.filter(([key]) => {
    if (key === 'school' || key === 'tasks') return education
    if (key === 'members') return !education
    if (key === 'setup') return !education
    return true
  })
  const EditionIcon = education ? GraduationCap : Building2
  const accountingSection = !['home','setup','company','school','members','tasks'].includes(section)
  return <div className="workspace" data-edition={edition}>
    <aside className="sidebar">
      <div className="edition-identity"><EditionIcon size={22} aria-hidden="true"/><strong>KAS {editionName}</strong></div>
      {hasAlternate && <button className="edition-switch" onClick={() => {
        setEditionOverride(alternate)
        setSelected('')
        setSection('home')
      }}>{education ? t('Buka ruang Business','Open Business workspace') : t('Buka ruang Education','Open Education workspace')}</button>}
      <Field label={education ? t('Ruang praktik aktif','Active practice workspace') : t('Perusahaan aktif','Active company')}><select value={currentId} onChange={e => setSelected(e.target.value)}>
        {!companies.length && <option value="">{education ? t('Belum ada ruang praktik','No practice workspace yet') : t('Belum ada perusahaan','No company yet')}</option>}
        {companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
      </select></Field>
      <nav aria-label={t('Ruang kerja','Workspace')}>
        {Object.keys(groups).map(group => {
          const items = visible.filter(link => link[4] === group)
          if (!items.length) return null
          return <div key={group} className="nav-group">
            {groups[group][0] && <p className="nav-label">{t(...groups[group])}</p>}
            {items.map(([key,id,en,Icon]) => <button key={key} aria-current={section === key ? 'page' : undefined} onClick={() => setSection(key)}>
              <Icon size={18}/>{key === 'company' && education ? t('Pengaturan Education','Education setup') : t(id,en)}</button>)}
          </div>
        })}
      </nav>
    </aside>
    <main className="workspace-main">
      <header className="page-heading"><p className="eyebrow">{current ? `KAS ${editionName} · ${current.name}` : `KAS ${editionName}`}</p>
        <h1>{heading}</h1></header>
      {error && <Notice error>{error} <button className="link-button" onClick={refresh}>{t('Coba lagi','Retry')}</button></Notice>}
      {loading && <p role="status">{t('Memuat ruang kerja…','Loading workspace…')}</p>}
      {!loading && section === 'home' && <div className="stack">
        <section className="welcome"><div><h2>{t('Selamat datang','Welcome')}, {profile.display_name}</h2>
          <p>{current ? `${current.name} · ${roleNames[role ?? ''] ? t(...roleNames[role!]) : '—'}` : t('Belum ada perusahaan aktif.','No active company yet.')}</p></div>
          <details className="account-id"><summary>{t('ID akun','Account ID')}</summary><code>{user}</code></details></section>
        {!current && <div className="panel stack"><p>{education
          ? t('Buat sekolah atau minta guru mendaftarkan Anda ke kelas untuk memulai.', 'Create a school or ask a teacher to enroll you to get started.')
          : t('Buat perusahaan pertama Anda untuk memulai Company Setup Assistant.', 'Create your first company to start the Company Setup Assistant.')}</p>
          <div><button className="primary" onClick={() => setSection('company')}>{education ? t('Buka pengaturan','Open setup') : t('Buat perusahaan','Create company')}</button></div></div>}
        {current && !education && currentSettings && !currentSettings.setup_completed_at && <section className="setup-banner">
          <div><strong>Company Setup Assistant</strong><p>{t(`Langkah ${currentSettings.setup_step} dari 9 — lengkapi setup sebelum mulai bertransaksi.`,
            `Step ${currentSettings.setup_step} of 9 — finish setup before you start transacting.`)}</p></div>
          <button className="primary" onClick={() => setSection('setup')}>{t('Lanjutkan setup','Continue setup')}</button></section>}
        {education && schools.length > 0 && <DashboardCard
          title={t('Dashboard sekolah', 'School dashboard')}
          description={t(`Sekolah yang dikelola: ${schools.length}. Kelola kelas dan ruang praktik siswa dari halaman sekolah.`,
            `Schools managed: ${schools.length}. Manage classes and student practice companies on the school page.`)}
          action={t('Kelola sekolah dan kelas', 'Manage schools and classes')} onOpen={() => setSection('school')}/>}
        {education && taughtClasses > 0 && <DashboardCard
          title={t('Dashboard guru', 'Teacher dashboard')}
          description={t(`Kelas yang diajar: ${taughtClasses}. Buka kelas untuk mendaftarkan siswa dan membuat perusahaan latihan.`,
            `Classes taught: ${taughtClasses}. Open your classes to enroll students and create practice companies.`)}
          action={t('Buka kelas', 'Open classes')} onOpen={() => setSection('school')}/>}
        {education && (taughtClasses > 0 || studentCompanies.length > 0) && <DashboardCard
          title={t('Tugas dan penilaian', 'Assignments and grading')}
          description={taughtClasses > 0
            ? t('Buat tugas studi kasus jurnal, pilihan ganda, dan isian. KAS menilai otomatis saat siswa mengumpulkan.', 'Create journal case studies, multiple-choice and short-answer tasks. KAS grades them automatically on submission.')
            : t('Kerjakan tugas dari guru dan lihat nilai Anda.', 'Work on assignments from your teacher and see your grades.')}
          action={t('Buka tugas', 'Open assignments')} onOpen={() => setSection('tasks')}/>}
        {education && studentCompanies.length > 0 && <DashboardCard
          title={t('Dashboard siswa', 'Student dashboard')}
          description={t(`Perusahaan latihan: ${studentCompanies.length}. Buka jurnal untuk mulai mencatat transaksi latihan.`,
            `Practice companies: ${studentCompanies.length}. Open the journal to begin recording practice transactions.`)}
          action={t('Buka jurnal latihan', 'Open practice journal')} onOpen={() => {
            const practice = studentCompanies.find(company => company.id === currentId) ?? studentCompanies[0]
            setSelected(practice.id)
            setSection('journal')
          }}/>}
        {current && <CommandCentre key={currentId} company={currentId} education={education}
          onNavigate={target => setSection(education && (target === 'members' || target === 'setup') ? 'home' : target)}/>}
      </div>}
      {!loading && section === 'setup' && !education && (current
        ? <SetupAssistant key={currentId} company={currentId} name={current.name} template={current.template} canManage={canManage}
            onChange={refresh} onNavigate={target => setSection(target)}/>
        : <div className="panel stack"><p>{t('Buat perusahaan terlebih dahulu.', 'Create a company first.')}</p>
          <div><button className="primary" onClick={() => setSection('company')}>{t('Buat perusahaan','Create company')}</button></div></div>)}
      {!loading && section === 'members' && !education && (current
        ? <Members key={currentId} company={currentId} canManage={role === 'owner'} me={user}/>
        : <Notice>{t('Pilih perusahaan terlebih dahulu.', 'Select a company first.')}</Notice>)}
      {!loading && section === 'company' && <section className="panel stack">
        <h2>{education ? t('Siapkan ruang kerja sekolah','Set up a school workspace') : t('Buat perusahaan','Create a company')}</h2>
        <ActionForm label={t('Buat ruang kerja','Create workspace')} onSubmit={async form => {
          const id = unwrap(await db.rpc('kas_company', { company_name: get(form,'name'), account_template: get(form,'template'), edition_name: edition }))
          setSelected(id)
          refresh()
          if (!education) setSection('setup')
        }}><div className="fields">
          <Field label={education ? t('Nama sekolah','School name') : t('Nama perusahaan','Company name')}><input name="name" required maxLength={120}/></Field>
          <Templates education={education}/>
        </div></ActionForm>
      </section>}
      {!loading && section === 'tasks' && education && <Assignments user={user} classes={classes} schools={schools}/>}
      {!loading && section === 'school' && education && <SchoolTools user={user} schools={schools} classes={classes} refresh={refresh}/>}
      {accountingSection && (current
        ? <Accounting key={currentId + ':' + section} company={currentId} section={section as 'accounts'} canManage={canManage} canPost={canPost}/>
        : !loading && <div className="panel stack"><p>{t('Buat perusahaan atau minta akses dari pengelola untuk memulai.', 'Create a company or request access from its manager to get started.')}</p><div><button className="primary" onClick={() => setSection('company')}>{t('Buka pengaturan','Open setup')}</button></div></div>)}
    </main>
  </div>
}
