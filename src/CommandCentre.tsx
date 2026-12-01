import { useContext, useEffect, useState } from 'react'
import { BarChart3, BookOpen, Boxes, Factory, Landmark, Receipt, ShoppingCart, Users, Wallet, Wrench, type LucideIcon } from 'lucide-react'
import { supabase, today, unwrap, type Trial } from './data'
import { cents, formatMoney } from './money'
import { Language, Notice, useT } from './ui'

type Target = 'accounts' | 'journal' | 'ledger' | 'trial' | 'income' | 'balance' | 'periods' | 'audit' | 'setup' | 'members'
type Centre = { icon: LucideIcon; id: string; en: string; items: [string, string, Target?][]; version?: string }
const centres: Centre[] = [
  { icon: BookOpen, id: 'Accounts', en: 'Accounts', items: [['Daftar akun', 'Accounts list', 'accounts'], ['Catat jurnal', 'Record journal entry', 'journal'],
    ['Buku besar', 'General ledger', 'ledger'], ['Neraca saldo', 'Trial balance', 'trial']] },
  { icon: Landmark, id: 'Banking', en: 'Banking', version: 'V0.4', items: [['Spend Money', 'Spend Money'], ['Receive Money', 'Receive Money'], ['Rekonsiliasi bank', 'Bank reconciliation']] },
  { icon: Receipt, id: 'Sales', en: 'Sales', version: 'V0.5', items: [['Quotation dan order', 'Quotes and orders'], ['Faktur penjualan', 'Sales invoices'], ['Piutang', 'Receivables']] },
  { icon: ShoppingCart, id: 'Purchases', en: 'Purchases', version: 'V0.5', items: [['Order pembelian', 'Purchase orders'], ['Faktur pembelian', 'Purchase bills'], ['Utang', 'Payables']] },
  { icon: Boxes, id: 'Inventory', en: 'Inventory', version: 'V0.6', items: [['Daftar item', 'Items list'], ['Penyesuaian stok', 'Stock adjustments'], ['FIFO / average', 'FIFO / average cost']] },
  { icon: Users, id: 'Card File', en: 'Card File', version: 'V0.4', items: [['Pelanggan', 'Customers'], ['Pemasok', 'Suppliers'], ['Karyawan', 'Employees']] },
  { icon: Wallet, id: 'Payroll', en: 'Payroll', version: 'V1.1', items: [['Proses gaji', 'Process payroll'], ['Slip gaji', 'Pay slips']] },
  { icon: Factory, id: 'Manufacturing', en: 'Manufacturing', version: 'V1.2', items: [['BOM', 'Bill of materials'], ['Produksi', 'Production']] },
  { icon: BarChart3, id: 'Reports', en: 'Reports', items: [['Laba rugi', 'Income statement', 'income'], ['Neraca', 'Balance sheet', 'balance'], ['Neraca saldo', 'Trial balance', 'trial']] },
  { icon: Wrench, id: 'Settings & Utilities', en: 'Settings & Utilities', items: [['Company Setup Assistant', 'Company Setup Assistant', 'setup'],
    ['Pengguna dan hak akses', 'Users and permissions', 'members'], ['Periode dan penguncian', 'Periods and locking', 'periods'], ['Jejak audit', 'Audit trail', 'audit']] },
]
const isCash = (code: string) => code.startsWith('1-11') || code.startsWith('1-12') || code === '1100'
const isReceivable = (code: string) => code.startsWith('1-13') || code === '1200'
const isPayable = (code: string) => code.startsWith('2-11') || code === '2100'

export function CommandCentre({ company, education, onNavigate }: { company: string; education: boolean; onNavigate: (target: Target) => void }) {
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
    <section className="insights" aria-label="Business Insights">
      <h2>Business Insights</h2>
      {error ? <Notice error>{error}</Notice> : !balances ? <p role="status">{t('Memuat…', 'Loading…')}</p>
        : <div className="insight-grid">{insights.map(([id, en, value]) => <div key={en}><span>{t(id, en)}</span>
          <strong className={value < 0n ? 'negative' : undefined}>{money(value)}</strong></div>)}</div>}
    </section>
    <section aria-label="Command Centres" className="centres">
      {centres.filter(centre => !education || !['Payroll', 'Manufacturing'].includes(centre.en)).map(centre => {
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
