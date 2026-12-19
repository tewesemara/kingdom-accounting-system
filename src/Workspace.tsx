import { openBookKey } from './ConsoleLayout'
import { useEffect, useRef, useState } from 'react'
import { BookOpen, CalendarDays, ChevronDown, Settings, type LucideIcon, ClipboardCheck, ClipboardList, FileChartColumn, GraduationCap, LayoutDashboard, List, Plus, Scale, ScrollText, Package, Users, Building2, Receipt, Banknote, Landmark, Factory, Percent, School as SchoolIcon, CircleHelp, Trash2, Armchair, Wallet, ShoppingCart, HandCoins, Truck, Files, Contact, Link2 } from 'lucide-react'
import { Accounting } from './Accounting'
import { OpeningBalances, type OpeningTab } from './OpeningBalances'
import { Assignments } from './Assignments'
import { CycleReports, type CycleSection } from './CycleReports'
import { Ledgers, type LedgerSection } from './Ledgers'
import { Finance, type FinanceSection } from './Finance'
import { Tahap5, type Tahap5Section } from './Tahap5'
import { Government } from './Government'
import { Transaksi, type TransaksiSection } from './Transaksi'
import { Guide } from './Guide'
import { CommandCentre } from './CommandCentre'
import { CompanyInfo, CompanyWizard } from './CompanyWizard'
import { ClassCodes, JoinClass, pendingInviteCode } from './ClassCode'
import { ClassMaterials } from './ClassMaterials'
import { ClassRoster } from './ClassRoster'
import { MyBooksPage, PracticeMenu, SubjectPage, subjectLabel, type BookSection, type PracticeTree, type PracticeView, type TreeBook } from './PracticeMenu'
import { openBookEvent, shownBooks } from './StudentBooks'
// Asisten chat Claude (src/AssistantChat.tsx) dinonaktifkan sementara; diganti FAQ gratis.
import { FaqPanel } from './Faq'
import { nisKey, roleKey } from './Auth'
import { JoinSchool, SchoolTeachers } from './Approvals'
import { SchoolStaffPanel } from './SchoolList'
import { CreateClassForm, SchoolSetup, TeacherStart, SubjectsField, currentYearLabel, gradeOptions, subjectLines } from './SchoolSetup'
import { consolePath } from './StaffConsole'
import { navigateTo } from './OwnerGate'
import { supabase, today, unwrap, type Classroom, type School } from './data'
import { ActionForm, DataTable, Field, Notice, useT, errorText } from './ui'

