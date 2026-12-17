import { useContext, useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { supabase, today, unwrap, type Account } from './data'
import { cents, formatMoney } from './money'
import { ActionForm, DataTable, Field, Language, Notice, errorText, useT } from './ui'
import { AmountInput } from './AmountInput'

// Tahap 4b: dana kas kecil, rekonsiliasi bank, aset tetap dan penyusutan, utang jangka panjang.
export type FinanceSection = 'pettycash' | 'bankrec' | 'assets' | 'longterm'
const get = (form: FormData, key: string) => String(form.get(key) ?? '').trim()
const amountPattern = /^[0-9]{1,18}([.,][0-9]{1,2})?$/
const signedPattern = /^-?[0-9]{1,18}([.,][0-9]{1,2})?$/
const toAmount = (text: string) => (text || '0').trim().replace(',', '.')
function useMoney() {
  const language = useContext(Language)
  return (value: bigint) => formatMoney(value, language)
}
function useAccounts(company: string) {
  const [accounts, setAccounts] = useState<Account[]>([])
  useEffect(() => {
    let live = true
    void supabase!.from('chart_of_accounts').select('code,name,name_en,kind,is_header,is_active,normal_balance').eq('company_id', company).order('code')
      .then(r => { if (live && !r.error) setAccounts((r.data ?? []) as Account[]) })
    return () => { live = false }
  }, [company])
  return accounts.filter(a => !a.is_header && a.is_active !== false)
}
function AccountSelect({ name, accounts, filter, defaultValue }: { name: string; accounts: Account[]; filter: (a: Account) => boolean; defaultValue?: string }) {
  const t = useT()
  const list = accounts.filter(filter)
  return <select name={name} required defaultValue={list.some(a => a.code === defaultValue) ? defaultValue : list[0]?.code}>
    {list.map(a => <option key={a.code} value={a.code}>{a.code} · {t(a.name, a.name_en)}</option>)}</select>
}

export function Finance({ company, section, canPost }: { company: string; section: FinanceSection; canPost: boolean }) {
  if (section === 'pettycash') return <PettyCash company={company} canPost={canPost}/>
  if (section === 'bankrec') return <BankReconciliation company={company} canPost={canPost}/>
  if (section === 'assets') return <FixedAssets company={company} canPost={canPost}/>
  return <LongTerm/>
}

// ------------------------------------------------------------------ Dana kas kecil (imprest)
type Voucher = { id: string; voucher_date: string; voucher_no: string; memo: string; account_code: string; amount: string; replenished_entry: string | null }
function PettyCash({ company, canPost }: { company: string; canPost: boolean }) {
  const db = supabase!
  const t = useT()
  const money = useMoney()
  const accounts = useAccounts(company)
  const [vouchers, setVouchers] = useState<Voucher[]>([])
  const [status, setStatus] = useState({ fund: '0', spent: '0', on_hand: '0' })
  const [version, setVersion] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [list, state] = await Promise.all([
          db.from('petty_cash_vouchers').select('id,voucher_date,voucher_no,memo,account_code,amount::text,replenished_entry').eq('company_id', company)
            .order('voucher_date').order('created_at'),
          db.rpc('kas_petty_status', { target: company, through_date: '9999-12-31' }),
        ])
        if (!live) return
        setVouchers(unwrap(list) as Voucher[]); setStatus((unwrap(state) as typeof status[])[0] ?? status); setError('')
      } catch (e) { if (live) setError(e instanceof Error ? e.message : String(e)) }
    })()
    return () => { live = false }
  }, [db, company, version]) // eslint-disable-line react-hooks/exhaustive-deps
  const open = vouchers.filter(v => !v.replenished_entry)
  const done = vouchers.filter(v => v.replenished_entry)
  const nameOf = (code: string) => { const a = accounts.find(x => x.code === code); return a ? `${code} ${t(a.name, a.name_en)}` : code }
  return <section className="panel stack">
    {error && <Notice error>{errorText(t, error)}</Notice>}
    <div className="metrics">
      <div><span>{t('Dana kas kecil (saldo 1-1110)', 'Petty cash fund (1-1110 balance)')}</span><strong>{money(cents(status.fund))}</strong></div>
      <div><span>{t('Sudah dikeluarkan, belum diganti', 'Spent, not yet replenished')}</span><strong>{money(cents(status.spent))}</strong></div>
      <div><span>{t('Sisa uang di kas kecil', 'Cash left in the box')}</span><strong>{money(cents(status.on_hand))}</strong></div>
    </div>
    <p className="muted">{t('Sistem dana tetap (imprest): bentuk dana dengan jurnal Kas Kecil (D) / Kas atau Bank (K). Setiap pengeluaran dicatat sebagai bukti kas keluar; saat pengisian kembali, KAS membuat jurnal beban (D) / Kas atau Bank (K) sehingga saldo Kas Kecil tetap.',
      'Imprest system: set up the fund with Petty Cash (Dr) / Cash or Bank (Cr). Record each payment as a voucher; on replenishment KAS posts Expenses (Dr) / Cash or Bank (Cr), so the Petty Cash balance stays fixed.')}</p>
    <h2>{t('Bukti kas keluar belum diganti', 'Vouchers not yet replenished')}</h2>
    <DataTable headers={[t('Tanggal', 'Date'), t('No. bukti', 'Voucher no.'), t('Keperluan', 'Purpose'), t('Akun', 'Account'), t('Jumlah', 'Amount'), '']} rows={[
      ...open.map(v => ({ key: v.id, cells: [v.voucher_date, v.voucher_no, v.memo, nameOf(v.account_code), money(cents(v.amount)),
        canPost ? <button className="icon-button" aria-label={t('Hapus', 'Delete')} onClick={async () => {
          try { unwrap(await db.rpc('kas_petty_delete', { target: company, voucher: v.id })); setVersion(x => x + 1) } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
        }}><Trash2 size={16}/></button> : ''] })),
      ...(open.length ? [{ key: 'total', cells: ['', '', '', <strong>{t('Jumlah', 'Total')}</strong>, <strong>{money(open.reduce((s, v) => s + cents(v.amount), 0n))}</strong>, ''] }] : []),
    ]}/>
    {canPost && <details><summary>{t('Catat bukti kas keluar', 'Record a petty cash voucher')}</summary>
      <ActionForm label={t('Simpan bukti', 'Save voucher')} onSubmit={async form => {
        const value = get(form, 'amount')
        if (!amountPattern.test(value)) throw new Error(t('Jumlah tidak valid.', 'Invalid amount.'))
        unwrap(await db.rpc('kas_petty_add', { target: company, on_date: get(form, 'date'), voucher: get(form, 'no'), note: get(form, 'memo'),
          account: get(form, 'account'), value: toAmount(value) }))
        setVersion(x => x + 1)
      }}><div className="fields">
        <Field label={t('Tanggal', 'Date')}><input name="date" type="date" required defaultValue={today()}/></Field>
        <Field label={t('No. bukti', 'Voucher no.')}><input name="no" maxLength={20} placeholder="BKK-01"/></Field>
        <Field label={t('Keperluan', 'Purpose')}><input name="memo" required maxLength={240}/></Field>
        <Field label={t('Akun beban', 'Expense account')}><AccountSelect name="account" accounts={accounts} filter={a => !a.code.startsWith('1-11') && !a.code.startsWith('1-12')} defaultValue="6-1300"/></Field>
        <Field label={t('Jumlah', 'Amount')}><AmountInput name="amount" required/></Field>
      </div></ActionForm></details>}
    {canPost && open.length > 0 && <details open><summary>{t('Pengisian kembali kas kecil', 'Replenish petty cash')}</summary>
      <ActionForm label={t('Posting jurnal pengisian kembali', 'Post replenishment journal')} onSubmit={async form => {
        unwrap(await db.rpc('kas_petty_replenish', { target: company, on_date: get(form, 'date'), cash_account: get(form, 'cash') }))
        setVersion(x => x + 1)
      }}><div className="fields">
        <Field label={t('Tanggal', 'Date')}><input name="date" type="date" required defaultValue={today()}/></Field>
        <Field label={t('Dibayar dari', 'Paid from')}><select name="cash"><option value="1-1100">1-1100 Kas</option><option value="1-1200">1-1200 Bank</option></select></Field>
      </div></ActionForm></details>}
    {done.length > 0 && <details><summary>{t('Bukti yang sudah diganti', 'Replenished vouchers')} ({done.length})</summary>
      <DataTable headers={[t('Tanggal', 'Date'), t('No. bukti', 'Voucher no.'), t('Keperluan', 'Purpose'), t('Akun', 'Account'), t('Jumlah', 'Amount')]}
        rows={done.map(v => ({ key: v.id, cells: [v.voucher_date, v.voucher_no, v.memo, nameOf(v.account_code), money(cents(v.amount))] }))}/></details>}
  </section>
}

