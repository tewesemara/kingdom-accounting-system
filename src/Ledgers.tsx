import { useContext, useEffect, useState, type ReactNode } from 'react'
import { supabase, today, unwrap } from './data'
import { cents, formatMoney } from './money'
import { ActionForm, DataTable, Field, Language, Notice, errorText, useT } from './ui'
import { AmountInput } from './AmountInput'

// Tahap 4a: buku pembantu piutang/utang, jurnal khusus, dan kartu persediaan.
export type LedgerSection = 'contacts' | 'specialjournal' | 'inventory'
export type Contact = { id: string; kind: 'customer' | 'supplier'; code: string; name: string }
type SubRow = { contact_id: string; contact_code: string; contact_name: string; entry_id: string; entry_date: string; memo: string
  account_code: string; debit: string; credit: string; running: string }
type BookLine = { account_code: string; debit: string; credit: string; contact: string | null }
type BookEntry = { entry_id: string; entry_date: string; memo: string; book: string; lines: BookLine[] }
type InventoryItem = { id: string; code: string; name: string; unit: string; method: 'fifo' | 'average' }
type Move = { id: string; item_id: string; move_date: string; kind: 'in' | 'out'; qty: string; unit_cost: string | null; memo: string; created_at: string }
const get = (form: FormData, key: string) => String(form.get(key) ?? '').trim()

function useMoney() {
  const language = useContext(Language)
  return (value: bigint) => formatMoney(value, language)
}

export function Ledgers({ company, section, canPost }: { company: string; section: LedgerSection; canPost: boolean }) {
  if (section === 'contacts') return <Contacts company={company} canPost={canPost}/>
  if (section === 'specialjournal') return <SpecialJournal company={company}/>
  return <Inventory company={company} canPost={canPost}/>
}

