import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from './data'
import { Landing } from './Landing'
import { pendingInviteCode } from './ClassCode'
import { Field, Notice, useT } from './ui'

type Mode = 'landing' | 'login' | 'register' | 'forgot' | 'reset'
export function Auth({ recovery, onRecovered }: { recovery: boolean; onRecovered: () => void }) {
  const t = useT()
  const [mode, setMode] = useState<Mode>(() => pendingInviteCode() ? 'register' : 'landing')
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
    ? 'KAS Education · Praktik akuntansi SMK'
    : `${title} · KAS Education`
  useEffect(() => {
    document.title = browserTitle
  }, [browserTitle])
  const redirectTo = window.location.origin + window.location.pathname
  function navigate(next: Mode) { setNotice(''); setMode(next) }
  function openEdition(action: 'register' | 'login') {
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
          options: { emailRedirectTo: pendingInviteCode() ? `${redirectTo}?kode=${pendingInviteCode()}` : redirectTo, data: { display_name: form.get('name'), edition: 'education' } } })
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
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw error
      }
    } catch (error) { setFailed(true); setNotice(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  if (activeMode === 'landing') return <Landing onLogin={() => openEdition('login')} onRegister={() => openEdition('register')}/>
  return <main className="auth-wrap"><section className="panel auth-card">
    {!recovery && <button className="link-button" onClick={() => navigate('landing')}>{t('Beranda', 'Home')}</button>}
    {!recovery && activeMode !== 'login' && <p className="eyebrow">KAS Education</p>}
    <h1>{heading}</h1>
    {!supabase && <Notice error>{t('Konfigurasi Supabase belum tersedia.', 'Supabase configuration is missing.')}</Notice>}
    {activeMode === 'register' && <p className="muted">{t(
      'Guru dan siswa dapat memakai email belajar.id. Siswa: pakai email yang sama dengan yang didaftarkan guru, Anda otomatis masuk kelas setelah mengonfirmasi email.',
      'Teachers and students can use their belajar.id email. Students: use the email your teacher enrolled; you join the class automatically after confirming it.',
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
