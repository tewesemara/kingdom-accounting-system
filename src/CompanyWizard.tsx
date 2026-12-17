import { useEffect, useState } from 'react'
import { supabase, today, unwrap, type School } from './data'
import { Field, Notice, errorText, useT } from './ui'

// Wizard "Buat perusahaan baru" bergaya MYOB (Create New Company File):
// 1 informasi perusahaan → 2 informasi akuntansi → 3 daftar akun → 4 konfirmasi.
type Draft = { name: string; address: string; phone: string; email: string; tax: string; school: string; schoolName: string; year: string; template: string }
const templates: { key: string; id: [string, string]; en: [string, string]; accounts: string[] }[] = [
  { key: 'service', id: ['Perusahaan jasa', 'Untuk salon, laundry, bengkel, konsultan, dan usaha jasa lain.'],
    en: ['Service company', 'For salons, laundries, workshops, consultants and other service businesses.'],
    accounts: ['1-1100 Kas', '1-1300 Piutang Usaha', '1-1400 Perlengkapan', '2-1100 Utang Usaha', '3-1000 Modal Pemilik', '4-1000 Pendapatan Jasa', '6-1000 Beban Gaji'] },
  { key: 'trading', id: ['Perusahaan dagang', 'Untuk toko, UD, dan distributor yang membeli dan menjual barang.'],
    en: ['Trading company', 'For shops and distributors that buy and resell goods.'],
    accounts: ['1-1700 Persediaan Barang Dagang', '4-1000 Penjualan', '4-1100 Retur Penjualan', '5-1000 Harga Pokok Penjualan', '5-1100 Pembelian', '5-1300 Potongan Pembelian', '6-1700 Beban Angkut Penjualan'] },
  { key: 'manufacturing', id: ['Perusahaan manufaktur', 'Untuk usaha yang mengolah bahan baku menjadi barang jadi.'],
    en: ['Manufacturing company', 'For businesses that turn raw materials into finished goods.'],
    accounts: ['1-1710 Persediaan Bahan Baku', '1-1720 Persediaan Barang Dalam Proses', '1-1700 Persediaan Barang Jadi', '5-2000 Biaya Tenaga Kerja Langsung', '5-3000 Biaya Overhead Pabrik'] },
  { key: 'government', id: ['Instansi pemerintah (SAP)', 'Untuk dinas/SKPD: akun LO berbasis akrual dan akun LRA (pendapatan-LRA, belanja) sesuai SAP PP 71/2010.'],
    en: ['Government entity (SAP)', 'For agencies: accrual LO accounts and budgetary LRA accounts under SAP (PP 71/2010).'],
    accounts: ['1-1110 Kas di Bendahara Pengeluaran', '4-2000 Pendapatan Retribusi-LO', '6-2000 Beban Barang dan Jasa', '7-2000 Pendapatan Retribusi-LRA', '8-2000 Belanja Barang dan Jasa', '9-1000 Estimasi Perubahan SAL'] },
]
const steps: [string, string][] = [['Informasi perusahaan', 'Company information'], ['Informasi akuntansi', 'Accounting information'],
  ['Daftar akun', 'Accounts list'], ['Konfirmasi', 'Confirmation']]

