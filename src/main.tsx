import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Session } from '@supabase/supabase-js'
import { Globe, LogOut } from 'lucide-react'
import { Auth } from './Auth'
import { Workspace } from './Workspace'
import { supabase, type Edition } from './data'
import { Brand, Language, Notice } from './ui'
import './styles.css'

function App() {
  const [language, setLanguage] = useState<'id' | 'en'>(() => localStorage.getItem('kas-language') === 'en' ? 'en' : 'id')
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(Boolean(supabase))
  const [signInEdition, setSignInEdition] = useState<{ user: string; edition: Edition } | null>(null)
  const [recovery, setRecovery] = useState(false)
  const [error, setError] = useState('')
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
        setSignInEdition(null)
      }
      setSession(next)
      setLoading(false)
    })
    return () => subscription.unsubscribe()
  }, [])
  return <Language.Provider value={language}>
    <header className="topbar"><Brand/><div className="top-actions">
      <label className="language"><Globe size={17}/><select aria-label={t('Bahasa','Language')} value={language} onChange={e => setLanguage(e.target.value as 'id' | 'en')}>
        <option value="id">Indonesia</option><option value="en">English</option>
      </select></label>
      {session && <button className="secondary" onClick={async () => {
        await supabase!.rpc('kas_log_activity', { event_name: 'logout' }).then(() => undefined, () => undefined)
        const result = await supabase!.auth.signOut({ scope: 'local' })
        setError(result.error?.message ?? '')
      }}><LogOut size={16}/>{t('Keluar','Sign out')}</button>}
    </div></header>
    {error && <Notice error>{error}</Notice>}
    {loading ? <main className="auth-wrap" role="status">{t('Memuat…','Loading…')}</main>
      : session && !recovery ? <Workspace key={session.user.id} user={session.user.id} entryEdition={signInEdition?.user === session.user.id ? signInEdition.edition : undefined}/>
      : <Auth recovery={recovery} onRecovered={() => setRecovery(false)} onEditionSignIn={(user, edition) => setSignInEdition({ user, edition })}/>}
  </Language.Provider>
}

createRoot(document.getElementById('root')!).render(<App/>)
