// Menu Saldo awal ala MYOB (Setup > Balances): neraca saldo awal per akun, rincian piutang per pelanggan,
// utang per pemasok, dan cek aset tetap. Disimpan sebagai satu jurnal saldo awal 1 Januari (RPC kas_opening_save)
// yang boleh disimpan ulang selama Januari belum dikunci dan belum ada jurnal sebelum tanggalnya.
import { useContext, useEffect, useMemo, useState } from 'react'
import { CheckCircle2, CircleAlert, Plus, Trash2 } from 'lucide-react'
import { supabase, unwrap, type Account } from './data'
import { formatMoney } from './money'
import { AmountInput } from './AmountInput'
import { DataTable, Language, Notice, errorText, useT } from './ui'
import { buildOpeningItems, controlKind, detailTotals, netByAccount, readOpening, toCents, type OpeningAmount, type OpeningDetail } from './opening'

type Contact = { id: string; kind: 'customer' | 'supplier'; code: string; name: string }
type AssetRow = { id: string; code: string; name: string; acquired_on: string; cost: string; asset_account: string; accum_account: string }
type Tab = 'trial' | 'customer' | 'supplier' | 'assets'
const profitKinds = ['revenue', 'cost_of_sales', 'expense', 'other_income', 'other_expense']

export function OpeningBalances({ company, canPost, onNavigate }: { company: string; canPost: boolean; onNavigate: (section: 'assets' | 'accounts') => void }) {
  const db = supabase!
  const t = useT()
  const language = useContext(Language)
  const money = (value: bigint) => formatMoney(value, language)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [contacts, setContacts] = useState<Contact[]>([])
  const [assets, setAssets] = useState<AssetRow[]>([])
  const [years, setYears] = useState<number[]>([])
  const [lockedJan, setLockedJan] = useState<number[]>([])
  const [firstEntry, setFirstEntry] = useState('')
  const [saved, setSaved] = useState<{ date: string } | null>(null)
  const [year, setYear] = useState(0)
  const [amounts, setAmounts] = useState<Record<string, OpeningAmount>>({})
  const [details, setDetails] = useState<OpeningDetail[]>([])
  const [tab, setTab] = useState<Tab>('trial')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [version, setVersion] = useState(0)
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    let live = true
    async function load() {
      setLoading(true); setError('')
      try {
        const [coa, people, fixed, fiscal, periods, opening, first] = await Promise.all([
          db.from('chart_of_accounts').select('code,name,name_en,kind,is_header,is_active,normal_balance').eq('company_id', company).order('code').then(unwrap),
          db.from('contacts').select('id,kind,code,name').eq('company_id', company).order('code').then(unwrap),
          db.from('fixed_assets').select('id,code,name,acquired_on,cost::text,asset_account,accum_account').eq('company_id', company).order('code').then(unwrap),
          db.from('fiscal_years').select('year').eq('company_id', company).order('year').then(unwrap),
          db.from('accounting_periods').select('year,month,locked').eq('company_id', company).eq('month', 1).then(unwrap),
          db.from('journal_entries').select('id,entry_date').eq('company_id', company).eq('kind', 'opening').order('entry_date').limit(1).then(unwrap),
          db.from('journal_entries').select('entry_date').eq('company_id', company).neq('kind', 'opening').order('entry_date').limit(1).then(unwrap),
        ])
        const entry = (opening as { id: string; entry_date: string }[])[0]
        const lines = entry ? unwrap(await db.from('journal_lines').select('line_no,account_code,debit::text,credit::text,contact_id')
          .eq('company_id', company).eq('entry_id', entry.id).order('line_no')) as { account_code: string; debit: string; credit: string; contact_id: string | null }[] : []
        if (!live) return
        const yearList = (fiscal as { year: number }[]).map(y => y.year)
        setAccounts(coa as Account[]); setContacts(people as Contact[]); setAssets(fixed as AssetRow[])
        setYears(yearList)
        setLockedJan((periods as { year: number; locked: boolean }[]).filter(p => p.locked).map(p => p.year))
        setFirstEntry((first as { entry_date: string }[])[0]?.entry_date ?? '')
        setSaved(entry ? { date: entry.entry_date } : null)
        setYear(entry ? Number(entry.entry_date.slice(0, 4)) : yearList[0] ?? 0)
        let n = 0
        const read = readOpening(lines, () => 'd' + ++n + Math.random().toString(36).slice(2, 6))
        setAmounts(read.amounts); setDetails(read.details); setDirty(false)
      } catch (failure) {
        if (live) setError(failure instanceof Error ? failure.message : String(failure))
      } finally { if (live) setLoading(false) }
    }
    void load()
    return () => { live = false }
  }, [db, company, version])

  const balanceAccounts = useMemo(() => accounts.filter(a => !a.is_header && a.is_active !== false && !profitKinds.includes(a.kind)), [accounts])
  const codes = balanceAccounts.map(a => a.code)
  const net = netByAccount(codes, amounts, details)
  const fromDetails = detailTotals(details)
  const totalDebit = Object.values(net).reduce((s, v) => v > 0n ? s + v : s, 0n)
  const totalCredit = Object.values(net).reduce((s, v) => v < 0n ? s - v : s, 0n)
  const difference = totalDebit - totalCredit
  const date = year ? `${year}-01-01` : ''
  const locked = lockedJan.includes(year) || (saved ? lockedJan.includes(Number(saved.date.slice(0, 4))) : false)
  const tooLate = Boolean(firstEntry && date && firstEntry < date)
  const editable = canPost && !locked
  const name = (a: Account) => t(a.name, a.name_en)
  const setAmount = (code: string, side: 'debit' | 'credit', value: string) => {
    setDirty(true); setMessage('')
    setAmounts(current => ({ ...current, [code]: { ...(current[code] ?? { debit: '', credit: '' }), [side]: value, [side === 'debit' ? 'credit' : 'debit']: value ? '' : current[code]?.[side === 'debit' ? 'credit' : 'debit'] ?? '' } }))
  }
  const missingContact = details.some(d => !d.contact_id && toCents(d.amount) !== 0n)

  async function save(clear = false) {
    setBusy(true); setError(''); setMessage('')
    try {
      const items = clear ? [] : buildOpeningItems(codes, amounts, details)
      if (!clear) {
        if (!items.length) throw new Error(t('Isi saldo awal minimal pada dua akun.', 'Enter opening balances for at least two accounts.'))
        if (difference !== 0n) throw new Error('unbalanced')
      }
      unwrap(await db.rpc('kas_opening_save', { target: company, booked_on: date || null, description: t('Saldo awal', 'Opening balance') + ' ' + year, items }))
      setMessage(clear ? t('Saldo awal dihapus.', 'Opening balance removed.')
        : t(`Saldo awal tersimpan sebagai jurnal saldo awal 1 Januari ${year}. Neraca saldo, buku besar, buku pembantu, dan laporan keuangan sudah memakainya.`,
          `Saved as the opening journal on January 1, ${year}. The trial balance, ledgers and statements now include it.`))
      setConfirmClear(false)
      setVersion(v => v + 1)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally { setBusy(false) }
  }

  if (loading) return <p className="muted">{t('Memuat saldo awal…', 'Loading opening balances…')}</p>
  if (!years.length) return <Notice>{t('Buka tahun buku terlebih dahulu di menu Periode.', 'Open a fiscal year under Periods first.')}</Notice>

  const tabs: [Tab, string][] = [
    ['trial', t('1. Neraca saldo awal', '1. Opening trial balance')],
    ['customer', t('2. Piutang per pelanggan', '2. Customer balances')],
    ['supplier', t('3. Utang per pemasok', '3. Supplier balances')],
    ['assets', t('4. Aset tetap', '4. Fixed assets')],
  ]
  const controlAccounts = (kind: 'customer' | 'supplier') => balanceAccounts.filter(a => controlKind(a.code) === kind)

  return <section className="panel stack opening-page">
    <p className="muted">{t('Isi saldo awal seperti di MYOB: saldo setiap akun neraca, rincian piutang per pelanggan dan utang per pemasok. Saat disimpan, KAS membuat satu jurnal saldo awal bertanggal 1 Januari. Saldo awal bisa diubah lagi kapan saja selama periode Januari belum dikunci.',
      'Enter opening balances as in MYOB. Saving creates one opening journal dated January 1, which you can change while January is unlocked.')}</p>
    <div className="opening-head">
      <label className="field">{t('Tanggal saldo awal', 'Opening date')}
        <select value={year} disabled={!editable} onChange={e => { setYear(Number(e.target.value)); setDirty(true) }}>
          {years.map(y => <option key={y} value={y}>1 Januari {y}</option>)}</select></label>
      <p className={'opening-status' + (saved ? ' ok' : '')}>{saved
        ? <><CheckCircle2 size={16}/>{t(`Tersimpan sebagai jurnal saldo awal ${saved.date}.`, `Saved as the opening journal on ${saved.date}.`)}{dirty && <strong> {t('Ada perubahan yang belum disimpan.', 'Unsaved changes.')}</strong>}</>
        : <><CircleAlert size={16}/>{t('Belum ada saldo awal.', 'No opening balance yet.')}</>}</p>
    </div>
    {locked && <Notice>{t('Periode Januari sudah dikunci, jadi saldo awal hanya bisa dilihat.', 'January is locked, so the opening balance is read-only.')}</Notice>}
    {!locked && tooLate && <Notice error>{t(`Sudah ada jurnal bertanggal ${firstEntry}, sebelum 1 Januari ${year}. Pilih tahun buku yang lebih awal.`, `There is already a journal on ${firstEntry}, before January 1, ${year}.`)}</Notice>}
    {!canPost && <Notice>{t('Peran Anda hanya bisa melihat saldo awal.', 'Your role can only view opening balances.')}</Notice>}

    <div className="convert-tabs" role="tablist">{tabs.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={tab === key}
      className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>)}</div>

    {tab === 'trial' && <div className="convert-scroll"><table className="convert-table opening-table opening-trial">
      <thead><tr><th>{t('Kode', 'Code')}</th><th>{t('Nama akun', 'Account')}</th><th className="num">{t('Debit', 'Debit')}</th><th className="num">{t('Kredit', 'Credit')}</th></tr></thead>
      <tbody>{balanceAccounts.map(a => {
        const kind = controlKind(a.code)
        const linked = kind && fromDetails[a.code] !== undefined
        const value = net[a.code] ?? 0n
        return <tr key={a.code}>
          <td>{a.code}</td>
          <td>{name(a)}{linked && <button type="button" className="link-button opening-from" onClick={() => setTab(kind!)}>{kind === 'customer' ? t('dari rincian pelanggan', 'from customer details') : t('dari rincian pemasok', 'from supplier details')}</button>}</td>
          {linked
            ? <><td className="num">{value > 0n ? money(value) : ''}</td><td className="num">{value < 0n ? money(-value) : ''}</td></>
            : <><td><AmountInput aria-label={a.code + ' debit'} readOnly={!editable} value={amounts[a.code]?.debit ?? ''} onChange={v => setAmount(a.code, 'debit', v)} placeholder={a.normal_balance !== 'credit' ? '0' : ''}/></td>
              <td><AmountInput aria-label={a.code + ' kredit'} readOnly={!editable} value={amounts[a.code]?.credit ?? ''} onChange={v => setAmount(a.code, 'credit', v)} placeholder={a.normal_balance === 'credit' ? '0' : ''}/></td></>}
        </tr>
      })}</tbody>
      <tfoot>
        <tr><th></th><th>{t('Total', 'Total')}</th><th className="num">{money(totalDebit)}</th><th className="num">{money(totalCredit)}</th></tr>
        <tr><th></th><th colSpan={3}><span className={difference === 0n ? 'opening-ok' : 'opening-diff'}>{difference === 0n
          ? <><CheckCircle2 size={16}/>{t('Seimbang', 'Balanced')}</>
          : <><CircleAlert size={16}/>{t('Selisih (belum seimbang): ', 'Out of balance by: ') + money(difference < 0n ? -difference : difference) + (difference > 0n ? t(' lebih besar di debit', ' more on debit') : t(' lebih besar di kredit', ' more on credit'))}</>}</span></th></tr>
      </tfoot>
    </table>
      <p className="muted">{t('Hanya akun neraca (aset, kewajiban, ekuitas) yang memiliki saldo awal. Akun yang tidak ada di daftar bisa ditambahkan di ', 'Only balance-sheet accounts carry opening balances. Add missing accounts in ')}
        <button type="button" className="link-button" onClick={() => onNavigate('accounts')}>{t('Daftar akun', 'Accounts list')}</button>.</p>
    </div>}

    {(tab === 'customer' || tab === 'supplier') && <ContactDetails kind={tab} company={company} editable={editable} contacts={contacts} controls={controlAccounts(tab)}
      details={details} money={money} amounts={amounts}
      onContacts={list => setContacts(list)}
      onDetails={next => { setDetails(next); setDirty(true); setMessage('') }}/>}

    {tab === 'assets' && <AssetCheck assets={assets.filter(a => !date || a.acquired_on < date)} accounts={balanceAccounts} net={net} money={money} onNavigate={() => onNavigate('assets')}/>}

    {error && <Notice error>{errorText(t, error)}</Notice>}
    {message && <Notice>{message}</Notice>}
    {missingContact && <Notice>{t('Ada rincian tanpa nama pelanggan/pemasok. Rincian itu tetap disimpan, tetapi tidak muncul di buku pembantu.', 'Some detail rows have no customer/supplier.')}</Notice>}
    {editable && <div className="actions spread">
      <button type="button" className="primary" disabled={busy || tooLate || difference !== 0n || totalDebit === 0n} onClick={() => void save()}>
        {busy ? t('Menyimpan…', 'Saving…') : saved ? t('Simpan perubahan saldo awal', 'Save opening balance changes') : t('Simpan saldo awal', 'Save opening balance')}</button>
      {saved && (confirmClear
        ? <span className="actions"><span>{t('Hapus jurnal saldo awal?', 'Remove the opening journal?')}</span>
          <button type="button" className="primary danger-fill" disabled={busy} onClick={() => void save(true)}>{t('Ya, hapus', 'Yes, remove')}</button>
          <button type="button" className="secondary" onClick={() => setConfirmClear(false)}>{t('Batal', 'Cancel')}</button></span>
        : <button type="button" className="secondary" onClick={() => setConfirmClear(true)}><Trash2 size={16}/>{t('Hapus saldo awal', 'Remove opening balance')}</button>)}
    </div>}
  </section>
}

