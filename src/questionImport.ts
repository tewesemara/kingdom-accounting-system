// Impor soal tugas: template Excel/CSV, teks Word (.docx), dan hasil AI (Gemini) diubah menjadi draf soal.
// Modul ini murni (tanpa React/DOM) agar bisa diuji dengan `npm test` (scripts/question-import.test.mjs).
import { strFromU8, unzipSync } from 'fflate'
import type { PackageItem } from './ukk'
import { cleanBukti } from './bukti.ts'

export type RawLine = { account_code?: unknown; debit?: unknown; credit?: unknown }
// Bentuk mentah satu soal, sama untuk hasil AI dan baris template.
export type RawItem = {
  kind?: unknown; prompt?: unknown; tx_date?: unknown; entry_kind?: unknown; points?: unknown; cp_element?: unknown
  options?: unknown; correct?: unknown; multi?: unknown; accepted?: unknown; lines?: unknown; image?: unknown
}
// Path gambar soal di bucket soal-nota: <id guru>/<uuid>.jpg
export const imagePattern = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/
export type Checked = { items: PackageItem[]; problems: string[] }

const text = (value: unknown) => typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : ''
const letters = 'ABCDEF'

// Nominal rupiah: "Rp 5.000.000", "5,000,000", "1.250,50", 5000000 → "5000000" / "1250.50". '' bila tidak sah.
export function amount(value: unknown): string {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? String(Math.round(value * 100) / 100) : ''
  let s = text(value).replace(/rp\.?/i, '').replace(/\s+/g, '')
  if (!s || s === '-') return '0'
  if (!/^[0-9.,]+$/.test(s)) return ''
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '') // 5.000 / 1,250,000 = pemisah ribuan
  else if (/[.,]\d{1,2}$/.test(s)) { const cut = s.search(/[.,]\d{1,2}$/); s = s.slice(0, cut).replace(/[.,]/g, '') + '.' + s.slice(cut + 1) }
  else s = s.replace(/[.,]/g, '')
  if (!/^\d{1,18}(\.\d{1,2})?$/.test(s)) return ''
  return s.replace(/^0+(?=\d)/, '').replace(/\.0+$/, '').replace(/(\.\d)0$/, '$1')
}
const rupiah = (c: bigint) => (c / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
const toCents = (value: string) => { const [w, f = ''] = value.split('.'); return BigInt(w) * 100n + BigInt(f.padEnd(2, '0')) }

// Tanggal: 2026-01-05, 5/1/2026, 05-01-2026, atau nomor seri Excel.
export function isoDate(value: unknown, fallback: string): string {
  if (typeof value === 'number' || /^\d{5}(\.\d+)?$/.test(text(value))) {
    const serial = Number(value)
    if (serial > 20000 && serial < 80000) return new Date(Math.round((serial - 25569) * 86400000)).toISOString().slice(0, 10)
  }
  const s = text(value)
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return fallback
}

export function kindOf(value: unknown): { kind: PackageItem['kind']; multi: boolean } | null {
  const k = text(value).toLowerCase().replace(/[^a-z]/g, '')
  if (['case', 'jurnal', 'jurnalumum', 'jurnalpenyesuaian', 'studikasus', 'kasus', 'transaksi', 'ju', 'jp'].includes(k)) return { kind: 'case', multi: false }
  if (['pgk', 'pgkompleks', 'pilihangandakompleks', 'multi', 'multiple'].includes(k)) return { kind: 'choice', multi: true }
  if (['choice', 'pg', 'pilihanganda', 'pilgan'].includes(k)) return { kind: 'choice', multi: false }
  if (['short', 'isian', 'isiansingkat', 'singkat', 'esai', 'essay'].includes(k)) return { kind: 'short', multi: false }
  return null
}

// Kunci PG: [1], "B", "a, c", "A dan C" → indeks 0-based.
function choiceIndexes(value: unknown): number[] {
  if (Array.isArray(value)) return value.flatMap(choiceIndexes)
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0 ? [value] : []
  return [...new Set((text(value).toUpperCase().match(/\b[A-F]\b/g) ?? []).map(l => letters.indexOf(l)))]
}

// Periksa dan rapikan soal mentah. Soal yang tidak bisa dipakai dibuang; masalah lain dilaporkan agar guru memperbaiki.
export function checkItems(raw: unknown, options: { accounts?: string[]; date: string; numberFrom?: number }): Checked {
  const list = Array.isArray(raw) ? raw : []
  const known = new Set(options.accounts ?? [])
  const items: PackageItem[] = [], problems: string[] = []
  list.forEach((entry: RawItem, index) => {
    const label = `Soal ${(options.numberFrom ?? 1) + items.length}`
    const type = kindOf(entry?.kind) ?? (Array.isArray(entry?.lines) && entry.lines.length ? { kind: 'case' as const, multi: false } : null)
    const prompt = text(entry?.prompt).slice(0, 2000)
    if (!type || !prompt) { problems.push(`Soal ke-${index + 1} di berkas dilewati (jenis soal atau teks soal kosong).`); return }
    const pts = amount(entry.points)
    const points = pts && pts !== '0' ? pts : type.kind === 'case' ? '10' : '5'
    const cp = /^[EF][0-9]{1,2}$/.test(text(entry.cp_element).toUpperCase()) ? text(entry.cp_element).toUpperCase() : null
    if (type.kind === 'case') {
      const lines = (Array.isArray(entry.lines) ? entry.lines : []).map((l: RawLine) => ({
        account_code: text(l?.account_code).split(/\s/)[0], debit: amount(l?.debit) || '0', credit: amount(l?.credit) || '0',
      })).filter(l => l.account_code || l.debit !== '0' || l.credit !== '0')
      // Soal Mode Transaksi: nota dibawa; kuncinya dihitung ulang di editor dari nota (lihat bukti.ts), jadi kunci AI tidak diperiksa.
      const document = cleanBukti((entry as { document?: unknown }).document, Number(options.date.slice(0, 4)) || undefined)
      const debit = lines.reduce((s, l) => s + toCents(l.debit), 0n), credit = lines.reduce((s, l) => s + toCents(l.credit), 0n)
      if (document) { /* kunci dari nota */ }
      else if (lines.length < 2) problems.push(`${label}: kunci jurnal perlu minimal 2 baris.`)
      else if (debit !== credit || debit === 0n) problems.push(`${label}: kunci jurnal belum seimbang (debit Rp${rupiah(debit)} ≠ kredit Rp${rupiah(credit)}).`)
      if (!document && lines.some(l => (l.debit === '0') === (l.credit === '0'))) problems.push(`${label}: setiap baris jurnal harus berisi debit atau kredit saja.`)
      const unknown = known.size ? [...new Set(lines.map(l => l.account_code).filter(c => c && !known.has(c)))] : []
      if (unknown.length && !document) problems.push(`${label}: kode akun ${unknown.join(', ')} tidak ada di daftar akun perusahaan tujuan.`)
      const adjusting = /penyesuaian|adjust/i.test(text(entry.entry_kind))
      const image = typeof entry.image === 'string' && imagePattern.test(entry.image) ? entry.image : undefined
      items.push({ kind: 'case', prompt, points, cp_element: cp, tx_date: isoDate(entry.tx_date, options.date), entry_kind: adjusting ? 'adjusting' : 'general',
        ...(image ? { image } : {}), ...(document ? { document } : {}), answer: { lines: lines.slice(0, 50) } })
    } else if (type.kind === 'choice') {
      const opts = (Array.isArray(entry.options) ? entry.options : []).map(o => text(o).replace(/^[A-F][.)]\s+/, '').slice(0, 500)).filter(Boolean).slice(0, 6)
      const correct = choiceIndexes(entry.correct).filter(i => i < opts.length).sort((a, b) => a - b)
      const multi = type.multi || entry.multi === true || correct.length > 1
      if (opts.length < 2) { problems.push(`Soal ke-${index + 1} di berkas dilewati (pilihan jawaban kurang dari 2).`); return }
      if (!correct.length) problems.push(`${label}: kunci jawaban belum ada, pilihan A dipakai sementara.`)
      if (multi && (correct.length < 2 || correct.length >= opts.length)) problems.push(`${label}: PG kompleks perlu minimal 2 jawaban benar dan 1 salah.`)
      items.push({ kind: 'choice', prompt, points, cp_element: cp, options: opts,
        answer: multi ? { choices: correct.length ? correct : [0] } : { choice: correct[0] ?? 0 } })
    } else {
      const accepted = (Array.isArray(entry.accepted) ? entry.accepted.map(text) : text(entry.accepted).split(/[|\n;]/))
        .map(a => a.trim()).filter(Boolean).slice(0, 20)
      if (!accepted.length) problems.push(`${label}: jawaban isian belum diisi.`)
      items.push({ kind: 'short', prompt, points, cp_element: cp, answer: { accepted } })
    }
  })
  return { items, problems }
}

