import { OwnerApprovals, OwnerSchoolAdmins, accountRoleNames } from './Approvals'
import { OwnerRemovedStaff } from './RemovedStaff'
import { DeleteBlockersNotice, hasBlockers, type Blockers } from './DeleteBlockers'
import { OwnerAiBrain } from './OwnerAiBrain'
import { OwnerSchoolList } from './SchoolList'
import { loadMemberships, roleOrder, type Membership, type SchoolInfo } from './userSchools'
import { OwnerSubscriptions } from './Subscription'
import { Fragment, useContext, useEffect, useMemo, useState } from 'react'
import { Activity, Ban, BrainCircuit, BookOpen, CreditCard, FileSpreadsheet, GraduationCap, LayoutDashboard, Mail, MailCheck, Pencil, RefreshCw, RotateCcw, School as SchoolIcon, ShieldCheck, Trash2, UserCheck, UserPlus, Users } from 'lucide-react'
import { ConsoleLayout, shownSection, useConsoleSection, type ConsoleItem } from './ConsoleLayout'
import { supabase, unwrap } from './data'
import { ActionForm, DataTable, Field, Language, Notice, useT } from './ui'

type Overview = {
  users: number; users_confirmed: number; users_business: number; users_education: number; signups_7d: number
  active_today: number; active_7d: number; companies: number; practice_companies: number; schools: number
  classes: number; students: number; journals: number; journals_7d: number
}
type Daily = { day: string; signups: number; active_users: number; journals: number }
type PlatformUser = {
  user_id: string; email: string | null; display_name: string; edition: 'education'; confirmed: boolean
  created_at: string | null; last_sign_in_at: string | null; last_activity: string | null; companies: number
  journals: number; is_admin: boolean; admin_level: 'super_admin' | 'admin' | null; roles: string[]
  blocked: boolean; manageable: boolean
}
type AccountInfo = { account_role: string | null; approval: string | null }
// Jenis akun yang dipilih saat mendaftar (profiles.account_role); 'none' = belum memilih.
const accountKinds = ['student', 'teacher', 'school_admin', 'none'] as const
const kindOf = (info?: AccountInfo) => info?.account_role && info.account_role in accountRoleNames ? info.account_role : 'none'

type ActivityRow = {
  occurred_at: string; user_id: string; email: string | null; display_name: string | null; source: string
  action: string; company_name: string | null; details: Record<string, unknown>
}

const actionNames: Record<string, [string, string]> = {
  login: ['Masuk', 'Signed in'], logout: ['Keluar', 'Signed out'], open_company: ['Membuka perusahaan', 'Opened company'],
  view_report: ['Melihat laporan', 'Viewed report'], company_created: ['Membuat perusahaan', 'Created company'],
  account_created: ['Menambah akun', 'Added account'], year_opened: ['Membuka tahun buku', 'Opened fiscal year'],
  period_locked: ['Mengunci periode', 'Locked period'], member_set: ['Mengatur anggota', 'Set member'],
  member_removed: ['Menghapus anggota', 'Removed member'], student_enrolled: ['Mendaftarkan siswa', 'Enrolled student'],
  setup_saved: ['Menyimpan setup', 'Saved setup'], setup_completed: ['Menyelesaikan setup', 'Completed setup'],
  journal_general: ['Posting jurnal umum', 'Posted general journal'], journal_opening: ['Posting saldo awal', 'Posted opening balance'],
  journal_adjusting: ['Posting penyesuaian', 'Posted adjusting entry'], journal_closing: ['Posting jurnal penutup', 'Posted closing entry'],
  journal_reversal: ['Posting pembalik', 'Posted reversal'], account_activated: ['Mengaktifkan akun', 'Activated account'],
  account_deactivated: ['Menonaktifkan akun', 'Deactivated account'],
}
const adminActions: Record<string, [string, string]> = {
  user_updated: ['Admin mengubah data pengguna', 'Admin edited a user'], user_blocked: ['Admin menonaktifkan login pengguna', 'Admin blocked a user'],
  user_unblocked: ['Admin mengaktifkan kembali pengguna', 'Admin unblocked a user'], user_deleted: ['Admin menghapus akun', 'Admin deleted an account'],
  email_confirmed: ['Admin mengaktifkan email pengguna', 'Admin confirmed a user\'s email'],
  staff_restored: ['Owner mengaktifkan kembali akun yang dihapus', 'Owner restored a removed account'],
  email_released: ['Owner melepaskan email akun yang dihapus', 'Owner released a removed account\'s email'],
  staff_purged: ['Owner menghapus total akun', 'Owner deleted an account completely'],
  ai_changed: ['Admin mengganti otak AI', 'Admin switched the AI'],
}

