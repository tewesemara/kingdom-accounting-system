// Daftar akun dan neraca saldo dari naskah soal (mis. paket UKK) yang dibaca AI.
// Dibersihkan di perangkat sebelum dipakai: kode diseragamkan (11110 -> 1-1110), akun ganda dibuang,
// neraca saldo hanya memuat akun yang ada di daftar, dan kunci jurnal bisa dipetakan ke daftar akun lain.

export type DocAccount = { code: string; name: string; kind: string; normal: 'debit' | 'credit' }
export type DocLine = { account_code: string; debit: string; credit: string }
export type DocOpening = { date: string; label: string; lines: DocLine[]; debit: number; credit: number }

const kinds = new Set(['asset', 'liability', 'equity', 'revenue', 'cost_of_sales', 'expense', 'other_income', 'other_expense'])
const debitKinds = new Set(['asset', 'cost_of_sales', 'expense', 'other_expense'])

// Kode bergaya MYOB: angka pertama, tanda hubung, sisa angka (11110, 1.1110, 1-1110 -> 1-1110).
export function docCode(value: unknown): string {
  const digits = String(value ?? '').replace(/[^0-9]/g, '')
  return digits.length >= 3 && digits.length <= 12 ? `${digits[0]}-${digits.slice(1)}` : ''
}

const whole = (value: unknown) => {
  const n = Math.round(Number(String(value ?? '0').replace(/[^0-9.-]/g, '')))
  return Number.isFinite(n) && n > 0 ? n : 0
}

export function cleanDocAccounts(raw: unknown): DocAccount[] {
  const seen = new Set<string>(), out: DocAccount[] = []
  for (const item of Array.isArray(raw) ? raw : []) {
    const a = item as Record<string, unknown>
    const code = docCode(a?.code), name = String(a?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)
    const kind = String(a?.kind ?? '')
    if (!code || !name || !kinds.has(kind) || seen.has(code)) continue
    seen.add(code)
    const normal = a?.normal === 'debit' || a?.normal === 'credit' ? a.normal : debitKinds.has(kind) ? 'debit' : 'credit'
    out.push({ code, name, kind, normal })
  }
  return out.sort((x, y) => x.code.localeCompare(y.code)).slice(0, 300)
}

// Neraca saldo: akun dijumlahkan per kode, tanggal dipindah ke tahun buku tujuan. null bila kosong.
export function cleanOpening(raw: unknown, accounts: DocAccount[], year: number): DocOpening | null {
  const o = raw as { date?: unknown; label?: unknown; lines?: unknown } | null
  if (!o || !Array.isArray(o.lines)) return null
  const known = new Set(accounts.map(a => a.code)), net = new Map<string, number>()
  for (const item of o.lines) {
    const l = item as Record<string, unknown>
    const code = docCode(l?.account_code)
    if (!known.has(code)) continue
    net.set(code, (net.get(code) ?? 0) + whole(l.debit) - whole(l.credit))
  }
  const lines: DocLine[] = [...net].filter(([, n]) => n !== 0).sort(([a], [b]) => a.localeCompare(b))
    .map(([code, n]) => ({ account_code: code, debit: n > 0 ? String(n) : '0', credit: n < 0 ? String(-n) : '0' }))
  if (lines.length < 2) return null
  const match = String(o.date ?? '').match(/^\d{4}-(\d{2})-(\d{2})$/)
  const date = match && !Number.isNaN(Date.parse(`${year}-${match[1]}-${match[2]}T00:00:00Z`)) ? `${year}-${match[1]}-${match[2]}` : `${year}-01-01`
  const debit = lines.reduce((s, l) => s + Number(l.debit), 0), credit = lines.reduce((s, l) => s + Number(l.credit), 0)
  return { date, label: String(o.label ?? '').trim().slice(0, 120), lines, debit, credit }
}

// Padanan kode naskah -> kode daftar akun tujuan (hanya kode tujuan yang benar-benar ada).
export function cleanAccountMap(raw: unknown, targetCodes: string[]): Map<string, string> {
  const target = new Set(targetCodes), map = new Map<string, string>()
  for (const item of Array.isArray(raw) ? raw : []) {
    const m = item as Record<string, unknown>
    const from = docCode(m?.from), to = String(m?.to ?? '').trim()
    if (from && target.has(to) && !map.has(from)) map.set(from, to)
  }
  return map
}

// Kunci jurnal soal memakai kode naskah; seragamkan formatnya, atau ganti ke kode tujuan bila ada padanannya.
export function recodeItems(items: unknown[], map?: Map<string, string>): unknown[] {
  return items.map(item => {
    const i = item as { lines?: unknown }
    if (!Array.isArray(i?.lines)) return item
    return { ...i, lines: i.lines.map(line => {
      const l = line as { account_code?: unknown }
      const code = docCode(l?.account_code)
      return code ? { ...l, account_code: map ? map.get(code) ?? code : code } : line
    }) }
  })
}
