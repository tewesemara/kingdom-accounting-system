import { useEffect, useState } from 'react'
import { Check, CircleDashed } from 'lucide-react'
import { JournalForm, kinds } from './Accounting'
import { supabase, today, unwrap, type Account } from './data'
import { ActionForm, Field, Notice, useT } from './ui'

export type Settings = {
  company_id: string; legal_name: string | null; address: string | null; tax_id: string | null; phone: string | null
  email: string | null; currency: string; tax_registered: boolean; vat_rate: string; setup_step: number
  setup_completed_at: string | null
}
export const templateNames: Record<string, [string, string, string, string]> = {
  service: ['Jasa', 'Service', 'Pendapatan jasa dan beban operasional.', 'Service revenue and operating expenses.'],
  trading: ['Dagang', 'Trading', 'Persediaan barang dagang, penjualan, retur, dan HPP.', 'Merchandise inventory, sales, returns, and cost of goods sold.'],
  manufacturing: ['Manufaktur', 'Manufacturing', 'Bahan baku, barang dalam proses, barang jadi, dan biaya produksi.', 'Raw materials, work in process, finished goods, and production costs.'],
  hotel: ['Hotel', 'Hotel', 'Pendapatan kamar, makanan dan minuman, serta biaya langsung kamar.', 'Room, food and beverage revenue, and rooms direct cost.'],
  restaurant: ['Restoran', 'Restaurant', 'Penjualan makanan dan minuman, persediaan bahan, dan HPP F&B.', 'Food and beverage sales, ingredient inventory, and F&B cost.'],
  travel: ['Travel', 'Travel', 'Paket tur, tiket dan reservasi, komisi, serta biaya langsung tur.', 'Tour packages, ticketing, commissions, and tour direct costs.'],
  general: ['Umum', 'General', 'Struktur akun dasar yang dapat dikembangkan sendiri.', 'A basic account structure you can extend yourself.'],
}
const steps: [string, string][] = [
  ['Identitas perusahaan', 'Company identity'], ['Jenis usaha', 'Business type'], ['Tahun buku dan periode', 'Fiscal year and periods'],
  ['Mata uang dan pajak', 'Currency and tax'], ['Chart of Accounts', 'Chart of Accounts'], ['Saldo awal akun', 'Account opening balances'],
  ['Saldo pelanggan dan pemasok', 'Customer and supplier balances'], ['Saldo persediaan', 'Inventory balances'], ['Validasi dan aktivasi', 'Validation and activation'],
]

