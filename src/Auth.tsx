import { useEffect, useState, type FormEvent } from 'react'
import { BookOpen, ClipboardCheck, GraduationCap, Layers3, School } from 'lucide-react'
import { supabase, type Edition } from './data'
import { navigateTo, ownerPath } from './OwnerGate'
import { Field, Notice, useT } from './ui'

type Mode = 'landing' | 'login' | 'register' | 'forgot' | 'reset'
export function Auth({ recovery, onRecovered, onEditionSignIn }: {
  recovery: boolean; onRecovered: () => void; onEditionSignIn: (user: string, edition: Edition) => void
}) {
  const t = useT()
  const [mode, setMode] = useState<Mode>('landing')
  const [submittedEmail, setSubmittedEmail] = useState('')
  const [notice, setNotice] = useState('')
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const activeMode = recovery ? 'reset' : mode
  const title = {
    landing: '',
    login: t('Masuk', 'Sign in'), register: t('Buat akun', 'Create account'),
    forgot: t('Lupa kata sandi', 'Forgot password'), reset: t('Atur kata sandi baru', 'Set a new password'),
  }[activeMode]
  const heading = activeMode === 'login' ? `${title} KAS Education` : title
  const browserTitle = activeMode === 'landing'
    ? 'Kingdom Accounting System'
    : `${title} · KAS Education`
  useEffect(() => {
    document.title = browserTitle
  }, [browserTitle])
  const redirectTo = window.location.origin + window.location.pathname
  function navigate(next: Mode) { setNotice(''); setMode(next) }
  function openEdition(next: Edition, action: 'register' | 'login') {
    setSubmittedEmail('')
    navigate(action)
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') ?? '')
    setSubmittedEmail(email)
    const password = String(form.get('password') ?? '')
    setNotice('')
    setBusy(true)
    setFailed(false)
    try {
      if ((activeMode === 'register' || activeMode === 'reset') && password !== form.get('confirm')) {
        throw new Error(t('Konfirmasi kata sandi tidak cocok.', 'Password confirmation does not match.'))
      }
      if (activeMode === 'register') {
        const { data, error } = await supabase.auth.signUp({ email, password,
          options: { emailRedirectTo: redirectTo, data: { display_name: form.get('name'), edition: 'education' } } })
        if (error && error.code !== 'user_already_exists' && error.code !== 'email_exists') throw error
        if (!data.session) setNotice(t(
          'Jika ini akun baru, periksa email untuk konfirmasi. Jika sudah punya akun KAS, pilih Masuk dan gunakan email serta kata sandi yang sama.',
          'If this is a new account, check your email to confirm it. If you already have a KAS account, select Sign in and use the same email and password.',
        ))
      } else if (activeMode === 'forgot') {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo })
        if (error) throw error
        setNotice(t('Jika akun terdaftar, tautan akan dikirim ke email tersebut.', 'If the account exists, a reset link will be sent.'))
      } else if (activeMode === 'reset') {
        const { error } = await supabase.auth.updateUser({ password })
        if (error) throw error
        onRecovered()
      } else {
        // Ruang kerja mengikuti edisi profil: akun Business lama tetap masuk ke data Business-nya.
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw error
      }
    } catch (error) { setFailed(true); setNotice(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  if (activeMode === 'landing') return <main className="landing">
    <section className="hero">
      <div><p className="eyebrow">KAS EDUCATION</p>
        <h1>{t('Praktik akuntansi SMK dengan penilaian otomatis.', 'Vocational accounting practice with automatic grading.')}</h1>
        <p>{t('Setiap siswa punya perusahaan latihan sendiri. Guru membuat tugas sekali, KAS menilai jurnal setiap siswa dan memetakan capaian ke elemen Capaian Pembelajaran.',
          'Every student gets a practice company. Teachers set an assignment once; KAS grades every student\'s journals and maps results to curriculum elements.')}</p>
        <div className="actions">
          <button className="gold-button" onClick={() => openEdition('education', 'register')}>{t('Buat akun', 'Create account')}</button>
          <button className="outline-light" onClick={() => openEdition('education', 'login')}>{t('Masuk', 'Sign in')}</button>
        </div>
      </div>
      <div className="hero-art" aria-hidden="true"><Layers3/><BookOpen/><span>KAS</span></div>
    </section>
    <section className="edition-section" aria-labelledby="roles-heading">
      <h2 id="roles-heading">{t('Satu aplikasi untuk sekolah, guru, dan siswa', 'One app for schools, teachers, and students')}</h2>
      <div className="editions roles">
        <article className="edition-card">
          <School aria-hidden="true"/>
          <h3>{t('Sekolah', 'Schools')}</h3>
          <p>{t('Kelola kelas per tingkat dan tahun ajaran, daftarkan siswa sekaligus dari daftar email.', 'Manage classes by grade and academic year; enroll students in bulk from an email list.')}</p>
        </article>
        <article className="edition-card">
          <ClipboardCheck aria-hidden="true"/>
          <h3>{t('Guru', 'Teachers')}</h3>
          <p>{t('Buat tugas studi kasus, pilihan ganda, dan isian; lihat nilai dan capaian per elemen CP.', 'Create case-study, multiple-choice and short-answer tasks; see grades and curriculum achievement.')}</p>
        </article>
        <article className="edition-card">
          <GraduationCap aria-hidden="true"/>
          <h3>{t('Siswa', 'Students')}</h3>
          <p>{t('Menjurnal di perusahaan latihan, melihat buku besar dan laporan, dan mendapat nilai langsung.', 'Journalize in a practice company, see the ledger and reports, and get instant grades.')}</p>
        </article>
      </div>
    </section>
    <footer className="landing-footer"><span>KAS Education · V0.3</span>
      <a className="link-button" href={ownerPath} onClick={e => { e.preventDefault(); navigateTo(ownerPath) }}>{t('Login Owner', 'Owner sign-in')}</a></footer>
  </main>
  return <main className="auth-wrap"><section className="panel auth-card">
    {!recovery && <button className="link-button" onClick={() => navigate('landing')}>{t('Beranda', 'Home')}</button>}
    {!recovery && activeMode !== 'login' && <p className="eyebrow">KAS Education</p>}
    <h1>{heading}</h1>
    {!supabase && <Notice error>{t('Konfigurasi Supabase belum tersedia.', 'Supabase configuration is missing.')}</Notice>}
    {activeMode === 'register' && <p className="muted">{t(
      'Guru dan siswa dapat memakai email belajar.id. Setelah mendaftar, berikan email Anda kepada guru atau admin sekolah agar didaftarkan ke kelas.',
      'Teachers and students can use their belajar.id email. After signing up, give your email to your teacher or school admin to be enrolled in a class.',
    )}</p>}
    <form key={activeMode} onSubmit={submit}><fieldset disabled={busy || !supabase}>
      {activeMode === 'register' && <Field label={t('Nama lengkap', 'Full name')}><input name="name" required maxLength={120}/></Field>}
      {activeMode !== 'reset' && <Field label="Email"><input name="email" type="email" autoComplete="email" defaultValue={submittedEmail} required/></Field>}
      {activeMode !== 'forgot' && <Field label={t('Kata sandi', 'Password')}><input name="password" type="password" required minLength={activeMode === 'login' ? undefined : 8} autoComplete={activeMode === 'login' ? 'current-password' : 'new-password'}/></Field>}
      {(activeMode === 'register' || activeMode === 'reset') && <Field label={t('Konfirmasi kata sandi', 'Confirm password')}><input name="confirm" type="password" autoComplete="new-password" minLength={8} required/></Field>}
      <button type="submit" className="primary">{busy ? t('Memproses…', 'Working…') : activeMode === 'forgot' ? t('Kirim tautan', 'Send link') : title}</button>
    </fieldset></form>
    {notice && <Notice error={failed}>{notice}</Notice>}
    {!recovery && <div className="actions">
      {activeMode !== 'login' && <button className="link-button" onClick={() => navigate('login')}>{t('Masuk', 'Sign in')}</button>}
      {activeMode === 'login' && <><button className="link-button" onClick={() => navigate('register')}>{t('Buat akun', 'Create account')}</button>
        <button className="link-button" onClick={() => navigate('forgot')}>{t('Lupa kata sandi?', 'Forgot password?')}</button></>}
    </div>}
  </section></main>
}
