import { useContext, useEffect, useState } from 'react'
import { supabase, today, unwrap, type Trial } from './data'
import { cents, formatMoney } from './money'
import { Language, Notice, useT } from './ui'

type Target = 'accounts' | 'journal' | 'ledger' | 'trial' | 'income' | 'balance' | 'periods' | 'audit' | 'worksheet' | 'equity' | 'cashflow'
// Pintasan di Beranda; daftar lengkap ada di panel menu kiri.
const shortcuts: [string, string, Target][] = [
  ['Catat jurnal', 'Record journal entry', 'journal'], ['Buku besar', 'General ledger', 'ledger'], ['Neraca saldo', 'Trial balance', 'trial'],
  ['Laba rugi', 'Income statement', 'income'], ['Neraca', 'Balance sheet', 'balance'],
]
const isCash = (code: string) => code.startsWith('1-11') || code.startsWith('1-12') || code === '1100'
const isReceivable = (code: string) => code.startsWith('1-13') || code === '1200'
const isPayable = (code: string) => code.startsWith('2-11') || code === '2100'

export function CommandCentre({ company, onNavigate }: { company: string; onNavigate: (target: Target) => void }) {
  const db = supabase!
  const t = useT()
  const language = useContext(Language)
  const [balances, setBalances] = useState<Trial[] | null>(null)
  const [profit, setProfit] = useState<Trial[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    const now = today()
    void (async () => {
      try {
        const [b, p] = await Promise.all([
          db.rpc('kas_trial', { target: company, through_date: now, from_date: null }),
          db.rpc('kas_trial', { target: company, through_date: now, from_date: now.slice(0, 4) + '-01-01' }),
        ])
        if (live) { setBalances(unwrap(b) as Trial[]); setProfit(unwrap(p) as Trial[]) }
      } catch (error) { if (live) setError(error instanceof Error ? error.message : String(error)) }
    })()
    return () => { live = false }
  }, [company, db])
  const sum = (rows: Trial[], test: (row: Trial) => boolean) => rows.filter(test).reduce((total, row) => total + cents(row.net), 0n)
  const money = (value: bigint) => 'Rp' + formatMoney(value, language).replace(/[.,]00$/, '')
  const income = ['revenue', 'other_income']
  const costs = ['cost_of_sales', 'expense', 'other_expense']
  const insights: [string, string, bigint][] = balances ? [
    ['Kas dan bank', 'Cash & bank', sum(balances, row => row.kind === 'asset' && isCash(row.code))],
    ['Piutang usaha', 'Accounts receivable', sum(balances, row => row.kind === 'asset' && isReceivable(row.code))],
    ['Utang usaha', 'Accounts payable', -sum(balances, row => row.kind === 'liability' && isPayable(row.code))],
    [`Laba bersih ${today().slice(0, 4)}`, `Net profit ${today().slice(0, 4)}`,
      -sum(profit, row => income.includes(row.kind)) - sum(profit, row => costs.includes(row.kind))],
  ] : []
  return <section className="insights" aria-label={t('Ringkasan perusahaan latihan', 'Practice company summary')}>
    <div className="insights-head"><h2>{t('Ringkasan perusahaan latihan', 'Practice company summary')}</h2>
      <div className="shortcuts">{shortcuts.map(([id, en, target]) => <button key={en} className="chip" onClick={() => onNavigate(target)}>{t(id, en)}</button>)}</div></div>
    {error ? <Notice error>{error}</Notice> : !balances ? <p role="status">{t('Memuat…', 'Loading…')}</p>
      : <div className="insight-grid">{insights.map(([id, en, value]) => <div key={en}><span>{t(id, en)}</span>
        <strong className={value < 0n ? 'negative' : undefined}>{money(value)}</strong></div>)}</div>}
  </section>
}