// ------------------------------------------------------------------ Pelanggan, pemasok, buku pembantu
function Contacts({ company, canPost }: { company: string; canPost: boolean }) {
  const db = supabase!
  const t = useT()
  const money = useMoney()
  const [kind, setKind] = useState<'customer' | 'supplier'>('customer')
  const [contacts, setContacts] = useState<Contact[]>([])
  const [rows, setRows] = useState<SubRow[]>([])
  const [through, setThrough] = useState(today)
  const [open, setOpen] = useState('')
  const [version, setVersion] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [list, ledger] = await Promise.all([
          db.from('contacts').select('id,kind,code,name').eq('company_id', company).order('code'),
          db.rpc('kas_subledger', { target: company, contact_kind: kind, through_date: through }),
        ])
        if (live) { setContacts(unwrap(list) as Contact[]); setRows(unwrap(ledger) as SubRow[]); setError('') }
      } catch (e) { if (live) setError(e instanceof Error ? e.message : String(e)) }
    })()
    return () => { live = false }
  }, [db, company, kind, through, version])
  const mine = contacts.filter(c => c.kind === kind)
  const balance = (id: string) => { const list = rows.filter(r => r.contact_id === id); return list.length ? cents(list[list.length - 1].running) : 0n }
  const total = mine.reduce((sum, c) => sum + balance(c.id), 0n)
  const control = kind === 'customer' ? t('Piutang Usaha (1-1300)', 'Accounts Receivable (1-1300)') : t('Utang Usaha (2-1100)', 'Accounts Payable (2-1100)')
  return <section className="panel stack">
    <div className="actions spread">
      <div className="actions" role="tablist">
        <button className={kind === 'customer' ? 'primary' : 'secondary'} onClick={() => setKind('customer')}>{t('Pelanggan · buku pembantu piutang', 'Customers · receivable ledger')}</button>
        <button className={kind === 'supplier' ? 'primary' : 'secondary'} onClick={() => setKind('supplier')}>{t('Pemasok · buku pembantu utang', 'Suppliers · payable ledger')}</button>
      </div>
      <Field label={t('Sampai tanggal', 'Through date')}><input type="date" value={through} onChange={e => setThrough(e.target.value)}/></Field>
    </div>
    {error && <Notice error>{errorText(t, error)}</Notice>}
    <DataTable headers={[t('Kode', 'Code'), t('Nama', 'Name'), t('Saldo', 'Balance'), '']} rows={[
      ...mine.map(c => ({ key: c.id, cells: [c.code, c.name, money(balance(c.id)),
        <button className="link-button" onClick={() => setOpen(open === c.id ? '' : c.id)}>{open === c.id ? t('Tutup', 'Hide') : t('Buku pembantu', 'Ledger')}</button>] })),
      ...(mine.length ? [{ key: 'total', cells: ['', <strong>{t('Jumlah', 'Total')}</strong>, <strong>{money(total)}</strong>, ''] }] : []),
    ]}/>
    <p className="muted">{t(`Jumlah saldo buku pembantu harus sama dengan saldo akun kontrol ${control} di neraca saldo, bila setiap baris akun kontrol diberi ${kind === 'customer' ? 'pelanggan' : 'pemasok'}.`,
      `The subsidiary ledger total should equal the ${control} control account when every control line carries a ${kind === 'customer' ? 'customer' : 'supplier'}.`)}</p>
    {open && <section className="stack">
      <h2>{t('Buku pembantu', 'Subsidiary ledger')} · {mine.find(c => c.id === open)?.name}</h2>
      <DataTable headers={[t('Tanggal', 'Date'), t('Keterangan', 'Description'), t('Debit', 'Debit'), t('Kredit', 'Credit'), t('Saldo', 'Balance')]}
        rows={rows.filter(r => r.contact_id === open).map((r, i) => ({ key: r.entry_id + i, cells: [r.entry_date, r.memo,
          cents(r.debit) ? money(cents(r.debit)) : '', cents(r.credit) ? money(cents(r.credit)) : '', money(cents(r.running))] }))}/>
    </section>}
    {canPost && <details><summary>{kind === 'customer' ? t('Tambah pelanggan', 'Add customer') : t('Tambah pemasok', 'Add supplier')}</summary>
      <ActionForm label={t('Simpan', 'Save')} onSubmit={async form => {
        unwrap(await db.rpc('kas_contact_save', { target: company, contact: null, contact_kind: kind, contact_code: get(form, 'code'), contact_name: get(form, 'name') }))
        setVersion(v => v + 1)
      }}><div className="fields">
        <Field label={t('Kode', 'Code')}><input name="code" required maxLength={20} pattern="[A-Za-z0-9._\-]{1,20}" placeholder={kind === 'customer' ? 'P01' : 'S01'}/></Field>
        <Field label={t('Nama', 'Name')}><input name="name" required maxLength={120}/></Field>
      </div></ActionForm></details>}
    <p className="muted">{t('Saat mencatat jurnal, pilih pelanggan pada baris Piutang Usaha (1-13xx) dan pemasok pada baris Utang Usaha (2-11xx).',
      'When recording journals, choose the customer on Accounts Receivable lines (1-13xx) and the supplier on Accounts Payable lines (2-11xx).')}</p>
  </section>
}

