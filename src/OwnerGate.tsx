import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, LayoutDashboard, ShieldCheck } from 'lucide-react'
import { OwnerConsole } from './OwnerConsole'
import { supabase } from './data'
import { Field, Notice, PasswordInput, useT } from './ui'

const base = import.meta.env.BASE_URL.endsWith('/') ? import.meta.env.BASE_URL : import.meta.env.BASE_URL + '/'
export const ownerPath = base + 'owner'
export const homePath = base
export function isOwnerRoute() {
  return /\/owner\/?$/.test(window.location.pathname) || window.location.hash === '#owner'
}
export function navigateTo(path: string) {
  history.pushState(null, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
}
export function leaveOwner() { navigateTo(homePath) }

export function OwnerLogin() {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => { document.title = t('Login Owner', 'Owner sign-in') + ' · Kingdom Accounting System' }, [t])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    const form = new FormData(event.currentTarget)
    setBusy(true); setNotice(''); setFailed(false)
    try {
      const email = String(form.get('email') ?? '')
      if (form.get('mode') === 'forgot') {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin + homePath })
        if (error) throw error
        setNotice(t('Jika akun terdaftar, tautan pemulihan dikirim ke email tersebut.', 'If the account exists, a reset link will be sent.'))
        return
      }
      const { error } = await supabase.auth.signInWithPassword({ email, password: String(form.get('password') ?? '') })
      if (error) throw error
    } catch (error) { setFailed(true); setNotice(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  return <main className="owner-login">
    <section className="owner-login-card">
      <span className="owner-badge"><ShieldCheck size={26} aria-hidden="true"/></span>
      <p className="eyebrow">KAS PLATFORM</p>
      <h1>{t('Login Owner', 'Owner sign-in')}</h1>
      <p className="muted">{t('Khusus pemilik dan Admin KAS untuk memantau pengguna dan aktivitas seluruh platform.',
        'For the KAS owner and admins to monitor users and activity across the platform.')}</p>
      {!supabase && <Notice error>{t('Konfigurasi Supabase belum tersedia.', 'Supabase configuration is missing.')}</Notice>}
      <form onSubmit={submit}><fieldset className="stack" disabled={busy || !supabase}>
        <Field label="Email"><input name="email" type="email" autoComplete="username" required/></Field>
        <Field label={t('Kata sandi', 'Password')}><PasswordInput name="password" autoComplete="current-password"/></Field>
        <button type="submit" name="mode" value="login" className="primary">{busy ? t('Memproses…', 'Working…') : t('Masuk ke Konsol Owner', 'Sign in to owner console')}</button>
        <button type="submit" name="mode" value="forgot" className="link-button" formNoValidate>{t('Lupa kata sandi?', 'Forgot password?')}</button>
      </fieldset></form>
      {notice && <Notice error={failed}>{notice}</Notice>}
      <button className="link-button back" onClick={leaveOwner}><ArrowLeft size={15}/>{t('Kembali ke beranda KAS', 'Back to KAS home')}</button>
    </section>
  </main>
}

export function OwnerHome({ user, admin }: { user: string; admin: boolean | null }) {
  const t = useT()
  useEffect(() => { document.title = t('Konsol Owner', 'Owner console') + ' · Kingdom Accounting System' }, [t])
  if (admin === null) return <main className="owner-main" role="status">{t('Memeriksa akses…', 'Checking access…')}</main>
  if (!admin) return <main className="owner-login"><section className="owner-login-card">
    <span className="owner-badge"><ShieldCheck size={26} aria-hidden="true"/></span>
    <h1>{t('Akses ditolak', 'Access denied')}</h1>
    <Notice error>{t('Akun ini bukan Super Admin atau Admin KAS.', 'This account is not a KAS Super Admin or Admin.')}</Notice>
    <div className="actions"><button className="primary" onClick={leaveOwner}><LayoutDashboard size={16}/>{t('Buka ruang kerja', 'Open workspace')}</button>
      <button className="secondary" onClick={() => void supabase!.auth.signOut({ scope: 'local' })}>{t('Ganti akun', 'Switch account')}</button></div>
  </section></main>
  return <main className="owner-main">
    <header className="page-heading owner-heading"><div><p className="eyebrow">KAS PLATFORM</p><h1>{t('Konsol Owner', 'Owner console')}</h1></div>
      <button className="secondary" onClick={leaveOwner}><LayoutDashboard size={16}/>{t('Buka ruang kerja KAS', 'Open KAS workspace')}</button></header>
    <OwnerConsole me={user}/>
  </main>
}
