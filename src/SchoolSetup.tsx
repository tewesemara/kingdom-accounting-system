import { useState, type ReactNode } from 'react'
import { BookOpen, CheckCircle2, Copy, School as SchoolIcon, UserPlus } from 'lucide-react'
import { supabase, unwrap } from './data'
import { ActionForm, Field, Notice, errorText, useT } from './ui'

// Masukan Tewe (19 Des 2026): admin sekolah yang baru disetujui tidak perlu "Buat perusahaan baru".
// Langkah awalnya: 1) nama sekolah, 2) kelas, 3) guru bergabung dengan kode sekolah. Perusahaan latihan
// dibuat otomatis untuk tiap murid saat mereka masuk kelas.

const get = (form: FormData, key: string) => String(form.get(key) ?? '').trim()
export const gradeOptions = ['X', 'XI', 'XII'] as const
// Mata pelajaran kelas diketik guru, satu per baris.
export const subjectLines = (text: string) => [...new Set(text.split('\n').map(x => x.trim()).filter(Boolean))]
export function SubjectsField({ defaultValue }: { defaultValue?: string[] }) {
  const t = useT()
  return <div className="subjects-field"><Field label={t('Mata pelajaran kelas ini (ketik satu per baris)','Subjects for this class (one per line)')}>
    <textarea name="subjects" rows={5} defaultValue={(defaultValue ?? []).join('\n')}
      placeholder={t('Contoh:\nAkuntansi Dasar\nSpreadsheet\nPerbankan Dasar','Example:\nBasic Accounting\nSpreadsheet\nBasic Banking')}/></Field></div>
}
export function currentYearLabel() {
  const now = new Date(), year = now.getFullYear()
  return now.getMonth() >= 6 ? `${year}/${year + 1}` : `${year - 1}/${year}`
}

type SchoolOption = { id: string; name: string }

