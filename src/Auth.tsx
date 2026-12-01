import { useEffect, useState, type FormEvent } from 'react'
import { BookOpen, Building2, GraduationCap, Layers3 } from 'lucide-react'
import { supabase, type Edition } from './data'
import { navigateTo, ownerPath } from './OwnerGate'
import { Field, Notice, useT } from './ui'

type Mode = 'landing' | 'login' | 'register' | 'forgot' | 'reset'
export function Auth({ recovery, onRecovered, onEditionSignIn }: {
  recovery: boolean; onRecovered: () => void; onEditionSignIn: (user: string, edition: Edition) => void
}) {
  const t = useT()
  const [mode, setMode] = useState<Mode>('landing')
  const [edition, setEdition] = useState<Edition | null>(null)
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
  const editionName = edition === 'education' ? 'Education' : 'Business'
  const heading = activeMode === 'login' && edition ? `${title} KAS ${editionName}` : title
  const browserTitle = activeMode === 'landing'
    ? 'Kingdom Accounting System'
    : `${title} · ${!recovery && edition ? `KAS ${editionName}` : 'Kingdom Accounting System'}`
  useEffect(() => {
    document.title = browserTitle
  }, [browserTitle])
  const redirectTo = window.location.origin + window.location.pathname
  function navigate(next: Mode) { setNotice(''); setMode(next) }
  function openEdition(next: Edition, action: 'register' | 'login') {
    setSubmittedEmail('')
    setEdition(next)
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
        if (!edition) return
        const { data, error } = await supabase.auth.signUp({ email, password,
          options: { emailRedirectTo: redirectTo, data: { display_name: form.get('name'), edition } } })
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
        const { data, error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw error
        if (edition && data.user) onEditionSignIn(data.user.id, edition)
      }
    } catch (error) { setFailed(true); setNotice(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  if (activeMode === 'landing') return <main className="landing">
    <section className="hero">
      <div><p className="eyebrow">KINGDOM ACCOUNTING SYSTEM</p>
        <h1>{t('Akuntansi untuk belajar dan menjalankan bisnis.', 'Accounting for classrooms and businesses.')}</h1>
        <p>{t('Kelola daftar akun, catat transaksi, dan susun laporan keuangan dalam satu ruang kerja.', 'Manage your chart of accounts, record transactions, and prepare financial statements in one workspace.')}</p>
      </div>
      <div className="hero-art" aria-hidden="true"><Layers3/><BookOpen/><span>KAS</span></div>
    </section>
    <section className="edition-section" aria-labelledby="edition-heading">
      <h2 id="edition-heading">{t('Pilih edisi sesuai kebutuhan Anda', 'Choose the edition that fits your needs')}</h2>
      <div className="editions">
        <article className="edition-card" aria-labelledby="education-heading">
          <GraduationCap aria-hidden="true"/>
          <h3 id="education-heading">Education Edition</h3>
          <p>{t('Ruang praktik akuntansi SMK untuk guru dan siswa kelas X, XI, dan XII.', 'Practical accounting for vocational teachers and students in grades 10–12.')}</p>
          <div className="actions">
            <button className="primary" onClick={() => openEdition('education', 'register')}>{t('Buat akun', 'Create account')}</button>
            <button className="secondary" onClick={() => openEdition('education', 'login')}>{t('Masuk', 'Sign in')}</button>
          </div>
        </article>
        <article className="edition-card" aria-labelledby="business-heading">
          <Building2 aria-hidden="true"/>
          <h3 id="business-heading">Business Edition</h3>
          <p>{t('Pembukuan multi-perusahaan untuk usaha jasa, dagang, dan manufaktur.', 'Multi-company bookkeeping for service, trading, and manufacturing businesses.')}</p>
          <div className="actions">
            <button className="primary" onClick={() => openEdition('business', 'register')}>{t('Buat akun', 'Create account')}</button>
            <button className="secondary" onClick={() => openEdition('business', 'login')}>{t('Masuk', 'Sign in')}</button>
          </div>
        </article>
      </div>
    </section>
    <footer className="landing-footer"><span>Kingdom Accounting System · V0.2</span>
      <a className="link-button" href={ownerPath} onClick={e => { e.preventDefault(); navigateTo(ownerPath) }}>{t('Login Owner', 'Owner sign-in')}</a></footer>
  </main>
  return <main className="auth-wrap"><section className="panel auth-card">
    {!recovery && <button className="link-button" onClick={() => navigate('landing')}>{t('Beranda', 'Home')}</button>}
    {!recovery && edition && activeMode !== 'login' && <p className="eyebrow">{edition === 'education' ? 'Education Edition' : 'Business Edition'}</p>}
    <h1>{heading}</h1>
    {!supabase && <Notice error>{t('Konfigurasi Supabase belum tersedia.', 'Supabase configuration is missing.')}</Notice>}
    {activeMode === 'register' && <p className="muted">{t(
      'Sudah punya akun KAS di edisi lain? Pilih Masuk untuk memakai akun yang sama.',
      'Already have a KAS account in the other edition? Select Sign in to use the same account.',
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
