// Soal Mode Transaksi (kas_047): nota/faktur yang dibaca murid, dan kunci jurnalnya.
// Kunci dihitung di sini dengan rumus yang sama dengan kas_private.post_document (lihat transaksi.ts), memakai daftar akun,
// sistem persediaan, kode pajak, persediaan awal, dan saldo pelanggan/pemasok materi. Jadi bila murid menginput bukti dengan benar,
// jurnal yang dibuat KAS sama persis dengan kunci.
import { cashJournal, earlyDiscount, hundredths, invoiceJournal, invoiceTotals, plain, roundDiv, settlementJournal,
  type DocLine, type JournalRow, type TaxCode } from './transaksi.ts'

export type BuktiKind = 'sales_invoice' | 'purchase_invoice' | 'customer_receipt' | 'supplier_payment' | 'cash_in' | 'cash_out'
export const buktiKinds: BuktiKind[] = ['sales_invoice', 'purchase_invoice', 'customer_receipt', 'supplier_payment', 'cash_in', 'cash_out']
export type BuktiLine = { item_code?: string; account_code?: string; description?: string; qty?: number | string; unit?: string; price?: number | string; discount_pct?: number | string }
export type BuktiSettle = { invoice?: string; amount?: number | string; discount?: number | string }
export type Bukti = {
  kind: BuktiKind; number: string; date: string; party?: string; party_code?: string; cash?: boolean; terms?: string
  tax_code?: string; freight?: number | string; cash_account?: string; note?: string; lines?: BuktiLine[]; settles?: BuktiSettle[]
}
export type KeyLine = { account_code: string; debit: string; credit: string }
export type MaterialContext = {
  accounts: { code: string; name: string; kind: string; is_header?: boolean; is_active?: boolean }[]
  inventory: 'periodic' | 'perpetual'
  taxCode: string
  stock?: { code: string; name: string; method?: string; qty: string | number; unit_cost: string | number }[]
  contacts?: { kind: string; code?: string; name: string; amount?: string | number }[]
}

export const taxCodes: TaxCode[] = [
  { code: 'PPN', name: 'PPN 12%', rate: '0.12', dpp_num: 1, dpp_den: 1 },
  { code: 'PPN-DPP', name: 'PPN 12% DPP 11/12', rate: '0.12', dpp_num: 11, dpp_den: 12 },
  { code: 'BEBAS', name: 'Bebas PPN', rate: '0', dpp_num: 0, dpp_den: 1 },
]
// Menu Mode Transaksi tempat bukti diinput.
export const buktiMenus: Record<BuktiKind, { section: 'sales' | 'purchases' | 'receipts' | 'payments' | 'cashdocs'; id: string; en: string; doc: [string, string] }> = {
  sales_invoice: { section: 'sales', id: 'Penjualan', en: 'Sales', doc: ['Faktur penjualan', 'Sales invoice'] },
  purchase_invoice: { section: 'purchases', id: 'Pembelian', en: 'Purchases', doc: ['Faktur pembelian', 'Purchase invoice'] },
  customer_receipt: { section: 'receipts', id: 'Terima dari pelanggan', en: 'Customer receipts', doc: ['Bukti penerimaan kas', 'Cash receipt'] },
  supplier_payment: { section: 'payments', id: 'Bayar pemasok', en: 'Supplier payments', doc: ['Bukti pengeluaran kas', 'Cash payment'] },
  cash_in: { section: 'cashdocs', id: 'Kas masuk & keluar', en: 'Cash in & out', doc: ['Bukti kas masuk', 'Cash in voucher'] },
  cash_out: { section: 'cashdocs', id: 'Kas masuk & keluar', en: 'Cash in & out', doc: ['Bukti kas keluar', 'Cash out voucher'] },
}

// Angka dari AI/naskah (number atau teks "1.250.000", "1250000,5") -> teks berdesimal titik, atau '' bila tidak terbaca.
export function num(value: unknown): string {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? String(Math.round(value * 100) / 100) : ''
  if (typeof value !== 'string') return ''
  let text = value.replace(/rp\.?|\s/gi, '')
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(text)) text = text.replace(/\./g, '').replace(',', '.')
  else if (/^\d+,\d{1,2}$/.test(text)) text = text.replace(',', '.')
  else text = text.replace(/,/g, '')
  return /^\d{1,18}(\.\d{1,2})?$/.test(text) ? text : ''
}
const cut = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max) : ''