function BarChart({ title, data, value, unit }: { title: string; data: Daily[]; value: (row: Daily) => number; unit: string }) {
  const language = useContext(Language)
  const [hover, setHover] = useState<number | null>(null)
  const max = Math.max(1, ...data.map(value))
  const width = 600, height = 150, top = 12, bottom = 22
  const step = width / Math.max(data.length, 1)
  const bar = Math.max(step - 2, 1)
  const plot = height - top - bottom
  const label = (day: string) => new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(day + 'T00:00:00Z'))
  const total = data.reduce((sum, row) => sum + value(row), 0)
  const active = hover === null ? null : data[hover]
  return <figure className="chart">
    <figcaption><strong>{title}</strong><span>{total} {unit}</span></figcaption>
    <div className="chart-plot">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={`${title}: ${total} ${unit}`}
        onMouseLeave={() => setHover(null)}>
        <line x1="0" x2={width} y1={top + plot} y2={top + plot} className="chart-axis"/>
        <line x1="0" x2={width} y1={top} y2={top} className="chart-grid"/>
        {data.map((row, index) => {
          const h = value(row) === 0 ? 0 : Math.max(2, (value(row) / max) * plot)
          const x = index * step + 1
          const y = top + plot - h
          const r = Math.min(4, bar / 2, h)
          return <g key={row.day} onMouseEnter={() => setHover(index)} onFocus={() => setHover(index)} tabIndex={-1}>
            <rect x={index * step} y={0} width={step} height={height} fill="transparent"/>
            {h > 0 && <path className="chart-bar" d={`M${x},${top + plot} V${y + r} Q${x},${y} ${x + r},${y} H${x + bar - r} Q${x + bar},${y} ${x + bar},${y + r} V${top + plot} Z`}/>}
          </g>
        })}
      </svg>
      <span className="chart-max">{max}</span>
      {active && <div className="chart-tip" style={{ left: `${((hover! + 0.5) / data.length) * 100}%` }}>
        <strong>{label(active.day)}</strong>{value(active)} {unit}</div>}
    </div>
    <div className="chart-x"><span>{data[0] && label(data[0].day)}</span><span>{data.at(-1) && label(data.at(-1)!.day)}</span></div>
  </figure>
}


