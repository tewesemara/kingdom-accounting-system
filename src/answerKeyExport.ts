// Kunci jawaban tugas sebagai buku Excel untuk bahan belajar murid (setelah ia mengumpulkan).
// Lembar Ringkasan (semua soal), Jurnal (kunci soal jurnal/bukti), dan satu lembar per soal laporan.
// Kertas kerja (neraca lajur) ditulis berkolom seperti di kertas: Laba rugi D/K dan Neraca D/K per akun.
// Modul tanpa React agar bisa dites langsung; label dan nama akun diberikan pemanggil.
import type { Cell, Sheet } from './excel'

export type KeyLine = { account_code: string; debit: string; credit: string }
export type KeyItem = {
  item_no: number; kind: 'case' | 'choice' | 'short' | 'report' | 'setup'; prompt: string; tx_date: string | null
  options: string[] | null; report: { type: string } | null
}
export type KeyAnswer = { lines?: KeyLine[]; choice?: number; choices?: number[]; accepted?: string[] }
export type ReportKey = { rows: { section: string; account_code: string; amount: string }[]; totals: Record<string, string> }
export type KeyLabels = {
  t: (id: string, en: string) => string
  accountName: (code: string) => string
  section: (code: string) => string
  total: (code: string) => string
  report: (type: string) => string
  totalsOf: (type: string) => string[]
}

const num = (v: string | undefined) => {
  const n = Number(v ?? '')
  return Number.isFinite(n) ? n : 0
}
const amount = (v: string | undefined): Cell => num(v) === 0 ? null : num(v)
const worksheetColumns = ['lr_d', 'lr_k', 'nr_d', 'nr_k']

export function answerKeySheets(items: KeyItem[], keys: Map<number, KeyAnswer>, reports: Map<number, ReportKey>, labels: KeyLabels, order?: (no: number) => number): Sheet[] {
  const { t } = labels
  const shownNo = order ?? ((no: number) => no)
  const sorted = [...items].sort((a, b) => shownNo(a.item_no) - shownNo(b.item_no))
  const reportSheet = (item: KeyItem) => `${t('Soal', 'Q')} ${shownNo(item.item_no)} ${labels.report(item.report?.type ?? '')}`.slice(0, 31)

  const summary: Cell[][] = sorted.map(item => {
    const key = keys.get(item.item_no)
    let answer = ''
    if (item.kind === 'choice') {
      const picks = key?.choices ?? (key?.choice !== undefined ? [key.choice] : [])
      answer = picks.map(i => (item.options ?? [])[i] ?? '').filter(Boolean).join(' ; ')
    } else if (item.kind === 'short') answer = (key?.accepted ?? []).join(' / ')
    else if (item.kind === 'case') answer = key?.lines ? t('Lihat lembar Jurnal', 'See the Journal sheet') : ''
    else if (item.kind === 'report') answer = reports.has(item.item_no) ? t(`Lihat lembar "${reportSheet(item)}"`, `See sheet "${reportSheet(item)}"`) : ''
    return [shownNo(item.item_no), item.prompt, answer || t('(kunci belum tersedia)', '(key not available)')]
  })
  const sheets: Sheet[] = [{ name: t('Ringkasan', 'Summary'), header: [t('Soal', 'Question'), t('Pertanyaan', 'Prompt'), t('Kunci jawaban', 'Answer key')],
    rows: summary, widths: [8, 70, 50] }]

  const journal: Cell[][] = []
  for (const item of sorted) {
    const lines = item.kind === 'case' ? keys.get(item.item_no)?.lines : undefined
    if (!lines?.length) continue
    lines.forEach((l, i) => journal.push([i === 0 ? shownNo(item.item_no) : null, i === 0 ? item.tx_date ?? '' : '',
      l.account_code, labels.accountName(l.account_code), amount(l.debit), amount(l.credit)]))
    const debit = lines.reduce((s, l) => s + num(l.debit), 0), credit = lines.reduce((s, l) => s + num(l.credit), 0)
    journal.push([null, '', '', t('Jumlah', 'Total'), debit, credit])
  }
  if (journal.length) sheets.push({ name: t('Jurnal', 'Journal'), widths: [8, 12, 12, 34, 16, 16],
    header: [t('Soal', 'Question'), t('Tanggal', 'Date'), t('Kode akun', 'Account code'), t('Nama akun', 'Account name'), t('Debit', 'Debit'), t('Kredit', 'Credit')], rows: journal })

  for (const item of sorted) {
    const key = item.kind === 'report' ? reports.get(item.item_no) : undefined
    if (!key || !item.report) continue
    const totalRows: Cell[][] = labels.totalsOf(item.report.type).map(k => [labels.total(k), '', num(key.totals[k])])
    if (item.report.type === 'worksheet') {
      // Satu baris per akun, kolom Laba rugi D/K dan Neraca D/K, ditambah baris jumlah.
      const codes = [...new Set(key.rows.map(r => r.account_code))].sort()
      const cellOf = (code: string, col: string) => key.rows.filter(r => r.account_code === code && r.section === col).reduce((s, r) => s + num(r.amount), 0)
      const rows: Cell[][] = codes.map(code => [code, labels.accountName(code), ...worksheetColumns.map(col => cellOf(code, col) || null)])
      const sums = worksheetColumns.map(col => key.rows.filter(r => r.section === col).reduce((s, r) => s + num(r.amount), 0))
      rows.push(['', t('Jumlah', 'Total'), ...sums])
      rows.push([], ...totalRows.map(([label, , value]) => ['', label, null, null, null, value]))
      sheets.push({ name: reportSheet(item), widths: [12, 34, 18, 18, 18, 18], rows,
        header: [t('Kode akun', 'Account code'), t('Nama akun', 'Account name'), ...worksheetColumns.map(labels.section)] })
    } else {
      const rows: Cell[][] = key.rows.map(r => [labels.section(r.section), r.account_code, labels.accountName(r.account_code), num(r.amount)])
      if (rows.length) rows.push([])
      rows.push(...totalRows.map(([label, , value]) => [label, '', '', value]))
      sheets.push({ name: reportSheet(item), widths: [26, 12, 34, 18], rows,
        header: [t('Kelompok/kolom', 'Group/column'), t('Kode akun', 'Account code'), t('Nama akun', 'Account name'), t('Jumlah', 'Amount')] })
    }
  }
  // Nama lembar Excel harus unik (maks 31 karakter).
  const seen = new Set<string>()
  for (const sheet of sheets) {
    let name = sheet.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31), n = 2
    while (seen.has(name.toLowerCase())) name = `${sheet.name.slice(0, 27)} (${n++})`
    seen.add(name.toLowerCase()); sheet.name = name
  }
  return sheets
}
