import { useEffect, useState } from 'react'
import { BookOpen, Building2, CalendarDays, ClipboardList, FileChartColumn, GraduationCap, LayoutDashboard, List, Scale, ScrollText, Settings } from 'lucide-react'
import { Accounting } from './Accounting'
import { supabase, today, unwrap, type Classroom, type Company, type Edition, type School } from './data'
import { ActionForm, DataTable, Field, Notice, useT } from './ui'

const links = [
  ['home','Ringkasan','Overview',LayoutDashboard], ['accounts','Daftar akun','Chart of accounts',List],
  ['journal','Jurnal','Journal',BookOpen], ['ledger','Buku besar','General ledger',ClipboardList],
  ['trial','Neraca saldo','Trial balance',Scale], ['income','Laba rugi','Income statement',FileChartColumn],
  ['balance','Neraca','Balance sheet',FileChartColumn], ['periods','Periode','Periods',CalendarDays],
  ['audit','Jejak audit','Audit trail',ScrollText], ['setup','Pengaturan','Company setup',Settings],
  ['school','Sekolah dan kelas','Schools and classes',GraduationCap],
] as const
type Section = typeof links[number][0]
type Membership = { company_id: string; role_id: string }
type Profile = { display_name: string; edition: Edition }
type Admin = { companies: number; schools: number; profiles: number }
const uuidPattern = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'
const get = (form: FormData, key: string) => String(form.get(key) ?? '').trim()
const roleNames: Record<string, [string,string]> = {
  owner: ['Pemilik','Owner'], accountant: ['Akuntan','Accountant'], viewer: ['Pembaca','Viewer'],
  school_admin: ['Admin Sekolah','School Admin'], teacher: ['Guru','Teacher'], student: ['Siswa','Student'],
}
function membershipEdition(role: string): Edition {
  return role === 'school_admin' || role === 'teacher' || role === 'student' ? 'education' : 'business'
}
function Templates() {
  const t = useT()
  return <Field label={t('Template akun', 'Account template')}><select name="template">
    <option value="service">{t('Jasa','Service')}</option><option value="trading">{t('Dagang','Trading')}</option>
    <option value="manufacturing">{t('Manufaktur','Manufacturing')}</option></select></Field>
}
function SchoolTools({ user, schools, classes, refresh }: { user: string; schools: School[]; classes: Classroom[]; refresh: () => void }) {
  const db = supabase!
  const t = useT()
  const manageable = classes.filter(room => room.teacher_id === user || schools.some(s => s.id === room.school_id))
  return <section className="panel stack">
    <DataTable headers={[t('Kelas','Class'),t('ID guru','Teacher ID')]} rows={classes.map(room => ({ key: room.id, cells: [room.name,room.teacher_id] }))}/>
    {schools.length > 0 && <details><summary>{t('Buat kelas','Create class')}</summary>
      <ActionForm label={t('Simpan kelas','Save class')} onSubmit={async form => {
        unwrap(await db.rpc('kas_class', { school: get(form,'school'), teacher: get(form,'teacher'), class_name: get(form,'name') }))
        refresh()
      }}><div className="fields">
        <Field label={t('Sekolah','School')}><select name="school">{schools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label={t('Nama kelas','Class name')}><input name="name" required maxLength={120}/></Field>
        <Field label={t('ID akun guru','Teacher account ID')}><input name="teacher" required pattern={uuidPattern}/></Field>
      </div></ActionForm></details>}
    {manageable.length > 0 && <details><summary>{t('Daftarkan siswa dan buat perusahaan latihan','Enroll student and create practice company')}</summary>
      <ActionForm label={t('Daftarkan siswa','Enroll student')} onSubmit={async form => {
        unwrap(await db.rpc('kas_enroll', { classroom: get(form,'classroom'), student: get(form,'student'),
          company_name: get(form,'name'), account_template: get(form,'template'), fiscal_year: Number(get(form,'year')) }))
        refresh()
      }}><div className="fields">
        <Field label={t('Kelas','Class')}><select name="classroom">{manageable.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label={t('ID akun siswa','Student account ID')}><input name="student" required pattern={uuidPattern}/></Field>
        <Field label={t('Nama perusahaan latihan','Practice company name')}><input name="name" required maxLength={120}/></Field>
        <Templates/>
        <Field label={t('Tahun buku','Fiscal year')}><input name="year" type="number" required min={1900} max={9998} defaultValue={today().slice(0,4)}/></Field>
      </div></ActionForm></details>}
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
  const [schools, setSchools] = useState<School[]>([])
  const [classes, setClasses] = useState<Classroom[]>([])
  const [admin, setAdmin] = useState<Admin | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [version, setVersion] = useState(0)
  const refresh = () => setVersion(v => v + 1)
  const edition = editionOverride ?? entryEdition ?? profile?.edition
  const education = edition === 'education'
  const alternate = education ? 'business' : 'education'
  const companies = availableCompanies.filter(company => members.some(member =>
    member.company_id === company.id && membershipEdition(member.role_id) === edition))
  const currentId = companies.some(c => c.id === selected) ? selected : companies[0]?.id ?? ''
  const current = companies.find(c => c.id === currentId)
  const role = members.find(m => m.company_id === currentId)?.role_id
  const canManage = role === 'owner' || role === 'school_admin'
  const canPost = Boolean(role && role !== 'viewer')
  const taughtClasses = classes.filter(room => room.teacher_id === user).length
  const studentCompanies = companies.filter(company =>
    members.some(member => member.company_id === company.id && member.role_id === 'student'))
  useEffect(() => {
    let live = true
    async function load() {
      setError('')
      try {
        const [person, available, membership, campus, grade, platform] = await Promise.all([
          db.from('profiles').select('display_name,edition').eq('id',user).single(),
          db.from('companies').select('id,name,organization_id').order('name'),
          db.from('company_members').select('company_id,role_id').eq('user_id',user),
          db.from('schools').select('id,name').order('name'), db.from('classes').select('id,name,teacher_id,school_id').order('name'),
          db.rpc('kas_admin'),
        ])
        if (!live) return
        const personData = unwrap(person) as Profile
        const membershipData = unwrap(membership)
        const availableData = unwrap(available).filter(c => membershipData.some(m => m.company_id === c.id))
        const campusData = unwrap(campus)
        const platformData = (unwrap(platform) as Admin[])[0] ?? null
        setProfile(personData); setAvailableCompanies(availableData); setMembers(membershipData)
        setSchools(platformData ? [] : campusData); setClasses(unwrap(grade)); setAdmin(platformData)
      } catch (error) { if (live) setError(error instanceof Error ? error.message : String(error)) }
      finally { if (live) setLoading(false) }
    }
    void load()
    return () => { live = false }
  }, [db, user, version])
  const title = links.find(link => link[0] === section)!
  const editionName = education ? 'Education' : 'Business'
  const dashboard = education ? t('Dashboard Education','Education dashboard') : t('Dashboard Business','Business dashboard')
  const heading = section === 'home' ? dashboard : t(title[1],title[2])
  const browserTitle = profile ? `${heading} · KAS ${editionName}` : 'Kingdom Accounting System'
  useEffect(() => {
    document.title = browserTitle
  }, [browserTitle])
  if (!profile) return <main className="workspace-main">
    {error
      ? <Notice error>{error} <button className="link-button" onClick={refresh}>{t('Coba lagi','Retry')}</button></Notice>
      : <p role="status">{t('Memuat ruang kerja…','Loading workspace…')}</p>}
  </main>
  const EditionIcon = education ? GraduationCap : Building2
  return <div className="workspace" data-edition={edition}>
    <aside className="sidebar">
      <div className="edition-identity"><EditionIcon size={22} aria-hidden="true"/><strong>KAS {editionName}</strong></div>
      <button className="edition-switch" onClick={() => {
        setEditionOverride(alternate)
        setSelected('')
        setSection('home')
      }}>{education ? t('Buka ruang Business','Open Business workspace') : t('Buka ruang Education','Open Education workspace')}</button>
      <Field label={education ? t('Ruang praktik aktif','Active practice workspace') : t('Perusahaan aktif','Active company')}><select value={currentId} onChange={e => setSelected(e.target.value)}>
        {!companies.length && <option value="">{education ? t('Belum ada ruang praktik','No practice workspace yet') : t('Belum ada perusahaan','No company yet')}</option>}
        {companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
      </select></Field>
      <nav aria-label={t('Ruang kerja','Workspace')}>
        {links.filter(link => link[0] !== 'school' || education).map(([key,id,en,Icon]) =>
          <button key={key} aria-current={section === key ? 'page' : undefined} onClick={() => setSection(key)}><Icon size={18}/>{key === 'setup' && education ? t('Pengaturan Education','Education setup') : t(id,en)}</button>
        )}
      </nav>
    </aside>
    <main className="workspace-main">
      <header className="page-heading"><p className="eyebrow">{current ? `KAS ${editionName} · ${current.name}` : `KAS ${editionName}`}</p>
        <h1>{heading}</h1></header>
      {error && <Notice error>{error} <button className="link-button" onClick={refresh}>{t('Coba lagi','Retry')}</button></Notice>}
      {loading && <p role="status">{t('Memuat ruang kerja…','Loading workspace…')}</p>}
      {!loading && section === 'home' && <div className="stack">
        <section className="panel stack"><h2>{t('Selamat datang','Welcome')}, {profile?.display_name}</h2>
          <div className="metrics">
            <div><Building2/><span>{t('Perusahaan','Companies')}</span><strong>{companies.length}</strong></div>
            <div><GraduationCap/><span>{t('Peran aktif','Active role')}</span><strong>{roleNames[role ?? ''] ? t(...roleNames[role!]) : '—'}</strong></div>
          </div>
          <p className="muted">{t('ID akun untuk keanggotaan perusahaan atau kelas','Account ID for company or class membership')}</p>
          <code className="account-id">{user}</code>
          {!current && <div><button className="primary" onClick={() => setSection('setup')}>{t('Buka pengaturan','Open setup')}</button></div>}
        </section>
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
        {education && studentCompanies.length > 0 && <DashboardCard
          title={t('Dashboard siswa', 'Student dashboard')}
          description={t(`Perusahaan latihan: ${studentCompanies.length}. Buka jurnal untuk mulai mencatat transaksi latihan.`,
            `Practice companies: ${studentCompanies.length}. Open the journal to begin recording practice transactions.`)}
          action={t('Buka jurnal latihan', 'Open practice journal')} onOpen={() => {
            const practice = studentCompanies.find(company => company.id === currentId) ?? studentCompanies[0]
            setSelected(practice.id)
            setSection('journal')
          }}/>}
        {!education && <DashboardCard
          title={t('Pembukuan perusahaan', 'Company bookkeeping')}
          description={t('Gunakan pemilih perusahaan untuk berpindah buku atau buka pengaturan untuk menyiapkan perusahaan.',
            'Use the company selector to switch books or open setup to configure a company.')}
          action={t('Buka pengaturan perusahaan', 'Open company setup')} onOpen={() => setSection('setup')}/>}
        {admin && <section className="panel stack"><h2>Super Admin</h2>
          <div className="metrics"><div><span>{t('Perusahaan','Companies')}</span><strong>{admin.companies}</strong></div>
          <div><span>{t('Sekolah','Schools')}</span><strong>{admin.schools}</strong></div>
          <div><span>{t('Pengguna','Users')}</span><strong>{admin.profiles}</strong></div></div>
        </section>}
      </div>}
      {!loading && section === 'setup' && <section className="panel stack">
        <h2>{education ? t('Siapkan ruang kerja sekolah','Set up a school workspace') : t('Buat perusahaan','Create a company')}</h2>
        <ActionForm label={t('Buat ruang kerja','Create workspace')} onSubmit={async form => {
          const id = unwrap(await db.rpc('kas_company', { company_name: get(form,'name'), account_template: get(form,'template'), edition_name: edition }))
          setSelected(id)
          refresh()
        }}><div className="fields">
          <Field label={education ? t('Nama sekolah','School name') : t('Nama perusahaan','Company name')}><input name="name" required maxLength={120}/></Field>
          <Templates/>
        </div></ActionForm>
        {!education && role === 'owner' && <details key={currentId}><summary>{t('Atur anggota perusahaan','Assign company member')}</summary>
          <ActionForm label={t('Simpan peran','Save role')} onSubmit={async form => {
            unwrap(await db.rpc('kas_member', { target: currentId, member: get(form,'member'), member_role: get(form,'role') }))
          }}><div className="fields">
            <Field label={t('ID akun anggota','Member account ID')}><input name="member" required pattern={uuidPattern}/></Field>
            <Field label={t('Peran','Role')}><select name="role"><option value="accountant">{t('Akuntan','Accountant')}</option><option value="viewer">{t('Pembaca','Viewer')}</option></select></Field>
          </div></ActionForm></details>}
      </section>}
      {!loading && section === 'school' && education && <SchoolTools user={user} schools={schools} classes={classes} refresh={refresh}/>}
      {section !== 'home' && section !== 'setup' && section !== 'school' && (current
        ? <Accounting key={currentId + ':' + section} company={currentId} section={section} canManage={canManage} canPost={canPost}/>
        : !loading && <div className="panel stack"><p>{t('Buat perusahaan atau minta akses dari pengelola untuk memulai.', 'Create a company or request access from its manager to get started.')}</p><div><button className="primary" onClick={() => setSection('setup')}>{t('Buka pengaturan','Open setup')}</button></div></div>)}
    </main>
  </div>
}
