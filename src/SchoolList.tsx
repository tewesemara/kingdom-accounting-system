import { Fragment, useEffect, useMemo, useState } from 'react'
import { Ban, Building2, ChevronDown, ChevronRight, Crown, RotateCcw, Search, Trash2, Users } from 'lucide-react'
import { supabase } from './data'
import { staffChanged } from './Approvals'
import { Notice, errorText, useT } from './ui'
import { BookLinks, usePracticeBooks } from './StudentBooks'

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
  const [open, setOpen] = useState<string | null>(null)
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
  // Keputusan Tewe 19 Des 2026: guru bisa dijadikan admin sekolah, menggantikan admin lama yang kembali menjadi guru biasa.
  async function promote(school: SchoolRow, teacher: Teacher) {
    setError(''); setNotice('')
    const before = school.held_by_owner ? '' : t(`\n\n${school.admin_name ?? 'Admin lama'} kembali menjadi guru biasa di sekolah ini. Kelas yang ia ajar tetap miliknya, tetapi ia tidak bisa lagi mengelola guru dan murid lain.`,
      `\n\n${school.admin_name ?? 'The current admin'} goes back to being a regular teacher here. Their own classes stay theirs, but they can no longer manage other teachers and students.`)
    if (!window.confirm(t(`Jadikan ${teacher.name} admin sekolah ${school.school_name}?`, `Make ${teacher.name} the school admin of ${school.school_name}?`) + before)) return
    setBusy(teacher.user_id)
    const r = await db.rpc('kas_admin_promote_teacher', { school: school.school_id, target: teacher.user_id })
    setBusy('')
    if (r.error) { setError(errorText(t, r.error.message)); return }
    setNotice(t(`${teacher.name} sekarang admin sekolah ${school.school_name}.`, `${teacher.name} is now the school admin of ${school.school_name}.`)
      + (r.data === 'replaced' ? ' ' + t(`${school.admin_name ?? 'Admin lama'} kini guru biasa.`, `${school.admin_name ?? 'The previous admin'} is now a regular teacher.`) : ''))
    changed()
  }
  // Sekolah tanpa kelas bisa dihapus langsung dari barisnya (dulu tombolnya tersembunyi di dalam "Kelas & murid").
  async function removeSchool(school: SchoolRow) {
    setError(''); setNotice('')
    if (!window.confirm(t(`Hapus sekolah "${school.school_name}"? Sekolah ini belum punya kelas. Perusahaan contoh dan undangan admin sekolah ini ikut terhapus.`,
      `Delete school "${school.school_name}"? It has no classes. Its sample companies and admin invite are deleted too.`))) return
    setBusy(school.school_id)
    const r = await db.rpc('kas_school_delete', { school: school.school_id })
    setBusy('')
    if (r.error) { setError(errorText(t, r.error.message)); return }
    setNotice(t(`Sekolah ${school.school_name} dihapus.`, `School ${school.school_name} deleted.`))
    if (open === school.school_id) setOpen(null)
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
    <p className="muted">{t(`${schools.length} sekolah · ${totals.teachers} guru · ${totals.classes} kelas · ${totals.students} murid. Buka "Kelas & murid" untuk melihat kelas dan murid tiap sekolah. Nonaktifkan memblokir login sementara; Hapus admin/guru mencabut perannya tanpa menghapus sekolah, kelas, murid, atau nilai.`,
      `${schools.length} schools · ${totals.teachers} teachers · ${totals.classes} classes · ${totals.students} students. Open "Classes & students" to see each school's classes and students. Deactivate blocks sign-in for now; removing an admin or teacher takes away the role without deleting schools, classes, students or grades.`)}</p>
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
          <tbody>{shown.map(s => <Fragment key={s.school_id}><tr>
            <td><span className="user-cell"><strong>{s.school_name}</strong>
              <small>{t('Kode', 'Code')}: <span className="code">{s.join_code ?? '—'}</span></small>
              <button className="link-button" aria-expanded={open === s.school_id} onClick={() => setOpen(open === s.school_id ? null : s.school_id)}>
                {open === s.school_id ? <ChevronDown size={14}/> : <ChevronRight size={14}/>} {t('Kelas & murid', 'Classes & students')}</button>
              {s.classes === 0 && <button className="link-button danger-link" disabled={busy === s.school_id} onClick={() => void removeSchool(s)}>
                <Trash2 size={14}/> {t('Hapus sekolah', 'Delete school')}</button>}</span></td>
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
                {g.status === 'approved' && !g.blocked && <button className="link-button" disabled={busy === g.user_id} onClick={() => void promote(s, g)}>
                  <Crown size={14}/> {t('Jadikan admin sekolah', 'Make school admin')}</button>}
              </li>)}</ul>}</td>
            <td className="num">{s.classes}</td>
            <td className="num">{s.students}</td>
          </tr>
          {open === s.school_id && <tr className="detail-row"><td colSpan={5}>
            <SchoolPeople schoolId={s.school_id} schoolName={s.school_name} showTeachers={false} canDeleteSchool onChanged={() => setVersion(v => v + 1)}/>
          </td></tr>}</Fragment>)}</tbody>
        </table></div>}
  </section>
}