// Rapikan nota dari AI atau dari tabel periksa. Hasil null bila jenis/nomor/tanggal tidak terbaca.
export function cleanBukti(raw: unknown, year?: number): Bukti | null {
  if (!raw || typeof raw !== 'object') return null
  const x = raw as Record<string, unknown>
  const kind = buktiKinds.find(k => k === x.kind)
  const number = cut(x.number, 40)
  let date = cut(x.date, 10)
  if (!kind || !number || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  if (year && Number(date.slice(0, 4)) !== year) date = `${year}${date.slice(4)}`
  const out: Bukti = { kind, number, date }
  const party = cut(x.party, 120), code = cut(x.party_code, 20), terms = cut(x.terms, 40), note = cut(x.note, 400), cash = cut(x.cash_account, 20)
  if (party) out.party = party
  if (code) out.party_code = code
  if (terms) out.terms = terms
  if (note) out.note = note
  if (cash) out.cash_account = cash
  if (x.cash === true) out.cash = true
  const tax = cut(x.tax_code, 12).toUpperCase()
  if (taxCodes.some(c => c.code === tax)) out.tax_code = tax
  const freight = num(x.freight)
  if (freight && Number(freight) > 0 && kind === 'purchase_invoice') out.freight = freight
  if (Array.isArray(x.lines)) out.lines = x.lines.slice(0, 40).flatMap(l => {
    if (!l || typeof l !== 'object') return []
    const y = l as Record<string, unknown>
    const line: BuktiLine = { description: cut(y.description, 200) }
    const item = cut(y.item_code, 30), account = cut(y.account_code, 20), unit = cut(y.unit, 20)
    if (item) line.item_code = item
    if (account) line.account_code = account
    if (unit) line.unit = unit
    line.qty = num(y.qty) || (kind === 'cash_in' || kind === 'cash_out' ? '1' : '')
    line.price = num(y.price)
    const disc = num(y.discount_pct)
    if (disc && Number(disc) > 0) line.discount_pct = disc
    return line.price !== '' && line.qty !== '' && Number(line.qty) > 0 ? [line] : []
  })
  if (Array.isArray(x.settles)) out.settles = x.settles.slice(0, 40).flatMap(s => {
    if (!s || typeof s !== 'object') return []
    const y = s as Record<string, unknown>
    const settle: BuktiSettle = { invoice: cut(y.invoice, 40) }
    const amount = num(y.amount), discount = num(y.discount)
    if (amount) settle.amount = amount
    if (discount && Number(discount) > 0) settle.discount = discount
    return [settle]
  })
  return out
}

// Ganti kode akun di nota (kode naskah -> kode materi).
export function recodeBukti(doc: Bukti, re: (code: string) => string): Bukti {
  return { ...doc, ...(doc.cash_account ? { cash_account: re(doc.cash_account) } : {}),
    ...(doc.lines ? { lines: doc.lines.map(l => l.account_code ? { ...l, account_code: re(l.account_code) } : l) } : {}) }
}

// Akun terhubung ditebak dari nama akun, sama dengan kas_private.link_guess (kas_046).
const linkRules: Record<string, { kinds: string[]; patterns: string[]; code: string }> = {
  cash: { kinds: ['asset'], patterns: ['kas', 'cash', 'cash on hand', 'kas tunai', 'kas di tangan', 'kas besar', 'kas %'], code: '1-1100' },
  bank: { kinds: ['asset'], patterns: ['bank', 'kas di bank', 'cash at bank', 'cash in bank', 'bank %', 'rekening %'], code: '1-1200' },
  receivable: { kinds: ['asset'], patterns: ['piutang usaha', 'piutang dagang', 'accounts receivable', 'trade receivable%', 'piutang usaha%', 'piutang dagang%', 'piutang'], code: '1-1300' },
  payable: { kinds: ['liability'], patterns: ['utang usaha', 'utang dagang', 'hutang usaha', 'hutang dagang', 'accounts payable', 'trade payable%', 'utang usaha%', 'hutang usaha%', 'utang dagang%', 'hutang dagang%'], code: '2-1100' },
  sales: { kinds: ['revenue'], patterns: ['penjualan', 'sales', 'penjualan barang%', 'sales of merchandise', 'penjualan barang dagang', 'pendapatan usaha', 'pendapatan jasa', 'pendapatan'], code: '4-1000' },
  sales_discount: { kinds: ['revenue', 'expense'], patterns: ['potongan penjualan', 'diskon penjualan', 'sales discount%'], code: '4-1200' },
  output_vat: { kinds: ['liability'], patterns: ['ppn keluaran', 'vat output', 'ppn outcome', 'ppn output', 'output vat'], code: '2-1500' },
  input_vat: { kinds: ['asset'], patterns: ['ppn masukan', 'vat input', 'ppn income', 'ppn input', 'input vat'], code: '1-1800' },
  inventory: { kinds: ['asset'], patterns: ['persediaan barang dagang', 'merchandise inventory', 'persediaan barang', 'persediaan', 'inventory%', 'persediaan barang dagang%'], code: '1-1700' },
  cogs: { kinds: ['cost_of_sales', 'expense'], patterns: ['harga pokok penjualan', 'cost of goods sold', 'hpp', 'harga pokok penjualan%'], code: '5-1000' },
  purchases: { kinds: ['cost_of_sales', 'expense'], patterns: ['pembelian', 'purchases', 'purchase', 'pembelian barang dagang', 'pembelian barang'], code: '5-1100' },
  purchase_discount: { kinds: ['cost_of_sales', 'expense', 'revenue'], patterns: ['potongan pembelian', 'diskon pembelian', 'purchase discount%'], code: '5-1300' },
  freight_in: { kinds: ['cost_of_sales', 'expense'], patterns: ['beban angkut pembelian', 'ongkos angkut pembelian', 'biaya angkut pembelian', 'freight in', 'freight paid', 'freight-in'], code: '5-1400' },
}
const likeMatch = (name: string, pattern: string) => {
  const n = name.trim().toLowerCase()
  return pattern.endsWith('%') ? n.startsWith(pattern.slice(0, -1)) : n === pattern
}
export function guessLinks(accounts: MaterialContext['accounts']): Record<string, string> {
  const usable = accounts.filter(a => !a.is_header && a.is_active !== false).sort((a, b) => a.code.localeCompare(b.code))
  return Object.fromEntries(Object.entries(linkRules).map(([key, rule]) => {
    for (const p of rule.patterns) {
      const hit = usable.find(a => rule.kinds.includes(a.kind) && likeMatch(a.name, p))
      if (hit) return [key, hit.code]
    }
    return [key, usable.some(a => a.code === rule.code) ? rule.code : '']
  }))
}

type Layer = { qty: bigint; cost: bigint }   // qty dalam seperseratus unit, cost dalam sen per unit
type Card = { method: string; layers: Layer[] }
const mul = (qty: bigint, cost: bigint) => roundDiv(qty * cost, 100n)   // round(qty x biaya, 2)
function receive(card: Card, qty: bigint, cost: bigint) {
  if (card.method === 'fifo') { card.layers.push({ qty, cost }); return }
  const tq = card.layers.reduce((s, l) => s + l.qty, 0n) + qty
  const tv = card.layers.reduce((s, l) => s + mul(l.qty, l.cost), 0n) + mul(qty, cost)
  card.layers = tq > 0n ? [{ qty: tq, cost: roundDiv(tv * 100n, tq) }] : []
}
function issue(card: Card, qty: bigint): bigint | null {
  let left = qty, total = 0n
  while (left > 0n && card.layers.length) {
    const take = left < card.layers[0].qty ? left : card.layers[0].qty
    total += mul(take, card.layers[0].cost); left -= take
    if (card.layers[0].qty - take > 0n) card.layers[0].qty -= take; else card.layers.shift()
  }
  return left > 0n ? null : total
}
const money = (value: bigint) => plain(value).replace(/\.00$/, '')
const toKey = (rows: JournalRow[]): KeyLine[] => rows.filter(r => r.debit || r.credit)
  .map(r => ({ account_code: r.account, debit: money(r.debit), credit: money(r.credit) }))
const same = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase()
// "2/10, n/30" -> potongan 2% bila dibayar dalam 10 hari.
export function parseTerms(terms?: string): { pct: string; days: number } | null {
  const m = terms?.match(/(\d+(?:[.,]\d+)?)\s*\/\s*(\d+)/)
  return m && !/^n/i.test(terms!.trim().slice(m.index ?? 0)) ? { pct: m[1].replace(',', '.'), days: Number(m[2]) } : null
}

export type BuktiResult = { lines: KeyLine[]; problems: string[]; total: string }
// Hitung kunci semua bukti berurutan tanggal (faktur dulu baru pelunasannya, kartu persediaan berjalan).
export function buktiKeys(docs: Bukti[], ctx: MaterialContext): BuktiResult[] {
  const links = guessLinks(ctx.accounts)
  const known = new Set(ctx.accounts.filter(a => !a.is_header && a.is_active !== false).map(a => a.code))
  const perpetual = ctx.inventory === 'perpetual'
  const cards = new Map<string, Card>()
  for (const s of ctx.stock ?? []) {
    const card: Card = { method: s.method === 'average' ? 'average' : 'fifo', layers: [] }
    const q = hundredths(num(s.qty)), c = hundredths(num(s.unit_cost))
    if (q && q > 0n && c !== null) receive(card, q, c)
    cards.set(s.code.trim().toLowerCase(), card)
  }
  // Baris dengan kode barang = barang (kartu persediaan). Barang yang belum ada di materi dibuat murid sendiri di menu Kartu (FIFO).
  const itemOf = (l: BuktiLine, problems: string[]) => {
    const found = (ctx.stock ?? []).find(s => same(s.code, l.item_code) || same(s.name, l.item_code) || (!l.item_code && same(s.name, l.description)))
    if (found) return found.code.trim().toLowerCase()
    if (!l.item_code) return null
    const code = l.item_code.trim().toLowerCase()
    if (!cards.has(code)) {
      cards.set(code, { method: 'fifo', layers: [] })
      problems.push(`Barang "${l.item_code}" belum ada di persediaan materi; murid perlu membuat kartu barangnya dulu di menu Kartu (metode FIFO).`)
    }
    return code
  }
  const invoices = new Map<string, { kind: BuktiKind; party?: string; date: string; outstanding: bigint }>()
  const opening = new Map<string, bigint>()
  for (const c of ctx.contacts ?? []) {
    const v = hundredths(num(c.amount ?? '0')) ?? 0n
    if (v > 0n) { opening.set((c.kind + ':' + c.name).toLowerCase(), v); if (c.code) opening.set((c.kind + ':' + c.code).toLowerCase(), v) }
  }
  const order = docs.map((d, i) => ({ d, i })).sort((a, b) => a.d.date.localeCompare(b.d.date) || a.i - b.i)
  const out: BuktiResult[] = docs.map(() => ({ lines: [], problems: [], total: '0' }))
  const seen = new Set<string>()
  for (const { d, i } of order) {
    const problems: string[] = []
    const id = d.kind + ':' + d.number.trim().toLowerCase()
    if (seen.has(id)) problems.push(`Nomor ${d.number} dipakai dua kali untuk jenis bukti yang sama; murid tidak bisa menyimpan nomor yang sama dua kali. Ganti nomornya.`)
    seen.add(id)
    const need = (key: string) => { if (!links[key]) problems.push(`Akun terhubung "${key}" tidak ditemukan di daftar akun materi.`) }
    const cashAccount = d.cash_account && known.has(d.cash_account) ? d.cash_account : links.cash
    let rows: JournalRow[] = [], total = 0n
    if (d.kind === 'sales_invoice' || d.kind === 'purchase_invoice') {
      const sale = d.kind === 'sales_invoice'
      const tax = d.tax_code ?? ctx.taxCode
      let cost = 0n
      const lines: DocLine[] = (d.lines ?? []).map(l => {
        const item = itemOf(l, problems)
        let account = ''
        if (!item && l.account_code) {
          if (known.has(l.account_code)) account = l.account_code
          else problems.push(`Akun ${l.account_code} tidak ada di daftar akun materi.`)
        }
        if (!item && perpetual && !account) problems.push(`Barang "${l.item_code || l.description || '?'}" tidak ada di kartu persediaan materi; HPP tidak dihitung.`)
        const line: DocLine = { qty: num(l.qty), price: num(l.price), discount_pct: num(l.discount_pct ?? '') || '', tax_code: tax === 'BEBAS' ? 'BEBAS' : tax, account }
        if (item) {
          const card = cards.get(item)!
          const q = hundredths(line.qty) ?? 0n
          if (sale) {
            const c = issue(card, q)
            if (c === null) problems.push(`Stok "${l.item_code || l.description}" tidak cukup pada ${d.date}.`)
            else cost += c
          } else {
            const unit = roundDiv((hundredths(line.price) ?? 0n) * (10000n - (hundredths(line.discount_pct || '0') ?? 0n)), 10000n)
            receive(card, q, unit)
          }
        }
        return line
      })
      if (!lines.length) problems.push('Nota tidak punya baris barang/jasa.')
      const freight = sale ? 0n : hundredths(num(d.freight ?? '0')) ?? 0n
      const totals = invoiceTotals(lines, taxCodes, freight)
      total = totals.total
      need(sale ? 'sales' : perpetual ? 'inventory' : 'purchases')
      if (!d.cash) need(sale ? 'receivable' : 'payable')
      if (totals.tax) need(sale ? 'output_vat' : 'input_vat')
      if (freight) need('freight_in')
      if (sale && perpetual && cost) { need('cogs'); need('inventory') }
      if (!d.cash && !d.party) problems.push('Faktur kredit perlu nama pelanggan/pemasok.')
      rows = invoiceJournal(d.kind, lines, taxCodes, links, { cash: !!d.cash, cashAccount, perpetual, freight, cost })
      if (!d.cash) invoices.set(d.number.trim().toLowerCase(), { kind: d.kind, party: d.party, date: d.date, outstanding: total })
    } else if (d.kind === 'customer_receipt' || d.kind === 'supplier_payment') {
      const want: BuktiKind = d.kind === 'customer_receipt' ? 'sales_invoice' : 'purchase_invoice'
      const side = d.kind === 'customer_receipt' ? 'customer' : 'supplier'
      let applied = 0n, discount = 0n
      for (const s of d.settles ?? []) {
        const inv = s.invoice ? invoices.get(s.invoice.trim().toLowerCase()) : undefined
        let rest: bigint | undefined
        if (inv && inv.kind === want) rest = inv.outstanding
        else {
          const key = [d.party_code, d.party].filter(Boolean).map(p => (side + ':' + p).toLowerCase()).find(k => opening.has(k))
          if (key) rest = opening.get(key)
        }
        if (rest === undefined) { problems.push(`Faktur "${s.invoice || '?'}" yang dilunasi tidak ditemukan (bukan faktur di tugas ini atau saldo awal kontak).`); continue }
        const amount = hundredths(num(s.amount ?? '')) ?? rest
        if (amount > rest) problems.push(`Pelunasan ${s.invoice} melebihi sisa tagihannya.`)
        const terms = parseTerms(d.terms)
        const disc = s.discount !== undefined ? hundredths(num(s.discount)) ?? 0n
          : inv && terms ? earlyDiscount(amount, terms.pct, terms.days, inv.date, d.date) : 0n
        applied += amount; discount += disc
        if (inv && inv.kind === want) inv.outstanding -= amount
        else { const key = [d.party_code, d.party].filter(Boolean).map(p => (side + ':' + p).toLowerCase()).find(k => opening.has(k)); if (key) opening.set(key, rest - amount) }
      }
      if (!applied) problems.push('Bukti pelunasan tidak menyebut faktur dan jumlah yang dilunasi.')
      need(d.kind === 'customer_receipt' ? 'receivable' : 'payable')
      if (discount) need(d.kind === 'customer_receipt' ? 'sales_discount' : perpetual ? 'inventory' : 'purchase_discount')
      total = applied - discount
      rows = settlementJournal(d.kind, applied, discount, links, { cashAccount, perpetual })
    } else {
      const lines = (d.lines ?? []).flatMap(l => {
        const amount = roundDiv((hundredths(num(l.qty ?? '1')) ?? 100n) * (hundredths(num(l.price)) ?? 0n), 100n)
        if (!l.account_code || !known.has(l.account_code)) { problems.push(`Akun lawan ${l.account_code || '(kosong)'} tidak ada di daftar akun materi.`); return [] }
        if (l.account_code === cashAccount) { problems.push('Akun lawan tidak boleh sama dengan akun kas.'); return [] }
        return [{ account: l.account_code, amount }]
      })
      total = lines.reduce((s, l) => s + l.amount, 0n)
      if (!lines.length) problems.push('Bukti kas belum punya akun lawan.')
      rows = cashJournal(d.kind, lines, cashAccount)
    }
    if (!cashAccount && (d.cash || !['sales_invoice', 'purchase_invoice'].includes(d.kind))) need('cash')
    out[i] = { lines: toKey(rows), problems, total: money(total) }
  }
  return out
}

// Teks soal singkat untuk nota (murid membaca angka dari nota, bukan dari teks soal).
export function buktiPrompt(d: Bukti): string {
  const menu = buktiMenus[d.kind]
  const who = d.party ? (d.kind === 'sales_invoice' || d.kind === 'supplier_payment' ? ` kepada ${d.party}` : ` dari ${d.party}`) : ''
  return `${menu.doc[0]} No. ${d.number}${who}. Input bukti ini di Mode Transaksi › ${menu.id} dengan nomor bukti ${d.number}.`
}