// ------------------------------------------------------------------ Template Excel / CSV
export const templateHeader = ['No', 'Jenis', 'Soal / transaksi', 'Tanggal', 'Jurnal', 'Poin', 'Elemen CP',
  'Pilihan A', 'Pilihan B', 'Pilihan C', 'Pilihan D', 'Pilihan E', 'Kunci', 'Akun', 'Debit', 'Kredit']
export function templateRows(year: number): (string | number)[][] {
  return [
    [1, 'jurnal', 'Pemilik menyetor uang tunai sebagai modal usaha Rp50.000.000.', `${year}-01-02`, 'umum', 10, 'F2', '', '', '', '', '', '', '1-1100', 50000000, ''],
    ['', '', '', '', '', '', '', '', '', '', '', '', '', '3-1000', '', 50000000],
    [2, 'jurnal', 'Akhir bulan, perlengkapan terpakai Rp750.000.', `${year}-01-31`, 'penyesuaian', 10, 'F2', '', '', '', '', '', '', '6-1300', 750000, ''],
    ['', '', '', '', '', '', '', '', '', '', '', '', '', '1-1400', '', 750000],
    [3, 'pg', 'Akun yang bersaldo normal kredit adalah …', '', '', 5, '', 'Kas', 'Piutang Usaha', 'Utang Usaha', 'Beban Gaji', '', 'C', '', '', ''],
    [4, 'pgk', 'Pilih SEMUA akun yang termasuk aset lancar.', '', '', 5, '', 'Kas', 'Peralatan', 'Piutang Usaha', 'Perlengkapan', '', 'A, C, D', '', '', ''],
    [5, 'isian', 'Laporan yang menyajikan pendapatan dan beban dalam satu periode disebut …', '', '', 5, '', '', '', '', '', '', 'laporan laba rugi | laba rugi', '', '', ''],
  ]
}