export function CompanyWizard({ schools, onCreated, onNavigate }: {
  schools: School[]; onCreated: (id: string) => void; onNavigate: (section: 'accounts' | 'journal' | 'opening' | 'school' | 'companyinfo') => void
}) {
  const t = useT()
  const [step, setStep] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState('')
  const [draft, setDraft] = useState<Draft>({ name: '', address: '', phone: '', email: '', tax: '', school: schools[0]?.id ?? 'new', schoolName: '',
    year: today().slice(0, 4), template: 'service' })
  const set = (key: keyof Draft) => (e: { target: { value: string } }) => setDraft(d => ({ ...d, [key]: e.target.value }))
  const school = schools.find(s => s.id === draft.school)
  const template = templates.find(x => x.key === draft.template)!
  const check = () => {
    if (step === 0) {
      if (!draft.name.trim()) return t('Isi nama perusahaan.', 'Enter the company name.')
      if (draft.school === 'new' && !draft.schoolName.trim()) return t('Isi nama sekolah.', 'Enter the school name.')
      if (draft.email && !/^[^\s@]+@[^\s@]+$/.test(draft.email)) return t('Format email tidak valid.', 'The email format is invalid.')
    }
    if (step === 1 && !/^[0-9]{4}$/.test(draft.year)) return t('Tahun buku harus 4 angka, mis. 2026.', 'The fiscal year must have 4 digits, e.g. 2026.')
    return ''
  }
  const next = () => { const problem = check(); setError(problem); if (!problem) setStep(s => s + 1) }
  const create = async () => {
    setBusy(true); setError('')
    try {
      const id = unwrap(await supabase!.rpc('kas_company_file', { company_name: draft.name.trim(), account_template: draft.template,
        fiscal_year: Number(draft.year), school_org: school?.organization_id ?? null,
        school_name: school ? null : draft.schoolName.trim(), company_address: draft.address, company_phone: draft.phone,
        company_email: draft.email, company_tax_id: draft.tax })) as string
      setCreated(id); onCreated(id)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  if (created) return <section className="panel stack">
    <h2>{t('Perusahaan berhasil dibuat', 'Company created')} · {draft.name}</h2>
    <p>{t(`Daftar akun ${template.id[0].toLowerCase()} sudah terpasang dan tahun buku ${draft.year} (Januari–Desember) sudah dibuka.`,
      `The ${template.en[0].toLowerCase()} accounts list is installed and fiscal year ${draft.year} (January–December) is open.`)}</p>
    <ol className="wizard-next">
      <li><button className="link-button" onClick={() => onNavigate('accounts')}>{t('Periksa daftar akun', 'Review the accounts list')}</button> — {t('tambah atau nonaktifkan akun sesuai kebutuhan.', 'add or deactivate accounts as needed.')}</li>
      <li><button className="link-button" onClick={() => onNavigate('opening')}>{t('Isi saldo awal', 'Enter opening balances')}</button> — {t(`menu Akuntansi > Saldo awal: neraca saldo awal, piutang per pelanggan, dan utang per pemasok per 1 Januari ${draft.year}.`, `Accounting > Opening balances, as of January 1, ${draft.year}.`)}</li>
      <li><button className="link-button" onClick={() => onNavigate('school')}>{t('Buat kelas dan daftarkan siswa', 'Create classes and enroll students')}</button></li>
    </ol>
    <div><button className="secondary" onClick={() => { setCreated(''); setStep(0); setDraft(d => ({ ...d, name: '', address: '', phone: '', email: '', tax: '' })) }}>{t('Buat perusahaan lain', 'Create another company')}</button></div>
  </section>
  return <section className="panel stack">
    <h2>{t('Buat perusahaan baru', 'Create a new company')}</h2>
    <ol className="wizard-steps" aria-label={t('Langkah', 'Steps')}>
      {steps.map((s, i) => <li key={i} aria-current={i === step ? 'step' : undefined} className={i < step ? 'done' : i === step ? 'active' : ''}>
        <span>{i + 1}</span>{t(...s)}</li>)}
    </ol>
    {error && <Notice error>{errorText(t, error)}</Notice>}
    {step === 0 && <div className="stack">
      <div className="fields">
        <Field label={t('Nama perusahaan *', 'Company name *')}><input value={draft.name} onChange={set('name')} maxLength={120} placeholder="UD Sumber Rezeki" autoFocus/></Field>
        <Field label={t('Alamat', 'Address')}><input value={draft.address} onChange={set('address')} maxLength={240}/></Field>
        <Field label={t('Telepon', 'Phone')}><input value={draft.phone} onChange={set('phone')} maxLength={40} inputMode="tel"/></Field>
        <Field label="Email"><input value={draft.email} onChange={set('email')} maxLength={120} type="email"/></Field>
        <Field label={t('NPWP', 'Tax ID (NPWP)')}><input value={draft.tax} onChange={set('tax')} maxLength={40} placeholder="00.000.000.0-000.000"/></Field>
      </div>
      <div className="fields">
        <Field label={t('Sekolah', 'School')}><select value={draft.school} onChange={set('school')}>
          {schools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          <option value="new">{t('+ Sekolah baru', '+ New school')}</option></select></Field>
        {draft.school === 'new' && <Field label={t('Nama sekolah *', 'School name *')}><input value={draft.schoolName} onChange={set('schoolName')} maxLength={120} placeholder="SMK Negeri 1 …"/></Field>}
      </div>
    </div>}
    {step === 1 && <div className="stack">
      <div className="fields">
        <Field label={t('Tahun buku *', 'Fiscal year *')}><input value={draft.year} onChange={set('year')} inputMode="numeric" maxLength={4}/></Field>
        <Field label={t('Periode', 'Period')}><input value={t(`1 Januari – 31 Desember ${draft.year}`, `January 1 – December 31, ${draft.year}`)} readOnly/></Field>
      </div>
      <p className="muted">{t('Tahun buku dibuka dengan 12 periode bulanan. Saldo awal dicatat sebagai jurnal pertama bertanggal 1 Januari, dan jurnal penutup bertanggal 31 Desember. Tahun berikutnya dapat dibuka di menu Periode.',
        'The fiscal year opens with 12 monthly periods. Opening balances are the first entry on January 1 and closing entries are dated December 31. Later years can be opened under Periods.')}</p>
    </div>}
    {step === 2 && <div className="stack">
      <p className="muted">{t('Pilih daftar akun awal sesuai jenis usaha. Akun dapat ditambah atau dinonaktifkan setelah perusahaan dibuat.',
        'Choose the starting accounts list for the type of business. Accounts can be added or deactivated after the company is created.')}</p>
      <div className="template-choices" role="radiogroup">
        {templates.map(x => <label key={x.key} className={'template-choice' + (draft.template === x.key ? ' selected' : '')}>
          <input type="radio" name="template" value={x.key} checked={draft.template === x.key} onChange={set('template')}/>
          <strong>{t(x.id[0], x.en[0])}</strong>
          <span className="muted">{t(x.id[1], x.en[1])}</span>
          <small>{t('Akun khas: ', 'Typical accounts: ')}{x.accounts.join(' · ')}</small>
        </label>)}
      </div>
    </div>}
    {step === 3 && <dl className="wizard-summary">
      <dt>{t('Nama perusahaan', 'Company name')}</dt><dd>{draft.name}</dd>
      <dt>{t('Alamat', 'Address')}</dt><dd>{draft.address || '—'}</dd>
      <dt>{t('Telepon / email', 'Phone / email')}</dt><dd>{[draft.phone, draft.email].filter(Boolean).join(' · ') || '—'}</dd>
      <dt>NPWP</dt><dd>{draft.tax || '—'}</dd>
      <dt>{t('Sekolah', 'School')}</dt><dd>{school ? school.name : draft.schoolName + ' ' + t('(baru)', '(new)')}</dd>
      <dt>{t('Tahun buku', 'Fiscal year')}</dt><dd>{draft.year} ({t('Januari–Desember', 'January–December')})</dd>
      <dt>{t('Daftar akun', 'Accounts list')}</dt><dd>{t(template.id[0], template.en[0])}</dd>
    </dl>}
    <div className="actions spread">
      <button className="secondary" disabled={step === 0 || busy} onClick={() => { setError(''); setStep(s => s - 1) }}>{t('Kembali', 'Back')}</button>
      {step < 3 ? <button className="primary" onClick={next}>{t('Lanjut', 'Next')}</button>
        : <button className="primary" disabled={busy} onClick={() => void create()}>{busy ? t('Membuat…', 'Creating…') : t('Buat perusahaan', 'Create company')}</button>}
    </div>
  </section>
}

type Profile = { name: string; address: string; phone: string; email: string; tax_id: string }
export function CompanyInfo({ company, onSaved }: { company: string; onSaved: () => void }) {
  const t = useT()
  const [info, setInfo] = useState<Profile | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void supabase!.from('companies').select('name,address,phone,email,tax_id').eq('id', company).single()
      .then(r => { if (!live) return; if (r.error) setError(r.error.message); else setInfo(r.data as Profile) })
    return () => { live = false }
  }, [company])
  if (!info) return <section className="panel">{error ? <Notice error>{error}</Notice> : <p role="status">{t('Memuat…', 'Loading…')}</p>}</section>
  const set = (key: keyof Profile) => (e: { target: { value: string } }) => setInfo(i => i && ({ ...i, [key]: e.target.value }))
  return <section className="panel stack">
    <h2>{t('Informasi perusahaan', 'Company information')}</h2>
    {error && <Notice error>{errorText(t, error)}</Notice>}
    {message && <Notice>{message}</Notice>}
    <div className="fields">
      <Field label={t('Nama perusahaan', 'Company name')}><input value={info.name} onChange={set('name')} maxLength={120} required/></Field>
      <Field label={t('Alamat', 'Address')}><input value={info.address} onChange={set('address')} maxLength={240}/></Field>
      <Field label={t('Telepon', 'Phone')}><input value={info.phone} onChange={set('phone')} maxLength={40}/></Field>
      <Field label="Email"><input value={info.email} onChange={set('email')} maxLength={120}/></Field>
      <Field label="NPWP"><input value={info.tax_id} onChange={set('tax_id')} maxLength={40}/></Field>
    </div>
    <div><button className="primary" onClick={async () => {
      setError(''); setMessage('')
      try {
        unwrap(await supabase!.rpc('kas_company_profile', { target: company, company_name: info.name, company_address: info.address,
          company_phone: info.phone, company_email: info.email, company_tax_id: info.tax_id }))
        setMessage(t('Tersimpan.', 'Saved.')); onSaved()
      } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    }}>{t('Simpan', 'Save')}</button></div>
  </section>
}