type PeopleTeacher = Teacher
type PeopleStudent = { user_id: string; name: string; email: string | null; nis: string | null; blocked: boolean }
type PeopleClass = { class_id: string; name: string; grade: string | null; academic_year: string | null; teacher_id: string; teacher_name: string | null; students: PeopleStudent[] }
type People = { teachers: PeopleTeacher[]; classes: PeopleClass[] }

// Rincian satu sekolah: guru, kelas, dan murid, dengan tombol Nonaktifkan dan Hapus.
// Dipakai owner (di Daftar sekolah) dan admin sekolah (di Sekolah dan kelas, hanya sekolahnya sendiri).
export function SchoolPeople({ schoolId, schoolName, showTeachers, canDeleteSchool, onChanged }: {
  schoolId: string; schoolName: string; showTeachers: boolean; canDeleteSchool?: boolean; onChanged?: () => void
}) {
  const db = supabase!
  const t = useT()
  const [people, setPeople] = useState<People | null>(null)
  const [version, setVersion] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const [query, setQuery] = useState('')
  // Buku latihan murid, ditampilkan di bawah nama murid (owner semua sekolah, admin hanya sekolahnya).
  const books = usePracticeBooks()
  useEffect(() => {
    let live = true
    void db.rpc('kas_school_people', { school: schoolId }).then(r => {
      if (!live) return
      if (r.error) setError(r.error.message); else setPeople(r.data as People)
    })
    return () => { live = false }
  }, [db, schoolId, version])
  useEffect(() => {
    const again = () => setVersion(v => v + 1)
    window.addEventListener(staffChanged, again)
    return () => window.removeEventListener(staffChanged, again)
  }, [])
  async function run(key: string, question: string | null, call: () => PromiseLike<{ error: { message: string } | null }>, done: string) {
    setError(''); setNotice('')
    if (question && !window.confirm(question)) return
    setBusy(key)
    const r = await call()
    setBusy('')
    if (r.error) { setError(errorText(t, r.error.message)); return }
    setNotice(done)
    setVersion(v => v + 1)
    window.dispatchEvent(new Event(staffChanged))
    onChanged?.()
  }
  const block = (id: string, name: string, blocked: boolean) => run(id, blocked
    ? t(`Nonaktifkan ${name}? Ia tidak bisa masuk ke KAS sampai diaktifkan kembali. Datanya tetap ada.`, `Deactivate ${name}? They cannot sign in to KAS until reactivated. Their data is kept.`) : null,
    () => db.rpc('kas_person_block', { target: id, blocked }),
    blocked ? t(`${name} dinonaktifkan.`, `${name} deactivated.`) : t(`${name} diaktifkan kembali.`, `${name} reactivated.`))
  const removeTeacher = (g: PeopleTeacher) => run(g.user_id,
    t(`Keluarkan ${g.name} dari ${schoolName}?\n\nKelas yang diajarnya di sekolah ini pindah ke admin sekolah. Murid, tugas, dan nilai tetap ada. Akunnya tidak dihapus.`,
      `Remove ${g.name} from ${schoolName}?\n\nTheir classes at this school move to the school admin. Students, assignments and grades are kept. The account is not deleted.`),
    () => db.rpc('kas_school_remove_teacher', { school: schoolId, target: g.user_id }), t(`${g.name} dikeluarkan dari ${schoolName}.`, `${g.name} removed from ${schoolName}.`))
  const removeStudent = (room: PeopleClass, s: PeopleStudent) => run(room.class_id + s.user_id,
    t(`Keluarkan ${s.name} dari kelas ${room.name}?\n\nPerusahaan latihan, jawaban tugas, dan nilai ${s.name} di kelas ini ikut terhapus dan tidak bisa dikembalikan. Akunnya tidak dihapus.`,
      `Remove ${s.name} from class ${room.name}?\n\nTheir practice company, assignment answers and grades in this class are deleted and cannot be restored. The account is not deleted.`),
    () => db.rpc('kas_class_remove_student', { classroom: room.class_id, target: s.user_id }), t(`${s.name} dikeluarkan dari ${room.name}.`, `${s.name} removed from ${room.name}.`))
  const removeClass = (room: PeopleClass) => run(room.class_id,
    t(`Hapus kelas "${room.name}" secara permanen? Semua tugas dan nilai, daftar murid, kode kelas, materi, dan perusahaan latihan murid di kelas ini ikut terhapus dan tidak bisa dikembalikan. Akun murid tetap ada.`,
      `Permanently delete class "${room.name}"? All its assignments and grades, student list, class code, materials and student practice companies are deleted and cannot be restored. Student accounts remain.`),
    () => db.rpc('kas_class_delete', { classroom: room.class_id }), t(`Kelas ${room.name} dihapus.`, `Class ${room.name} deleted.`))
  const removeSchool = () => run(schoolId,
    t(`Hapus sekolah "${schoolName}"? Perusahaan contoh milik sekolah ikut terhapus.`, `Delete school "${schoolName}"? Its sample companies are deleted too.`),
    () => db.rpc('kas_school_delete', { school: schoolId }), t(`Sekolah ${schoolName} dihapus.`, `School ${schoolName} deleted.`))

  const state = (blocked: boolean, pending = false) => blocked ? <span className="badge warn">{t('Nonaktif', 'Deactivated')}</span>
    : pending ? <span className="badge warn">{t('Menunggu', 'Pending')}</span> : <span className="badge good">{t('Aktif', 'Active')}</span>
  const actions = (key: string, blocked: boolean, onBlock: () => void, removeLabel: string, onRemove: () => void) => <span className="badges school-actions">
    <button className="link-button" disabled={busy === key} onClick={onBlock}>
      {blocked ? <><RotateCcw size={14}/> {t('Aktifkan', 'Reactivate')}</> : <><Ban size={14}/> {t('Nonaktifkan', 'Deactivate')}</>}</button>
    <button className="link-button danger-link" disabled={busy === key} onClick={onRemove}><Trash2 size={14}/> {removeLabel}</button>
  </span>
  if (!people) return error ? <Notice error>{errorText(t, error)}</Notice> : <p className="muted" role="status">{t('Memuat guru dan murid…', 'Loading teachers and students…')}</p>
  const q = query.trim().toLowerCase()
  const match = (...v: (string | null)[]) => !q || v.some(x => x?.toLowerCase().includes(q))
  const students = people.classes.reduce((n, c) => n + c.students.length, 0)
  return <div className="stack school-people">
    <div className="actions spread">
      <span className="muted">{t(`${people.teachers.length} guru · ${people.classes.length} kelas · ${students} murid`, `${people.teachers.length} teachers · ${people.classes.length} classes · ${students} students`)}</span>
      {students > 8 && <label className="search-box"><Search size={15} aria-hidden="true"/><input type="search" value={query} onChange={e => setQuery(e.target.value)}
        placeholder={t('Cari guru atau murid', 'Search teacher or student')} aria-label={t('Cari guru atau murid', 'Search teacher or student')}/></label>}
    </div>
    {error && <Notice error>{errorText(t, error)}</Notice>}
    {notice && <Notice>{notice}</Notice>}
    {showTeachers && <>
      <h4>{t('Guru', 'Teachers')} ({people.teachers.length})</h4>
      {people.teachers.length === 0 ? <p className="muted">{t('Belum ada guru.', 'No teachers yet.')}</p>
        : <ul className="people">{people.teachers.filter(g => match(g.name, g.email)).map(g => <li key={g.user_id} className="person-row">
          <span className="user-cell"><strong>{g.name}</strong><small>{g.email ?? '—'} · {g.classes} {t('kelas', 'classes')}</small></span>
          {state(g.blocked, g.status === 'pending')}
          {actions(g.user_id, g.blocked, () => void block(g.user_id, g.name, !g.blocked), t('Keluarkan', 'Remove'), () => void removeTeacher(g))}
        </li>)}</ul>}
    </>}
    <h4>{t('Kelas dan murid', 'Classes and students')} ({people.classes.length})</h4>
    {people.classes.length === 0 ? <p className="muted">{t('Belum ada kelas.', 'No classes yet.')}</p>
      : people.classes.map(room => {
        const list = room.students.filter(s => match(s.name, s.email, s.nis) || match(room.name))
        return <details key={room.class_id} className="class-block" open={Boolean(q) || people.classes.length === 1}>
          <summary><strong>{room.name}</strong> <span className="muted">· {room.grade ?? '—'} · {room.academic_year ?? '—'} · {t('Guru', 'Teacher')}: {room.teacher_name ?? '—'} · {room.students.length} {t('murid', 'students')}</span></summary>
          {list.length === 0 ? <p className="muted">{t('Belum ada murid.', 'No students yet.')}</p>
            : <ul className="people">{list.map(s => <li key={s.user_id} className="person-row">
              <span className="user-cell"><strong>{s.name}</strong><small>{s.nis ? 'NIS ' + s.nis + ' · ' : ''}{s.email ?? '—'}</small>
                <BookLinks books={books} classId={room.class_id} studentId={s.user_id} name={s.name}/></span>
              {state(s.blocked)}
              {actions(room.class_id + s.user_id, s.blocked, () => void block(s.user_id, s.name, !s.blocked), t('Keluarkan', 'Remove'), () => void removeStudent(room, s))}
            </li>)}</ul>}
          <button className="link-button danger-link" disabled={busy === room.class_id} onClick={() => void removeClass(room)}><Trash2 size={14}/> {t('Hapus kelas', 'Delete class')} {room.name}</button>
        </details>
      })}
    {canDeleteSchool && people.classes.length === 0 && <div><button className="link-button danger-link" disabled={busy === schoolId} onClick={() => void removeSchool()}>
      <Trash2 size={14}/> {t('Hapus sekolah', 'Delete school')} {schoolName}</button></div>}
  </div>
}

// Admin sekolah: guru dan murid di sekolahnya sendiri.
export function SchoolStaffPanel({ schools, onChanged }: { schools: { id: string; name: string }[]; onChanged?: () => void }) {
  const t = useT()
  if (!schools.length) return null
  return <section className="stack">
    <h3><Users size={18} aria-hidden="true"/> {t('Guru dan murid sekolah', 'School teachers and students')}</h3>
    <p className="muted">{t('Anda bisa menonaktifkan login atau mengeluarkan guru dan murid di sekolah Anda. Sekolah lain tidak terlihat di sini.',
      'You can deactivate sign-in or remove teachers and students at your school. Other schools are not shown here.')}</p>
    {schools.map(s => <div key={s.id} className="stack">
      {schools.length > 1 && <h4>{s.name}</h4>}
      <SchoolPeople schoolId={s.id} schoolName={s.name} showTeachers onChanged={onChanged}/>
    </div>)}
  </section>
}