// Baris tabel (baris pertama = judul kolom) → soal mentah. Baris jurnal lanjutan cukup mengisi Akun/Debit/Kredit.
export function rowsToItems(rows: string[][]): RawItem[] {
  const head = (rows[0] ?? []).map(h => h.toLowerCase().replace(/[^a-z]/g, ''))
  const col = (...names: string[]) => head.findIndex(h => names.some(n => h === n || h.startsWith(n)))
  const at = {
    no: col('no', 'nomor'), kind: col('jenis', 'tipe', 'kind'), prompt: col('soal', 'pertanyaan', 'transaksi', 'prompt'), date: col('tanggal', 'date'),
    entry: col('jurnal', 'jenisjurnal'), points: col('poin', 'skor', 'bobot'), cp: col('elemen', 'cp'), key: col('kunci', 'jawaban'),
    account: col('akun', 'kodeakun', 'account'), debit: col('debit', 'debet'), credit: col('kredit', 'credit'),
    options: head.map((h, i) => h.startsWith('pilihan') || h.startsWith('opsi') ? i : -1).filter(i => i >= 0),
  }
  const get = (row: string[], i: number) => i >= 0 ? (row[i] ?? '').trim() : ''
  const out: (RawItem & { lines: RawLine[] })[] = []
  for (const row of rows.slice(1)) {
    if (!row.some(c => c?.trim())) continue
    const line = { account_code: get(row, at.account), debit: get(row, at.debit), credit: get(row, at.credit) }
    const starts = get(row, at.prompt) || get(row, at.kind)
    if (!starts && out.length) { if (line.account_code) out[out.length - 1].lines.push(line); continue }
    const type = kindOf(get(row, at.kind))
    const key = get(row, at.key)
    out.push({
      kind: get(row, at.kind) || (line.account_code ? 'jurnal' : ''), prompt: get(row, at.prompt), tx_date: get(row, at.date),
      entry_kind: get(row, at.entry), points: get(row, at.points), cp_element: get(row, at.cp),
      options: at.options.map(i => get(row, i)), correct: key, multi: type?.multi ?? false, accepted: key,
      lines: line.account_code ? [line] : [],
    })
  }
  return out
}

