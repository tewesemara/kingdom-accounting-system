import { useEffect, useState } from 'react'
import { BrainCircuit, KeyRound } from 'lucide-react'
import { supabase, unwrap } from './data'
import { Notice, useT } from './ui'

// Konsol Owner › Otak AI: pilih model Gemini dan kunci (gratis/berbayar) untuk fitur AI KAS.
// Dipakai oleh Buat soal / Impor soal (kas-soal-ai) dan chat FAQ (kas-faq-ai). Hanya Super Admin KAS yang bisa mengganti.
type Settings = { brain: string; key_tier: string; updated_at: string | null; updated_by_name: string | null }
type KeyStatus = { free_key: boolean; paid_key: boolean; using: string | null }

const brains: { key: string; id: [string, string]; en: [string, string] }[] = [
  { key: 'hemat', id: ['Hemat', 'Gemini 3.5 Flash-Lite untuk semua fitur AI. Biaya kira-kira sepertiga dari 3.6 Flash; cocok untuk pemakaian banyak. Hasil impor PDF yang rumit bisa kurang lengkap.'],
    en: ['Economy', 'Gemini 3.5 Flash-Lite for every AI feature. About a third of the cost of 3.6 Flash; suits heavy use. Complex PDF imports may be less complete.'] },
  { key: 'standar', id: ['Standar (seperti sekarang)', 'Buat soal dan impor soal memakai Gemini 3.6 Flash; chat FAQ memakai 3.5 Flash-Lite. Model lain menjadi cadangan saat penuh.'],
    en: ['Standard (current)', 'Question generation and import use Gemini 3.6 Flash; FAQ chat uses 3.5 Flash-Lite. The other model is the backup when one is busy.'] },
  { key: 'pintar', id: ['Pintar', 'Gemini 3.6 Flash untuk semua fitur AI, termasuk chat FAQ. Jawaban paling teliti, biaya paling tinggi.'],
    en: ['Smart', 'Gemini 3.6 Flash for every AI feature, FAQ chat included. Most careful answers, highest cost.'] },
]

export function OwnerAiBrain({ level }: { level: string | null }) {
  const db = supabase!
  const t = useT()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [keys, setKeys] = useState<KeyStatus | null>(null)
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
        setSettings(row); setBrain(row.brain); setTier(row.key_tier)
      } catch (error) { if (live) setError(error instanceof Error ? error.message : String(error)) }
      // Status kunci dari fungsi AI (hanya ada/tidak, isi kunci tidak pernah dikirim).
      const { data } = await db.functions.invoke('kas-soal-ai', { body: { mode: 'status' } })
      if (live && data && typeof data === 'object' && 'free_key' in data) setKeys(data as KeyStatus)
    })()
    return () => { live = false }
  }, [db, version])

  const nameOf = (key: string) => { const b = brains.find(x => x.key === key); return b ? t(b.id[0], b.en[0]) : key }
  async function save() {
    const label = nameOf(brain)
    if (!window.confirm(t(`Ganti otak AI KAS ke "${label}" dengan kunci ${tier}?\n\nPerubahan berlaku untuk semua guru dan murid pada permintaan AI berikutnya.`,
      `Switch KAS AI to "${label}" with the ${tier === 'gratis' ? 'free' : 'paid'} key?\n\nThis applies to every teacher and student from the next AI request.`))) return
    setBusy(true); setError(''); setSaved('')
    const { error } = await db.rpc('kas_admin_set_ai', { new_brain: brain, new_key_tier: tier })
    setBusy(false)
    if (error) { setError(error.message === 'not_allowed' ? t('Hanya Super Admin KAS yang bisa mengganti otak AI.', 'Only a KAS Super Admin can change the AI.') : error.message); return }
    setSaved(t('Otak AI diganti. Berlaku pada permintaan AI berikutnya.', 'AI switched. It applies from the next AI request.'))
    setVersion(v => v + 1)
  }

  const changed = settings && (settings.brain !== brain || settings.key_tier !== tier)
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
    <p className="muted">{t('Pilih model AI Google Gemini dan kunci yang dipakai untuk Buat soal, Impor soal, dan chat FAQ. Perubahan berlaku untuk semua sekolah.',
      'Choose the Google Gemini model and key used for question generation, question import and FAQ chat. Changes apply to every school.')}</p>
    {error && <Notice error>{error}</Notice>}
    {settings && <div className="ai-current">
      <span>{t('Sedang dipakai:', 'In use:')}</span>
      <strong>{nameOf(settings.brain)}</strong>
      <span>{t('kunci', 'key')} <strong>{settings.key_tier === 'berbayar' ? t('berbayar', 'paid') : t('gratis', 'free')}</strong></span>
      {settings.updated_by_name && <span className="muted">{t('diubah oleh ', 'changed by ')}{settings.updated_by_name}{settings.updated_at ? ', ' + new Date(settings.updated_at).toLocaleString() : ''}</span>}
    </div>}
    {!canEdit && <p className="notice">{t('Hanya Super Admin KAS yang bisa mengganti otak AI.', 'Only a KAS Super Admin can change the AI.')}</p>}
    <div className="ai-group">
      <h3>{t('Model', 'Model')}</h3>
      <div className="ai-choices" role="radiogroup" aria-label={t('Model', 'Model')}>
        {brains.map(b => choice('ai-brain', b.key, brain, setBrain, t(b.id[0], b.en[0]), t(b.id[1], b.en[1])))}
      </div>
    </div>
    <div className="ai-group">
      <h3><KeyRound size={16} aria-hidden="true"/><span>{t('Kunci Gemini', 'Gemini key')}</span></h3>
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
    {paidMissing && <Notice error>{t('Kunci berbayar belum terpasang. Bila tetap dipilih, KAS memakai kunci gratis sampai kunci berbayar dipasang.',
      'The paid key is not installed yet. If chosen anyway, KAS keeps using the free key until the paid key is installed.')}</Notice>}
    {saved && <Notice>{saved}</Notice>}
    {canEdit && <div className="actions"><button className="primary" disabled={busy || !changed} onClick={() => void save()}>
      {busy ? t('Menyimpan…', 'Saving…') : t('Ganti otak AI', 'Switch AI')}</button></div>}
  </section>
}