function ContactDetails({ kind, company, editable, contacts, controls, details, amounts, money, onContacts, onDetails }: {
  kind: 'customer' | 'supplier'; company: string; editable: boolean; contacts: Contact[]; controls: Account[]; details: OpeningDetail[]
  amounts: Record<string, OpeningAmount>; money: (v: bigint) => string; onContacts: (list: Contact[]) => void; onDetails: (next: OpeningDetail[]) => void
}) {
  const t = useT()
  const db = supabase!
  const [code, setCode] = useState('')
  const [label, setLabel] = useState('')
  const [error, setError] = useState('')
  const people = contacts.filter(c => c.kind === kind)
  const mine = details.filter(d => controls.some(a => a.code === d.account_code))
  const others = details.filter(d => !mine.includes(d))
  const control = controls[0]?.code ?? ''
  const isCustomer = kind === 'customer'
  const update = (key: string, patch: Partial<OpeningDetail>) => onDetails(details.map(d => d.key === key ? { ...d, ...patch } : d))
  if (!controls.length) return <Notice>{isCustomer ? t('Belum ada akun piutang usaha (kode 1-13xx) yang aktif.', 'No active receivable account (1-13xx).') : t('Belum ada akun utang usaha (kode 2-11xx) yang aktif.', 'No active payable account (2-11xx).')}</Notice>
  return <div className="stack">
    <p className="muted">{isCustomer
      ? t('Tulis sisa piutang setiap pelanggan pada tanggal saldo awal. Totalnya otomatis menjadi saldo akun Piutang Usaha di neraca saldo awal dan muncul di buku pembantu piutang.', 'Enter each customer’s balance. The total becomes the receivable account’s opening balance.')
      : t('Tulis sisa utang kepada setiap pemasok pada tanggal saldo awal. Totalnya otomatis menjadi saldo akun Utang Usaha di neraca saldo awal dan muncul di buku pembantu utang.', 'Enter each supplier’s balance. The total becomes the payable account’s opening balance.')}</p>
    {!mine.length && controls.some(a => toCents(amounts[a.code]?.debit ?? '') || toCents(amounts[a.code]?.credit ?? '')) &&
      <Notice>{t('Saldo akun ini sekarang diisi langsung di tab Neraca saldo awal. Begitu rincian ditambahkan, saldo akun mengikuti total rincian.', 'This account is entered directly on the trial balance tab. Once details are added, the account follows their total.')}</Notice>}
    <div className="convert-scroll"><table className="convert-table opening-table opening-contacts">
      <thead><tr><th>{isCustomer ? t('Pelanggan', 'Customer') : t('Pemasok', 'Supplier')}</th>{controls.length > 1 && <th>{t('Akun', 'Account')}</th>}<th className="num">{isCustomer ? t('Sisa piutang', 'Balance owed to us') : t('Sisa utang', 'Balance we owe')}</th><th></th></tr></thead>
      <tbody>{mine.map(d => <tr key={d.key}>
        <td><select value={d.contact_id} disabled={!editable} onChange={e => update(d.key, { contact_id: e.target.value })}>
          <option value="">{isCustomer ? t('— pilih pelanggan —', '— choose customer —') : t('— pilih pemasok —', '— choose supplier —')}</option>
          {people.map(c => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></td>
        {controls.length > 1 && <td><select value={d.account_code} disabled={!editable} onChange={e => update(d.key, { account_code: e.target.value })}>
          {controls.map(a => <option key={a.code} value={a.code}>{a.code} · {t(a.name, a.name_en)}</option>)}</select></td>}
        <td><AmountInput aria-label={t('Jumlah', 'Amount')} readOnly={!editable} value={d.amount} onChange={v => update(d.key, { amount: v })} placeholder="0"/></td>
        <td>{editable && <button type="button" className="icon-button" aria-label={t('Hapus baris', 'Remove line')} onClick={() => onDetails(details.filter(x => x.key !== d.key))}><Trash2 size={16}/></button>}</td>
      </tr>)}</tbody>
      <tfoot>{controls.map(a => {
        const total = mine.filter(d => d.account_code === a.code).reduce((s, d) => s + toCents(d.amount), 0n)
        return <tr key={a.code}><th colSpan={controls.length > 1 ? 2 : 1}>{t('Total', 'Total')} {a.code} · {t(a.name, a.name_en)}</th><th className="num">{money(total)}</th><th></th></tr>
      })}</tfoot>
    </table></div>
    {editable && <div className="actions">
      <button type="button" className="secondary" disabled={!people.length} onClick={() => onDetails([...others, ...mine, { key: crypto.randomUUID(), contact_id: '', account_code: control, amount: '' }])}>
        <Plus size={16}/>{isCustomer ? t('Tambah piutang pelanggan', 'Add customer balance') : t('Tambah utang pemasok', 'Add supplier balance')}</button>
    </div>}
    {editable && <details><summary>{isCustomer ? t('Pelanggan belum ada? Tambah pelanggan baru', 'Add a new customer') : t('Pemasok belum ada? Tambah pemasok baru', 'Add a new supplier')}</summary>
      <form className="fields" onSubmit={async e => {
        e.preventDefault(); setError('')
        const r = await db.rpc('kas_contact_save', { target: company, contact: null, contact_kind: kind, contact_code: code.trim(), contact_name: label.trim() })
        if (r.error) { setError(r.error.message); return }
        const list = unwrap(await db.from('contacts').select('id,kind,code,name').eq('company_id', company).order('code')) as Contact[]
        onContacts(list)
        onDetails([...details, { key: crypto.randomUUID(), contact_id: String(r.data), account_code: control, amount: '' }])
        setCode(''); setLabel('')
      }}>
        <label className="field">{t('Kode', 'Code')}<input required maxLength={20} pattern="[A-Za-z0-9._\-]{1,20}" value={code} onChange={e => setCode(e.target.value)} placeholder={isCustomer ? 'P01' : 'S01'}/></label>
        <label className="field">{t('Nama', 'Name')}<input required maxLength={120} value={label} onChange={e => setLabel(e.target.value)}/></label>
        <div className="actions"><button className="secondary" type="submit"><Plus size={16}/>{t('Tambah', 'Add')}</button></div>
      </form>
      {error && <Notice error>{errorText(t, error)}</Notice>}
    </details>}
  </div>
}

function AssetCheck({ assets, accounts, net, money, onNavigate }: {
  assets: AssetRow[]; accounts: Account[]; net: Record<string, bigint>; money: (v: bigint) => string; onNavigate: () => void
}) {
  const t = useT()
  const byAccount = new Map<string, bigint>()
  for (const a of assets) byAccount.set(a.asset_account, (byAccount.get(a.asset_account) ?? 0n) + toCents(a.cost))
  const fixedAccounts = accounts.filter(a => a.code.startsWith('1-2') && a.normal_balance !== 'credit' && ((net[a.code] ?? 0n) !== 0n || byAccount.has(a.code)))
  const name = (code: string) => { const a = accounts.find(x => x.code === code); return a ? t(a.name, a.name_en) : code }
  return <div className="stack">
    <p className="muted">{t('Aset tetap lama (dibeli sebelum tanggal saldo awal) dicatat di menu Aset tetap: nama, tanggal beli, harga perolehan, umur, dan metode penyusutan. Saldo awal akun aset di neraca saldo awal sebaiknya sama dengan total harga perolehannya, dan saldo akumulasi penyusutan diisi di tab Neraca saldo awal.',
      'Record older fixed assets under Fixed assets. The opening balance of each asset account should equal their total cost.')}</p>
    <DataTable headers={[t('Kode', 'Code'), t('Aset', 'Asset'), t('Tanggal beli', 'Acquired'), t('Akun', 'Account'), t('Harga perolehan', 'Cost')]}
      rows={assets.map(a => ({ key: a.id, cells: [a.code, a.name, a.acquired_on, a.asset_account, money(toCents(a.cost))] }))}/>
    {fixedAccounts.length > 0 && <DataTable headers={[t('Akun aset tetap', 'Fixed asset account'), t('Saldo awal', 'Opening balance'), t('Total daftar aset', 'Register total'), t('Cek', 'Check')]}
      rows={fixedAccounts.map(a => {
        const opening = net[a.code] ?? 0n, register = byAccount.get(a.code) ?? 0n
        return { key: a.code, cells: [a.code + ' · ' + name(a.code), money(opening), money(register),
          opening === register ? <span className="opening-ok"><CheckCircle2 size={15}/>{t('Sama', 'Matches')}</span>
            : <span className="opening-diff"><CircleAlert size={15}/>{t('Selisih ', 'Differs by ') + money(opening > register ? opening - register : register - opening)}</span>] }
      })}/>}
    <div><button type="button" className="secondary" onClick={onNavigate}><Plus size={16}/>{t('Buka menu Aset tetap', 'Open Fixed assets')}</button></div>
  </div>
}