// CSV dengan pemisah koma atau titik koma (Excel Indonesia), mendukung tanda kutip.
export function parseCsv(source: string): string[][] {
  const textBody = source.replace(/^﻿/, '')
  const firstLine = textBody.split(/\r?\n/, 1)[0] ?? ''
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ','
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < textBody.length; i++) {
    const c = textBody[i]
    if (quoted) {
      if (c === '"' && textBody[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') quoted = false; else cell += c
    } else if (c === '"') quoted = true
    else if (c === sep) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && textBody[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = '' }
    else cell += c
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows
}

const decode = (xml: string) => xml.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&')
const runs = (xml: string) => decode([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => m[1]).join(''))
const colIndex = (ref: string) => [...ref.replace(/\d+/g, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1

function sheetRows(xml: string, shared: string[]): string[][] {
  const rows: string[][] = []
  for (const r of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row: string[] = []
    for (const c of (r[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1], body = c[2] ?? ''
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1]
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1]
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? ''
      const value = type === 's' ? shared[Number(v)] ?? '' : type === 'inlineStr' ? runs(body) : decode(v)
      row[ref ? colIndex(ref) : row.length] = value
    }
    rows.push(Array.from(row, c => c ?? ''))
  }
  return rows
}

// Semua lembar berkas .xlsx menurut urutannya: [nama lembar, baris teks] (tanggal tetap berupa nomor seri; isoDate mengubahnya).
export function readXlsxSheets(bytes: Uint8Array): [string, string[][]][] {
  const files = unzipSync(bytes, { filter: f => /^xl\/(sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(f.name) })
  const shared = files['xl/sharedStrings.xml'] ? [...strFromU8(files['xl/sharedStrings.xml']).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => runs(m[1])) : []
  const out: [string, string[][]][] = []
  if (files['xl/workbook.xml'] && files['xl/_rels/workbook.xml.rels']) {
    const rels = [...strFromU8(files['xl/_rels/workbook.xml.rels']).matchAll(/<Relationship\b[^>]*>/g)].map(m => m[0])
    for (const sheet of strFromU8(files['xl/workbook.xml']).matchAll(/<sheet\b[^>]*>/g)) {
      const name = decode(/\bname="([^"]*)"/.exec(sheet[0])?.[1] ?? '')
      const rid = /\br:id="([^"]+)"/.exec(sheet[0])?.[1]
      const target = /Target="([^"]+)"/.exec(rels.find(r => r.includes(`Id="${rid}"`)) ?? '')?.[1]
      const path = target ? (target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '')) : ''
      if (files[path]) out.push([name, sheetRows(strFromU8(files[path]), shared)])
    }
  }
  if (!out.length) {
    const sheet = files['xl/worksheets/sheet1.xml'] ?? Object.entries(files).find(([name]) => name.startsWith('xl/worksheets/'))?.[1]
    if (sheet) out.push(['Sheet1', sheetRows(strFromU8(sheet), shared)])
  }
  if (!out.length) throw new Error('Lembar kerja tidak ditemukan di berkas Excel.')
  return out
}

// Lembar pertama berkas .xlsx → baris teks.
export const readXlsx = (bytes: Uint8Array): string[][] => readXlsxSheets(bytes)[0][1]

// Teks berkas Word .docx (paragraf dipisah baris baru, sel tabel dipisah " | ").
export function readDocxText(bytes: Uint8Array): string {
  const files = unzipSync(bytes, { filter: f => f.name === 'word/document.xml' })
  const xml = files['word/document.xml']
  if (!xml) throw new Error('Isi dokumen Word tidak ditemukan.')
  return strFromU8(xml).replace(/<w:tab\/>/g, '<w:t>\t</w:t>').replace(/<w:br\/>/g, '<w:t>\n</w:t>')
    .split(/<\/w:p>/).map(p => p.split(/<\/w:tc>/).map(cell => decode([...cell.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map(m => m[1]).join(''))).filter(Boolean).join(' | '))
    .join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
