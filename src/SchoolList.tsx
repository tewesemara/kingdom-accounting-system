import { useEffect, useMemo, useState } from 'react'
import { Ban, Building2, RotateCcw, Search, Trash2 } from 'lucide-react'
import { supabase } from './data'
import { staffChanged } from './Approvals'
import { Notice, errorText, useT } from './ui'

type Teacher = { user_id: string; name: string; email: string | null; status: 'pending' | 'approved'; blocked: boolean; classes: number }
type SchoolRow = {
  school_id: string; school_name: string; join_code: string | null; admin_id: string; admin_name: string | null; admin_email: string | null
  admin_blocked: boolean; held_by_owner: boolean; invite_email: string | null; classes: number; students: number; teachers: Teacher[]
}
type Person = { id: string; name: string; email: string | null; blocked: boolean; role: 'school_admin' | 'teacher' }

// Konsol Owner: daftar sekolah lengkap dengan admin sekolah dan guru-gurunya. Owner bisa menonaktifkan atau menghapus
// admin sekolah dan guru langsung dari baris sekolahnya.
export function OwnerSchoolList() {
  const db = supabase!
  const t = useT()
  const [schools, setSchools] = useState<SchoolRow[]>([])
  const [loaded, setLoaded] = useState(false)
  const [version, setVersion] = useState(0)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  useEffect(() => {
    let live = true
    void db.rpc('kas_admin_schools').then(r => {
      if (!live) return
      if (r.error) setError(r.error.message); else setSchools((r.data ?? []) as SchoolRow[])
      setLoaded(true)
    })
    return () => { live = false }
  }, [db, version]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const again = () => setVersion(v => v + 1)
    window.addEventListener(staffChanged, again)
    return () => window.removeEventListener(staffChanged, again)
  }, [])
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return schools
    return schools.filter(s => [s.school_name, s.join_code, s.admin_name, s.admin_email, s.invite_email,
      ...s.teachers.flatMap(g => [g.name, g.email])].some(v => v?.toLowerCase().includes(q)))
  }, [schools, query])
  const totals = schools.reduce((sum, s) => ({ teachers: sum.teachers + s.teachers.length, classes: sum.classes + s.classes, students: sum.students + s.students }),
    { teachers: 0, classes: 0, students: 0 })

  function changed() { setVersion(v => v + 1); window.dispatchEvent(new Event(staffChanged)) }
  async function setBlocked(person: Person, blocked: boolean) {
    setError(''); setNotice('')
    if (blocked && !window.confirm(t(`Nonaktifkan ${person.name}? Ia tidak bisa masuk sampai diaktifkan kembali. Sekolah, kelas, dan datanya tetap ada.`,
      `Deactivate ${person.name}? They cannot sign in until reactivated. Schools, classes and data are kept.`))) return
    setBusy(person.id)
    const r = await db.rpc('kas_admin_block_user', { target: person.id, blocked })
    setBusy('')
    if (r.error) { setError(errorText(t, r.error.message)); return }
    setNotice(blocked ? t(`${person.name} dinonaktifkan.`, `${person.name} deactivated.`) : t(`${person.name} diaktifkan kembali.`, `${person.name} reactivated.`))
    changed()
  }
  async function remove(person: Person) {
    setError(''); setNotice('')
    const role = person.role === 'school_admin' ? t('admin sekolah', 'school admin') : t('guru', 'teacher')
    if (!window.confirm(t(`Hapus ${person.name} (${person.email ?? ''}) sebagai ${role}?\n\nIni berlaku untuk semua sekolahnya. Sekolahnya dipegang owner dan bisa diberi admin baru; kelas yang diajarnya pindah ke admin sekolahnya. Murid, tugas, dan nilai tidak terhapus.`,
      `Remove ${person.name} (${person.email ?? ''}) as ${role}?\n\nThis applies to all their schools. Their schools go to the owner and can get a new admin; their classes move to the school admin. Students, assignments and grades are kept.`))) return
    setBusy(person.id)
    const r = await db.rpc('kas_admin_remove_staff', { target: person.id })
    setBusy('')
    if (r.error) { setError(errorText(t, r.error.message)); return }
    setNotice(r.data === 'deleted' ? t(`Akun ${person.name} dihapus.`, `${person.name}'s account was deleted.`)
      : t(`${person.name} dihapus dari perannya dan loginnya dinonaktifkan. Akunnya disimpan karena masih tercatat di riwayat jurnal atau log.`,
        `${person.name} was removed from their role and blocked. The account is kept because it appears in journal or log history.`))
    changed()
  }
  const buttons = (person: Person) => <span className="badges school-actions">
    <button className="link-button" disabled={busy === person.id} onClick={() => void setBlocked(person, !person.blocked)}>
      {person.blocked ? <><RotateCcw size={14}/> {t('Aktifkan', 'Reactivate')}</> : <><Ban size={14}/> {t('Nonaktifkan', 'Deactivate')}</>}</button>
    <button className="link-button danger-link" disabled={busy === person.id} onClick={() => void remove(person)}><Trash2 size={14}/> {t('Hapus', 'Remove')}</button>
  </span>
  const status = (blocked: boolean, pending = false) => blocked ? <span className="badge warn">{t('Nonaktif', 'Deactivated')}</span>
    : pending ? <span className="badge warn">{t('Menunggu', 'Pending')}</span> : <span className="badge good">{t('Aktif', 'Active')}</span>

  return <section className="panel stack" id="daftar-sekolah">
    <div className="actions spread">
      <h2><Building2 size={20} aria-hidden="true"/> {t('Daftar sekolah', 'School list')} ({schools.length})</h2>
      <label className="search-box"><Search size={15} aria-hidden="true"/>
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Cari sekolah, admin, atau guru', 'Search school, admin or teacher')}
          aria-label={t('Cari sekolah, admin, atau guru', 'Search school, admin or teacher')}/></label>
    </div>
    <p className="muted">{t(`${schools.length} sekolah · ${totals.teachers} guru · ${totals.classes} kelas · ${totals.students} murid. Nonaktifkan memblokir login sementara; Hapus mencabut peran tanpa menghapus sekolah, kelas, murid, atau nilai.`,
      `${schools.length} schools · ${totals.teachers} teachers · ${totals.classes} classes · ${totals.students} students. Deactivate blocks sign-in for now; Remove takes away the role without deleting schools, classes, students or grades.`)}</p>
    {error && <Notice error>{error}</Notice>}
    {notice && <Notice>{notice}</Notice>}
    {!loaded ? <p className="muted" role="status">{t('Memuat daftar sekolah…', 'Loading schools…')}</p>
      : shown.length === 0 ? <p className="muted">{query ? t('Tidak ada sekolah yang cocok.', 'No matching schools.') : t('Belum ada sekolah.', 'No schools yet.')}</p>
      : <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Daftar sekolah', 'School list')}>
        <table className="school-list">
          <thead><tr>
            <th scope="col">{t('Sekolah', 'School')}</th><th scope="col">{t('Admin sekolah', 'School admin')}</th>
            <th scope="col">{t('Guru', 'Teachers')}</th><th scope="col" className="num">{t('Kelas', 'Classes')}</th><th scope="col" className="num">{t('Murid', 'Students')}</th>
          </tr></thead>
          <tbody>{shown.map(s => <tr key={s.school_id}>
            <td><span className="user-cell"><strong>{s.school_name}</strong>
              <small>{t('Kode', 'Code')}: <span className="code">{s.join_code ?? '—'}</span></small></span></td>
            <td>{s.held_by_owner
              ? <span className="user-cell"><span className="badge warn">{t('Belum ada admin', 'No admin yet')}</span>
                <small>{s.invite_email ? t(`Diundang: ${s.invite_email}`, `Invited: ${s.invite_email}`) : t('Undang admin di "Sekolah yang menunggu admin"', 'Invite one under "Schools waiting for an admin"')}</small></span>
              : <div className="person">
                <span className="user-cell"><strong>{s.admin_name ?? '—'}</strong><small>{s.admin_email ?? '—'}</small></span>
                {status(s.admin_blocked)}
                {buttons({ id: s.admin_id, name: s.admin_name ?? '', email: s.admin_email, blocked: s.admin_blocked, role: 'school_admin' })}
              </div>}</td>
            <td>{s.teachers.length === 0 ? <span className="muted">{t('Belum ada guru', 'No teachers yet')}</span>
              : <ul className="people">{s.teachers.map(g => <li key={g.user_id} className="person">
                <span className="user-cell"><strong>{g.name}</strong><small>{g.email ?? '—'} · {g.classes} {t('kelas', g.classes === 1 ? 'class' : 'classes')}</small></span>
                {status(g.blocked, g.status === 'pending')}
                {buttons({ id: g.user_id, name: g.name, email: g.email, blocked: g.blocked, role: 'teacher' })}
              </li>)}</ul>}</td>
            <td className="num">{s.classes}</td>
            <td className="num">{s.students}</td>
          </tr>)}</tbody>
        </table></div>}
  </section>
}
