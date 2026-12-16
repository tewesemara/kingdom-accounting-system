// Konversi naskah soal (mis. paket UKK untuk MYOB) menjadi draf berformat KAS yang diperiksa guru dulu sebelum dipakai.
// Draf berisi data perusahaan, daftar akun naskah, saldo awal (neraca saldo), dan soal beserta kuncinya.
// Draf bisa disimpan sebagai templat Excel KAS dan dibuka lagi tanpa AI (lembar "Naskah KAS", "Daftar akun", "Saldo awal", "Soal").
// Modul ini murni (tanpa React/DOM) agar bisa diuji dengan `npm test` (scripts/conversion.test.mjs).
import { docCode, type DocAccount, type DocLine, type DocOpening } from './docAccounts.ts'
import { amount, isoDate, rowsToItems, templateHeader, type RawItem } from './questionImport.ts'
import type { Sheet } from './excel'

export type DraftLine = { account_code: string; debit: string; credit: string }
export type DraftItem = {
  kind: 'case' | 'choice' | 'short'; prompt: string; tx_date: string; entry_kind: 'general' | 'adjusting'; points: string; cp_element: string
  options: string[]; correct: number[]; multi: boolean; accepted: string[]; lines: DraftLine[]
}
export type Draft = {
  company: string; companyType: string; template: 'service' | 'trading' | 'manufacturing'; title: string; instructions: string
  accounts: DocAccount[]; opening: { date: string; label: string; lines: DocLine[] } | null; items: DraftItem[]
}
export type Issue = { section: 'accounts' | 'opening' | 'items'; index?: number; text: string }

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
    out.push({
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
  accounts: DocAccount[]; opening: DocOpening | null }, year: number): Draft {
  const company = input.companyName.trim().slice(0, 100)
  return {
    company, companyType: input.companyType, template: templateOf(input.companyType),
    title: (input.title || company).trim().slice(0, 160), instructions: input.instructions.trim().slice(0, 4000),
    accounts: input.accounts, opening: input.opening ? { date: input.opening.date, label: input.opening.label, lines: input.opening.lines } : null,
    items: toDraftItems(input.items, year),
  }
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
  }
  draft.items.forEach((item, i) => {
    const label = `Soal ${i + 1}`
    if (!item.prompt.trim()) issues.push({ section: 'items', index: i, text: `${label}: teks soal kosong.` })
    if (item.kind === 'case') {
      const d = sum(item.lines, 'debit'), c = sum(item.lines, 'credit')
      if (item.lines.length < 2) issues.push({ section: 'items', index: i, text: `${label}: kunci jurnal perlu minimal 2 baris.` })
      else if (d !== c || d === 0n) issues.push({ section: 'items', index: i, text: `${label}: kunci belum seimbang (debit ${rupiah(d)}, kredit ${rupiah(c)}).` })
      const unknown = [...new Set(item.lines.map(l => l.account_code).filter(code => known.size && !known.has(code)))]
      if (unknown.length) issues.push({ section: 'items', index: i, text: `${label}: akun ${unknown.join(', ')} tidak ada di daftar akun.` })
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
  } }
}
