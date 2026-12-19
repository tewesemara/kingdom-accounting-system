// Konversi naskah soal (mis. paket UKK untuk MYOB) menjadi draf berformat KAS yang diperiksa guru dulu sebelum dipakai.
// Draf berisi data perusahaan, daftar akun naskah, saldo awal (neraca saldo), dan soal beserta kuncinya.
// Draf bisa disimpan sebagai templat Excel KAS dan dibuka lagi tanpa AI (lembar "Naskah KAS", "Daftar akun", "Saldo awal", "Soal").
// Modul ini murni (tanpa React/DOM) agar bisa diuji dengan `npm test` (scripts/conversion.test.mjs).
import { docCode, type DocAccount, type DocLine, type DocOpening } from './docAccounts.ts'
import { amount, isoDate, rowsToItems, templateHeader, type RawItem } from './questionImport.ts'
import type { Sheet } from './excel'
import { cleanBukti, recodeBukti, type Bukti } from './bukti.ts'

export type DraftLine = { account_code: string; debit: string; credit: string }
export type DraftItem = {
  kind: 'case' | 'choice' | 'short'; prompt: string; tx_date: string; entry_kind: 'general' | 'adjusting'; points: string; cp_element: string
  options: string[]; correct: number[]; multi: boolean; accepted: string[]; lines: DraftLine[]
  // Soal Mode Transaksi: nota yang diinput murid (kunci dihitung ulang dari nota di editor tugas).
  document?: Bukti
}
// Daftar saldo piutang per pelanggan / utang per pemasok dan daftar aset tetap dari naskah (atau dari soal otomatis).
export type DraftContact = { kind: 'customer' | 'supplier'; code: string; name: string; amount: string }
export type AssetMethod = 'straight_line' | 'declining' | 'sum_years'
export type DraftAsset = { code: string; name: string; acquired_on: string; cost: string; residual: string; life_years: string; method: AssetMethod
  asset_account: string; accum_account: string; expense_account: string }
// Persediaan awal (kartu persediaan): barang, jumlah, dan harga pokok per unit pada tanggal saldo awal.
export type StockMethod = 'fifo' | 'average'
export type DraftStock = { code: string; name: string; unit: string; method: StockMethod; qty: string; unit_cost: string }
export type Draft = {
  company: string; companyType: string; template: 'service' | 'trading' | 'manufacturing'; title: string; instructions: string
  accounts: DocAccount[]; opening: { date: string; label: string; lines: DocLine[]; printed?: { debit: number; credit: number } } | null; items: DraftItem[]
  contacts?: DraftContact[]; assets?: DraftAsset[]; stock?: DraftStock[]
}
export type Issue = { section: 'accounts' | 'opening' | 'contacts' | 'stock' | 'assets' | 'items'; index?: number; text: string }
export const stockMethodLabels: Record<StockMethod, string> = { fifo: 'FIFO', average: 'Rata-rata' }
export const methodLabels: Record<AssetMethod, string> = { straight_line: 'Garis lurus', declining: 'Saldo menurun', sum_years: 'Jumlah angka tahun' }

export const templateMark = 'Templat naskah KAS v1'
export const kindLabels: Record<string, string> = {
  asset: 'Aset', liability: 'Kewajiban', equity: 'Modal', revenue: 'Pendapatan', cost_of_sales: 'Harga pokok',
  expense: 'Beban', other_income: 'Pendapatan lain', other_expense: 'Beban lain',
}
const templateLabels: Record<Draft['template'], string> = { service: 'Perusahaan jasa', trading: 'Perusahaan dagang', manufacturing: 'Perusahaan manufaktur' }
const debitKinds = new Set(['asset', 'cost_of_sales', 'expense', 'other_expense'])

