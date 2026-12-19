// Soal Mode Transaksi (kas_047): nota/faktur yang dibaca murid, dan kunci jurnalnya.
// Kunci dihitung di sini dengan rumus yang sama dengan kas_private.post_document (lihat transaksi.ts), memakai daftar akun,
// sistem persediaan, kode pajak, persediaan awal, dan saldo pelanggan/pemasok materi. Jadi bila murid menginput bukti dengan benar,
// jurnal yang dibuat KAS sama persis dengan kunci.
import { cashJournal, earlyDiscount, hundredths, invoiceJournal, invoiceTotals, plain, roundDiv, settlementJournal,
  type DocLine, type JournalRow, type TaxCode } from './transaksi.ts'

export type BuktiKind = 'sales_invoice' | 'purchase_invoice' | 'customer_receipt' | 'supplier_payment' | 'cash_in' | 'cash_out'
export const buktiKinds: BuktiKind[] = ['sales_invoice', 'purchase_invoice', 'customer_receipt', 'supplier_payment', 'cash_in', 'cash_out']
// tax_code per baris: hanya bila berbeda dari kode pajak nota (mis. pendapatan angkut yang tidak kena PPN = BEBAS).
export type BuktiLine = { item_code?: string; account_code?: string; description?: string; qty?: number | string; unit?: string; price?: number | string; discount_pct?: number | string; tax_code?: string }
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
  stock?: { code: string; name: string; unit?: string; method?: string; qty: string | number; unit_cost: string | number }[]
  contacts?: { kind: string; code?: string; name: string; amount?: string | number }[]
}

