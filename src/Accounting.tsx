import { useContext, useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { supabase, today, unwrap, type Account, type Audit, type Entry, type LedgerLine, type Period, type Trial } from './data'
import { cents, formatMoney } from './money'
import { ActionForm, DataTable, Field, Language, Notice, useT } from './ui'

type Section = 'accounts' | 'journal' | 'ledger' | 'trial' | 'income' | 'balance' | 'periods' | 'audit'
type Props = { company: string; section: Section; canPost: boolean; canManage: boolean }
const kinds = [
  ['asset', 'Aset', 'Assets'], ['liability', 'Liabilitas', 'Liabilities'], ['equity', 'Ekuitas', 'Equity'],
  ['revenue', 'Pendapatan', 'Revenue'], ['expense', 'Beban', 'Expenses'],
] as const
const transactionKinds = [
  ['general', 'Jurnal umum', 'General journal'], ['opening', 'Saldo awal', 'Opening balance'], ['reversal', 'Jurnal pembalik', 'Reversal'],
] as const
const formText = (form: FormData, field: string) => String(form.get(field) ?? '').trim()

type PostedLine = { line_no: number; account_code: string; debit: string; credit: string }
async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, active: () => boolean): Promise<T[]> {
  const rows: T[] = []
  const size = 250
  while (active()) {
    const next = unwrap(await page(rows.length, rows.length + size - 1))
    rows.push(...next)
    if (next.length < size) break
  }
  return rows
}

type Line = { key: string; account_code: string; debit: string; credit: string }
const newLine = (): Line => ({ key: crypto.randomUUID(), account_code: '', debit: '', credit: '' })
const validAmount = /^[0-9]{1,18}([.,][0-9]{1,2})?$/
const normalizeAmount = (amount: string) => (amount || '0').replace(',', '.')

function JournalForm({ company, accounts, onChange }: { company: string; accounts: Account[]; onChange: () => void }) {
  const t = useT()
  const language = useContext(Language)
  const [lines, setLines] = useState(() => [newLine(), newLine()])
  const [request, setRequest] = useState(() => crypto.randomUUID())
  const [opening, setOpening] = useState(false)
  const total = (side: 'debit' | 'credit') => lines.reduce((sum, line) => (
    line[side] && validAmount.test(line[side]) ? sum + cents(normalizeAmount(line[side])) : sum
  ), 0n)
  const update = (key: string, field: 'account_code' | 'debit' | 'credit', value: string) => {
    setLines(current => current.map(line => line.key === key ? { ...line, [field]: value } : line))
  }
  return <ActionForm label={t('Posting jurnal', 'Post journal')} onSubmit={async form => {
    if (lines.some(line => !line.account_code || !validAmount.test(line.debit || '0') || !validAmount.test(line.credit || '0'))) {
      throw new Error(t('Pilih akun dan masukkan nominal dengan maksimal dua desimal.', 'Choose accounts and use at most two decimal places.'))
    }
    if (lines.some(line => (cents(normalizeAmount(line.debit)) === 0n) === (cents(normalizeAmount(line.credit)) === 0n))) {
      throw new Error(t('Isi debit atau kredit pada setiap baris.', 'Enter either a debit or a credit on each line.'))
    }
    if (total('debit') !== total('credit') || total('debit') === 0n) throw new Error('unbalanced')
    unwrap(await supabase!.rpc('kas_post', { target: company, request_id: request, booked_on: formText(form, 'date'),
      description: formText(form, 'memo'), items: lines.map(line => ({
        account_code: line.account_code, debit: normalizeAmount(line.debit), credit: normalizeAmount(line.credit),
      })), opening }))
    setLines([newLine(), newLine()])
    setRequest(crypto.randomUUID())
    onChange()
  }}>
    <div className="fields">
      <Field label={t('Jenis jurnal', 'Journal type')}><select value={String(opening)} onChange={e => setOpening(e.target.value === 'true')}>
        <option value="false">{t('Jurnal umum', 'General journal')}</option><option value="true">{t('Saldo awal', 'Opening balance')}</option></select></Field>
      <Field label={t('Tanggal', 'Date')}><input type="date" name="date" required defaultValue={today()}/></Field>
      <Field label={t('Keterangan', 'Description')}><input name="memo" maxLength={240} required/></Field>
    </div>
    {lines.map((line, index) => <div className="journal-line" key={line.key}>
      <Field label={t('Akun', 'Account') + ' ' + (index + 1)}><select required value={line.account_code} onChange={e => update(line.key, 'account_code', e.target.value)}>
        <option value="">{t('Pilih akun', 'Choose account')}</option>{accounts.map(a => <option key={a.code} value={a.code}>{a.code} · {t(a.name, a.name_en)}</option>)}</select></Field>
      <Field label={t('Debit', 'Debit')}><input inputMode="decimal" value={line.debit} onChange={e => update(line.key, 'debit', e.target.value)} placeholder="0"/></Field>
      <Field label={t('Kredit', 'Credit')}><input inputMode="decimal" value={line.credit} onChange={e => update(line.key, 'credit', e.target.value)} placeholder="0"/></Field>
      <button className="icon-button" type="button" disabled={lines.length <= 2} aria-label={t('Hapus baris', 'Remove line') + ' ' + (index + 1)}
        onClick={() => setLines(current => current.filter(item => item.key !== line.key))}><Trash2 size={17}/></button>
    </div>)}
    <div className="actions spread">
      <button type="button" className="secondary" disabled={lines.length >= 200} onClick={() => setLines(current => [...current, newLine()])}><Plus size={16}/>{t('Tambah baris', 'Add line')}</button>
      <span>{t('Total debit', 'Debit total')} <strong>{formatMoney(total('debit'), language)}</strong> · {t('Total kredit', 'Credit total')} <strong>{formatMoney(total('credit'), language)}</strong></span>
    </div>
  </ActionForm>
}