const text = (v: unknown) => typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : ''
const cents = (v: string) => { const [w, f = ''] = (v || '0').split('.'); return BigInt(w || '0') * 100n + BigInt((f + '00').slice(0, 2)) }
export const sum = (lines: DraftLine[], side: 'debit' | 'credit') => lines.reduce((s, l) => s + cents(amount(l[side]) || '0'), 0n)
export const rupiah = (c: bigint) => 'Rp' + (c / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')

export const templateOf = (companyType: string): Draft['template'] =>
  /dagang|trading/i.test(companyType) ? 'trading' : /manufaktur|manufactur/i.test(companyType) ? 'manufacturing' : 'service'

// Jenis akun dari teks Excel ("Aset", "beban lain", "asset").
export function kindFrom(value: unknown): string {
  const v = text(value).toLowerCase()
  const hit = Object.entries(kindLabels).find(([key, label]) => v === key || v === label.toLowerCase())
  return hit?.[0] ?? ''
}

// Soal mentah (hasil AI atau baris Excel) → soal draf. Kode akun diseragamkan (11110 → 1-1110).
export function toDraftItems(raw: unknown[], year: number): DraftItem[] {
  const out: DraftItem[] = []
  for (const entry of raw as RawItem[]) {
    const k = text(entry?.kind).toLowerCase().replace(/[^a-z]/g, '')
    const lines = (Array.isArray(entry?.lines) ? entry.lines : []) as { account_code?: unknown; debit?: unknown; credit?: unknown }[]
    const kind: DraftItem['kind'] = ['choice', 'pg', 'pgk', 'pilihanganda', 'pgkompleks', 'multi'].includes(k) ? 'choice'
      : ['short', 'isian', 'isiansingkat'].includes(k) ? 'short' : 'case'
    const prompt = text(entry?.prompt).slice(0, 2000)
    if (!prompt) continue
    const correct = Array.isArray(entry.correct) ? entry.correct.filter((n): n is number => Number.isInteger(n) && n >= 0)
      : (text(entry.correct).toUpperCase().match(/\b[A-F]\b/g) ?? []).map(l => 'ABCDEF'.indexOf(l))
    const document = kind === 'case' ? cleanBukti((entry as { document?: unknown }).document, year) : null
    out.push({
      ...(document ? { document } : {}),
      kind, prompt, tx_date: kind === 'case' ? isoDate(entry.tx_date, `${year}-01-01`) : '',
      entry_kind: /penyesuaian|adjust/i.test(text(entry.entry_kind)) ? 'adjusting' : 'general',
      points: amount(entry.points) && amount(entry.points) !== '0' ? amount(entry.points) : kind === 'case' ? '10' : '5',
      cp_element: text(entry.cp_element).toUpperCase().slice(0, 3),
      options: Array.isArray(entry.options) ? entry.options.map(text).filter(Boolean).slice(0, 6) : [],
      correct, multi: k === 'pgk' || k === 'pgkompleks' || k === 'multi' || entry.multi === true || correct.length > 1,
      accepted: (Array.isArray(entry.accepted) ? entry.accepted.map(text) : text(entry.accepted).split(/[|\n;]/)).map(a => a.trim()).filter(Boolean).slice(0, 20),
      lines: kind === 'case' ? lines.map(l => ({ account_code: docCode(l?.account_code) || text(l?.account_code).split(/\s/)[0],
        debit: amount(l?.debit) || '0', credit: amount(l?.credit) || '0' })).filter(l => l.account_code || l.debit !== '0' || l.credit !== '0') : [],
    })
  }
  return out.sort((a, b) => (a.kind === 'case' ? 0 : 1) - (b.kind === 'case' ? 0 : 1) || a.tx_date.localeCompare(b.tx_date))
}

// Hasil baca AI (daftar akun dan neraca saldo sudah dibersihkan) → draf yang diperiksa guru.
export function draftFromExtract(input: { items: unknown[]; companyType: string; companyName: string; title: string; instructions: string
  accounts: DocAccount[]; opening: DocOpening | null; contacts?: unknown; assets?: unknown; stock?: unknown }, year: number): Draft {
  const company = input.companyName.trim().slice(0, 100)
  return {
    company, companyType: input.companyType, template: templateOf(input.companyType),
    title: (input.title || company).trim().slice(0, 160), instructions: input.instructions.trim().slice(0, 4000),
    accounts: input.accounts, opening: input.opening ? { date: input.opening.date, label: input.opening.label, lines: input.opening.lines, ...(input.opening.printed ? { printed: input.opening.printed } : {}) } : null,
    items: toDraftItems(input.items, year),
    contacts: cleanContacts(input.contacts), assets: cleanAssets(input.assets), stock: cleanStock(input.stock),
  }
}

// ------------------------------------------------------------------ Pelanggan, pemasok, aset tetap
const whole = (v: unknown) => { const a = amount(v); return a && /^\d+(\.\d+)?$/.test(a) ? a.replace(/\.0+$/, '') : '0' }
const contactKindOf = (v: unknown): DraftContact['kind'] | null => {
  const k = text(v).toLowerCase()
  return /customer|pelanggan|piutang|debitur|konsumen/.test(k) ? 'customer' : /supplier|pemasok|utang|hutang|kreditur|vendor/.test(k) ? 'supplier' : null
}
export const contactCode = (v: unknown) => text(v).replace(/\s+/g, '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 20)

// Hasil AI atau baris Excel -> daftar pelanggan/pemasok bersih. Kode kosong atau ganda diganti P01.., S01...
export function cleanContacts(raw: unknown): DraftContact[] {
  const out: DraftContact[] = [], used = new Set<string>()
  const next = (kind: DraftContact['kind']) => { let n = 1, c = ''; do c = (kind === 'customer' ? 'P' : 'S') + String(n++).padStart(2, '0'); while (used.has(c.toLowerCase())); return c }
  for (const entry of Array.isArray(raw) ? raw.slice(0, 200) : []) {
    const e = entry as Record<string, unknown>
    const kind = contactKindOf(e?.kind), name = text(e?.name).slice(0, 120)
    if (!kind || !name) continue
    let code = contactCode(e?.code)
    if (!code || used.has(code.toLowerCase())) code = next(kind)
    used.add(code.toLowerCase())
    out.push({ kind, code, name, amount: whole(e?.amount) })
  }
  return out
}

const methodOf = (v: unknown): AssetMethod => {
  const m = text(v).toLowerCase()
  return /declin|menurun|double/.test(m) ? 'declining' : /sum|jumlah angka/.test(m) ? 'sum_years' : 'straight_line'
}
export function cleanAssets(raw: unknown): DraftAsset[] {
  const out: DraftAsset[] = [], used = new Set<string>()
  for (const entry of Array.isArray(raw) ? raw.slice(0, 100) : []) {
    const e = entry as Record<string, unknown>
    const name = text(e?.name).slice(0, 120)
    if (!name) continue
    let code = contactCode(e?.code)
    if (!code || used.has(code.toLowerCase())) { let n = out.length + 1; do code = 'AT-' + String(n++).padStart(2, '0'); while (used.has(code.toLowerCase())) }
    used.add(code.toLowerCase())
    const life = Math.round(Number(text(e?.life_years).replace(',', '.')) || 0)
    out.push({ code, name, acquired_on: isoDate(e?.acquired_on, ''), cost: whole(e?.cost), residual: whole(e?.residual), life_years: life ? String(life) : '',
      method: methodOf(e?.method), asset_account: docCode(e?.asset_account) || text(e?.asset_account), accum_account: docCode(e?.accum_account) || text(e?.accum_account),
      expense_account: docCode(e?.expense_account) || text(e?.expense_account) })
  }
  return out
}

// Hasil AI atau baris Excel -> persediaan awal bersih. Kode kosong atau ganda diganti BRG-01...
const decimal = (v: unknown) => { const a = amount(v); return a && /^\d+(\.\d+)?$/.test(a) ? a.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : '0' }
export function cleanStock(raw: unknown): DraftStock[] {
  const out: DraftStock[] = [], used = new Set<string>()
  for (const entry of Array.isArray(raw) ? raw.slice(0, 200) : []) {
    const e = entry as Record<string, unknown>
    const name = text(e?.name).slice(0, 120)
    if (!name) continue
    let code = contactCode(e?.code)
    if (!code || used.has(code.toLowerCase())) { let n = out.length + 1; do code = 'BRG-' + String(n++).padStart(2, '0'); while (used.has(code.toLowerCase())) }
    used.add(code.toLowerCase())
    const m = text(e?.method).toLowerCase()
    out.push({ code, name, unit: (text(e?.unit) || 'unit').slice(0, 20), method: /aver|rata/.test(m) ? 'average' : 'fifo',
      qty: decimal(e?.qty), unit_cost: decimal(e?.unit_cost) })
  }
  return out
}
// Nilai persediaan awal = jumlah x harga per unit (dalam sen).
export const stockValue = (s: DraftStock) => BigInt(Math.round(Number(s.qty || '0') * Number(s.unit_cost || '0') * 100))
// Akun persediaan di saldo awal (nama memuat "persediaan"): total kartu persediaan dibandingkan dengan saldonya.
export function stockLines(draft: Draft): DocLine[] {
  const names = new Map(draft.accounts.map(a => [a.code, a.name]))
  return (draft.opening?.lines ?? []).filter(l => /persediaan/i.test(names.get(l.account_code) ?? ''))
}

// Guru mengubah baris saldo awal di tabel periksa: angka Total yang tercetak di naskah tidak dipakai lagi sebagai pembanding,
// karena guru sudah mencocokkan sendiri (bisa jadi Total di naskahnya yang salah). Yang tetap dicek: debit sama dengan kredit.
export function editOpeningLines(opening: NonNullable<Draft['opening']>, lines: DocLine[]): NonNullable<Draft['opening']> {
  const { printed: _printed, ...rest } = opening
  void _printed
  return { ...rest, lines }
}

// Naskah yang memakai kode lain untuk piutang/utang usaha (mis. 1-1200 Piutang Dagang, 1-1300 Persediaan): kodenya ditukar
// agar piutang usaha berkode 1-13xx dan utang usaha 2-11xx, karena buku pembantu pelanggan/pemasok di KAS mengikuti kode itu.
// Akun yang semula memakai kode tujuan mendapat kode lama akun piutang/utang. Semua baris (saldo awal, kunci, aset) ikut diganti.
export function kasControlCodes(draft: Draft): { draft: Draft; swaps: [string, string, string][] } {
  const rules = [
    { prefix: '1-13', target: '1-1300', name: /^piutang\s+(dagang|usaha)/i },
    { prefix: '2-11', target: '2-1100', name: /^(h?utang)\s+(dagang|usaha)/i },
  ]
  const map = new Map<string, string>(), swaps: [string, string, string][] = []
  for (const r of rules) {
    const found = draft.accounts.filter(a => r.name.test(a.name.trim()))
    if (found.length !== 1 || found[0].code.startsWith(r.prefix) || draft.accounts.some(a => a.code.startsWith(r.prefix) && r.name.test(a.name))) continue
    const own = found[0], other = draft.accounts.find(a => a.code === r.target)
    map.set(own.code, r.target); swaps.push([own.code, r.target, own.name])
    if (other) { map.set(r.target, own.code); swaps.push([r.target, own.code, other.name]) }
  }
  return { draft: recodeDraft(draft, map), swaps }
}

// Ganti kode akun di seluruh draf (daftar akun, saldo awal, kunci soal, nota, aset).
export function recodeDraft(draft: Draft, map: Map<string, string>): Draft {
  if (!map.size) return draft
  const re = (code: string) => map.get(code) ?? code
  const lines = <T extends { account_code: string }>(ls: T[]) => ls.map(l => ({ ...l, account_code: re(l.account_code) }))
  return {
      ...draft,
      accounts: draft.accounts.map(a => ({ ...a, code: re(a.code) })).sort((x, y) => x.code.localeCompare(y.code)),
      opening: draft.opening ? { ...draft.opening, lines: lines(draft.opening.lines).sort((x, y) => x.account_code.localeCompare(y.account_code)) } : null,
      items: draft.items.map(i => ({ ...i, lines: lines(i.lines), ...(i.document ? { document: recodeBukti(i.document, re) } : {}) })),
      assets: draft.assets?.map(a => ({ ...a, asset_account: re(a.asset_account), accum_account: re(a.accum_account), expense_account: re(a.expense_account) })),
  }
}

// Akun kontrol di KAS: piutang usaha 1-13xx (pelanggan), utang usaha 2-11xx (pemasok).
export const controlPrefix = (kind: DraftContact['kind']) => kind === 'customer' ? '1-13' : '2-11'
// Baris saldo awal akun kontrol yang dirinci per kontak: hanya bila tepat satu baris akun kontrol.
// Akun kontrol dikenali dari kode 1-13xx/2-11xx atau namanya (Piutang Usaha/Dagang, Utang Usaha/Dagang), seperti di server (kas_051).
export function controlLine(draft: Draft, kind: DraftContact['kind']): DocLine | null {
  const names = new Map(draft.accounts.map(a => [a.code, a.name.trim()]))
  const byName = kind === 'customer' ? /^(piutang (usaha|dagang)|accounts receivable|trade receivable)/i : /^(h?utang (usaha|dagang)|accounts payable|trade payable)/i
  const loose = kind === 'customer' ? /piutang|receivable/i : /(^| )h?utang|payable/i
  const lines = (draft.opening?.lines ?? []).filter(l => {
    const name = names.get(l.account_code)
    if (name === undefined) return l.account_code.startsWith(controlPrefix(kind))
    return byName.test(name) || (l.account_code.startsWith(controlPrefix(kind)) && loose.test(name))
  })
  return lines.length === 1 ? lines[0] : null
}
const contactTotal = (draft: Draft, kind: DraftContact['kind']) => (draft.contacts ?? []).filter(c => c.kind === kind).reduce((t, c) => t + cents(c.amount), 0n)

// Baris saldo awal untuk server: baris akun kontrol diganti rincian per kontak (membawa kode kontak) bila totalnya sama.
export function openingLinesWithContacts(draft: Draft): (DocLine & { contact?: string })[] {
  if (!draft.opening) return []
  let lines: (DocLine & { contact?: string })[] = draft.opening.lines
  for (const kind of ['customer', 'supplier'] as const) {
    const control = controlLine(draft, kind)
    const people = (draft.contacts ?? []).filter(c => c.kind === kind && cents(c.amount) > 0n)
    if (!control || !people.length) continue
    const net = cents(control.debit) - cents(control.credit)
    if ((kind === 'customer' ? net : -net) !== contactTotal(draft, kind)) continue
    const index = lines.indexOf(control)
    const split = people.map(c => ({ account_code: control.account_code, debit: kind === 'customer' ? c.amount : '0', credit: kind === 'customer' ? '0' : c.amount, contact: c.code }))
    lines = [...lines.slice(0, index), ...split, ...lines.slice(index + 1)]
  }
  return lines
}

// Kode akun yang dipakai kunci jurnal / saldo awal tetapi tidak ada di daftar akun naskah (mis. AI memakai kode di luar daftar).
// Jenisnya ditebak dari angka pertama kode (1 aset, 2 kewajiban, ... 8 beban lain) agar guru cukup mengisi namanya.
export function missingCodes(draft: Draft): string[] {
  if (!draft.accounts.length) return []
  const known = new Set(draft.accounts.map(a => a.code)), out = new Set<string>()
  const use = (code: string) => { if (code && /^[0-9]-?[0-9]{2,11}$/.test(code) && !known.has(code)) out.add(code) }
  draft.opening?.lines.forEach(l => use(l.account_code))
  draft.items.forEach(item => item.lines.forEach(l => use(l.account_code)))
  ;(draft.assets ?? []).forEach(a => [a.asset_account, a.accum_account, a.expense_account].forEach(use))
  return [...out].sort()
}
const kindByDigit = ['', 'asset', 'liability', 'equity', 'revenue', 'cost_of_sales', 'expense', 'other_income', 'other_expense']
export function accountStub(code: string): DocAccount {
  const kind = kindByDigit[Number(code[0])] || 'expense'
  return { code, name: '', kind, normal: ['asset', 'cost_of_sales', 'expense', 'other_expense'].includes(kind) ? 'debit' : 'credit' }
}

// Semua yang perlu dibetulkan guru sebelum draf dipakai. Kosong = draf siap.
export function draftIssues(draft: Draft, year: number, currentCodes: string[] = []): Issue[] {
  const issues: Issue[] = []
  const codes = new Map<string, number>()
  draft.accounts.forEach((a, i) => {
    if (!a.code || !/^[0-9]-?[0-9]{2,11}$/.test(a.code)) issues.push({ section: 'accounts', index: i, text: `Baris ${i + 1}: kode akun "${a.code}" tidak sah (contoh 1-1110).` })
    if (!a.name.trim()) issues.push({ section: 'accounts', index: i, text: `Baris ${i + 1}: nama akun kosong.` })
    if (!kindLabels[a.kind]) issues.push({ section: 'accounts', index: i, text: `Baris ${i + 1}: jenis akun belum dipilih.` })
    if (codes.has(a.code)) issues.push({ section: 'accounts', index: i, text: `Kode ${a.code} dipakai dua kali (baris ${codes.get(a.code)! + 1} dan ${i + 1}).` })
    codes.set(a.code, i)
  })
  const known = new Set(draft.accounts.length ? draft.accounts.map(a => a.code) : currentCodes)
  if (draft.opening) {
    const o = draft.opening
    if (!/^\d{4}-\d{2}-\d{2}$/.test(o.date) || !o.date.startsWith(`${year}-`)) issues.push({ section: 'opening', text: `Tanggal saldo awal harus di tahun buku ${year}.` })
    o.lines.forEach((l, i) => {
      if (!known.has(l.account_code)) issues.push({ section: 'opening', index: i, text: `Baris ${i + 1}: akun ${l.account_code || '(kosong)'} tidak ada di daftar akun.` })
      if ((cents(l.debit) === 0n) === (cents(l.credit) === 0n)) issues.push({ section: 'opening', index: i, text: `Baris ${i + 1}: isi debit atau kredit saja.` })
    })
    const d = sum(o.lines, 'debit'), c = sum(o.lines, 'credit')
    if (d !== c) issues.push({ section: 'opening', text: `Saldo awal belum seimbang: debit ${rupiah(d)}, kredit ${rupiah(c)}, selisih ${rupiah(d > c ? d - c : c - d)}.` })
    // Total yang tercetak di naskah dibandingkan dengan jumlah baris yang terbaca. Bedanya bisa dari baris yang terlewat/salah baca,
    // atau dari baris Total di naskah itu sendiri yang salah (naskah tidak seimbang), jadi keduanya disebut.
    const p = o.printed, pd = p ? BigInt(p.debit) * 100n : 0n, pc = p ? BigInt(p.credit) * 100n : 0n
    if (p && ((pd && pd !== d) || (pc && pc !== c))) issues.push({ section: 'opening', text: `Total di naskah: debit ${rupiah(pd)}, kredit ${rupiah(pc)}. Jumlah baris yang terbaca: debit ${rupiah(d)}, kredit ${rupiah(c)}. Cocokkan setiap baris dengan naskah. Bila ada baris yang terlewat atau angkanya beda, betulkan di tab Saldo awal. Bila semua baris sudah sama, berarti baris Total di naskah yang salah dan neraca saldo naskahnya memang tidak seimbang, jadi betulkan saldo akun yang keliru.` })
  }
  const contactCodes = new Map<string, number>()
  ;(draft.contacts ?? []).forEach((c, i) => {
    const who = c.kind === 'customer' ? 'Pelanggan' : 'Pemasok'
    if (!/^[A-Za-z0-9._-]{1,20}$/.test(c.code)) issues.push({ section: 'contacts', text: `${who} baris ${i + 1}: kode "${c.code}" tidak sah (huruf/angka tanpa spasi, maks. 20).` })
    if (!c.name.trim()) issues.push({ section: 'contacts', text: `${who} baris ${i + 1}: nama kosong.` })
    if (contactCodes.has(c.code.toLowerCase())) issues.push({ section: 'contacts', text: `Kode pelanggan/pemasok ${c.code} dipakai dua kali.` })
    contactCodes.set(c.code.toLowerCase(), i)
  })
  for (const kind of ['customer', 'supplier'] as const) {
    const control = controlLine(draft, kind), total = contactTotal(draft, kind)
    if (!control || total === 0n) continue
    const net = cents(control.debit) - cents(control.credit), expected = kind === 'customer' ? net : -net
    if (expected !== total) issues.push({ section: 'contacts', text: `Total ${kind === 'customer' ? 'piutang per pelanggan' : 'utang per pemasok'} ${rupiah(total)} belum sama dengan saldo akun ${control.account_code} ${rupiah(expected)}.` })
  }
  ;(draft.assets ?? []).forEach((a, i) => {
    const label = `Aset ${i + 1} (${a.name || a.code})`
    if (!a.name.trim()) issues.push({ section: 'assets', text: `${label}: nama kosong.` })
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.acquired_on)) issues.push({ section: 'assets', text: `${label}: tanggal beli belum diisi.` })
    else if (draft.opening && a.acquired_on >= draft.opening.date) issues.push({ section: 'assets', text: `${label}: tanggal beli harus sebelum tanggal saldo awal.` })
    if (cents(a.cost) <= 0n) issues.push({ section: 'assets', text: `${label}: harga perolehan belum diisi.` })
    else if (cents(a.residual) >= cents(a.cost)) issues.push({ section: 'assets', text: `${label}: nilai sisa harus lebih kecil dari harga perolehan.` })
    const life = Number(a.life_years)
    if (!Number.isInteger(life) || life < 1 || life > 50) issues.push({ section: 'assets', text: `${label}: umur ekonomis 1 sampai 50 tahun.` })
    for (const [field, what] of [['asset_account', 'aset'], ['accum_account', 'akumulasi penyusutan'], ['expense_account', 'beban penyusutan']] as const)
      if (!known.has(a[field])) issues.push({ section: 'assets', text: `${label}: akun ${what} ${a[field] || '(kosong)'} tidak ada di daftar akun.` })
  })
  const stockCodes = new Set<string>()
  ;(draft.stock ?? []).forEach((st, i) => {
    const label = `Barang ${i + 1} (${st.name || st.code})`
    if (!/^[A-Za-z0-9._-]{1,20}$/.test(st.code)) issues.push({ section: 'stock', text: `${label}: kode "${st.code}" tidak sah (huruf/angka tanpa spasi, maks. 20).` })
    else if (stockCodes.has(st.code.toLowerCase())) issues.push({ section: 'stock', text: `Kode barang ${st.code} dipakai dua kali.` })
    stockCodes.add(st.code.toLowerCase())
    if (!st.name.trim()) issues.push({ section: 'stock', text: `${label}: nama kosong.` })
    if (!(Number(st.qty) > 0)) issues.push({ section: 'stock', text: `${label}: jumlah belum diisi.` })
    if (!(Number(st.unit_cost) >= 0) || st.unit_cost === '') issues.push({ section: 'stock', text: `${label}: harga per unit belum diisi.` })
  })
  if ((draft.stock ?? []).length) {
    const lines = stockLines(draft)
    const book = lines.reduce((t, l) => t + cents(l.debit) - cents(l.credit), 0n), cards = (draft.stock ?? []).reduce((t, st) => t + stockValue(st), 0n)
    if (lines.length && book !== cards) issues.push({ section: 'stock', text: `Total persediaan awal ${rupiah(cards)} belum sama dengan saldo akun persediaan ${rupiah(book)}.` })
  }
  draft.items.forEach((item, i) => {
    const label = `Soal ${i + 1}`
    if (!item.prompt.trim()) issues.push({ section: 'items', index: i, text: `${label}: teks soal kosong.` })
    if (item.kind === 'case') {
      const d = sum(item.lines, 'debit'), c = sum(item.lines, 'credit')
      // Soal bukti: kunci dihitung ulang dari nota di editor tugas, jadi kunci AI tidak perlu dibetulkan di sini.
      if (item.document) { /* kunci dari nota */ }
      else if (item.lines.length < 2) issues.push({ section: 'items', index: i, text: `${label}: kunci jurnal perlu minimal 2 baris.` })
      else if (d !== c || d === 0n) issues.push({ section: 'items', index: i, text: `${label}: kunci belum seimbang (debit ${rupiah(d)}, kredit ${rupiah(c)}).` })
      const unknown = [...new Set(item.lines.map(l => l.account_code).filter(code => known.size && !known.has(code)))]
      if (unknown.length && !item.document) issues.push({ section: 'items', index: i, text: `${label}: akun ${unknown.join(', ')} tidak ada di daftar akun.` })
      if (!item.tx_date.startsWith(`${year}-`)) issues.push({ section: 'items', index: i, text: `${label}: tanggal harus di tahun buku ${year}.` })
    } else if (item.kind === 'choice' && (item.options.length < 2 || !item.correct.length)) {
      issues.push({ section: 'items', index: i, text: `${label}: pilihan jawaban atau kuncinya belum lengkap.` })
    } else if (item.kind === 'short' && !item.accepted.length) issues.push({ section: 'items', index: i, text: `${label}: jawaban isian belum diisi.` })
  })
  return issues
}