export const taxCodes: TaxCode[] = [
  { code: 'PPN', name: 'PPN 12%', rate: '0.12', dpp_num: 1, dpp_den: 1 },
  { code: 'PPN-DPP', name: 'PPN 12% DPP 11/12', rate: '0.12', dpp_num: 11, dpp_den: 12 },
  { code: 'BEBAS', name: 'Bebas PPN', rate: '0', dpp_num: 0, dpp_den: 1 },
  // Tarif lama yang masih dipakai banyak naskah UKK (kas_048).
  { code: 'PPN-SEPULUH', name: 'PPN 10%', rate: '0.10', dpp_num: 1, dpp_den: 1 },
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
    const lineTax = cut(y.tax_code, 12).toUpperCase()
    if (taxCodes.some(c => c.code === lineTax)) line.tax_code = lineTax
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
  cogs: { kinds: ['cost_of_sales', 'expense'], patterns: ['harga pokok penjualan', 'cost of goods sold', 'cost of good sold', 'hpp', 'harga pokok penjualan%', 'cost of goods sold%', 'cost of good sold%', 'harga pokok%'], code: '5-1000' },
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
    // Tanpa akun kas (mis. naskah hanya punya "Cash in Bank"), bukti kas memakai akun bank.
    const cashAccount = d.cash_account && known.has(d.cash_account) ? d.cash_account : links.cash || links.bank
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
        const line: DocLine = { qty: num(l.qty), price: num(l.price), discount_pct: num(l.discount_pct ?? '') || '', tax_code: l.tax_code || tax, account }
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
      if (discount) need(d.kind === 'customer_receipt' ? 'sales_discount' : perpetual && !links.purchase_discount ? 'inventory' : 'purchase_discount')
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

// ------------------------------------------------------------------ Nota hasil baca naskah: perbaiki lalu cocokkan dengan kunci naskah
// AI kadang hanya mengisi kepala nota (nomor, tanggal, pihak) tanpa baris barang, memakai tarif PPN yang salah, atau membuat nota
// untuk transaksi yang tidak bisa diinput di Mode Transaksi (denda, potongan PPh, penjualan aset). Nota dilengkapi dari teks soal dan
// kunci jurnal naskah, lalu kunci yang dihitung KAS dari nota dicocokkan dengan kunci naskah. Nota yang tetap tidak cocok dibuang dan
// soalnya tetap soal jurnal biasa, supaya murid tidak pernah mendapat kunci yang berbeda dari naskah tanpa sepengetahuan guru.
export type SettleItem = { prompt: string; lines: KeyLine[]; document?: Bukti }
const normName = (s?: string) => (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const rupiahText = '(\\d{1,3}(?:\\.\\d{3})+(?:,\\d{1,2})?|\\d+(?:,\\d{1,2})?)'
function keyMap(lines: KeyLine[]): Map<string, bigint> {
  const m = new Map<string, bigint>()
  for (const l of lines) {
    const d = hundredths(num(l.debit)) ?? 0n, c = hundredths(num(l.credit)) ?? 0n
    if (d) m.set(l.account_code + '|D', (m.get(l.account_code + '|D') ?? 0n) + d)
    if (c) m.set(l.account_code + '|K', (m.get(l.account_code + '|K') ?? 0n) + c)
  }
  return m
}
// Akun yang berbeda antara dua kunci (akun|sisi).
function keyDiff(a: KeyLine[], b: KeyLine[]): string[] {
  const x = keyMap(a), y = keyMap(b)
  return [...new Set([...x.keys(), ...y.keys()])].filter(k => (x.get(k) ?? 0n) !== (y.get(k) ?? 0n))
}
const amountOf = (l: KeyLine) => (hundredths(num(l.debit)) ?? 0n) || (hundredths(num(l.credit)) ?? 0n)
const isDebit = (l: KeyLine) => (hundredths(num(l.debit)) ?? 0n) > 0n

// Baris barang dari teks soal: "10 unit Printer Rp1.600.000 dan 7 unit Scanner @ Rp1.800.000".
export function itemsFromPrompt(prompt: string, stock: NonNullable<MaterialContext['stock']>): BuktiLine[] {
  const re = new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*(unit|buah|pcs|set|rim|lusin|kodi|kg|box|dus|karton|lembar|botol|pak|pasang|ekor)?\\s+([^\\d,;%()]+?)\\s*(?:@|seharga|dengan harga|harga)?\\s*Rp\\.?\\s?${rupiahText}`, 'gi')
  const out: BuktiLine[] = []
  for (const m of prompt.matchAll(re)) {
    const name = normName(m[3])
    const found = stock.find(s => { const n = normName(s.name); return !!n && (name === n || name.endsWith(' ' + n) || name.includes(n)) })
      ?? stock.find(s => normName(s.code) && name.includes(normName(s.code)))
    if (!found) continue
    const qty = num(m[1].replace(',', '.')), price = num(m[4])
    if (!qty || !price) continue
    out.push({ item_code: found.code, description: found.name.replace(/[“”"]+/g, '').trim(), qty, ...(m[2] ? { unit: m[2].toLowerCase() } : found.unit ? { unit: found.unit } : {}), price })
  }
  return out
}

function taxFromRate(vat: bigint, base: bigint): string | null {
  if (base <= 0n) return null
  if (vat === 0n) return 'BEBAS'
  const per = Number(vat * 10000n / base) / 100   // persen, 2 desimal
  return Math.abs(per - 10) < 0.05 ? 'PPN-SEPULUH' : Math.abs(per - 12) < 0.05 ? 'PPN' : Math.abs(per - 11) < 0.05 ? 'PPN-DPP' : null
}

// Lengkapi satu nota dari teks soal dan kunci naskah. Tidak mengubah nota yang sudah lengkap kecuali kode pajak/akun kas yang jelas salah.
export function repairBukti(doc: Bukti, item: SettleItem, ctx: MaterialContext): Bukti {
  const links = guessLinks(ctx.accounts)
  const known = new Set(ctx.accounts.filter(a => !a.is_header && a.is_active !== false).map(a => a.code))
  const d: Bukti = { ...doc, ...(doc.lines ? { lines: doc.lines.map(l => ({ ...l })) } : {}) }
  const key = item.lines.filter(l => known.has(l.account_code))
  const sale = d.kind === 'sales_invoice'
  const cashLike = new Set([links.cash, links.bank, ...ctx.accounts.filter(a => a.kind === 'asset' && /\b(kas|cash|bank)\b/i.test(a.name)).map(a => a.code)].filter(Boolean))
  // Akun kas/bank dari kunci naskah (cek = bank).
  const wantCashDebit = d.kind === 'customer_receipt' || d.kind === 'cash_in' || (sale && d.cash)
  const cashLine = key.find(l => cashLike.has(l.account_code) && isDebit(l) === wantCashDebit)
  if (cashLine && (d.cash || !['sales_invoice', 'purchase_invoice'].includes(d.kind))) d.cash_account = cashLine.account_code
  if (d.kind === 'sales_invoice' || d.kind === 'purchase_invoice') {
    if (!d.lines?.length) {
      const lines = itemsFromPrompt(item.prompt, ctx.stock ?? [])
      if (lines.length) d.lines = lines
    }
    // Pendapatan angkut penjualan (ditanggung pembeli, tidak kena PPN) = baris akun pendapatan angkut di faktur.
    const freightText = item.prompt.match(new RegExp(`(?:pendapatan angkut|ongkos (?:kirim|angkut)|biaya (?:kirim|angkut)|freight collected|jasa pengiriman|beban angkut)[^\\dR]*Rp\\.?\\s?${rupiahText}`, 'i'))
    const freight = freightText ? hundredths(num(freightText[1])) ?? 0n : 0n
    if (freight && d.lines?.length) {
      if (sale && !d.lines.some(l => l.account_code)) {
        const hit = key.find(l => !isDebit(l) && amountOf(l) === freight && ![links.sales, links.output_vat, links.receivable].includes(l.account_code))
        if (hit) d.lines.push({ account_code: hit.account_code, description: ctx.accounts.find(a => a.code === hit.account_code)?.name ?? 'Pendapatan angkut', qty: '1', price: num(freightText![1]), tax_code: 'BEBAS' })
      } else if (!sale && !num(d.freight ?? '')) d.freight = num(freightText![1])
    }
    // Tarif PPN dari kunci naskah: PPN / (jumlah baris kena pajak).
    const base = (d.lines ?? []).filter(l => !l.tax_code || l.tax_code !== 'BEBAS')
      .reduce((s, l) => s + roundDiv((hundredths(num(l.qty ?? '1')) ?? 100n) * (hundredths(num(l.price)) ?? 0n) * (10000n - (hundredths(num(l.discount_pct ?? '')) ?? 0n)), 1000000n), 0n)
    const vatLine = key.find(l => l.account_code === (sale ? links.output_vat : links.input_vat))
    const tax = taxFromRate(vatLine ? amountOf(vatLine) : 0n, base)
    if (tax) d.tax_code = tax
  } else if (d.kind === 'customer_receipt' || d.kind === 'supplier_payment') {
    const control = d.kind === 'customer_receipt' ? links.receivable : links.payable
    const ctl = key.find(l => l.account_code === control && isDebit(l) === (d.kind === 'supplier_payment'))
    const discAccount = d.kind === 'customer_receipt' ? links.sales_discount : links.purchase_discount || (ctx.inventory === 'perpetual' ? links.inventory : '')
    const disc = key.find(l => l.account_code === discAccount && isDebit(l) === (d.kind === 'customer_receipt'))
    if (ctl && !(d.settles ?? []).some(s => num(s.amount ?? ''))) {
      const invoice = item.prompt.match(/faktur\s+(?:no\.?\s*)?([A-Z]{1,6}[\w/-]*\d[\w/-]*)/i)?.[1] ?? d.settles?.[0]?.invoice ?? 'Saldo awal'
      d.settles = [{ invoice, amount: money(amountOf(ctl)), ...(disc ? { discount: money(amountOf(disc)) } : { discount: '0' }) }]
    }
  } else {
    // Kas masuk/keluar: akun lawan dari kunci naskah bila nota tidak punya baris atau barisnya tidak cocok.
    const side = d.kind === 'cash_out'
    const others = key.filter(l => !cashLike.has(l.account_code) && isDebit(l) === side)
    const current = (d.lines ?? []).filter(l => l.account_code && known.has(l.account_code))
    const sameAsKey = current.length && others.length === current.length && others.every(o => current.some(c => c.account_code === o.account_code && (hundredths(num(c.price)) ?? 0n) === amountOf(o)))
    if (others.length && !sameAsKey) d.lines = others.map(o => {
      const old = (d.lines ?? []).find(l => l.account_code === o.account_code)
      return { account_code: o.account_code, description: old?.description || ctx.accounts.find(a => a.code === o.account_code)?.name || '', qty: '1', price: money(amountOf(o)) }
    })
  }
  return d
}

export type SettleResult = { items: SettleItem[]; kept: number; dropped: { index: number; number: string; reason: string }[]; notes: { index: number; text: string }[] }
// Lengkapi semua nota, hitung kuncinya berurutan, lalu pertahankan hanya nota yang kuncinya sama dengan kunci naskah.
// Beda yang hanya pada HPP/persediaan faktur penjualan diterima (kartu persediaan KAS tidak memuat soal jurnal seperti retur), dengan catatan.
export function settleDocuments(input: SettleItem[], ctx: MaterialContext): SettleResult {
  const links = guessLinks(ctx.accounts)
  const items = input.map(i => i.document ? { ...i, document: repairBukti(i.document, i, ctx) } : { ...i })
  const dropped: SettleResult['dropped'] = [], notes: SettleResult['notes'] = []
  const name = (code: string) => ctx.accounts.find(a => a.code === code)?.name ?? code
  const rp = (v: string) => 'Rp' + Number(v).toLocaleString('id-ID', { maximumFractionDigits: 2 })
  const converted = new Set<number>()
  // Diulang sampai stabil: nota yang dibuang bisa mengubah kartu persediaan nota sesudahnya.
  for (let round = 0; round < 4; round++) {
    const withDocs = items.map((it, index) => ({ it, index })).filter(x => x.it.document)
    if (!withDocs.length) break
    const results = buktiKeys(withDocs.map(x => x.it.document!), ctx)
    let changed = false
    notes.length = 0
    withDocs.forEach(({ it, index }, n) => {
      const doc = it.document!, got = results[n]
      const blocking = got.problems.filter(p => !/belum ada di persediaan materi/.test(p))
      const diff = keyDiff(got.lines, it.lines)
      const stockOnly = diff.length > 0 && doc.kind === 'sales_invoice' && diff.every(k => [links.cogs, links.inventory].includes(k.split('|')[0]))
      let reason = ''
      if (blocking.length) reason = blocking[0]
      else if (diff.length && !stockOnly) {
        const known = new Set(ctx.accounts.map(a => a.code))
        const unknown = [...new Set(it.lines.map(l => l.account_code).filter(c => !known.has(c)))]
        const missing = [...new Set(it.lines.map(l => l.account_code).filter(c => known.has(c) && !got.lines.some(g => g.account_code === c)))]
        const list = (codes: string[]) => codes.slice(0, 3).map(c => known.has(c) ? `${c} ${name(c)}` : c).join(', ')
        reason = unknown.length ? `kunci naskah memakai akun ${list(unknown)} yang tidak ada di daftar akun`
          : missing.length ? `jurnalnya memakai akun ${list(missing)} yang tidak bisa dibuat dari nota Mode Transaksi`
          : `jurnal dari nota berbeda dengan kunci naskah pada akun ${list([...new Set(diff.map(k => k.split('|')[0]))])}`
      }
      // Pelunasan dengan denda/biaya lain: coba sebagai bukti kas keluar/masuk dengan pemasok/pelanggannya (utang/piutang tetap per kontak).
      // Juga untuk pembayaran ke akun kewajiban lain (mis. kartu kredit, pinjaman bank) yang pihaknya bukan pemasok: kas keluar tanpa pemasok.
      if (reason && !/dipakai dua kali/.test(reason) && (doc.kind === 'customer_receipt' || doc.kind === 'supplier_payment') && !converted.has(index)) {
        converted.add(index)
        const { settles: _s, lines: _l, party, party_code, ...head } = doc
        const side = doc.kind === 'customer_receipt' ? 'customer' : 'supplier'
        const contact = (ctx.contacts ?? []).some(c => c.kind === side && (same(c.name, party) || same(c.code, party_code)))
        items[index] = { ...it, document: repairBukti({ ...head, ...(contact ? { party, ...(party_code ? { party_code } : {}) } : {}), kind: doc.kind === 'customer_receipt' ? 'cash_in' : 'cash_out' }, it, ctx) }
        changed = true
        return
      }
      if (reason) {
        dropped.push({ index, number: doc.number, reason })
        items[index] = { prompt: it.prompt, lines: it.lines }
        changed = true
      } else if (stockOnly) {
        const want = it.lines.find(l => l.account_code === links.cogs), have = got.lines.find(l => l.account_code === links.cogs)
        notes.push({ index, text: `${doc.number}: HPP dihitung dari kartu persediaan KAS (${rp(have ? have.debit : '0')}), kunci naskah ${rp(want ? want.debit : '0')}. Bedanya karena transaksi persediaan sebelumnya (mis. retur) tetap soal jurnal.` })
      }
    })
    if (!changed) break
  }
  return { items, kept: items.filter(i => i.document).length, dropped, notes }
}

// Jenis nota dari teks soal (untuk soal jurnal dari templat Excel atau AI yang tidak mengisi "document").
// Retur, nota kredit/debit, penyesuaian, dan memo tetap soal jurnal (null).
export function guessBukti(prompt: string, date: string, contacts: NonNullable<MaterialContext['contacts']>): Bukti | null {
  const p = prompt.replace(/\s+/g, ' ')
  if (/retur|nota (kredit|debit)|penyesuaian|memo|koreksi|penyusutan|kerugian piutang/i.test(p)) return null
  const number = p.match(/\b(?:no\.?|nomor)\s*:?\s*([A-Z0-9][\w/.-]*\d[\w/-]*)/i)?.[1]?.replace(/[.,]$/, '')
  if (!number || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const low = p.toLowerCase()
  const find = (kind: string) => contacts.filter(c => c.kind === kind).sort((a, b) => b.name.length - a.name.length).find(c => low.includes(c.name.toLowerCase()))
  const terms = p.match(/\d+(?:[.,]\d+)?\s*\/\s*\d+\s*,?\s*(?:n|net)\s*\/?\s*\d+/i)?.[0]
  const base = { number, date }
  if (/faktur penjualan|nota penjualan|nota kontan|penjualan (kredit|tunai)/i.test(p)) {
    const c = find('customer'), cash = /nota kontan|penjualan tunai|secara tunai|dibayar tunai/i.test(p)
    const name = c?.name ?? p.match(/kepada ([A-Z][\w .&-]+?)(?= \d| untuk| sebanyak| atas|,|\.)/)?.[1]
    if (!c && !cash) return null
    return { ...base, kind: 'sales_invoice', ...(name ? { party: name } : {}), ...(c?.code ? { party_code: c.code } : {}), ...(cash ? { cash: true } : {}), ...(terms && !cash ? { terms } : {}) }
  }
  if (/faktur pembelian|nota pembelian|pembelian (kredit|tunai)/i.test(p)) {
    const c = find('supplier'), cash = /pembelian tunai|secara tunai|dibayar tunai/i.test(p)
    if (!c && !cash) return null
    return { ...base, kind: 'purchase_invoice', ...(c ? { party: c.name, ...(c.code ? { party_code: c.code } : {}) } : {}), ...(cash ? { cash: true } : {}), ...(terms && !cash ? { terms } : {}) }
  }
  if (/penerimaan kas|kas masuk|kuitansi|menerima/i.test(p)) {
    const c = find('customer')
    if (c && /piutang|pelunasan|faktur/i.test(p)) return { ...base, kind: 'customer_receipt', party: c.name, ...(c.code ? { party_code: c.code } : {}) }
    return { ...base, kind: 'cash_in' }
  }
  if (/pengeluaran kas|kas keluar|membayar|pembayaran|melunasi|pengisian/i.test(p)) {
    const c = find('supplier')
    if (c && /utang|hutang|pelunasan|faktur/i.test(p)) return { ...base, kind: 'supplier_payment', party: c.name, ...(c.code ? { party_code: c.code } : {}) }
    return { ...base, kind: 'cash_out' }
  }
  return null
}

// Sistem persediaan dan kode pajak dari ketentuan naskah ("sistem persediaan perpetual", "PPN 10%").
export function settingsFromText(text: string): { inventory?: 'periodic' | 'perpetual'; tax?: string } {
  const out: { inventory?: 'periodic' | 'perpetual'; tax?: string } = {}
  if (/perp[ea]c?tual/i.test(text)) out.inventory = 'perpetual'
  else if (/periodi[kc]|sistem fisik/i.test(text)) out.inventory = 'periodic'
  const rate = text.match(/PPN[^\d%]{0,20}(\d{1,2})\s*%/i)?.[1]
  if (rate === '10') out.tax = 'PPN-SEPULUH'; else if (rate === '11') out.tax = 'PPN-DPP'; else if (rate === '12') out.tax = 'PPN'
  return out
}