export function SetupAssistant({ company, name, template, canManage, onChange, onNavigate }: {
  company: string; name: string; template: string; canManage: boolean; onChange: () => void; onNavigate: (section: 'accounts' | 'journal') => void
}) {
  const db = supabase!
  const t = useT()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [years, setYears] = useState<number[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [opening, setOpening] = useState(false)
  const [step, setStep] = useState(1)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const reload = () => { setVersion(v => v + 1); onChange() }
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [s, y, a, o] = await Promise.all([
          db.from('company_settings').select('*').eq('company_id', company).maybeSingle(),
          db.from('fiscal_years').select('year').eq('company_id', company).order('year'),
          db.from('chart_of_accounts').select('code,name,name_en,kind,is_header,is_active,normal_balance').eq('company_id', company).order('code'),
          db.from('journal_entries').select('id').eq('company_id', company).eq('kind', 'opening').limit(1),
        ])
        if (!live) return
        const data = unwrap(s) as Settings
        setSettings(data); setYears(unwrap(y).map(row => row.year)); setAccounts(unwrap(a) as Account[]); setOpening(unwrap(o).length > 0)
        setStep(current => current === 1 && version === 0 ? Math.min(data.setup_completed_at ? 9 : data.setup_step, 9) : current)
      } catch (error) { if (live) setError(error instanceof Error ? error.message : String(error)) }
    })()
    return () => { live = false }
  }, [company, db, version])
  if (error) return <Notice error>{error}</Notice>
  if (!settings) return <p role="status">{t('Memuat…', 'Loading…')}</p>
  const save = async (info: Record<string, unknown>, next: number) => {
    unwrap(await db.rpc('kas_setup', { target: company, info: { ...info, step: next } }))
    setStep(next)
    reload()
  }
  const firstYear = years[0]
  const done = (index: number) => Boolean(settings.setup_completed_at) || index < settings.setup_step
  const checks: [boolean, string, string, boolean][] = [
    [Boolean(name), 'Nama perusahaan terisi', 'Company name entered', true],
    [years.length > 0, 'Tahun buku sudah dibuka', 'Fiscal year opened', true],
    [accounts.some(a => !a.is_header), 'Chart of Accounts tersedia', 'Chart of Accounts available', true],
    [opening, 'Saldo awal diposting (opsional untuk usaha baru)', 'Opening balances posted (optional for a new business)', false],
  ]
  const next = (target: number) => canManage ? <button className="primary" onClick={() => void save({}, target).catch(e => setError(String(e.message ?? e)))}>{t('Lanjut', 'Continue')}</button> : null
  return <div className="setup">
    <ol className="stepper" aria-label={t('Langkah setup', 'Setup steps')}>
      {steps.map(([id, en], index) => <li key={id}><button aria-current={step === index + 1 ? 'step' : undefined} onClick={() => setStep(index + 1)}>
        {done(index + 1) ? <Check size={16} className="done"/> : <CircleDashed size={16}/>}<span>{index + 1}. {t(id, en)}</span></button></li>)}
    </ol>
    <section className="panel stack">
      <p className="eyebrow">{t('Langkah', 'Step')} {step} / 9</p>
      <h2>{t(...steps[step - 1])}</h2>
      {settings.setup_completed_at && <Notice>{t('Setup perusahaan sudah aktif. Anda tetap dapat memperbarui data di setiap langkah.', 'Company setup is active. You can still update each step.')}</Notice>}
      {!canManage && <Notice>{t('Hanya pemilik perusahaan yang dapat mengubah setup.', 'Only the company owner can change setup.')}</Notice>}

      {step === 1 && <ActionForm label={t('Simpan dan lanjut', 'Save and continue')} onSubmit={async form => {
        const info = Object.fromEntries(['name','legal_name','address','tax_id','phone','email'].map(key => [key, String(form.get(key) ?? '')]))
        await save(info, 2)
      }}><fieldset className="fields" disabled={!canManage}>
        <Field label={t('Nama perusahaan', 'Company name')}><input name="name" defaultValue={name} required maxLength={120}/></Field>
        <Field label={t('Nama badan usaha', 'Legal name')}><input name="legal_name" defaultValue={settings.legal_name ?? ''} maxLength={160} placeholder="PT / CV …"/></Field>
        <Field label="NPWP"><input name="tax_id" defaultValue={settings.tax_id ?? ''} maxLength={40}/></Field>
        <Field label={t('Telepon', 'Phone')}><input name="phone" type="tel" defaultValue={settings.phone ?? ''} maxLength={40}/></Field>
        <Field label="Email"><input name="email" type="email" defaultValue={settings.email ?? ''} maxLength={160}/></Field>
        <Field label={t('Alamat', 'Address')}><input name="address" defaultValue={settings.address ?? ''} maxLength={500}/></Field>
      </fieldset></ActionForm>}

      {step === 2 && <>
        <div className="template-card"><strong>{t(templateNames[template]?.[0] ?? template, templateNames[template]?.[1] ?? template)}</strong>
          <p>{t(templateNames[template]?.[2] ?? '', templateNames[template]?.[3] ?? '')}</p></div>
        <p className="muted">{t('Template dipilih saat perusahaan dibuat dan membentuk daftar akun awal. Akun dapat ditambah atau dinonaktifkan di langkah 5.',
          'The template was chosen when the company was created and seeds the starting accounts. Add or deactivate accounts in step 5.')}</p>
        <div>{next(3)}</div>
      </>}

      {step === 3 && <>
        <p>{t('Tahun buku mengikuti kalender Januari–Desember dengan 12 periode bulanan.', 'Fiscal years follow the January–December calendar with 12 monthly periods.')}</p>
        {years.length > 0 && <Notice>{t('Tahun buku terbuka: ', 'Open fiscal years: ') + years.join(', ')}</Notice>}
        {canManage && <ActionForm label={t('Buka tahun buku', 'Open fiscal year')} onSubmit={async form => {
          unwrap(await db.rpc('kas_year', { target: company, fiscal_year: Number(form.get('year')) }))
          reload()
        }}><Field label={t('Tahun', 'Year')}><input name="year" type="number" min={1900} max={9998} defaultValue={today().slice(0, 4)} required/></Field></ActionForm>}
        {years.length > 0 && <div>{next(4)}</div>}
      </>}

      {step === 4 && <ActionForm label={t('Simpan dan lanjut', 'Save and continue')} onSubmit={async form => {
        await save({ currency: String(form.get('currency')), tax_registered: form.get('pkp') === 'on', vat_rate: String(form.get('vat') ?? '11') }, 5)
      }}><fieldset className="fields" disabled={!canManage}>
        <Field label={t('Mata uang pembukuan', 'Book currency')}><select name="currency" defaultValue={settings.currency}><option value="IDR">IDR · Rupiah</option></select></Field>
        <label className="check"><input type="checkbox" name="pkp" defaultChecked={settings.tax_registered}/>{t('Pengusaha Kena Pajak (PKP)', 'VAT-registered business (PKP)')}</label>
        <Field label={t('Tarif PPN (%)', 'VAT rate (%)')}><input name="vat" type="number" min={0} max={100} step="0.01" defaultValue={settings.vat_rate}/></Field>
      </fieldset><p className="muted">{t('Multi-currency dan kode pajak PPN/PPh dijadwalkan pada modul Tax Management.', 'Multi-currency and VAT/income tax codes are scheduled for the Tax Management module.')}</p></ActionForm>}

      {step === 5 && <>
        <div className="kind-grid">{kinds.map(([kind, id, en]) => <div key={kind}><span>{t(id, en)}</span>
          <strong>{accounts.filter(a => a.kind === kind && !a.is_header).length}</strong></div>)}</div>
        <p className="muted">{t('Kode akun mengikuti format MYOB: 1 Aset, 2 Kewajiban, 3 Ekuitas, 4 Pendapatan, 5 HPP, 6 Beban, 8 Pendapatan lain, 9 Beban lain.',
          'Account codes follow the MYOB format: 1 Assets, 2 Liabilities, 3 Equity, 4 Income, 5 Cost of sales, 6 Expenses, 8 Other income, 9 Other expenses.')}</p>
        <div className="actions"><button className="secondary" onClick={() => onNavigate('accounts')}>{t('Buka daftar akun', 'Open chart of accounts')}</button>{next(6)}</div>
      </>}

      {step === 6 && <>
        {opening ? <Notice>{t('Saldo awal sudah diposting. Koreksi melalui jurnal umum.', 'Opening balances are posted. Correct them with general journals.')}</Notice>
          : !firstYear ? <Notice error>{t('Buka tahun buku di langkah 3 terlebih dahulu.', 'Open a fiscal year in step 3 first.')}</Notice>
          : canManage && <><p className="muted">{t('Saldo awal diposting sebagai jurnal pertama pada 1 Januari dan hanya memakai akun neraca. Lewati langkah ini jika usaha baru dimulai.',
            'Opening balances post as the first entry on January 1 using balance-sheet accounts only. Skip this step for a brand-new business.')}</p>
            <JournalForm company={company} accounts={accounts.filter(a => ['asset','liability','equity'].includes(a.kind))} onChange={reload}
              initialKind="opening" defaultDate={`${firstYear}-01-01`}/></>}
        <div>{next(7)}</div>
      </>}

      {(step === 7 || step === 8) && <>
        <Notice>{step === 7
          ? t('Saldo pelanggan dan pemasok akan diisi setelah modul Card File, Sales, dan Purchases tersedia (V0.4–V0.5). Untuk sementara, catat total piutang dan utang pada saldo awal akun.',
              'Customer and supplier balances become available with the Card File, Sales, and Purchases modules (V0.4–V0.5). For now, record receivable and payable totals in the account opening balances.')
          : t('Saldo persediaan per item akan tersedia bersama modul Inventory (V0.6). Untuk sementara, catat total persediaan pada saldo awal akun.',
              'Per-item inventory balances arrive with the Inventory module (V0.6). For now, record the inventory total in the account opening balances.')}</Notice>
        <div>{next(step + 1)}</div>
      </>}

      {step === 9 && <>
        <ul className="checklist">{checks.map(([ok, id, en, required]) => <li key={id} className={ok ? 'ok' : required ? 'missing' : 'optional'}>
          {ok ? <Check size={16}/> : <CircleDashed size={16}/>}{t(id, en)}</li>)}</ul>
        {canManage && !settings.setup_completed_at && <ActionForm label={t('Aktifkan perusahaan', 'Activate company')} onSubmit={async () => {
          unwrap(await db.rpc('kas_setup_complete', { target: company }))
          reload()
        }}><p className="muted">{t('Setelah aktif, Command Centre menampilkan perusahaan ini sebagai siap bertransaksi.', 'Once active, the Command Centre shows this company as ready for transactions.')}</p></ActionForm>}
      </>}
    </section>
  </div>
}
