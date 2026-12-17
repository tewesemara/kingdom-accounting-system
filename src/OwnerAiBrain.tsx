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
  return <section className="panel stack">
    <h2><BrainCircuit size={19}/> {t('Otak AI', 'AI brain')}</h2>
    <p className="muted">{t('Pilih model AI Google Gemini dan kunci yang dipakai untuk Buat soal, Impor soal, dan chat FAQ. Perubahan berlaku untuk semua sekolah.',
      'Choose the Google Gemini model and key used for question generation, question import and FAQ chat. Changes apply to every school.')}</p>
    {error && <Notice error>{error}</Notice>}
    {settings && <p>{t('Sedang dipakai: ', 'In use: ')}<strong>{nameOf(settings.brain)}</strong>
      {' · '}{t('kunci ', 'key ')}<strong>{settings.key_tier === 'berbayar' ? t('berbayar', 'paid') : t('gratis', 'free')}</strong>
      {settings.updated_by_name && <span className="muted"> · {t('diubah oleh ', 'changed by ')}{settings.updated_by_name}{settings.updated_at ? ', ' + new Date(settings.updated_at).toLocaleString() : ''}</span>}</p>}
    {!canEdit && <p className="notice">{t('Hanya Super Admin KAS yang bisa mengganti otak AI.', 'Only a KAS Super Admin can change the AI.')}</p>}
    <fieldset className="stack" disabled={!canEdit || busy} style={{ border: 0, padding: 0, margin: 0 }}>
      <legend><strong>{t('Model', 'Model')}</strong></legend>
      <div className="template-choices" role="radiogroup">
        {brains.map(b => <label key={b.key} className={'template-choice' + (brain === b.key ? ' selected' : '')}>
          <input type="radio" name="ai-brain" value={b.key} checked={brain === b.key} onChange={() => setBrain(b.key)}/>
          <strong>{t(b.id[0], b.en[0])}</strong>
          <small>{t(b.id[1], b.en[1])}</small>
        </label>)}
      </div>
      <p><strong><KeyRound size={15}/> {t('Kunci Gemini', 'Gemini key')}</strong></p>
      <div className="template-choices" role="radiogroup">
        <label className={'template-choice' + (tier === 'gratis' ? ' selected' : '')}>
          <input type="radio" name="ai-key" value="gratis" checked={tier === 'gratis'} onChange={() => setTier('gratis')}/>
          <strong>{t('Gratis', 'Free')}</strong>
          <small>{t('Tanpa biaya, kuota terbatas dan sering penuh. Menurut syarat Google, isi permintaan bisa dipakai Google untuk memperbaiki produknya, jadi jangan untuk data pribadi.',
            'No cost, limited quota that often runs out. Under Google\'s terms, requests may be used to improve Google products, so not for personal data.')}</small>
          {keys && <small>{keys.free_key ? t('Kunci terpasang.', 'Key installed.') : t('Kunci belum terpasang.', 'Key not installed.')}</small>}
        </label>
        <label className={'template-choice' + (tier === 'berbayar' ? ' selected' : '')}>
          <input type="radio" name="ai-key" value="berbayar" checked={tier === 'berbayar'} onChange={() => setTier('berbayar')}/>
          <strong>{t('Berbayar', 'Paid')}</strong>
          <small>{t('Ditagih Google per pemakaian ke kartu Anda. Kuota lebih besar, dan isi permintaan tidak dipakai untuk memperbaiki produk Google.',
            'Billed by Google per use to your card. Larger quota, and requests are not used to improve Google products.')}</small>
          {keys && <small>{keys.paid_key ? t('Kunci terpasang.', 'Key installed.') : t('Kunci belum terpasang (secret GEMINI_API_KEY_PAID).', 'Key not installed (secret GEMINI_API_KEY_PAID).')}</small>}
        </label>
      </div>
    </fieldset>
    {paidMissing && <Notice error>{t('Kunci berbayar belum terpasang. Bila tetap dipilih, KAS memakai kunci gratis sampai kunci berbayar dipasang.',
      'The paid key is not installed yet. If chosen anyway, KAS keeps using the free key until the paid key is installed.')}</Notice>}
    {saved && <Notice>{saved}</Notice>}
    {canEdit && <div className="actions"><button className="primary" disabled={busy || !changed} onClick={() => void save()}>
      {busy ? t('Menyimpan…', 'Saving…') : t('Ganti otak AI', 'Switch AI')}</button></div>}
  </section>
}