// ------------------------------------------------------------------ Jurnal khusus
const bookNames: Record<string, [string, string]> = {
  cash_receipts: ['Jurnal penerimaan kas', 'Cash receipts journal'], cash_payments: ['Jurnal pengeluaran kas', 'Cash payments journal'],
  sales: ['Jurnal penjualan', 'Sales journal'], purchases: ['Jurnal pembelian', 'Purchases journal'], general: ['Jurnal umum', 'General journal'],
}
const isCash = (code: string) => code.startsWith('1-11') || code.startsWith('1-12')
function SpecialJournal({ company }: { company: string }) {
  const db = supabase!
  const t = useT()
  const money = useMoney()
  const [from, setFrom] = useState(() => today().slice(0, 7) + '-01')
  const [through, setThrough] = useState(today)
  const [entries, setEntries] = useState<BookEntry[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    if (!from || !through || from > through) return
    let live = true
    void (async () => {
      try { const data = unwrap(await db.rpc('kas_special_journal', { target: company, from_date: from, through_date: through })) as BookEntry[]; if (live) { setEntries(data); setError('') } }
      catch (e) { if (live) setError(e instanceof Error ? e.message : String(e)) }
    })()
    return () => { live = false }
  }, [db, company, from, through])
  const amt = (lines: BookLine[], test: (l: BookLine) => boolean, side: 'debit' | 'credit') =>
    lines.filter(test).reduce((sum, l) => sum + cents(l[side]), 0n)
  const show = (value: bigint) => value ? money(value) : ''
  const others = (lines: BookLine[], used: (l: BookLine) => boolean) => lines.filter(l => !used(l))
    .map(l => `${l.account_code} ${cents(l.debit) ? 'D ' + money(cents(l.debit)) : 'K ' + money(cents(l.credit))}`).join('; ')
  const contactOf = (lines: BookLine[]) => lines.find(l => l.contact)?.contact ?? ''
  type Column = [string, string, (e: BookEntry) => ReactNode, ((e: BookEntry) => bigint)?]
  const layouts: Record<string, Column[]> = {
    cash_receipts: [
      ['Kas/Bank (D)', 'Cash/Bank (Dr)', e => show(amt(e.lines, l => isCash(l.account_code), 'debit')), e => amt(e.lines, l => isCash(l.account_code), 'debit')],
      ['Piutang (K)', 'Receivables (Cr)', e => show(amt(e.lines, l => l.account_code.startsWith('1-13'), 'credit')), e => amt(e.lines, l => l.account_code.startsWith('1-13'), 'credit')],
      ['Penjualan/Pendapatan (K)', 'Sales/Revenue (Cr)', e => show(amt(e.lines, l => l.account_code.startsWith('4-'), 'credit')), e => amt(e.lines, l => l.account_code.startsWith('4-'), 'credit')],
      ['Serba-serbi', 'Sundry', e => others(e.lines, l => isCash(l.account_code) || l.account_code.startsWith('1-13') || (l.account_code.startsWith('4-') && cents(l.credit) > 0n))],
    ],
    cash_payments: [
      ['Utang (D)', 'Payables (Dr)', e => show(amt(e.lines, l => l.account_code.startsWith('2-11'), 'debit')), e => amt(e.lines, l => l.account_code.startsWith('2-11'), 'debit')],
      ['Pembelian (D)', 'Purchases (Dr)', e => show(amt(e.lines, l => l.account_code === '5-1100', 'debit')), e => amt(e.lines, l => l.account_code === '5-1100', 'debit')],
      ['Serba-serbi (D)', 'Sundry (Dr)', e => others(e.lines, l => isCash(l.account_code) || l.account_code.startsWith('2-11') || l.account_code === '5-1100')],
      ['Kas/Bank (K)', 'Cash/Bank (Cr)', e => show(amt(e.lines, l => isCash(l.account_code), 'credit')), e => amt(e.lines, l => isCash(l.account_code), 'credit')],
    ],
    sales: [
      ['Pelanggan', 'Customer', e => contactOf(e.lines)],
      ['Piutang D / Penjualan K', 'Receivable Dr / Sales Cr', e => show(amt(e.lines, l => l.account_code.startsWith('1-13'), 'debit')), e => amt(e.lines, l => l.account_code.startsWith('1-13'), 'debit')],
    ],
    purchases: [
      ['Pemasok', 'Supplier', e => contactOf(e.lines)],
      ['Akun didebit', 'Debited account', e => e.lines.filter(l => cents(l.debit) > 0n).map(l => l.account_code).join(', ')],
      ['Utang (K)', 'Payables (Cr)', e => show(amt(e.lines, l => l.account_code.startsWith('2-11'), 'credit')), e => amt(e.lines, l => l.account_code.startsWith('2-11'), 'credit')],
    ],
    general: [
      ['Akun dan jumlah', 'Accounts and amounts', e => others(e.lines, () => false)],
    ],
  }
  return <section className="panel stack">
    <div className="fields">
      <Field label={t('Dari tanggal', 'Start date')}><input type="date" value={from} onChange={e => setFrom(e.target.value)}/></Field>
      <Field label={t('Sampai tanggal', 'Through date')}><input type="date" value={through} onChange={e => setThrough(e.target.value)}/></Field>
    </div>
    {error && <Notice error>{error}</Notice>}
    {Object.keys(bookNames).map(book => {
      const list = entries.filter(e => e.book === book)
      const columns = layouts[book]
      return <section key={book} className="stack">
        <h2>{t(...bookNames[book])} <span className="muted">({list.length})</span></h2>
        <DataTable headers={[t('Tanggal', 'Date'), t('Keterangan', 'Description'), ...columns.map(c => t(c[0], c[1]))]} rows={[
          ...list.map(e => ({ key: e.entry_id, cells: [e.entry_date, e.memo, ...columns.map(c => c[2](e))] })),
          ...(list.length && columns.some(c => c[3]) ? [{ key: 'total', cells: ['', <strong>{t('Jumlah', 'Total')}</strong>,
            ...columns.map(c => c[3] ? <strong>{money(list.reduce((s, e) => s + c[3]!(e), 0n))}</strong> : '')] }] : []),
        ]}/>
      </section>
    })}
    <p className="muted">{t('Penggolongan otomatis: kas/bank didebit → penerimaan kas; kas/bank dikredit → pengeluaran kas; piutang didebit dan pendapatan dikredit → penjualan kredit; utang usaha dikredit → pembelian kredit; lainnya → jurnal umum. Jurnal saldo awal, penyesuaian, dan penutup tidak ditampilkan.',
      'Automatic grouping: cash/bank debited → cash receipts; cash/bank credited → cash payments; receivable debited and revenue credited → credit sales; payables credited → credit purchases; others → general journal. Opening, adjusting, and closing entries are not shown.')}</p>
  </section>
}

