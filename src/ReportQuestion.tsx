// Soal "Susun laporan keuangan": murid mengisi formulir laporan kosong (kertas kerja, laba rugi, perubahan modal, neraca),
// lalu KAS mengoreksi setiap baris terhadap laporan yang dihitung otomatis dari neraca saldo (milik murid sendiri atau dari guru).
import { useContext, useEffect, useState, type ReactNode } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { supabase, unwrap, type Account } from './data'
import { cents, formatMoney } from './money'
import { DataTable, Language, Notice, errorText, useT } from './ui'
import { AmountInput } from './AmountInput'
import { basisOf, fillReport, sameAnswer, type Basis, type Chain } from './reportAuto'

export type ReportType = 'trial' | 'worksheet' | 'income' | 'equity' | 'balance'
export type KeyLine = { account_code: string; debit: string; credit: string }
export type ReportSpec =
  | { type: ReportType; source: 'student'; from: string; to: string; show_trial: boolean }
  | { type: ReportType; source: 'key'; trial: KeyLine[] }
export type ReportRow = { section: string; account_code: string; amount: string }
export type ReportAnswer = { rows: ReportRow[]; totals: Record<string, string>; picks?: Record<string, string> }
export type ReportDetail = { ok: number; possible: number; rows: string[]; missing: string[]; totals: Record<string, string> }
type Pair = [string, string]

