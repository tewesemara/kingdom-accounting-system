import { useEffect, useRef, useState } from 'react'
import { BookOpen, CalendarDays, ChevronDown, Menu, X, ClipboardCheck, ClipboardList, FileChartColumn, GraduationCap, LayoutDashboard, List, Plus, Scale, ScrollText, Package, Users, Building2, Receipt, Banknote, Landmark, Factory, Percent, School as SchoolIcon, CircleHelp } from 'lucide-react'
import { Accounting } from './Accounting'
import { Assignments } from './Assignments'
import { CycleReports, type CycleSection } from './CycleReports'
import { Ledgers, type LedgerSection } from './Ledgers'
import { Finance, type FinanceSection } from './Finance'
import { Tahap5, type Tahap5Section } from './Tahap5'
import { Government } from './Government'
import { Guide } from './Guide'
import { CommandCentre } from './CommandCentre'
import { CompanyInfo, CompanyWizard } from './CompanyWizard'
import { ClassCodes, JoinClass, pendingInviteCode } from './ClassCode'
import { nisKey, roleKey } from './Auth'
import { JoinSchool, SchoolTeachers } from './Approvals'
import { supabase, today, unwrap, type Classroom, type School } from './data'
import { ActionForm, DataTable, Field, Notice, useT, errorText } from './ui'

