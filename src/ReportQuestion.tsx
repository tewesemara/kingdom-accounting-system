// Soal "Susun laporan keuangan": murid mengisi formulir laporan kosong (kertas kerja, laba rugi, perubahan modal, neraca),
// lalu KAS mengoreksi setiap baris terhadap laporan yang dihitung otomatis dari neraca saldo (milik murid sendiri atau dari guru).
import { useContext, useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { supabase, unwrap, type Account } from './data'
import { cents, formatMoney } from './money'
import { DataTable, Language, Notice, errorText, useT } from './ui'
import { AmountInput } from './AmountInput'

export type ReportType = 'worksheet' | 'income' | 'equity' | 'balance'
export type KeyLine = { account_code: string; debit: string; credit: string }
export type ReportSpec =
  | { type: ReportType; source: 'student'; from: string; to: string; show_trial: boolean; auto_totals?: boolean }
  | { type: ReportType; source: 'key'; trial: KeyLine[]; auto_totals?: boolean }
export type ReportRow = { section: string; account_code: string; amount: string }
export type ReportAnswer = { rows: ReportRow[]; totals: Record<string, string> }
export type ReportDetail = { ok: number; possible: number; rows: string[]; missing: string[]; totals: Record<string, string> }
type Pair = [string, string]

export const reportNames: Record<ReportType, Pair> = {
  worksheet: ['Kertas kerja (neraca lajur)', 'Worksheet'],
  income: ['Laporan laba rugi', 'Income statement'],
  equity: ['Laporan perubahan modal', 'Statement of changes in equity'],
  balance: ['Neraca (laporan posisi keuangan)', 'Balance sheet'],
}
export const reportPrompts: Record<ReportType, string> = {
  worksheet: 'Susunlah kertas kerja: pindahkan saldo setiap akun ke kolom Laba rugi atau Neraca (debit/kredit), lalu hitung laba bersih.',
  income: 'Susunlah laporan laba rugi: kelompokkan akun pendapatan dan beban, lalu hitung laba (rugi) bersih.',
  equity: 'Susunlah laporan perubahan modal: modal awal, laba (rugi) bersih, prive, dan modal akhir.',
  balance: 'Susunlah neraca: kelompokkan akun aset dan kewajiban, lalu isi modal akhir dan totalnya.',
}
const sectionNames: Record<string, Pair> = {
  revenue: ['Pendapatan', 'Revenue'], cost_of_sales: ['Harga pokok penjualan', 'Cost of sales'], expense: ['Beban', 'Expenses'],
  other_income: ['Pendapatan lain-lain', 'Other income'], other_expense: ['Beban lain-lain', 'Other expenses'],
  asset: ['Aset', 'Assets'], liability: ['Kewajiban', 'Liabilities'],
  lr_d: ['Laba rugi · Debit', 'Income statement · Debit'], lr_k: ['Laba rugi · Kredit', 'Income statement · Credit'],
  nr_d: ['Neraca · Debit', 'Balance sheet · Debit'], nr_k: ['Neraca · Kredit', 'Balance sheet · Credit'],
}
const sections: Record<ReportType, string[]> = {
  income: ['revenue', 'cost_of_sales', 'expense', 'other_income', 'other_expense'],
  balance: ['asset', 'liability'],
  worksheet: ['lr_d', 'lr_k', 'nr_d', 'nr_k'],
  equity: [],
}
const totalNames: Record<string, Pair> = {
  net_income: ['Laba (rugi) bersih', 'Net income (loss)'], opening: ['Modal awal', 'Opening capital'], drawing: ['Prive', 'Drawings'],
  ending: ['Modal akhir', 'Closing capital'], total_assets: ['Total aset', 'Total assets'], total_liabilities: ['Total kewajiban', 'Total liabilities'],
  ending_equity: ['Modal akhir', 'Closing capital'], total_liabilities_equity: ['Total kewajiban dan modal', 'Total liabilities and equity'],
}
const totals: Record<ReportType, string[]> = {
  income: ['net_income'], equity: ['opening', 'net_income', 'drawing', 'ending'],
  balance: ['total_assets', 'total_liabilities', 'ending_equity', 'total_liabilities_equity'], worksheet: ['net_income'],
}
// Total yang merupakan hasil penjumlahan isian lain. Dengan "Hitung total otomatis" KAS mengisinya dan tidak menilainya.
export const derivedTotals: Record<ReportType, string[]> = {
  income: ['net_income'], worksheet: ['net_income'], equity: ['ending'],
  balance: ['total_assets', 'total_liabilities', 'total_liabilities_equity'],
}
const toCents = (value: string | undefined) => { try { const v = cleanAmount(value ?? ''); return v && amountPattern.test(v) ? cents(v) : 0n } catch { return 0n } }
// Jumlah per kelompok/kolom dan total turunan, dihitung dari isian murid.
export function reportSums(type: ReportType, answer: ReportAnswer) {
  const group: Record<string, bigint> = {}
  for (const r of answer.rows) if (r.account_code) group[r.section] = (group[r.section] ?? 0n) + toCents(r.amount)
  const g = (k: string) => group[k] ?? 0n
  const input = (k: string) => toCents(answer.totals[k])
  const derived: Record<string, bigint> =
    type === 'income' ? { net_income: g('revenue') + g('other_income') - g('cost_of_sales') - g('expense') - g('other_expense') }
    : type === 'worksheet' ? { net_income: g('lr_k') - g('lr_d') }
    : type === 'equity' ? { ending: input('opening') + input('net_income') - input('drawing') }
    : { total_assets: g('asset'), total_liabilities: g('liability'), total_liabilities_equity: g('liability') + input('ending_equity') }
  return { group, derived }
}
const plain = (v: bigint) => { const n = v < 0n ? -v : v; const f = n % 100n; return (v < 0n ? '-' : '') + (n / 100n).toString() + (f ? '.' + f.toString().padStart(2, '0') : '') }
const hints: Record<ReportType, Pair> = {
  income: ['Tulis jumlah dengan angka positif. Akun pengurang (mis. retur atau potongan penjualan) ditulis minus, contoh -250000. Rugi ditulis minus.',
    'Enter positive amounts. Contra accounts (e.g. sales returns) are negative, e.g. -250000. A loss is negative.'],
  balance: ['Akun pengurang aset (mis. akumulasi penyusutan) ditulis minus, contoh -500000. Modal akhir diambil dari laporan perubahan modal.',
    'Contra assets (e.g. accumulated depreciation) are negative, e.g. -500000. Closing capital comes from the statement of changes in equity.'],
  equity: ['Modal awal = saldo akun modal di neraca saldo. Modal akhir = modal awal + laba bersih − prive. Rugi ditulis minus.',
    'Opening capital = capital account balance in the trial balance. Closing = opening + net income − drawings. A loss is negative.'],
  worksheet: ['Tulis setiap akun yang bersaldo beserta kolom tujuannya. Akun pendapatan dan beban ke kolom Laba rugi, sisanya ke kolom Neraca. Isi jumlah positif.',
    'List every account with a balance and its destination column: revenue and expenses go to the income statement columns, the rest to the balance sheet. Use positive amounts.'],
}
const rowStatus: Record<string, [string, string, string]> = {
  ok: ['badge good', '✔ Benar', '✔ Correct'], amount: ['badge danger', '✘ Jumlah salah', '✘ Wrong amount'],
  section: ['badge warn', '⚠ Salah kelompok/kolom', '⚠ Wrong group/column'], extra: ['badge warn', '⚠ Tidak perlu dicantumkan', '⚠ Should not be listed'],
  wrong: ['badge danger', '✘ Jumlah salah', '✘ Wrong amount'], missing: ['badge warn', '⚠ Belum diisi', '⚠ Not filled'],
}

const amountPattern = /^-?[0-9]{1,18}([.,][0-9]{1,2})?$/
// "(500.000)" dan "−500000" dibaca sebagai minus.
export const cleanAmount = (value: string) => {
  let v = value.trim().replace(/\s/g, '').replace('−', '-')
  if (/^\(.*\)$/.test(v)) v = '-' + v.slice(1, -1)
  return v.replace(',', '.')
}
export const emptyReport = (): ReportAnswer => ({ rows: [], totals: {} })

// Jawaban yang dikirim: baris kosong dibuang, jumlah dirapikan. Melempar pesan bila ada jumlah yang tidak sah.
export function collectReport(answer: ReportAnswer | undefined, no: string, t: (id: string, en: string) => string, spec?: ReportSpec | null): ReportAnswer | null {
  if (!answer) return null
  if (spec?.auto_totals) answer = { ...answer, totals: Object.fromEntries(Object.entries(answer.totals).filter(([k]) => !derivedTotals[spec.type].includes(k))) }
  const rows = answer.rows.filter(r => r.account_code || r.amount.trim()).map(r => ({ ...r, amount: cleanAmount(r.amount) }))
  const sums = Object.fromEntries(Object.entries(answer.totals).filter(([, v]) => v.trim()).map(([k, v]) => [k, cleanAmount(v)]))
  if ([...rows.map(r => r.amount), ...Object.values(sums)].some(v => !amountPattern.test(v)))
    throw new Error(t(`Soal ${no}: jumlah tidak valid. Tulis angka tanpa titik ribuan, maksimal dua desimal, contoh 1500000 atau -250000.`,
      `Question ${no}: invalid amount. Use digits without thousands separators, at most two decimals, e.g. 1500000 or -250000.`))
  if (!rows.length && !Object.keys(sums).length) return null
  return { rows, totals: sums }
}

function useMoney() {
  const language = useContext(Language)
  return (value: string) => { try { return formatMoney(cents(String(value).replace(',', '.')), language) } catch { return value } }
}

// Neraca saldo yang menjadi dasar soal (dari guru, atau dari jurnal murid sendiri).
type TrialRow = { code: string; name: string; debit: string; credit: string }
function TrialBalance({ rows }: { rows: TrialRow[] }) {
  const t = useT()
  const money = useMoney()
  return <DataTable headers={[t('Kode', 'Code'), t('Nama akun', 'Account'), t('Debit', 'Debit'), t('Kredit', 'Credit')]}
    rows={rows.map(r => ({ key: r.code, cells: [r.code, r.name, Number(r.debit) ? money(r.debit) : '', Number(r.credit) ? money(r.credit) : ''] }))}/>
}

export function ReportAnswerForm({ assignment, itemNo, spec, accounts, company, answer, setAnswer, readOnly, detail, canSeeKey }: {
  assignment: string; itemNo: number; spec: ReportSpec; accounts: Account[]; company: string | null
  answer: ReportAnswer; setAnswer: (a: ReportAnswer) => void; readOnly: boolean; detail: ReportDetail | null; canSeeKey: boolean
}) {
  const db = supabase!
  const t = useT()
  const money = useMoney()
  const [trial, setTrial] = useState<TrialRow[] | null>(null)
  const [key, setKey] = useState<{ rows: ReportRow[]; totals: Record<string, string>; derived?: Record<string, string> } | null>(null)
  const [error, setError] = useState('')
  const nameOf = (code: string) => { const a = accounts.find(x => x.code === code); return a ? t(a.name, a.name_en) : '' }
  useEffect(() => {
    let live = true
    if (spec.source === 'key') {
      setTrial(spec.trial.map(l => ({ code: l.account_code, name: nameOf(l.account_code), debit: l.debit, credit: l.credit })))
    } else if (spec.show_trial && company) {
      void db.rpc('kas_worksheet', { target: company, through_date: spec.to, from_date: spec.from }).then(r => {
        if (!live) return
        if (r.error) { setError(errorText(t, r.error.message)); return }
        setTrial((r.data as { code: string; name: string; name_en: string; unadjusted: string; adj_debit: string; adj_credit: string }[])
          .map(w => ({ code: w.code, name: t(w.name, w.name_en), net: cents(w.unadjusted) + cents(w.adj_debit) - cents(w.adj_credit) }))
          .filter(w => w.net !== 0n)
          .map(w => ({ code: w.code, name: w.name, debit: w.net > 0n ? (Number(w.net) / 100).toFixed(2) : '0', credit: w.net < 0n ? (Number(-w.net) / 100).toFixed(2) : '0' })))
      })
    }
    return () => { live = false }
  }, [spec, company, accounts.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const postable = accounts.filter(a => !a.is_header && a.is_active !== false)
  const update = (index: number, patch: Partial<ReportRow>) => setAnswer({ ...answer, rows: answer.rows.map((r, i) => i === index ? { ...r, ...patch } : r) })
  const add = (section: string) => setAnswer({ ...answer, rows: [...answer.rows, { section, account_code: '', amount: '' }] })
  const remove = (index: number) => setAnswer({ ...answer, rows: answer.rows.filter((_, i) => i !== index) })
  const status = (s: string | undefined) => s && rowStatus[s] ? <span className={rowStatus[s][0]}>{t(rowStatus[s][1], rowStatus[s][2])}</span> : null
  const worksheet = spec.type === 'worksheet'
  const auto = spec.auto_totals === true
  const sums = reportSums(spec.type, answer)
  const rowEditor = (row: ReportRow, index: number) => <div className="journal-line report-line" key={index}>
    <select aria-label={t('Akun', 'Account')} disabled={readOnly} value={row.account_code} onChange={e => update(index, { account_code: e.target.value })}>
      <option value="">{t('Pilih akun', 'Choose account')}</option>
      {row.account_code && !postable.some(a => a.code === row.account_code) && <option value={row.account_code}>{row.account_code}</option>}
      {postable.map(a => <option key={a.code} value={a.code}>{a.code} · {t(a.name, a.name_en)}</option>)}
    </select>
    {worksheet && <select aria-label={t('Kolom', 'Column')} disabled={readOnly} value={row.section} onChange={e => update(index, { section: e.target.value })}>
      {sections.worksheet.map(s => <option key={s} value={s}>{t(...sectionNames[s])}</option>)}</select>}
    <AmountInput aria-label={t('Jumlah', 'Amount')} signed readOnly={readOnly} value={row.amount} placeholder="0" onChange={v => update(index, { amount: v })}/>
    {!readOnly && <button type="button" className="icon-button" aria-label={t('Hapus baris', 'Remove line')} onClick={() => remove(index)}><Trash2 size={17}/></button>}
    {detail && status(detail.rows[index])}
  </div>
  const groups = worksheet ? [null] : sections[spec.type]
  return <div className="stack report-answer">
    {error && <Notice error>{error}</Notice>}
    {spec.source === 'key' && <p className="muted">{t('Neraca saldo (setelah penyesuaian) dari guru:', 'Adjusted trial balance given by the teacher:')}</p>}
    {spec.source === 'student' && spec.show_trial && <p className="muted">{t(`Neraca saldo setelah penyesuaian perusahaan latihan Anda, periode ${spec.from} s.d. ${spec.to}:`,
      `Adjusted trial balance of your practice company, ${spec.from} to ${spec.to}:`)}</p>}
    {spec.source === 'student' && !spec.show_trial && <p className="muted">{t(`Gunakan jurnal Anda sendiri (periode ${spec.from} s.d. ${spec.to}) untuk menyusun laporan ini.`,
      `Use your own journals (${spec.from} to ${spec.to}) to prepare this statement.`)}</p>}
    {trial && <details open={!readOnly}><summary>{t('Neraca saldo', 'Trial balance')}</summary><TrialBalance rows={trial}/></details>}
    <p className="muted">{t(...hints[spec.type])}</p>
    {groups.map(group => {
      const list = answer.rows.map((r, i) => [r, i] as const).filter(([r]) => group === null || r.section === group)
      return <fieldset className="report-group" key={group ?? 'all'}>
        <legend>{group ? t(...sectionNames[group]) : t('Akun dan kolom tujuan', 'Accounts and destination column')}</legend>
        {list.map(([r, i]) => rowEditor(r, i))}
        {group && list.some(([r]) => r.account_code) && <p className="report-sum muted">{t(`Jumlah ${sectionNames[group][0].toLowerCase()}: `, `Total ${sectionNames[group][1].toLowerCase()}: `)}<b>{money(plain(sums.group[group] ?? 0n))}</b></p>}
        {!readOnly && <button type="button" className="secondary" disabled={answer.rows.length >= 150} onClick={() => add(group ?? 'nr_d')}>
          <Plus size={16}/>{t('Tambah akun', 'Add account')}</button>}
      </fieldset>
    })}
    {worksheet && answer.rows.some(r => r.account_code) && <p className="report-sum muted">{sections.worksheet.map(s => `${t(...sectionNames[s])}: ${money(plain(sums.group[s] ?? 0n))}`).join(' · ')}</p>}
    <div className="fields report-totals">{totals[spec.type].map(k => {
      const isDerived = derivedTotals[spec.type].includes(k)
      return <label className="field" key={k}><span>{t(...totalNames[k])}</span>
        {auto && isDerived
          ? <AmountInput signed readOnly value={plain(sums.derived[k] ?? 0n)} placeholder="0" onChange={() => undefined}/>
          : <AmountInput signed readOnly={readOnly} value={answer.totals[k] ?? ''} placeholder="0"
              onChange={v => setAnswer({ ...answer, totals: { ...answer.totals, [k]: v } })}/>}
        {auto && isDerived && <small className="muted">{t('Dihitung otomatis, tidak dinilai', 'Calculated automatically, not graded')}</small>}
        {!auto && isDerived && !readOnly && <small className="muted">{t('Bantuan hitung dari isian Anda: ', 'Calculated from your entries: ')}{money(plain(sums.derived[k] ?? 0n))}</small>}
        {detail && status(detail.totals[k])}</label>
    })}</div>
    {detail && <Notice>
      {t(`Koreksi: ${detail.ok} dari ${detail.possible} bagian benar.`, `Check: ${detail.ok} of ${detail.possible} parts correct.`)}
      {detail.missing.length > 0 && <> {t('Akun terlewat: ', 'Missing accounts: ')}{detail.missing.map(c => `${c} ${nameOf(c)}`.trim()).join(', ')}.</>}
      {' '}{spec.source === 'student'
        ? t('Laporan dibandingkan dengan neraca saldo dari jurnal Anda sendiri. Jika jumlah salah, telusuri saldo akunnya di Buku besar; jika akun salah kelompok, periksa jenis akunnya di Daftar akun.',
          'The statement is compared with the trial balance from your own journals. For a wrong amount, trace the account balance in the General ledger; for a wrong group, check the account type in the Chart of accounts.')
        : t('Jika jumlah salah, hitung ulang dari neraca saldo di atas.', 'For a wrong amount, recompute from the trial balance above.')}
    </Notice>}
    {canSeeKey && !key && <div className="actions"><button type="button" className="secondary" onClick={async () => {
      setError('')
      try { setKey(unwrap(await db.rpc('kas_report_key', { target: assignment, item: itemNo })) as typeof key) }
      catch (e) { setError(errorText(t, e instanceof Error ? e.message : String(e))) }
    }}>{t('Lihat kunci laporan', 'Show answer key')}</button></div>}
    {key && <details open><summary>{t('Kunci laporan', 'Answer key')}</summary>
      {key.rows.length > 0 && <DataTable headers={[t('Kelompok/kolom', 'Group/column'), t('Akun', 'Account'), t('Jumlah', 'Amount')]}
        rows={key.rows.map((r, i) => ({ key: String(i), cells: [t(...(sectionNames[r.section] ?? [r.section, r.section])), `${r.account_code} ${nameOf(r.account_code)}`, money(r.amount)] }))}/>}
      <DataTable headers={[t('Total', 'Total'), t('Jumlah', 'Amount')]}
        rows={totals[spec.type].map(k => ({ key: k, cells: [t(...totalNames[k]), money(key.totals[k] ?? key.derived?.[k] ?? '0')] }))}/>
    </details>}
  </div>
}
