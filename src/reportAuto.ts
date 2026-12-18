// Laporan keuangan murid yang terisi otomatis: begitu murid memilih akun, jumlahnya diambil dari neraca saldo
// (setelah penyesuaian) buku murid sendiri atau dari guru, dan totalnya dihitung otomatis. Murid dinilai dari
// ketepatan memilih akun dan kelompoknya; cara hitungnya sama dengan kunci di server (kas_private.report_expected).
import { cents } from './money.ts'

export type BasisRow = { kind: string; normal: string; net: bigint }
export type Basis = Map<string, BasisRow>
type Row = { section: string; account_code: string; amount: string }
type Answer = { rows: Row[]; totals: Record<string, string>; picks?: Record<string, string> }

const incomeKinds = ['revenue', 'cost_of_sales', 'expense', 'other_income', 'other_expense']
const creditKinds = ['revenue', 'other_income', 'liability']

export const plain = (value: bigint) => {
  const a = value < 0n ? -value : value, f = a % 100n
  return (value < 0n ? '-' : '') + String(a / 100n) + (f ? '.' + String(f).padStart(2, '0') : '')
}
const safe = (value: string | undefined) => {
  const v = String(value ?? '').trim().replace(/\s/g, '').replace('−', '-').replace(',', '.')
  return /^-?[0-9]{1,18}(\.[0-9]{1,2})?$/.test(v) ? cents(v) : 0n
}

// Dasar laporan dari baris neraca saldo (debit/kredit dalam rupiah) dan jenis akunnya.
export function basisOf(lines: { code: string; debit: string; credit: string; kind?: string; normal?: string }[],
  kindOf: (code: string) => { kind: string; normal?: string } | undefined): Basis {
  const out: Basis = new Map()
  for (const l of lines) {
    const meta = l.kind ? { kind: l.kind, normal: l.normal } : kindOf(l.code)
    const kind = meta?.kind ?? ({ '1': 'asset', '2': 'liability', '3': 'equity', '4': 'revenue', '5': 'cost_of_sales', '7': 'other_income', '8': 'other_expense' } as Record<string, string>)[l.code[0]] ?? 'expense'
    const normal = meta?.normal ?? (['asset', 'cost_of_sales', 'expense', 'other_expense'].includes(kind) ? 'debit' : 'credit')
    const prev = out.get(l.code)
    out.set(l.code, { kind, normal, net: (prev?.net ?? 0n) + safe(l.debit) - safe(l.credit) })
  }
  return out
}

// Jumlah akun di laporan, tandanya seperti kunci: pendapatan dan kewajiban positif bila bersaldo kredit,
// akun pengurang (retur penjualan, akumulasi penyusutan) jadi minus.
export const rowAmount = (basis: Basis, code: string) => {
  const b = basis.get(code)
  if (!b) return 0n
  return creditKinds.includes(b.kind) ? -b.net : b.net
}

export function basisEquity(basis: Basis) {
  let profit = 0n, capital = 0n, drawing = 0n
  for (const b of basis.values()) {
    if (incomeKinds.includes(b.kind)) profit -= b.net
    else if (b.kind === 'equity' && b.normal !== 'debit') capital -= b.net
    else if (b.kind === 'equity') drawing += b.net
  }
  return { profit, capital, drawing, ending: capital + profit - drawing }
}

// Jawaban dengan jumlah tiap akun dan total yang dihitung otomatis. Laba rugi dan total neraca dihitung dari akun
// yang dipilih murid (akun terlewat membuat totalnya salah); laba bersih dan modal akhir di perubahan modal/neraca
// diambil dari laporan laba rugi / perubahan modal murid sendiri bila ada di tugas (selain itu dari neraca saldo). Di perubahan modal murid memilih akun modal dan akun prive; saldonya diambil dari
// neraca saldo (akun yang salah membuat modal awal/prive dan modal akhirnya salah). Prive tanpa akun dihitung 0.
// chain: laporan sebelumnya di tugas yang sama. undefined = tidak ada laporan itu (pakai neraca saldo),
// null = laporannya belum disusun (kolomnya kosong), selain itu nilai dari jawaban murid sendiri.
export type Chain = { net_income?: string | null; ending?: string | null }
const fromChain = (value: string | null | undefined, fallback: bigint) => value === undefined ? fallback : value === null ? null : safe(value)

export function fillReport(type: string, answer: Answer, basis: Basis, chain: Chain = {}): Answer {
  if (!['income', 'equity', 'balance'].includes(type)) return answer
  const rows = answer.rows.map(r => r.account_code ? { ...r, amount: plain(rowAmount(basis, r.account_code)) } : r)
  const sum = (section: string) => rows.filter(r => r.section === section).reduce((s, r) => s + safe(r.amount), 0n)
  const eq = basisEquity(basis)
  let totals: Record<string, string>
  if (type === 'income') totals = { net_income: plain(sum('revenue') + sum('other_income') - sum('cost_of_sales') - sum('expense') - sum('other_expense')) }
  else if (type === 'equity') {
    const pick = (k: string) => answer.picks?.[k] ? basis.get(answer.picks[k]) : undefined
    const opening = answer.picks?.opening ? -(pick('opening')?.net ?? 0n) : null
    const drawing = pick('drawing')?.net ?? 0n
    const profit = fromChain(chain.net_income, eq.profit)
    totals = { opening: opening === null ? '' : plain(opening), net_income: profit === null ? '' : plain(profit), drawing: plain(drawing),
      ending: opening === null || profit === null ? '' : plain(opening + profit - drawing) }
  }
  else {
    const ending = fromChain(chain.ending, eq.ending)
    totals = { total_assets: plain(sum('asset')), total_liabilities: plain(sum('liability')), ending_equity: ending === null ? '' : plain(ending),
      total_liabilities_equity: ending === null ? '' : plain(sum('liability') + ending) }
  }
  return { ...answer, rows, totals: { ...answer.totals, ...totals } }
}

export const sameAnswer = (a: Answer, b: Answer) =>
  a.rows.length === b.rows.length && a.rows.every((r, i) => r.amount === b.rows[i].amount && r.account_code === b.rows[i].account_code && r.section === b.rows[i].section)
  && Object.entries(b.totals).every(([k, v]) => a.totals[k] === v)