// Soal draf → bentuk mentah untuk checkItems (editor tugas).
export const draftToRaw = (items: DraftItem[]) => items.map(i => ({
  kind: i.kind === 'choice' && i.multi ? 'pgk' : i.kind, prompt: i.prompt, tx_date: i.tx_date, entry_kind: i.entry_kind, points: i.points,
  cp_element: i.cp_element, options: i.options, correct: i.correct, multi: i.multi, accepted: i.accepted, lines: i.lines,
  ...(i.document ? { document: i.document } : {}),
}))

// Padanan kode naskah ke daftar akun yang sekarang: dari peta AI dulu, lalu nama akun yang sama persis.
export function matchCurrent(draft: Draft, current: { code: string; name: string }[], aiMap = new Map<string, string>()): Map<string, string> {
  const byName = new Map(current.map(a => [a.name.toLowerCase().replace(/\s+/g, ' ').trim(), a.code]))
  const codes = new Set(current.map(a => a.code)), map = new Map<string, string>()
  for (const a of draft.accounts) {
    const to = aiMap.get(a.code) ?? byName.get(a.name.toLowerCase().replace(/\s+/g, ' ').trim()) ?? (codes.has(a.code) ? a.code : undefined)
    if (to) map.set(a.code, to)
  }
  return map
}

