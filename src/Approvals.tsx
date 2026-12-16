import { useEffect, useState, type FormEvent } from 'react'
import { Ban, Check, Copy, RotateCcw, School as SchoolIcon, Trash2, UserCheck, UserPlus, X } from 'lucide-react'
import { supabase, unwrap, type School } from './data'
import { DataTable, Field, Notice, errorText, useT } from './ui'

// Persetujuan akun: admin sekolah disetujui owner; guru bergabung ke sekolah dengan kode sekolah dan disetujui admin sekolah atau owner.
export const accountRoleNames: Record<string, [string, string]> = {
  student: ['Murid', 'Student'], teacher: ['Guru', 'Teacher'], school_admin: ['Admin sekolah', 'School admin'],
}
const approvalNames: Record<string, [string, string]> = {
  pending: ['Menunggu', 'Pending'], approved: ['Disetujui', 'Approved'], rejected: ['Ditolak', 'Rejected'],
}

// Guru: masukkan kode sekolah untuk meminta bergabung.
export function JoinSchool({ onChanged }: { onChanged: () => void }) {
  const db = supabase!
  const t = useT()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [requests, setRequests] = useState<{ school_id: string; status: string }[]>([])
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let live = true
    void db.from('school_teachers').select('school_id,status').then(r => { if (live && !r.error) setRequests(r.data ?? []) })
    return () => { live = false }
  }, [db, version])
  const pending = requests.filter(r => r.status === 'pending').length
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setMessage(null)
    try {
      const result = (unwrap(await db.rpc('kas_school_request', { school_code: code })) as { status: string; school_name: string | null }[])[0]
      const texts: Record<string, [string, string]> = {
        requested: [`Permintaan terkirim ke ${result.school_name}. Tunggu persetujuan admin sekolah.`, `Request sent to ${result.school_name}. Wait for the school admin to approve.`],
        pending: [`Permintaan ke ${result.school_name} masih menunggu persetujuan.`, `Your request to ${result.school_name} is still pending.`],
        already: [`Anda sudah menjadi guru di ${result.school_name}.`, `You already teach at ${result.school_name}.`],
        invalid_code: ['Kode sekolah tidak ditemukan. Minta kode ke admin sekolah Anda.', 'School code not found. Ask your school admin for the code.'],
        too_many_attempts: ['Terlalu banyak kode salah. Coba lagi 15 menit lagi.', 'Too many wrong codes. Try again in 15 minutes.'],
      }
      setMessage({ text: t(...(texts[result.status] ?? [result.status, result.status])), error: result.status === 'invalid_code' || result.status === 'too_many_attempts' })
      if (result.status === 'requested') { setCode(''); setVersion(v => v + 1); onChanged() }
    } catch (error) {
      setMessage({ text: errorText(t, error instanceof Error ? error.message : String(error)), error: true })
    } finally { setBusy(false) }
  }
  return <section className="panel stack">
    <h2><SchoolIcon size={20} aria-hidden="true"/> {t('Gabung sekolah', 'Join a school')}</h2>
    <p>{t('Masukkan kode sekolah dari admin sekolah Anda. Setelah disetujui, Anda bisa membuat kelas dan membagikan kode kelas ke murid.',
      'Enter the school code from your school admin. Once approved, you can create classes and share class codes with students.')}</p>
    {pending > 0 && <Notice>{t(`${pending} permintaan bergabung masih menunggu persetujuan admin sekolah.`, `${pending} join request(s) waiting for the school admin.`)}</Notice>}
    <form className="action-form" onSubmit={submit}><fieldset disabled={busy}>
      <Field label={t('Kode sekolah', 'School code')}><input value={code} onChange={e => setCode(e.target.value.toUpperCase())} maxLength={8} required
        autoComplete="off" spellCheck={false} placeholder="S4K7LM" style={{ fontFamily: 'monospace', letterSpacing: '.2em' }}/></Field>
      <button className="primary" type="submit">{busy ? t('Memproses…', 'Working…') : t('Kirim permintaan', 'Send request')}</button>
    </fieldset></form>
    {message && <Notice error={message.error}>{message.text}</Notice>}
  </section>
}