// ------------------------------------------------------------------ Kartu persediaan
type Card = { key: string; date: string; memo: string; inQty?: bigint; inCost?: bigint; outQty?: bigint; outCost?: bigint; balance: [bigint, bigint][] }
// Kuantitas dalam perseratus (numeric(14,2)), harga dalam sen.
const hundredths = (value: string) => cents(value)
const amountOf = (qty: bigint, cost: bigint) => (qty * cost + 50n) / 100n
function buildCard(moves: Move[], method: 'fifo' | 'average') {
  const lines: Card[] = []
  let layers: [bigint, bigint][] = []
  let shortage = false
  for (const m of moves) {
    const qty = hundredths(m.qty)
    if (m.kind === 'in') {
      const cost = cents(m.unit_cost ?? '0')
      if (method === 'fifo') layers = [...layers, [qty, cost]]
      else {
        const totalQty = layers.reduce((s, l) => s + l[0], 0n) + qty
        const totalValue = layers.reduce((s, l) => s + amountOf(l[0], l[1]), 0n) + amountOf(qty, cost)
        layers = totalQty ? [[totalQty, (totalValue * 100n + totalQty / 2n) / totalQty]] : []
      }
      lines.push({ key: m.id, date: m.move_date, memo: m.memo, inQty: qty, inCost: cost, balance: layers.map(l => [...l] as [bigint, bigint]) })
    } else {
      let remaining = qty
      const used: [bigint, bigint][] = []
      while (remaining > 0n && layers.length) {
        const [q, c] = layers[0]
        const take = q < remaining ? q : remaining
        used.push([take, c]); remaining -= take
        layers = q - take > 0n ? [[q - take, c], ...layers.slice(1)] : layers.slice(1)
      }
      if (remaining > 0n) shortage = true
      used.forEach(([q, c], i) => lines.push({ key: m.id + i, date: i ? '' : m.move_date, memo: i ? '' : m.memo, outQty: q, outCost: c,
        balance: i === used.length - 1 ? layers.map(l => [...l] as [bigint, bigint]) : [] }))
    }
  }
  return { lines, shortage, ending: layers }
}