// ------------------------------------------------------------------ Rekonsiliasi bank
type Item = { key: string; memo: string; amount: string }
const newItem = (): Item => ({ key: crypto.randomUUID(), memo: '', amount: '' })
function ItemList({ title, items, setItems }: { title: string; items: Item[]; setItems: (f: (x: Item[]) => Item[]) => void }) {
  const t = useT()
  return <div className="stack recon-list">
    <strong>{title}</strong>
    {items.map(item => <div key={item.key} className="recon-row">
      <input aria-label={t('Keterangan', 'Description')} placeholder={t('Keterangan', 'Description')} value={item.memo}
        onChange={e => setItems(list => list.map(x => x.key === item.key ? { ...x, memo: e.target.value } : x))}/>
      <AmountInput aria-label={t('Jumlah', 'Amount')} placeholder="0" signed value={item.amount}
        onChange={v => setItems(list => list.map(x => x.key === item.key ? { ...x, amount: v } : x))}/>
      <button className="icon-button" type="button" aria-label={t('Hapus', 'Remove')} onClick={() => setItems(list => list.filter(x => x.key !== item.key))}><Trash2 size={15}/></button>
    </div>)}
    <div><button type="button" className="link-button" onClick={() => setItems(list => [...list, newItem()])}><Plus size={14}/> {t('Tambah baris', 'Add line')}</button></div>
  </div>
}
const sumOf = (items: Item[]) => items.reduce((s, i) => s + (signedPattern.test(i.amount.trim()) ? cents(toAmount(i.amount)) : 0n), 0n)
function BankReconciliation({ company, canPost }: { company: string; canPost: boolean }) {
  const db = supabase!
  const t = useT()
  const money = useMoney()
  const [date, setDate] = useState(today)
  const [statement, setStatement] = useState('')
  const [book, setBook] = useState<bigint | null>(null)
  const [transit, setTransit] = useState<Item[]>([newItem()])
  const [outstanding, setOutstanding] = useState<Item[]>([newItem()])
  const [bankErrors, setBankErrors] = useState<Item[]>([])
  const [collections, setCollections] = useState<Item[]>([])
  const [interest, setInterest] = useState<Item[]>([])
  const [charges, setCharges] = useState<Item[]>([newItem()])
  const [nsf, setNsf] = useState<Item[]>([])
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void db.rpc('kas_account_balance', { target: company, account: '1-1200', through_date: date })
      .then(r => { if (live && !r.error) setBook(cents(r.data as string)) })
    return () => { live = false }
  }, [db, company, date])
  const bank = amountPattern.test(statement) ? cents(toAmount(statement)) : 0n
  const bankAdjusted = bank + sumOf(transit) - sumOf(outstanding) + sumOf(bankErrors)
  const bookAdjusted = (book ?? 0n) + sumOf(collections) + sumOf(interest) - sumOf(charges) - sumOf(nsf)
  const balanced = bankAdjusted === bookAdjusted
  const rows = (items: Item[], sign: string) => items.filter(i => signedPattern.test(i.amount.trim()) && cents(toAmount(i.amount)) !== 0n)
    .map(i => <tr key={i.key}><td className="indent">{i.memo || '—'}</td><td className="num">{sign}{money(cents(toAmount(i.amount)))}</td></tr>)
  const journals = [
    ...collections.map(i => ['1-1200', '1-1300', i] as const), ...interest.map(i => ['1-1200', '8-1000', i] as const),
    ...charges.map(i => ['9-1000', '1-1200', i] as const), ...nsf.map(i => ['1-1300', '1-1200', i] as const),
  ].filter(([, , i]) => amountPattern.test(i.amount) && cents(toAmount(i.amount)) > 0n)
  return <section className="panel stack">
    <p className="muted">{t('Rekonsiliasi bank bentuk skontro: sisi kiri saldo menurut rekening koran, sisi kanan saldo menurut buku (akun 1-1200 Bank). Saldo buku diambil otomatis dari jurnal sampai tanggal rekonsiliasi.',
      'Two-column bank reconciliation: left side per bank statement, right side per books (account 1-1200 Bank). The book balance is read from your journals up to the reconciliation date.')}</p>
    <div className="fields">
      <Field label={t('Tanggal rekonsiliasi', 'Reconciliation date')}><input type="date" value={date} onChange={e => setDate(e.target.value)}/></Field>
      <Field label={t('Saldo menurut rekening koran', 'Balance per bank statement')}><AmountInput value={statement} onChange={setStatement} placeholder="0"/></Field>
      <Field label={t('Saldo menurut buku (1-1200)', 'Balance per books (1-1200)')}><input readOnly value={book === null ? '…' : money(book)}/></Field>
    </div>
    <div className="recon-grid">
      <div className="stack">
        <h2>{t('Penyesuaian saldo bank', 'Bank side adjustments')}</h2>
        <ItemList title={t('(+) Setoran dalam perjalanan', '(+) Deposits in transit')} items={transit} setItems={setTransit}/>
        <ItemList title={t('(−) Cek yang masih beredar', '(−) Outstanding cheques')} items={outstanding} setItems={setOutstanding}/>
        <ItemList title={t('(±) Kesalahan bank (isi negatif dengan tanda -)', '(±) Bank errors (use - for negative)')} items={bankErrors} setItems={setBankErrors}/>
      </div>
      <div className="stack">
        <h2>{t('Penyesuaian saldo buku', 'Book side adjustments')}</h2>
        <ItemList title={t('(+) Nota kredit / inkaso piutang oleh bank', '(+) Collections by the bank')} items={collections} setItems={setCollections}/>
        <ItemList title={t('(+) Jasa giro / pendapatan bunga', '(+) Interest earned')} items={interest} setItems={setInterest}/>
        <ItemList title={t('(−) Biaya administrasi bank', '(−) Bank charges')} items={charges} setItems={setCharges}/>
        <ItemList title={t('(−) Cek kosong (NSF) dari pelanggan', '(−) NSF cheques from customers')} items={nsf} setItems={setNsf}/>
      </div>
    </div>
    <div className="recon-grid">
      <table className="statement"><tbody>
        <tr><td>{t('Saldo per rekening koran', 'Balance per bank')}</td><td className="num">{money(bank)}</td></tr>
        {rows(transit, '+ ')}{rows(outstanding, '− ')}{rows(bankErrors, '± ')}
        <tr className="grand"><td>{t('Saldo bank disesuaikan', 'Adjusted bank balance')}</td><td className="num">{money(bankAdjusted)}</td></tr>
      </tbody></table>
      <table className="statement"><tbody>
        <tr><td>{t('Saldo per buku', 'Balance per books')}</td><td className="num">{money(book ?? 0n)}</td></tr>
        {rows(collections, '+ ')}{rows(interest, '+ ')}{rows(charges, '− ')}{rows(nsf, '− ')}
        <tr className="grand"><td>{t('Saldo buku disesuaikan', 'Adjusted book balance')}</td><td className="num">{money(bookAdjusted)}</td></tr>
      </tbody></table>
    </div>
    {statement && <Notice error={!balanced}>{balanced ? t('Seimbang: saldo bank dan saldo buku setelah disesuaikan sama.', 'Balanced: adjusted bank and book balances agree.')
      : t(`Belum seimbang, selisih ${money(bankAdjusted - bookAdjusted)}. Periksa kembali transaksi di rekening koran dan buku.`, `Not balanced, difference ${money(bankAdjusted - bookAdjusted)}. Check the statement and the books again.`)}</Notice>}
    {error && <Notice error>{errorText(t, error)}</Notice>}
    {message && <Notice>{message}</Notice>}
    {journals.length > 0 && <section className="stack">
      <h2>{t('Jurnal penyesuaian dari rekonsiliasi', 'Journals from the reconciliation')}</h2>
      <DataTable headers={[t('Keterangan', 'Description'), t('Debit', 'Debit'), t('Kredit', 'Credit'), t('Jumlah', 'Amount')]}
        rows={journals.map(([dr, cr, i]) => ({ key: i.key, cells: [i.memo || '—', dr, cr, money(cents(toAmount(i.amount)))] }))}/>
      {canPost && <div><button className="primary" disabled={!balanced} onClick={async () => {
        setError(''); setMessage('')
        try {
          for (const [dr, cr, i] of journals) {
            const value = toAmount(i.amount)
            unwrap(await db.rpc('kas_post_entry', { target: company, request_id: crypto.randomUUID(), booked_on: date,
              description: (i.memo || t('Penyesuaian rekonsiliasi bank', 'Bank reconciliation adjustment')).slice(0, 240),
              items: [{ account_code: dr, debit: value, credit: '0' }, { account_code: cr, debit: '0', credit: value }], entry_kind: 'general' }))
          }
          setCollections([]); setInterest([]); setCharges([]); setNsf([])
          setMessage(t(`${journals.length} jurnal diposting. Saldo buku sudah diperbarui.`, `${journals.length} journals posted. The book balance is updated.`))
          setBook(cents(unwrap(await db.rpc('kas_account_balance', { target: company, account: '1-1200', through_date: date })) as string))
        } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
      }}>{t('Posting jurnal penyesuaian', 'Post adjusting journals')}</button></div>}
      <p className="muted">{t('Hanya penyesuaian sisi buku yang dijurnal. Kesalahan pencatatan oleh perusahaan dikoreksi lewat menu Jurnal.',
        'Only book-side items are journalised. Company recording errors are corrected in the Journal menu.')}</p>
    </section>}
  </section>
}