type TeacherRow = { school_id: string; user_id: string; display_name: string; email: string | null; status: string; created_at: string }

// Admin sekolah: kode sekolah dan persetujuan guru.
export function SchoolTeachers({ schools }: { schools: (School & { join_code?: string | null })[] }) {
  const db = supabase!
  const t = useT()
  const [teachers, setTeachers] = useState<TeacherRow[]>([])
  const [version, setVersion] = useState(0)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  useEffect(() => {
    let live = true
    void db.rpc('kas_school_teachers').then(r => { if (live && !r.error) setTeachers((r.data ?? []) as TeacherRow[]) })
    return () => { live = false }
  }, [db, schools, version])
  if (!schools.length) return null
  async function review(row: TeacherRow, approve: boolean) {
    setMessage(null)
    const r = await db.rpc('kas_teacher_review', { school: row.school_id, teacher: row.user_id, approve })
    if (r.error) setMessage({ text: errorText(t, r.error.message), error: true })
    else { setVersion(v => v + 1); setMessage({ text: approve ? t(`${row.display_name} disetujui sebagai guru.`, `${row.display_name} approved as a teacher.`)
      : t(`Permintaan ${row.display_name} ditolak.`, `${row.display_name}'s request declined.`), error: false }) }
  }
  const pending = teachers.filter(x => x.status === 'pending')
  return <section className="stack">
    <h3><UserCheck size={18} aria-hidden="true"/> {t('Guru di sekolah', 'Teachers at your school')}</h3>
    <p className="muted">{t('Bagikan kode sekolah ke guru. Guru memasukkannya di Beranda → Gabung sekolah, lalu Anda menyetujui di sini.',
      'Share the school code with teachers. They enter it under Home → Join a school, then you approve them here.')}</p>
    <div className="badges">{schools.map(s => s.join_code && <span key={s.id} className="badge" style={{ fontSize: '.85rem' }}>
      {s.name}: <strong style={{ fontFamily: 'monospace', letterSpacing: '.12em' }}>{s.join_code}</strong>
      <button className="link-button" aria-label={t('Salin kode sekolah', 'Copy school code')} onClick={() => void navigator.clipboard.writeText(s.join_code!).then(
        () => setMessage({ text: t('Kode sekolah disalin.', 'School code copied.'), error: false }), () => window.prompt(t('Salin manual:', 'Copy manually:'), s.join_code!))}><Copy size={13}/></button>
    </span>)}</div>
    {pending.length > 0 && <Notice>{t(`${pending.length} guru menunggu persetujuan Anda.`, `${pending.length} teacher(s) waiting for your approval.`)}</Notice>}
    {teachers.length > 0 && <DataTable headers={[t('Guru', 'Teacher'), 'Email', t('Sekolah', 'School'), t('Status', 'Status'), '']}
      rows={teachers.map(row => ({ key: row.school_id + row.user_id, cells: [
        row.display_name, row.email ?? '—', schools.find(s => s.id === row.school_id)?.name ?? '—',
        <span className={row.status === 'approved' ? 'badge good' : 'badge warn'}>{t(...(approvalNames[row.status] ?? [row.status, row.status]))}</span>,
        row.status === 'pending' ? <span className="badges">
          <button className="link-button" onClick={() => void review(row, true)}><Check size={14}/> {t('Setujui', 'Approve')}</button>
          <button className="link-button" onClick={() => void review(row, false)}><X size={14}/> {t('Tolak', 'Decline')}</button>
        </span> : '',
      ] }))}/>}
    {message && <Notice error={message.error}>{message.text}</Notice>}
  </section>
}

type ApprovalRow = { user_id: string; display_name: string; email: string | null; account_role: string; approval: string | null; created_at: string | null; schools: string | null; blocked: boolean }
export const staffChanged = 'kas-staff-changed'