// ------------------------------------------------------------------ Templat Excel KAS
export function draftToSheets(draft: Draft, year: number): Sheet[] {
  const letters = 'ABCDEF'
  const soal: (string | number)[][] = []
  draft.items.forEach((item, n) => {
    const base = [n + 1, item.kind === 'case' ? 'jurnal' : item.kind === 'choice' ? (item.multi ? 'pgk' : 'pg') : 'isian', item.prompt,
      item.tx_date, item.kind === 'case' ? (item.entry_kind === 'adjusting' ? 'penyesuaian' : 'umum') : '', Number(item.points) || item.points, item.cp_element]
    const options = [0, 1, 2, 3, 4].map(i => item.options[i] ?? '')
    const key = item.kind === 'choice' ? item.correct.map(i => letters[i]).join(', ') : item.kind === 'short' ? item.accepted.join(' | ') : ''
    if (item.kind !== 'case' || !item.lines.length) { soal.push([...base, ...options, key, '', '', '']); return }
    item.lines.forEach((l, i) => soal.push([...(i ? Array(7).fill('') : base), ...(i ? Array(6).fill('') : [...options, key]),
      l.account_code, Number(l.debit) || '', Number(l.credit) || '']))
  })
  return [
    { name: 'Naskah KAS', header: ['Kolom', 'Isi'], widths: [22, 110], rows: [
      ['Format', templateMark], ['Nama perusahaan', draft.company], ['Jenis perusahaan', templateLabels[draft.template]],
      ['Tahun buku', year], ['Judul tugas', draft.title], ['Petunjuk untuk siswa', draft.instructions],
      ['Cara memakai', 'Buka berkas ini di KAS lewat Impor soal. Ubah isi lembar Daftar akun, Saldo awal, dan Soal bila perlu; jangan ubah judul kolom.'],
    ] },
    { name: 'Daftar akun', header: ['Kode', 'Nama akun', 'Jenis', 'Saldo normal'], widths: [12, 44, 18, 14],
      rows: draft.accounts.map(a => [a.code, a.name, kindLabels[a.kind] ?? a.kind, a.normal === 'debit' ? 'Debit' : 'Kredit']) },
    { name: 'Saldo awal', header: ['Tanggal', 'Keterangan', 'Akun', 'Nama akun', 'Debit', 'Kredit'], widths: [12, 32, 12, 40, 16, 16],
      rows: draft.opening ? draft.opening.lines.map((l, i) => [i ? '' : draft.opening!.date, i ? '' : draft.opening!.label, l.account_code,
        draft.accounts.find(a => a.code === l.account_code)?.name ?? '', Number(l.debit) || '', Number(l.credit) || '']) : [] },
    { name: 'Pelanggan pemasok', header: ['Jenis', 'Kode', 'Nama', 'Saldo awal'], widths: [12, 12, 40, 18],
      rows: (draft.contacts ?? []).map(c => [c.kind === 'customer' ? 'Pelanggan' : 'Pemasok', c.code, c.name, Number(c.amount) || '']) },
    { name: 'Aset tetap', header: ['Kode', 'Nama aset', 'Tanggal beli', 'Harga perolehan', 'Nilai sisa', 'Umur (tahun)', 'Metode', 'Akun aset', 'Akun akumulasi', 'Akun beban'],
      widths: [10, 32, 12, 16, 14, 12, 18, 12, 14, 12],
      rows: (draft.assets ?? []).map(a => [a.code, a.name, a.acquired_on, Number(a.cost) || '', Number(a.residual) || '', Number(a.life_years) || '', methodLabels[a.method],
        a.asset_account, a.accum_account, a.expense_account]) },
    { name: 'Persediaan awal', header: ['Kode', 'Nama barang', 'Satuan', 'Metode', 'Jumlah', 'Harga per unit'], widths: [12, 40, 10, 14, 12, 16],
      rows: (draft.stock ?? []).map(st => [st.code, st.name, st.unit, st.method === 'average' ? 'Rata-rata' : 'FIFO', Number(st.qty) || '', Number(st.unit_cost) || '']) },
    { name: 'Soal', header: templateHeader, rows: soal },
  ]
}

