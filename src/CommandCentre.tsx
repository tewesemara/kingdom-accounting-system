import { useContext, useEffect, useState } from 'react'
import { BarChart3, BookOpen, Boxes, Factory, Landmark, Receipt, FileChartColumn, Wrench, type LucideIcon } from 'lucide-react'
import { supabase, today, unwrap, type Trial } from './data'
import { cents, formatMoney } from './money'
import { Language, Notice, useT } from './ui'

type Target = 'accounts' | 'journal' | 'ledger' | 'trial' | 'income' | 'balance' | 'periods' | 'audit' | 'worksheet' | 'equity' | 'cashflow'
type Centre = { icon: LucideIcon; id: string; en: string; items: [string, string, Target?][]; version?: string }
// Modul mengikuti rencana rilis Blueprint KAS Education (Tahap 3-5).
const centres: Centre[] = [
  { icon: BookOpen, id: 'Akun dan jurnal', en: 'Accounts and journals', items: [['Daftar akun', 'Accounts list', 'accounts'], ['Catat jurnal', 'Record journal entry', 'journal'],
    ['Buku besar', 'General ledger', 'ledger'], ['Neraca saldo', 'Trial balance', 'trial']] },
  { icon: BarChart3, id: 'Laporan keuangan', en: 'Financial statements', items: [['Laba rugi', 'Income statement', 'income'], ['Perubahan ekuitas', 'Changes in equity', 'equity'],
    ['Neraca', 'Balance sheet', 'balance'], ['Arus kas', 'Cash flow', 'cashflow']] },
  { icon: Wrench, id: 'Pengaturan', en: 'Settings', items: [['Periode dan penguncian', 'Periods and locking', 'periods'], ['Jejak audit', 'Audit trail', 'audit']] },
  { icon: FileChartColumn, id: 'Kertas kerja', en: 'Worksheet', items: [['Neraca lajur (kertas kerja)', 'Worksheet', 'worksheet'], ['Neraca saldo', 'Trial balance', 'trial']] },
  { icon: Receipt, id: 'Perusahaan dagang', en: 'Trading company', version: 'Tahap 4', items: [['Jurnal khusus', 'Special journals'], ['Buku pembantu piutang/utang', 'Receivable/payable ledgers']] },
  { icon: Boxes, id: 'Persediaan', en: 'Inventory', version: 'Tahap 4', items: [['Kartu persediaan', 'Inventory cards'], ['FIFO / rata-rata', 'FIFO / average'], ['HPP', 'Cost of goods sold']] },
  { icon: Landmark, id: 'Kas dan bank', en: 'Cash and bank', version: 'Tahap 4', items: [['Kas kecil', 'Petty cash'], ['Rekonsiliasi bank', 'Bank reconciliation']] },
  { icon: Factory, id: 'Manufaktur dan pajak', en: 'Manufacturing and tax', version: 'Tahap 5', items: [['Harga pokok pesanan/proses', 'Job order/process costing'], ['PPh dan PPN', 'Income tax and VAT']] },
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
  return <div className="stack">
    <section className="insights" aria-label={t('Ringkasan perusahaan latihan', 'Practice company summary')}>
      <h2>{t('Ringkasan perusahaan latihan', 'Practice company summary')}</h2>
      {error ? <Notice error>{error}</Notice> : !balances ? <p role="status">{t('Memuat…', 'Loading…')}</p>
        : <div className="insight-grid">{insights.map(([id, en, value]) => <div key={en}><span>{t(id, en)}</span>
          <strong className={value < 0n ? 'negative' : undefined}>{money(value)}</strong></div>)}</div>}
    </section>
    <section aria-label={t('Modul', 'Modules')} className="centres">
      {centres.map(centre => {
        const Icon = centre.icon
        return <article key={centre.en} className={centre.version ? 'centre soon' : 'centre'}>
          <header><Icon size={20} aria-hidden="true"/><h3>{t(centre.id, centre.en)}</h3>{centre.version && <span className="badge">{centre.version}</span>}</header>
          <ul>{centre.items.map(([id, en, target]) => <li key={en}>{target
            ? <button className="link-button" onClick={() => onNavigate(target)}>{t(id, en)}</button>
            : <span>{t(id, en)}</span>}</li>)}</ul>
        </article>
      })}
    </section>
  </div>
}