export function Accounting({ company, section, canPost, canManage }: Props) {
  const t = useT()
  const language = useContext(Language)
  const db = supabase!
  const [accounts, setAccounts] = useState<Account[]>([])
  const [entries, setEntries] = useState<Entry[]>([])
  const [periods, setPeriods] = useState<Period[]>([])
  const [audit, setAudit] = useState<Audit[]>([])
  const [trial, setTrial] = useState<Trial[]>([])
  const [ledger, setLedger] = useState<LedgerLine[]>([])
  const [account, setAccount] = useState('')
  const [through, setThrough] = useState(today)
  const [from, setFrom] = useState(() => today().slice(0, 4) + '-01-01')
  const [expanded, setExpanded] = useState('')
  const [postedLines, setPostedLines] = useState<PostedLine[]>([])
  const [lineError, setLineError] = useState('')
  const [reverse, setReverse] = useState<Entry | null>(null)
  const [reverseRequest, setReverseRequest] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [version, setVersion] = useState(0)
  const refresh = () => setVersion(value => value + 1)
  const money = (value: string | bigint) => formatMoney(typeof value === 'string' ? cents(value) : value, language)
  const dateFiltered = ['ledger', 'trial', 'income', 'balance'].includes(section)
  const startFiltered = section === 'ledger' || section === 'income'
  const validRange = Boolean(through && (!startFiltered || (from && from <= through)))
  useEffect(() => {
    let active = true
    async function fetchRows() {
      setError('')
      setLoading(true)
      try {
        if (['accounts', 'journal', 'ledger'].includes(section)) {
          const data = await allRows<Account>((start,end) => db.from('chart_of_accounts')
            .select('code,name,name_en,kind').eq('company_id', company).order('code').range(start,end), () => active)
          if (!active) return
          setAccounts(data)
          if (section === 'ledger' && !account && data.length) setAccount(data[0].code)
        }
        if (section === 'journal') {
          const data = unwrap(await db.from('journal_entries').select('id,entry_date,memo,kind,reverses').eq('company_id', company).order('entry_date', { ascending: false }).order('created_at', { ascending: false }).limit(100))
          if (active) setEntries(data)
        }
        if (section === 'periods') {
          const data = unwrap(await db.from('accounting_periods').select('year,month,locked').eq('company_id', company).order('year', { ascending: false }).order('month'))
          if (active) setPeriods(data)
        }
        if (section === 'audit') {
          const data = unwrap(await db.from('audit_logs').select('id,action,occurred_at,actor_id,details').eq('company_id', company).order('id', { ascending: false }).limit(100))
          if (active) setAudit(data)
        }
        if (validRange && ['trial', 'income', 'balance'].includes(section)) {
          const data = await allRows<Trial>((start,end) => db.rpc('kas_trial', {
            target: company, through_date: through, from_date: section === 'income' ? from : null,
          }).range(start,end), () => active)
          if (active) setTrial(data)
        }
        if (validRange && section === 'ledger' && account) {
          const data = await allRows<LedgerLine>((start,end) => db.rpc('kas_ledger', {
            target: company, account, through_date: through, start_date: from,
          }).range(start,end), () => active)
          if (active) setLedger(data)
        }
      } catch (error) { if (active) setError(error instanceof Error ? error.message : String(error)) }
      finally { if (active) setLoading(false) }
    }
    void fetchRows()
    return () => { active = false }
  }, [db, company, section, version, through, from, account, validRange])

  useEffect(() => {
    if (!expanded) return
    let active = true
    setPostedLines([])
    setLineError('')
    void (async () => {
      try {
        const lines = unwrap(await db.from('journal_lines').select('line_no,account_code,debit::text,credit::text')
          .eq('company_id',company).eq('entry_id',expanded).order('line_no')) as PostedLine[]
        if (active) setPostedLines(lines)
      } catch (error) {
        if (active) setLineError(error instanceof Error ? error.message : String(error))
      }
    })()
    return () => { active = false }
  }, [company, db, expanded])

  const code = t('Kode', 'Code')
  const label = t('Nama akun', 'Account name')
  const debit = t('Debit', 'Debit')
  const credit = t('Kredit', 'Credit')
  const date = t('Tanggal', 'Date')
  const memo = t('Keterangan', 'Description')
  const type = t('Jenis', 'Type')
  const total = (kind: string) => trial.filter(row => row.kind === kind).reduce((sum, row) => sum + cents(row.net), 0n)
  const netProfit = -total('revenue') - total('expense')
  const statementRows: { key: string; cells: string[] }[] = section === 'income' ? [
    { key: 'r', cells: [t('Pendapatan', 'Revenue'), money(-total('revenue'))] },
    { key: 'e', cells: [t('Beban', 'Expenses'), money(total('expense'))] },
    { key: 'p', cells: [t('Laba (rugi) bersih', 'Net income (loss)'), money(netProfit)] },
  ] : [
    { key: 'a', cells: [t('Aset', 'Assets'), money(total('asset'))] },
    { key: 'l', cells: [t('Liabilitas', 'Liabilities'), money(-total('liability'))] },
    { key: 'eq', cells: [t('Ekuitas sebelum laba yang belum ditutup', 'Equity before unclosed profit'), money(-total('equity'))] },
    { key: 'p', cells: [t('Laba (rugi) yang belum ditutup', 'Unclosed income (loss)'), money(netProfit)] },
    { key: 'sum', cells: [t('Liabilitas dan ekuitas', 'Liabilities and equity'), money(-total('liability') - total('equity') + netProfit)] },
  ]
  return <section className="panel stack">
    {dateFiltered && <div className="fields">
      {startFiltered && <Field label={t('Dari tanggal', 'Start date')}><input type="date" value={from} onChange={e => setFrom(e.target.value)}/></Field>}
      <Field label={t('Sampai tanggal', 'Through date')}><input type="date" value={through} onChange={e => setThrough(e.target.value)}/></Field>
      {section === 'ledger' && <Field label={t('Akun', 'Account')}><select value={account} onChange={e => setAccount(e.target.value)}>
        {accounts.map(a => <option key={a.code} value={a.code}>{a.code} · {t(a.name,a.name_en)}</option>)}</select></Field>}
    </div>}
    {error && <Notice error>{error}</Notice>}
    {!validRange && dateFiltered && <Notice error>{t('Pilih rentang tanggal yang valid.', 'Choose a valid date range.')}</Notice>}
    {loading && <p role="status">{t('Memuat…', 'Loading…')}</p>}
    {section === 'accounts' && <>
      {canManage && <details><summary>{t('Tambah akun', 'Add account')}</summary><ActionForm label={t('Simpan akun', 'Save account')} onSubmit={async form => {
        unwrap(await db.rpc('kas_account', { target: company, account_code: formText(form, 'code'), name_id: formText(form, 'name'),
          name_en: formText(form, 'english'), account_kind: formText(form, 'kind') }))
        refresh()
      }}><div className="fields">
        <Field label={code}><input name="code" pattern="[0-9]{3,12}" required/></Field>
        <Field label={t('Nama Indonesia', 'Indonesian name')}><input name="name" maxLength={120} required/></Field>
        <Field label={t('Nama Inggris', 'English name')}><input name="english" maxLength={120} required/></Field>
        <Field label={type}><select name="kind">{kinds.map(([value, id, en]) => <option key={value} value={value}>{t(id,en)}</option>)}</select></Field>
      </div></ActionForm></details>}
      {!loading && !error && <DataTable headers={[code,label,type]} rows={accounts.map(a => ({
        key: a.code, cells: [a.code, t(a.name,a.name_en), kinds.find(k => k[0] === a.kind)?.slice(1)[language === 'id' ? 0 : 1] ?? a.kind],
      }))}/>}
    </>}
    {section === 'journal' && <>
      {canPost && <details><summary>{t('Catat jurnal atau saldo awal', 'Record journal or opening balance')}</summary>
        <JournalForm company={company} accounts={accounts} onChange={refresh}/></details>}
      {reverse && <ActionForm key={reverse.id} label={t('Posting jurnal pembalik', 'Post reversal')} onSubmit={async form => {
        unwrap(await db.rpc('kas_reverse', { target: company, request_id: reverseRequest, original: reverse.id,
          booked_on: formText(form, 'date'), description: formText(form, 'memo') }))
        setReverse(null)
        refresh()
      }}><div className="fields">
        <Field label={date}><input name="date" type="date" min={reverse.entry_date} defaultValue={today()} required/></Field>
        <Field label={memo}><input name="memo" defaultValue={t('Pembalik: ', 'Reversal: ') + reverse.memo.slice(0, 225)} maxLength={240} required/></Field>
      </div><button type="button" className="secondary" onClick={() => setReverse(null)}>{t('Batal', 'Cancel')}</button></ActionForm>}
      {!loading && !error && <><p className="muted">{t('Maksimal 100 jurnal terakhir.', 'Up to 100 recent journal entries.')}</p>
      <DataTable headers={[date,memo,type,t('Koreksi', 'Correction')]} rows={entries.map(entry => ({
        key: entry.id, cells: [entry.entry_date, <button className="link-button" aria-expanded={expanded === entry.id}
          onClick={() => setExpanded(value => value === entry.id ? '' : entry.id)}>{entry.memo}</button>,
          transactionKinds.find(k => k[0] === entry.kind)?.[language === 'id' ? 1 : 2] ?? entry.kind,
          canPost && entry.kind === 'general' && !entries.some(e => e.reverses === entry.id)
            ? <button className="secondary" onClick={() => { setReverse(entry); setReverseRequest(crypto.randomUUID()) }}>{t('Balik jurnal', 'Reverse')}</button> : '—'],
      }))}/></>}
      {expanded && <section className="stack">
        <h2>{t('Rincian jurnal', 'Journal details')}</h2>
        {lineError ? <Notice error>{lineError}</Notice> : <DataTable headers={[code,label,debit,credit]} rows={postedLines.map(line => {
          const account = accounts.find(item => item.code === line.account_code)
          return { key: String(line.line_no), cells: [line.account_code,account ? t(account.name,account.name_en) : '',money(line.debit),money(line.credit)] }
        })}/>}
      </section>}
    </>}
    {section === 'ledger' && !loading && !error && validRange && <DataTable headers={[date,memo,debit,credit,t('Saldo berjalan (D−K)', 'Running balance (D−C)')]}
      rows={ledger.map(line => ({ key: line.entry_id + ':' + line.line_no, cells: [line.entry_date,line.memo,money(line.debit),money(line.credit),money(line.running)] }))}/>}
    {section === 'trial' && !loading && !error && validRange && <DataTable headers={[code,label,debit,credit]} rows={[
      ...trial.map(a => ({ key: a.code, cells: [a.code,t(a.name,a.name_en),money(a.debit),money(a.credit)] })),
      ...(trial.length ? [{ key: 'total', cells: ['',t('Total', 'Total'),
        money(trial.reduce((sum,a) => sum + cents(a.debit), 0n)),money(trial.reduce((sum,a) => sum + cents(a.credit), 0n))] }] : []),
    ]}/>}
    {(section === 'income' || section === 'balance') && !loading && !error && validRange && <>
      <DataTable headers={[t('Pos laporan', 'Statement item'),t('Jumlah', 'Amount')]} rows={statementRows}/>
      {section === 'balance' && <p className="muted">{t('Posisi kumulatif sampai tanggal laporan.', 'Cumulative position through the reporting date.')}</p>}
    </>}
    {section === 'periods' && <>
      {canManage && <details><summary>{t('Buka tahun buku', 'Open fiscal year')}</summary><ActionForm label={t('Buka tahun', 'Open year')} onSubmit={async form => {
        unwrap(await db.rpc('kas_year', { target: company, fiscal_year: Number(formText(form, 'year')) }))
        refresh()
      }}><Field label={t('Tahun', 'Year')}><input name="year" type="number" min={1900} max={9998} defaultValue={today().slice(0,4)} required/></Field></ActionForm></details>}
      {!loading && !error && <DataTable headers={[t('Tahun', 'Year'),t('Bulan', 'Month'),'Status',t('Tindakan', 'Action')]}
        rows={periods.map(period => ({ key: period.year + ':' + period.month, cells: [
          period.year, new Intl.DateTimeFormat(language, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2020,period.month-1,1))),
          period.locked ? t('Terkunci', 'Locked') : t('Terbuka', 'Open'),
          canManage && !period.locked ? <button className="secondary" onClick={async () => {
            if (!window.confirm(t('Kunci periode ini secara permanen?', 'Permanently lock this period?'))) return
            try { unwrap(await db.rpc('kas_lock', { target: company, fiscal_year: period.year, fiscal_month: period.month })); refresh() }
            catch (error) { setError(error instanceof Error ? error.message : String(error)) }
          }}>{t('Kunci', 'Lock')}</button> : '—',
        ] }))}/>}
    </>}
    {section === 'audit' && !loading && !error && <><p className="muted">{t('Maksimal 100 aktivitas terakhir.', 'Up to 100 recent actions.')}</p>
      <DataTable headers={[date,t('Aktivitas', 'Action'),t('Pengguna', 'User'),t('Rincian', 'Details')]}
        rows={audit.map(event => ({ key: String(event.id), cells: [new Date(event.occurred_at).toLocaleString(language),event.action,event.actor_id,JSON.stringify(event.details)] }))}/></>}
  </section>
}