const links = [
  ['home','Beranda','Home',LayoutDashboard,'main'],
  ['tasks','Tugas dan penilaian','Assignments and grading',ClipboardCheck,'education'], ['guide','Panduan','Guide',CircleHelp,'education'],
  ['school','Sekolah dan kelas','Schools and classes',GraduationCap,'education'], ['roster','Daftar murid','Students',Armchair,'education'],
  // Data awal: disiapkan sebelum mencatat transaksi (oleh guru lewat materi, atau oleh murid pada materi "data awal diisi sendiri").
  ['accounts','Daftar akun','Accounts list',List,'setup'], ['opening','Neraca saldo awal','Opening trial balance',Wallet,'setup'],
  ['op-customer','Piutang per pelanggan','Customer balances',Users,'setup'], ['op-supplier','Utang per pemasok','Supplier balances',Users,'setup'],
  ['op-stock','Persediaan awal','Opening stock',Package,'setup'], ['op-assets','Aset tetap','Fixed assets',Building2,'setup'],
  // Mode jurnal: murid mencatat jurnal sendiri (setara Mode transaksi yang mencatat lewat formulir bukti).
  ['jr-general','Jurnal umum','General journal',BookOpen,'journalmode'], ['jr-adjusting','Jurnal penyesuaian','Adjusting entries',BookOpen,'journalmode'],
  ['jr-closing','Jurnal penutup dan pembalik','Closing and reversing',BookOpen,'journalmode'],
  ['tx-sales','Penjualan','Sales',ShoppingCart,'transaction'], ['tx-receipts','Terima dari pelanggan','Customer receipts',HandCoins,'transaction'],
  ['tx-purchases','Pembelian','Purchases',Truck,'transaction'], ['tx-payments','Bayar pemasok','Supplier payments',Banknote,'transaction'],
  ['tx-cashdocs','Kas masuk & keluar','Cash in & out',Wallet,'transaction'], ['tx-documents','Daftar bukti','Documents',Files,'transaction'],
  ['tx-cards','Kartu pelanggan, pemasok, barang','Cards',Contact,'transaction'], ['tx-links','Akun terhubung','Linked accounts',Link2,'transaction'],
  // Akuntansi: hanya melihat hasil kerja (sama dengan yang dilihat guru di konsol).
  ['journal','Jurnal','Journal',BookOpen,'accounts'], ['specialjournal','Jurnal khusus','Special journals',BookOpen,'accounts'],
  ['ledger','Buku besar','General ledger',ClipboardList,'accounts'], ['contacts','Buku pembantu','Subsidiary ledgers',Users,'accounts'],
  ['inventory','Kartu persediaan','Stock cards',Package,'accounts'],
  ['trial','Neraca saldo','Trial balance',Scale,'accounts'], ['worksheet','Kertas kerja','Worksheet',FileChartColumn,'accounts'],
  ['pettycash','Kas kecil','Petty cash',Receipt,'cash'], ['bankrec','Rekonsiliasi bank','Bank reconciliation',Banknote,'cash'],
  ['assets','Aset tetap','Fixed assets',Building2,'cash'], ['longterm','Utang jangka panjang','Long-term liabilities',Landmark,'cash'],
  ['costing','Manufaktur','Manufacturing',Factory,'special'], ['tax','Perpajakan','Taxation',Percent,'special'],
  ['government','Instansi pemerintah','Government entity',SchoolIcon,'special'],
  ['income','Laba rugi','Income statement',FileChartColumn,'reports'], ['equity','Perubahan ekuitas','Changes in equity',FileChartColumn,'reports'],
  ['balance','Neraca','Balance sheet',FileChartColumn,'reports'], ['cashflow','Arus kas','Cash flow',FileChartColumn,'reports'],
  ['companyinfo','Informasi perusahaan','Company information',Building2,'settings'], ['company','Buat perusahaan baru','New company',Plus,'settings'],
  ['periods','Periode','Periods',CalendarDays,'settings'], ['audit','Jejak audit','Audit trail',ScrollText,'settings'],
] as const
// Panel kiri: 8 menu inti; menu dengan submenu terbuka ke bawah saat diklik.
const groups: Record<string, [string, string, LucideIcon]> = {
  main: ['Beranda', 'Home', LayoutDashboard], education: ['Kelas & Tugas', 'Classes & Assignments', GraduationCap],
  setup: ['Data awal', 'Opening data', Wallet], journalmode: ['Mode Jurnal', 'Journal mode', BookOpen],
  transaction: ['Mode Transaksi', 'Transaction mode', ShoppingCart], accounts: ['Akuntansi', 'Accounting', ClipboardList],
  cash: ['Kas dan bank', 'Cash and bank', Banknote], special: ['Akuntansi khusus', 'Specialised', Factory],
  reports: ['Laporan', 'Reports', FileChartColumn], settings: ['Pengaturan', 'Settings', Settings],
}
type Section = typeof links[number][0] | 'practice' | 'mybooks'
type Company = { id: string; name: string; organization_id: string; template: string; practice_class: string | null; practice_student: string | null; practice_material: string | null; self_setup?: boolean }
type Membership = { company_id: string; role_id: string }
type Profile = { display_name: string; student_number: string | null; account_role: 'teacher' | 'student' | 'school_admin' | null; approval: 'pending' | 'approved' | 'rejected' | null }
const reports: Section[] = ['trial', 'income', 'balance', 'ledger', 'worksheet', 'equity', 'cashflow']
const cycleSections: Section[] = ['worksheet', 'equity', 'cashflow']
const ledgerSections: Section[] = ['contacts', 'specialjournal', 'inventory']
const financeSections: Section[] = ['pettycash', 'bankrec', 'assets', 'longterm']
const tahap5Sections: Section[] = ['costing', 'tax']
const transaksiSection = (section: string) => section.startsWith('tx-')
// Halaman Data awal selain Daftar akun memakai OpeningBalances dengan tab yang sesuai.
const openingTabs: Record<string, OpeningTab> = { opening: 'trial', 'op-customer': 'customer', 'op-supplier': 'supplier', 'op-stock': 'stock', 'op-assets': 'assets' }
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