// Konsol Owner: setujui akun admin sekolah dan guru.
export function OwnerApprovals() {
  const db = supabase!
  const t = useT()
  const [rows, setRows] = useState<ApprovalRow[]>([])
  const [version, setVersion] = useState(0)
  const [showAll, setShowAll] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void db.rpc('kas_admin_approvals').then(r => { if (!live) return; if (r.error) setError(r.error.message); else setRows((r.data ?? []) as ApprovalRow[]) })
    return () => { live = false }
  }, [db, version])
  useEffect(() => {
    const again = () => setVersion(v => v + 1)
    window.addEventListener(staffChanged, again)
    return () => window.removeEventListener(staffChanged, again)
  }, [])
  const [notice, setNotice] = useState('')
  const pending = rows.filter(r => r.approval === 'pending')
  const shown = showAll ? rows : pending
  async function setBlocked(row: ApprovalRow, blocked: boolean) {
    setError(''); setNotice('')
    if (blocked && !window.confirm(t(`Nonaktifkan ${row.display_name}? Ia tidak bisa masuk sampai diaktifkan kembali. Sekolah, kelas, dan datanya tetap ada.`,
      `Deactivate ${row.display_name}? They cannot sign in until reactivated. Schools, classes and data are kept.`))) return
    const r = await db.rpc('kas_admin_block_user', { target: row.user_id, blocked })
    if (r.error) setError(errorText(t, r.error.message)); else setVersion(v => v + 1)
  }
  async function remove(row: ApprovalRow) {
    setError(''); setNotice('')
    if (!window.confirm(t(`Hapus ${row.display_name} (${row.email ?? ''}) sebagai ${row.account_role === 'school_admin' ? 'admin sekolah' : 'guru'}?\n\nSekolahnya dipegang owner dan bisa diberi admin baru; kelas yang diajarnya pindah ke admin sekolahnya. Murid, tugas, dan nilai tidak terhapus.`,
      `Remove ${row.display_name} (${row.email ?? ''})?\n\nTheir schools go to the owner and can get a new admin; their classes move to the school admin. Students, assignments and grades are kept.`))) return
    const r = await db.rpc('kas_admin_remove_staff', { target: row.user_id })
    if (r.error) { setError(errorText(t, r.error.message)); return }
    setNotice(r.data === 'deleted' ? t(`Akun ${row.display_name} dihapus.`, `${row.display_name}'s account was deleted.`)
      : t(`${row.display_name} dihapus dari perannya dan loginnya dinonaktifkan. Akunnya disimpan karena masih tercatat di riwayat jurnal atau log.`,
        `${row.display_name} was removed from their role and blocked. The account is kept because it appears in journal or log history.`))
    setVersion(v => v + 1)
    window.dispatchEvent(new Event(staffChanged))
  }
  async function review(row: ApprovalRow, approve: boolean) {
    setError('')
    const r = await db.rpc('kas_admin_review', { target: row.user_id, approve })
    if (r.error) setError(errorText(t, r.error.message)); else setVersion(v => v + 1)
  }
  return <section className="panel stack">
    <div className="actions spread"><h2><UserCheck size={20} aria-hidden="true"/> {t('Persetujuan guru & admin sekolah', 'Teacher & school admin approvals')} ({pending.length})</h2>
      <label className="badges"><input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)}/> {t('Tampilkan semua', 'Show all')}</label></div>
    <p className="muted">{t('Admin sekolah baru bisa membuat sekolah setelah disetujui di sini. Guru juga bisa disetujui oleh admin sekolahnya. Centang "Tampilkan semua" untuk menonaktifkan atau menghapus admin sekolah dan guru.',
      'New school admins can create a school once approved here. Teachers can also be approved by their school admin. Tick "Show all" to deactivate or remove school admins and teachers.')}</p>
    {error && <Notice error>{error}</Notice>}
    {notice && <Notice>{notice}</Notice>}
    {shown.length === 0 ? <p className="muted">{t('Tidak ada akun yang menunggu persetujuan.', 'No accounts waiting for approval.')}</p>
      : <DataTable headers={[t('Nama', 'Name'), 'Email', t('Peran', 'Role'), t('Sekolah', 'School'), t('Daftar', 'Signed up'), t('Status', 'Status'), '']}
        rows={shown.map(row => ({ key: row.user_id, cells: [
          row.display_name, row.email ?? '—', t(...(accountRoleNames[row.account_role] ?? [row.account_role, row.account_role])), row.schools ?? '—',
          row.created_at?.slice(0, 10) ?? '—',
          row.blocked ? <span className="badge warn">{t('Nonaktif', 'Deactivated')}</span>
            : <span className={row.approval === 'approved' ? 'badge good' : 'badge warn'}>{t(...(approvalNames[row.approval ?? ''] ?? ['—', '—']))}</span>,
          <span className="badges">
            {row.approval !== 'approved' && <button className="link-button" onClick={() => void review(row, true)}><Check size={14}/> {t('Setujui', 'Approve')}</button>}
            {row.approval !== 'rejected' && <button className="link-button" onClick={() => void review(row, false)}><X size={14}/> {t('Tolak', 'Reject')}</button>}
            {row.approval === 'approved' && <button className="link-button" onClick={() => void setBlocked(row, !row.blocked)}>
              {row.blocked ? <><RotateCcw size={14}/> {t('Aktifkan', 'Reactivate')}</> : <><Ban size={14}/> {t('Nonaktifkan', 'Deactivate')}</>}</button>}
            <button className="link-button" style={{ color: "#a12b25" }} onClick={() => void remove(row)}><Trash2 size={14}/> {t('Hapus', 'Remove')}</button>
          </span>,
        ] }))}/>}
  </section>
}