export const reportNames: Record<ReportType, Pair> = {
  trial: ['Neraca saldo', 'Trial balance'],
  worksheet: ['Kertas kerja (neraca lajur)', 'Worksheet'],
  income: ['Laporan laba rugi', 'Income statement'],
  equity: ['Laporan perubahan modal', 'Statement of changes in equity'],
  balance: ['Neraca (laporan posisi keuangan)', 'Balance sheet'],
}
export const reportPrompts: Record<ReportType, string> = {
  trial: 'Susunlah neraca saldo dari buku besar Anda: tulis saldo akhir setiap akun di kolom Debit atau Kredit, lalu jumlahkan kedua kolom.',
  worksheet: 'Susunlah kertas kerja: pindahkan saldo setiap akun ke kolom Laba rugi atau Neraca (debit/kredit), lalu hitung laba bersih.',
  income: 'Susunlah laporan laba rugi: kelompokkan akun pendapatan dan beban, lalu hitung laba (rugi) bersih.',
  equity: 'Susunlah laporan perubahan modal: modal awal, laba (rugi) bersih, prive, dan modal akhir.',
  balance: 'Susunlah neraca: kelompokkan akun aset dan kewajiban, lalu isi modal akhir dan totalnya.',
}
export const sectionNames: Record<string, Pair> = {
  revenue: ['Pendapatan', 'Revenue'], cost_of_sales: ['Harga pokok penjualan', 'Cost of sales'], expense: ['Beban', 'Expenses'],
  other_income: ['Pendapatan lain-lain', 'Other income'], other_expense: ['Beban lain-lain', 'Other expenses'],
  asset: ['Aset', 'Assets'], liability: ['Kewajiban', 'Liabilities'],
  lr_d: ['Laba rugi · Debit', 'Income statement · Debit'], lr_k: ['Laba rugi · Kredit', 'Income statement · Credit'],
  nr_d: ['Neraca · Debit', 'Balance sheet · Debit'], nr_k: ['Neraca · Kredit', 'Balance sheet · Credit'],
  tb_d: ['Debit', 'Debit'], tb_k: ['Kredit', 'Credit'],
}
const sections: Record<ReportType, string[]> = {
  income: ['revenue', 'cost_of_sales', 'expense', 'other_income', 'other_expense'],
  balance: ['asset', 'liability'],
  worksheet: ['lr_d', 'lr_k', 'nr_d', 'nr_k'],
  trial: ['tb_d', 'tb_k'],
  equity: [],
}
export const totalNames: Record<string, Pair> = {
  net_income: ['Laba (rugi) bersih', 'Net income (loss)'], opening: ['Modal awal', 'Opening capital'], drawing: ['Prive', 'Drawings'],
  ending: ['Modal akhir', 'Closing capital'], total_debit: ['Jumlah debit', 'Total debit'], total_credit: ['Jumlah kredit', 'Total credit'], total_assets: ['Total aset (aktiva)', 'Total assets'], total_liabilities: ['Total kewajiban', 'Total liabilities'],
  ending_equity: ['Modal akhir', 'Closing capital'], total_liabilities_equity: ['Total pasiva (kewajiban + modal)', 'Total liabilities and equity'],
}
export const reportTotals: Record<ReportType, string[]> = {
  income: ['net_income'], equity: ['opening', 'net_income', 'drawing', 'ending'],
  balance: ['total_assets', 'total_liabilities', 'ending_equity', 'total_liabilities_equity'], worksheet: ['net_income'], trial: ['total_debit', 'total_credit'],
}
const hints: Record<ReportType, Pair> = {
  trial: ['Ambil saldo akhir setiap akun dari Buku besar. Saldo debit ditulis di kolom Debit, saldo kredit di kolom Kredit, dengan angka positif. Akun bersaldo nol tidak perlu ditulis.',
    'Take each account closing balance from the General ledger. Debit balances go in the Debit column, credit balances in the Credit column, as positive amounts. Skip zero balances.'],
  income: ['Tulis jumlah dengan angka positif. Akun pengurang (mis. retur atau potongan penjualan) ditulis minus, contoh -250000. Rugi ditulis minus.',
    'Enter positive amounts. Contra accounts (e.g. sales returns) are negative, e.g. -250000. A loss is negative.'],
  balance: ['Akun pengurang aset (mis. akumulasi penyusutan) ditulis minus, contoh -500000. Modal akhir diambil dari laporan perubahan modal.',
    'Contra assets (e.g. accumulated depreciation) are negative, e.g. -500000. Closing capital comes from the statement of changes in equity.'],
  equity: ['Modal awal = saldo akun modal di neraca saldo. Modal akhir = modal awal + laba bersih − prive. Rugi ditulis minus.',
    'Opening capital = capital account balance in the trial balance. Closing = opening + net income − drawings. A loss is negative.'],
  worksheet: ['Tulis setiap akun yang bersaldo beserta kolom tujuannya. Akun pendapatan dan beban ke kolom Laba rugi, sisanya ke kolom Neraca. Isi jumlah positif.',
    'List every account with a balance and its destination column: revenue and expenses go to the income statement columns, the rest to the balance sheet. Use positive amounts.'],
}
const autoHints: Partial<Record<ReportType, Pair>> = {
  income: ['Pilih akun pendapatan dan beban di kelompok yang benar; jumlahnya terisi otomatis dari neraca saldo dan laba (rugi) bersih dihitung otomatis. Akun yang terlewat membuat labanya salah.',
    'Pick the revenue and expense accounts in the right groups; amounts fill in from the trial balance and net income is calculated. A missing account makes the result wrong.'],
  equity: ['Pilih akun modal untuk modal awal dan akun prive untuk prive; saldonya terisi otomatis dari neraca saldo. Laba (rugi) bersih dan modal akhir terhitung otomatis. Bila tidak ada prive, biarkan kosong.',
    'Choose the capital account for opening capital and the drawings account for drawings; amounts fill from the trial balance. Net income and closing capital are calculated. Leave drawings empty if there are none.'],
  balance: ['Pilih akun aset di Aktiva dan akun kewajiban di Pasiva; jumlahnya terisi otomatis dari neraca saldo dan semua total terhitung otomatis. Akun yang terlewat membuat neraca tidak seimbang.',
    'Pick asset accounts under Assets and liabilities under Liabilities; amounts and totals fill in automatically. A missing account unbalances the sheet.'],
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
const safeCents = (value: string) => { const v = cleanAmount(value); return amountPattern.test(v) ? cents(v.replace(',', '.')) : 0n }
const plainAmount = (value: bigint) => { const a = value < 0n ? -value : value; const f = a % 100n
  return (value < 0n ? '-' : '') + String(a / 100n) + (f ? '.' + String(f).padStart(2, '0') : '') }
export const emptyReport = (): ReportAnswer => ({ rows: [], totals: {} })

// Jawaban yang dikirim: baris kosong dibuang, jumlah dirapikan. Melempar pesan bila ada jumlah yang tidak sah.
export function collectReport(answer: ReportAnswer | undefined, no: string, t: (id: string, en: string) => string): ReportAnswer | null {
  if (!answer) return null
  const rows = answer.rows.filter(r => r.account_code || r.amount.trim()).map(r => ({ ...r, amount: cleanAmount(r.amount) }))
  const sums = Object.fromEntries(Object.entries(answer.totals).filter(([, v]) => v.trim()).map(([k, v]) => [k, cleanAmount(v)]))
  if ([...rows.map(r => r.amount), ...Object.values(sums)].some(v => !amountPattern.test(v)))
    throw new Error(t(`Soal ${no}: jumlah tidak valid. Tulis angka tanpa titik ribuan, maksimal dua desimal, contoh 1500000 atau -250000.`,
      `Question ${no}: invalid amount. Use digits without thousands separators, at most two decimals, e.g. 1500000 or -250000.`))
  if (!rows.length && !Object.keys(sums).length) return null
  const picks = Object.fromEntries(Object.entries(answer.picks ?? {}).filter(([k, v]) => (k === 'opening' || k === 'drawing') && /^[0-9A-Za-z.-]{1,20}$/.test(v)))
  return Object.keys(picks).length ? { rows, totals: sums, picks } : { rows, totals: sums }
}

function useMoney() {
  const language = useContext(Language)
  return (value: string) => { try { return formatMoney(cents(String(value).replace(',', '.')), language) } catch { return value } }
}

// Neraca saldo yang menjadi dasar soal (dari guru, atau dari jurnal murid sendiri).
type TrialRow = { code: string; name: string; debit: string; credit: string }
function TrialBalance({ rows, totals }: { rows: TrialRow[]; totals?: boolean }) {
  const t = useT()
  const money = useMoney()
  const sum = (pick: (r: TrialRow) => string) => plainAmount(rows.reduce((total, r) => total + safeCents(pick(r)), 0n))
  const body = rows.map(r => ({ key: r.code, cells: [r.code, r.name, Number(r.debit) ? money(r.debit) : '', Number(r.credit) ? money(r.credit) : ''] as ReactNode[] }))
  if (totals && rows.length) body.push({ key: '__total', cells: ['', <strong>{t('Jumlah', 'Total')}</strong>, <strong>{money(sum(r => r.debit))}</strong>, <strong>{money(sum(r => r.credit))}</strong>] })
  return <DataTable headers={[t('Kode', 'Code'), t('Nama akun', 'Account'), t('Debit', 'Debit'), t('Kredit', 'Credit')]} rows={body}/>
}

// Soal laporan yang menampilkan neraca saldo (dari guru, atau dari buku murid bila show_trial).
export const showsTrial = (spec: ReportSpec) => spec.type !== 'trial' && (spec.source === 'key' || spec.show_trial)
export const trialKeyOf = (spec: ReportSpec) => spec.source === 'key' ? 'key:' + JSON.stringify(spec.trial) : `student:${spec.from}:${spec.to}`

function useTrial(spec: ReportSpec | null, company: string | null, accounts: Account[]) {
  const db = supabase!
  const t = useT()
  const [trial, setTrial] = useState<TrialRow[] | null>(null)
  const [error, setError] = useState('')
  const nameOf = (code: string) => { const a = accounts.find(x => x.code === code); return a ? t(a.name, a.name_en) : '' }
  useEffect(() => {
    let live = true
    if (!spec) setTrial(null)
    else if (spec.source === 'key') {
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
  return { trial, error }
}

// Satu neraca saldo untuk semua soal laporan dalam tugas, lengkap dengan jumlah debit dan kredit.
export function SharedTrialBalance({ spec, company, accounts }: { spec: ReportSpec; company: string | null; accounts: Account[] }) {
  const t = useT()
  const { trial, error } = useTrial(spec, company, accounts)
  return <section className="stack shared-trial">
    <h3>{t('Neraca saldo', 'Trial balance')}</h3>
    {error && <Notice error>{error}</Notice>}
    <p className="muted">{spec.source === 'key'
      ? t('Neraca saldo (setelah penyesuaian) dari guru. Gunakan untuk semua soal laporan di bawah.', 'Adjusted trial balance given by the teacher. Use it for every statement question below.')
      : t(`Neraca saldo setelah penyesuaian dari buku Anda, periode ${spec.from} s.d. ${spec.to}. Gunakan untuk semua soal laporan di bawah.`,
        `Adjusted trial balance from your books, ${spec.from} to ${spec.to}. Use it for every statement question below.`)}</p>
    {trial ? <TrialBalance rows={trial} totals/> : !error && <p role="status">{t('Memuat neraca saldo…', 'Loading trial balance…')}</p>}
  </section>
}

// Laporan keuangan (laba rugi, perubahan modal, neraca) yang terisi otomatis: neraca saldo setelah penyesuaian sebagai dasar
// jumlah setiap akun. extra = jurnal murid di tugas latihan mandiri (tidak diposting, tetapi ikut dihitung seperti di server).
export const autoReport = (type: ReportType) => type === 'income' || type === 'equity' || type === 'balance'
function useBasis(spec: ReportSpec | null, company: string | null, accounts: Account[], extra: KeyLine[] | undefined) {
  const db = supabase!
  const [basis, setBasis] = useState<Basis | null>(null)
  const kindOf = (code: string) => { const a = accounts.find(x => x.code === code); return a ? { kind: a.kind, normal: a.normal_balance } : undefined }
  const extraKey = JSON.stringify(extra ?? [])
  useEffect(() => {
    let live = true
    const extraLines = (extra ?? []).map(l => ({ code: l.account_code, debit: l.debit, credit: l.credit }))
    if (!spec) setBasis(null)
    else if (spec.source === 'key') setBasis(basisOf(spec.trial.map(l => ({ code: l.account_code, debit: l.debit, credit: l.credit })), kindOf))
    else if (company) {
      void db.rpc('kas_worksheet', { target: company, through_date: spec.to, from_date: spec.from }).then(r => {
        if (!live || r.error) return
        const rows = (r.data as { code: string; kind: string; normal_balance: string; unadjusted: string; adj_debit: string; adj_credit: string }[])
          .map(w => { const net = cents(w.unadjusted) + cents(w.adj_debit) - cents(w.adj_credit)
            return { code: w.code, kind: w.kind, normal: w.normal_balance, debit: net > 0n ? plainAmount(net) : '0', credit: net < 0n ? plainAmount(-net) : '0' } })
        const meta = new Map(rows.map(w => [w.code, { kind: w.kind, normal: w.normal }]))
        setBasis(basisOf([...rows, ...extraLines], code => meta.get(code) ?? kindOf(code)))
      })
    }
    return () => { live = false }
  }, [spec, company, accounts.length, extraKey]) // eslint-disable-line react-hooks/exhaustive-deps
  return basis
}

export function ReportAnswerForm({ assignment, itemNo, spec, accounts, company, answer, setAnswer, readOnly, detail, canSeeKey, sharedTrial, extra, chain = {} }: {
  assignment: string; itemNo: number; spec: ReportSpec; accounts: Account[]; company: string | null
  answer: ReportAnswer; setAnswer: (a: ReportAnswer) => void; readOnly: boolean; detail: ReportDetail | null; canSeeKey: boolean
  sharedTrial?: boolean
  extra?: KeyLine[]
  chain?: Chain
}) {
  const db = supabase!
  const t = useT()
  const money = useMoney()
  const [key, setKey] = useState<{ rows: ReportRow[]; totals: Record<string, string> } | null>(null)
  const loaded = useTrial(sharedTrial ? null : spec, company, accounts)
  const trial = loaded.trial
  const [ownError, setError] = useState('')
  const error = ownError || loaded.error
  // Laba rugi, perubahan modal, neraca: jumlah akun dan total terisi otomatis dari neraca saldo.
  const basis = useBasis(autoReport(spec.type) && !readOnly ? spec : null, company, accounts, extra)
  const filling = !!basis && !readOnly
  useEffect(() => {
    if (!filling) return
    const next = fillReport(spec.type, answer, basis!, chain)
    if (!sameAnswer(answer, next)) setAnswer(next)
  }) // eslint-disable-line react-hooks/exhaustive-deps
  const nameOf = (code: string) => { const a = accounts.find(x => x.code === code); return a ? t(a.name, a.name_en) : '' }
  const postable = accounts.filter(a => !a.is_header && a.is_active !== false)
  const update = (index: number, patch: Partial<ReportRow>) => setAnswer({ ...answer, rows: answer.rows.map((r, i) => i === index ? { ...r, ...patch } : r) })
  const add = (section: string) => setAnswer({ ...answer, rows: [...answer.rows, { section, account_code: '', amount: '' }] })
  const remove = (index: number) => setAnswer({ ...answer, rows: answer.rows.filter((_, i) => i !== index) })
  const status = (s: string | undefined) => s && rowStatus[s] ? <span className={rowStatus[s][0]}>{t(rowStatus[s][1], rowStatus[s][2])}</span> : null
  const worksheet = spec.type === 'worksheet'
  const rowEditor = (row: ReportRow, index: number) => <div className="journal-line report-line" key={index}>
    <select aria-label={t('Akun', 'Account')} disabled={readOnly} value={row.account_code} onChange={e => update(index, { account_code: e.target.value })}>
      <option value="">{t('Pilih akun', 'Choose account')}</option>
      {row.account_code && !postable.some(a => a.code === row.account_code) && <option value={row.account_code}>{row.account_code}</option>}
      {postable.map(a => <option key={a.code} value={a.code}>{a.code} · {t(a.name, a.name_en)}</option>)}
    </select>
    {worksheet && <select aria-label={t('Kolom', 'Column')} disabled={readOnly} value={row.section} onChange={e => update(index, { section: e.target.value })}>
      {sections.worksheet.map(s => <option key={s} value={s}>{t(...sectionNames[s])}</option>)}</select>}
    <AmountInput calculator={!filling} aria-label={t('Jumlah', 'Amount')} signed readOnly={readOnly || filling} value={row.amount} placeholder="0" onChange={v => update(index, { amount: v })}/>
    {!readOnly && <button type="button" className="icon-button" aria-label={t('Hapus baris', 'Remove line')} onClick={() => remove(index)}><Trash2 size={17}/></button>}
    {detail && status(detail.rows[index])}
  </div>
  // Perusahaan jasa tidak punya akun HPP: bagian Harga pokok penjualan tidak ditampilkan (kecuali sudah ada isinya).
  const noCogs = accounts.length > 0 && !accounts.some(a => a.kind === 'cost_of_sales')
  const groups = worksheet ? [null] : sections[spec.type].filter(g => !(g === 'cost_of_sales' && noCogs && !answer.rows.some(r => r.section === g)))
  // Neraca saldo: jumlah debit dan kredit dihitung otomatis dari baris yang diisi.
  // Neraca: total aset, total kewajiban, dan total pasiva (kewajiban + modal akhir) juga dihitung otomatis.
  const sumOf = (section: string) => answer.rows.filter(r => r.section === section).reduce((sum, r) => sum + safeCents(r.amount), 0n)
  const autoTotals: Record<string, string> | null = spec.type === 'trial' ? {
    total_debit: plainAmount(sumOf('tb_d')),
    total_credit: plainAmount(sumOf('tb_k')),
  } : spec.type === 'balance' && !filling ? {
    total_assets: plainAmount(sumOf('asset')),
    total_liabilities: plainAmount(sumOf('liability')),
    total_liabilities_equity: plainAmount(sumOf('liability') + safeCents(answer.totals.ending_equity ?? '')),
  } : null
  useEffect(() => {
    if (!autoTotals || readOnly) return
    if (Object.entries(autoTotals).some(([k, v]) => answer.totals[k] !== v))
      setAnswer({ ...answer, totals: { ...answer.totals, ...autoTotals } })
  }) // eslint-disable-line react-hooks/exhaustive-deps
  const filled = (_k: string) => filling
  const isAuto = (k: string) => (!!autoTotals && k in autoTotals) || filled(k)
  const pickable = spec.type === 'equity' && (filling || !!answer.picks) && ((k0: string) => k0 === 'opening' || k0 === 'drawing')
  const totalField = (k: string) => <label className="field" key={k}><span>{t(...totalNames[k])}</span>
    {pickable && pickable(k) && <select aria-label={t('Akun', 'Account')} disabled={readOnly} value={answer.picks?.[k] ?? ''}
      onChange={e => setAnswer({ ...answer, picks: { ...answer.picks, [k]: e.target.value } })}>
      <option value="">{t('Pilih akun', 'Choose account')}</option>
      {answer.picks?.[k] && !postable.some(a => a.code === answer.picks![k]) && <option value={answer.picks[k]}>{answer.picks[k]}</option>}
      {postable.map(a => <option key={a.code} value={a.code}>{a.code} · {t(a.name, a.name_en)}</option>)}
    </select>}
    <AmountInput calculator={!isAuto(k)} signed readOnly={readOnly || isAuto(k)} value={(!readOnly && autoTotals && k in autoTotals ? autoTotals[k] : answer.totals[k]) ?? ''} placeholder="0"
      onChange={v => setAnswer({ ...answer, totals: { ...answer.totals, [k]: v } })}/>
    {detail && status(detail.totals[k])}</label>
  const groupBox = (group: string | null) => {
    const list = answer.rows.map((r, i) => [r, i] as const).filter(([r]) => group === null || r.section === group)
    return <fieldset className="report-group" key={group ?? 'all'}>
      <legend>{group ? t(...sectionNames[group]) : t('Akun dan kolom tujuan', 'Accounts and destination column')}</legend>
      {list.map(([r, i]) => rowEditor(r, i))}
      {!readOnly && <button type="button" className="secondary" disabled={answer.rows.length >= 150} onClick={() => add(group ?? 'nr_d')}>
        <Plus size={16}/>{t('Tambah akun', 'Add account')}</button>}
    </fieldset>
  }
  const balanced = autoTotals ? (spec.type === 'trial'
    ? autoTotals.total_debit === autoTotals.total_credit : autoTotals.total_assets === autoTotals.total_liabilities_equity)
    : answer.totals.total_assets === answer.totals.total_liabilities_equity
  return <div className="stack report-answer">
    {error && <Notice error>{error}</Notice>}
    {sharedTrial && <p className="muted">{t('Susun dari neraca saldo di atas.', 'Prepare it from the trial balance above.')}</p>}
    {!sharedTrial && spec.source === 'key' && <p className="muted">{t('Neraca saldo (setelah penyesuaian) dari guru:', 'Adjusted trial balance given by the teacher:')}</p>}
    {!sharedTrial && spec.source === 'student' && spec.show_trial && <p className="muted">{t(`Neraca saldo setelah penyesuaian perusahaan latihan Anda, periode ${spec.from} s.d. ${spec.to}:`,
      `Adjusted trial balance of your practice company, ${spec.from} to ${spec.to}:`)}</p>}
    {spec.source === 'student' && !spec.show_trial && spec.type === 'trial' && <p className="muted">{t(`Susun dari Buku besar Anda sendiri (periode ${spec.from} s.d. ${spec.to}). Jurnal penyesuaian tidak ikut dihitung di neraca saldo.`,
      `Prepare it from your own General ledger (${spec.from} to ${spec.to}). Adjusting entries are not included in the trial balance.`)}</p>}
    {spec.source === 'student' && !spec.show_trial && spec.type !== 'trial' && <p className="muted">{t(`Gunakan jurnal Anda sendiri (periode ${spec.from} s.d. ${spec.to}) untuk menyusun laporan ini.`,
      `Use your own journals (${spec.from} to ${spec.to}) to prepare this statement.`)}</p>}
    {trial && <details open={!readOnly}><summary>{t('Neraca saldo', 'Trial balance')}</summary><TrialBalance rows={trial}/></details>}
    <p className="muted">{filling ? t(...autoHints[spec.type]!) : t(...hints[spec.type])}</p>
    {filling && spec.type === 'equity' && chain.net_income !== undefined && <p className="muted">{chain.net_income === null
      ? t('Laba (rugi) bersih diambil dari laporan laba rugi yang Anda susun. Susun laporan laba rugi dulu.', 'Net income comes from your income statement. Complete the income statement first.')
      : t('Laba (rugi) bersih diambil dari laporan laba rugi yang Anda susun.', 'Net income comes from your income statement.')}</p>}
    {filling && spec.type === 'balance' && chain.ending !== undefined && <p className="muted">{chain.ending === null
      ? t('Modal akhir diambil dari laporan perubahan modal yang Anda susun. Susun laporan perubahan modal dulu.', 'Closing capital comes from your statement of changes in equity. Complete it first.')
      : t('Modal akhir diambil dari laporan perubahan modal yang Anda susun.', 'Closing capital comes from your statement of changes in equity.')}</p>}
    {spec.type === 'balance'
      ? <div className="balance-form">
          <div className="balance-side">
            <h4>{t('Aktiva', 'Assets')}</h4>
            {groupBox('asset')}
            <div className="balance-total">{totalField('total_assets')}</div>
          </div>
          <div className="balance-side">
            <h4>{t('Pasiva', 'Liabilities and equity')}</h4>
            {groupBox('liability')}
            <div className="fields report-totals">{totalField('total_liabilities')}{totalField('ending_equity')}</div>
            <div className="balance-total">{totalField('total_liabilities_equity')}</div>
          </div>
        </div>
      : <>{groups.map(group => groupBox(group))}
        <div className="fields report-totals">{reportTotals[spec.type].map(k => totalField(k))}</div></>}
    {filling && spec.type === 'balance' && <p className="muted">{t('Total terisi otomatis dari akun yang Anda pilih.', 'Totals fill in automatically from the accounts you pick.')}
      {' '}{balanced ? <span className="badge good">{t('Seimbang', 'Balanced')}</span> : <span className="badge warn">{t('Belum seimbang', 'Not balanced')}</span>}</p>}
    {autoTotals && !readOnly && <p className="muted">{spec.type === 'trial'
      ? t('Jumlah debit dan kredit terisi otomatis dari angka yang Anda tulis. Neraca saldo benar bila kedua jumlah sama.',
        'Debit and credit totals fill in automatically from your amounts. The trial balance is right when both totals match.')
      : t('Total aset dan total pasiva terisi otomatis dari angka yang Anda tulis. Neraca benar bila keduanya sama.',
        'Total assets and total liabilities and equity fill in automatically. The balance sheet balances when both match.')}
      {' '}{balanced
        ? <span className="badge good">{t('Seimbang', 'Balanced')}</span> : <span className="badge warn">{t('Belum seimbang', 'Not balanced')}</span>}</p>}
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
        rows={reportTotals[spec.type].map(k => ({ key: k, cells: [t(...totalNames[k]), money(key.totals[k] ?? '0')] }))}/>
    </details>}
  </div>
}
