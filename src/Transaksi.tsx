import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { supabase, today, unwrap } from './data'
import { cents, formatMoney } from './money'
import { DataTable, Field, Language, Notice, errorText, useT } from './ui'
import { AmountInput } from './AmountInput'
import { cashJournal, earlyDiscount, hundredths, invoiceJournal, invoiceTotals, lineAmount, plain, settlementJournal,
  type DocLine, type JournalRow, type TaxCode } from './transaksi'

// Mode Transaksi (KAS v3.0 tahap 1): murid mencatat dari bukti (faktur, kuitansi, bukti kas), KAS membuat jurnalnya.
// Semua posting lewat kas_document_post (kas_046). Mode Jurnal (v2.0) tidak disentuh.
export type TransaksiSection = 'sales' | 'purchases' | 'receipts' | 'payments' | 'cashdocs' | 'documents' | 'links' | 'cards'

type Account = { code: string; name: string; kind: string; is_header: boolean; is_active: boolean }
type Contact = { id: string; kind: 'customer' | 'supplier'; code: string; name: string; address: string | null
  discount_pct: string | null; discount_days: number | null; due_days: number | null; credit_limit: string | null }
type Item = { id: string; code: string; name: string; unit: string; method: string; sell_price: string | null; tax_code: string | null
  sales_account: string | null; inventory_account: string | null; cogs_account: string | null }
type Links = { links: Record<string, { code: string | null; chosen: boolean }>; inventory_system: 'periodic' | 'perpetual'; tax_code: string; follows_material: boolean }
type Book = { accounts: Account[]; contacts: Contact[]; items: Item[]; taxes: TaxCode[]; links: Links }
type Translate = (id: string, en: string) => string

const linkNames: Record<string, [string, string]> = {
  cash: ['Kas (bawaan penerimaan/pengeluaran)', 'Cash (default for receipts/payments)'], bank: ['Bank', 'Bank'],
  receivable: ['Piutang usaha', 'Accounts receivable'], payable: ['Utang usaha', 'Accounts payable'],
  sales: ['Penjualan', 'Sales'], sales_discount: ['Potongan penjualan', 'Sales discounts'],
  output_vat: ['PPN Keluaran', 'Output VAT'], input_vat: ['PPN Masukan', 'Input VAT'],
  inventory: ['Persediaan barang dagang', 'Inventory'], cogs: ['Harga pokok penjualan', 'Cost of goods sold'],
  purchases: ['Pembelian (periodik)', 'Purchases (periodic)'], purchase_discount: ['Potongan pembelian (periodik)', 'Purchase discounts (periodic)'],
  freight_in: ['Beban angkut pembelian', 'Freight in'],
}
const kindNames: Record<string, [string, string]> = {
  sales_invoice: ['Faktur penjualan', 'Sales invoice'], purchase_invoice: ['Faktur pembelian', 'Purchase invoice'],
  customer_receipt: ['Penerimaan pelanggan', 'Customer receipt'], supplier_payment: ['Pembayaran pemasok', 'Supplier payment'],
  cash_in: ['Kas masuk', 'Cash in'], cash_out: ['Kas keluar', 'Cash out'],
}
export const transaksiErrors = (t: Translate): Record<string, string> => ({
  missing_contact: t('Pilih pelanggan atau pemasok. Faktur kredit selalu butuh nama kontak.', 'Choose a customer or supplier. A credit invoice always needs a contact.'),
  invalid_invoice: t('Faktur yang dipilih tidak ditemukan atau bukan milik kontak ini.', 'The chosen invoice was not found or belongs to another contact.'),
  over_settled: t('Jumlah yang dilunasi melebihi sisa tagihan faktur.', 'The amount applied is more than the invoice balance.'),
  duplicate_number: t('Nomor bukti ini sudah dipakai. Kosongkan nomor agar KAS memberi nomor otomatis.', 'This document number is already used. Leave it empty for an automatic number.'),
  document_settled: t('Faktur ini sudah dibayar sebagian atau lunas. Batalkan dulu penerimaan/pembayarannya.', 'This invoice already has payments. Void the receipt/payment first.'),
  stock_used: t('Barang dari pembelian ini sudah dijual atau dikeluarkan, jadi pembelian tidak dapat dibatalkan.', 'Stock from this purchase was already issued, so the purchase cannot be voided.'),
  follows_material: t('Sistem persediaan buku latihan mengikuti pengaturan materi dari guru.', 'A practice book follows the inventory system the teacher set for the material.'),
  invalid_document: t('Bukti tidak ditemukan atau sudah dibatalkan.', 'The document was not found or is already void.'),
  invalid_date: t('Tanggal bukti belum diisi atau tidak valid.', 'The document date is missing or invalid.'),
})
function message(t: Translate, raw: string) {
  const own = transaksiErrors(t)
  if (raw.startsWith('missing_link:')) {
    const key = raw.slice('missing_link:'.length)
    return t(`Akun terhubung "${t(...(linkNames[key] ?? [key, key]))}" belum ada. Pilih akunnya di menu Akun terhubung.`,
      `The linked account "${t(...(linkNames[key] ?? [key, key]))}" is not set. Choose it under Linked accounts.`)
  }
  if (raw === 'invalid_lines') return t('Periksa baris bukti: kuantitas harus lebih dari nol, harga dan diskon berupa angka, dan akun lawan tidak boleh akun kas yang sama.',
    'Check the document lines: quantity above zero, numeric price and discount, and the other account cannot be the same cash account.')
  return own[raw] ?? errorText(t, raw)
}
const failText = (t: Translate, e: unknown) => message(t, e instanceof Error ? e.message : String(e))

function useMoney() {
  const language = useContext(Language)
  return (value: bigint) => formatMoney(value, language)
}
const money0 = (value: string | null | undefined) => cents(String(value ?? '0'))

function useBook(company: string, version: number) {
  const db = supabase!
  const [book, setBook] = useState<Book | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [accounts, contacts, items, taxes, links] = await Promise.all([
          db.from('chart_of_accounts').select('code,name,kind,is_header,is_active').eq('company_id', company).order('code'),
          db.from('contacts').select('id,kind,code,name,address,discount_pct,discount_days,due_days,credit_limit').eq('company_id', company).order('code'),
          db.from('inventory_items').select('id,code,name,unit,method,sell_price,tax_code,sales_account,inventory_account,cogs_account').eq('company_id', company).order('code'),
          db.from('tax_codes').select('code,name,rate,dpp_num,dpp_den').order('sort'),
          db.rpc('kas_links', { target: company }),
        ])
        if (live) {
          setBook({ accounts: unwrap(accounts) as Account[], contacts: unwrap(contacts) as Contact[], items: unwrap(items) as Item[],
            taxes: unwrap(taxes) as TaxCode[], links: unwrap(links) as Links })
          setError('')
        }
      } catch (e) { if (live) setError(e instanceof Error ? e.message : String(e)) }
    })()
    return () => { live = false }
  }, [db, company, version])
  return { book, error }
}
const linkCodes = (links: Links) => Object.fromEntries(Object.entries(links.links).map(([k, v]) => [k, v.code ?? '']))
const postable = (accounts: Account[]) => accounts.filter(a => !a.is_header && a.is_active)
const accountLabel = (accounts: Account[], code: string) => { const a = accounts.find(x => x.code === code); return a ? `${a.code} ${a.name}` : code || '—' }

