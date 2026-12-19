import { useContext, useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { supabase, today, unwrap, type Account, type Audit, type Entry, type LedgerLine, type Period, type Trial } from './data'
import { cents, formatMoney } from './money'
import { ActionForm, DataTable, Field, Language, Notice, useT } from './ui'
import { AmountInput } from './AmountInput'
import { makeControlKind, type ControlKind } from './opening'

type Section = 'accounts' | 'journal' | 'jr-general' | 'jr-adjusting' | 'jr-closing' | 'ledger' | 'trial' | 'income' | 'balance' | 'periods' | 'audit'
// canSetup: boleh mengubah daftar akun (admin sekolah, atau murid pada buku latihan "data awal diisi sendiri", kas_051).
type Props = { company: string; section: Section; canPost: boolean; canManage: boolean; canSetup?: boolean }
// Menu Mode jurnal: tiap halaman mencatat satu jenis jurnal dan menampilkan jurnal jenis itu.
const entryPages: Record<string, string[]> = { 'jr-general': ['general'], 'jr-adjusting': ['adjusting'], 'jr-closing': ['closing', 'reversal'] }
export const kinds = [
  ['asset', 'Aset', 'Assets'], ['liability', 'Kewajiban', 'Liabilities'], ['equity', 'Ekuitas', 'Equity'],
  ['revenue', 'Pendapatan', 'Income'], ['cost_of_sales', 'Harga pokok penjualan', 'Cost of sales'],
  ['expense', 'Beban', 'Expenses'], ['other_income', 'Pendapatan lain-lain', 'Other income'],
  ['other_expense', 'Beban lain-lain', 'Other expenses'],
  ['lra_revenue', 'Pendapatan-LRA', 'Budgetary revenue'], ['lra_expense', 'Belanja', 'Expenditure'],
  ['lra_sal', 'Estimasi perubahan SAL', 'Budgetary clearing'],
] as const
const transactionKinds = [
  ['general', 'Jurnal umum', 'General journal'], ['opening', 'Saldo awal', 'Opening balance'],
  ['adjusting', 'Jurnal penyesuaian', 'Adjusting entry'], ['closing', 'Jurnal penutup', 'Closing entry'],
  ['reversal', 'Jurnal pembalik', 'Reversal'],
] as const
const postable = (account: Account) => !account.is_header && account.is_active !== false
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

type Line = { key: string; account_code: string; debit: string; credit: string; contact_id: string }
const newLine = (): Line => ({ key: crypto.randomUUID(), account_code: '', debit: '', credit: '', contact_id: '' })
const validAmount = /^[0-9]{1,18}([.,][0-9]{1,2})?$/
const normalizeAmount = (amount: string) => (amount || '0').replace(',', '.')

export function JournalForm({ company, accounts, onChange, initialKind = 'general', defaultDate, fixedKind = false }: {
  company: string; accounts: Account[]; onChange: () => void; initialKind?: string; defaultDate?: string; fixedKind?: boolean
}) {
  const t = useT()
  const language = useContext(Language)
  const [lines, setLines] = useState(() => [newLine(), newLine()])
  const [request, setRequest] = useState(() => crypto.randomUUID())
  const [kind, setKind] = useState(initialKind)
  const [contacts, setContacts] = useState<{ id: string; kind: string; code: string; name: string }[]>([])
  const [links, setLinks] = useState<{ receivable?: string | null; payable?: string | null }>({})
  useEffect(() => {
    let live = true
    void supabase!.from('contacts').select('id,kind,code,name').eq('company_id', company).order('code')
      .then(r => { if (live && !r.error) setContacts(r.data ?? []) })
    void supabase!.rpc('kas_links', { target: company }).then(r => {
      const found = r.data as { links?: Record<string, { code: string | null }> } | null
      if (live && !r.error) setLinks({ receivable: found?.links?.receivable?.code ?? null, payable: found?.links?.payable?.code ?? null })
    })
    return () => { live = false }
  }, [company])
  // Baris akun piutang usaha memakai pelanggan, utang usaha memakai pemasok (dikenali dari akun terhubung atau nama akun).
  const contactKind: ControlKind = makeControlKind(accounts, links)
  const total = (side: 'debit' | 'credit') => lines.reduce((sum, line) => (
    line[side] && validAmount.test(line[side]) ? sum + cents(normalizeAmount(line[side])) : sum
  ), 0n)
  const update = (key: string, field: 'account_code' | 'debit' | 'credit' | 'contact_id', value: string) => {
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
    unwrap(await supabase!.rpc('kas_post_entry', { target: company, request_id: request, booked_on: formText(form, 'date'),
      description: formText(form, 'memo'), items: lines.map(line => ({
        account_code: line.account_code, debit: normalizeAmount(line.debit), credit: normalizeAmount(line.credit),
        ...(contactKind(line.account_code) && line.contact_id ? { contact_id: line.contact_id } : {}),
      })), entry_kind: kind }))
    setLines([newLine(), newLine()])
    setRequest(crypto.randomUUID())
    onChange()
  }}>
    <div className="fields">
      {!fixedKind && <Field label={t('Jenis jurnal', 'Journal type')}><select value={kind} onChange={e => setKind(e.target.value)}>
        {transactionKinds.filter(k => k[0] !== 'reversal').map(([value, id, en]) => <option key={value} value={value}>{t(id, en)}</option>)}</select></Field>}
      <Field label={t('Tanggal', 'Date')}><input type="date" name="date" required defaultValue={defaultDate ?? today()}/></Field>
      <Field label={t('Keterangan', 'Description')}><input name="memo" maxLength={240} required/></Field>
    </div>
    {lines.map((line, index) => <div className="journal-line" key={line.key}>
      <Field label={t('Akun', 'Account') + ' ' + (index + 1)}><select required value={line.account_code} onChange={e => update(line.key, 'account_code', e.target.value)}>
        <option value="">{t('Pilih akun', 'Choose account')}</option>{accounts.filter(postable).map(a => <option key={a.code} value={a.code}>{a.code} · {t(a.name, a.name_en)}</option>)}</select></Field>
      <Field label={t('Debit', 'Debit')}><AmountInput value={line.debit} onChange={v => update(line.key, 'debit', v)} placeholder="0"/></Field>
      <Field label={t('Kredit', 'Credit')}><AmountInput value={line.credit} onChange={v => update(line.key, 'credit', v)} placeholder="0"/></Field>
      {contactKind(line.account_code) && contacts.some(c => c.kind === contactKind(line.account_code)) && <Field label={contactKind(line.account_code) === 'customer' ? t('Pelanggan', 'Customer') : t('Pemasok', 'Supplier')}>
        <select value={line.contact_id} onChange={e => update(line.key, 'contact_id', e.target.value)}><option value="">—</option>
          {contacts.filter(c => c.kind === contactKind(line.account_code)).map(c => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></Field>}
      <button className="icon-button" type="button" disabled={lines.length <= 2} aria-label={t('Hapus baris', 'Remove line') + ' ' + (index + 1)}
        onClick={() => setLines(current => current.filter(item => item.key !== line.key))}><Trash2 size={17}/></button>
    </div>)}
    <div className="actions spread">
      <button type="button" className="secondary" disabled={lines.length >= 200} onClick={() => setLines(current => [...current, newLine()])}><Plus size={16}/>{t('Tambah baris', 'Add line')}</button>
      <span>{t('Total debit', 'Debit total')} <strong>{formatMoney(total('debit'), language)}</strong> · {t('Total kredit', 'Credit total')} <strong>{formatMoney(total('credit'), language)}</strong></span>
    </div>
  </ActionForm>
}

type StatementRow = { key: string; label: string; amount: string; style?: 'group' | 'total' | 'grand' }
type Translate = (id: string, en: string) => string
export function buildStatement(kind: 'income' | 'balance', rows: Trial[], t: Translate, money: (value: bigint) => string): StatementRow[] {
  const sum = (group: string) => rows.filter(row => row.kind === group).reduce((total, row) => total + cents(row.net), 0n)
  const detail = (group: string, sign: bigint) => rows.filter(row => row.kind === group && cents(row.net) !== 0n)
    .map(row => ({ key: row.code, label: row.code + ' · ' + t(row.name, row.name_en), amount: money(cents(row.net) * sign) }))
  const revenue = -sum('revenue'), cost = sum('cost_of_sales'), expense = sum('expense')
  const otherIncome = -sum('other_income'), otherExpense = sum('other_expense')
  const gross = revenue - cost, operating = gross - expense, net = operating + otherIncome - otherExpense
  if (kind === 'income') return [
    { key: 'g-r', label: t('Pendapatan', 'Income'), amount: '', style: 'group' }, ...detail('revenue', -1n),
    { key: 't-r', label: t('Total pendapatan', 'Total income'), amount: money(revenue), style: 'total' },
    { key: 'g-c', label: t('Harga pokok penjualan', 'Cost of sales'), amount: '', style: 'group' }, ...detail('cost_of_sales', 1n),
    { key: 't-c', label: t('Total harga pokok penjualan', 'Total cost of sales'), amount: money(cost), style: 'total' },
    { key: 'gross', label: t('Laba kotor', 'Gross profit'), amount: money(gross), style: 'grand' },
    { key: 'g-e', label: t('Beban operasional', 'Operating expenses'), amount: '', style: 'group' }, ...detail('expense', 1n),
    { key: 't-e', label: t('Total beban operasional', 'Total operating expenses'), amount: money(expense), style: 'total' },
    { key: 'op', label: t('Laba operasional', 'Operating profit'), amount: money(operating), style: 'grand' },
    { key: 'g-oi', label: t('Pendapatan lain-lain', 'Other income'), amount: '', style: 'group' }, ...detail('other_income', -1n),
    { key: 'g-oe', label: t('Beban lain-lain', 'Other expenses'), amount: '', style: 'group' }, ...detail('other_expense', 1n),
    { key: 'net', label: t('Laba (rugi) bersih', 'Net profit (loss)'), amount: money(net), style: 'grand' },
  ]
  const assets = sum('asset'), liabilities = -sum('liability'), equity = -sum('equity')
  return [
    { key: 'g-a', label: t('Aset', 'Assets'), amount: '', style: 'group' }, ...detail('asset', 1n),
    { key: 't-a', label: t('Total aset', 'Total assets'), amount: money(assets), style: 'grand' },
    { key: 'g-l', label: t('Kewajiban', 'Liabilities'), amount: '', style: 'group' }, ...detail('liability', -1n),
    { key: 't-l', label: t('Total kewajiban', 'Total liabilities'), amount: money(liabilities), style: 'total' },
    { key: 'g-q', label: t('Ekuitas', 'Equity'), amount: '', style: 'group' }, ...detail('equity', -1n),
    { key: 'p', label: t('Laba (rugi) yang belum ditutup', 'Unclosed profit (loss)'), amount: money(net) },
    { key: 't-q', label: t('Total ekuitas', 'Total equity'), amount: money(equity + net), style: 'total' },
    { key: 'sum', label: t('Total kewajiban dan ekuitas', 'Total liabilities and equity'), amount: money(liabilities + equity + net), style: 'grand' },
  ]
}
function StatementTable({ rows, headers }: { rows: StatementRow[]; headers: string[] }) {
  return <div className="table-scroll" tabIndex={0} role="region" aria-label={headers[0]}><table className="statement">
    <thead><tr><th scope="col">{headers[0]}</th><th scope="col" className="num">{headers[1]}</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.key} className={row.style}><td>{row.label}</td><td className="num">{row.amount}</td></tr>)}</tbody>
  </table></div>
}

