import { useContext, useEffect, useMemo, useState } from 'react'
import { Activity, Ban, BookOpen, FileSpreadsheet, GraduationCap, Pencil, RefreshCw, RotateCcw, School, ShieldCheck, Trash2, TriangleAlert, UserPlus, Users } from 'lucide-react'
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
type SchoolRow = {
  id: string; name: string; owner_id: string; owner_name: string | null; owner_email: string | null
  classes: number; teachers: number; students: number; assignments: number; last_activity: string | null
}
type PendingDelete = { kind: 'school' | 'account'; id: string; label: string; expected: string; warning: string }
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
  account_deleted: ['Owner menghapus akun beserta datanya', 'Owner deleted an account and its data'],
  school_deleted: ['Owner menghapus sekolah beserta datanya', 'Owner deleted a school and its data'],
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
  const [schools, setSchools] = useState<SchoolRow[]>([])
  const [pending, setPending] = useState<PendingDelete | null>(null)
  const [typed, setTyped] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [level, setLevel] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const [focus, setFocus] = useState<string>('')
  const [days, setDays] = useState(30)
  const [editing, setEditing] = useState<PlatformUser | null>(null)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [updated, setUpdated] = useState<Date | null>(null)
  const [version, setVersion] = useState(0)
  const refresh = () => setVersion(v => v + 1)

  useEffect(() => {
    let live = true
    async function load() {
      setError('')
      try {
        const [o, d, u, a, l, s] = await Promise.all([
          db.rpc('kas_admin_overview'), db.rpc('kas_admin_daily', { days }), db.rpc('kas_admin_users'),
          db.rpc('kas_admin_activity', { max_rows: 300, only_user: focus || null }), db.rpc('kas_admin_level'),
          db.rpc('kas_owner_schools'),
        ])
        if (!live) return
        setOverview(unwrap(o) as Overview); setDaily(unwrap(d) as Daily[]); setPeople(unwrap(u) as PlatformUser[])
        setActivity(unwrap(a) as ActivityRow[]); setLevel((l.data as string | null) ?? null); setSchools(unwrap(s) as SchoolRow[]); setUpdated(new Date())
      } catch (error) { if (live) setError(error instanceof Error ? error.message : String(error)) }
      finally { if (live) setLoading(false) }
    }
    void load()
    const timer = window.setInterval(load, 60_000)
    return () => { live = false; window.clearInterval(timer) }
  }, [db, days, focus, version])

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
    return true
  }), [people, query, status])
  const focused = people.find(person => person.user_id === focus)

  const date = (value: string | null) => value ? new Date(value) : null
  const describe = (row: ActivityRow) => {
    if (row.action === 'admin_action') {
      const action = String(row.details.action ?? '')
      const target = people.find(p => p.user_id === row.details.target)
      return (adminActions[action] ? t(...adminActions[action]) : action)
        + ' · ' + (target?.display_name ?? (typeof row.details.email === 'string' ? row.details.email
          : typeof row.details.school === 'string' ? row.details.school : t('akun terhapus', 'deleted account')))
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
            t('Perusahaan', 'Companies'), t('Jurnal', 'Journals'), t('Peran', 'Roles'), 'Admin KAS'],
          rows: filtered.map(p => [p.display_name, p.email, p.confirmed ? yes : no,
            p.blocked ? yes : no, date(p.created_at), date(p.last_sign_in_at), date(p.last_activity), Number(p.companies), Number(p.journals),
            p.roles.join(', '), p.admin_level === 'super_admin' ? 'Super Admin' : p.admin_level === 'admin' ? 'Admin' : '']) },
        { name: t('Sekolah', 'Schools'), header: [t('Sekolah', 'School'), t('Pemilik', 'Owner'), 'Email', t('Kelas', 'Classes'), t('Guru', 'Teachers'),
            t('Siswa', 'Students'), t('Tugas', 'Assignments'), t('Aktivitas terakhir', 'Last activity')],
          rows: schools.map(s => [s.name, s.owner_name, s.owner_email, Number(s.classes), Number(s.teachers), Number(s.students), Number(s.assignments), date(s.last_activity)]) },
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
        user_has_data: t('Akun ini sudah memiliki data akuntansi atau keanggotaan, jadi tidak dapat dihapus. Gunakan Nonaktifkan.',
          'This account already has accounting data or memberships and cannot be deleted. Use Block instead.'),
      }
      setError(messages[error.message] ?? error.message)
    } else refresh()
  }

  const errorMessages: Record<string, string> = {
    not_allowed: t('Anda tidak berwenang melakukan tindakan ini.', 'You are not allowed to do this.'),
    confirm_mismatch: t('Teks konfirmasi tidak cocok.', 'The confirmation text does not match.'),
    owns_school: t('Akun ini pemilik sekolah. Hapus sekolahnya dulu di Daftar sekolah, lalu hapus akunnya.', 'This account owns a school. Delete the school first, then the account.'),
    not_found: t('Sekolah tidak ditemukan (mungkin sudah terhapus).', 'School not found (it may already be deleted).'),
    user_not_found: t('Akun tidak ditemukan (mungkin sudah terhapus).', 'Account not found (it may already be deleted).'),
  }
  const matches = pending ? (pending.kind === 'account' ? typed.trim().toLowerCase() === pending.expected.toLowerCase() : typed.trim() === pending.expected) : false
  function askDelete(next: PendingDelete) { setTyped(''); setError(''); setPending(next) }
  async function confirmDelete() {
    if (!pending || !matches) return
    setDeleting(true); setError('')
    const { error } = pending.kind === 'school'
      ? await db.rpc('kas_owner_delete_school', { target: pending.id, confirm_name: typed.trim() })
      : await db.rpc('kas_owner_delete_account', { target: pending.id, confirm_email: typed.trim() })
    setDeleting(false)
    if (error) { setError(errorMessages[error.message] ?? error.message); return }
    setPending(null); setTyped(''); refresh()
  }
  const superAdmin = level === 'super_admin'

  if (loading && !overview) return <p role="status">{t('Memuat konsol owner…', 'Loading owner console…')}</p>
  return <div className="stack">
    <div className="actions spread">
      <p className="muted">{level === 'super_admin' ? 'Super Admin KAS' : 'Admin KAS'} · {t('Diperbarui', 'Updated')} {updated?.toLocaleTimeString(language)} · {t('otomatis tiap 60 detik', 'auto-refreshes every 60s')}</p>
      <button className="secondary" onClick={refresh}><RefreshCw size={16}/>{t('Muat ulang', 'Refresh')}</button>
    </div>
    {error && <Notice error>{error}</Notice>}
    {pending && <section className="delete-confirm" role="alertdialog" aria-labelledby="delete-title">
      <h2 id="delete-title"><TriangleAlert size={20}/>{pending.kind === 'school' ? t('Hapus sekolah', 'Delete school') : t('Hapus akun', 'Delete account')} · {pending.label}</h2>
      <p>{pending.warning}</p>
      <p><strong>{t('Tindakan ini permanen dan tidak bisa dibatalkan.', 'This is permanent and cannot be undone.')}</strong></p>
      <Field label={pending.kind === 'school' ? t(`Ketik nama sekolah "${pending.expected}" untuk konfirmasi`, `Type the school name "${pending.expected}" to confirm`)
        : t(`Ketik email "${pending.expected}" untuk konfirmasi`, `Type the email "${pending.expected}" to confirm`)}>
        <input value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" autoFocus/></Field>
      <div className="actions">
        <button className="danger-button" disabled={!matches || deleting} onClick={() => void confirmDelete()}><Trash2 size={16}/>{deleting ? t('Menghapus…', 'Deleting…') : t('Hapus permanen', 'Delete permanently')}</button>
        <button className="secondary" onClick={() => setPending(null)}>{t('Batal', 'Cancel')}</button>
      </div>
    </section>}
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
      <h2><School size={19}/> {t('Daftar sekolah', 'Schools')} <span className="muted">({schools.length})</span></h2>
      {superAdmin && <p className="muted">{t('Menghapus sekolah ikut menghapus kelas, tugas, nilai, siswa terdaftar, dan perusahaan latihan di sekolah itu. Akun guru dan siswa tetap ada; hapus akunnya di Pengguna aplikasi bila perlu.',
        'Deleting a school also deletes its classes, assignments, grades, enrolments and practice companies. Teacher and student accounts remain; delete them under App users if needed.')}</p>}
      <DataTable headers={[t('Sekolah', 'School'),t('Pemilik', 'Owner'),t('Kelas', 'Classes'),t('Guru', 'Teachers'),t('Siswa', 'Students'),t('Tugas', 'Assignments'),t('Aktivitas terakhir', 'Last activity'),'']}
        rows={schools.map(school => ({ key: school.id, cells: [
          <strong>{school.name}</strong>,
          <span className="user-cell"><strong>{school.owner_name ?? '—'}</strong><small>{school.owner_email ?? ''}</small></span>,
          school.classes, school.teachers, school.students, school.assignments, ago(school.last_activity),
          superAdmin ? <button className="icon-button danger" title={t('Hapus sekolah', 'Delete school')} aria-label={t('Hapus sekolah ', 'Delete school ') + school.name}
            onClick={() => askDelete({ kind: 'school', id: school.id, label: school.name, expected: school.name,
              warning: t(`Sekolah ${school.name} beserta ${school.classes} kelas, ${school.students} siswa terdaftar, ${school.assignments} tugas, nilai, dan perusahaan latihannya akan dihapus.`,
                `${school.name} with ${school.classes} classes, ${school.students} enrolments, ${school.assignments} assignments, grades and practice companies will be deleted.`) })}><Trash2 size={15}/></button> : '',
        ] }))}/>
    </section>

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

    <section className="panel stack">
      <div className="actions spread"><h2>{t('Pengguna aplikasi', 'App users')} <span className="muted">({filtered.length}/{people.length})</span></h2>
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
      </div>
      <DataTable headers={[t('Pengguna', 'User'),'Status',t('Terdaftar', 'Registered'),t('Login terakhir', 'Last sign-in'),
        t('Aktivitas terakhir', 'Last activity'),t('Perusahaan', 'Companies'),t('Jurnal', 'Journals'),t('Peran', 'Roles'),'']}
        rows={filtered.map(person => ({ key: person.user_id, cells: [
          <span className="user-cell"><strong>{person.display_name}</strong><small>{person.email ?? '—'}</small></span>,
          <span className="badges">{person.confirmed
            ? <span className="badge good">{t('Terkonfirmasi', 'Confirmed')}</span>
            : <span className="badge warn">{t('Belum konfirmasi', 'Unconfirmed')}</span>}
            {person.blocked && <span className="badge danger"><Ban size={13}/>{t('Diblokir', 'Blocked')}</span>}
            {person.admin_level && <span className="badge admin"><ShieldCheck size={13}/>{person.admin_level === 'super_admin' ? 'Super Admin' : 'Admin'}</span>}</span>,
          time(person.created_at), ago(person.last_sign_in_at), ago(person.last_activity), person.companies, person.journals,
          person.roles.length ? person.roles.join(', ') : '—',
          <span className="row-actions">
            <button className="link-button" onClick={() => setFocus(person.user_id)}>{t('Aktivitas', 'Activity')}</button>
            {person.manageable && <>
              <button className="icon-button" title={t('Edit', 'Edit')} aria-label={t('Edit ', 'Edit ') + person.display_name}
                onClick={() => setEditing(person)}><Pencil size={15}/></button>
              <button className="icon-button" title={person.blocked ? t('Aktifkan kembali', 'Unblock') : t('Nonaktifkan login', 'Block sign-in')}
                aria-label={(person.blocked ? t('Aktifkan kembali ', 'Unblock ') : t('Nonaktifkan ', 'Block ')) + person.display_name}
                onClick={() => void act(() => db.rpc('kas_admin_block_user', { target: person.user_id, blocked: !person.blocked }),
                  person.blocked ? undefined : t(`Nonaktifkan login ${person.display_name}? Data akuntansinya tetap tersimpan.`, `Block ${person.display_name} from signing in? Their accounting data is kept.`))}>
                {person.blocked ? <RotateCcw size={15}/> : <Ban size={15}/>}</button>
              <button className="icon-button danger" title={t('Hapus akun', 'Delete account')} aria-label={t('Hapus ', 'Delete ') + person.display_name}
                onClick={() => superAdmin && person.email && !person.is_admin
                  ? askDelete({ kind: 'account', id: person.user_id, label: `${person.display_name} (${person.email})`, expected: person.email,
                    warning: t('Akun ini dihapus beserta kelas yang diajarnya (tugas, nilai, siswa terdaftar), perusahaan latihan, jawaban, nilai, dan bank soalnya. Jurnal yang dibuatnya di perusahaan lain tetap ada dan dicatat atas nama Anda.',
                      'The account is deleted with the classes it teaches (assignments, grades, enrolments), its practice companies, answers, grades and question bank. Journals it posted in other companies stay and are attributed to you.') })
                  : void act(() => db.rpc('kas_admin_delete_user', { target: person.user_id }),
                    t(`Hapus akun ${person.display_name} (${person.email}) secara permanen?`, `Permanently delete ${person.display_name} (${person.email})?`))}><Trash2 size={15}/></button>
            </>}
          </span>,
        ] }))}/>
    </section>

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
  </div>
}