// Lembar Excel (nama lembar → baris) → draf. null bila bukan templat naskah KAS.
export function sheetsToDraft(sheets: Record<string, string[][]>, fallbackYear: number): { draft: Draft; year: number } | null {
  const find = (name: string) => Object.entries(sheets).find(([n]) => n.trim().toLowerCase() === name.toLowerCase())?.[1]
  const info = find('Naskah KAS')
  if (!info || !info.some(r => text(r[1]) === templateMark)) return null
  const field = (label: string) => text(info.find(r => text(r[0]).toLowerCase() === label.toLowerCase())?.[1])
  const yearValue = Number(field('Tahun buku'))
  const year = yearValue >= 1900 && yearValue <= 9998 ? yearValue : fallbackYear
  const accounts: DocAccount[] = (find('Daftar akun') ?? []).slice(1).filter(r => r.some(c => text(c))).map(r => {
    const kind = kindFrom(r[2])
    const normal = /^d/i.test(text(r[3])) ? 'debit' : /^k|^c/i.test(text(r[3])) ? 'credit' : debitKinds.has(kind) ? 'debit' : 'credit'
    return { code: docCode(r[0]) || text(r[0]), name: text(r[1]).slice(0, 120), kind, normal }
  })
  const openRows = (find('Saldo awal') ?? []).slice(1).filter(r => r.some(c => text(c)))
  const opening = openRows.length ? {
    date: isoDate(openRows[0][0], `${year}-01-01`), label: text(openRows[0][1]).slice(0, 120),
    lines: openRows.filter(r => text(r[2])).map(r => ({ account_code: docCode(r[2]) || text(r[2]), debit: amount(r[4]) || '0', credit: amount(r[5]) || '0' })),
  } : null
  return { year, draft: {
    company: field('Nama perusahaan').slice(0, 100), companyType: field('Jenis perusahaan'), template: templateOf(field('Jenis perusahaan')),
    title: field('Judul tugas').slice(0, 160), instructions: field('Petunjuk untuk siswa').slice(0, 4000),
    accounts, opening, items: toDraftItems(rowsToItems(find('Soal') ?? []), year),
    contacts: cleanContacts((find('Pelanggan pemasok') ?? []).slice(1).map(r => ({ kind: r[0], code: r[1], name: r[2], amount: r[3] }))),
    assets: cleanAssets((find('Aset tetap') ?? []).slice(1).map(r => ({ code: r[0], name: r[1], acquired_on: r[2], cost: r[3], residual: r[4], life_years: r[5],
      method: r[6], asset_account: r[7], accum_account: r[8], expense_account: r[9] }))),
    stock: cleanStock((find('Persediaan awal') ?? []).slice(1).map(r => ({ code: r[0], name: r[1], unit: r[2], method: r[3], qty: r[4], unit_cost: r[5] }))),
  } }
}