export function Accounting({ company, section, canPost, canManage, canSetup = canManage }: Props) {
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
  // Jurnal yang dibuka (boleh lebih dari satu) dan baris jurnal yang sudah dimuat per jurnal.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [postedLines, setPostedLines] = useState<Record<string, PostedLine[]>>({})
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
        {
          const data = await allRows<Account>((start,end) => db.from('chart_of_accounts')
            .select('code,name,name_en,kind,is_header,is_active,normal_balance').eq('company_id', company).order('code').range(start,end), () => active)
          if (!active) return
          setAccounts(data)
          const first = data.find(item => !item.is_header)
          if (section === 'ledger' && !account && first) setAccount(first.code)
        }
        if (section === 'journal' || entryPages[section]) {
          const data = await allRows<Entry>((start,end) => db.from('journal_entries').select('id,entry_date,memo,kind,reverses').eq('company_id', company)
            .order('entry_date', { ascending: false }).order('created_at', { ascending: false }).order('id').range(start,end), () => active)
          if (active) { setEntries(data); setPostedLines({}) }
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
    const missing = [...expanded].filter(id => !postedLines[id])
    if (!missing.length) return
    let active = true
    setLineError('')
    void (async () => {
      try {
        const got: Record<string, PostedLine[]> = Object.fromEntries(missing.map(id => [id, []]))
        for (let i = 0; i < missing.length; i += 100) {
          const ids = missing.slice(i, i + 100)
          const lines = await allRows<PostedLine & { entry_id: string }>((start,end) => db.from('journal_lines').select('entry_id,line_no,account_code,debit::text,credit::text')
            .eq('company_id',company).in('entry_id',ids).order('entry_id').order('line_no').range(start,end), () => active)
          for (const line of lines) got[line.entry_id]?.push(line)
        }
        if (active) setPostedLines(old => ({ ...old, ...got }))
      } catch (error) {
        if (active) setLineError(error instanceof Error ? error.message : String(error))
      }
    })()
    return () => { active = false }
  }, [company, db, expanded, postedLines])
  const toggleEntry = (id: string) => setExpanded(old => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next })

  const code = t('Kode', 'Code')
  const label = t('Nama akun', 'Account name')
  const debit = t('Debit', 'Debit')
  const credit = t('Kredit', 'Credit')
  const date = t('Tanggal', 'Date')
  const memo = t('Keterangan', 'Description')
  const type = t('Jenis', 'Type')
  const headers = new Set(accounts.filter(a => a.is_header).map(a => a.code))
  const reportRows = trial.filter(row => !headers.has(row.code))
  const [showZero, setShowZero] = useState(false)
  const [editing, setEditing] = useState<Account | null>(null)
  const [confirmDelete, setConfirmDelete] = useState('')
  const pageKinds = entryPages[section]
  const shownEntries = pageKinds ? entries.filter(e => pageKinds.includes(e.kind)) : entries
  const accountError = (failure: unknown) => {
    const text = failure instanceof Error ? failure.message : String(failure)
    return text.includes('account_in_use') ? t('Akun ini sudah dipakai di jurnal, saldo awal, atau aset, jadi kode dan jenisnya tidak bisa diubah dan akunnya tidak bisa dihapus. Nama akun tetap bisa diubah.', 'This account is already used, so its code and type cannot change and it cannot be deleted. You can still rename it.') : text
  }
  const statement = buildStatement(section === 'income' ? 'income' : 'balance', reportRows, t, money)
  return <section className="panel stack">
    {dateFiltered && <div className="fields">
      {startFiltered && <Field label={t('Dari tanggal', 'Start date')}><input type="date" value={from} onChange={e => setFrom(e.target.value)}/></Field>}
      <Field label={t('Sampai tanggal', 'Through date')}><input type="date" value={through} onChange={e => setThrough(e.target.value)}/></Field>
      {section === 'ledger' && <Field label={t('Akun', 'Account')}><select value={account} onChange={e => setAccount(e.target.value)}>
        {accounts.filter(a => !a.is_header).map(a => <option key={a.code} value={a.code}>{a.code} · {t(a.name,a.name_en)}</option>)}</select></Field>}
    </div>}
    {error && <Notice error>{error}</Notice>}
    {!validRange && dateFiltered && <Notice error>{t('Pilih rentang tanggal yang valid.', 'Choose a valid date range.')}</Notice>}
    {loading && <p role="status">{t('Memuat…', 'Loading…')}</p>}
    {section === 'accounts' && <>
      {canSetup && !canManage && <p className="muted">{t('Susun daftar akun perusahaan ini sendiri sesuai soal: tambah akun, ubah kode atau nama, dan hapus akun yang tidak dipakai.', 'Build this company’s chart of accounts yourself: add, change and delete accounts.')}</p>}
      {canSetup && editing && <ActionForm key={editing.code} label={t('Simpan perubahan akun', 'Save account changes')} onSubmit={async form => {
        try {
          unwrap(await db.rpc('kas_account_edit', { target: company, account_code: editing.code, new_code: formText(form, 'code'), name_id: formText(form, 'name'),
            account_kind: formText(form, 'kind'), header: form.get('header') === 'on', balance: null }))
        } catch (failure) { throw new Error(accountError(failure)) }
        setEditing(null); refresh()
      }}><h3>{t('Ubah akun ', 'Edit account ') + editing.code}</h3><div className="fields">
        <Field label={code}><input name="code" pattern="[0-9]-?[0-9]{2,11}" defaultValue={editing.code} required/></Field>
        <Field label={t('Nama akun', 'Account name')}><input name="name" maxLength={120} defaultValue={editing.name} required/></Field>
        <Field label={type}><select name="kind" defaultValue={editing.kind}>{kinds.map(([value, id, en]) => <option key={value} value={value}>{t(id,en)}</option>)}</select></Field>
        <label className="check"><input type="checkbox" name="header" defaultChecked={editing.is_header}/>{t('Akun induk (header, tidak bisa diposting)', 'Header account (not postable)')}</label>
      </div><button type="button" className="secondary" onClick={() => setEditing(null)}>{t('Batal', 'Cancel')}</button></ActionForm>}
      {canSetup && <details open={!canManage && accounts.length === 0}><summary>{t('Tambah akun', 'Add account')}</summary><ActionForm label={t('Simpan akun', 'Save account')} onSubmit={async form => {
        unwrap(await db.rpc('kas_account', { target: company, account_code: formText(form, 'code'), name_id: formText(form, 'name'),
          name_en: formText(form, 'english') || formText(form, 'name'), account_kind: formText(form, 'kind'), header: form.get('header') === 'on' }))
        refresh()
      }}><div className="fields">
        <Field label={code}><input name="code" pattern="[0-9]-?[0-9]{2,11}" placeholder="1-1150" required/></Field>
        <Field label={t('Nama akun', 'Account name')}><input name="name" maxLength={120} required/></Field>
        <Field label={t('Nama Inggris (boleh kosong)', 'English name (optional)')}><input name="english" maxLength={120}/></Field>
        <Field label={type}><select name="kind">{kinds.map(([value, id, en]) => <option key={value} value={value}>{t(id,en)}</option>)}</select></Field>
        <label className="check"><input type="checkbox" name="header"/>{t('Akun induk (header, tidak bisa diposting)', 'Header account (not postable)')}</label>
      </div></ActionForm></details>}
      {!loading && !error && accounts.length === 0 && <Notice>{t('Daftar akun masih kosong. Mulai dengan menambahkan akun pertama sesuai soal.', 'The chart of accounts is empty. Add the first account.')}</Notice>}
      {!loading && !error && accounts.length > 0 && <DataTable headers={[code,label,type,t('Saldo normal', 'Normal balance'),'Status', ...(canSetup ? [''] : [])]} rows={accounts.map(a => ({
        key: a.code, cells: [a.is_header ? <strong>{a.code}</strong> : a.code,
          a.is_header ? <strong>{t(a.name,a.name_en)}</strong> : <span className="indent">{t(a.name,a.name_en)}</span>,
          kinds.find(k => k[0] === a.kind)?.slice(1)[language === 'id' ? 0 : 1] ?? a.kind,
          a.normal_balance === 'debit' ? debit : credit,
          a.is_header ? t('Induk', 'Header') : canManage ? <button className="link-button" onClick={async () => {
            try { unwrap(await db.rpc('kas_account_active', { target: company, account_code: a.code, active: !a.is_active })); refresh() }
            catch (error) { setError(error instanceof Error ? error.message : String(error)) }
          }}>{a.is_active ? t('Aktif', 'Active') : t('Nonaktif', 'Inactive')}</button> : a.is_active ? t('Aktif', 'Active') : t('Nonaktif', 'Inactive'),
          ...(canSetup ? [<span className="actions">
            <button className="link-button" onClick={() => { setEditing(a); window.scrollTo({ top: 0 }) }}>{t('Ubah', 'Edit')}</button>
            {confirmDelete === a.code
              ? <><button className="link-button danger" onClick={async () => {
                  try { unwrap(await db.rpc('kas_account_delete', { target: company, account_code: a.code })); setConfirmDelete(''); refresh() }
                  catch (failure) { setConfirmDelete(''); setError(accountError(failure)) }
                }}>{t('Ya, hapus', 'Yes, delete')}</button><button className="link-button" onClick={() => setConfirmDelete('')}>{t('Batal', 'Cancel')}</button></>
              : <button className="icon-button" aria-label={t('Hapus akun ', 'Delete account ') + a.code} onClick={() => setConfirmDelete(a.code)}><Trash2 size={15}/></button>}
          </span>] : [])],
      }))}/>}
    </>}
    {(section === 'journal' || pageKinds) && <>
      {section === 'journal' && <p className="muted">{t('Halaman ini hanya menampilkan hasil kerja. Jurnal dicatat di menu Mode jurnal (atau Mode transaksi), saldo awal di menu Data awal.', 'This page only shows the results. Record journals under Journal mode, opening balances under Opening data.')}</p>}
      {pageKinds && canPost && <div><JournalForm key={section} company={company} accounts={accounts} onChange={refresh} initialKind={pageKinds[0]} fixedKind/></div>}
      {reverse && <ActionForm key={reverse.id} label={t('Posting jurnal pembalik', 'Post reversal')} onSubmit={async form => {
        unwrap(await db.rpc('kas_reverse', { target: company, request_id: reverseRequest, original: reverse.id,
          booked_on: formText(form, 'date'), description: formText(form, 'memo') }))
        setReverse(null)
        refresh()
      }}><div className="fields">
        <Field label={date}><input name="date" type="date" min={reverse.entry_date} defaultValue={today()} required/></Field>
        <Field label={memo}><input name="memo" defaultValue={t('Pembalik: ', 'Reversal: ') + reverse.memo.slice(0, 225)} maxLength={240} required/></Field>
      </div><button type="button" className="secondary" onClick={() => setReverse(null)}>{t('Batal', 'Cancel')}</button></ActionForm>}
      {!loading && !error && <><div className="actions spread"><p className="muted">{t(`${shownEntries.length} jurnal, terbaru di atas. Klik keterangan untuk melihat jurnalnya.`, `${shownEntries.length} journal entries, newest first. Click a description to see its lines.`)}</p>
        {shownEntries.length > 0 && <button className="secondary" onClick={() => setExpanded(old => old.size === shownEntries.length ? new Set() : new Set(shownEntries.map(e => e.id)))}>
          {expanded.size === shownEntries.length ? t('Tutup semua jurnal', 'Collapse all') : t('Tampilkan semua jurnal', 'Expand all')}</button>}</div>
      <DataTable headers={[date,memo,type,t('Koreksi', 'Correction')]} rows={shownEntries.map(entry => ({
        key: entry.id, cells: [entry.entry_date, <button className="link-button wrap-text" aria-expanded={expanded.has(entry.id)}
          onClick={() => toggleEntry(entry.id)}>{entry.memo}</button>,
          transactionKinds.find(k => k[0] === entry.kind)?.[language === 'id' ? 1 : 2] ?? entry.kind,
          canPost && pageKinds && (entry.kind === 'general' || entry.kind === 'adjusting') && !entries.some(e => e.reverses === entry.id)
            ? <button className="secondary" onClick={() => { setReverse(entry); setReverseRequest(crypto.randomUUID()) }}>{t('Balik jurnal', 'Reverse')}</button> : '—'],
        // Rincian jurnal tampil tepat di bawah baris yang diklik, supaya soal dan jawabannya bisa dicek berdampingan.
        detail: expanded.has(entry.id) ? <div className="stack journal-detail">
          {lineError ? <Notice error>{lineError}</Notice> : !postedLines[entry.id] ? <p role="status">{t('Memuat…', 'Loading…')}</p>
            : <DataTable headers={[code,label,debit,credit]} rows={postedLines[entry.id].map(line => {
              const account = accounts.find(item => item.code === line.account_code)
              return { key: String(line.line_no), cells: [line.account_code,account ? t(account.name,account.name_en) : '',money(line.debit),money(line.credit)] }
            })}/>}
        </div> : undefined,
      }))}/></>}
    </>}
    {section === 'ledger' && !loading && !error && validRange && <DataTable headers={[date,memo,debit,credit,t('Saldo berjalan (D−K)', 'Running balance (D−C)')]}
      rows={ledger.map(line => ({ key: line.entry_id + ':' + line.line_no, cells: [line.entry_date,line.memo,money(line.debit),money(line.credit),money(line.running)] }))}/>}
    {section === 'trial' && !loading && !error && validRange && <label className="choice"><input type="checkbox" checked={showZero} onChange={e => setShowZero(e.target.checked)}/>
      {t('Tampilkan juga akun bersaldo nol', 'Also show zero-balance accounts')}</label>}
    {section === 'trial' && !loading && !error && validRange && <DataTable headers={[code,label,debit,credit]} rows={[
      ...reportRows.filter(a => showZero || cents(a.debit) !== 0n || cents(a.credit) !== 0n)
        .map(a => ({ key: a.code, cells: [a.code,t(a.name,a.name_en),money(a.debit),money(a.credit)] })),
      ...(trial.length ? [{ key: 'total', cells: ['',t('Total', 'Total'),
        money(trial.reduce((sum,a) => sum + cents(a.debit), 0n)),money(trial.reduce((sum,a) => sum + cents(a.credit), 0n))] }] : []),
    ]}/>}
    {(section === 'income' || section === 'balance') && !loading && !error && validRange && <>
      <StatementTable rows={statement} headers={[t('Pos laporan', 'Statement item'),t('Jumlah', 'Amount')]}/>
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
