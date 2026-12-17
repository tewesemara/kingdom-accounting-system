import { useEffect, useState } from 'react'
import { Bot, BrainCircuit, KeyRound } from 'lucide-react'
import { siClaude, siGooglegemini } from 'simple-icons'
import { supabase, unwrap } from './data'
import { Notice, useT } from './ui'

// Konsol Owner › Otak AI: pilih penyedia AI (Gemini, ChatGPT, Claude), tingkat otak, dan kunci Gemini.
// Dipakai oleh Buat soal / Impor soal (kas-soal-ai) dan chat FAQ (kas-faq-ai). Hanya Super Admin KAS yang bisa mengganti.
// Logo Gemini dan Claude dari paket simple-icons (CC0). Logo resmi ChatGPT tidak ada di paket itu, jadi memakai ikon umum.
type Settings = { provider: string; brain: string; key_tier: string; updated_at: string | null; updated_by_name: string | null }
type KeyStatus = { free_key: boolean; paid_key: boolean; openai_key?: boolean; claude_key?: boolean; using: string | null }
type Text = [string, string]

const providers: { key: string; name: string; maker: string; id: string; en: string }[] = [
  { key: 'gemini', name: 'Gemini', maker: 'Google', id: 'Ada kunci gratis. Membaca foto nota selalu memakai Gemini, dan Gemini menjadi cadangan bila penyedia lain gagal.',
    en: 'Has a free key. Receipt photos always use Gemini, and Gemini is the backup when another provider fails.' },
  { key: 'openai', name: 'ChatGPT', maker: 'OpenAI', id: 'Berbayar per pemakaian ke akun OpenAI Anda. Butuh secret OPENAI_API_KEY.',
    en: 'Paid per use to your OpenAI account. Needs the OPENAI_API_KEY secret.' },
  { key: 'claude', name: 'Claude', maker: 'Anthropic', id: 'Berbayar per pemakaian ke akun Anthropic Anda. Butuh secret ANTHROPIC_API_KEY.',
    en: 'Paid per use to your Anthropic account. Needs the ANTHROPIC_API_KEY secret.' },
]

// Model per penyedia dan tingkat. Harga per 1 juta token (masuk / keluar), dicek 17 Des 2026.
const levels: Record<string, Record<string, { title: Text; text: Text }>> = {
  gemini: {
    hemat: { title: ['Hemat', 'Economy'], text: ['Gemini 3.5 Flash-Lite untuk semua fitur AI. US$0,30 / US$2,50. Impor PDF yang rumit bisa kurang lengkap.', 'Gemini 3.5 Flash-Lite for every AI feature. US$0.30 / US$2.50. Complex PDF imports may be less complete.'] },
    standar: { title: ['Standar', 'Standard'], text: ['Buat dan impor soal memakai Gemini 3.6 Flash (US$0,75 / US$3,75); chat FAQ memakai 3.5 Flash-Lite.', 'Question generation and import use Gemini 3.6 Flash (US$0.75 / US$3.75); FAQ chat uses 3.5 Flash-Lite.'] },
    pintar: { title: ['Pintar', 'Smart'], text: ['Gemini 3.6 Flash untuk semua fitur AI, termasuk chat FAQ. US$0,75 / US$3,75.', 'Gemini 3.6 Flash for every AI feature, FAQ chat included. US$0.75 / US$3.75.'] },
  },
  openai: {
    hemat: { title: ['Hemat', 'Economy'], text: ['GPT-6 Luna. Paling murah: US$0,10 / US$0,50.', 'GPT-6 Luna. Cheapest: US$0.10 / US$0.50.'] },
    standar: { title: ['Standar', 'Standard'], text: ['GPT-6.1 Terra. US$1 / US$5.', 'GPT-6.1 Terra. US$1 / US$5.'] },
    pintar: { title: ['Pintar', 'Smart'], text: ['GPT-6.2 Sol, paling teliti. US$2 / US$10.', 'GPT-6.2 Sol, most careful. US$2 / US$10.'] },
  },
  claude: {
    hemat: { title: ['Hemat', 'Economy'], text: ['Claude Haiku 5.5. Paling murah: US$0,10 / US$0,50.', 'Claude Haiku 5.5. Cheapest: US$0.10 / US$0.50.'] },
    standar: { title: ['Standar', 'Standard'], text: ['Claude Sonnet 5.5. US$2 / US$10.', 'Claude Sonnet 5.5. US$2 / US$10.'] },
    pintar: { title: ['Pintar', 'Smart'], text: ['Claude Opus 5.5, paling teliti. US$4 / US$20.', 'Claude Opus 5.5, most careful. US$4 / US$20.'] },
  },
}