// ------------------------------------------------------------------ Aset tetap
type Asset = { id: string; code: string; name: string; acquired_on: string; cost: string; residual: string; life_years: number; method: string
  asset_account: string; accum_account: string; expense_account: string; opening_year: number | null; opening_accum: string }
type ScheduleRow = { year: number; amount: string; accumulated: string; book_value: string; entry_id: string | null; opening?: boolean }
type Candidate = { entry_id: string; line_no: number; entry_date: string; memo: string; kind: string; account_code: string; account_name: string; amount: string }
type YearRow = { year: number; total: string; posted: string; pending: string; pending_assets: number }
const methodNames: Record<string, [string, string]> = {
  straight_line: ['Garis lurus', 'Straight line'], declining: ['Saldo menurun ganda', 'Double declining'], sum_years: ['Jumlah angka tahun', 'Sum of years'],
}
function FixedAssets({ company, canPost }: { company: string; canPost: boolean }) {
  const db = supabase!
  const t = useT()
  const money = useMoney()
  const accounts = useAccounts(company)
  const [assets, setAssets] = useState<Asset[]>([])
  const [selected, setSelected] = useState('')
  const [schedule, setSchedule] = useState<ScheduleRow[]>([])
  const [years, setYears] = useState<YearRow[]>([])
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [source, setSource] = useState<Candidate | null>(null)
  const [version, setVersion] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void db.from('fixed_assets').select('id,code,name,acquired_on,cost::text,residual::text,life_years,method,asset_account,accum_account,expense_account,opening_year,opening_accum::text')
      .eq('company_id', company).order('code').then(r => {
        if (!live) return
        if (r.error) { setError(r.error.message); return }
        const list = (r.data ?? []) as Asset[]
        setAssets(list); setSelected(s => list.some(a => a.id === s) ? s : list[0]?.id ?? '')
      })
    return () => { live = false }
  }, [db, company, version])
  useEffect(() => {
    if (!selected) { setSchedule([]); return }
    let live = true
    void db.rpc('kas_asset_schedule', { target: company, asset: selected }).then(r => { if (live && !r.error) setSchedule((r.data ?? []) as ScheduleRow[]) })
    return () => { live = false }
  }, [db, company, selected, version])
  useEffect(() => {
    let live = true
    void db.rpc('kas_asset_years', { target: company }).then(r => { if (live && !r.error) setYears((r.data ?? []) as YearRow[]) })
    void db.rpc('kas_asset_candidates', { target: company }).then(r => { if (live && !r.error) setCandidates((r.data ?? []) as Candidate[]) })
    return () => { live = false }
  }, [db, company, version])
  const asset = assets.find(a => a.id === selected)
  const posted = schedule.some(s => s.entry_id)
  const saveOpening = async (target: string, form: FormData) => {
    const year = get(form, 'opening_year'), accum = get(form, 'opening_accum')
    if (!year) return
    if (accum && !amountPattern.test(accum)) throw new Error(t('Nominal tidak valid.', 'Invalid amount.'))
    unwrap(await db.rpc('kas_asset_opening', { target: company, asset: target, through_year: Number(year), accum: accum ? toAmount(accum) : null }))
  }
  const openingFields = (from?: Asset) => <>
    <Field label={t('Sudah disusutkan sampai tahun', 'Already depreciated through year')}>
      <input name="opening_year" type="number" min={1900} max={9999} placeholder={t('kosongkan bila aset baru', 'blank for a new asset')} defaultValue={from?.opening_year ?? ''}/></Field>
    <Field label={t('Akumulasi penyusutan s.d. 31 Desember tahun itu', 'Accumulated depreciation to December 31 of that year')}>
      <AmountInput name="opening_accum" placeholder={t('kosongkan = hitung otomatis', 'blank = calculate')} defaultValue={from?.opening_year ? from.opening_accum : undefined}/></Field>
  </>
  const act = async (call: () => PromiseLike<{ error: { message: string } | null }>) => {
    setError('')
    const r = await call()
    if (r.error) setError(r.error.message); else setVersion(v => v + 1)
  }
  const nextCode = () => {
    const used = new Set(assets.map(a => a.code))
    for (let i = assets.length + 1; ; i++) { const code = `AT-${String(i).padStart(2, '0')}`; if (!used.has(code)) return code }
  }
  return <section className="panel stack">
    {error && <Notice error>{errorText(t, error)}</Notice>}
    {canPost && candidates.length > 0 && <section className="stack">
      <h2>{t('Aset baru dari jurnal', 'New assets from the journal')}</h2>
      <p className="muted">{t('Jurnal berikut mendebit akun aset tetap tetapi asetnya belum terdaftar. Klik Daftarkan: tanggal, harga perolehan dan akun terisi dari jurnal, tinggal isi umur, nilai sisa dan metode. Klik Abaikan untuk aset yang tidak disusutkan, misalnya tanah.',
        'These entries debit a fixed asset account but the asset is not registered yet. Click Register: date, cost and account come from the journal; fill in life, residual and method. Click Ignore for assets that are not depreciated, such as land.')}</p>
      <DataTable headers={[t('Tanggal', 'Date'), t('Keterangan', 'Memo'), t('Akun', 'Account'), t('Nominal', 'Amount'), '']}
        rows={candidates.map(c => ({ key: `${c.entry_id}-${c.line_no}`, cells: [c.entry_date, c.kind === 'opening' ? `${c.memo} (${t('saldo awal', 'opening')})` : c.memo,
          `${c.account_code} · ${c.account_name}`, money(cents(c.amount)),
          <span className="row-actions">
            <button className="link-button" onClick={() => { setSource(c); setTimeout(() => document.getElementById('asset-form')?.scrollIntoView({ behavior: 'smooth' }), 0) }}>{t('Daftarkan', 'Register')}</button>
            <button className="link-button" onClick={() => void act(() => db.rpc('kas_asset_skip', { target: company, entry: c.entry_id, line: c.line_no, skip: true }))}>{t('Abaikan', 'Ignore')}</button>
          </span>] }))}/>
    </section>}
    <DataTable headers={[t('Kode', 'Code'), t('Aset', 'Asset'), t('Tgl perolehan', 'Acquired'), t('Harga perolehan', 'Cost'), t('Umur', 'Life'), t('Metode', 'Method'), '']}
      rows={assets.map(a => ({ key: a.id, cells: [a.code, a.name, a.acquired_on, money(cents(a.cost)), `${a.life_years} ${t('th', 'yr')}`, t(...methodNames[a.method]),
        <button className="link-button" onClick={() => setSelected(a.id)}>{t('Jadwal penyusutan', 'Depreciation schedule')}</button>] }))}/>
    {years.length > 0 && <section className="stack">
      <h2>{t('Penyusutan semua aset per tahun', 'Depreciation of all assets by year')}</h2>
      <p className="muted">{t('Beban penyusutan dihitung otomatis dari jadwal tiap aset. Klik "Posting semua" untuk membukukan penyusutan semua aset tahun itu sekaligus dalam satu jurnal penyesuaian 31 Desember.',
        'Depreciation is calculated from each asset\'s schedule. Click "Post all" to book every asset\'s depreciation for that year in one December 31 adjusting entry.')}</p>
      <DataTable headers={[t('Tahun', 'Year'), t('Total beban penyusutan', 'Total depreciation'), t('Sudah diposting', 'Posted'), t('Belum diposting', 'Not posted'), t('Jurnal', 'Journal')]}
        rows={years.map(y => ({ key: String(y.year), cells: [y.year, money(cents(y.total)), money(cents(y.posted)), money(cents(y.pending)),
          y.pending_assets === 0 ? <span className="badge good">{t('Sudah diposting', 'Posted')}</span>
            : canPost ? <button className="link-button" onClick={() => {
              if (window.confirm(t(`Posting penyusutan ${y.pending_assets} aset untuk tahun ${y.year} sebesar ${money(cents(y.pending))} sebagai jurnal penyesuaian 31 Desember ${y.year}?`,
                `Post ${money(cents(y.pending))} of depreciation for ${y.pending_assets} asset(s) as the December 31, ${y.year} adjusting entry?`)))
                void act(() => db.rpc('kas_asset_depreciate_year', { target: company, fiscal_year: y.year }))
            }}>{t(`Posting semua (${y.pending_assets} aset)`, `Post all (${y.pending_assets})`)}</button> : '—'] }))}/>
    </section>}
    {asset && <section className="stack">
      <h2>{t('Jadwal penyusutan', 'Depreciation schedule')} · {asset.code} {asset.name}</h2>
      <p className="muted">{t(`Harga perolehan ${money(cents(asset.cost))}, nilai sisa ${money(cents(asset.residual))}, umur ${asset.life_years} tahun, metode ${methodNames[asset.method][0].toLowerCase()}. Tahun pertama dihitung sejak bulan perolehan.`,
        `Cost ${money(cents(asset.cost))}, residual ${money(cents(asset.residual))}, ${asset.life_years}-year life, ${methodNames[asset.method][1].toLowerCase()}. The first year counts from the month acquired.`)}</p>
      <DataTable headers={[t('Tahun', 'Year'), t('Beban penyusutan', 'Depreciation'), t('Akumulasi', 'Accumulated'), t('Nilai buku', 'Book value'), t('Jurnal', 'Journal')]}
        rows={schedule.map(s => ({ key: String(s.year), cells: [s.opening ? t(`s.d. ${s.year}`, `to ${s.year}`) : s.year, money(cents(s.amount)), money(cents(s.accumulated)), money(cents(s.book_value)),
          s.opening ? <span className="badge">{t('Saldo awal (sebelum KAS)', 'Opening balance (before KAS)')}</span>
          : s.entry_id ? <span className="badge good">{t('Sudah diposting', 'Posted')}</span>
            : canPost ? <button className="link-button" onClick={() => {
              if (window.confirm(t(`Posting jurnal penyesuaian 31 Desember ${s.year}: ${asset.expense_account} (D) / ${asset.accum_account} (K) ${money(cents(s.amount))}?`,
                `Post the December 31, ${s.year} adjusting entry: ${asset.expense_account} (Dr) / ${asset.accum_account} (Cr) ${money(cents(s.amount))}?`)))
                void act(() => db.rpc('kas_asset_depreciate', { target: company, asset: asset.id, fiscal_year: s.year }))
            }}>{t('Posting penyusutan', 'Post depreciation')}</button> : '—'] }))}/>
      <p className="muted">{t('Tahun buku harus sudah dibuka (menu Periode) sebelum penyusutan tahun itu diposting. Pencatatan perolehan aset dilakukan lewat menu Jurnal.',
        'The fiscal year must be open (Periods menu) before posting its depreciation. Record the acquisition itself in the Journal menu.')}</p>
      {asset.opening_year && <p className="muted">{t(`Akumulasi penyusutan sampai 31 Desember ${asset.opening_year} (${money(cents(asset.opening_accum))}) dianggap sudah ada sebelum dicatat di KAS. Saldo awal akun ${asset.accum_account} tetap dicatat sendiri lewat jurnal saldo awal.`,
        `Depreciation accumulated to December 31, ${asset.opening_year} (${money(cents(asset.opening_accum))}) existed before KAS. Record the opening balance of ${asset.accum_account} yourself with an opening entry.`)}</p>}
      {canPost && !posted && <details><summary>{t('Aset lama? Isi akumulasi penyusutan awal', 'Older asset? Enter opening accumulated depreciation')}</summary>
        <ActionForm label={t('Simpan saldo awal', 'Save opening balance')} onSubmit={async form => {
          if (!get(form, 'opening_year')) unwrap(await db.rpc('kas_asset_opening', { target: company, asset: asset.id, through_year: null, accum: null }))
          else await saveOpening(asset.id, form)
          setVersion(v => v + 1)
        }}><p className="muted">{t('Isi tahun terakhir yang sudah disusutkan sebelum aset dicatat di KAS. Bila akumulasinya dikosongkan, KAS memakai akumulasi menurut jadwal. Sisa nilai dibagi ke tahun-tahun berikutnya. Kosongkan tahun untuk menghapus saldo awal.',
          'Enter the last year depreciated before the asset was recorded in KAS. Leave the amount blank to use the scheduled amount. The remaining value is spread over later years. Clear the year to remove the opening balance.')}</p>
          <div className="fields" key={asset.id}>{openingFields(asset)}</div></ActionForm></details>}
      {canPost && !posted && <div><button className="secondary" onClick={() => {
        if (window.confirm(t('Hapus aset ini?', 'Delete this asset?'))) void act(() => db.rpc('kas_asset_delete', { target: company, asset: asset.id }))
      }}><Trash2 size={15}/> {t('Hapus aset', 'Delete asset')}</button></div>}
    </section>}
    {canPost && <details id="asset-form" open={!assets.length || !!source} key={source ? `${source.entry_id}-${source.line_no}` : 'new'}>
      <summary>{source ? t(`Daftarkan aset dari jurnal ${source.entry_date}`, `Register the asset from the ${source.entry_date} entry`) : t('Tambah aset tetap', 'Add a fixed asset')}</summary>
      {source && <p className="muted">{t(`Dari jurnal "${source.memo}" (${money(cents(source.amount))}).`, `From the entry "${source.memo}" (${money(cents(source.amount))}).`)}
        {' '}<button className="link-button" type="button" onClick={() => setSource(null)}>{t('Batal', 'Cancel')}</button></p>}
      <ActionForm label={t('Simpan aset', 'Save asset')} onSubmit={async form => {
        const cost = get(form, 'cost'), residual = get(form, 'residual') || '0'
        if (!amountPattern.test(cost) || !amountPattern.test(residual)) throw new Error(t('Nominal tidak valid.', 'Invalid amount.'))
        const id = unwrap(await db.rpc('kas_asset_save', { target: company, asset_code: get(form, 'code'), asset_name: get(form, 'name'), acquired: get(form, 'date'),
          asset_cost: toAmount(cost), asset_residual: toAmount(residual), life: Number(get(form, 'life')), asset_method: get(form, 'method'),
          asset_acct: get(form, 'asset'), accum_acct: get(form, 'accum'), expense_acct: get(form, 'expense') })) as string
        try {
          if (source) unwrap(await db.rpc('kas_asset_link', { target: company, asset: id, entry: source.entry_id, line: source.line_no }))
          await saveOpening(id, form)
        } finally { setSource(null); setSelected(id); setVersion(v => v + 1) }
      }}><div className="fields">
        <Field label={t('Kode', 'Code')}><input name="code" required maxLength={20} pattern="[A-Za-z0-9._\-]{1,20}" placeholder="AT-01" defaultValue={source ? nextCode() : undefined}/></Field>
        <Field label={t('Nama aset', 'Asset name')}><input name="name" required maxLength={120} placeholder={t('Mesin cuci', 'Washing machine')} defaultValue={source?.memo.slice(0, 120)}/></Field>
        <Field label={t('Tanggal perolehan', 'Acquisition date')}><input name="date" type="date" required defaultValue={source?.entry_date ?? today()}/></Field>
        <Field label={t('Harga perolehan', 'Cost')}><AmountInput name="cost" required defaultValue={source?.amount}/></Field>
        <Field label={t('Nilai sisa', 'Residual value')}><AmountInput name="residual" placeholder="0"/></Field>
        <Field label={t('Umur ekonomis (tahun)', 'Useful life (years)')}><input name="life" type="number" min={1} max={50} required defaultValue={4}/></Field>
        <Field label={t('Metode', 'Method')}><select name="method">{Object.keys(methodNames).map(k => <option key={k} value={k}>{t(...methodNames[k])}</option>)}</select></Field>
        <Field label={t('Akun aset', 'Asset account')}><AccountSelect name="asset" accounts={accounts} filter={a => a.code.startsWith('1-2') && a.normal_balance !== 'credit'} defaultValue={source?.account_code ?? '1-2100'}/></Field>
        <Field label={t('Akun akumulasi penyusutan', 'Accumulated depreciation account')}><AccountSelect name="accum" accounts={accounts} filter={a => a.code.startsWith('1-2') && a.normal_balance === 'credit'} defaultValue="1-2110"/></Field>
        <Field label={t('Akun beban penyusutan', 'Depreciation expense account')}><AccountSelect name="expense" accounts={accounts} filter={a => a.kind === 'expense'} defaultValue="6-1400"/></Field>
        {openingFields()}
      </div></ActionForm></details>}
  </section>
}

