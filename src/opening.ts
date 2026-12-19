// Menu Saldo awal ala MYOB: mengubah isian formulir (saldo per akun + rincian pelanggan/pemasok)
// menjadi baris satu jurnal saldo awal, dan sebaliknya membaca jurnal saldo awal yang sudah ada ke formulir.
// Nominal disimpan sebagai teks polos "1234567.89" (lihat AmountInput) dan dihitung dalam sen (bigint).

export type OpeningAmount = { debit: string; credit: string }
export type OpeningDetail = { key: string; contact_id: string; account_code: string; amount: string }
export type OpeningItem = { account_code: string; debit: string; credit: string; contact_id?: string }
export type PostedOpeningLine = { account_code: string; debit: string; credit: string; contact_id: string | null }

export type ControlKind = (code: string) => 'customer' | 'supplier' | null
// Akun kontrol bawaan: piutang usaha 1-13xx dirinci per pelanggan, utang usaha 2-11xx per pemasok.
export const controlKind: ControlKind = code => code.startsWith('1-13') ? 'customer' : code.startsWith('2-11') ? 'supplier' : null
export const receivableName = (name: string) => /^(piutang (usaha|dagang)|accounts receivable|trade receivable)/i.test(name.trim())
export const payableName = (name: string) => /^(h?utang (usaha|dagang)|accounts payable|trade payable)/i.test(name.trim())
// Sama dengan kas_private.control_kind (kas_051): akun terhubung, nama akun (piutang/utang usaha atau dagang),
// atau kode 1-13xx / 2-11xx yang bernama piutang/utang. Jadi naskah dengan kode lain (1-1200 Piutang Dagang) tetap dikenali.
export function makeControlKind(accounts: { code: string; name: string; kind: string }[], links: { receivable?: string | null; payable?: string | null } = {}): ControlKind {
  const byCode = new Map(accounts.map(a => [a.code, a]))
  return code => {
    if (!code) return null
    if (code === links.receivable) return 'customer'
    if (code === links.payable) return 'supplier'
    const a = byCode.get(code)
    if (!a) return null
    if (a.kind === 'asset' && (receivableName(a.name) || (code.startsWith('1-13') && /piutang/i.test(a.name)))) return 'customer'
    if (a.kind === 'liability' && (payableName(a.name) || (code.startsWith('2-11') && /(^| )h?utang/i.test(a.name)))) return 'supplier'
    return null
  }
}

export function toCents(value: string): bigint {
  const text = (value || '0').replace(',', '.')
  if (!/^-?[0-9]{1,18}([.][0-9]{1,2})?$/.test(text)) return 0n
  const negative = text.startsWith('-')
  const [whole, fraction = ''] = (negative ? text.slice(1) : text).split('.')
  const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))
  return negative ? -amount : amount
}
export function fromCents(value: bigint): string {
  const absolute = value < 0n ? -value : value
  const fraction = absolute % 100n
  return (value < 0n ? '-' : '') + String(absolute / 100n) + (fraction ? '.' + String(fraction).padStart(2, '0') : '')
}

// Total rincian (selalu positif: piutang di debit, utang di kredit) per akun kontrol.
export function detailTotals(details: OpeningDetail[]): Record<string, bigint> {
  const totals: Record<string, bigint> = {}
  for (const d of details) if (d.account_code) totals[d.account_code] = (totals[d.account_code] ?? 0n) + toCents(d.amount)
  return totals
}

// Saldo bersih (debit − kredit) per akun yang dipakai: akun kontrol yang punya rincian mengikuti total rinciannya.
export function netByAccount(codes: string[], amounts: Record<string, OpeningAmount>, details: OpeningDetail[], kindOf: ControlKind = controlKind): Record<string, bigint> {
  const fromDetails = detailTotals(details)
  const net: Record<string, bigint> = {}
  for (const code of codes) {
    const kind = kindOf(code)
    if (kind && fromDetails[code] !== undefined) net[code] = kind === 'customer' ? fromDetails[code] : -fromDetails[code]
    else net[code] = toCents(amounts[code]?.debit ?? '') - toCents(amounts[code]?.credit ?? '')
  }
  return net
}

export function buildOpeningItems(codes: string[], amounts: Record<string, OpeningAmount>, details: OpeningDetail[], kindOf: ControlKind = controlKind): OpeningItem[] {
  const fromDetails = detailTotals(details)
  const net = netByAccount(codes, amounts, details, kindOf)
  const items: OpeningItem[] = []
  for (const code of codes) {
    const kind = kindOf(code)
    if (kind && fromDetails[code] !== undefined) {
      for (const d of details) {
        const value = toCents(d.amount)
        if (d.account_code !== code || value === 0n) continue
        const side = (kind === 'customer') === (value > 0n)
        const abs = value < 0n ? -value : value
        items.push({ account_code: code, debit: side ? fromCents(abs) : '0', credit: side ? '0' : fromCents(abs), ...(d.contact_id ? { contact_id: d.contact_id } : {}) })
      }
      continue
    }
    const value = net[code]
    if (value === 0n) continue
    items.push({ account_code: code, debit: value > 0n ? fromCents(value) : '0', credit: value < 0n ? fromCents(-value) : '0' })
  }
  return items
}

// Jurnal saldo awal yang sudah ada -> isian formulir. Baris akun kontrol yang membawa kontak menjadi rincian.
export function readOpening(lines: PostedOpeningLine[], newKey: () => string, kindOf: ControlKind = controlKind): { amounts: Record<string, OpeningAmount>; details: OpeningDetail[] } {
  const net: Record<string, bigint> = {}
  const details: OpeningDetail[] = []
  for (const line of lines) {
    const value = toCents(line.debit) - toCents(line.credit)
    const kind = kindOf(line.account_code)
    if (kind && line.contact_id) {
      details.push({ key: newKey(), contact_id: line.contact_id, account_code: line.account_code, amount: fromCents(kind === 'customer' ? value : -value) })
    } else net[line.account_code] = (net[line.account_code] ?? 0n) + value
  }
  // Akun kontrol yang sebagian barisnya tanpa kontak: sisanya tetap terbaca di kolom saldo akun.
  const amounts: Record<string, OpeningAmount> = {}
  for (const [code, value] of Object.entries(net)) {
    if (value === 0n) continue
    amounts[code] = value > 0n ? { debit: fromCents(value), credit: '' } : { debit: '', credit: fromCents(-value) }
  }
  for (const code of Object.keys(amounts)) {
    if (kindOf(code) && details.some(d => d.account_code === code)) {
      // Rincian menentukan saldo akun kontrol; sisa tanpa kontak menjadi baris rincian tanpa nama agar tidak hilang.
      const value = net[code]
      details.push({ key: newKey(), contact_id: '', account_code: code, amount: fromCents(kindOf(code) === 'customer' ? value : -value) })
      delete amounts[code]
    }
  }
  return { amounts, details }
}