// Ubah nama, tingkat dan tahun ajaran satu kelas. Isian terisi dari kelas yang dipilih.
function EditClass({ classes, onSaved }: { classes: Classroom[]; onSaved: () => void }) {
  const db = supabase!
  const t = useT()
  const [id, setId] = useState(classes[0]?.id ?? '')
  const room = classes.find(c => c.id === id) ?? classes[0]
  return <ActionForm key={room?.id} label={t('Simpan','Save')} onSubmit={async form => {
    const name = get(form,'name').trim()
    if (name && name !== room.name) unwrap(await db.rpc('kas_class_rename', { classroom: room.id, class_name: name }))
    unwrap(await db.rpc('kas_class_details', { classroom: room.id, class_grade: get(form,'grade') || null, year_label: get(form,'year') || null }))
    unwrap(await db.rpc('kas_class_subjects', { classroom: room.id, names: subjectLines(get(form,'subjects')) }))
    onSaved()
  }}><div className="fields">
    <Field label={t('Kelas','Class')}><select value={room?.id} onChange={e => setId(e.target.value)}>{classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
    <Field label={t('Nama kelas baru','New class name')}><input name="name" required maxLength={120} defaultValue={room?.name} placeholder="X AKL 1"/></Field>
    <Field label={t('Tingkat','Grade')}><select name="grade" defaultValue={room?.grade ?? 'X'}>{gradeOptions.map(g => <option key={g} value={g}>{g}</option>)}</select></Field>
    <Field label={t('Tahun ajaran','Academic year')}><input name="year" required pattern="[0-9]{4}/[0-9]{4}" defaultValue={room?.academic_year ?? currentYearLabel()}/></Field>
  </div><SubjectsField defaultValue={room?.subjects}/></ActionForm>
}
type EnrollResult = { email: string; status: string; user_id: string | null }
const enrollStatus: Record<string, [string, string]> = {
  enrolled: ['Terdaftar', 'Enrolled'], already: ['Sudah di kelas', 'Already in class'],
  not_found: ['Belum punya akun KAS', 'No KAS account yet'], invalid_student: ['Guru/admin tidak bisa jadi siswa', 'Teacher/admin cannot be a student'],
  pending: ['Menunggu siswa mendaftar (otomatis masuk kelas)', 'Waiting for sign-up (joins automatically)'],
  invalid_email: ['Format email salah', 'Invalid email'],
  error: ['Gagal', 'Failed'],
}
// Ganti nama atau hapus sekolah milik admin sekolah ini. Hapus hanya bila sekolah belum punya kelas.
function SchoolManage({ schools, classes, refresh }: { schools: School[]; classes: Classroom[]; refresh: () => void }) {
  const db = supabase!
  const t = useT()
  const [error, setError] = useState('')
  async function remove(school: School) {
    setError('')
    if (classes.some(c => c.school_id === school.id)) {
      setError(t(`Sekolah ${school.name} masih punya kelas. Hapus kelasnya dulu (ikon tempat sampah di tabel kelas), lalu hapus sekolahnya.`, `${school.name} still has classes. Delete them first (trash icon in the class table), then delete the school.`)); return
    }
    if (!window.confirm(t(`Hapus sekolah "${school.name}" secara permanen? Perusahaan contoh milik sekolah ini beserta jurnalnya ikut terhapus dan tidak bisa dikembalikan.`,
      `Permanently delete "${school.name}"? Its sample companies and their journals are deleted too and cannot be restored.`))) return
    const r = await db.rpc('kas_school_delete', { school: school.id })
    if (r.error) setError(errorText(t, r.error.message)); else refresh()
  }
  return <details><summary>{t('Ganti nama atau hapus sekolah', 'Rename or delete a school')}</summary>
    <div className="stack">
      {schools.map(school => <div key={school.id} className="stack">
        <ActionForm label={t('Simpan nama', 'Save name')} onSubmit={async form => {
          unwrap(await db.rpc('kas_school_rename', { school: school.id, new_name: get(form, 'name') }))
          refresh()
        }}><div className="fields">
          <Field label={t('Nama sekolah', 'School name')}><input name="name" required maxLength={120} defaultValue={school.name}/></Field>
        </div></ActionForm>
        <div><button type="button" className="secondary danger" onClick={() => void remove(school)}>{t('Hapus sekolah', 'Delete school')} {school.name}</button></div>
      </div>)}
      <p className="muted">{t('Sekolah hanya bisa dihapus bila tidak punya kelas lagi. Perusahaan contoh milik sekolah ikut terhapus.', 'A school can only be deleted once it has no classes. Its sample companies are deleted too.')}</p>
      {error && <Notice error>{error}</Notice>}
    </div>
  </details>
}

function SchoolTools({ user, schools, teachingSchools, classes, refresh, teacher, approved, schoolAdmin }: { user: string; schools: School[]; teachingSchools: School[]; classes: Classroom[]; refresh: () => void
  teacher: boolean; approved: boolean; schoolAdmin: boolean }) {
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
  const [classError, setClassError] = useState('')
  async function removeClass(room: Classroom) {
    setClassError('')
    if (!window.confirm(t(`Hapus kelas "${room.name}" secara permanen? Semua tugas dan nilai, daftar murid, kode kelas, materi, dan perusahaan latihan murid di kelas ini ikut terhapus dan tidak bisa dikembalikan. Akun murid tetap ada.`,
      `Permanently delete class "${room.name}"? All its assignments and grades, student list, class code, materials and student practice companies are deleted and cannot be restored. Student accounts remain.`))) return
    const r = await db.rpc('kas_class_delete', { classroom: room.id })
    if (r.error) setClassError(errorText(t, r.error.message)); else refresh()
  }
  const teacherOf = (room: Classroom) => room.teacher_id === user ? t('Saya', 'Me')
    : teachers[room.id] ? `${teachers[room.id].name} (${teachers[room.id].email})` : '—'
  return <section className="panel stack">
    {classSchools.length === 0 && schoolAdmin && approved && <SchoolSetup schools={[]} classCount={0} onChanged={refresh}/>}
    {classes.length > 0 && <DataTable headers={[t('Kelas','Class'),t('Tingkat','Grade'),t('Tahun ajaran','Academic year'),t('Guru','Teacher'),'']}
      rows={classes.map(room => ({ key: room.id, cells: [room.name, room.grade ?? '—', room.academic_year ?? '—', teacherOf(room),
        manageable.some(m => m.id === room.id)
          ? <button className="icon-button danger" title={t('Hapus kelas', 'Delete class')} aria-label={t('Hapus kelas ', 'Delete class ') + room.name} onClick={() => void removeClass(room)}><Trash2 size={15}/></button>
          : ''] }))}/>}
    {classError && <Notice error>{classError}</Notice>}
    {manageable.length > 0 && <ClassCodes classes={manageable} templateNames={templateNames}/>}
    {manageable.length > 0 && <ClassMaterials classes={manageable} templateNames={templateNames}/>}
    <SchoolTeachers schools={schools}/>
    <SchoolStaffPanel schools={schools} onChanged={refresh}/>
    {schools.length > 0 && <SchoolManage schools={schools} classes={classes} refresh={refresh}/>}
    {classSchools.length === 0 && teacher && <TeacherStart approved={approved} onChanged={refresh} join={<JoinSchool onChanged={refresh}/>}/>}
    {classSchools.length > 0 && (classes.length === 0
      ? <section className="stack"><h3>{t('Buat kelas','Create class')}</h3>
        <CreateClassForm schools={classSchools} canPickTeacher={schools.length > 0} onSaved={refresh}/></section>
      : <details><summary>{t('Buat kelas','Create class')}</summary>
        <CreateClassForm schools={classSchools} canPickTeacher={schools.length > 0} onSaved={refresh}/></details>)}
    {manageable.length > 0 && <details><summary>{t('Ubah nama, tingkat, tahun ajaran dan mata pelajaran kelas','Edit class name, grade, academic year and subjects')}</summary>
      <EditClass classes={manageable} onSaved={refresh}/></details>}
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
  return <section className="dash-card">
    <h2>{title}</h2>
    <p>{description}</p>
    <button className="secondary" onClick={onOpen}>{action}</button>
  </section>
}

function takeOpenBook(): string | null {
  const id = sessionStorage.getItem(openBookKey)
  if (id) sessionStorage.removeItem(openBookKey)
  return id
}

export function Workspace({ user }: { user: string }) {
  const db = supabase!
  const t = useT()
  // Tombol "Buka buku" di Konsol Guru menitipkan perusahaan latihan murid yang ingin dibuka.
  const [opened] = useState(takeOpenBook)
  const [section, setSection] = useState<Section>(opened ? 'journal' : 'home')
  const [practiceView, setPracticeView] = useState<PracticeView | null>(null)
  // Kelas yang "Buku saya"-nya sedang dibuka di panel kanan (murid).
  const [booksClass, setBooksClass] = useState<string | null>(null)
  // Isi mata pelajaran dibaca ulang setiap kali dibuka, agar tugas yang baru dipindah mata pelajarannya langsung terlihat.
  const reloadTree = async () => { const r = await db.rpc('kas_practice_tree'); if (!r.error) setTree(r.data as PracticeTree) }
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  const [selected, setSelected] = useState(opened ?? '')
  const [profile, setProfile] = useState<Profile | null>(null)
  const [availableCompanies, setAvailableCompanies] = useState<Company[]>([])
  const [members, setMembers] = useState<Membership[]>([])
  const [schools, setSchools] = useState<School[]>([])
  const [classes, setClasses] = useState<Classroom[]>([])
  const [teachingSchools, setTeachingSchools] = useState<School[]>([])
  const [tree, setTree] = useState<PracticeTree | null>(null)
  // Buku latihan murid yang sedang di tahap 2 tugas dua tahap: laporan otomatis disembunyikan agar murid menyusunnya sendiri.
  const [stagedBooks, setStagedBooks] = useState<string[]>([])
  useEffect(() => {
    const reload = () => { void db.from('submissions').select('practice_company').eq('student_id', user).eq('status', 'draft').not('journal_posted_at', 'is', null)
      .then(r => { if (!r.error) setStagedBooks((r.data as { practice_company: string | null }[]).map(x => x.practice_company ?? '').filter(Boolean)) }) }
    window.addEventListener('kas:stage', reload)
    return () => window.removeEventListener('kas:stage', reload)
  }, [db, user])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [version, setVersion] = useState(0)
  const refresh = () => setVersion(v => v + 1)
  const companies = availableCompanies
  const currentId = companies.some(c => c.id === selected) ? selected : companies[0]?.id ?? ''
  const current = companies.find(c => c.id === currentId)
  const role = members.find(m => m.company_id === currentId)?.role_id
  const canManage = role === 'school_admin'
  // Murid boleh menyusun daftar akun sendiri hanya di buku latihan dari materi "data awal diisi sendiri" (kas_051).
  const canSetup = canManage || Boolean(current?.self_setup && current.practice_student === user)
  const canPost = Boolean(role)
  const taughtClasses = classes.filter(room => room.teacher_id === user).length
  const studentCompanies = companies.filter(company =>
    members.some(member => member.company_id === company.id && member.role_id === 'student'))
  // Ruang praktik: sekolah > kelas > mata pelajaran > tugas > murid (kas_practice_tree, sudah disaring sesuai peran).
  const showTree = Boolean(tree && tree.classes.length > 0)
  // Owner membuka buku murid sekolah mana pun: buku itu ditambahkan ke daftar perusahaan (hanya lihat, tanpa peran).
  const pickBook = (book: TreeBook | string, target?: BookSection) => {
    if (typeof book !== 'string' && !availableCompanies.some(company => company.id === book.id))
      setAvailableCompanies(list => [...list, { id: book.id, name: book.name, organization_id: book.organization_id, template: book.template,
        practice_class: book.class_id, practice_student: book.student_id, practice_material: book.material_id }])
    setSelected(typeof book === 'string' ? book : book.id)
    if (target) setSection(target)
    else if (section === 'home' || section === 'practice' || section === 'mybooks') setSection('journal')
  }
  // Buku murid yang diklik di bawah nama murid (Sekolah dan kelas, Daftar murid) dibuka di ruang kerja ini.
  const pickRef = useRef(pickBook)
  pickRef.current = pickBook
  useEffect(() => {
    const open = (event: Event) => { const book = (event as CustomEvent<TreeBook>).detail; if (book) pickRef.current(book, 'journal') }
    window.addEventListener(openBookEvent, open)
    return () => window.removeEventListener(openBookEvent, open)
  }, [])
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
        const [person, available, membership, campus, grade, owned, practice] = await Promise.all([
          db.from('profiles').select('display_name,account_role,approval,student_number').eq('id',user).single(),
          db.from('companies').select('id,name,organization_id,template,practice_class,practice_student,practice_material,self_setup').order('name'),
          db.from('company_members').select('company_id,role_id').eq('user_id',user),
          db.from('schools').select('id,name,organization_id,join_code').order('name'), db.from('classes').select('id,name,teacher_id,school_id,grade,academic_year,subjects').order('name'),
          db.from('organizations').select('id'),
          db.rpc('kas_practice_tree'),
        ])
        const staged = await db.from('submissions').select('practice_company').eq('student_id', user).eq('status', 'draft').not('journal_posted_at', 'is', null)
        if (!live) return
        const personData = unwrap(person) as Profile
        const membershipData = unwrap(membership)
        const availableData = (unwrap(available) as Company[]).filter(c => membershipData.some(m => m.company_id === c.id))
        // Buku murid yang dibuka dari konsol (owner tidak jadi anggota perusahaan itu): ambil dari Ruang praktik.
        const treeData = practice.error ? null : practice.data as PracticeTree
        const fromConsole = opened && !availableData.some(c => c.id === opened) ? treeData?.books.find(b => b.id === opened) : undefined
        if (fromConsole) availableData.push({ id: fromConsole.id, name: fromConsole.name, organization_id: fromConsole.organization_id, template: fromConsole.template,
          practice_class: fromConsole.class_id, practice_student: fromConsole.student_id, practice_material: fromConsole.material_id } as Company)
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
        setTree(practice.error ? null : practice.data as PracticeTree)
        setStagedBooks(staged.error ? [] : (staged.data as { practice_company: string | null }[]).map(r => r.practice_company ?? '').filter(Boolean))
      } catch (error) { if (live) setError(error instanceof Error ? error.message : String(error)) }
      finally { if (live) setLoading(false) }
    }
    void load()
    return () => { live = false }
  }, [db, user, version])
  // Murid tidak melihat teman sekelas (keputusan Tewe 19 Des 2026): bagi murid menu Daftar murid hanya berisi mejanya sendiri.
  const seatOnly = profile?.account_role !== 'teacher' && profile?.account_role !== 'school_admin'
    && taughtClasses === 0 && schools.length === 0 && teachingSchools.length === 0
  const linkLabel = (key: string, id: string, en: string): [string, string] => key === 'roster' && seatOnly ? ['Meja saya', 'My seat'] : [id, en]
  const title = links.find(link => link[0] === section)
  const heading = section === 'mybooks' ? t('Buku saya', 'My books') : section === 'practice' ? (practiceView ? subjectLabel(practiceView.subject, t) : t('Ruang praktik', 'Practice rooms')) : title ? t(...linkLabel(title[0], title[1], title[2])) : ''
  const browserTitle = profile ? `${heading} · KAS Education` : 'KAS Education'
  useEffect(() => {
    document.title = browserTitle
  }, [browserTitle])
  // Pindah menu selalu menampilkan halaman dari atas (bukan posisi gulir halaman sebelumnya).
  useEffect(() => { window.scrollTo({ top: 0 }) }, [section, practiceView])
  if (!profile) return <main className="workspace-main">
    {error
      ? <Notice error>{error} <button className="link-button" onClick={refresh}>{t('Coba lagi','Retry')}</button></Notice>
      : <p role="status">{t('Memuat ruang kerja…','Loading workspace…')}</p>}
  </main>
  const educator = taughtClasses > 0 || schools.length > 0 || teachingSchools.length > 0
  const staffRole = profile.account_role === 'teacher' || profile.account_role === 'school_admin'
  const canOpenSchool = staffRole && profile.approval === 'approved'
  // Neraca saldo dibuat otomatis dari buku besar, jadi tetap terbuka. Laporan keuangan terkunci sampai tugas dikumpulkan.
  const hiddenReports: Section[] = ['worksheet', 'income', 'equity', 'balance', 'cashflow']
  const reportsHidden = role === 'student' && stagedBooks.includes(currentId)
  // Halaman buku (Mode Jurnal, Mode Transaksi, Data awal, Akuntansi, Laporan) tanpa buku latihan yang dipilih.
  // Keputusan Tewe 19 Des 2026: jangan lagi menawarkan "Buat perusahaan baru" (sistem lama); arahkan sesuai peran.
  const noBook = staffRole || educator
    ? <div className="panel stack"><p>{t('Halaman ini menampilkan buku latihan murid. Guru dan admin sekolah membuka buku murid lewat Kelas & Tugas › Daftar murid (klik nama buku di bawah nama murid), atau memilihnya di "Ruang praktik aktif" di kiri atas.',
        'This page shows a student practice book. Teachers and school admins open a student book from Classes & Assignments › Students (click the book under the student name), or pick it under "Active practice workspace" at the top left.')}</p>
      <div>{classes.length > 0
        ? <button className="primary" onClick={() => setSection('roster')}>{t('Buka Daftar murid', 'Open students')}</button>
        : <button className="primary" onClick={() => setSection('school')}>{t('Buat kelas dulu', 'Create a class first')}</button>}</div></div>
    : <div className="stack"><Notice>{t('Anda belum punya buku latihan. Masukkan kode kelas dari guru di bawah ini; buku latihan dibuat otomatis begitu Anda masuk kelas.',
        'You have no practice book yet. Enter the class code from your teacher below; your practice book is created automatically once you join the class.')}</Notice>
      <JoinClass onJoined={company => { if (company) setSelected(company); refresh() }}/></div>
  const blockedReport = reportsHidden && hiddenReports.includes(section)
  const visible = links.filter(link => !(reportsHidden && hiddenReports.includes(link[0])) &&
    (link[0] !== 'company' || schools.length > 0 || canOpenSchool) && (link[0] !== 'school' || educator || staffRole) && (link[0] !== 'roster' || classes.length > 0))
  const activeGroup = links.find(link => link[0] === section)?.[4] ?? null
  const accountingSection = !['home','company','companyinfo','school','roster','tasks','guide','practice','mybooks'].includes(section) && !cycleSections.includes(section) && !ledgerSections.includes(section) && !financeSections.includes(section) && !tahap5Sections.includes(section) && !transaksiSection(section) && section !== 'government' && !openingTabs[section]
  return <div className="workspace" data-edition="education">
    <aside className="sidebar">
      <div className="edition-identity"><GraduationCap size={22} aria-hidden="true"/><strong>KAS Education</strong></div>
      {!showTree && <Field label={t('Ruang praktik aktif','Active practice workspace')}>
        <select value={currentId} onChange={e => setSelected(e.target.value)}>
        {!companies.length && <option value="">{t('Belum ada ruang praktik','No practice workspace yet')}</option>}
        {companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
      </select></Field>}
      <nav aria-label={t('Ruang kerja','Workspace')}>
        {/* Beranda selalu paling atas, di atas Ruang praktik. */}
        <button className="nav-core" aria-current={section === 'home' ? 'page' : undefined}
          onClick={() => setSection('home')}><LayoutDashboard size={18}/>{t('Beranda', 'Home')}</button>
        {showTree && tree && <PracticeMenu tree={tree} view={section === 'practice' ? practiceView : null} booksClass={section === 'mybooks' ? booksClass : null}
          onOpenSubject={next => { setPracticeView(next); setSection('practice'); void reloadTree() }}
          onOpenBooks={room => { setBooksClass(room); setSection('mybooks') }}/>}
        {Object.keys(groups).map(group => {
          const items = visible.filter(link => link[4] === group)
          if (!items.length) return null
          const [labelId, labelEn, GroupIcon] = groups[group]
          const active = items.some(link => link[0] === section)
          if (group === 'main') return null
          const expanded = (openGroup ?? activeGroup) === group
          return <div key={group} className="nav-group">
            <button className="nav-core" aria-expanded={expanded} data-active={active || undefined}
              onClick={() => setOpenGroup(expanded ? '' : group)}><GroupIcon size={18}/>{t(labelId, labelEn)}<ChevronDown className="nav-chevron" size={16}/></button>
            {expanded && <div className="nav-sub">{items.map(([key,id,en]) => <button key={key} aria-current={section === key ? 'page' : undefined}
              onClick={() => { setSection(key); if (window.matchMedia('(max-width: 760px)').matches) setOpenGroup('') }}>{t(...linkLabel(key, id, en))}</button>)}</div>}
          </div>
        })}
      </nav>
    </aside>
    <main className="workspace-main">
      <header className="page-heading"><p className="eyebrow">{current ? `KAS Education · ${current.name}` : 'KAS Education'}</p>
        <h1>{heading}</h1></header>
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
        {canOpenSchool && profile.account_role === 'school_admin' && (schools.length === 0 || !classes.some(c => schools.some(sc => sc.id === c.school_id))) &&
          <SchoolSetup schools={schools} classCount={classes.filter(c => schools.some(sc => sc.id === c.school_id)).length} onChanged={refresh}
            onOpenConsole={() => navigateTo(consolePath)}/>}
        {!current && canOpenSchool && profile.account_role === 'teacher' && schools.length === 0 && teachingSchools.length === 0 && <div className="panel stack"><p>{t('Mulai dengan membuat kelas: gabung ke sekolah Anda dengan kode sekolah, atau buat sekolah sendiri bila sekolah Anda belum ada di KAS. Setelah itu bagikan kode kelas ke murid.',
          'Start by creating a class: join your school with its school code, or create your own school if it is not on KAS yet. Then share the class code with students.')}</p>
          <div><button className="primary" onClick={() => setSection('school')}>{t('Buat kelas','Create a class')}</button></div></div>}
        {current && <CommandCentre key={currentId} company={currentId} onNavigate={target => setSection(target)}/>}
        <div className="dash-grid">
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
        </div>
      </div>}
      {!loading && section === 'company' && <CompanyWizard schools={schools} onCreated={id => { setSelected(id); refresh() }} onNavigate={target => setSection(target)}/>}
      {!loading && section === 'companyinfo' && (current
        ? <CompanyInfo key={currentId} company={currentId} onSaved={refresh}/>
        : <Notice>{t('Pilih ruang praktik terlebih dahulu.', 'Select a practice workspace first.')}</Notice>)}
      {!loading && section === 'practice' && tree && practiceView && <SubjectPage key={practiceView.classId + ':' + practiceView.subject} tree={tree} view={practiceView}
        currentId={currentId} gradable={classes.map(room => room.id)} onPick={pickBook}
        onOpenWork={id => { if (id) setSelected(id); setSection('tasks') }} onNewTask={() => setSection('tasks')}/>}
      {!loading && section === 'mybooks' && tree && booksClass && <MyBooksPage tree={tree} classId={booksClass} currentId={currentId} locked={role === 'student' ? stagedBooks : []}
        onOpen={(book, target) => pickBook(book, target)}/>}
      {!loading && section === 'tasks' && <Assignments user={user} classes={classes} schools={schools}/>}
      {!loading && section === 'guide' && <Guide student={studentCompanies.length > 0 && taughtClasses === 0 && schools.length === 0}/>}
      {!loading && section === 'roster' && <ClassRoster classes={classes} books={shownBooks(tree)}/>}
      {!loading && section === 'school' && <SchoolTools user={user} schools={schools} teachingSchools={teachingSchools} classes={classes} refresh={refresh}
        teacher={profile.account_role === 'teacher'} approved={profile.approval === 'approved'} schoolAdmin={profile.account_role === 'school_admin'}/>}
      {blockedReport && <Notice>{t('Laporan keuangan sedang Anda kerjakan di tugas, jadi laporan otomatis di buku ini dikunci sampai tugas dikumpulkan. Jurnal, buku besar, dan neraca saldo tetap bisa dibuka.',
        'You are preparing the financial statements in an assignment, so the automatic statements in this book are locked until you submit. Journal, general ledger and trial balance stay open.')}</Notice>}
      {cycleSections.includes(section) && current && !blockedReport && <CycleReports key={currentId + ':' + section} company={currentId} section={section as CycleSection}/>}
      {ledgerSections.includes(section) && current && <Ledgers key={currentId + ':' + section} company={currentId} section={section as LedgerSection} canPost={canPost}/>}
      {financeSections.includes(section) && current && <Finance key={currentId + ':' + section} company={currentId} section={section as FinanceSection} canPost={canPost}/>}
      {tahap5Sections.includes(section) && current && <Tahap5 key={currentId + ':' + section} company={currentId} section={section as Tahap5Section} canPost={canPost}/>}
      {transaksiSection(section) && current && <Transaksi key={currentId + ':' + section} company={currentId} section={section.slice(3) as TransaksiSection} canPost={canPost}/>}
      {openingTabs[section] && current && <OpeningBalances key={currentId} company={currentId} canPost={canPost} initialTab={openingTabs[section]}
        onTab={tab => setSection((Object.keys(openingTabs) as Section[]).find(key => openingTabs[key] === tab) ?? 'opening')} onNavigate={target => setSection(target)}/>}
      {section === 'government' && current && <Government key={currentId} company={currentId} template={current.template} canPost={canPost}/>}
      {(cycleSections.includes(section) || transaksiSection(section) || ledgerSections.includes(section) || financeSections.includes(section) || tahap5Sections.includes(section) || section === 'government' || Boolean(openingTabs[section])) && !current && !loading && noBook}
      {accountingSection && !blockedReport && (current
        ? <Accounting key={currentId + ':' + section} company={currentId} section={section as 'accounts'} canManage={canManage} canSetup={canSetup} canPost={canPost}/>
        : !loading && noBook)}
    </main>
    <FaqPanel staff={staffRole || educator}/>
  </div>
}