// ------------------------------------------------------------------ Utang jangka panjang
type Row = { period: number; cash: number; interest: number; amortization: number; balance: number }
const round2 = (x: number) => Math.round(x * 100) / 100
const numberOf = (text: string) => { const v = Number(toAmount(text)); return Number.isFinite(v) ? v : 0 }
function LongTerm() {
  const t = useT()
  const money = useMoney()
  const show = (x: number) => money(BigInt(Math.round(x * 100)))
  const [kind, setKind] = useState<'bond' | 'loan'>('bond')
  const [face, setFace] = useState('100000000'), [price, setPrice] = useState('95'), [coupon, setCoupon] = useState('10'), [effective, setEffective] = useState('12')
  const [years, setYears] = useState('5'), [perYear, setPerYear] = useState('2')
  const [principal, setPrincipal] = useState('60000000'), [rate, setRate] = useState('12'), [months, setMonths] = useState('12'), [loanMethod, setLoanMethod] = useState<'annuity' | 'declining' | 'flat'>('annuity')
  let rows: Row[] = [], start = 0, summary = ''
  if (kind === 'bond') {
    const f = numberOf(face), n = Math.max(1, Math.min(120, Math.round(numberOf(years) * numberOf(perYear)))), k = Math.max(1, numberOf(perYear))
    start = round2(f * numberOf(price) / 100)
    let carrying = start
    for (let p = 1; p <= n; p++) {
      const cash = round2(f * numberOf(coupon) / 100 / k)
      let interest = round2(carrying * numberOf(effective) / 100 / k)
      if (p === n) interest = round2(cash + (f - carrying))
      const amortization = round2(interest - cash)
      carrying = round2(carrying + amortization)
      rows.push({ period: p, cash, interest, amortization, balance: carrying })
    }
    const diff = round2(f - start)
    summary = diff > 0 ? t(`Obligasi dijual di bawah nilai nominal: diskonto ${show(diff)}. Jurnal penerbitan: Kas (D) ${show(start)}, Diskonto Obligasi (D) ${show(diff)}, Utang Obligasi (K) ${show(f)}. Setiap pembayaran bunga: Beban Bunga (D) / Kas (K) dan Diskonto Obligasi (K) sebesar amortisasi.`,
      `Bonds issued below face value: discount ${show(diff)}. Issue entry: Cash (Dr) ${show(start)}, Discount on Bonds (Dr) ${show(diff)}, Bonds Payable (Cr) ${show(f)}. Each interest payment: Interest Expense (Dr) / Cash (Cr) and Discount on Bonds (Cr) for the amortization.`)
      : diff < 0 ? t(`Obligasi dijual di atas nilai nominal: premium ${show(-diff)}. Jurnal penerbitan: Kas (D) ${show(start)}, Utang Obligasi (K) ${show(f)}, Premium Obligasi (K) ${show(-diff)}. Setiap pembayaran bunga: Beban Bunga (D), Premium Obligasi (D) sebesar amortisasi, Kas (K).`,
        `Bonds issued above face value: premium ${show(-diff)}. Issue entry: Cash (Dr) ${show(start)}, Bonds Payable (Cr) ${show(f)}, Premium on Bonds (Cr) ${show(-diff)}. Each interest payment: Interest Expense (Dr), Premium on Bonds (Dr) for the amortization, Cash (Cr).`)
      : t('Obligasi dijual sebesar nilai nominal: tidak ada diskonto atau premium.', 'Bonds issued at face value: no discount or premium.')
  } else {
    const p0 = numberOf(principal), n = Math.max(1, Math.min(360, Math.round(numberOf(months)))), i = numberOf(rate) / 100 / 12
    start = p0
    let balance = p0
    const annuity = i ? round2(p0 * i / (1 - Math.pow(1 + i, -n))) : round2(p0 / n)
    for (let p = 1; p <= n; p++) {
      const interest = loanMethod === 'flat' ? round2(p0 * i) : round2(balance * i)
      let amortization = loanMethod === 'annuity' ? round2(annuity - interest) : round2(p0 / n)
      if (p === n) amortization = round2(balance)
      balance = round2(balance - amortization)
      rows.push({ period: p, cash: round2(interest + amortization), interest, amortization, balance })
    }
    summary = t('Setiap angsuran: Utang Bank (D) sebesar pokok, Beban Bunga (D) sebesar bunga, Kas/Bank (K) sebesar angsuran. Penerimaan pinjaman: Kas/Bank (D) / Utang Bank (K).',
      'Each instalment: Bank Loan (Dr) for principal, Interest Expense (Dr) for interest, Cash/Bank (Cr) for the payment. Receiving the loan: Cash/Bank (Dr) / Bank Loan (Cr).')
  }
  return <section className="panel stack">
    <div className="actions" role="tablist">
      <button className={kind === 'bond' ? 'primary' : 'secondary'} onClick={() => setKind('bond')}>{t('Utang obligasi (bunga efektif)', 'Bonds payable (effective interest)')}</button>
      <button className={kind === 'loan' ? 'primary' : 'secondary'} onClick={() => setKind('loan')}>{t('Utang bank (angsuran)', 'Bank loan (instalments)')}</button>
    </div>
    {kind === 'bond' ? <div className="fields">
      <Field label={t('Nilai nominal', 'Face value')}><AmountInput value={face} onChange={setFace}/></Field>
      <Field label={t('Kurs jual (%)', 'Issue price (%)')}><input value={price} onChange={e => setPrice(e.target.value)} inputMode="decimal"/></Field>
      <Field label={t('Bunga kupon per tahun (%)', 'Coupon rate per year (%)')}><input value={coupon} onChange={e => setCoupon(e.target.value)} inputMode="decimal"/></Field>
      <Field label={t('Bunga efektif per tahun (%)', 'Effective rate per year (%)')}><input value={effective} onChange={e => setEffective(e.target.value)} inputMode="decimal"/></Field>
      <Field label={t('Jangka waktu (tahun)', 'Term (years)')}><input value={years} onChange={e => setYears(e.target.value)} inputMode="numeric"/></Field>
      <Field label={t('Pembayaran bunga per tahun', 'Interest payments per year')}><select value={perYear} onChange={e => setPerYear(e.target.value)}><option value="1">1</option><option value="2">2</option><option value="4">4</option></select></Field>
    </div> : <div className="fields">
      <Field label={t('Pokok pinjaman', 'Principal')}><AmountInput value={principal} onChange={setPrincipal}/></Field>
      <Field label={t('Bunga per tahun (%)', 'Interest per year (%)')}><input value={rate} onChange={e => setRate(e.target.value)} inputMode="decimal"/></Field>
      <Field label={t('Jangka waktu (bulan)', 'Term (months)')}><input value={months} onChange={e => setMonths(e.target.value)} inputMode="numeric"/></Field>
      <Field label={t('Metode bunga', 'Interest method')}><select value={loanMethod} onChange={e => setLoanMethod(e.target.value as typeof loanMethod)}>
        <option value="annuity">{t('Anuitas (angsuran tetap)', 'Annuity (fixed payment)')}</option>
        <option value="declining">{t('Efektif / menurun', 'Declining balance')}</option>
        <option value="flat">{t('Flat', 'Flat')}</option></select></Field>
    </div>}
    <p>{summary}</p>
    <DataTable headers={kind === 'bond'
      ? [t('Periode', 'Period'), t('Bunga dibayar (kas)', 'Cash interest'), t('Beban bunga efektif', 'Interest expense'), t('Amortisasi', 'Amortization'), t('Nilai tercatat', 'Carrying amount')]
      : [t('Bulan', 'Month'), t('Angsuran', 'Payment'), t('Bunga', 'Interest'), t('Pokok', 'Principal'), t('Sisa pinjaman', 'Balance')]}
      rows={[{ key: 'start', cells: [0, '', '', '', show(start)] },
        ...rows.map(r => ({ key: String(r.period), cells: kind === 'bond' ? [r.period, show(r.cash), show(r.interest), show(r.amortization), show(r.balance)]
          : [r.period, show(r.cash), show(r.interest), show(r.amortization), show(r.balance)] })),
        { key: 'total', cells: [<strong>{t('Jumlah', 'Total')}</strong>, <strong>{show(rows.reduce((s, r) => s + r.cash, 0))}</strong>,
          <strong>{show(rows.reduce((s, r) => s + r.interest, 0))}</strong>, <strong>{show(rows.reduce((s, r) => s + r.amortization, 0))}</strong>, ''] }]}/>
    <p className="muted">{t('Kalkulator ini membantu menyusun tabel amortisasi; jurnalnya dicatat siswa sendiri di menu Jurnal.',
      'This calculator builds the amortization table; students record the journals themselves in the Journal menu.')}</p>
  </section>
}
