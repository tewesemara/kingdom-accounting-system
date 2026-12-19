// Mode Transaksi: hitungan bukti di layar. Rumusnya sama persis dengan kas_private.post_document (kas_046),
// jadi angka yang dilihat murid sebelum menyimpan sama dengan jurnal yang dibuat server.
// Semua nominal dalam sen (bigint) agar tidak ada selisih pembulatan.

export type TaxCode = { code: string; name: string; rate: string; dpp_num: number; dpp_den: number }
export type DocLine = { qty: string; price: string; discount_pct: string; tax_code: string; account: string }
export type JournalRow = { account: string; debit: bigint; credit: bigint; contact?: boolean }

// "12.5" -> 1250n (dua angka desimal). Isian kosong atau tidak valid -> null.
export function hundredths(text: string): bigint | null {
  const value = text.trim()
  if (!/^\d{1,18}([.]\d{0,2})?$/.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))
}

// Pembagian bulat setengah menjauhi nol, sama dengan round() numerik PostgreSQL.
export function roundDiv(a: bigint, b: bigint): bigint {
  const negative = (a < 0n) !== (b < 0n)
  const x = a < 0n ? -a : a, y = b < 0n ? -b : b
  const q = (2n * x + y) / (2n * y)
  return negative ? -q : q
}

// Nilai baris = kuantitas x harga x (1 - diskon%), dibulatkan ke sen.
export function lineAmount(line: Pick<DocLine, 'qty' | 'price' | 'discount_pct'>): bigint {
  const qty = hundredths(line.qty), price = hundredths(line.price), disc = hundredths(line.discount_pct || '0')
  if (qty === null || price === null || disc === null || disc > 10000n) return 0n
  return roundDiv(qty * price * (10000n - disc), 1000000n)
}

// Tarif "0.12" -> 1200n (dalam per sepuluh ribu).
function rateBp(rate: string): bigint {
  const [whole, fraction = ''] = String(rate).split('.')
  return BigInt(whole || '0') * 10000n + BigInt((fraction + '0000').slice(0, 4))
}

// PPN dihitung per kode pajak atas seluruh bukti: DPP = dasar x pembilang/penyebut (dibulatkan ke sen),
// PPN = DPP x tarif dibulatkan ke rupiah.
export function taxFor(base: bigint, code: TaxCode): { dpp: bigint; tax: bigint } {
  if (!code.dpp_den) return { dpp: 0n, tax: 0n }
  const dpp = roundDiv(base * BigInt(code.dpp_num), BigInt(code.dpp_den))
  const tax = roundDiv(dpp * rateBp(code.rate), 1000000n) * 100n
  return { dpp, tax }
}

export function invoiceTotals(lines: DocLine[], codes: TaxCode[], freight = 0n) {
  const amounts = lines.map(lineAmount)
  const subtotal = amounts.reduce((sum, a) => sum + a, 0n)
  const groups = new Map<string, bigint>()
  lines.forEach((line, i) => { if (line.tax_code) groups.set(line.tax_code, (groups.get(line.tax_code) ?? 0n) + amounts[i]) })
  const taxes = [...groups].map(([code, base]) => {
    const found = codes.find(c => c.code === code)
    const { dpp, tax } = found ? taxFor(base, found) : { dpp: 0n, tax: 0n }
    return { code, base, dpp, tax }
  })
  const tax = taxes.reduce((sum, t) => sum + t.tax, 0n)
  return { amounts, subtotal, taxes, tax, freight, total: subtotal + tax + freight }
}

// Potongan tunai yang berlaku bila dibayar dalam masa diskon (mis. 2/10, n/30).
export function earlyDiscount(outstanding: bigint, pct: string | null, days: number | null, invoiceDate: string, payDate: string): bigint {
  const rate = hundredths(pct ?? '')
  if (!rate || days === null || days === undefined || !invoiceDate || !payDate) return 0n
  const elapsed = (Date.parse(payDate) - Date.parse(invoiceDate)) / 86400000
  if (!(elapsed >= 0 && elapsed <= days)) return 0n
  return roundDiv(outstanding * rate, 10000n)
}