export function OwnerConsole({ me }: { me: string }) {
  const db = supabase!
  const t = useT()
  const language = useContext(Language)
  const [overview, setOverview] = useState<Overview | null>(null)
  const [daily, setDaily] = useState<Daily[]>([])
  const [people, setPeople] = useState<PlatformUser[]>([])
  const [activity, setActivity] = useState<ActivityRow[]>([])
  const [level, setLevel] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const [kind, setKind] = useState('all')
  const [accounts, setAccounts] = useState<Record<string, AccountInfo>>({})
  const [schoolList, setSchoolList] = useState<SchoolInfo[]>([])
  const [memberships, setMemberships] = useState<Record<string, Membership[]>>({})
  const [school, setSchool] = useState('all')
  const [grouped, setGrouped] = useState(true)
  const [focus, setFocus] = useState<string>('')
  const [days, setDays] = useState(30)
  const [editing, setEditing] = useState<PlatformUser | null>(null)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState<{ text: string; error?: boolean } | null>(null)
  const [sending, setSending] = useState('')
  const [blockedDelete, setBlockedDelete] = useState<{ person: PlatformUser; info: Blockers } | null>(null)
  const [loading, setLoading] = useState(true)
  const [updated, setUpdated] = useState<Date | null>(null)
  const [rawSection, setSection] = useConsoleSection('ringkasan')
  const [version, setVersion] = useState(0)
  const refresh = () => setVersion(v => v + 1)

  useEffect(() => {
    let live = true
    async function load() {
      setError('')
      try {
        const [o, d, u, a, l, r] = await Promise.all([
          db.rpc('kas_admin_overview'), db.rpc('kas_admin_daily', { days }), db.rpc('kas_admin_users'),
          db.rpc('kas_admin_activity', { max_rows: 300, only_user: focus || null }), db.rpc('kas_admin_level'),
          db.from('profiles').select('id,account_role,approval'),
        ])
        if (!live) return
        setOverview(unwrap(o) as Overview); setDaily(unwrap(d) as Daily[]); setPeople(unwrap(u) as PlatformUser[])
        setActivity(unwrap(a) as ActivityRow[]); setLevel((l.data as string | null) ?? null); setUpdated(new Date())
        // Jenis akun hanya pelengkap: bila gagal dibaca, daftar tetap tampil tanpa label jenis.
        if (!r.error) setAccounts(Object.fromEntries((r.data ?? []).map(x => [x.id as string, { account_role: x.account_role as string | null, approval: x.approval as string | null }])))
      } catch (error) { if (live) setError(error instanceof Error ? error.message : String(error)) }
      finally { if (live) setLoading(false) }
    }
    void load()
    const timer = window.setInterval(load, 60_000)
    return () => { live = false; window.clearInterval(timer) }
  }, [db, days, focus, version])

  // Sekolah tiap pengguna (pelengkap: bila gagal, daftar tetap tampil tanpa sekolah).
  useEffect(() => {
    let live = true
    loadMemberships(db).then(x => { if (live) { setSchoolList(x.schools); setMemberships(x.memberships) } }).catch(() => {})
    return () => { live = false }
  }, [db, version])

  const time = (value: string | null) => value ? new Date(value).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }) : '—'
  const ago = (value: string | null) => {
    if (!value) return t('Belum pernah', 'Never')
    const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60000)
    const format = new Intl.RelativeTimeFormat(language, { numeric: 'auto' })
    if (minutes < 60) return format.format(-minutes, 'minute')
    if (minutes < 60 * 48) return format.format(-Math.round(minutes / 60), 'hour')
    return format.format(-Math.round(minutes / 1440), 'day')
  }
  const filtered = useMemo(() => people.filter(person => {
    const text = (person.display_name + ' ' + (person.email ?? '')).toLowerCase()
    if (query && !text.includes(query.toLowerCase())) return false
    if (status === 'unconfirmed' && person.confirmed) return false
    if (status === 'inactive' && person.last_activity && Date.now() - new Date(person.last_activity).getTime() < 14 * 86400000) return false
    if (status === 'admin' && !person.is_admin) return false
    const info = accounts[person.user_id]
    if (kind === 'pending' ? info?.approval !== 'pending' : kind !== 'all' && kindOf(info) !== kind) return false
    const mine = memberships[person.user_id] ?? []
    if (school === 'none' ? mine.length > 0 : school !== 'all' && !mine.some(m => m.school_id === school)) return false
    return true
  }), [people, query, status, kind, accounts, memberships, school])
  // Dikelompokkan per sekolah: admin sekolah, lalu guru, lalu murid; yang belum punya sekolah di akhir.
  const groups = useMemo(() => {
    if (!grouped) return [{ id: 'all', name: '', rows: filtered.map(person => ({ person, role: undefined as Membership['role'] | undefined })) }]
    const list = schoolList.filter(s => school === 'all' || s.id === school).map(s => ({ id: s.id, name: s.name,
      rows: filtered.flatMap(person => (memberships[person.user_id] ?? []).filter(m => m.school_id === s.id).map(m => ({ person, role: m.role as Membership['role'] | undefined })))
        .sort((a, b) => roleOrder[a.role!] - roleOrder[b.role!] || a.person.display_name.localeCompare(b.person.display_name)) }))
    const none = filtered.filter(person => !(memberships[person.user_id] ?? []).length).map(person => ({ person, role: undefined as Membership['role'] | undefined }))
    return [...list.filter(g => g.rows.length), ...(none.length ? [{ id: 'none', name: t('Belum punya sekolah', 'No school yet'), rows: none }] : [])]
  }, [grouped, filtered, schoolList, memberships, school, t])
  const schoolText = (m: Membership) => m.school_name + (m.role === 'student' ? (m.classes?.length ? ' · ' + m.classes.join(', ') : '')
    : ' · ' + (m.role === 'school_admin' ? t('Admin sekolah', 'School admin') : t('Guru', 'Teacher') + (m.pending ? ' (' + t('menunggu', 'pending') + ')' : '')))
  const kindCount = (key: string) => people.filter(p => key === 'pending' ? accounts[p.user_id]?.approval === 'pending' : kindOf(accounts[p.user_id]) === key).length
  const kindLabel = (key: string) => key === 'none' ? t('Belum memilih jenis akun', 'No account type yet') : t(...accountRoleNames[key])
  const focused = people.find(person => person.user_id === focus)

  const date = (value: string | null) => value ? new Date(value) : null
  const describe = (row: ActivityRow) => {
    if (row.action === 'admin_action') {
      const action = String(row.details.action ?? '')
      const target = people.find(p => p.user_id === row.details.target)
      return (adminActions[action] ? t(...adminActions[action]) : action)
        + ' · ' + (target?.display_name ?? (typeof row.details.email === 'string' ? row.details.email : t('akun terhapus', 'deleted account')))
    }
    return (actionNames[row.action] ? t(...actionNames[row.action]) : row.action)
      + (row.action === 'view_report' && typeof row.details.report === 'string' ? ' · ' + row.details.report : '')
  }
  async function exportExcel() {
    setExporting(true)
    try {
      const { workbook, download } = await import('./excel')
      const yes = t('Ya', 'Yes'), no = t('Tidak', 'No')
      const bytes = workbook([
        { name: t('Pengguna', 'Users'), header: [t('Nama', 'Name'), 'Email', t('Email terkonfirmasi', 'Email confirmed'),
            t('Login diblokir', 'Sign-in blocked'), t('Terdaftar', 'Registered'), t('Login terakhir', 'Last sign-in'), t('Aktivitas terakhir', 'Last activity'),
            t('Perusahaan', 'Companies'), t('Jurnal', 'Journals'), t('Jenis akun', 'Account type'), t('Persetujuan', 'Approval'), t('Sekolah', 'School'), t('Peran di buku', 'Book roles'), 'Admin KAS'],
          rows: filtered.map(p => [p.display_name, p.email, p.confirmed ? yes : no,
            p.blocked ? yes : no, date(p.created_at), date(p.last_sign_in_at), date(p.last_activity), Number(p.companies), Number(p.journals),
            kindLabel(kindOf(accounts[p.user_id])), accounts[p.user_id]?.approval === 'pending' ? t('Menunggu', 'Pending')
              : accounts[p.user_id]?.approval === 'rejected' ? t('Ditolak', 'Rejected') : '',
            (memberships[p.user_id] ?? []).map(schoolText).join('; '), p.roles.join(', '), p.admin_level === 'super_admin' ? 'Super Admin' : p.admin_level === 'admin' ? 'Admin' : '']) },
        { name: t('Aktivitas', 'Activity'), header: [t('Waktu', 'Time'), t('Nama', 'Name'), 'Email', t('Jenis', 'Type'), t('Aktivitas', 'Action'), t('Perusahaan', 'Company')],
          rows: activity.map(row => [date(row.occurred_at), row.display_name, row.email,
            row.action === 'admin_action' ? 'Admin' : row.source === 'sesi' ? t('Sesi', 'Session') : t('Transaksi', 'Transaction'), describe(row), row.company_name]) },
      ])
      download(bytes, `KAS-pengguna-${new Date().toISOString().slice(0, 10)}.xlsx`)
    } catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setExporting(false) }
  }
  async function act(run: () => PromiseLike<{ error: { message: string } | null }>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return
    setError('')
    const { error } = await run()
    if (error) {
      const messages: Record<string, string> = {
        not_allowed: t('Anda tidak berwenang mengelola akun ini.', 'You are not allowed to manage this account.'),
        already_confirmed: t('Email akun ini sudah terkonfirmasi.', 'This account\'s email is already confirmed.'),
        user_has_data: t('Akun ini sudah memiliki data akuntansi atau keanggotaan, jadi tidak dapat dihapus. Gunakan Nonaktifkan.',
          'This account already has accounting data or memberships and cannot be deleted. Use Block instead.'),
      }
      setError(messages[error.message] ?? error.message)
    } else refresh()
  }
  // Hapus akun: periksa dulu apa yang menahannya, supaya Owner langsung tahu alasannya dan langkah berikutnya.
  async function deleteUser(person: PlatformUser) {
    setError(''); setBlockedDelete(null)
    const check = await db.rpc('kas_admin_delete_blockers', { target: person.user_id })
    if (!check.error && check.data && hasBlockers(check.data as Blockers)) {
      setBlockedDelete({ person, info: check.data as Blockers })
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    if (!window.confirm(t(`Hapus akun ${person.display_name} (${person.email}) secara permanen?`, `Permanently delete ${person.display_name} (${person.email})?`))) return
    const { error } = await db.rpc('kas_admin_delete_user', { target: person.user_id })
    if (!error) { refresh(); return }
    const again = await db.rpc('kas_admin_delete_blockers', { target: person.user_id })
    if (!again.error && again.data && hasBlockers(again.data as Blockers)) setBlockedDelete({ person, info: again.data as Blockers })
    else setError(error.message === 'not_allowed' ? t('Anda tidak berwenang mengelola akun ini.', 'You are not allowed to manage this account.') : error.message)
  }

  // Kirim ulang email konfirmasi pendaftaran ke akun yang belum mengonfirmasi email.
  async function resendConfirmation(person: { user_id: string; display_name: string; email: string | null }) {
    if (!person.email) return
    if (!window.confirm(t(`Kirim ulang email konfirmasi ke ${person.display_name} (${person.email})?`,
      `Resend the confirmation email to ${person.display_name} (${person.email})?`))) return
    setSent(null); setSending(person.user_id)
    const { error } = await db.auth.resend({ type: 'signup', email: person.email,
      options: { emailRedirectTo: window.location.origin + import.meta.env.BASE_URL } })
    setSending('')
    if (error) {
      const wait = /rate limit|seconds|security purposes/i.test(error.message)
      setSent({ error: true, text: wait ? t('Email konfirmasi baru saja dikirim atau batas pengiriman email tercapai. Coba lagi beberapa menit lagi.',
        'A confirmation email was just sent or the email limit was reached. Try again in a few minutes.') : error.message })
      return
    }
    setSent({ text: t(`Email konfirmasi dikirim ulang ke ${person.email}. Minta ${person.display_name} membuka email itu (cek juga folder spam) lalu menekan tautannya.`,
      `Confirmation email resent to ${person.email}. Ask ${person.display_name} to open it (check spam too) and press the link.`) })
  }

  const unconfirmed = people.filter(person => !person.confirmed).length
  const items: ConsoleItem[] = [
    { key: 'ringkasan', label: t('Ringkasan', 'Overview'), icon: LayoutDashboard },
    { key: 'sekolah', label: t('Daftar sekolah', 'Schools'), icon: SchoolIcon },
    { key: 'persetujuan', label: t('Persetujuan', 'Approvals'), icon: UserCheck },
    { key: 'pengguna', label: t('Pengguna aplikasi', 'App users'), icon: Users, count: unconfirmed, countLabel: t('belum konfirmasi email', 'email unconfirmed') },
    { key: 'aktivitas', label: t('Aktivitas', 'Activity'), icon: Activity },
    { key: 'admin', label: t('Admin KAS', 'KAS admins'), icon: ShieldCheck },
    { key: 'langganan', label: t('Langganan & tagihan', 'Subscriptions & billing'), icon: CreditCard },
    { key: 'otak-ai', label: t('Otak AI', 'AI brain'), icon: BrainCircuit },
  ]
  const section = shownSection(items, rawSection)
  return <ConsoleLayout icon={ShieldCheck} name={t('Konsol Owner', 'Owner console')} eyebrow={`KAS PLATFORM · ${level === 'super_admin' ? 'Super Admin KAS' : 'Admin KAS'}`}
    items={items} section={section} onSection={setSection}
    actions={<div className="actions"><span className="muted">{t('Diperbarui', 'Updated')} {updated?.toLocaleTimeString(language) ?? '—'}</span>
      <button className="secondary" onClick={refresh}><RefreshCw size={16}/>{t('Muat ulang', 'Refresh')}</button></div>}>
    <div className="stack">
    {error && <Notice error>{error}</Notice>}
    {loading && !overview ? <p role="status">{t('Memuat konsol owner…', 'Loading owner console…')}</p> : <>
    {section === 'ringkasan' && <>
    {overview && <section className="kpis" aria-label={t('Ringkasan platform', 'Platform summary')}>
      <div className="kpi"><Users/><span>{t('Pengguna terdaftar', 'Registered users')}</span><strong>{overview.users}</strong>
        <small>{overview.users_confirmed} {t('email terkonfirmasi', 'confirmed')} · +{overview.signups_7d} {t('dalam 7 hari', 'in 7 days')}</small></div>
      <div className="kpi"><Activity/><span>{t('Pengguna aktif', 'Active users')}</span><strong>{overview.active_today}</strong>
        <small>{t('hari ini', 'today')} · {overview.active_7d} {t('dalam 7 hari', 'in 7 days')}</small></div>
      <div className="kpi"><GraduationCap/><span>{t('Sekolah', 'Schools')}</span><strong>{overview.schools}</strong>
        <small>{overview.classes} {t('kelas', 'classes')} · {overview.students} {t('siswa', 'students')} · {overview.practice_companies} {t('ruang praktik', 'practice books')}</small></div>
      <div className="kpi"><BookOpen/><span>{t('Jurnal diposting', 'Journals posted')}</span><strong>{overview.journals}</strong>
        <small>+{overview.journals_7d} {t('dalam 7 hari', 'in 7 days')}</small></div>
    </section>}
    <section className="panel stack">
      <div className="actions spread"><h2>{t('Tren harian', 'Daily trend')}</h2>
        <Field label={t('Rentang', 'Range')}><select value={days} onChange={e => setDays(Number(e.target.value))}>
          <option value={7}>7 {t('hari', 'days')}</option><option value={30}>30 {t('hari', 'days')}</option><option value={90}>90 {t('hari', 'days')}</option>
        </select></Field></div>
      <div className="charts">
        <BarChart title={t('Pendaftaran baru', 'New sign-ups')} data={daily} value={row => Number(row.signups)} unit={t('pengguna', 'users')}/>
        <BarChart title={t('Pengguna aktif per hari', 'Daily active users')} data={daily} value={row => Number(row.active_users)} unit={t('pengguna-hari', 'user-days')}/>
        <BarChart title={t('Jurnal diposting', 'Journals posted')} data={daily} value={row => Number(row.journals)} unit={t('jurnal', 'journals')}/>
      </div>
      <details><summary>{t('Tabel data harian', 'Daily data table')}</summary>
        <DataTable headers={[t('Tanggal', 'Date'),t('Pendaftaran', 'Sign-ups'),t('Aktif', 'Active'),t('Jurnal', 'Journals')]}
          rows={[...daily].reverse().map(row => ({ key: row.day, cells: [row.day,row.signups,row.active_users,row.journals] }))}/></details>
    </section>
    </>}
    {section === 'sekolah' && <OwnerSchoolList/>}
    {section === 'otak-ai' && <OwnerAiBrain level={level}/>}
    {section === 'langganan' && <OwnerSubscriptions/>}
    {section === 'persetujuan' && <><OwnerApprovals/><OwnerSchoolAdmins/></>}
    {section === 'pengguna' && <>
    {blockedDelete && <DeleteBlockersNotice name={blockedDelete.person.display_name} email={blockedDelete.person.email}
      info={blockedDelete.info} blocked={blockedDelete.person.blocked}
      onSchools={() => { setBlockedDelete(null); setSection('sekolah') }}
      onBlock={() => { const p = blockedDelete.person; setBlockedDelete(null)
        void act(() => db.rpc('kas_admin_block_user', { target: p.user_id, blocked: true }),
          t(`Nonaktifkan login ${p.display_name}? Data akuntansinya tetap tersimpan.`, `Block ${p.display_name} from signing in? Their accounting data is kept.`)) }}
      onClose={() => setBlockedDelete(null)}/>}
    {level === 'super_admin' && <OwnerRemovedStaff/>}
    <section className="panel stack">
      <div className="actions spread"><h2>{t('Daftar pengguna', 'User list')} <span className="muted">({filtered.length}/{people.length})</span></h2>
        <button className="secondary" onClick={() => void exportExcel()} disabled={exporting || !filtered.length}><FileSpreadsheet size={16}/>{exporting ? t('Menyiapkan…', 'Preparing…') : t('Ekspor Excel', 'Export to Excel')}</button></div>
      {editing && <section className="edit-user">
        <h3>{t('Edit pengguna', 'Edit user')} · {editing.email}</h3>
        <ActionForm key={editing.user_id} label={t('Simpan perubahan', 'Save changes')} onSubmit={async form => {
          const { error } = await db.rpc('kas_admin_update_user', { target: editing.user_id,
            new_name: String(form.get('name') ?? '').trim(), new_edition: 'education' })
          if (error) throw new Error(error.message)
          setEditing(null)
          refresh()
        }}><div className="fields">
          <Field label={t('Nama tampilan', 'Display name')}><input name="name" defaultValue={editing.display_name} required maxLength={120}/></Field>
        </div><button type="button" className="secondary" onClick={() => setEditing(null)}>{t('Batal', 'Cancel')}</button></ActionForm>
      </section>}
      <div className="fields">
        <Field label={t('Cari nama atau email', 'Search name or email')}><input type="search" value={query} onChange={e => setQuery(e.target.value)}/></Field>
        <Field label="Status"><select value={status} onChange={e => setStatus(e.target.value)}>
          <option value="all">{t('Semua', 'All')}</option><option value="unconfirmed">{t('Email belum dikonfirmasi', 'Email unconfirmed')}</option>
          <option value="inactive">{t('Tidak aktif 14 hari', 'Inactive 14 days')}</option><option value="admin">Admin KAS</option></select></Field>
        <Field label={t('Jenis akun', 'Account type')}><select value={kind} onChange={e => setKind(e.target.value)}>
          <option value="all">{t('Semua jenis', 'All types')}</option>
          {accountKinds.map(key => <option key={key} value={key}>{kindLabel(key)} ({kindCount(key)})</option>)}
          <option value="pending">{t('Menunggu persetujuan', 'Awaiting approval')} ({kindCount('pending')})</option></select></Field>
        <Field label={t('Sekolah', 'School')}><select value={school} onChange={e => setSchool(e.target.value)}>
          <option value="all">{t('Semua sekolah', 'All schools')}</option>
          {schoolList.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          <option value="none">{t('Belum punya sekolah', 'No school yet')}</option></select></Field>
      </div>
      <label className="check pt-group-toggle"><input type="checkbox" checked={grouped} onChange={e => setGrouped(e.target.checked)}/>
        {t('Kelompokkan per sekolah (admin sekolah, guru, lalu murid)', 'Group by school (school admin, teachers, then students)')}</label>
      {sent && <Notice error={sent.error}>{sent.text}</Notice>}
      {!filtered.length ? <p className="empty">{t('Belum ada data.', 'No records yet.')}</p> :
      <div className="people-table" role="region" aria-label={t('Daftar pengguna', 'User list')}>
        <table><thead><tr><th scope="col">{t('Pengguna', 'User')}</th><th scope="col">{t('Waktu', 'Time')}</th>
          <th scope="col" className="num">{t('Perusahaan', 'Companies')}</th><th scope="col" className="num">{t('Jurnal', 'Journals')}</th><th scope="col"><span className="sr-only">{t('Aksi', 'Actions')}</span></th></tr></thead>
        <tbody>{groups.map(group => <Fragment key={group.id}>
          {grouped && <tr className="pt-group"><th colSpan={5} scope="colgroup"><span className="pt-group-in"><SchoolIcon size={16}/><span>{group.name}</span>
            <small>{group.id === 'none' ? `${group.rows.length} ${t('pengguna', 'users')}` : ([['school_admin', t('admin sekolah', 'school admin')], ['teacher', t('guru', 'teachers')], ['student', t('murid', 'students')]] as const)
              .map(([key, label]) => `${group.rows.filter(row => row.role === key).length} ${label}`).join(' · ')}</small></span></th></tr>}
          {group.rows.map(({ person }) => <tr key={group.id + person.user_id}>
          <td className="pt-user"><div className="pt-user-in"><span className="user-cell"><strong>{person.display_name}</strong><small>{person.email ?? '—'}</small></span>
            <span className="badges">{person.user_id in accounts && !(person.is_admin && kindOf(accounts[person.user_id]) === 'none') && <span className={'badge kind kind-' + kindOf(accounts[person.user_id])}>
                {kindOf(accounts[person.user_id]) === 'student' ? <GraduationCap size={13}/> : kindOf(accounts[person.user_id]) === 'school_admin' ? <SchoolIcon size={13}/> : kindOf(accounts[person.user_id]) === 'teacher' ? <BookOpen size={13}/> : null}
                {kindLabel(kindOf(accounts[person.user_id]))}{accounts[person.user_id].approval === 'pending' ? ' · ' + t('menunggu', 'pending') : accounts[person.user_id].approval === 'rejected' ? ' · ' + t('ditolak', 'rejected') : ''}</span>}
              {person.confirmed
              ? <span className="badge good">{t('Terkonfirmasi', 'Confirmed')}</span>
              : <span className="badge warn">{t('Belum konfirmasi', 'Unconfirmed')}</span>}
              {person.blocked && <span className="badge danger"><Ban size={13}/>{t('Diblokir', 'Blocked')}</span>}
              {person.admin_level && <span className="badge admin"><ShieldCheck size={13}/>{person.admin_level === 'super_admin' ? 'Super Admin' : 'Admin'}</span>}</span>
            {(memberships[person.user_id] ?? []).length > 0 && <span className="pt-schools">{(memberships[person.user_id] ?? []).map(m =>
              <small key={m.school_id + m.role}><SchoolIcon size={13}/>{schoolText(m)}</small>)}</span>}</div></td>
          <td className="pt-time"><dl>
            <div><dt>{t('Aktivitas', 'Activity')}</dt><dd>{ago(person.last_activity)}</dd></div>
            <div><dt>Login</dt><dd>{ago(person.last_sign_in_at)}</dd></div>
            <div><dt>{t('Daftar', 'Joined')}</dt><dd>{time(person.created_at)}</dd></div></dl></td>
          <td className="num pt-count" data-label={t('Perusahaan', 'Companies')}>{person.companies}</td>
          <td className="num pt-count" data-label={t('Jurnal', 'Journals')}>{person.journals}</td>
          <td className="pt-actions">
        <span className="row-actions">
          <button className="link-button" onClick={() => { setFocus(person.user_id); setSection('aktivitas') }}>{t('Aktivitas', 'Activity')}</button>
          {!person.confirmed && person.email && <button className="icon-button" disabled={sending === person.user_id}
            title={t('Kirim ulang email konfirmasi', 'Resend confirmation email')}
            aria-label={t('Kirim ulang email konfirmasi ke ', 'Resend confirmation email to ') + person.display_name}
            onClick={() => void resendConfirmation(person)}><Mail size={15}/></button>}
          {!person.confirmed && person.manageable && <button className="icon-button"
            title={t('Aktifkan langsung (tandai email terkonfirmasi)', 'Activate now (mark email confirmed)')}
            aria-label={t('Aktifkan langsung ', 'Activate now ') + person.display_name}
            onClick={() => void act(() => db.rpc('kas_admin_confirm_email', { target: person.user_id }),
              t(`Aktifkan akun ${person.display_name} (${person.email ?? ''}) sekarang tanpa menunggu email konfirmasi?\n\nPastikan email itu benar milik orangnya. Setelah ini ia bisa langsung masuk dengan kata sandinya.`,
                `Activate ${person.display_name} (${person.email ?? ''}) now without the confirmation email?\n\nMake sure the email really belongs to them. They can then sign in with their password right away.`))}><MailCheck size={15}/></button>}
          {person.manageable && <>
            <button className="icon-button" title={t('Edit', 'Edit')} aria-label={t('Edit ', 'Edit ') + person.display_name}
              onClick={() => setEditing(person)}><Pencil size={15}/></button>
            <button className="icon-button" title={person.blocked ? t('Aktifkan kembali', 'Unblock') : t('Nonaktifkan login', 'Block sign-in')}
              aria-label={(person.blocked ? t('Aktifkan kembali ', 'Unblock ') : t('Nonaktifkan ', 'Block ')) + person.display_name}
              onClick={() => void act(() => db.rpc('kas_admin_block_user', { target: person.user_id, blocked: !person.blocked }),
                person.blocked ? undefined : t(`Nonaktifkan login ${person.display_name}? Data akuntansinya tetap tersimpan.`, `Block ${person.display_name} from signing in? Their accounting data is kept.`))}>
              {person.blocked ? <RotateCcw size={15}/> : <Ban size={15}/>}</button>
            <button className="icon-button danger" title={t('Hapus akun', 'Delete account')} aria-label={t('Hapus ', 'Delete ') + person.display_name}
              onClick={() => void deleteUser(person)}><Trash2 size={15}/></button>
          </>}
        </span></td>
        </tr>)}</Fragment>)}</tbody></table></div>}
    </section>
    </>}
    {section === 'aktivitas' && <>
    <section className="panel stack">
      <div className="actions spread"><h2>{focused ? t('Aktivitas ', 'Activity of ') + focused.display_name : t('Aktivitas terbaru (30 hari)', 'Recent activity (30 days)')}</h2>
        {focused && <button className="secondary" onClick={() => setFocus('')}>{t('Tampilkan semua pengguna', 'Show all users')}</button>}</div>
      <DataTable headers={[t('Waktu', 'Time'),t('Pengguna', 'User'),t('Jenis', 'Type'),t('Aktivitas', 'Action'),t('Perusahaan', 'Company')]}
        rows={activity.map((row, index) => ({ key: row.occurred_at + index, cells: [
          time(row.occurred_at),
          <span className="user-cell"><strong>{row.display_name ?? '—'}</strong><small>{row.email ?? ''}</small></span>,
          row.action === 'admin_action' ? 'Admin' : row.source === 'sesi' ? t('Sesi', 'Session') : t('Transaksi', 'Transaction'),
          describe(row),
          row.company_name ?? '—',
        ] }))}/>
    </section>
    </>}
    {section === 'admin' && <>
    <section className="panel stack">
      <h2><UserPlus size={19}/> {t('Kelola Admin KAS', 'Manage KAS admins')}</h2>
      <p className="muted">{t('Admin KAS dapat melihat konsol ini (operasional dan layanan). Super Admin juga dapat mengelola admin. Akses jurnal tetap mengikuti keanggotaan perusahaan.',
        'KAS admins can view this console (operations and support). Super Admins can also manage admins. Journal access still follows company membership.')}</p>
      {level !== 'super_admin' && <p className="notice">{t('Hanya Super Admin yang dapat menambah, mengubah, atau mencabut Admin KAS. Admin KAS juga tidak dapat mengubah atau menghapus akun admin lain.',
        'Only a Super Admin can add, change, or revoke KAS admins. KAS admins also cannot edit or delete other admin accounts.')}</p>}
      {level === 'super_admin' && <ActionForm label={t('Simpan akses', 'Save access')} onSubmit={async form => {
        const level = String(form.get('level'))
        unwrap(await db.rpc('kas_admin_set', { member_email: String(form.get('email') ?? '').trim(), member_level: level === 'none' ? null : level }))
        refresh()
      }}><div className="fields">
        <Field label={t('Email pengguna terdaftar', 'Registered user email')}><input name="email" type="email" required/></Field>
        <Field label={t('Akses', 'Access')}><select name="level"><option value="admin">Admin KAS</option><option value="super_admin">Super Admin KAS</option>
          <option value="none">{t('Cabut akses admin', 'Revoke admin access')}</option></select></Field>
      </div></ActionForm>}
      <DataTable headers={[t('Admin', 'Admin'),t('Level', 'Level')]} rows={people.filter(p => p.is_admin).map(p => ({
        key: p.user_id, cells: [<span className="user-cell"><strong>{p.display_name}{p.user_id === me ? ' (' + t('Anda', 'you') + ')' : ''}</strong><small>{p.email}</small></span>,
          p.admin_level === 'super_admin' ? 'Super Admin KAS' : 'Admin KAS'] }))}/>
    </section>
    </>}
    </>}
    </div>
  </ConsoleLayout>
}