// Formulir "Buat kelas": dipakai menu Sekolah dan kelas, langkah awal admin sekolah, dan Konsol Admin › Kelas.
// Email guru hanya untuk pemilik sekolah (admin); kosong berarti ia sendiri yang mengajar.
export function CreateClassForm({ schools, canPickTeacher, onSaved }: { schools: SchoolOption[]; canPickTeacher: boolean; onSaved: () => void }) {
  const db = supabase!
  const t = useT()
  const [round, setRound] = useState(0)
  return <ActionForm key={round} label={t('Simpan kelas','Save class')} onSubmit={async form => {
    const id = unwrap(await db.rpc('kas_class_by_email', { school: get(form,'school'), teacher_email: get(form,'teacher'), class_name: get(form,'name') }))
    unwrap(await db.rpc('kas_class_details', { classroom: id, class_grade: get(form,'grade') || null, year_label: get(form,'year') || null }))
    const names = subjectLines(get(form,'subjects'))
    if (names.length) unwrap(await db.rpc('kas_class_subjects', { classroom: id, names }))
    onSaved()
    setRound(r => r + 1)
  }}><div className="fields">
    <Field label={t('Sekolah','School')}><select name="school">{schools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
    <Field label={t('Nama kelas','Class name')}><input name="name" required maxLength={120} placeholder="XI AKL 1"/></Field>
    <Field label={t('Tingkat','Grade')}><select name="grade">{gradeOptions.map(g => <option key={g} value={g}>{g}</option>)}</select></Field>
    <Field label={t('Tahun ajaran','Academic year')}><input name="year" required pattern="[0-9]{4}/[0-9]{4}" defaultValue={currentYearLabel()}/></Field>
    {canPickTeacher && <Field label={t('Email guru (kosongkan = saya sendiri)','Teacher email (empty = me)')}><input name="teacher" type="email" placeholder={t('saya sendiri','me')}/></Field>}
  </div><SubjectsField/></ActionForm>
}

// Langkah awal admin sekolah: nama sekolah → kelas → guru. Tampil di Beranda dan di Konsol Admin Sekolah
// selama sekolah atau kelasnya belum ada; setelah itu cukup ringkasan di konsol.
export function SchoolSetup({ schools, classCount, teacherCount, onChanged, onOpenConsole }: {
  schools: (SchoolOption & { join_code?: string | null })[]; classCount: number; teacherCount?: number
  onChanged: () => void; onOpenConsole?: () => void
}) {
  const db = supabase!
  const t = useT()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState('')
  const step = schools.length === 0 ? 1 : classCount === 0 ? 2 : 3
  async function openSchool(form: FormData) {
    setError(''); setBusy(true)
    const r = await db.rpc('kas_school_open', { school_name: get(form, 'school') })
    setBusy(false)
    if (r.error) {
      setError(r.error.message.includes('duplicate') ? t('Anda sudah punya sekolah dengan nama itu.', 'You already have a school with that name.') : errorText(t, r.error.message))
      return
    }
    onChanged()
  }
  const copy = async (code: string) => {
    try { await navigator.clipboard.writeText(code); setCopied(code) } catch { setCopied('') }
  }
  const mark = (n: number) => n < step ? <CheckCircle2 size={18} aria-hidden="true"/> : <span className="setup-num" aria-hidden="true">{n}</span>
  const state = (n: number) => n < step ? 'done' : n === step ? 'now' : 'later'
  return <section className="panel stack school-setup">
    <h2><SchoolIcon size={20} aria-hidden="true"/> {t('Siapkan sekolah Anda', 'Set up your school')}</h2>
    <p className="muted">{t('Tiga langkah: isi nama sekolah, buat kelas, lalu ajak guru bergabung dengan kode sekolah. Anda tidak perlu membuat perusahaan: perusahaan latihan dibuat otomatis untuk tiap murid saat mereka masuk kelas.',
      'Three steps: name your school, create classes, then invite teachers with the school code. You do not need to create a company: each student gets a practice company automatically when they join a class.')}</p>
    {error && <Notice error>{error}</Notice>}
    <ol className="setup-steps">
      <li data-state={state(1)}>
        <div className="setup-head">{mark(1)}<strong>{t('Nama sekolah', 'School name')}</strong>
          {step > 1 && <span className="muted">{schools.map(s => s.name).join(', ')}</span>}</div>
        {step === 1 && <form className="action-form" onSubmit={e => { e.preventDefault(); void openSchool(new FormData(e.currentTarget)) }}>
          <fieldset disabled={busy}><div className="fields">
            <Field label={t('Nama sekolah', 'School name')}><input name="school" required maxLength={120} placeholder="SMK Negeri 1 Denpasar" autoFocus/></Field>
          </div><button className="primary" type="submit">{busy ? t('Menyimpan…', 'Saving…') : t('Buat sekolah', 'Create school')}</button></fieldset>
        </form>}
      </li>
      <li data-state={state(2)}>
        <div className="setup-head">{mark(2)}<strong><BookOpen size={16} aria-hidden="true"/> {t('Buat kelas', 'Create classes')}</strong>
          {step > 2 && <span className="muted">{t(`${classCount} kelas sudah dibuat`, `${classCount} classes created`)}</span>}</div>
        {step >= 2 && <>
          <p className="muted">{t('Isi nama kelas, tingkat, tahun ajaran, dan mata pelajarannya. Isi email guru bila kelas diajar guru lain yang sudah punya akun KAS; kosongkan bila Anda sendiri yang mengajar. Bisa diulang untuk kelas berikutnya.',
            'Enter the class name, grade, academic year and subjects. Enter a teacher email if another teacher with a KAS account teaches it; leave it empty if you teach it. Repeat for more classes.')}</p>
          {step === 2 ? <CreateClassForm schools={schools} canPickTeacher onSaved={onChanged}/>
            : <details><summary>{t('Tambah kelas lagi', 'Add another class')}</summary><CreateClassForm schools={schools} canPickTeacher onSaved={onChanged}/></details>}
        </>}
      </li>
      <li data-state={state(3)}>
        <div className="setup-head">{mark(3)}<strong><UserPlus size={16} aria-hidden="true"/> {t('Ajak guru bergabung', 'Invite teachers')}</strong>
          {teacherCount ? <span className="muted">{t(`${teacherCount} guru sudah bergabung`, `${teacherCount} teachers joined`)}</span> : null}</div>
        {step >= 2 && <>
          <p className="muted">{t('Bagikan kode sekolah ke guru. Guru mendaftar di KAS, memilih "Saya guru", lalu memasukkan kode ini. Permintaannya muncul di Konsol Admin Sekolah › Persetujuan guru untuk Anda setujui.',
            'Share the school code with teachers. They sign up, choose "I am a teacher" and enter this code. Their request appears under School admin console › Teacher approvals.')}</p>
          <div className="badges">{schools.map(s => <span key={s.id} className="school-code-chip">
            {schools.length > 1 && <span>{s.name}:</span>} <span className="code">{s.join_code ?? '—'}</span>
            {s.join_code && <button type="button" className="link-button" onClick={() => void copy(s.join_code!)}><Copy size={14}/> {copied === s.join_code ? t('Tersalin', 'Copied') : t('Salin', 'Copy')}</button>}
          </span>)}</div>
          {onOpenConsole && <div><button className="secondary" onClick={onOpenConsole}>{t('Buka Konsol Admin Sekolah', 'Open school admin console')}</button></div>}
        </>}
      </li>
    </ol>
  </section>
}

// Guru yang belum terhubung ke sekolah mana pun (masukan Tewe, 19 Des 2026: "guru seharusnya bisa membuat kelas sendiri").
// Dua jalan: gabung ke sekolah dengan kode sekolah (kelas dibuat setelah admin sekolah menyetujui), atau, bila akun guru
// sudah disetujui, buat sekolah sendiri lalu langsung membuat kelas.
export function TeacherStart({ approved, onChanged, join }: { approved: boolean; onChanged: () => void; join: ReactNode }) {
  const db = supabase!
  const t = useT()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function openSchool(form: FormData) {
    setError(''); setBusy(true)
    const r = await db.rpc('kas_school_open', { school_name: get(form, 'school') })
    setBusy(false)
    if (r.error) {
      setError(r.error.message.includes('duplicate') ? t('Anda sudah punya sekolah dengan nama itu.', 'You already have a school with that name.') : errorText(t, r.error.message))
      return
    }
    onChanged()
  }
  return <section className="stack school-setup">
    <h2><BookOpen size={20} aria-hidden="true"/> {t('Buat kelas Anda', 'Create your class')}</h2>
    <p className="muted">{t('Setiap kelas di KAS berada di sebuah sekolah. Pilih salah satu cara di bawah; setelah itu formulir Buat kelas muncul di halaman ini.',
      'Every KAS class belongs to a school. Pick one of the options below; the Create class form then appears on this page.')}</p>
    {error && <Notice error>{error}</Notice>}
    <ol className="setup-steps">
      <li data-state="now">
        <div className="setup-head"><span className="setup-num" aria-hidden="true">A</span><strong>{t('Sekolah saya sudah ada di KAS', 'My school is already on KAS')}</strong></div>
        {join}
      </li>
      <li data-state={approved ? 'now' : 'later'}>
        <div className="setup-head"><span className="setup-num" aria-hidden="true">B</span><strong><SchoolIcon size={16} aria-hidden="true"/> {t('Sekolah saya belum ada di KAS', 'My school is not on KAS yet')}</strong></div>
        {approved ? <>
          <p className="muted">{t('Buat sekolah Anda sendiri dengan nama sekolah saja, lalu langsung buat kelas. Anda menjadi pengelola sekolah itu dan bisa mengajak guru lain dengan kode sekolah.',
            'Create your school with just its name, then create classes right away. You manage that school and can invite other teachers with the school code.')}</p>
          <form className="action-form" onSubmit={e => { e.preventDefault(); void openSchool(new FormData(e.currentTarget)) }}>
            <fieldset disabled={busy}><div className="fields">
              <Field label={t('Nama sekolah', 'School name')}><input name="school" required maxLength={120} placeholder="SMK Negeri 1 Denpasar"/></Field>
            </div><button className="primary" type="submit">{busy ? t('Menyimpan…', 'Saving…') : t('Buat sekolah', 'Create school')}</button></fieldset>
          </form>
        </> : <p className="muted">{t('Bisa dipakai setelah akun guru Anda disetujui owner KAS atau admin sekolah.', 'Available once your teacher account is approved by the KAS owner or a school admin.')}</p>}
      </li>
    </ol>
  </section>
}