// Gabungkan baris jurnal per akun dan sisi (urutan mengikuti kemunculan pertama), seperti tampilan jurnal yang dibuat server.
export function mergeJournal(rows: JournalRow[]): JournalRow[] {
  const out: JournalRow[] = []
  for (const row of rows) {
    if (row.debit === 0n && row.credit === 0n) continue
    const side = row.debit > 0n ? 'debit' : 'credit'
    const same = out.find(r => r.account === row.account && Boolean(r.contact) === Boolean(row.contact) && (side === 'debit' ? r.debit > 0n : r.credit > 0n))
    if (same) { same.debit += row.debit; same.credit += row.credit } else out.push({ ...row })
  }
  return out
}

// Pratinjau jurnal faktur penjualan atau pembelian. links = kode akun terhubung; cost = HPP per baris (perpetual).
export function invoiceJournal(kind: 'sales_invoice' | 'purchase_invoice', lines: DocLine[], codes: TaxCode[], links: Record<string, string>,
  opts: { cash: boolean; cashAccount: string; perpetual: boolean; freight?: bigint; cost?: bigint }): JournalRow[] {
  const totals = invoiceTotals(lines, codes, opts.freight ?? 0n)
  const rows: JournalRow[] = []
  if (kind === 'sales_invoice') {
    rows.push(opts.cash ? { account: opts.cashAccount, debit: totals.total, credit: 0n } : { account: links.receivable, debit: totals.total, credit: 0n, contact: true })
    lines.forEach((line, i) => rows.push({ account: line.account || links.sales, debit: 0n, credit: totals.amounts[i] }))
    rows.push({ account: links.output_vat, debit: 0n, credit: totals.tax })
    if (opts.perpetual && opts.cost) rows.push({ account: links.cogs, debit: opts.cost, credit: 0n }, { account: links.inventory, debit: 0n, credit: opts.cost })
  } else {
    lines.forEach((line, i) => rows.push({ account: line.account || (opts.perpetual ? links.inventory : links.purchases), debit: totals.amounts[i], credit: 0n }))
    rows.push({ account: links.freight_in, debit: totals.freight, credit: 0n })
    rows.push({ account: links.input_vat, debit: totals.tax, credit: 0n })
    rows.push(opts.cash ? { account: opts.cashAccount, debit: 0n, credit: totals.total } : { account: links.payable, debit: 0n, credit: totals.total, contact: true })
  }
  return mergeJournal(rows)
}

// Pratinjau jurnal penerimaan pelanggan atau pembayaran pemasok.
export function settlementJournal(kind: 'customer_receipt' | 'supplier_payment', applied: bigint, discount: bigint, links: Record<string, string>,
  opts: { cashAccount: string; perpetual: boolean }): JournalRow[] {
  const cash = applied - discount
  if (kind === 'customer_receipt') return mergeJournal([
    { account: opts.cashAccount, debit: cash, credit: 0n },
    { account: links.sales_discount, debit: discount, credit: 0n },
    { account: links.receivable, debit: 0n, credit: applied, contact: true }])
  return mergeJournal([
    { account: links.payable, debit: applied, credit: 0n, contact: true },
    { account: opts.cashAccount, debit: 0n, credit: cash },
    // Perpetual: ke akun Potongan Pembelian bila ada (naskah UKK/MYOB), selain itu mengurangi Persediaan (kas_048).
    { account: opts.perpetual && !links.purchase_discount ? links.inventory : links.purchase_discount, debit: 0n, credit: discount }])
}

// Kas masuk/keluar: tiap baris akun lawan, satu baris kas untuk totalnya.
export function cashJournal(kind: 'cash_in' | 'cash_out', lines: { account: string; amount: bigint }[], cashAccount: string): JournalRow[] {
  const total = lines.reduce((sum, l) => sum + l.amount, 0n)
  const other = lines.map(l => kind === 'cash_in' ? { account: l.account, debit: 0n, credit: l.amount } : { account: l.account, debit: l.amount, credit: 0n })
  const cash = kind === 'cash_in' ? { account: cashAccount, debit: total, credit: 0n } : { account: cashAccount, debit: 0n, credit: total }
  return mergeJournal(kind === 'cash_in' ? [cash, ...other] : [...other, cash])
}

// Sen -> teks nominal untuk dikirim ke server ("1234.5" -> "1234.50").
export function plain(value: bigint): string {
  const negative = value < 0n, abs = negative ? -value : value
  return (negative ? '-' : '') + String(abs / 100n) + '.' + String(abs % 100n).padStart(2, '0')
}