function ProviderLogo({ provider }: { provider: string }) {
  const icon = provider === 'gemini' ? siGooglegemini : provider === 'claude' ? siClaude : null
  return <span className={'ai-logo ai-logo-' + provider} aria-hidden="true">
    {icon ? <svg viewBox="0 0 24 24" width="26" height="26"><path d={icon.path} fill={'#' + icon.hex}/></svg> : <Bot size={24}/>}
  </span>
}

export function OwnerAiBrain({ level }: { level: string | null }) {
  const db = supabase!
  const t = useT()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [keys, setKeys] = useState<KeyStatus | null>(null)
  const [provider, setProvider] = useState('gemini')
  const [brain, setBrain] = useState('standar')
  const [tier, setTier] = useState('gratis')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(0)
  const canEdit = level === 'super_admin'

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [row] = unwrap(await db.rpc('kas_admin_ai_settings')) as Settings[]
        if (!live || !row) return
        setSettings(row); setProvider(row.provider ?? 'gemini'); setBrain(row.brain); setTier(row.key_tier)
      } catch (error) { if (live) setError(error instanceof Error ? error.message : String(error)) }
      // Status kunci dari fungsi AI (hanya ada/tidak, isi kunci tidak pernah dikirim).
      const { data } = await db.functions.invoke('kas-soal-ai', { body: { mode: 'status' } })
      if (live && data && typeof data === 'object' && 'free_key' in data) setKeys(data as KeyStatus)
    })()
    return () => { live = false }
  }, [db, version])

  const providerName = (key: string) => providers.find(x => x.key === key)?.name ?? key
  const nameOf = (key: string) => { const l = levels.gemini[key]; return l ? t(l.title[0], l.title[1]) : key }
  const hasKey = (key: string) => !keys ? null : key === 'openai' ? !!keys.openai_key : key === 'claude' ? !!keys.claude_key : !!keys.free_key || !!keys.paid_key
  async function save() {
    const label = nameOf(brain)
    if (!window.confirm(t(`Ganti otak AI KAS ke ${providerName(provider)} "${label}" dengan kunci Gemini ${tier}?\n\nPerubahan berlaku untuk semua guru dan murid pada permintaan AI berikutnya.`,
      `Switch KAS AI to ${providerName(provider)} "${label}" with the Gemini ${tier === 'gratis' ? 'free' : 'paid'} key?\n\nThis applies to every teacher and student from the next AI request.`))) return
    setBusy(true); setError(''); setSaved('')
    const { error } = await db.rpc('kas_admin_set_ai', { new_brain: brain, new_key_tier: tier, new_provider: provider })
    setBusy(false)
    if (error) { setError(error.message === 'not_allowed' ? t('Hanya Super Admin KAS yang bisa mengganti otak AI.', 'Only a KAS Super Admin can change the AI.') : error.message); return }
    setSaved(t('Otak AI diganti. Berlaku pada permintaan AI berikutnya.', 'AI switched. It applies from the next AI request.'))
    setVersion(v => v + 1)
  }

  const changed = settings && (settings.provider !== provider || settings.brain !== brain || settings.key_tier !== tier)
  const providerMissing = provider !== 'gemini' && keys && !hasKey(provider)
  const paidMissing = tier === 'berbayar' && keys && !keys.paid_key
  const off = !canEdit || busy
  const choice = (name: string, value: string, current: string, pick: (v: string) => void, title: string, text: string, extra?: string) =>
    <label key={value} className={'ai-choice' + (current === value ? ' selected' : '') + (off ? ' off' : '')}>
      <input type="radio" name={name} value={value} checked={current === value} disabled={off} onChange={() => pick(value)}/>
      <strong>{title}</strong>
      <small>{text}</small>
      {extra && <small className="ai-key-state">{extra}</small>}
    </label>
  return <section className="panel stack ai-brain">
    <h2><BrainCircuit size={19} aria-hidden="true"/><span>{t('Otak AI', 'AI brain')}</span></h2>
    <p className="muted">{t('Pilih penyedia AI, tingkat otak, dan kunci yang dipakai untuk Buat soal, Impor soal, dan chat FAQ. Perubahan berlaku untuk semua sekolah.',
      'Choose the AI provider, brain level and key used for question generation, question import and FAQ chat. Changes apply to every school.')}</p>
    {error && <Notice error>{error}</Notice>}
    {settings && <div className="ai-current">
      <span>{t('Sedang dipakai:', 'In use:')}</span>
      <strong>{providerName(settings.provider)} {nameOf(settings.brain)}</strong>
      <span>{t('kunci Gemini', 'Gemini key')} <strong>{settings.key_tier === 'berbayar' ? t('berbayar', 'paid') : t('gratis', 'free')}</strong></span>
      {settings.updated_by_name && <span className="muted">{t('diubah oleh ', 'changed by ')}{settings.updated_by_name}{settings.updated_at ? ', ' + new Date(settings.updated_at).toLocaleString() : ''}</span>}
    </div>}
    {!canEdit && <p className="notice">{t('Hanya Super Admin KAS yang bisa mengganti otak AI.', 'Only a KAS Super Admin can change the AI.')}</p>}
    <div className="ai-group">
      <h3>{t('Penyedia AI', 'AI provider')}</h3>
      <div className="ai-choices ai-providers" role="radiogroup" aria-label={t('Penyedia AI', 'AI provider')}>
        {providers.map(p => {
          const ready = hasKey(p.key)
          return <label key={p.key} className={'ai-choice ai-provider' + (provider === p.key ? ' selected' : '') + (off ? ' off' : '')}>
            <input type="radio" name="ai-provider" value={p.key} checked={provider === p.key} disabled={off} onChange={() => setProvider(p.key)}/>
            <span className="ai-provider-head"><ProviderLogo provider={p.key}/><span><strong>{p.name}</strong><small>{p.maker}</small></span></span>
            <small>{t(p.id, p.en)}</small>
            {ready !== null && <small className={'ai-key-state' + (ready ? '' : ' missing')}>{ready ? t('Kunci terpasang.', 'Key installed.')
              : p.key === 'gemini' ? t('Kunci belum terpasang.', 'Key not installed.') : t('Kunci belum terpasang; sementara memakai Gemini.', 'Key not installed; Gemini is used meanwhile.')}</small>}
          </label>
        })}
      </div>
    </div>
    <div className="ai-group">
      <h3>{t('Tingkat otak', 'Brain level')}</h3>
      <div className="ai-choices" role="radiogroup" aria-label={t('Tingkat otak', 'Brain level')}>
        {['hemat', 'standar', 'pintar'].map(k => { const l = levels[provider]?.[k] ?? levels.gemini[k]
          return choice('ai-brain', k, brain, setBrain, t(l.title[0], l.title[1]), t(l.text[0], l.text[1])) })}
      </div>
      <p className="muted ai-note">{t('Harga per 1 juta token (masuk / keluar), ditagih langsung oleh penyedianya.', 'Prices per 1 million tokens (in / out), billed directly by the provider.')}</p>
    </div>
    <div className="ai-group">
      <h3><KeyRound size={16} aria-hidden="true"/><span>{t('Kunci Gemini', 'Gemini key')}</span></h3>
      {provider !== 'gemini' && <p className="muted ai-note">{t('Dipakai untuk foto nota dan sebagai cadangan.', 'Used for receipt photos and as the backup.')}</p>}
      <div className="ai-choices" role="radiogroup" aria-label={t('Kunci Gemini', 'Gemini key')}>
        {choice('ai-key', 'gratis', tier, setTier, t('Gratis', 'Free'),
          t('Tanpa biaya, kuota terbatas dan sering penuh. Menurut syarat Google, isi permintaan bisa dipakai Google untuk memperbaiki produknya, jadi jangan untuk data pribadi.',
            'No cost, limited quota that often runs out. Under Google\'s terms, requests may be used to improve Google products, so not for personal data.'),
          keys ? (keys.free_key ? t('Kunci terpasang.', 'Key installed.') : t('Kunci belum terpasang.', 'Key not installed.')) : undefined)}
        {choice('ai-key', 'berbayar', tier, setTier, t('Berbayar', 'Paid'),
          t('Ditagih Google per pemakaian ke kartu Anda. Kuota lebih besar, dan isi permintaan tidak dipakai untuk memperbaiki produk Google.',
            'Billed by Google per use to your card. Larger quota, and requests are not used to improve Google products.'),
          keys ? (keys.paid_key ? t('Kunci terpasang.', 'Key installed.') : t('Kunci belum terpasang (secret GEMINI_API_KEY_PAID).', 'Key not installed (secret GEMINI_API_KEY_PAID).')) : undefined)}
      </div>
    </div>
    {providerMissing && <Notice error>{t(`Kunci ${providerName(provider)} belum terpasang. Bila tetap dipilih, KAS memakai Gemini sampai kuncinya dipasang di Supabase.`,
      `The ${providerName(provider)} key is not installed yet. If chosen anyway, KAS uses Gemini until the key is installed in Supabase.`)}</Notice>}
    {paidMissing && <Notice error>{t('Kunci berbayar belum terpasang. Bila tetap dipilih, KAS memakai kunci gratis sampai kunci berbayar dipasang.',
      'The paid key is not installed yet. If chosen anyway, KAS keeps using the free key until the paid key is installed.')}</Notice>}
    {saved && <Notice>{saved}</Notice>}
    {canEdit && <div className="actions"><button className="primary" disabled={busy || !changed} onClick={() => void save()}>
      {busy ? t('Menyimpan…', 'Saving…') : t('Ganti otak AI', 'Switch AI')}</button></div>}
  </section>
}