// onPosted: dipanggil setelah bukti disimpan atau dibatalkan (dipakai soal Mode Transaksi di halaman tugas).
export function Transaksi({ company, section, canPost, onPosted }: { company: string; section: TransaksiSection; canPost: boolean; onPosted?: () => void }) {
  const t = useT()
  const [version, setVersion] = useState(0)
  const { book, error } = useBook(company, version)
  const reload = () => { setVersion(v => v + 1); onPosted?.() }
  if (error) return <Notice error>{message(t, error)}</Notice>
  if (!book) return <p role="status">{t('Memuat…', 'Loading…')}</p>
  const props = { company, book, canPost, reload }
  const body: Record<TransaksiSection, ReactNode> = {
    sales: <InvoiceForm {...props} kind="sales_invoice"/>, purchases: <InvoiceForm {...props} kind="purchase_invoice"/>,
    receipts: <SettlementForm {...props} kind="customer_receipt"/>, payments: <SettlementForm {...props} kind="supplier_payment"/>,
    cashdocs: <CashForm {...props}/>, documents: <Documents {...props}/>, links: <LinkSettings {...props}/>, cards: <Cards {...props}/>,
  }
  return <div className="stack">
    <p className="muted">{book.links.inventory_system === 'perpetual'
      ? t('Persediaan perpetual: setiap penjualan langsung mencatat HPP dan mengurangi persediaan.', 'Perpetual inventory: every sale records cost of goods sold and reduces inventory.')
      : t('Persediaan periodik: pembelian dicatat ke akun Pembelian; HPP dihitung di akhir periode.', 'Periodic inventory: purchases go to the Purchases account; cost of goods sold is worked out at period end.')}</p>
    {body[section]}
  </div>
}
type FormProps = { company: string; book: Book; canPost: boolean; reload: () => void }