const links = [
  ['home','Beranda','Home',LayoutDashboard,'main','',''],
  ['tasks','Tugas dan penilaian','Assignments and grading',ClipboardCheck,'education','Kerjakan dan nilai tugas','Work on and grade assignments'],
  ['guide','Panduan','Guide',CircleHelp,'education','Cara memakai KAS','How to use KAS'],
  ['school','Sekolah dan kelas','Schools and classes',GraduationCap,'education','Kelas, kode kelas, daftar murid','Classes, class codes, students'],
  ['accounts','Daftar akun','Accounts list',List,'accounts','Bagan akun perusahaan','Chart of accounts'],
  ['journal','Jurnal umum','General journal',BookOpen,'accounts','Catat transaksi harian','Record daily transactions'],
  ['ledger','Buku besar','General ledger',ClipboardList,'accounts','Saldo per akun','Balance per account'],
  ['trial','Neraca saldo','Trial balance',Scale,'accounts','Cek debit = kredit','Check debits = credits'],
  ['worksheet','Kertas kerja','Worksheet',FileChartColumn,'accounts','Neraca lajur dan penyesuaian','Worksheet and adjustments'],
  ['contacts','Buku pembantu','Subsidiary ledgers',Users,'trading','Piutang dan utang per pelanggan/pemasok','Receivables and payables per customer/supplier'],
  ['specialjournal','Jurnal khusus','Special journals',BookOpen,'trading','Penjualan, pembelian, kas masuk/keluar','Sales, purchases, cash receipts/payments'],
  ['inventory','Kartu persediaan','Stock cards',Package,'trading','FIFO dan rata-rata','FIFO and average'],
  ['pettycash','Kas kecil','Petty cash',Receipt,'cash','Dana tetap dan pengisian','Imprest fund and replenishment'],
  ['bankrec','Rekonsiliasi bank','Bank reconciliation',Banknote,'cash','Cocokkan rekening koran','Match the bank statement'],
  ['assets','Aset tetap','Fixed assets',Building2,'cash','Penyusutan aset','Asset depreciation'],
  ['longterm','Utang jangka panjang','Long-term liabilities',Landmark,'cash','Obligasi dan pinjaman','Bonds and loans'],
  ['costing','Manufaktur','Manufacturing',Factory,'special','Harga pokok pesanan/proses','Job order/process costing'],
  ['tax','Perpajakan','Taxation',Percent,'special','PPh dan PPN','Income tax and VAT'],
  ['government','Instansi pemerintah','Government entity',SchoolIcon,'special','Akuntansi SAP','Government accounting (SAP)'],
  ['income','Laba rugi','Income statement',FileChartColumn,'reports','Pendapatan dikurangi beban','Revenue less expenses'],
  ['equity','Perubahan ekuitas','Changes in equity',FileChartColumn,'reports','Modal awal sampai akhir','Opening to closing equity'],
  ['balance','Neraca','Balance sheet',FileChartColumn,'reports','Aset, liabilitas, ekuitas','Assets, liabilities, equity'],
  ['cashflow','Arus kas','Cash flow',FileChartColumn,'reports','Kas masuk dan keluar','Cash in and out'],
  ['companyinfo','Informasi perusahaan','Company information',Building2,'settings','Nama, alamat, tahun buku','Name, address, fiscal year'],
  ['company','Buat perusahaan baru','New company',Plus,'settings','Ruang praktik baru','New practice workspace'],
  ['periods','Periode','Periods',CalendarDays,'settings','Buka dan kunci periode','Open and lock periods'],
  ['audit','Jejak audit','Audit trail',ScrollText,'settings','Riwayat perubahan data','History of data changes'],
] as const
// Menu atas ala MYOB: satu baris menu utama, tiap menu membuka daftar halaman.
const groups: Record<string, [string, string]> = {
  main: ['Beranda', 'Home'], education: ['Kelas', 'Classroom'], accounts: ['Akuntansi', 'Accounting'], trading: ['Dagang', 'Trading'],
  cash: ['Kas dan bank', 'Cash and bank'], special: ['Akuntansi khusus', 'Specialised'], reports: ['Laporan', 'Reports'],
  settings: ['Pengaturan', 'Settings'],
}
type LinkRow = typeof links[number]
type Section = typeof links[number][0]
type Company = { id: string; name: string; organization_id: string; template: string }
type Membership = { company_id: string; role_id: string }
type Profile = { display_name: string; student_number: string | null; account_role: 'teacher' | 'student' | 'school_admin' | null; approval: 'pending' | 'approved' | 'rejected' | null }
const reports: Section[] = ['trial', 'income', 'balance', 'ledger', 'worksheet', 'equity', 'cashflow']
const cycleSections: Section[] = ['worksheet', 'equity', 'cashflow']
const ledgerSections: Section[] = ['contacts', 'specialjournal', 'inventory']
const financeSections: Section[] = ['pettycash', 'bankrec', 'assets', 'longterm']
const tahap5Sections: Section[] = ['costing', 'tax']
const get = (form: FormData, key: string) => String(form.get(key) ?? '').trim()
export const roleNames: Record<string, [string,string]> = {
  school_admin: ['Admin Sekolah','School Admin'], teacher: ['Guru','Teacher'], student: ['Siswa','Student'],
}
// Template akun yang dipakai kurikulum AKL: perusahaan jasa, dagang, dan manufaktur.
const templateNames: Record<string, [string, string]> = {
  service: ['Perusahaan jasa', 'Service company'], trading: ['Perusahaan dagang', 'Trading company'], manufacturing: ['Perusahaan manufaktur', 'Manufacturing company'],
  government: ['Instansi pemerintah (SAP)', 'Government entity (SAP)'],
}
function Templates() {
  const t = useT()
  return <Field label={t('Jenis perusahaan / template akun', 'Company type / account template')}><select name="template">
    {Object.keys(templateNames).map(key => <option key={key} value={key}>{t(...templateNames[key])}</option>)}</select></Field>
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
  pending: ['Menunggu siswa mendaftar (otomatis masuk kelas)', 'Waiting for sign-up (joins automatically)'],
  invalid_email: ['Format email salah', 'Invalid email'],
  error: ['Gagal', 'Failed'],
}
function SchoolTools({ user, schools, teachingSchools, classes, refresh }: { user: string; schools: School[]; teachingSchools: School[]; classes: Classroom[]; refresh: () => void }) {
  const classSchools = [...schools, ...teachingSchools]
  const db = supabase!
  const t = useT()
  const manageable = classes.filter(room => room.teacher_id === user || schools.some(s => s.id === room.school_id))
  const [results, setResults] = useState<EnrollResult[]>([])
  const [pending, setPending] = useState<{ class_id: string; email: string; created_at: string }[]>([])
  const [pendingVersion, setPendingVersion] = useState(0)
  useEffect(() => {
    let live = true
    void db.from('pending_enrollments').select('class_id,email,created_at').order('created_at').then(r => { if (live && !r.error) setPending(r.data ?? []) })
    return () => { live = false }
  }, [db, classes, results, pendingVersion])
  const [teachers, setTeachers] = useState<Record<string, { name: string; email: string }>>({})
  useEffect(() => {
    let live = true
    void db.rpc('kas_class_teachers').then(r => {
      if (!live || r.error) return
      setTeachers(Object.fromEntries((r.data as { class_id: string; teacher_name: string; teacher_email: string }[])
        .map(x => [x.class_id, { name: x.teacher_name, email: x.teacher_email }])))
    })
    return () => { live = false }
  }, [db, classes])
  const teacherOf = (room: Classroom) => room.teacher_id === user ? t('Saya', 'Me')
    : teachers[room.id] ? `${teachers[room.id].name} (${teachers[room.id].email})` : '—'
  return <section className="panel stack">
    <DataTable headers={[t('Kelas','Class'),t('Tingkat','Grade'),t('Tahun ajaran','Academic year'),t('Guru','Teacher')]}
      rows={classes.map(room => ({ key: room.id, cells: [room.name, room.grade ?? '—', room.academic_year ?? '—', teacherOf(room)] }))}/>
    {manageable.length > 0 && <ClassCodes classes={manageable} templateNames={templateNames}/>}
    <SchoolTeachers schools={schools}/>
    {classSchools.length > 0 && <details><summary>{t('Buat kelas','Create class')}</summary>
      <ActionForm label={t('Simpan kelas','Save class')} onSubmit={async form => {
        const id = unwrap(await db.rpc('kas_class_by_email', { school: get(form,'school'), teacher_email: get(form,'teacher'), class_name: get(form,'name') }))
        unwrap(await db.rpc('kas_class_details', { classroom: id, class_grade: get(form,'grade') || null, year_label: get(form,'year') || null }))
        refresh()
      }}><div className="fields">
        <Field label={t('Sekolah','School')}><select name="school">{classSchools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label={t('Nama kelas','Class name')}><input name="name" required maxLength={120} placeholder="XI AKL 1"/></Field>
        <Field label={t('Tingkat','Grade')}><select name="grade">{gradeOptions.map(g => <option key={g} value={g}>{g}</option>)}</select></Field>
        <Field label={t('Tahun ajaran','Academic year')}><input name="year" required pattern="[0-9]{4}/[0-9]{4}" defaultValue={currentYearLabel()}/></Field>
        {schools.length > 0 && <Field label={t('Email guru (kosongkan = saya sendiri)','Teacher email (empty = me)')}><input name="teacher" type="email" placeholder={t('saya sendiri','me')}/></Field>}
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
      <p className="muted">{t('Boleh mendaftarkan siswa yang belum punya akun KAS: email mereka disimpan sebagai pendaftaran tertunda, dan siswa otomatis masuk kelas begitu mendaftar dan mengonfirmasi email (boleh email belajar.id). Setiap siswa mendapat perusahaan latihan "Latihan <nama>".',
        'You can enroll students who have no KAS account yet: their emails are kept as pending enrollments and they join the class automatically once they sign up and confirm their email. Each student gets a practice company "Latihan <name>".')}</p>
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
        <Templates/>
        <Field label={t('Tahun buku perusahaan latihan','Practice fiscal year')}><input name="year" type="number" required min={1900} max={9998} defaultValue={today().slice(0,4)}/></Field>
      </div>
      <Field label={t('Email siswa (satu per baris, atau dipisah koma)','Student emails (one per line, or comma-separated)')}><textarea name="emails" rows={6} required/></Field>
      </ActionForm>
      {pending.length > 0 && <section className="stack">
        <h3>{t('Menunggu siswa mendaftar', 'Waiting for students to sign up')} ({pending.length})</h3>
        <DataTable headers={[t('Kelas','Class'), 'Email', t('Didaftarkan','Added'), '']} rows={pending.map(p => ({ key: p.class_id + p.email, cells: [
          classes.find(c => c.id === p.class_id)?.name ?? '—', p.email, p.created_at.slice(0, 10),
          <button className="link-button" onClick={async () => {
            if (!window.confirm(t(`Batalkan pendaftaran ${p.email}?`, `Cancel the pending enrollment for ${p.email}?`))) return
            const r = await db.rpc('kas_pending_cancel', { classroom: p.class_id, address: p.email })
            if (r.error) window.alert(errorText(t, r.error.message)); else setPendingVersion(v => v + 1)
          }}>{t('Batalkan', 'Cancel')}</button>] }))}/>
      </section>}
      {results.length > 0 && <DataTable headers={['Email', t('Hasil','Result')]} rows={results.map((r, i) => ({ key: r.email + i, cells: [
        r.email, <span className={r.status === 'enrolled' ? 'badge good' : r.status === 'already' || r.status === 'pending' ? 'badge' : 'badge warn'}>{t(...(enrollStatus[r.status] ?? [r.status, r.status]))}</span>,
      ] }))}/>}
    </details>}
    {manageable.length > 0 && <details><summary>{t('Daftarkan satu siswa','Enroll one student')}</summary>
      <ActionForm label={t('Daftarkan siswa','Enroll student')} onSubmit={async form => {
        const data = unwrap(await db.rpc('kas_enroll_many', { classroom: get(form,'classroom'), emails: [get(form,'email')],
          account_template: get(form,'template'), fiscal_year: Number(get(form,'year')) })) as EnrollResult[]
        setResults(data)
        refresh()
      }}><div className="fields">
        <Field label={t('Kelas','Class')}><select name="classroom">{manageable.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label={t('Email siswa','Student email')}><input name="email" type="email" required/></Field>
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

function MenuBar({ items, section, onPick }: { items: readonly LinkRow[]; section: Section; onPick: (key: Section) => void }) {
  const t = useT()
  const [open, setOpen] = useState<string | null>(null)
  const [drawer, setDrawer] = useState(false)
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!open || drawer) return
    const close = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(null) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open, drawer])
  const menus = Object.keys(groups).map(group => ({ group, items: items.filter(link => link[4] === group) })).filter(menu => menu.items.length > 0)
  const activeGroup = items.find(link => link[0] === section)?.[4] ?? null
  const pick = (key: Section) => { setOpen(null); setDrawer(false); onPick(key) }
  return <nav ref={ref} className={drawer ? 'menubar drawer-open' : 'menubar'} aria-label={t('Menu utama','Main menu')}
    onKeyDown={event => { if (event.key === 'Escape') { setOpen(null); setDrawer(false) } }}>
    <button className="menu-toggle" aria-label={t('Buka menu','Open menu')} aria-expanded={drawer}
      onClick={() => { setDrawer(true); setOpen(activeGroup === 'main' ? null : activeGroup) }}><Menu size={22} aria-hidden="true"/><span>Menu</span></button>
    {drawer && <div className="menu-backdrop" aria-hidden="true" onClick={() => setDrawer(false)}/>}
    <div className="menu-panel">
      <div className="menu-panel-head"><strong>{t('Menu KAS','KAS menu')}</strong>
        <button aria-label={t('Tutup menu','Close menu')} onClick={() => setDrawer(false)}><X size={22} aria-hidden="true"/></button></div>
      <ul className="menu-list">
        {menus.map(({ group, items: entries }) => {
          const active = entries.some(link => link[0] === section)
          if (group === 'main' && entries.length === 1) return <li key={group} className="menu">
            <button className="menu-top" aria-current={active ? 'page' : undefined} onClick={() => pick(entries[0][0])}>{t(entries[0][1], entries[0][2])}</button></li>
          const expanded = open === group
          return <li key={group} className="menu">
            <button className="menu-top" aria-expanded={expanded} aria-current={active ? 'true' : undefined}
              onClick={() => setOpen(expanded ? null : group)}>{t(...groups[group])}<ChevronDown size={14} aria-hidden="true"/></button>
            {expanded && <div className="menu-drop" role="menu" aria-label={t(...groups[group])}>
              <p className="menu-label" aria-hidden="true">{t(...groups[group])}</p>
              {entries.map(([key, id, en, , , hintId, hintEn]) => <button key={key} role="menuitem" aria-label={t(id, en)} className="menu-item"
                aria-current={section === key ? 'page' : undefined} onClick={() => pick(key)}>
                <strong>{t(id, en)}</strong>{hintId && <span>{t(hintId, hintEn)}</span>}</button>)}
            </div>}
          </li>
        })}
      </ul>
    </div>
  </nav>
}

export function Workspace({ user }: { user: string }) {
  const db = supabase!
  const t = useT()
  const [section, setSection] = useState<Section>('home')
  const [selected, setSelected] = useState('')
  const [profile, setProfile] = useState<Profile | null>(null)
  const [availableCompanies, setAvailableCompanies] = useState<Company[]>([])
  const [members, setMembers] = useState<Membership[]>([])
  const [schools, setSchools] = useState<School[]>([])
  const [classes, setClasses] = useState<Classroom[]>([])
  const [teachingSchools, setTeachingSchools] = useState<School[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [version, setVersion] = useState(0)
  const refresh = () => setVersion(v => v + 1)
  const companies = availableCompanies
  const currentId = companies.some(c => c.id === selected) ? selected : companies[0]?.id ?? ''
  const current = companies.find(c => c.id === currentId)
  const role = members.find(m => m.company_id === currentId)?.role_id
  const canManage = role === 'school_admin'
  const canPost = Boolean(role)
  const taughtClasses = classes.filter(room => room.teacher_id === user).length
  const studentCompanies = companies.filter(company =>
    members.some(member => member.company_id === company.id && member.role_id === 'student'))
  const logged = useRef('')
  const log = (event: string, target: string | null = null, info: Record<string, string> = {}) => {
    void db.rpc('kas_log_activity', { event_name: event, target, info }).then(() => undefined, () => undefined)
  }
  useEffect(() => { log('login', null, { edition: 'education' }) }, []) // eslint-disable-line react-hooks/exhaustive-deps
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
        const [person, available, membership, campus, grade, owned] = await Promise.all([
          db.from('profiles').select('display_name,account_role,approval,student_number').eq('id',user).single(),
          db.from('companies').select('id,name,organization_id,template').order('name'),
          db.from('company_members').select('company_id,role_id').eq('user_id',user),
          db.from('schools').select('id,name,organization_id,join_code').order('name'), db.from('classes').select('id,name,teacher_id,school_id,grade,academic_year').order('name'),
          db.from('organizations').select('id'),
        ])
        if (!live) return
        const personData = unwrap(person) as Profile
        const membershipData = unwrap(membership)
        const availableData = (unwrap(available) as Company[]).filter(c => membershipData.some(m => m.company_id === c.id))
        // Akun tanpa peran (daftar lewat Google): pakai peran yang dipilih di halaman Buat akun bila ada.
        const stored = localStorage.getItem(roleKey)
        if (!personData.account_role && (stored === 'teacher' || stored === 'student' || stored === 'school_admin')) {
          const saved = await db.rpc('kas_account_role', { chosen: stored })
          if (!saved.error) { personData.account_role = stored; personData.approval = stored === 'student' ? null : 'pending' }
        }
        if (personData.account_role) localStorage.removeItem(roleKey)
        // NIS murid yang mendaftar lewat Google.
        const storedNis = localStorage.getItem(nisKey)
        if (storedNis && !personData.student_number) {
          const saved = await db.rpc('kas_profile_nis', { nis: storedNis })
          if (!saved.error) personData.student_number = storedNis
        }
        if (personData.student_number) localStorage.removeItem(nisKey)
        setProfile(personData); setAvailableCompanies(availableData); setMembers(membershipData)
        const ownedIds = new Set(unwrap(owned).map(org => org.id))
        setSchools(unwrap(campus).filter(school => ownedIds.has(school.organization_id)))
        setTeachingSchools(unwrap(campus).filter(school => !ownedIds.has(school.organization_id)))
        setClasses(unwrap(grade))
      } catch (error) { if (live) setError(error instanceof Error ? error.message : String(error)) }
      finally { if (live) setLoading(false) }
    }
    void load()
    return () => { live = false }
  }, [db, user, version])
  const title = links.find(link => link[0] === section)!
  const heading = t(title[1],title[2])
  const browserTitle = profile ? `${heading} · KAS Education` : 'KAS Education'
  useEffect(() => {
    document.title = browserTitle
  }, [browserTitle])
  if (!profile) return <main className="workspace-main">
    {error
      ? <Notice error>{error} <button className="link-button" onClick={refresh}>{t('Coba lagi','Retry')}</button></Notice>
      : <p role="status">{t('Memuat ruang kerja…','Loading workspace…')}</p>}
  </main>
  const educator = taughtClasses > 0 || schools.length > 0 || teachingSchools.length > 0
  const staffRole = profile.account_role === 'teacher' || profile.account_role === 'school_admin'
  const canOpenSchool = staffRole && profile.approval === 'approved'
  const visible = links.filter(link =>
    (link[0] !== 'company' || schools.length > 0 || canOpenSchool) && (link[0] !== 'school' || educator || staffRole))
  const accountingSection = !['home','company','companyinfo','school','tasks','guide'].includes(section) && !cycleSections.includes(section) && !ledgerSections.includes(section) && !financeSections.includes(section) && !tahap5Sections.includes(section) && section !== 'government'
  const groupLabel = title[4] === 'main' ? '' : t(...groups[title[4]])
  return <div className="workspace" data-edition="education">
    <MenuBar items={visible} section={section} onPick={setSection}/>
    <main className="workspace-main">
      <header className="page-heading"><div>
        <p className="eyebrow">{['KAS Education', groupLabel, current?.name].filter(Boolean).join(' · ')}</p>
        <h1>{heading}</h1></div>
        <Field label={t('Ruang praktik aktif','Active practice workspace')}><select value={currentId} onChange={e => setSelected(e.target.value)}>
          {!companies.length && <option value="">{t('Belum ada ruang praktik','No practice workspace yet')}</option>}
          {companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
        </select></Field>
      </header>
      {error && <Notice error>{error} <button className="link-button" onClick={refresh}>{t('Coba lagi','Retry')}</button></Notice>}
      {loading && <p role="status">{t('Memuat ruang kerja…','Loading workspace…')}</p>}
      {!loading && section === 'home' && <div className="stack">
        <section className="welcome"><div><h2>{t('Selamat datang','Welcome')}, {profile.display_name}</h2>
          <p>{current ? `${current.name} · ${roleNames[role ?? ''] ? t(...roleNames[role!]) : '—'}` : t('Belum ada perusahaan aktif.','No active company yet.')}</p></div>
          {profile.student_number && <p className="muted">NIS: {profile.student_number}</p>}<details className="account-id"><summary>{t('ID akun','Account ID')}</summary><code>{user}</code></details></section>
        {staffRole && profile.approval === 'pending' && !educator && <Notice>{profile.account_role === 'school_admin'
          ? t('Akun admin sekolah Anda menunggu persetujuan owner KAS. Setelah disetujui, Anda bisa membuat sekolah, kelas, dan menyetujui guru.',
            'Your school admin account is waiting for approval by the KAS owner. Once approved, you can create your school and classes and approve teachers.')
          : t('Akun guru Anda menunggu persetujuan. Masukkan kode sekolah di bawah agar admin sekolah Anda bisa menyetujui, atau tunggu persetujuan owner KAS.',
            'Your teacher account is waiting for approval. Enter your school code below so your school admin can approve you, or wait for the KAS owner.')}</Notice>}
        {staffRole && profile.approval === 'rejected' && <Notice error>{t('Permintaan akun guru/admin sekolah Anda ditolak. Hubungi owner KAS bila ini keliru.',
          'Your teacher/school admin request was declined. Contact the KAS owner if this is a mistake.')}</Notice>}
        {profile.account_role === 'teacher' && teachingSchools.length === 0 && schools.length === 0 && <JoinSchool onChanged={refresh}/>}
        {!profile.account_role && !educator && <section className="panel stack">
          <h2>{t('Anda guru atau murid?', 'Are you a teacher or a student?')}</h2>
          <p>{t('Pilih sekali saja agar menu KAS sesuai kebutuhan Anda.', 'Choose once so KAS shows the right menus for you.')}</p>
          <div className="badges">{(['student', 'teacher', 'school_admin'] as const).map(value => <button key={value} className={value === 'student' ? 'primary' : 'secondary'} onClick={async () => {
            const r = await db.rpc('kas_account_role', { chosen: value })
            if (r.error) setError(r.error.message); else refresh()
          }}>{value === 'student' ? t('Saya murid', 'I am a student') : value === 'teacher' ? t('Saya guru', 'I am a teacher') : t('Saya admin sekolah', 'I am a school admin')}</button>)}</div>
        </section>}
        {(!current || pendingInviteCode() || profile.account_role === 'student' || !educator) && !staffRole && <JoinClass autoJoin={profile.account_role === 'student'} onJoined={company => { if (company) setSelected(company); refresh() }}/>}
        {!current && canOpenSchool && schools.length === 0 && <div className="panel stack"><p>{t('Mulai dengan membuat perusahaan beserta nama sekolah Anda. Setelah itu buat kelas di menu Sekolah dan kelas, lalu bagikan kode kelas ke murid.',
          'Start by creating a company together with your school name. Then create classes under Schools and classes and share the class code with students.')}</p>
          <div><button className="primary" onClick={() => setSection('company')}>{t('Buat perusahaan baru','Create a new company')}</button></div></div>}
        {schools.length > 0 && <DashboardCard
          title={t('Dashboard sekolah', 'School dashboard')}
          description={t(`Anda mengelola ${schools.length} sekolah. Kelola kelas dan ruang praktik siswa dari halaman sekolah.`,
            `You manage ${schools.length} school(s). Manage classes and student practice companies on the school page.`)}
          action={t('Kelola sekolah dan kelas', 'Manage schools and classes')} onOpen={() => setSection('school')}/>}
        {taughtClasses > 0 && <DashboardCard
          title={t('Dashboard guru', 'Teacher dashboard')}
          description={t(`Anda mengajar ${taughtClasses} kelas. Buka kelas untuk mendaftarkan siswa dan membuat perusahaan latihan.`,
            `You teach ${taughtClasses} class(es). Open your classes to enroll students and create practice companies.`)}
          action={t('Buka kelas', 'Open classes')} onOpen={() => setSection('school')}/>}
        {(taughtClasses > 0 || studentCompanies.length > 0) && <DashboardCard
          title={t('Tugas dan penilaian', 'Assignments and grading')}
          description={taughtClasses > 0
            ? t('Buat tugas studi kasus jurnal, pilihan ganda, dan isian. KAS menilai otomatis saat siswa mengumpulkan.', 'Create journal case studies, multiple-choice and short-answer tasks. KAS grades them automatically on submission.')
            : t('Kerjakan tugas dari guru dan lihat nilai Anda.', 'Work on assignments from your teacher and see your grades.')}
          action={t('Buka tugas', 'Open assignments')} onOpen={() => setSection('tasks')}/>}
        {studentCompanies.length > 0 && <DashboardCard
          title={t('Dashboard siswa', 'Student dashboard')}
          description={t(`Perusahaan latihan: ${studentCompanies.length}. Buka jurnal untuk mulai mencatat transaksi latihan.`,
            `Practice companies: ${studentCompanies.length}. Open the journal to begin recording practice transactions.`)}
          action={t('Buka jurnal latihan', 'Open practice journal')} onOpen={() => {
            const practice = studentCompanies.find(company => company.id === currentId) ?? studentCompanies[0]
            setSelected(practice.id)
            setSection('journal')
          }}/>}
        {current && <CommandCentre key={currentId} company={currentId} onNavigate={target => setSection(target)}/>}
      </div>}
      {!loading && section === 'company' && <CompanyWizard schools={schools} onCreated={id => { setSelected(id); refresh() }} onNavigate={target => setSection(target)}/>}
      {!loading && section === 'companyinfo' && (current
        ? <CompanyInfo key={currentId} company={currentId} onSaved={refresh}/>
        : <Notice>{t('Pilih ruang praktik terlebih dahulu.', 'Select a practice workspace first.')}</Notice>)}
      {!loading && section === 'tasks' && <Assignments user={user} classes={classes} schools={schools}/>}
      {!loading && section === 'guide' && <Guide student={studentCompanies.length > 0 && taughtClasses === 0 && schools.length === 0}/>}
      {!loading && section === 'school' && <SchoolTools user={user} schools={schools} teachingSchools={teachingSchools} classes={classes} refresh={refresh}/>}
      {cycleSections.includes(section) && current && <CycleReports key={currentId + ':' + section} company={currentId} section={section as CycleSection}/>}
      {ledgerSections.includes(section) && current && <Ledgers key={currentId + ':' + section} company={currentId} section={section as LedgerSection} canPost={canPost}/>}
      {financeSections.includes(section) && current && <Finance key={currentId + ':' + section} company={currentId} section={section as FinanceSection} canPost={canPost}/>}
      {tahap5Sections.includes(section) && current && <Tahap5 key={currentId + ':' + section} company={currentId} section={section as Tahap5Section} canPost={canPost}/>}
      {section === 'government' && current && <Government key={currentId} company={currentId} template={current.template} canPost={canPost}/>}
      {(cycleSections.includes(section) || ledgerSections.includes(section) || financeSections.includes(section) || tahap5Sections.includes(section) || section === 'government') && !current && !loading && <Notice>{t('Pilih ruang praktik terlebih dahulu.', 'Select a practice workspace first.')}</Notice>}
      {accountingSection && (current
        ? <Accounting key={currentId + ':' + section} company={currentId} section={section as 'accounts'} canManage={canManage} canPost={canPost}/>
        : !loading && <div className="panel stack"><p>{t('Belum ada ruang praktik. Minta guru mendaftarkan Anda ke kelas, atau buat perusahaan baru.', 'No practice workspace yet. Ask a teacher to enroll you, or create a school.')}</p><div><button className="primary" onClick={() => setSection('company')}>{t('Buat perusahaan baru','Create a new company')}</button></div></div>)}
    </main>
  </div>
}
