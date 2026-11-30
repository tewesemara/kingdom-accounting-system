import { useState, type FormEvent } from 'react'
import { ArrowRight, BookOpen, Building2, GraduationCap, Layers3 } from 'lucide-react'
import { supabase, type Edition } from './data'
import { Field, Notice, useT } from './ui'

type Mode = 'landing' | 'choose' | 'login' | 'register' | 'forgot' | 'reset'
export function Auth({ recovery, onRecovered }: { recovery: boolean; onRecovered: () => void }) {
  const t = useT()
  const [mode, setMode] = useState<Mode>('landing')
  const [edition, setEdition] = useState<Edition | null>(null)
  const [notice, setNotice] = useState('')
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const activeMode = recovery ? 'reset' : mode
  const redirectTo = window.location.origin + window.location.pathname
  function navigate(next: Mode) { setNotice(''); setMode(next) }
  function chooseEdition(next: Edition) {
    setEdition(next)
    navigate('register')
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') ?? '')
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
        if (error) throw error
        if (!data.session) setNotice(t('Periksa email untuk mengaktifkan akun.', 'Check your email to activate your account.'))
      } else if (activeMode === 'forgot') {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo })
        if (error) throw error
        setNotice(t('Jika akun terdaftar, tautan akan dikirim ke email tersebut.', 'If the account exists, a reset link will be sent.'))
      } else if (activeMode === 'reset') {
        const { error } = await supabase.auth.updateUser({ password })
        if (error) throw error
        onRecovered()
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw error
      }
    } catch (error) { setFailed(true); setNotice(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  const choosing = activeMode === 'choose'
  if (activeMode === 'landing' || choosing) return <main className="landing">
    {choosing && <button className="link-button" onClick={() => navigate('landing')}>{t('Beranda', 'Home')}</button>}
    {!choosing && <section className="hero">
      <div><p className="eyebrow">KINGDOM ACCOUNTING SYSTEM</p>
        <h1>{t('Akuntansi untuk belajar dan menjalankan bisnis.', 'Accounting for classrooms and businesses.')}</h1>
        <p>{t('Kelola daftar akun, catat transaksi, dan susun laporan keuangan dalam satu ruang kerja.', 'Manage your chart of accounts, record transactions, and prepare financial statements in one workspace.')}</p>
        <div className="actions"><button className="gold-button" onClick={() => navigate('choose')}>{t('Buat akun', 'Create account')}</button>
          <button className="outline-light" onClick={() => navigate('login')}>{t('Masuk', 'Sign in')}</button></div>
      </div>
      <div className="hero-art" aria-hidden="true"><Layers3/><BookOpen/><span>KAS</span></div>
    </section>}
    <section className="edition-section" aria-labelledby="edition-heading">
      {choosing
        ? <h1 id="edition-heading">{t('Pilih edisi sebelum mendaftar', 'Choose an edition to register')}</h1>
        : <h2 id="edition-heading">{t('Pilih edisi sesuai kebutuhan Anda', 'Choose the edition that fits your needs')}</h2>}
      <div className="editions">
        <article className="edition-card">
          <GraduationCap aria-hidden="true"/>
          <h3>Education Edition</h3>
          <p>{t('Ruang praktik akuntansi SMK untuk guru dan siswa kelas X, XI, dan XII.', 'Practical accounting for vocational teachers and students in grades 10–12.')}</p>
          <button className="secondary" onClick={() => chooseEdition('education')}>
            {t('Daftar Education', 'Register for Education')}<ArrowRight size={16} aria-hidden="true"/>
          </button>
        </article>
        <article className="edition-card">
          <Building2 aria-hidden="true"/>
          <h3>Business Edition</h3>
          <p>{t('Pembukuan multi-perusahaan untuk usaha jasa, dagang, dan manufaktur.', 'Multi-company bookkeeping for service, trading, and manufacturing businesses.')}</p>
          <button className="secondary" onClick={() => chooseEdition('business')}>
            {t('Daftar Business', 'Register for Business')}<ArrowRight size={16} aria-hidden="true"/>
          </button>
        </article>
      </div>
    </section>
    <footer>Kingdom Accounting System · V0.1</footer>
  </main>
  const title = {
    login: t('Masuk', 'Sign in'), register: t('Buat akun', 'Create account'),
    forgot: t('Lupa kata sandi', 'Forgot password'), reset: t('Atur kata sandi baru', 'Set a new password'),
  }[activeMode]
  return <main className="auth-wrap"><section className="panel auth-card">
    {!recovery && <button className="link-button" onClick={() => navigate('landing')}>{t('Beranda', 'Home')}</button>}
    {activeMode === 'register' && <p className="eyebrow">{edition === 'education' ? 'Education Edition' : 'Business Edition'}</p>}
    <h1>{title}</h1>
    {!supabase && <Notice error>{t('Konfigurasi Supabase belum tersedia.', 'Supabase configuration is missing.')}</Notice>}
    <form onSubmit={submit}><fieldset disabled={busy || !supabase}>
      {activeMode === 'register' && <Field label={t('Nama lengkap', 'Full name')}><input name="name" required maxLength={120}/></Field>}
      {activeMode !== 'reset' && <Field label="Email"><input name="email" type="email" autoComplete="email" required/></Field>}
      {activeMode !== 'forgot' && <Field label={t('Kata sandi', 'Password')}><input name="password" type="password" required minLength={activeMode === 'login' ? undefined : 8} autoComplete={activeMode === 'login' ? 'current-password' : 'new-password'}/></Field>}
      {(activeMode === 'register' || activeMode === 'reset') && <Field label={t('Konfirmasi kata sandi', 'Confirm password')}><input name="confirm" type="password" autoComplete="new-password" minLength={8} required/></Field>}
      <button type="submit" className="primary">{busy ? t('Memproses…', 'Working…') : activeMode === 'forgot' ? t('Kirim tautan', 'Send link') : title}</button>
    </fieldset></form>
    {notice && <Notice error={failed}>{notice}</Notice>}
    {!recovery && <div className="actions">
      {activeMode === 'register' && <button className="link-button" onClick={() => navigate('choose')}>{t('Ganti edisi', 'Change edition')}</button>}
      {activeMode !== 'login' && <button className="link-button" onClick={() => navigate('login')}>{t('Masuk', 'Sign in')}</button>}
      {activeMode === 'login' && <><button className="link-button" onClick={() => navigate('choose')}>{t('Buat akun', 'Create account')}</button>
        <button className="link-button" onClick={() => navigate('forgot')}>{t('Lupa kata sandi?', 'Forgot password?')}</button></>}
    </div>}
  </section></main>
}