type SchoolInvite = { school_id: string; school_name: string; join_code: string | null; email: string | null; created_at: string | null }
type Created = { status: 'assigned' | 'invited'; school_id: string; join_code: string | null; school: string; email: string }

// Konsol Owner: buat sekolah beserta admin sekolahnya. Akun yang sudah ada langsung menjadi admin;
// email yang belum terdaftar menjadi undangan dan otomatis menjadi admin saat pemiliknya mendaftar.
export function OwnerSchoolAdmins() {
  const db = supabase!
  const t = useT()
  const [invites, setInvites] = useState<SchoolInvite[]>([])
  const [version, setVersion] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<Created | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    let live = true
    void db.rpc('kas_admin_school_invites').then(r => { if (!live) return; if (r.error) setError(r.error.message); else setInvites((r.data ?? []) as SchoolInvite[]) })
    return () => { live = false }
  }, [db, version])
  useEffect(() => {
    const again = () => setVersion(v => v + 1)
    window.addEventListener(staffChanged, again)
    return () => window.removeEventListener(staffChanged, again)
  }, [])
  async function invite(e: FormEvent<HTMLFormElement>, row: SchoolInvite) {
    e.preventDefault()
    const email = String(new FormData(e.currentTarget).get('email') ?? '').trim().toLowerCase()
    setError(''); setCreated(null)
    const r = await db.rpc('kas_admin_school_invite_set', { school: row.school_id, admin_email: email })
    if (r.error) { setError(errorText(t, r.error.message)); return }
    setCreated({ status: r.data === 'assigned' ? 'assigned' : 'invited', school_id: row.school_id, join_code: row.join_code, school: row.school_name, email })
    setVersion(v => v + 1)
  }
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    const school = String(data.get('school') ?? '').trim(), email = String(data.get('email') ?? '').trim().toLowerCase()
    setBusy(true); setError(''); setCreated(null); setCopied(false)
    const r = await db.rpc('kas_admin_school_create', { school_name: school, admin_email: email })
    setBusy(false)
    if (r.error) { setError(errorText(t, r.error.message)); return }
    const row = (r.data as Omit<Created, 'school' | 'email'>[])[0]
    setCreated({ ...row, school, email })
    form.reset()
    setVersion(v => v + 1)
  }
  async function cancel(row: SchoolInvite) {
    setError('')
    const r = await db.rpc('kas_admin_school_invite_set', { school: row.school_id, admin_email: '' })
    if (r.error) setError(errorText(t, r.error.message)); else setVersion(v => v + 1)
  }
  const site = window.location.origin
  const shareText = created ? (created.status === 'invited'
    ? t(`Halo, Anda dijadikan admin sekolah ${created.school} di KAS. Daftar di ${site} memakai email ${created.email} (atau tombol Google dengan email itu). Setelah masuk, sekolah Anda sudah siap. Kode sekolah untuk guru: ${created.join_code}`,
      `Hi, you are now the school admin of ${created.school} on KAS. Sign up at ${site} with ${created.email} (or Google with that email). Your school will be ready once you sign in. School code for teachers: ${created.join_code}`)
    : t(`Halo, akun KAS Anda (${created.email}) kini menjadi admin sekolah ${created.school}. Masuk di ${site}. Kode sekolah untuk guru: ${created.join_code}`,
      `Hi, your KAS account (${created.email}) is now the school admin of ${created.school}. Sign in at ${site}. School code for teachers: ${created.join_code}`)) : ''
  return <section className="panel stack">
    <h2><UserPlus size={20} aria-hidden="true"/> {t('Buat sekolah & admin sekolah', 'Create a school & school admin')}</h2>
    <p className="muted">{t('Isi nama sekolah dan email calon admin. Bila email itu sudah punya akun KAS, akun itu langsung menjadi admin sekolah. Bila belum, ia otomatis menjadi admin saat mendaftar dengan email tersebut. Kode sekolah bisa langsung dibagikan ke guru.',
      'Enter the school name and the future admin\'s email. If that email already has a KAS account it becomes the school admin at once; otherwise it becomes the admin when signing up with that email. The school code can be shared with teachers right away.')}</p>
    <form className="action-form" onSubmit={e => void create(e)}>
      <fieldset disabled={busy}>
        <Field label={t('Nama sekolah', 'School name')}><input name="school" required maxLength={120} placeholder="SMK Negeri 1 Denpasar"/></Field>
        <Field label={t('Email admin sekolah', 'School admin email')}><input name="email" type="email" required maxLength={254} placeholder="admin@sekolah.sch.id"/></Field>
        <button className="primary" type="submit">{busy ? t('Membuat…', 'Creating…') : t('Buat sekolah & admin', 'Create school & admin')}</button>
      </fieldset>
    </form>
    {created && <Notice><div className="stack" style={{ flex: 1, gap: 8 }}>
      <strong>{created.status === 'assigned'
        ? t(`${created.email} sekarang admin sekolah ${created.school}.`, `${created.email} is now the school admin of ${created.school}.`)
        : t(`Undangan dibuat. ${created.email} otomatis menjadi admin ${created.school} saat mendaftar.`, `Invite created. ${created.email} becomes admin of ${created.school} on sign-up.`)}</strong>
      <span>{t('Kode sekolah', 'School code')}: <strong className="code">{created.join_code}</strong></span>
      <span className="muted">{t('Pesan untuk dikirim lewat WA atau email:', 'Message to send by WhatsApp or email:')}</span>
      <textarea readOnly rows={4} value={shareText} style={{ width: '100%' }}/>
      <button className="link-button" onClick={() => { void navigator.clipboard?.writeText(shareText); setCopied(true) }}><Copy size={14}/> {copied ? t('Tersalin', 'Copied') : t('Salin pesan', 'Copy message')}</button>
    </div></Notice>}
    {error && <Notice error>{error}</Notice>}
    <h3>{t('Sekolah yang menunggu admin', 'Schools waiting for an admin')} ({invites.length})</h3>
    {invites.length === 0 ? <p className="muted">{t('Semua sekolah sudah punya admin.', 'Every school has an admin.')}</p>
      : <DataTable headers={[t('Sekolah', 'School'), t('Email admin', 'Admin email'), t('Kode sekolah', 'School code'), t('Diundang', 'Invited'), '']}
        rows={invites.map(row => ({ key: row.school_id, cells: [
          row.school_name,
          row.email ?? <form className="actions" onSubmit={e => void invite(e, row)}>
            <input name="email" type="email" required maxLength={254} placeholder={t('email admin baru', 'new admin email')} aria-label={t('Email admin baru untuk ', 'New admin email for ') + row.school_name}/>
            <button className="secondary" type="submit"><UserPlus size={14}/> {t('Undang', 'Invite')}</button></form>,
          row.join_code ?? '—', row.created_at?.slice(0, 10) ?? t('belum ada admin', 'no admin yet'),
          row.email ? <button className="link-button" onClick={() => void cancel(row)}><X size={14}/> {t('Batalkan undangan', 'Cancel invite')}</button> : '',
        ] }))}/>}
  </section>
}
