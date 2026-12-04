import { useContext, useEffect, useState } from 'react'
import { supabase, today, unwrap } from './data'
import { cents, formatMoney } from './money'
import { DataTable, Field, Language, Notice, errorText, useT } from './ui'

// Tahap 5b: laporan keuangan instansi pemerintah (SAP berbasis akrual, PP 71/2010):
// Laporan Realisasi Anggaran, Laporan Operasional, Laporan Perubahan Ekuitas, Neraca; input anggaran.
type PeriodLine = { code: string; name: string; name_en: string; kind: string; normal_balance: string; opening: string; movement: string; closing: string }
type Budget = { account_code: string; amount: string }
const amountPattern = /^[0-9]{1,18}([.,][0-9]{1,2})?$/

export function Government({ company, template, canPost }: { company: string; template: string; canPost: boolean }) {
  const db = supabase!
  const t = useT()
  const language = useContext(Language)
  const money = (x: bigint) => formatMoney(x, language)
  const [year, setYear] = useState(Number(today().slice(0, 4)))
  const [tab, setTab] = useState<'lra' | 'lo' | 'lpe' | 'neraca' | 'guide'>('lra')
  const [lines, setLines] = useState<PeriodLine[]>([])
  const [budgets, setBudgets] = useState<Budget[]>([])
  const [edit, setEdit] = useState<Record<string, string>>({})
  const [version, setVersion] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [period, budget] = await Promise.all([
          db.rpc('kas_period_lines', { target: company, from_date: `${year}-01-01`, through_date: `${year}-12-31` }),
          db.from('government_budgets').select('account_code,amount::text').eq('company_id', company).eq('year', year),
        ])
        if (!live) return
        setLines(unwrap(period) as PeriodLine[]); setBudgets(unwrap(budget) as Budget[]); setEdit({}); setError('')
      } catch (e) { if (live) setError(e instanceof Error ? e.message : String(e)) }
    })()
    return () => { live = false }
  }, [db, company, year, version])
  if (template !== 'government') return <section className="panel"><Notice>{t('Laporan ini untuk ruang praktik dengan template Instansi pemerintah. Buat perusahaan baru dan pilih daftar akun "Instansi pemerintah (SAP)".',
    'These reports are for practice workspaces using the Government template. Create a new company and choose the "Government entity (SAP)" accounts list.')}</Notice></section>
  const name = (l: PeriodLine) => t(l.name, l.name_en)
  // kas_period_lines: opening = saldo sebelum periode, movement = mutasi periode (tanpa penutup), closing = mutasi jurnal penutup.
  const end = (l: PeriodLine) => cents(l.opening) + cents(l.movement) + cents(l.closing)
  const of = (kind: string) => lines.filter(l => l.kind === kind && (cents(l.movement) !== 0n || end(l) !== 0n || budgets.some(b => b.account_code === l.code)))
  // Realisasi tahun berjalan: mutasi selain jurnal penutup; saldo normal kredit dibalik tandanya.
  const realised = (l: PeriodLine) => l.normal_balance === 'credit' ? -cents(l.movement) : cents(l.movement)
  const balance = (l: PeriodLine) => l.normal_balance === 'credit' ? -end(l) : end(l)
  const budgetOf = (code: string) => cents(budgets.find(b => b.account_code === code)?.amount ?? '0')
  const pct = (real: bigint, budget: bigint) => budget ? `${(Number(real * 10000n / budget) / 100).toLocaleString(language === 'id' ? 'id-ID' : 'en-US', { maximumFractionDigits: 2 })}%` : '—'
  const lraRows = (kind: string) => of(kind).map(l => {
    const b = budgetOf(l.code), r = realised(l)
    return { key: l.code, cells: [`${l.code} ${name(l)}`,
      canPost ? <input className="num" inputMode="decimal" aria-label={t('Anggaran', 'Budget') + ' ' + l.code} value={edit[l.code] ?? (b ? (Number(b) / 100).toString() : '')}
        onChange={e => setEdit(x => ({ ...x, [l.code]: e.target.value }))} placeholder="0"/> : money(b),
      money(r), money(b - r), pct(r, b)] }
  })
  const sum = (kind: string, f: (l: PeriodLine) => bigint) => of(kind).reduce((s, l) => s + f(l), 0n)
  const revBudget = of('lra_revenue').reduce((s, l) => s + budgetOf(l.code), 0n), revReal = sum('lra_revenue', realised)
  const expBudget = of('lra_expense').reduce((s, l) => s + budgetOf(l.code), 0n), expReal = sum('lra_expense', realised)
  const loRevenue = sum('revenue', realised), loExpense = sum('expense', realised)
  const surplus = loRevenue - loExpense
  const equity = lines.filter(l => l.kind === 'equity')
  const equityOpening = -equity.reduce((x, l) => x + cents(l.opening), 0n)
  const otherEquity = -equity.reduce((x, l) => x + cents(l.movement), 0n)
  const equityEnd = equityOpening + surplus + otherEquity
  const assets = lines.filter(l => l.kind === 'asset' && end(l) !== 0n), liabilities = lines.filter(l => l.kind === 'liability' && end(l) !== 0n)
  const totalAssets = assets.reduce((x, l) => x + end(l), 0n), totalLiabilities = liabilities.reduce((x, l) => x + balance(l), 0n)
  const saveBudgets = async () => {
    setError('')
    try {
      for (const [code, value] of Object.entries(edit)) {
        const v = (value || '0').trim()
        if (!amountPattern.test(v)) throw new Error(t(`Anggaran ${code} tidak valid.`, `Budget for ${code} is invalid.`))
        unwrap(await db.rpc('kas_budget_set', { target: company, budget_year: year, account: code, value: v.replace(',', '.') }))
      }
      setVersion(x => x + 1)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }
  const allLra = (kind: string) => lines.filter(l => l.kind === kind && l.normal_balance)
  return <section className="panel stack">
    <div className="actions spread">
      <div className="actions" role="tablist">
        {([['lra', 'Laporan Realisasi Anggaran', 'Budget Realisation'], ['lo', 'Laporan Operasional', 'Operational Report'],
          ['lpe', 'Perubahan Ekuitas', 'Changes in Equity'], ['neraca', 'Neraca', 'Balance Sheet'], ['guide', 'Panduan jurnal', 'Journal guide']] as const)
          .map(([key, id, en]) => <button key={key} className={tab === key ? 'primary' : 'secondary'} onClick={() => setTab(key)}>{t(id, en)}</button>)}
      </div>
      <Field label={t('Tahun anggaran', 'Budget year')}><input type="number" value={year} min={1900} max={9998} onChange={e => setYear(Number(e.target.value) || year)}/></Field>
    </div>
    {error && <Notice error>{errorText(t, error)}</Notice>}
    {tab === 'lra' && <div className="stack">
      <h2>{t(`Laporan Realisasi Anggaran tahun ${year}`, `Budget Realisation Report ${year}`)}</h2>
      <DataTable headers={[t('Uraian', 'Item'), t('Anggaran', 'Budget'), t('Realisasi', 'Actual'), t('Lebih/(kurang)', 'Over/(under)'), '%']} rows={[
        { key: 'h1', cells: [<strong>{t('PENDAPATAN', 'REVENUE')}</strong>, '', '', '', ''] },
        ...lraRows('lra_revenue').concat(canPost ? allLra('lra_revenue').filter(l => !of('lra_revenue').includes(l)).map(l => ({ key: l.code, cells: [`${l.code} ${name(l)}`,
          <input className="num" inputMode="decimal" aria-label={t('Anggaran', 'Budget') + ' ' + l.code} value={edit[l.code] ?? ''} onChange={e => setEdit(x => ({ ...x, [l.code]: e.target.value }))} placeholder="0"/>, money(0n), '', '—'] })) : []),
        { key: 't1', cells: [<strong>{t('Jumlah pendapatan', 'Total revenue')}</strong>, <strong>{money(revBudget)}</strong>, <strong>{money(revReal)}</strong>, <strong>{money(revBudget - revReal)}</strong>, pct(revReal, revBudget)] },
        { key: 'h2', cells: [<strong>{t('BELANJA', 'EXPENDITURE')}</strong>, '', '', '', ''] },
        ...lraRows('lra_expense').concat(canPost ? allLra('lra_expense').filter(l => !of('lra_expense').includes(l)).map(l => ({ key: l.code, cells: [`${l.code} ${name(l)}`,
          <input className="num" inputMode="decimal" aria-label={t('Anggaran', 'Budget') + ' ' + l.code} value={edit[l.code] ?? ''} onChange={e => setEdit(x => ({ ...x, [l.code]: e.target.value }))} placeholder="0"/>, money(0n), '', '—'] })) : []),
        { key: 't2', cells: [<strong>{t('Jumlah belanja', 'Total expenditure')}</strong>, <strong>{money(expBudget)}</strong>, <strong>{money(expReal)}</strong>, <strong>{money(expBudget - expReal)}</strong>, pct(expReal, expBudget)] },
        { key: 't3', cells: [<strong>{t('SURPLUS/(DEFISIT)', 'SURPLUS/(DEFICIT)')}</strong>, <strong>{money(revBudget - expBudget)}</strong>, <strong>{money(revReal - expReal)}</strong>, '', ''] },
      ]}/>
      {canPost && Object.keys(edit).length > 0 && <div><button className="primary" onClick={() => void saveBudgets()}>{t('Simpan anggaran', 'Save budget')}</button></div>}
      <p className="muted">{t('LRA disusun dengan basis kas dari akun Pendapatan-LRA (7-xxxx) dan Belanja (8-xxxx). Isi kolom anggaran sesuai DPA/APBD, lalu simpan.',
        'The LRA uses the cash basis from Budgetary Revenue (7-xxxx) and Expenditure (8-xxxx) accounts. Fill in the budget from the DPA/APBD, then save.')}</p>
    </div>}
    {tab === 'lo' && <div className="stack">
      <h2>{t(`Laporan Operasional tahun ${year}`, `Operational Report ${year}`)}</h2>
      <DataTable headers={[t('Uraian', 'Item'), t('Jumlah', 'Amount')]} rows={[
        { key: 'h1', cells: [<strong>{t('PENDAPATAN-LO', 'OPERATIONAL REVENUE')}</strong>, ''] },
        ...of('revenue').map(l => ({ key: l.code, cells: [`${l.code} ${name(l)}`, money(realised(l))] })),
        { key: 't1', cells: [<strong>{t('Jumlah pendapatan-LO', 'Total operational revenue')}</strong>, <strong>{money(loRevenue)}</strong>] },
        { key: 'h2', cells: [<strong>{t('BEBAN', 'EXPENSES')}</strong>, ''] },
        ...of('expense').map(l => ({ key: l.code, cells: [`${l.code} ${name(l)}`, money(realised(l))] })),
        { key: 't2', cells: [<strong>{t('Jumlah beban', 'Total expenses')}</strong>, <strong>{money(loExpense)}</strong>] },
        { key: 't3', cells: [<strong>{t('SURPLUS/(DEFISIT)-LO', 'OPERATIONAL SURPLUS/(DEFICIT)')}</strong>, <strong>{money(surplus)}</strong>] },
      ]}/>
      <p className="muted">{t('LO disusun dengan basis akrual dari akun Pendapatan-LO (4-xxxx) dan Beban (6-xxxx).', 'The LO uses the accrual basis from Operational Revenue (4-xxxx) and Expense (6-xxxx) accounts.')}</p>
    </div>}
    {tab === 'lpe' && <div className="stack">
      <h2>{t(`Laporan Perubahan Ekuitas tahun ${year}`, `Statement of Changes in Equity ${year}`)}</h2>
      <DataTable headers={[t('Uraian', 'Item'), t('Jumlah', 'Amount')]} rows={[
        { key: 'a', cells: [t('Ekuitas awal', 'Opening equity'), money(equityOpening)] },
        { key: 'b', cells: [t('Surplus/(defisit)-LO', 'Operational surplus/(deficit)'), money(surplus)] },
        { key: 'c', cells: [t('Koreksi dan perubahan lain', 'Corrections and other changes'), money(otherEquity)] },
        { key: 'd', cells: [<strong>{t('Ekuitas akhir', 'Closing equity')}</strong>, <strong>{money(equityEnd)}</strong>] },
      ]}/>
    </div>}
    {tab === 'neraca' && <div className="stack">
      <h2>{t(`Neraca per 31 Desember ${year}`, `Balance Sheet as of December 31, ${year}`)}</h2>
      <DataTable headers={[t('Uraian', 'Item'), t('Jumlah', 'Amount')]} rows={[
        { key: 'h1', cells: [<strong>{t('ASET', 'ASSETS')}</strong>, ''] },
        ...assets.map(l => ({ key: l.code, cells: [`${l.code} ${name(l)}`, money(end(l))] })),
        { key: 't1', cells: [<strong>{t('Jumlah aset', 'Total assets')}</strong>, <strong>{money(totalAssets)}</strong>] },
        { key: 'h2', cells: [<strong>{t('KEWAJIBAN', 'LIABILITIES')}</strong>, ''] },
        ...liabilities.map(l => ({ key: l.code, cells: [`${l.code} ${name(l)}`, money(balance(l))] })),
        { key: 't2', cells: [<strong>{t('Jumlah kewajiban', 'Total liabilities')}</strong>, <strong>{money(totalLiabilities)}</strong>] },
        { key: 'e', cells: [<strong>{t('EKUITAS', 'EQUITY')}</strong>, <strong>{money(equityEnd)}</strong>] },
        { key: 't3', cells: [<strong>{t('Jumlah kewajiban dan ekuitas', 'Total liabilities and equity')}</strong>, <strong>{money(totalLiabilities + equityEnd)}</strong>] },
      ]}/>
      <Notice error={totalAssets !== totalLiabilities + equityEnd}>{totalAssets === totalLiabilities + equityEnd ? t('Neraca seimbang.', 'The balance sheet balances.')
        : t('Neraca belum seimbang: periksa apakah setiap jurnal LRA berpasangan dengan Estimasi Perubahan SAL (9-1000).', 'Not balanced: check that each LRA entry is paired with the budgetary clearing account (9-1000).')}</Notice>
    </div>}
    {tab === 'guide' && <div className="stack">
      <p className="muted">{t('Setiap transaksi yang memengaruhi kas dicatat dua kali dalam satu jurnal: jurnal finansial (LO/neraca, basis akrual) dan jurnal anggaran (LRA, basis kas) yang dipasangkan dengan Estimasi Perubahan SAL.',
        'Each cash transaction is recorded twice in one entry: a financial entry (LO/balance sheet, accrual) and a budgetary entry (LRA, cash) paired with the budgetary clearing account.')}</p>
      <DataTable headers={[t('Transaksi', 'Transaction'), t('Jurnal finansial', 'Financial entry'), t('Jurnal anggaran (LRA)', 'Budgetary entry (LRA)')]} rows={[
        { key: '1', cells: [t('Belanja barang/jasa tunai', 'Cash purchase of goods/services'), '6-2000 Beban Barang dan Jasa (D) / 1-1110 Kas di Bendahara Pengeluaran (K)', '8-2000 Belanja Barang dan Jasa (D) / 9-1000 Estimasi Perubahan SAL (K)'] },
        { key: '2', cells: [t('Pembayaran gaji', 'Payroll'), '6-1000 Beban Pegawai (D) / 1-1100 Kas di Kas Daerah (K)', '8-1000 Belanja Pegawai (D) / 9-1000 Estimasi Perubahan SAL (K)'] },
        { key: '3', cells: [t('Belanja modal (beli peralatan)', 'Capital expenditure (equipment)'), '1-2100 Peralatan dan Mesin (D) / 1-1100 Kas di Kas Daerah (K)', '8-3000 Belanja Modal (D) / 9-1000 Estimasi Perubahan SAL (K)'] },
        { key: '4', cells: [t('Penerimaan retribusi tunai', 'Cash levy received'), '1-1120 Kas di Bendahara Penerimaan (D) / 4-2000 Pendapatan Retribusi-LO (K)', '9-1000 Estimasi Perubahan SAL (D) / 7-2000 Pendapatan Retribusi-LRA (K)'] },
        { key: '5', cells: [t('Pengakuan piutang pajak (belum diterima)', 'Tax receivable recognised (not yet received)'), '1-1300 Piutang Pendapatan (D) / 4-1000 Pendapatan Pajak Daerah-LO (K)', t('Tidak ada (belum ada kas)', 'None (no cash yet)')] },
        { key: '6', cells: [t('Penyusutan akhir tahun', 'Year-end depreciation'), '6-3000 Beban Penyusutan (D) / 1-2110 Akumulasi Penyusutan (K)', t('Tidak ada', 'None')] },
      ]}/>
    </div>}
  </section>
}
