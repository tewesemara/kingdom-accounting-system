import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Session } from '@supabase/supabase-js'
import { ChevronDown, Globe, LogOut, ShieldCheck } from 'lucide-react'
import { Auth } from './Auth'
import { OwnerHome, OwnerLogin, isOwnerRoute, navigateTo, ownerPath } from './OwnerGate'
import { Workspace } from './Workspace'
import { captureInviteCode, pendingInviteCode } from './ClassCode'
import { supabase } from './data'
import { Brand, Language, Notice, OfflineBanner, TopbarDecor } from './ui'
import './styles.css'

captureInviteCode()

function App() {
  const [language, setLanguage] = useState<'id' | 'en'>(() => localStorage.getItem('kas-language') === 'en' ? 'en' : 'id')
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(Boolean(supabase))
  const [recovery, setRecovery] = useState(false)
  const [error, setError] = useState('')
  const [owner, setOwner] = useState(isOwnerRoute)
  const [admin, setAdmin] = useState<boolean | null>(null)
  useEffect(() => {
    if (window.location.hash === '#owner') history.replaceState(null, '', ownerPath)
    const sync = () => setOwner(isOwnerRoute())
    window.addEventListener('hashchange', sync)
    window.addEventListener('popstate', sync)
    return () => { window.removeEventListener('hashchange', sync); window.removeEventListener('popstate', sync) }
  }, [])
  const userId = session?.user.id
  useEffect(() => {
    setAdmin(null)
    if (!userId || !supabase) return
    let live = true
    void supabase.rpc('kas_is_admin').then(({ data }) => { if (live) setAdmin(data === true) })
    return () => { live = false }
  }, [userId])
  const t = (id: string, en: string) => language === 'id' ? id : en
  useEffect(() => {
    document.documentElement.lang = language
    localStorage.setItem('kas-language', language)
  }, [language])
  useEffect(() => {
    if (!supabase) return
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true)
      if (event === 'SIGNED_OUT') {
        setRecovery(false)
      }
      setSession(next)
      setLoading(false)
    })
    return () => subscription.unsubscribe()
  }, [])
  return <Language.Provider value={language}>
    <OfflineBanner/>
    <header className="topbar"><TopbarDecor/><Brand/>
    <div className="topbar-status" aria-hidden="true">SYSTEM OK<span>•</span>CLOUD SYNCED</div>
    <div className="top-actions">
      <label className="language hud-frame"><Globe size={19}/><select aria-label={t('Bahasa','Language')} value={language} onChange={e => setLanguage(e.target.value as 'id' | 'en')}>
        <option value="id">Indonesia</option><option value="en">English</option>
      </select><ChevronDown className="language-chevron" size={16} aria-hidden="true"/></label>
      {session && !recovery && admin && !owner && <a className="secondary owner-button" href={ownerPath} title={t('Konsol Owner','Owner console')} onClick={e => { e.preventDefault(); navigateTo(ownerPath) }}><ShieldCheck size={18}/><span className="top-label">{t('Konsol Owner','Owner console')}</span></a>}
      {session && <button className="secondary logout-button" title={t('Keluar','Sign out')} onClick={async () => {
        await supabase!.rpc('kas_log_activity', { event_name: 'logout' }).then(() => undefined, () => undefined)
        const result = await supabase!.auth.signOut({ scope: 'local' })
        setError(result.error?.message ?? '')
      }}><LogOut size={18}/><span className="top-label">{t('Keluar','Sign out')}</span></button>}
    </div></header>
    {error && <Notice error>{error}</Notice>}
    {loading ? <main className="auth-wrap" role="status">{t('Memuat…','Loading…')}</main>
      : owner && !recovery ? (session ? <OwnerHome user={session.user.id} admin={admin}/> : <OwnerLogin/>)
      : session && !recovery ? <Workspace key={session.user.id} user={session.user.id}/>
      : <>{!recovery && pendingInviteCode() && <Notice>{t(`Anda diundang ke kelas dengan kode ${pendingInviteCode()}. Masuk atau daftar akun dulu, lalu Anda bisa langsung bergabung.`,
          `You were invited to a class with code ${pendingInviteCode()}. Sign in or create an account first, then you can join right away.`)}</Notice>}
        <Auth recovery={recovery} onRecovered={() => setRecovery(false)}/></>}
  </Language.Provider>
}

createRoot(document.getElementById('root')!).render(<App/>)

// Service worker agar KAS bisa dipasang di HP (ikon di layar utama, tampilan standalone).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL, updateViaCache: 'none' }).catch(() => undefined)
  })
}
