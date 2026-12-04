import { useContext, useEffect, useState, type ReactNode } from 'react'
import { supabase, today, unwrap } from './data'
import { cents, formatMoney } from './money'
import { Field, Language, Notice, useT } from './ui'

// Laporan siklus akuntansi perusahaan jasa (Tahap 3): kertas kerja, perubahan ekuitas, arus kas metode langsung.
export type CycleSection = 'worksheet' | 'equity' | 'cashflow'
type WorksheetRow = { code: string; name: string; name_en: string; kind: string; normal_balance: string; unadjusted: string; adj_debit: string; adj_credit: string }
type PeriodRow = { code: string; name: string; name_en: string; kind: string; normal_balance: string; opening: string; movement: string; closing: string }
type FlowRow = { code: string; name: string; name_en: string; kind: string; amount: string }
const incomeKinds = ['revenue', 'cost_of_sales', 'expense', 'other_income', 'other_expense']
const isCash = (code: string) => code.startsWith('1-11') || code.startsWith('1-12')
const sum = (values: bigint[]) => values.reduce((total, value) => total + value, 0n)
const side = (net: bigint): [bigint, bigint] => net >= 0n ? [net, 0n] : [0n, -net]

export function CycleReports({ company, section }: { company: string; section: CycleSection }) {
  const db = supabase!
  const t = useT()
  const language = useContext(Language)
  const [from, setFrom] = useState(() => today().slice(0, 4) + '-01-01')
  const [through, setThrough] = useState(today)
  const [sheet, setSheet] = useState<WorksheetRow[]>([])
  const [lines, setLines] = useState<PeriodRow[]>([])
  const [flows, setFlows] = useState<FlowRow[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const valid = Boolean(from && through && from <= through)
  const money = (value: bigint) => value === 0n ? '' : formatMoney(value, language)
  const amount = (value: bigint) => formatMoney(value, language)
  useEffect(() => {
    if (!valid) return
    let live = true
    setLoading(true); setError('')
    void (async () => {
      try {
        if (section === 'worksheet') {
          const data = unwrap(await db.rpc('kas_worksheet', { target: company, through_date: through, from_date: from })) as WorksheetRow[]
          if (live) setSheet(data)
        } else {
          const [period, cash] = await Promise.all([
            db.rpc('kas_period_lines', { target: company, from_date: from, through_date: through }),
            section === 'cashflow' ? db.rpc('kas_cash_flow', { target: company, from_date: from, through_date: through }) : Promise.resolve({ data: [], error: null }),
          ])
          if (live) { setLines(unwrap(period) as PeriodRow[]); setFlows(unwrap(cash) as FlowRow[]) }
        }
      } catch (e) { if (live) setError(e instanceof Error ? e.message : String(e)) }
      finally { if (live) setLoading(false) }
    })()
    return () => { live = false }
  }, [db, company, section, from, through, valid])

  const filters = <div className="fields">
    <Field label={t('Dari tanggal', 'Start date')}><input type="date" value={from} onChange={e => setFrom(e.target.value)}/></Field>
    <Field label={t('Sampai tanggal', 'Through date')}><input type="date" value={through} onChange={e => setThrough(e.target.value)}/></Field>
  </div>
  const name = (row: { name: string; name_en: string }) => t(row.name, row.name_en)

  let body: ReactNode = null
  if (section === 'worksheet') {
    const used = sheet.filter(r => cents(r.unadjusted) !== 0n || cents(r.adj_debit) !== 0n || cents(r.adj_credit) !== 0n)
    const computed = used.map(r => {
      const base = cents(r.unadjusted), ad = cents(r.adj_debit), ac = cents(r.adj_credit)
      const adjusted = base + ad - ac
      const income = incomeKinds.includes(r.kind)
      return { r, tb: side(base), adj: [ad, ac] as [bigint, bigint], adjusted: side(adjusted),
        lr: income ? side(adjusted) : [0n, 0n] as [bigint, bigint], bs: income ? [0n, 0n] as [bigint, bigint] : side(adjusted) }
    })
    const total = (pick: (c: typeof computed[number]) => bigint) => sum(computed.map(pick))
    const lrD = total(c => c.lr[0]), lrK = total(c => c.lr[1]), bsD = total(c => c.bs[0]), bsK = total(c => c.bs[1])
    const profit = lrK - lrD
    const columns = (pair: [bigint, bigint]) => [money(pair[0]), money(pair[1])]
    body = <>
      <div className="table-scroll worksheet" tabIndex={0} role="region" aria-label={t('Kertas kerja', 'Worksheet')}><table>
        <thead>
          <tr><th rowSpan={2}>{t('Kode', 'Code')}</th><th rowSpan={2}>{t('Nama akun', 'Account')}</th>
            <th colSpan={2}>{t('Neraca saldo', 'Trial balance')}</th><th colSpan={2}>{t('Penyesuaian', 'Adjustments')}</th>
            <th colSpan={2}>{t('NS disesuaikan', 'Adjusted TB')}</th><th colSpan={2}>{t('Laba rugi', 'Income statement')}</th><th colSpan={2}>{t('Neraca', 'Balance sheet')}</th></tr>
          <tr>{Array.from({ length: 10 }, (_, i) => <th key={i} className="num">{i % 2 ? 'K' : 'D'}</th>)}</tr>
        </thead>
        <tbody>
          {computed.map(c => <tr key={c.r.code}><td>{c.r.code}</td><td>{name(c.r)}</td>
            {[...columns(c.tb), ...columns(c.adj), ...columns(c.adjusted), ...columns(c.lr), ...columns(c.bs)].map((v, i) => <td key={i} className="num">{v}</td>)}</tr>)}
          <tr className="total"><td></td><td>{t('Jumlah', 'Total')}</td>
            {[total(c => c.tb[0]), total(c => c.tb[1]), total(c => c.adj[0]), total(c => c.adj[1]), total(c => c.adjusted[0]), total(c => c.adjusted[1]), lrD, lrK, bsD, bsK]
              .map((v, i) => <td key={i} className="num">{amount(v)}</td>)}</tr>
          <tr><td></td><td>{profit >= 0n ? t('Laba bersih', 'Net profit') : t('Rugi bersih', 'Net loss')}</td>
            <td colSpan={6}></td>
            <td className="num">{profit >= 0n ? amount(profit) : ''}</td><td className="num">{profit < 0n ? amount(-profit) : ''}</td>
            <td className="num">{profit < 0n ? amount(-profit) : ''}</td><td className="num">{profit >= 0n ? amount(profit) : ''}</td></tr>
          <tr className="grand"><td></td><td>{t('Seimbang', 'Balanced')}</td><td colSpan={6}></td>
            <td className="num">{amount(lrD + (profit >= 0n ? profit : 0n))}</td><td className="num">{amount(lrK + (profit < 0n ? -profit : 0n))}</td>
            <td className="num">{amount(bsD + (profit < 0n ? -profit : 0n))}</td><td className="num">{amount(bsK + (profit >= 0n ? profit : 0n))}</td></tr>
        </tbody>
      </table></div>
      <p className="muted">{t('Neraca saldo = semua jurnal kecuali penyesuaian dan penutup. Kolom laba rugi dan neraca harus seimbang setelah laba/rugi bersih ditambahkan.',
        'Trial balance = all entries except adjusting and closing. The income statement and balance sheet columns balance once the net profit/loss is added.')}</p>
    </>
  } else if (section === 'equity') {
    const equity = lines.filter(r => r.kind === 'equity')
    const opening = -sum(equity.map(r => cents(r.opening))) - sum(lines.filter(r => incomeKinds.includes(r.kind)).map(r => cents(r.opening)))
    const invest = -sum(equity.filter(r => r.normal_balance === 'credit').map(r => cents(r.movement)))
    const profit = -sum(lines.filter(r => incomeKinds.includes(r.kind)).map(r => cents(r.movement)))
    const drawings = sum(equity.filter(r => r.normal_balance === 'debit').map(r => cents(r.movement)))
    const ending = opening + invest + profit - drawings
    body = <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Perubahan ekuitas', 'Changes in equity')}><table className="statement">
      <thead><tr><th>{t('Pos laporan', 'Statement item')}</th><th className="num">{t('Jumlah', 'Amount')}</th></tr></thead>
      <tbody>
        <tr><td>{t(`Modal awal (${from})`, `Opening equity (${from})`)}</td><td className="num">{amount(opening)}</td></tr>
        <tr><td>{t('Setoran modal selama periode', 'Owner investments during the period')}</td><td className="num">{amount(invest)}</td></tr>
        <tr><td>{profit >= 0n ? t('Laba bersih periode', 'Net profit for the period') : t('Rugi bersih periode', 'Net loss for the period')}</td><td className="num">{amount(profit)}</td></tr>
        <tr><td>{t('Prive (pengambilan pribadi)', 'Owner drawings')}</td><td className="num">({amount(drawings)})</td></tr>
        <tr className="grand"><td>{t(`Modal akhir (${through})`, `Closing equity (${through})`)}</td><td className="num">{amount(ending)}</td></tr>
      </tbody></table></div>
  } else {
    const groups: [string, string, (r: FlowRow) => boolean][] = [
      ['Arus kas dari aktivitas operasi', 'Cash flows from operating activities', r => !(r.code.startsWith('1-2') || r.kind === 'equity' || r.code.startsWith('2-2'))],
      ['Arus kas dari aktivitas investasi', 'Cash flows from investing activities', r => r.code.startsWith('1-2')],
      ['Arus kas dari aktivitas pendanaan', 'Cash flows from financing activities', r => r.kind === 'equity' || r.code.startsWith('2-2')],
    ]
    const net = sum(flows.map(r => cents(r.amount)))
    const closingCash = sum(lines.filter(r => isCash(r.code)).map(r => cents(r.opening) + cents(r.movement) + cents(r.closing)))
    const label = (r: FlowRow) => {
      const value = cents(r.amount)
      if (r.kind === 'revenue' || r.kind === 'other_income' || r.code.startsWith('1-13')) return t('Penerimaan dari pelanggan — ', 'Receipts from customers — ') + name(r)
      return (value >= 0n ? t('Penerimaan — ', 'Receipts — ') : t('Pembayaran — ', 'Payments — ')) + name(r)
    }
    body = <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Arus kas', 'Cash flow')}><table className="statement">
      <thead><tr><th>{t('Pos laporan', 'Statement item')}</th><th className="num">{t('Jumlah', 'Amount')}</th></tr></thead>
      <tbody>
        {groups.map(([id, en, test]) => {
          const rows = flows.filter(test)
          return [<tr key={en} className="group"><td>{t(id, en)}</td><td></td></tr>,
            ...rows.map(r => <tr key={r.code}><td className="indent">{label(r)}</td><td className="num">{amount(cents(r.amount))}</td></tr>),
            <tr key={en + 'total'} className="total"><td>{t('Arus kas bersih', 'Net cash flow')}</td><td className="num">{amount(sum(rows.map(r => cents(r.amount))))}</td></tr>]
        })}
        <tr className="grand"><td>{t('Kenaikan (penurunan) bersih kas', 'Net increase (decrease) in cash')}</td><td className="num">{amount(net)}</td></tr>
        <tr><td>{t(`Saldo kas awal (${from})`, `Opening cash (${from})`)}</td><td className="num">{amount(closingCash - net)}</td></tr>
        <tr className="grand"><td>{t(`Saldo kas akhir (${through})`, `Closing cash (${through})`)}</td><td className="num">{amount(closingCash)}</td></tr>
      </tbody></table></div>
  }
  return <section className="panel stack">
    {filters}
    {!valid && <Notice error>{t('Pilih rentang tanggal yang valid.', 'Choose a valid date range.')}</Notice>}
    {error && <Notice error>{error}</Notice>}
    {loading && valid ? <p role="status">{t('Memuat…', 'Loading…')}</p> : !error && valid && body}
    {section === 'cashflow' && <p className="muted">{t('Metode langsung: setiap jurnal yang menyentuh Kas atau Bank (1-11xx, 1-12xx) dibebankan ke akun lawannya. Aset tetap (1-2xxx) = investasi; ekuitas dan utang jangka panjang (2-2xxx) = pendanaan; lainnya = operasi. Saldo awal dan jurnal penutup tidak dihitung.',
      'Direct method: every entry touching Cash or Bank (1-11xx, 1-12xx) is attributed to its counter accounts. Fixed assets (1-2xxx) = investing; equity and long-term debt (2-2xxx) = financing; the rest = operating. Opening balances and closing entries are excluded.')}</p>}
  </section>
}