function JournalPreview({ rows, accounts, note }: { rows: JournalRow[]; accounts: Account[]; note?: string }) {
  const t = useT()
  const money = useMoney()
  const debit = rows.reduce((s, r) => s + r.debit, 0n), credit = rows.reduce((s, r) => s + r.credit, 0n)
  return <details open className="stack"><summary>{t('Jurnal yang akan dibuat KAS', 'Journal KAS will create')}</summary>
    <DataTable headers={[t('Akun', 'Account'), t('Debit', 'Debit'), t('Kredit', 'Credit')]} rows={[
      ...rows.map((r, i) => ({ key: String(i), cells: [<span className={r.credit ? 'indent' : undefined}>{accountLabel(accounts, r.account)}{r.contact ? ' · ' + t('buku pembantu', 'subledger') : ''}</span>,
        r.debit ? money(r.debit) : '', r.credit ? money(r.credit) : ''] })),
      { key: 'sum', cells: [<strong>{t('Jumlah', 'Total')}</strong>, <strong>{money(debit)}</strong>, <strong>{money(credit)}</strong>] }]}/>
    {note && <p className="muted">{note}</p>}
  </details>
}
function useRequest() {
  const [request, setRequest] = useState(() => crypto.randomUUID())
  return [request, () => setRequest(crypto.randomUUID())] as const
}
function CashSelect({ accounts, value, onChange }: { accounts: Account[]; value: string; onChange: (v: string) => void }) {
  const t = useT()
  return <Field label={t('Akun kas/bank', 'Cash/bank account')}><select value={value} onChange={e => onChange(e.target.value)}>
    {postable(accounts).filter(a => a.kind === 'asset' && (a.code.startsWith('1-11') || a.code.startsWith('1-12') || a.code === value))
      .map(a => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</select></Field>
}

// ------------------------------------------------------------------ Faktur penjualan / pembelian
type Row = DocLine & { key: string; item_id: string; description: string }
const blankRow = (tax: string): Row => ({ key: crypto.randomUUID(), item_id: '', account: '', description: '', qty: '1', price: '', discount_pct: '', tax_code: tax })

function InvoiceForm({ company, book, canPost, reload, kind }: FormProps & { kind: 'sales_invoice' | 'purchase_invoice' }) {
  const db = supabase!
  const t = useT()
  const money = useMoney()
  const sale = kind === 'sales_invoice'
  const links = linkCodes(book.links)
  const perpetual = book.links.inventory_system === 'perpetual'
  const contacts = book.contacts.filter(c => c.kind === (sale ? 'customer' : 'supplier'))
  const [request, renew] = useRequest()
  const [contact, setContact] = useState('')
  const [cash, setCash] = useState(false)
  const [cashAccount, setCashAccount] = useState(links.cash)
  const [date, setDate] = useState(today)
  const [number, setNumber] = useState('')
  const [reference, setReference] = useState('')
  const [memo, setMemo] = useState('')
  const [freight, setFreight] = useState('')
  const [rows, setRows] = useState<Row[]>(() => [blankRow(book.links.tax_code)])
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ text: string; error: boolean } | null>(null)
  const who = contacts.find(c => c.id === contact)
  const lineAccount = (r: Row) => {
    if (!r.item_id) return r.account
    const it = book.items.find(i => i.id === r.item_id)
    return sale ? it?.sales_account ?? '' : perpetual ? it?.inventory_account ?? '' : ''
  }
  const lines = rows.map(r => ({ ...r, account: lineAccount(r) }))
  const totals = invoiceTotals(lines, book.taxes, hundredths(freight || '0') ?? 0n)
  const journal = invoiceJournal(kind, lines, book.taxes, links, { cash, cashAccount, perpetual, freight: totals.freight })
  const patch = (key: string, change: Partial<Row>) => setRows(list => list.map(r => r.key === key ? { ...r, ...change } : r))
  const pickItem = (r: Row, id: string) => {
    const it = book.items.find(i => i.id === id)
    patch(r.key, { item_id: id, account: '', description: it?.name ?? '', tax_code: it?.tax_code ?? r.tax_code,
      price: sale && it?.sell_price && !r.price ? String(it.sell_price) : r.price })
  }
  const revenueOrCost = postable(book.accounts).filter(a => sale ? ['revenue', 'other_income'].includes(a.kind) : !['revenue', 'other_income', 'equity'].includes(a.kind))
  async function save() {
    setBusy(true); setResult(null)
    try {
      const doc = { kind, date, number, contact_id: contact || null, is_cash: cash, cash_account: cash ? cashAccount : null, reference, memo,
        freight: sale ? '0' : plain(totals.freight),
        lines: rows.map(r => ({ item_id: r.item_id || null, account_code: r.item_id ? null : r.account, description: r.description,
          qty: plain(hundredths(r.qty) ?? 0n), price: plain(hundredths(r.price || '0') ?? 0n), discount_pct: r.discount_pct ? plain(hundredths(r.discount_pct) ?? 0n) : '0',
          tax_code: r.tax_code || null })) }
      unwrap(await db.rpc('kas_document_post', { target: company, request, doc }))
      const saved = unwrap(await db.from('source_documents').select('number,total').eq('company_id', company).eq('id', request).single()) as { number: string; total: string }
      setResult({ text: t(`${saved.number} tersimpan. Total ${money(money0(saved.total))}, jurnalnya sudah masuk buku besar.`,
        `${saved.number} saved. Total ${money(money0(saved.total))}; its journal is in the ledger.`), error: false })
      setRows([blankRow(book.links.tax_code)]); setNumber(''); setReference(''); setMemo(''); setFreight(''); renew(); reload()
    } catch (e) { setResult({ text: failText(t, e), error: true }) } finally { setBusy(false) }
  }
  return <section className="panel stack">
    <h2>{sale ? t('Faktur penjualan', 'Sales invoice') : t('Faktur pembelian', 'Purchase invoice')}</h2>
    <div className="fields">
      <Field label={sale ? t('Pelanggan', 'Customer') : t('Pemasok', 'Supplier')}><select value={contact} onChange={e => setContact(e.target.value)}>
        <option value="">{cash ? t('— tanpa nama (tunai) —', '— no name (cash) —') : t('— pilih —', '— choose —')}</option>
        {contacts.map(c => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select></Field>
      <Field label={t('Tanggal', 'Date')}><input type="date" value={date} onChange={e => setDate(e.target.value)}/></Field>
      <Field label={t('Nomor bukti', 'Document number')}><input value={number} maxLength={40} placeholder={t('Otomatis', 'Automatic')} onChange={e => setNumber(e.target.value)}/></Field>
      <Field label={t('Referensi (no. nota/faktur pemasok)', 'Reference')}><input value={reference} maxLength={120} onChange={e => setReference(e.target.value)}/></Field>
    </div>
    <div className="fields">
      <label className="choice"><input type="checkbox" checked={cash} onChange={e => setCash(e.target.checked)}/>
        <span>{sale ? t('Dibayar tunai (tidak masuk piutang)', 'Paid in cash (no receivable)') : t('Dibayar tunai (tidak masuk utang)', 'Paid in cash (no payable)')}</span></label>
      {cash && <CashSelect accounts={book.accounts} value={cashAccount} onChange={setCashAccount}/>}
    </div>
    {who && !cash && (who.discount_pct || who.due_days) && <p className="muted">{t('Syarat pembayaran', 'Terms')}: {who.discount_pct ? `${Number(who.discount_pct)}/${who.discount_days ?? 0}, ` : ''}n/{who.due_days ?? 0}</p>}
    <div className="table-scroll"><table className="doc-lines">
      <thead><tr><th>{t('Barang / akun', 'Item / account')}</th><th>{t('Keterangan', 'Description')}</th><th className="num">{t('Kuantitas', 'Qty')}</th>
        <th className="num">{t('Harga', 'Price')}</th><th className="num">{t('Diskon %', 'Disc %')}</th><th>{t('Pajak', 'Tax')}</th><th className="num">{t('Jumlah', 'Amount')}</th><th/></tr></thead>
      <tbody>{rows.map((r, i) => <tr key={r.key}>
        <td><select value={r.item_id ? 'i:' + r.item_id : r.account ? 'a:' + r.account : ''} aria-label={t('Barang atau akun', 'Item or account')}
          onChange={e => { const v = e.target.value; if (v.startsWith('i:')) pickItem(r, v.slice(2)); else patch(r.key, { item_id: '', account: v.slice(2) }) }}>
          <option value="">{t('— pilih —', '— choose —')}</option>
          {book.items.length > 0 && <optgroup label={t('Barang', 'Items')}>{book.items.map(it => <option key={it.id} value={'i:' + it.id}>{it.code} {it.name}</option>)}</optgroup>}
          <optgroup label={t('Akun', 'Accounts')}>{revenueOrCost.map(a => <option key={a.code} value={'a:' + a.code}>{a.code} {a.name}</option>)}</optgroup>
        </select></td>
        <td><input value={r.description} maxLength={200} aria-label={t('Keterangan', 'Description')} onChange={e => patch(r.key, { description: e.target.value })}/></td>
        <td><AmountInput value={r.qty} aria-label={t('Kuantitas', 'Quantity')} onChange={v => patch(r.key, { qty: v })}/></td>
        <td><AmountInput value={r.price} calculator aria-label={t('Harga', 'Price')} onChange={v => patch(r.key, { price: v })}/></td>
        <td><AmountInput value={r.discount_pct} aria-label={t('Diskon persen', 'Discount percent')} onChange={v => patch(r.key, { discount_pct: v })}/></td>
        <td><select value={r.tax_code} aria-label={t('Kode pajak', 'Tax code')} onChange={e => patch(r.key, { tax_code: e.target.value })}>
          <option value="">{t('Tanpa pajak', 'No tax')}</option>{book.taxes.map(x => <option key={x.code} value={x.code}>{x.name}</option>)}</select></td>
        <td className="num">{money(totals.amounts[i] ?? lineAmount(r))}</td>
        <td>{rows.length > 1 && <button className="icon-button" type="button" aria-label={t('Hapus baris', 'Remove line')} onClick={() => setRows(list => list.filter(x => x.key !== r.key))}><Trash2 size={16}/></button>}</td>
      </tr>)}</tbody></table></div>
    <div className="actions"><button className="secondary" type="button" onClick={() => setRows(list => [...list, blankRow(book.links.tax_code)])}><Plus size={16}/> {t('Tambah baris', 'Add line')}</button></div>
    <table className="statement doc-totals"><tbody>
      <tr><td>{t('Subtotal', 'Subtotal')}</td><td className="num">{money(totals.subtotal)}</td></tr>
      {totals.taxes.filter(x => x.tax).map(x => <tr key={x.code}><td>{book.taxes.find(c => c.code === x.code)?.name ?? x.code}
        {x.dpp !== x.base ? ` · DPP ${money(x.dpp)}` : ''}</td><td className="num">{money(x.tax)}</td></tr>)}
      {!sale && <tr><td>{t('Ongkos angkut', 'Freight')}</td><td className="num"><AmountInput value={freight} aria-label={t('Ongkos angkut', 'Freight')} onChange={setFreight}/></td></tr>}
      <tr className="grand"><td><strong>{t('Total faktur', 'Invoice total')}</strong></td><td className="num"><strong>{money(totals.total)}</strong></td></tr>
    </tbody></table>
    <Field label={t('Catatan', 'Memo')}><input value={memo} maxLength={240} onChange={e => setMemo(e.target.value)}/></Field>
    <JournalPreview rows={journal} accounts={book.accounts} note={sale && perpetual && rows.some(r => r.item_id)
      ? t('HPP dan pengurangan persediaan dihitung dari kartu persediaan saat bukti disimpan.', 'Cost of goods sold and the inventory reduction are taken from the stock card when you save.') : undefined}/>
    {canPost && <div className="actions"><button className="primary" disabled={busy} onClick={() => void save()}>{busy ? t('Menyimpan…', 'Saving…') : t('Simpan bukti', 'Save document')}</button></div>}
    {result && <Notice error={result.error}>{result.text}</Notice>}
  </section>
}

// ------------------------------------------------------------------ Penerimaan pelanggan / pembayaran pemasok
type OpenItem = { invoice_id: string | null; number: string; doc_date: string; total: string; outstanding: string }
function SettlementForm({ company, book, canPost, reload, kind }: FormProps & { kind: 'customer_receipt' | 'supplier_payment' }) {
  const db = supabase!
  const t = useT()
  const money = useMoney()
  const receipt = kind === 'customer_receipt'
  const links = linkCodes(book.links)
  const contacts = book.contacts.filter(c => c.kind === (receipt ? 'customer' : 'supplier'))
  const [request, renew] = useRequest()
  const [contact, setContact] = useState('')
  const [date, setDate] = useState(today)
  const [number, setNumber] = useState('')
  const [reference, setReference] = useState('')
  const [cashAccount, setCashAccount] = useState(links.cash)
  const [open, setOpen] = useState<OpenItem[]>([])
  const [pay, setPay] = useState<Record<string, { applied: string; discount: string }>>({})
  const [version, setVersion] = useState(0)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ text: string; error: boolean } | null>(null)
  const who = contacts.find(c => c.id === contact)
  useEffect(() => {
    if (!contact) { setOpen([]); return }
    let live = true
    void db.rpc('kas_open_items', { target: company, contact }).then(r => { if (live) { setOpen(r.error ? [] : (r.data ?? []) as OpenItem[]); setPay({}) } })
    return () => { live = false }
  }, [db, company, contact, version])
  const key = (o: OpenItem) => o.invoice_id ?? 'saldo-awal'
  const chosen = open.filter(o => pay[key(o)] && (hundredths(pay[key(o)].applied || '0') ?? 0n) > 0n)
  const applied = chosen.reduce((s, o) => s + (hundredths(pay[key(o)].applied) ?? 0n), 0n)
  const discount = chosen.reduce((s, o) => s + (hundredths(pay[key(o)].discount || '0') ?? 0n), 0n)
  const journal = settlementJournal(kind, applied, discount, links, { cashAccount, perpetual: book.links.inventory_system === 'perpetual' })
  const fill = (o: OpenItem) => {
    const rest = money0(o.outstanding)
    const disc = o.invoice_id ? earlyDiscount(rest, who?.discount_pct ?? null, who?.discount_days ?? null, o.doc_date, date) : 0n
    setPay(p => ({ ...p, [key(o)]: { applied: plain(rest), discount: disc ? plain(disc) : '' } }))
  }
  async function save() {
    setBusy(true); setResult(null)
    try {
      const doc = { kind, date, number, contact_id: contact || null, cash_account: cashAccount, reference,
        settlements: chosen.map(o => ({ invoice_id: o.invoice_id, applied: plain(hundredths(pay[key(o)].applied) ?? 0n),
          discount: plain(hundredths(pay[key(o)].discount || '0') ?? 0n) })) }
      unwrap(await db.rpc('kas_document_post', { target: company, request, doc }))
      const saved = unwrap(await db.from('source_documents').select('number,total').eq('company_id', company).eq('id', request).single()) as { number: string; total: string }
      setResult({ text: t(`${saved.number} tersimpan. Uang ${receipt ? 'diterima' : 'dibayar'} ${money(money0(saved.total))}.`,
        `${saved.number} saved. Cash ${receipt ? 'received' : 'paid'} ${money(money0(saved.total))}.`), error: false })
      setNumber(''); setReference(''); renew(); setVersion(v => v + 1); reload()
    } catch (e) { setResult({ text: failText(t, e), error: true }) } finally { setBusy(false) }
  }
  return <section className="panel stack">
    <h2>{receipt ? t('Penerimaan dari pelanggan', 'Customer receipt') : t('Pembayaran kepada pemasok', 'Supplier payment')}</h2>
    <div className="fields">
      <Field label={receipt ? t('Pelanggan', 'Customer') : t('Pemasok', 'Supplier')}><select value={contact} onChange={e => setContact(e.target.value)}>
        <option value="">{t('— pilih —', '— choose —')}</option>{contacts.map(c => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select></Field>
      <Field label={t('Tanggal', 'Date')}><input type="date" value={date} onChange={e => setDate(e.target.value)}/></Field>
      <CashSelect accounts={book.accounts} value={cashAccount} onChange={setCashAccount}/>
      <Field label={t('Nomor bukti', 'Document number')}><input value={number} maxLength={40} placeholder={t('Otomatis', 'Automatic')} onChange={e => setNumber(e.target.value)}/></Field>
      <Field label={t('Referensi', 'Reference')}><input value={reference} maxLength={120} onChange={e => setReference(e.target.value)}/></Field>
    </div>
    {contact && (open.length
      ? <div className="table-scroll"><table className="doc-lines">
          <thead><tr><th>{t('Faktur', 'Invoice')}</th><th>{t('Tanggal', 'Date')}</th><th className="num">{t('Sisa tagihan', 'Balance')}</th>
            <th className="num">{t('Dilunasi', 'Applied')}</th><th className="num">{t('Potongan', 'Discount')}</th><th/></tr></thead>
          <tbody>{open.map(o => <tr key={key(o)}>
            <td>{o.invoice_id ? o.number : t('Saldo awal', 'Opening balance')}</td><td className="nowrap">{o.doc_date}</td>
            <td className="num">{money(money0(o.outstanding))}</td>
            <td><AmountInput value={pay[key(o)]?.applied ?? ''} aria-label={t('Dilunasi', 'Applied')}
              onChange={v => setPay(p => ({ ...p, [key(o)]: { applied: v, discount: p[key(o)]?.discount ?? '' } }))}/></td>
            <td><AmountInput value={pay[key(o)]?.discount ?? ''} aria-label={t('Potongan', 'Discount')}
              onChange={v => setPay(p => ({ ...p, [key(o)]: { applied: p[key(o)]?.applied ?? '', discount: v } }))}/></td>
            <td><button className="link-button" type="button" onClick={() => fill(o)}>{t('Lunasi', 'Pay in full')}</button></td>
          </tr>)}</tbody></table></div>
      : <p className="empty">{t('Kontak ini tidak punya tagihan terbuka.', 'This contact has no open invoices.')}</p>)}
    {who?.discount_pct && <p className="muted">{t(`Tombol Lunasi mengisi potongan ${Number(who.discount_pct)}% bila tanggal bayar masih dalam ${who.discount_days ?? 0} hari sejak faktur.`,
      `Pay in full fills a ${Number(who.discount_pct)}% discount when the payment date is within ${who.discount_days ?? 0} days of the invoice.`)}</p>}
    <table className="statement doc-totals"><tbody>
      <tr><td>{t('Dilunasi', 'Applied')}</td><td className="num">{money(applied)}</td></tr>
      <tr><td>{t('Potongan tunai', 'Cash discount')}</td><td className="num">{money(discount)}</td></tr>
      <tr className="grand"><td><strong>{receipt ? t('Uang diterima', 'Cash received') : t('Uang dibayar', 'Cash paid')}</strong></td><td className="num"><strong>{money(applied - discount)}</strong></td></tr>
    </tbody></table>
    {applied > 0n && <JournalPreview rows={journal} accounts={book.accounts}/>}
    {canPost && <div className="actions"><button className="primary" disabled={busy || !chosen.length} onClick={() => void save()}>{busy ? t('Menyimpan…', 'Saving…') : t('Simpan bukti', 'Save document')}</button></div>}
    {result && <Notice error={result.error}>{result.text}</Notice>}
  </section>
}

// ------------------------------------------------------------------ Kas masuk / kas keluar
type CashRow = { key: string; account: string; description: string; amount: string }
const blankCash = (): CashRow => ({ key: crypto.randomUUID(), account: '', description: '', amount: '' })
function CashForm({ company, book, canPost, reload }: FormProps) {
  const db = supabase!
  const t = useT()
  const money = useMoney()
  const links = linkCodes(book.links)
  const [kind, setKind] = useState<'cash_in' | 'cash_out'>('cash_out')
  const [request, renew] = useRequest()
  const [date, setDate] = useState(today)
  const [number, setNumber] = useState('')
  const [reference, setReference] = useState('')
  const [memo, setMemo] = useState('')
  const [contact, setContact] = useState('')
  const [cashAccount, setCashAccount] = useState(links.cash)
  const [rows, setRows] = useState<CashRow[]>(() => [blankCash()])
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ text: string; error: boolean } | null>(null)
  const parsed = rows.map(r => ({ account: r.account, amount: hundredths(r.amount || '0') ?? 0n }))
  const total = parsed.reduce((s, r) => s + r.amount, 0n)
  const journal = cashJournal(kind, parsed.filter(r => r.account), cashAccount)
  const patch = (key: string, change: Partial<CashRow>) => setRows(list => list.map(r => r.key === key ? { ...r, ...change } : r))
  async function save() {
    setBusy(true); setResult(null)
    try {
      const doc = { kind, date, number, contact_id: contact || null, cash_account: cashAccount, reference, memo,
        lines: rows.map(r => ({ account_code: r.account, description: r.description, amount: plain(hundredths(r.amount || '0') ?? 0n) })) }
      unwrap(await db.rpc('kas_document_post', { target: company, request, doc }))
      const saved = unwrap(await db.from('source_documents').select('number,total').eq('company_id', company).eq('id', request).single()) as { number: string; total: string }
      setResult({ text: t(`${saved.number} tersimpan, ${money(money0(saved.total))}.`, `${saved.number} saved, ${money(money0(saved.total))}.`), error: false })
      setRows([blankCash()]); setNumber(''); setReference(''); setMemo(''); renew(); reload()
    } catch (e) { setResult({ text: failText(t, e), error: true }) } finally { setBusy(false) }
  }
  return <section className="panel stack">
    <div className="actions" role="tablist">
      <button className={kind === 'cash_out' ? 'primary' : 'secondary'} onClick={() => setKind('cash_out')}>{t('Kas keluar', 'Cash out')}</button>
      <button className={kind === 'cash_in' ? 'primary' : 'secondary'} onClick={() => setKind('cash_in')}>{t('Kas masuk', 'Cash in')}</button>
    </div>
    <p className="muted">{kind === 'cash_out'
      ? t('Untuk pengeluaran selain membayar pemasok: beban, prive, pembelian aset, setoran ke bank.', 'For payments other than suppliers: expenses, drawings, asset purchases, bank deposits.')
      : t('Untuk penerimaan selain dari pelanggan: setoran modal, pinjaman, pendapatan lain.', 'For receipts other than customers: owner capital, loans, other income.')}</p>
    <div className="fields">
      <Field label={t('Tanggal', 'Date')}><input type="date" value={date} onChange={e => setDate(e.target.value)}/></Field>
      <CashSelect accounts={book.accounts} value={cashAccount} onChange={setCashAccount}/>
      <Field label={t('Nomor bukti', 'Document number')}><input value={number} maxLength={40} placeholder={t('Otomatis', 'Automatic')} onChange={e => setNumber(e.target.value)}/></Field>
      <Field label={t('Referensi', 'Reference')}><input value={reference} maxLength={120} onChange={e => setReference(e.target.value)}/></Field>
      <Field label={t('Kontak (opsional)', 'Contact (optional)')}><select value={contact} onChange={e => setContact(e.target.value)}>
        <option value="">—</option>{book.contacts.map(c => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select></Field>
    </div>
    <div className="table-scroll"><table className="doc-lines">
      <thead><tr><th>{t('Akun lawan', 'Account')}</th><th>{t('Keterangan', 'Description')}</th><th className="num">{t('Jumlah', 'Amount')}</th><th/></tr></thead>
      <tbody>{rows.map(r => <tr key={r.key}>
        <td><select value={r.account} aria-label={t('Akun', 'Account')} onChange={e => patch(r.key, { account: e.target.value })}>
          <option value="">{t('— pilih —', '— choose —')}</option>
          {postable(book.accounts).filter(a => a.code !== cashAccount).map(a => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</select></td>
        <td><input value={r.description} maxLength={200} aria-label={t('Keterangan', 'Description')} onChange={e => patch(r.key, { description: e.target.value })}/></td>
        <td><AmountInput value={r.amount} calculator aria-label={t('Jumlah', 'Amount')} onChange={v => patch(r.key, { amount: v })}/></td>
        <td>{rows.length > 1 && <button className="icon-button" type="button" aria-label={t('Hapus baris', 'Remove line')} onClick={() => setRows(list => list.filter(x => x.key !== r.key))}><Trash2 size={16}/></button>}</td>
      </tr>)}</tbody></table></div>
    <div className="actions"><button className="secondary" type="button" onClick={() => setRows(list => [...list, blankCash()])}><Plus size={16}/> {t('Tambah baris', 'Add line')}</button></div>
    <p><strong>{t('Total', 'Total')}: {money(total)}</strong></p>
    <Field label={t('Catatan', 'Memo')}><input value={memo} maxLength={240} onChange={e => setMemo(e.target.value)}/></Field>
    {total > 0n && <JournalPreview rows={journal} accounts={book.accounts}/>}
    {canPost && <div className="actions"><button className="primary" disabled={busy} onClick={() => void save()}>{busy ? t('Menyimpan…', 'Saving…') : t('Simpan bukti', 'Save document')}</button></div>}
    {result && <Notice error={result.error}>{result.text}</Notice>}
  </section>
}

// ------------------------------------------------------------------ Daftar bukti
type DocRow = { id: string; kind: string; number: string; doc_date: string; contact_name: string | null; is_cash: boolean; total: string
  outstanding: string | null; status: 'posted' | 'void'; reference: string; memo: string; entry_id: string | null; void_entry_id: string | null }
type DocJournalLine = { entry_id: string; line_no: number; account_code: string; debit: string; credit: string }
function Documents({ company, book, canPost, reload }: FormProps) {
  const db = supabase!
  const t = useT()
  const money = useMoney()
  const [docs, setDocs] = useState<DocRow[]>([])
  const [filter, setFilter] = useState('')
  const [voiding, setVoiding] = useState<{ id: string; date: string } | null>(null)
  const [version, setVersion] = useState(0)
  const [result, setResult] = useState<{ text: string; error: boolean } | null>(null)
  useEffect(() => {
    let live = true
    void db.rpc('kas_documents', { target: company }).then(r => { if (live) { if (r.error) setResult({ text: message(t, r.error.message), error: true }); else setDocs((r.data ?? []) as DocRow[]) } })
    return () => { live = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, company, version])
  // Jurnal bukti tampil tepat di bawah barisnya saat nomor bukti diklik (guru dan murid bisa mengecek bukti beserta jurnalnya).
  const [openDocs, setOpenDocs] = useState<Set<string>>(() => new Set())
  const [docLines, setDocLines] = useState<Record<string, DocJournalLine[]>>({})
  const [linesError, setLinesError] = useState('')
  useEffect(() => { setDocLines({}) }, [docs])
  useEffect(() => {
    const entries = docs.filter(d => openDocs.has(d.id)).flatMap(d => [d.entry_id, d.void_entry_id]).filter((x): x is string => !!x && !docLines[x])
    if (!entries.length) return
    let live = true
    setLinesError('')
    void (async () => {
      const got: Record<string, DocJournalLine[]> = Object.fromEntries(entries.map(id => [id, []]))
      for (let i = 0; i < entries.length; i += 100) {
        const ids = entries.slice(i, i + 100)
        for (let from = 0; ; from += 1000) {
          const r = await db.from('journal_lines').select('entry_id,line_no,account_code,debit::text,credit::text').eq('company_id', company).in('entry_id', ids)
            .order('entry_id').order('line_no').range(from, from + 999)
          if (!live) return
          if (r.error) { setLinesError(message(t, r.error.message)); return }
          const rows = (r.data ?? []) as DocJournalLine[]
          for (const l of rows) got[l.entry_id]?.push(l)
          if (rows.length < 1000) break
        }
      }
      if (live) setDocLines(old => ({ ...old, ...got }))
    })()
    return () => { live = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, company, openDocs, docs, docLines])
  const toggleDoc = (id: string) => setOpenDocs(old => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const accountName = (code: string) => { const a = book.accounts.find(x => x.code === code); return a?.name ?? '' }
  const docDetail = (d: DocRow) => {
    if (!openDocs.has(d.id)) return undefined
    if (linesError) return <Notice error>{linesError}</Notice>
    const ids = [d.entry_id, d.void_entry_id].filter((x): x is string => !!x)
    if (ids.some(id => !docLines[id])) return <p role="status">{t('Memuat…', 'Loading…')}</p>
    const part = (entry: string | null, title: string) => {
      const lines = entry ? docLines[entry] ?? [] : []
      return entry && lines.length ? <div className="stack" key={entry}><strong>{title}</strong>
        <DataTable headers={[t('Kode', 'Code'), t('Akun', 'Account'), t('Debit', 'Debit'), t('Kredit', 'Credit')]}
          rows={lines.map(l => ({ key: l.entry_id + ':' + l.line_no, cells: [l.account_code, accountName(l.account_code),
            money0(l.debit) ? money(money0(l.debit)) : '', money0(l.credit) ? money(money0(l.credit)) : ''] }))}/></div> : null
    }
    const main = part(d.entry_id, t(`Jurnal bukti ${d.number}`, `Journal for ${d.number}`))
    return <div className="stack journal-detail">{main ?? <p className="muted">{t('Bukti ini belum punya jurnal.', 'This document has no journal yet.')}</p>}
      {part(d.void_entry_id, t('Jurnal pembatalan', 'Void entry'))}</div>
  }
  const shown = docs.filter(d => !filter || d.kind === filter)
  async function voidDoc() {
    if (!voiding) return
    setResult(null)
    try {
      unwrap(await db.rpc('kas_document_void', { target: company, document: voiding.id, request: crypto.randomUUID(), on_date: voiding.date }))
      setResult({ text: t('Bukti dibatalkan dengan jurnal pembalik.', 'Document voided with a reversing entry.'), error: false })
      setVoiding(null); setVersion(v => v + 1); reload()
    } catch (e) { setResult({ text: failText(t, e), error: true }) }
  }
  return <section className="panel stack">
    <div className="actions spread"><h2>{t('Daftar bukti', 'Documents')}</h2>
      <Field label={t('Jenis', 'Type')}><select value={filter} onChange={e => setFilter(e.target.value)}><option value="">{t('Semua', 'All')}</option>
        {Object.entries(kindNames).map(([k, v]) => <option key={k} value={k}>{t(...v)}</option>)}</select></Field></div>
    {shown.length > 0 && <div className="actions spread"><p className="muted">{t('Klik nomor bukti untuk melihat jurnalnya.', 'Click a document number to see its journal.')}</p>
      <button className="secondary" onClick={() => setOpenDocs(old => shown.every(d => old.has(d.id)) ? new Set() : new Set(shown.map(d => d.id)))}>
        {shown.every(d => openDocs.has(d.id)) ? t('Tutup semua jurnal', 'Collapse all') : t('Tampilkan semua jurnal', 'Expand all')}</button></div>}
    <DataTable headers={[t('Tanggal', 'Date'), t('Nomor', 'Number'), t('Jenis', 'Type'), t('Kontak', 'Contact'), t('Total', 'Total'), t('Sisa', 'Balance'), t('Status', 'Status'), '']}
      rows={shown.map(d => ({ key: d.id, detail: docDetail(d), cells: [d.doc_date,
        <button className="link-button" aria-expanded={openDocs.has(d.id)} onClick={() => toggleDoc(d.id)}>{d.number}</button>, t(...(kindNames[d.kind] ?? [d.kind, d.kind])) + (d.is_cash && d.kind.endsWith('invoice') ? t(' · tunai', ' · cash') : ''),
        d.contact_name ?? '—', money(money0(d.total)), d.outstanding === null ? '' : money(money0(d.outstanding)),
        d.status === 'void' ? <span className="badge">{t('Dibatalkan', 'Void')}</span> : d.outstanding !== null && money0(d.outstanding) === 0n
          ? <span className="badge good">{t('Lunas', 'Paid')}</span> : <span className="badge">{t('Diposting', 'Posted')}</span>,
        canPost && d.status === 'posted' ? (voiding?.id === d.id
          ? <span className="badges"><input type="date" value={voiding.date} aria-label={t('Tanggal pembatalan', 'Void date')} onChange={e => setVoiding({ id: d.id, date: e.target.value })}/>
              <button className="primary" onClick={() => void voidDoc()}>{t('Batalkan bukti', 'Void')}</button>
              <button className="link-button" onClick={() => setVoiding(null)}>{t('Tutup', 'Close')}</button></span>
          : <button className="link-button" onClick={() => setVoiding({ id: d.id, date: d.doc_date })}>{t('Batalkan', 'Void')}</button>) : ''] }))}/>
    <p className="muted">{t('Membatalkan bukti membuat jurnal pembalik; bukti aslinya tetap tercatat sebagai jejak.', 'Voiding creates a reversing entry; the original stays on record.')}</p>
    {result && <Notice error={result.error}>{result.text}</Notice>}
  </section>
}

// ------------------------------------------------------------------ Akun terhubung
function LinkSettings({ company, book, canPost, reload }: FormProps) {
  const db = supabase!
  const t = useT()
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(book.links.links).map(([k, v]) => [k, v.chosen ? v.code ?? '' : ''])))
  const [result, setResult] = useState<{ text: string; error: boolean } | null>(null)
  const accounts = postable(book.accounts)
  async function save() {
    setResult(null)
    try {
      unwrap(await db.rpc('kas_links_set', { target: company, links: draft }))
      setResult({ text: t('Akun terhubung disimpan.', 'Linked accounts saved.'), error: false }); reload()
    } catch (e) { setResult({ text: failText(t, e), error: true }) }
  }
  async function setSystem(system: string) {
    setResult(null)
    try { unwrap(await db.rpc('kas_company_inventory_system', { target: company, system })); reload() }
    catch (e) { setResult({ text: failText(t, e), error: true }) }
  }
  return <section className="panel stack">
    <h2>{t('Akun terhubung', 'Linked accounts')}</h2>
    <p className="muted">{t('Akun yang dipakai KAS saat membuat jurnal dari bukti. "Otomatis" berarti KAS menebak dari nama akun di daftar akun.',
      'The accounts KAS uses when it turns documents into journals. "Automatic" means KAS picks one from the account names.')}</p>
    <div className="fields">
      <Field label={t('Sistem persediaan', 'Inventory system')}><select value={book.links.inventory_system} disabled={!canPost || book.links.follows_material}
        onChange={e => void setSystem(e.target.value)}><option value="periodic">{t('Periodik', 'Periodic')}</option><option value="perpetual">{t('Perpetual', 'Perpetual')}</option></select></Field>
      <Field label={t('Kode pajak bawaan', 'Default tax code')}><input readOnly value={book.taxes.find(x => x.code === book.links.tax_code)?.name ?? book.links.tax_code}/></Field>
    </div>
    {book.links.follows_material && <p className="muted">{t('Sistem persediaan dan kode pajak buku latihan ini diatur guru per materi.', 'This practice book follows the inventory system and tax code the teacher set for the material.')}</p>}
    <DataTable headers={[t('Fungsi', 'Purpose'), t('Akun', 'Account')]} rows={Object.keys(linkNames).map(k => ({ key: k, cells: [t(...linkNames[k]),
      <select value={draft[k] ?? ''} disabled={!canPost} aria-label={t(...linkNames[k])} onChange={e => setDraft(d => ({ ...d, [k]: e.target.value }))}>
        <option value="">{t('Otomatis', 'Automatic')}{!book.links.links[k]?.chosen && book.links.links[k]?.code ? `: ${accountLabel(book.accounts, book.links.links[k].code!)}` : !book.links.links[k]?.code ? t(': belum ada', ': none') : ''}</option>
        {accounts.map(a => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</select>] }))}/>
    {canPost && <div className="actions"><button className="primary" onClick={() => void save()}>{t('Simpan akun terhubung', 'Save linked accounts')}</button></div>}
    {result && <Notice error={result.error}>{result.text}</Notice>}
  </section>
}

// ------------------------------------------------------------------ Kartu pelanggan, pemasok, barang
function Cards({ company, book, canPost, reload }: FormProps) {
  const db = supabase!
  const t = useT()
  const [tab, setTab] = useState<'customer' | 'supplier' | 'item'>('customer')
  const [editing, setEditing] = useState('')
  const [result, setResult] = useState<{ text: string; error: boolean } | null>(null)
  const accounts = postable(book.accounts)
  const list = useMemo(() => book.contacts.filter(c => c.kind === tab), [book.contacts, tab])
  const run = async (work: () => Promise<unknown>, done: string) => {
    setResult(null)
    try { await work(); setResult({ text: done, error: false }); setEditing(''); reload() } catch (e) { setResult({ text: failText(t, e), error: true }) }
  }
  const val = (form: FormData, k: string) => String(form.get(k) ?? '').trim()
  const accountSelect = (name: string, value: string | null, label: string) => <Field label={label}><select name={name} defaultValue={value ?? ''}>
    <option value="">{t('Akun terhubung', 'Linked account')}</option>{accounts.map(a => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</select></Field>
  return <section className="panel stack">
    <div className="actions" role="tablist">
      {(['customer', 'supplier', 'item'] as const).map(k => <button key={k} className={tab === k ? 'primary' : 'secondary'} onClick={() => { setTab(k); setEditing('') }}>
        {k === 'customer' ? t('Pelanggan', 'Customers') : k === 'supplier' ? t('Pemasok', 'Suppliers') : t('Barang', 'Items')}</button>)}
    </div>
    {tab !== 'item' && <>
      <DataTable headers={[t('Kode', 'Code'), t('Nama', 'Name'), t('Syarat', 'Terms'), t('Batas kredit', 'Credit limit'), '']} rows={list.map(c => ({ key: c.id, cells: [c.code, c.name,
        c.discount_pct || c.due_days ? `${c.discount_pct ? `${Number(c.discount_pct)}/${c.discount_days ?? 0}, ` : ''}n/${c.due_days ?? 0}` : '—',
        c.credit_limit ? formatMoney(money0(c.credit_limit), 'id') : '—',
        canPost ? <button className="link-button" onClick={() => setEditing(editing === c.id ? '' : c.id)}>{editing === c.id ? t('Tutup', 'Close') : t('Ubah kartu', 'Edit card')}</button> : ''] }))}/>
      {editing && (() => { const c = list.find(x => x.id === editing)!; return <form key={c.id} className="stack" onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget)
        void run(async () => unwrap(await db.rpc('kas_contact_details', { target: company, contact: c.id, details: { address: val(f, 'address'), discount_pct: val(f, 'discount_pct'),
          discount_days: val(f, 'discount_days'), due_days: val(f, 'due_days'), credit_limit: val(f, 'credit_limit') } })), t('Kartu disimpan.', 'Card saved.')) }}>
        <h3>{c.code} {c.name}</h3>
        <div className="fields">
          <Field label={t('Alamat', 'Address')}><input name="address" maxLength={200} defaultValue={c.address ?? ''}/></Field>
          <Field label={t('Potongan tunai %', 'Cash discount %')}><input name="discount_pct" inputMode="decimal" defaultValue={c.discount_pct ? String(Number(c.discount_pct)) : ''} placeholder="2"/></Field>
          <Field label={t('Dalam … hari', 'Within … days')}><input name="discount_days" inputMode="numeric" defaultValue={c.discount_days ?? ''} placeholder="10"/></Field>
          <Field label={t('Jatuh tempo (hari)', 'Due in (days)')}><input name="due_days" inputMode="numeric" defaultValue={c.due_days ?? ''} placeholder="30"/></Field>
          <Field label={t('Batas kredit', 'Credit limit')}><AmountInput name="credit_limit" defaultValue={c.credit_limit ?? ''}/></Field>
        </div><div className="actions"><button className="primary" type="submit">{t('Simpan kartu', 'Save card')}</button></div></form> })()}
      {canPost && <details><summary>{tab === 'customer' ? t('Tambah pelanggan', 'Add customer') : t('Tambah pemasok', 'Add supplier')}</summary>
        <form className="stack" onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget); const form = e.currentTarget
          void run(async () => { unwrap(await db.rpc('kas_contact_save', { target: company, contact: null, contact_kind: tab, contact_code: val(f, 'code'), contact_name: val(f, 'name') })); form.reset() },
            t('Kontak ditambahkan.', 'Contact added.')) }}>
          <div className="fields"><Field label={t('Kode', 'Code')}><input name="code" required maxLength={20} pattern="[A-Za-z0-9._\-]{1,20}" placeholder={tab === 'customer' ? 'P01' : 'S01'}/></Field>
            <Field label={t('Nama', 'Name')}><input name="name" required maxLength={120}/></Field></div>
          <div className="actions"><button className="primary" type="submit">{t('Simpan', 'Save')}</button></div></form></details>}
    </>}
    {tab === 'item' && <>
      <DataTable headers={[t('Kode', 'Code'), t('Nama', 'Name'), t('Harga jual', 'Selling price'), t('Pajak', 'Tax'), t('Metode', 'Method'), '']} rows={book.items.map(it => ({ key: it.id, cells: [it.code, it.name,
        it.sell_price ? formatMoney(money0(it.sell_price), 'id') : '—', book.taxes.find(x => x.code === it.tax_code)?.name ?? '—', it.method === 'fifo' ? 'FIFO' : t('Rata-rata', 'Average'),
        canPost ? <button className="link-button" onClick={() => setEditing(editing === it.id ? '' : it.id)}>{editing === it.id ? t('Tutup', 'Close') : t('Ubah kartu', 'Edit card')}</button> : ''] }))}/>
      {editing && (() => { const it = book.items.find(x => x.id === editing)!; return <form key={it.id} className="stack" onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget)
        void run(async () => unwrap(await db.rpc('kas_item_details', { target: company, item: it.id, details: { sell_price: val(f, 'sell_price'), tax_code: val(f, 'tax_code'),
          sales_account: val(f, 'sales_account'), inventory_account: val(f, 'inventory_account'), cogs_account: val(f, 'cogs_account') } })), t('Kartu barang disimpan.', 'Item card saved.')) }}>
        <h3>{it.code} {it.name}</h3>
        <div className="fields">
          <Field label={t('Harga jual', 'Selling price')}><AmountInput name="sell_price" defaultValue={it.sell_price ?? ''}/></Field>
          <Field label={t('Kode pajak', 'Tax code')}><select name="tax_code" defaultValue={it.tax_code ?? ''}><option value="">{t('Bawaan materi', 'Material default')}</option>
            {book.taxes.map(x => <option key={x.code} value={x.code}>{x.name}</option>)}</select></Field>
          {accountSelect('sales_account', it.sales_account, t('Akun penjualan', 'Sales account'))}
          {accountSelect('inventory_account', it.inventory_account, t('Akun persediaan', 'Inventory account'))}
          {accountSelect('cogs_account', it.cogs_account, t('Akun HPP', 'COGS account'))}
        </div><div className="actions"><button className="primary" type="submit">{t('Simpan kartu', 'Save card')}</button></div></form> })()}
      {canPost && <details><summary>{t('Tambah barang', 'Add item')}</summary>
        <form className="stack" onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget); const form = e.currentTarget
          void run(async () => { unwrap(await db.rpc('kas_item_save', { target: company, item: null, item_code: val(f, 'code'), item_name: val(f, 'name'),
            item_unit: val(f, 'unit') || 'unit', item_method: val(f, 'method') })); form.reset() }, t('Barang ditambahkan.', 'Item added.')) }}>
          <div className="fields"><Field label={t('Kode', 'Code')}><input name="code" required maxLength={20} placeholder="BRG01"/></Field>
            <Field label={t('Nama', 'Name')}><input name="name" required maxLength={120}/></Field>
            <Field label={t('Satuan', 'Unit')}><input name="unit" maxLength={20} placeholder="unit"/></Field>
            <Field label={t('Metode', 'Method')}><select name="method"><option value="fifo">FIFO</option><option value="average">{t('Rata-rata', 'Average')}</option></select></Field></div>
          <div className="actions"><button className="primary" type="submit">{t('Simpan', 'Save')}</button></div></form></details>}
      <p className="muted">{t('Stok masuk dari faktur pembelian dan keluar dari faktur penjualan tercatat otomatis di Kartu persediaan.', 'Stock in from purchase invoices and out from sales invoices is recorded on the stock card automatically.')}</p>
    </>}
    {result && <Notice error={result.error}>{result.text}</Notice>}
  </section>
}