function Inventory({ company, canPost }: { company: string; canPost: boolean }) {
  const db = supabase!
  const t = useT()
  const money = useMoney()
  const language = useContext(Language)
  const [items, setItems] = useState<InventoryItem[]>([])
  const [moves, setMoves] = useState<Move[]>([])
  const [selected, setSelected] = useState('')
  const [version, setVersion] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [list, moved] = await Promise.all([
          db.from('inventory_items').select('id,code,name,unit,method').eq('company_id', company).order('code'),
          db.from('inventory_moves').select('id,item_id,move_date,kind,qty::text,unit_cost::text,memo,created_at').eq('company_id', company)
            .order('move_date').order('created_at'),
        ])
        if (!live) return
        const itemList = unwrap(list) as InventoryItem[]
        setItems(itemList); setMoves(unwrap(moved) as Move[]); setError('')
        setSelected(current => current && itemList.some(i => i.id === current) ? current : itemList[0]?.id ?? '')
      } catch (e) { if (live) setError(e instanceof Error ? e.message : String(e)) }
    })()
    return () => { live = false }
  }, [db, company, version])
  const item = items.find(i => i.id === selected)
  const qtyText = (q?: bigint) => q === undefined ? '' : formatMoney(q, language).replace(/[.,]00$/, '')
  const card = item ? buildCard(moves.filter(m => m.item_id === item.id), item.method) : null
  const valueOf = (layers: [bigint, bigint][]) => layers.reduce((s, l) => s + amountOf(l[0], l[1]), 0n)
  const summary = items.map(i => { const c = buildCard(moves.filter(m => m.item_id === i.id), i.method); return { i, qty: c.ending.reduce((s, l) => s + l[0], 0n), value: valueOf(c.ending) } })
  return <section className="panel stack">
    {error && <Notice error>{errorText(t, error)}</Notice>}
    <DataTable headers={[t('Kode', 'Code'), t('Barang', 'Item'), t('Metode', 'Method'), t('Sisa', 'On hand'), t('Nilai persediaan', 'Inventory value'), '']}
      rows={[...summary.map(({ i, qty, value }) => ({ key: i.id, cells: [i.code, i.name, i.method === 'fifo' ? 'FIFO' : t('Rata-rata', 'Average'),
        `${qtyText(qty)} ${i.unit}`, money(value),
        <button className="link-button" onClick={() => setSelected(i.id)}>{t('Kartu persediaan', 'Stock card')}</button>] })),
        ...(summary.length ? [{ key: 'total', cells: ['', <strong>{t('Jumlah', 'Total')}</strong>, '', '', <strong>{money(summary.reduce((s, x) => s + x.value, 0n))}</strong>, ''] }] : [])]}/>
    {item && card && <section className="stack">
      <h2>{t('Kartu persediaan', 'Stock card')} · {item.code} {item.name} ({item.method === 'fifo' ? 'FIFO' : t('rata-rata bergerak', 'moving average')})</h2>
      {card.shortage && <Notice error>{t('Pengeluaran melebihi persediaan pada salah satu tanggal.', 'An issue exceeds the stock on hand on some date.')}</Notice>}
      <div className="table-scroll worksheet" tabIndex={0} role="region" aria-label={t('Kartu persediaan', 'Stock card')}><table>
        <thead><tr><th rowSpan={2}>{t('Tanggal', 'Date')}</th><th rowSpan={2}>{t('Keterangan', 'Description')}</th>
          <th colSpan={3}>{t('Masuk', 'In')}</th><th colSpan={3}>{t('Keluar', 'Out')}</th><th colSpan={3}>{t('Saldo', 'Balance')}</th></tr>
          <tr>{Array.from({ length: 3 }, (_, g) => [t('Unit', 'Qty'), t('Harga', 'Cost'), t('Jumlah', 'Amount')].map(h => <th key={g + h} className="num">{h}</th>))}</tr></thead>
        <tbody>{card.lines.map(l => <tr key={l.key}><td>{l.date}</td><td>{l.memo}</td>
          <td className="num">{qtyText(l.inQty)}</td><td className="num">{l.inCost !== undefined ? money(l.inCost) : ''}</td>
          <td className="num">{l.inQty !== undefined ? money(amountOf(l.inQty, l.inCost!)) : ''}</td>
          <td className="num">{qtyText(l.outQty)}</td><td className="num">{l.outCost !== undefined ? money(l.outCost) : ''}</td>
          <td className="num">{l.outQty !== undefined ? money(amountOf(l.outQty, l.outCost!)) : ''}</td>
          <td className="num">{l.balance.map((b, i) => <div key={i}>{qtyText(b[0])}</div>)}</td>
          <td className="num">{l.balance.map((b, i) => <div key={i}>{money(b[1])}</div>)}</td>
          <td className="num">{l.balance.map((b, i) => <div key={i}>{money(amountOf(b[0], b[1]))}</div>)}</td></tr>)}</tbody>
      </table></div>
      <p className="muted">{t(`Harga pokok barang keluar: ${money(card.lines.reduce((s, l) => s + (l.outQty !== undefined ? amountOf(l.outQty, l.outCost!) : 0n), 0n))} · nilai persediaan akhir: ${money(valueOf(card.ending))}.`,
        `Cost of goods issued: ${money(card.lines.reduce((s, l) => s + (l.outQty !== undefined ? amountOf(l.outQty, l.outCost!) : 0n), 0n))} · ending inventory: ${money(valueOf(card.ending))}.`)}</p>
      {canPost && <details><summary>{t('Catat barang masuk atau keluar', 'Record stock in or out')}</summary>
        <ActionForm label={t('Simpan mutasi', 'Save movement')} onSubmit={async form => {
          const kind = get(form, 'kind')
          unwrap(await db.rpc('kas_move_add', { target: company, item: item.id, on_date: get(form, 'date'), move_kind: kind,
            quantity: get(form, 'qty').replace(',', '.'), cost: kind === 'in' ? get(form, 'cost').replace(',', '.') : null, note: get(form, 'memo') }))
          setVersion(v => v + 1)
        }}><div className="fields">
          <Field label={t('Jenis', 'Type')}><select name="kind"><option value="in">{t('Masuk (pembelian/saldo awal)', 'In (purchase/opening)')}</option><option value="out">{t('Keluar (penjualan/pemakaian)', 'Out (sale/use)')}</option></select></Field>
          <Field label={t('Tanggal', 'Date')}><input name="date" type="date" required defaultValue={today()}/></Field>
          <Field label={t('Kuantitas', 'Quantity')}><input name="qty" inputMode="decimal" required/></Field>
          <Field label={t('Harga per unit (hanya barang masuk)', 'Unit cost (stock in only)')}><AmountInput name="cost"/></Field>
          <Field label={t('Keterangan', 'Description')}><input name="memo" maxLength={240}/></Field>
        </div></ActionForm></details>}
      {canPost && moves.some(m => m.item_id === item.id) && <details><summary>{t('Hapus mutasi', 'Delete a movement')}</summary>
        <DataTable headers={[t('Tanggal', 'Date'), t('Jenis', 'Type'), t('Kuantitas', 'Quantity'), t('Keterangan', 'Description'), '']}
          rows={moves.filter(m => m.item_id === item.id).map(m => ({ key: m.id, cells: [m.move_date, m.kind === 'in' ? t('Masuk', 'In') : t('Keluar', 'Out'), m.qty, m.memo,
            <button className="link-button" onClick={async () => {
              if (!window.confirm(t('Hapus mutasi ini?', 'Delete this movement?'))) return
              try { unwrap(await db.rpc('kas_move_delete', { target: company, move: m.id })); setVersion(v => v + 1) } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
            }}>{t('Hapus', 'Delete')}</button>] }))}/></details>}
    </section>}
    {canPost && <details><summary>{t('Tambah barang', 'Add item')}</summary>
      <ActionForm label={t('Simpan barang', 'Save item')} onSubmit={async form => {
        const id = unwrap(await db.rpc('kas_item_save', { target: company, item: null, item_code: get(form, 'code'), item_name: get(form, 'name'),
          item_unit: get(form, 'unit') || 'unit', item_method: get(form, 'method') })) as string
        setSelected(id); setVersion(v => v + 1)
      }}><div className="fields">
        <Field label={t('Kode', 'Code')}><input name="code" required maxLength={20} pattern="[A-Za-z0-9._\-]{1,20}" placeholder="BRG-01"/></Field>
        <Field label={t('Nama barang', 'Item name')}><input name="name" required maxLength={120}/></Field>
        <Field label={t('Satuan', 'Unit')}><input name="unit" maxLength={20} placeholder="pcs"/></Field>
        <Field label={t('Metode', 'Method')}><select name="method"><option value="fifo">FIFO</option><option value="average">{t('Rata-rata bergerak', 'Moving average')}</option></select></Field>
      </div></ActionForm></details>}
    <p className="muted">{t('Kartu persediaan adalah catatan pembantu. Catat juga jurnalnya (mis. Persediaan/Pembelian dan HPP) di menu Jurnal.',
      'The stock card is a subsidiary record. Also record the journals (e.g. Inventory/Purchases and COGS) in the Journal menu.')}</p>
  </section>
}