// Akun akumulasi penyusutan yang sama dengan akun asetnya (naskah salah ketik, mis. 1-3401 dua kali) diganti dengan akun
// akumulasi yang namanya cocok di daftar akun naskah (mis. "Equiptment Accumulated Depr." 1-3402).
export function fixAssetAccounts(draft: Draft): { draft: Draft; fixed: string[] } {
  const fixed: string[] = []
  if (!draft.assets?.length || !draft.accounts.length) return { draft, fixed }
  const accum = /accum|akum|penyusutan|depr/i
  const assets = draft.assets.map(a => {
    const known = draft.accounts.find(x => x.code === a.accum_account)
    if (a.accum_account && a.accum_account !== a.asset_account && known && accum.test(known.name)) return a
    const assetName = draft.accounts.find(x => x.code === a.asset_account)?.name ?? a.name
    const word = assetName.toLowerCase().split(/[^a-z]+/).find(w => w.length > 3) ?? a.name.toLowerCase()
    const hit = draft.accounts.find(x => x.code !== a.asset_account && accum.test(x.name) && x.name.toLowerCase().includes(word))
    if (!hit) return a
    fixed.push(`${a.code} ${a.name}: akun akumulasi ${a.accum_account || '(kosong)'} menjadi ${hit.code} ${hit.name}`)
    return { ...a, accum_account: hit.code }
  })
  return { draft: { ...draft, assets }, fixed }
}
