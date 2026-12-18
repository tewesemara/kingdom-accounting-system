// Daftar akun dan neraca saldo dari naskah soal (mis. paket UKK) yang dibaca AI.
// Dibersihkan di perangkat sebelum dipakai: kode diseragamkan (11110 -> 1-1110), akun ganda dibuang,
// neraca saldo hanya memuat akun yang ada di daftar, dan kunci jurnal bisa dipetakan ke daftar akun lain.
import { recodeBukti, type Bukti } from './bukti.ts'

export type DocAccount = { code: string; name: string; kind: string; normal: 'debit' | 'credit' }
export type DocLine = { account_code: string; debit: string; credit: string }
export type DocOpening = { date: string; label: string; lines: DocLine[]; debit: number; credit: number; printed?: { debit: number; credit: number } }

const kinds = new Set(['asset', 'liability', 'equity', 'revenue', 'cost_of_sales', 'expense', 'other_income', 'other_expense'])
const debitKinds = new Set(['asset', 'cost_of_sales', 'expense', 'other_expense'])

// Kode bergaya MYOB: angka pertama, tanda hubung, sisa angka (11110, 1.1110, 1-1110 -> 1-1110).
export function docCode(value: unknown): string {
  const digits = String(value ?? '').replace(/[^0-9]/g, '')
  return digits.length >= 3 && digits.length <= 12 ? `${digits[0]}-${digits.slice(1)}` : ''
}

// Nominal bulat dari angka atau teks ("1.500.000", "1,500,000", "1.500.000,00", "Rp 2.000"). 0 bila tidak sah.
export const whole = (value: unknown) => {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? Math.round(value) : 0
  let s = String(value ?? '').replace(/rp\.?/i, '').replace(/\s+/g, '')
  if (/[.,]\d{1,2}$/.test(s) && !/^\d{1,3}([.,]\d{3})+$/.test(s)) s = s.slice(0, s.search(/[.,]\d{1,2}$/))
  const n = Number(s.replace(/[^0-9]/g, ''))
  return Number.isFinite(n) && n > 0 ? n : 0
}
const nameKey = (value: unknown) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const kindByDigit = ['', 'asset', 'liability', 'equity', 'revenue', 'cost_of_sales', 'expense', 'other_income', 'other_expense']

// Akun di neraca saldo yang kodenya tidak ada di daftar akun naskah: dicocokkan dulu lewat nama akunnya
// (kode di neraca saldo kadang beda nomor/format), bila tetap tidak ada ditambahkan ke daftar akun dengan nama
// dari neraca saldo. Dengan begitu tidak ada baris yang hilang diam-diam sehingga neraca saldo jadi tidak seimbang.
export function openingAccounts(raw: unknown, accounts: DocAccount[]): { accounts: DocAccount[]; opening: unknown } {
  const o = raw as { lines?: unknown } | null
  if (!o || !Array.isArray(o.lines)) return { accounts, opening: raw }
  const list = [...accounts], known = new Set(list.map(a => a.code))
  const byName = new Map(list.map(a => [nameKey(a.name), a.code]))
  const lines = o.lines.map(item => {
    const l = (item ?? {}) as Record<string, unknown>
    const code = docCode(l.account_code), key = nameKey(l.account_name)
    if (code && known.has(code)) return l
    const same = key ? byName.get(key) : undefined
    if (same) return { ...l, account_code: same }
    const name = String(l.account_name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)
    const kind = kindByDigit[Number(code[0])]
    if (code && name && kind) {
      list.push({ code, name, kind, normal: /akum|accum/i.test(name) || !debitKinds.has(kind) ? 'credit' : 'debit' })
      known.add(code); byName.set(key, code)
    }
    return l
  })
  return { accounts: list.sort((x, y) => x.code.localeCompare(y.code)), opening: { ...o, lines } }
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

// Neraca saldo dari dua bagian naskah: baris akun yang belum ada di bagian pertama ditambahkan (akun yang sama tidak dihitung dua kali).
export function mergeOpening(first: unknown, next: unknown): unknown {
  const a = first as { lines?: unknown[] } | null, b = next as { lines?: unknown[]; total_debit?: unknown; total_credit?: unknown } | null
  if (!a || !Array.isArray(a.lines) || !b || !Array.isArray(b.lines)) return first
  const key = (l: unknown) => docCode((l as Record<string, unknown>)?.account_code) || nameKey((l as Record<string, unknown>)?.account_name)
  const seen = new Set(a.lines.map(key))
  const extra = b.lines.filter(l => !seen.has(key(l)))
  const t = a as { total_debit?: unknown; total_credit?: unknown }
  return { ...a, lines: [...a.lines, ...extra], total_debit: whole(t.total_debit) || b.total_debit, total_credit: whole(t.total_credit) || b.total_credit }
}

// Neraca saldo: akun dijumlahkan per kode, tanggal dipindah ke tahun buku tujuan. null bila kosong.
export function cleanOpening(raw: unknown, accounts: DocAccount[], year: number): DocOpening | null {
  const o = raw as { date?: unknown; label?: unknown; lines?: unknown } | null
  if (!o || !Array.isArray(o.lines)) return null
  const net = new Map<string, number>()
  void accounts // kode yang tidak ada di daftar akun tetap dipertahankan agar terlihat di tabel periksa
  for (const item of o.lines) {
    const l = item as Record<string, unknown>
    const code = docCode(l?.account_code) || String(l?.account_code ?? '').trim().slice(0, 20)
    if (!code) continue
    net.set(code, (net.get(code) ?? 0) + whole(l.debit) - whole(l.credit))
  }
  const lines: DocLine[] = [...net].filter(([, n]) => n !== 0).sort(([a], [b]) => a.localeCompare(b))
    .map(([code, n]) => ({ account_code: code, debit: n > 0 ? String(n) : '0', credit: n < 0 ? String(-n) : '0' }))
  if (lines.length < 2) return null
  const match = String(o.date ?? '').match(/^\d{4}-(\d{2})-(\d{2})$/)
  const date = match && !Number.isNaN(Date.parse(`${year}-${match[1]}-${match[2]}T00:00:00Z`)) ? `${year}-${match[1]}-${match[2]}` : `${year}-01-01`
  const debit = lines.reduce((s, l) => s + Number(l.debit), 0), credit = lines.reduce((s, l) => s + Number(l.credit), 0)
  const t = o as { total_debit?: unknown; total_credit?: unknown }
  const printed = whole(t.total_debit) || whole(t.total_credit) ? { debit: whole(t.total_debit), credit: whole(t.total_credit) } : undefined
  return { date, label: String(o.label ?? '').trim().slice(0, 120), lines, debit, credit, ...(printed ? { printed } : {}) }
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
    const i = item as { lines?: unknown; document?: Bukti }
    if (!Array.isArray(i?.lines)) return item
    const re = (code: string) => { const c = docCode(code); return c ? (map ? map.get(c) ?? c : c) : code }
    return { ...i, lines: i.lines.map(line => {
      const l = line as { account_code?: unknown }
      const code = docCode(l?.account_code)
      return code ? { ...l, account_code: map ? map.get(code) ?? code : code } : line
    }), ...(i.document ? { document: recodeBukti(i.document, re) } : {}) }
  })
}
