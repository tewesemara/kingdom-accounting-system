import { useContext, useEffect, useState, type ReactNode } from 'react'
import { supabase, today, unwrap } from './data'
import { cents, formatMoney } from './money'
import { DataTable, Field, Language, Notice, errorText, useT } from './ui'
import { AmountInput } from './AmountInput'

// Tahap 5: akuntansi manufaktur (harga pokok produksi, pesanan, proses) dan perpajakan (PPh 21, PPN).
export type Tahap5Section = 'costing' | 'tax'
const num = (text: string) => { const v = Number((text || '0').replace(/\s/g, '').replace(',', '.')); return Number.isFinite(v) ? v : 0 }
function useRupiah() {
  const language = useContext(Language)
  return (x: number) => formatMoney(BigInt(Math.round(x * 100)), language)
}
function Input({ label, value, set, hint }: { label: string; value: string; set: (v: string) => void; hint?: string }) {
  // Kolom persen tetap angka biasa; kolom nominal dan jumlah unit memakai pemisah ribuan.
  if (label.includes('%')) return <Field label={label}><input value={value} onChange={e => set(e.target.value)} inputMode="decimal" placeholder={hint ?? '0'}/></Field>
  return <Field label={label}><AmountInput value={value} onChange={set} placeholder={hint ?? '0'}/></Field>
}
function Tabs<T extends string>({ value, set, options }: { value: T; set: (v: T) => void; options: [T, string][] }) {
  return <div className="actions" role="tablist">{options.map(([key, label]) =>
    <button key={key} role="tab" aria-selected={value === key} className={value === key ? 'primary' : 'secondary'} onClick={() => set(key)}>{label}</button>)}</div>
}
type Line = { label: ReactNode; value?: number; style?: 'total' | 'grand' | 'group'; sign?: string }
function Statement({ lines }: { lines: Line[] }) {
  const rp = useRupiah()
  return <table className="statement"><tbody>{lines.map((l, i) => <tr key={i} className={l.style ?? ''}>
    <td>{l.label}</td><td className="num">{l.value === undefined ? '' : (l.sign ?? '') + rp(l.value)}</td></tr>)}</tbody></table>
}

export function Tahap5({ company, section, canPost }: { company: string; section: Tahap5Section; canPost: boolean }) {
  return section === 'costing' ? <Costing/> : <Tax company={company} canPost={canPost}/>
}

// ================================================================== Manufaktur
function Costing() {
  const t = useT()
  const [tab, setTab] = useState<'cogm' | 'job' | 'process'>('cogm')
  return <section className="panel stack">
    <Tabs value={tab} set={setTab} options={[['cogm', t('Laporan harga pokok produksi', 'Cost of goods manufactured')],
      ['job', t('Harga pokok pesanan', 'Job order costing')], ['process', t('Harga pokok proses', 'Process costing')]]}/>
    {tab === 'cogm' ? <Cogm/> : tab === 'job' ? <JobOrder/> : <ProcessCost/>}
  </section>
}

function Cogm() {
  const t = useT()
  const [v, setV] = useState({ rmBegin: '8000000', rmBuy: '42000000', rmFreight: '1000000', rmReturn: '0', rmEnd: '6000000', labor: '30000000',
    indirectMat: '3000000', indirectLabor: '5000000', utilities: '4000000', depreciation: '2500000', otherOh: '1500000',
    wipBegin: '5000000', wipEnd: '7000000', fgBegin: '12000000', fgEnd: '10000000' })
  const set = (key: keyof typeof v) => (value: string) => setV(x => ({ ...x, [key]: value }))
  const n = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, num(x)])) as Record<keyof typeof v, number>
  const available = n.rmBegin + n.rmBuy + n.rmFreight - n.rmReturn
  const rmUsed = available - n.rmEnd
  const overhead = n.indirectMat + n.indirectLabor + n.utilities + n.depreciation + n.otherOh
  const manufacturing = rmUsed + n.labor + overhead
  const cogm = manufacturing + n.wipBegin - n.wipEnd
  const cogs = cogm + n.fgBegin - n.fgEnd
  return <div className="stack">
    <div className="recon-grid">
      <div className="stack">
        <h2>{t('Bahan baku', 'Raw materials')}</h2>
        <div className="fields">
          <Input label={t('Persediaan awal bahan baku', 'Beginning raw materials')} value={v.rmBegin} set={set('rmBegin')}/>
          <Input label={t('Pembelian bahan baku', 'Purchases')} value={v.rmBuy} set={set('rmBuy')}/>
          <Input label={t('Beban angkut pembelian', 'Freight in')} value={v.rmFreight} set={set('rmFreight')}/>
          <Input label={t('Retur & potongan pembelian', 'Purchase returns & discounts')} value={v.rmReturn} set={set('rmReturn')}/>
          <Input label={t('Persediaan akhir bahan baku', 'Ending raw materials')} value={v.rmEnd} set={set('rmEnd')}/>
        </div>
        <h2>{t('Tenaga kerja dan overhead', 'Labour and overhead')}</h2>
        <div className="fields">
          <Input label={t('Biaya tenaga kerja langsung', 'Direct labour')} value={v.labor} set={set('labor')}/>
          <Input label={t('Bahan penolong', 'Indirect materials')} value={v.indirectMat} set={set('indirectMat')}/>
          <Input label={t('Tenaga kerja tidak langsung', 'Indirect labour')} value={v.indirectLabor} set={set('indirectLabor')}/>
          <Input label={t('Listrik dan air pabrik', 'Factory utilities')} value={v.utilities} set={set('utilities')}/>
          <Input label={t('Penyusutan mesin pabrik', 'Factory depreciation')} value={v.depreciation} set={set('depreciation')}/>
          <Input label={t('BOP lain-lain', 'Other overhead')} value={v.otherOh} set={set('otherOh')}/>
        </div>
        <h2>{t('Persediaan dalam proses dan barang jadi', 'Work in process and finished goods')}</h2>
        <div className="fields">
          <Input label={t('PDP awal', 'Beginning WIP')} value={v.wipBegin} set={set('wipBegin')}/>
          <Input label={t('PDP akhir', 'Ending WIP')} value={v.wipEnd} set={set('wipEnd')}/>
          <Input label={t('Barang jadi awal', 'Beginning finished goods')} value={v.fgBegin} set={set('fgBegin')}/>
          <Input label={t('Barang jadi akhir', 'Ending finished goods')} value={v.fgEnd} set={set('fgEnd')}/>
        </div>
      </div>
      <div className="stack">
        <h2>{t('Laporan Harga Pokok Produksi', 'Statement of Cost of Goods Manufactured')}</h2>
        <Statement lines={[
          { label: t('Bahan baku', 'Raw materials'), style: 'group' },
          { label: t('Persediaan awal bahan baku', 'Beginning inventory'), value: n.rmBegin },
          { label: t('Pembelian bersih (termasuk angkut)', 'Net purchases (incl. freight)'), value: n.rmBuy + n.rmFreight - n.rmReturn, sign: '+ ' },
          { label: t('Bahan baku tersedia dipakai', 'Materials available'), value: available, style: 'total' },
          { label: t('Persediaan akhir bahan baku', 'Ending inventory'), value: n.rmEnd, sign: '− ' },
          { label: t('Bahan baku yang dipakai', 'Materials used'), value: rmUsed, style: 'total' },
          { label: t('Biaya tenaga kerja langsung', 'Direct labour'), value: n.labor, sign: '+ ' },
          { label: t('Biaya overhead pabrik', 'Factory overhead'), value: overhead, sign: '+ ' },
          { label: t('Total biaya produksi', 'Total manufacturing costs'), value: manufacturing, style: 'total' },
          { label: t('Persediaan dalam proses awal', 'Beginning WIP'), value: n.wipBegin, sign: '+ ' },
          { label: t('Persediaan dalam proses akhir', 'Ending WIP'), value: n.wipEnd, sign: '− ' },
          { label: t('Harga pokok produksi', 'Cost of goods manufactured'), value: cogm, style: 'grand' },
          { label: t('Persediaan barang jadi awal', 'Beginning finished goods'), value: n.fgBegin, sign: '+ ' },
          { label: t('Persediaan barang jadi akhir', 'Ending finished goods'), value: n.fgEnd, sign: '− ' },
          { label: t('Harga pokok penjualan', 'Cost of goods sold'), value: cogs, style: 'grand' },
        ]}/>
        <p className="muted">{t('Akun pada template manufaktur: 1-1710 Bahan Baku, 1-1720 Barang Dalam Proses, 1-1700 Barang Jadi, 5-2000 BTKL, 5-3000 BOP, 5-3900 BOP Dibebankan, 5-1000 HPP.',
          'Manufacturing template accounts: 1-1710 Raw Materials, 1-1720 WIP, 1-1700 Finished Goods, 5-2000 Direct Labour, 5-3000 Overhead, 5-3900 Applied Overhead, 5-1000 COGS.')}</p>
      </div>
    </div>
  </div>
}

function JobOrder() {
  const t = useT()
  const rp = useRupiah()
  const [jobs, setJobs] = useState([
    { key: 'a', name: 'Pesanan #101 — 50 lemari', units: '50', material: '25000000', labor: '15000000', hours: '600' },
    { key: 'b', name: 'Pesanan #102 — 120 kursi', units: '120', material: '18000000', labor: '12000000', hours: '480' },
  ])
  const [basis, setBasis] = useState<'labor' | 'hours'>('labor')
  const [budgetOh, setBudgetOh] = useState('36000000'), [budgetBase, setBudgetBase] = useState('40000000'), [actualOh, setActualOh] = useState('20500000')
  const rate = num(budgetBase) ? num(budgetOh) / num(budgetBase) : 0
  const applied = (j: typeof jobs[number]) => rate * (basis === 'labor' ? num(j.labor) : num(j.hours))
  const totalApplied = jobs.reduce((s, j) => s + applied(j), 0)
  const variance = num(actualOh) - totalApplied
  const update = (key: string, field: string, value: string) => setJobs(list => list.map(j => j.key === key ? { ...j, [field]: value } : j))
  return <div className="stack">
    <div className="fields">
      <Field label={t('Dasar pembebanan BOP', 'Overhead allocation base')}><select value={basis} onChange={e => setBasis(e.target.value as 'labor' | 'hours')}>
        <option value="labor">{t('Biaya tenaga kerja langsung (Rp)', 'Direct labour cost (Rp)')}</option><option value="hours">{t('Jam kerja langsung', 'Direct labour hours')}</option></select></Field>
      <Input label={t('BOP dianggarkan', 'Budgeted overhead')} value={budgetOh} set={setBudgetOh}/>
      <Input label={basis === 'labor' ? t('BTKL dianggarkan', 'Budgeted direct labour') : t('Jam kerja dianggarkan', 'Budgeted hours')} value={budgetBase} set={setBudgetBase}/>
      <Input label={t('BOP sesungguhnya', 'Actual overhead')} value={actualOh} set={setActualOh}/>
    </div>
    <p>{t('Tarif BOP', 'Overhead rate')}: <strong>{basis === 'labor' ? `${(rate * 100).toLocaleString('id-ID', { maximumFractionDigits: 2 })}% ${t('dari BTKL', 'of direct labour')}` : `${rp(rate)} ${t('per jam', 'per hour')}`}</strong></p>
    <div className="table-scroll"><table><thead><tr><th>{t('Pesanan', 'Job')}</th><th className="num">{t('Unit', 'Units')}</th><th className="num">BBB</th><th className="num">BTKL</th>
      <th className="num">{t('Jam', 'Hours')}</th><th className="num">{t('BOP dibebankan', 'Applied OH')}</th><th className="num">{t('Total', 'Total')}</th><th className="num">{t('Per unit', 'Per unit')}</th></tr></thead>
      <tbody>{jobs.map(j => { const total = num(j.material) + num(j.labor) + applied(j); return <tr key={j.key}>
        <td><input value={j.name} onChange={e => update(j.key, 'name', e.target.value)} aria-label={t('Nama pesanan', 'Job name')}/></td>
        {(['units', 'material', 'labor', 'hours'] as const).map(f => <td key={f}><AmountInput className="num" value={j[f]} onChange={v => update(j.key, f, v)} aria-label={f}/></td>)}
        <td className="num">{rp(applied(j))}</td><td className="num"><strong>{rp(total)}</strong></td><td className="num">{num(j.units) ? rp(total / num(j.units)) : '—'}</td></tr> })}</tbody></table></div>
    <div><button className="link-button" onClick={() => setJobs(list => [...list, { key: crypto.randomUUID(), name: `Pesanan #${101 + list.length}`, units: '1', material: '0', labor: '0', hours: '0' }])}>
      + {t('Tambah pesanan', 'Add job')}</button></div>
    <Notice error={Math.abs(variance) >= 0.005}>{Math.abs(variance) < 0.005 ? t('BOP dibebankan sama dengan BOP sesungguhnya.', 'Applied overhead equals actual overhead.')
      : variance > 0 ? t(`BOP dibebankan terlalu rendah (underapplied) ${rp(variance)}: selisih tidak menguntungkan.`, `Overhead underapplied by ${rp(variance)} (unfavourable).`)
      : t(`BOP dibebankan terlalu tinggi (overapplied) ${rp(-variance)}: selisih menguntungkan.`, `Overhead overapplied by ${rp(-variance)} (favourable).`)}</Notice>
    <p className="muted">{t(`Jurnal pembebanan BOP: Barang Dalam Proses (D) / BOP Dibebankan (K) ${rp(totalApplied)}. Pesanan selesai: Barang Jadi (D) / Barang Dalam Proses (K). Selisih BOP ditutup ke HPP.`,
      `Applying overhead: Work in Process (Dr) / Applied Overhead (Cr) ${rp(totalApplied)}. Completed jobs: Finished Goods (Dr) / Work in Process (Cr). The variance is closed to COGS.`)}</p>
  </div>
}

function ProcessCost() {
  const t = useT()
  const rp = useRupiah()
  const [v, setV] = useState({ beginUnits: '2000', beginPct: '40', started: '18000', endUnits: '4000', endMatPct: '100', endConvPct: '50',
    beginMat: '3000000', beginConv: '1200000', addMat: '27000000', addConv: '20400000' })
  const set = (key: keyof typeof v) => (value: string) => setV(x => ({ ...x, [key]: value }))
  const n = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, num(x)])) as Record<keyof typeof v, number>
  const completed = n.beginUnits + n.started - n.endUnits
  const eupMat = completed + n.endUnits * n.endMatPct / 100
  const eupConv = completed + n.endUnits * n.endConvPct / 100
  const costMat = eupMat ? (n.beginMat + n.addMat) / eupMat : 0
  const costConv = eupConv ? (n.beginConv + n.addConv) / eupConv : 0
  const finished = completed * (costMat + costConv)
  const wip = n.endUnits * n.endMatPct / 100 * costMat + n.endUnits * n.endConvPct / 100 * costConv
  const total = n.beginMat + n.beginConv + n.addMat + n.addConv
  return <div className="stack">
    <p className="muted">{t('Metode rata-rata tertimbang: biaya PDP awal digabung dengan biaya periode berjalan, lalu dibagi unit ekuivalen.',
      'Weighted average method: beginning WIP costs are combined with current costs and divided by equivalent units.')}</p>
    <div className="recon-grid">
      <div className="stack">
        <h2>{t('Data produksi (unit)', 'Production data (units)')}</h2>
        <div className="fields">
          <Input label={t('PDP awal (unit)', 'Beginning WIP (units)')} value={v.beginUnits} set={set('beginUnits')}/>
          <Input label={t('Tingkat penyelesaian PDP awal (%)', 'Beginning WIP completion (%)')} value={v.beginPct} set={set('beginPct')}/>
          <Input label={t('Unit mulai diproses', 'Units started')} value={v.started} set={set('started')}/>
          <Input label={t('PDP akhir (unit)', 'Ending WIP (units)')} value={v.endUnits} set={set('endUnits')}/>
          <Input label={t('PDP akhir — bahan (%)', 'Ending WIP — materials (%)')} value={v.endMatPct} set={set('endMatPct')}/>
          <Input label={t('PDP akhir — konversi (%)', 'Ending WIP — conversion (%)')} value={v.endConvPct} set={set('endConvPct')}/>
        </div>
        <h2>{t('Data biaya', 'Cost data')}</h2>
        <div className="fields">
          <Input label={t('Biaya bahan PDP awal', 'Beginning WIP materials')} value={v.beginMat} set={set('beginMat')}/>
          <Input label={t('Biaya konversi PDP awal', 'Beginning WIP conversion')} value={v.beginConv} set={set('beginConv')}/>
          <Input label={t('Biaya bahan periode ini', 'Current materials')} value={v.addMat} set={set('addMat')}/>
          <Input label={t('Biaya konversi periode ini (BTKL + BOP)', 'Current conversion (labour + OH)')} value={v.addConv} set={set('addConv')}/>
        </div>
      </div>
      <div className="stack">
        <h2>{t('Laporan biaya produksi', 'Production cost report')}</h2>
        <DataTable headers={[t('Unit ekuivalen', 'Equivalent units'), t('Bahan', 'Materials'), t('Konversi', 'Conversion')]} rows={[
          { key: 'c', cells: [t('Selesai ditransfer', 'Completed and transferred'), completed.toLocaleString('id-ID'), completed.toLocaleString('id-ID')] },
          { key: 'e', cells: [t('PDP akhir', 'Ending WIP'), (n.endUnits * n.endMatPct / 100).toLocaleString('id-ID'), (n.endUnits * n.endConvPct / 100).toLocaleString('id-ID')] },
          { key: 't', cells: [<strong>{t('Jumlah unit ekuivalen', 'Total equivalent units')}</strong>, <strong>{eupMat.toLocaleString('id-ID')}</strong>, <strong>{eupConv.toLocaleString('id-ID')}</strong>] },
          { key: 'u', cells: [t('Biaya per unit ekuivalen', 'Cost per equivalent unit'), rp(costMat), rp(costConv)] },
        ]}/>
        <Statement lines={[
          { label: t('Harga pokok produk selesai', 'Cost of units completed'), value: finished },
          { label: t('Harga pokok PDP akhir', 'Cost of ending WIP'), value: wip, sign: '+ ' },
          { label: t('Jumlah biaya dipertanggungjawabkan', 'Total costs accounted for'), value: finished + wip, style: 'total' },
          { label: t('Jumlah biaya dibebankan', 'Total costs to account for'), value: total, style: 'grand' },
        ]}/>
        {n.beginUnits + n.started < n.endUnits && <Notice error>{t('PDP akhir melebihi unit yang tersedia.', 'Ending WIP exceeds units available.')}</Notice>}
        <p className="muted">{t(`Biaya per unit produk selesai: ${rp(costMat + costConv)}. Jurnal: Persediaan Barang Jadi (D) / Barang Dalam Proses (K) ${rp(finished)}.`,
          `Cost per finished unit: ${rp(costMat + costConv)}. Entry: Finished Goods (Dr) / Work in Process (Cr) ${rp(finished)}.`)}</p>
      </div>
    </div>
  </div>
}

// ================================================================== Pajak
function Tax({ company, canPost }: { company: string; canPost: boolean }) {
  const t = useT()
  const [tab, setTab] = useState<'pph21' | 'invoice' | 'spt'>('pph21')
  return <section className="panel stack">
    <Tabs value={tab} set={setTab} options={[['pph21', t('PPh Pasal 21', 'Income tax art. 21')], ['invoice', t('Faktur PPN', 'VAT invoice')], ['spt', t('SPT Masa PPN', 'Monthly VAT return')]]}/>
    {tab === 'pph21' ? <Pph21/> : tab === 'invoice' ? <VatInvoice/> : <VatReturn company={company} canPost={canPost}/>}
    <p className="muted">{t('Ketentuan yang dipakai: tarif Pasal 17 ayat (1) huruf a UU PPh sebagaimana diubah UU HPP; PTKP Rp54.000.000 + Rp4.500.000 (kawin) + Rp4.500.000 per tanggungan (maks. 3); PPN 12% dengan DPP nilai lain 11/12 untuk barang/jasa tidak mewah (PMK 131/2024). Periksa kembali peraturan terbaru sebelum dipakai untuk kewajiban pajak sungguhan.',
      'Rules used: art. 17(1)(a) Income Tax Law as amended by the HPP Law; PTKP Rp54,000,000 + Rp4,500,000 (married) + Rp4,500,000 per dependant (max 3); 12% VAT on an 11/12 other-value base for non-luxury goods and services (PMK 131/2024). Check the latest rules before using this for real tax obligations.')}</p>
  </section>
}

const layers: [number, number][] = [[60_000_000, 0.05], [250_000_000, 0.15], [500_000_000, 0.25], [5_000_000_000, 0.30], [Infinity, 0.35]]
function progressiveTax(pkp: number) {
  let tax = 0, lower = 0
  const parts: { from: number; to: number; rate: number; tax: number }[] = []
  for (const [upper, rate] of layers) {
    if (pkp <= lower) break
    const slice = Math.min(pkp, upper) - lower
    parts.push({ from: lower, to: Math.min(pkp, upper), rate, tax: slice * rate })
    tax += slice * rate
    lower = upper
  }
  return { tax, parts }
}
function Pph21() {
  const t = useT()
  const rp = useRupiah()
  const [salary, setSalary] = useState('8000000'), [allowance, setAllowance] = useState('1000000'), [bonus, setBonus] = useState('0')
  const [pension, setPension] = useState('200000'), [married, setMarried] = useState(true), [dependants, setDependants] = useState('1')
  const gross = (num(salary) + num(allowance)) * 12 + num(bonus)
  const jobCost = Math.min(gross * 0.05, 6_000_000)
  const pensionYear = num(pension) * 12
  const net = gross - jobCost - pensionYear
  const deps = Math.max(0, Math.min(3, Math.round(num(dependants))))
  const ptkp = 54_000_000 + (married ? 4_500_000 : 0) + deps * 4_500_000
  const pkp = Math.max(0, Math.floor((net - ptkp) / 1000) * 1000)
  const { tax, parts } = progressiveTax(pkp)
  const monthly = tax / 12
  return <div className="stack">
    <div className="fields">
      <Input label={t('Gaji pokok per bulan', 'Monthly base salary')} value={salary} set={setSalary}/>
      <Input label={t('Tunjangan per bulan', 'Monthly allowances')} value={allowance} set={setAllowance}/>
      <Input label={t('Bonus / THR setahun', 'Annual bonus / THR')} value={bonus} set={setBonus}/>
      <Input label={t('Iuran pensiun/JHT pegawai per bulan', 'Employee pension contribution per month')} value={pension} set={setPension}/>
      <Field label={t('Status', 'Status')}><select value={married ? 'K' : 'TK'} onChange={e => setMarried(e.target.value === 'K')}>
        <option value="TK">{t('Tidak kawin (TK)', 'Single (TK)')}</option><option value="K">{t('Kawin (K)', 'Married (K)')}</option></select></Field>
      <Field label={t('Jumlah tanggungan (0–3)', 'Dependants (0–3)')}><select value={String(deps)} onChange={e => setDependants(e.target.value)}>
        {[0, 1, 2, 3].map(d => <option key={d} value={d}>{d}</option>)}</select></Field>
    </div>
    <div className="recon-grid">
      <Statement lines={[
        { label: t('Penghasilan bruto setahun', 'Annual gross income'), value: gross },
        { label: t('Biaya jabatan (5%, maks. Rp6.000.000)', 'Occupational cost (5%, max Rp6,000,000)'), value: jobCost, sign: '− ' },
        { label: t('Iuran pensiun/JHT setahun', 'Annual pension contribution'), value: pensionYear, sign: '− ' },
        { label: t('Penghasilan neto setahun', 'Annual net income'), value: net, style: 'total' },
        { label: `PTKP ${married ? 'K' : 'TK'}/${deps}`, value: ptkp, sign: '− ' },
        { label: t('Penghasilan kena pajak (dibulatkan ribuan ke bawah)', 'Taxable income (rounded down to thousands)'), value: pkp, style: 'total' },
        ...parts.map(p => ({ label: `${(p.rate * 100).toFixed(0)}% × ${rp(p.to - p.from)}`, value: p.tax })),
        { label: t('PPh 21 terutang setahun', 'Annual art. 21 tax'), value: tax, style: 'grand' as const },
        { label: t('Rata-rata per bulan', 'Monthly average'), value: monthly },
      ]}/>
      <div className="stack">
        <h2>{t('Jurnal penggajian per bulan', 'Monthly payroll entry')}</h2>
        <DataTable headers={[t('Akun', 'Account'), t('Debit', 'Debit'), t('Kredit', 'Credit')]} rows={[
          { key: '1', cells: ['6-1000 Beban Gaji', rp(num(salary) + num(allowance)), ''] },
          { key: '2', cells: ['2-1600 Utang PPh Pasal 21', '', rp(monthly)] },
          { key: '3', cells: ['1-1100 Kas', '', rp(num(salary) + num(allowance) - monthly)] },
        ]}/>
        <p className="muted">{t('Perhitungan ini memakai tarif Pasal 17 setahun (dasar perhitungan masa pajak terakhir). Dalam praktik, pemotongan bulan Januari–November memakai tarif efektif rata-rata (TER) PP 58/2023, lalu disesuaikan di bulan Desember. Penyetoran: Utang PPh Pasal 21 (D) / Kas (K).',
          'This uses the annual art. 17 rates (the basis for the final tax period). In practice January–November withholding uses the average effective rates (TER) of PP 58/2023 and is trued-up in December. Remittance: Art. 21 Tax Payable (Dr) / Cash (Cr).')}</p>
      </div>
    </div>
  </div>
}

function VatInvoice() {
  const t = useT()
  const rp = useRupiah()
  const [price, setPrice] = useState('10000000'), [luxury, setLuxury] = useState(false), [side, setSide] = useState<'sale' | 'purchase'>('sale'), [credit, setCredit] = useState(false)
  const base = luxury ? num(price) : num(price) * 11 / 12
  const vat = Math.round(base * 0.12)
  const total = num(price) + vat
  const rows = side === 'sale'
    ? [[credit ? '1-1300 Piutang Usaha' : '1-1100 Kas', total, 0], ['4-1000 Penjualan', 0, num(price)], ['2-1500 PPN Keluaran', 0, vat]]
    : [['5-1100 Pembelian / akun aset', num(price), 0], ['1-1800 PPN Masukan', vat, 0], [credit ? '2-1100 Utang Usaha' : '1-1100 Kas', 0, total]]
  return <div className="stack">
    <div className="fields">
      <Field label={t('Transaksi', 'Transaction')}><select value={side} onChange={e => setSide(e.target.value as 'sale' | 'purchase')}>
        <option value="sale">{t('Penjualan (PPN Keluaran)', 'Sale (output VAT)')}</option><option value="purchase">{t('Pembelian (PPN Masukan)', 'Purchase (input VAT)')}</option></select></Field>
      <Input label={t('Harga jual / penggantian (sebelum PPN)', 'Price before VAT')} value={price} set={setPrice}/>
      <Field label={t('Jenis barang/jasa', 'Goods/services type')}><select value={luxury ? 'yes' : 'no'} onChange={e => setLuxury(e.target.value === 'yes')}>
        <option value="no">{t('Tidak mewah (DPP 11/12)', 'Non-luxury (11/12 base)')}</option><option value="yes">{t('Mewah, kena PPnBM (DPP harga jual)', 'Luxury, PPnBM (full price base)')}</option></select></Field>
      <Field label={t('Pembayaran', 'Payment')}><select value={credit ? 'credit' : 'cash'} onChange={e => setCredit(e.target.value === 'credit')}>
        <option value="cash">{t('Tunai', 'Cash')}</option><option value="credit">{t('Kredit', 'Credit')}</option></select></Field>
    </div>
    <div className="recon-grid">
      <Statement lines={[
        { label: t('Harga jual / penggantian', 'Price'), value: num(price) },
        { label: luxury ? t('DPP (harga jual)', 'Tax base (price)') : t('DPP nilai lain (11/12 × harga)', 'Other-value base (11/12 × price)'), value: base },
        { label: 'PPN 12% × DPP', value: vat, style: 'total' },
        { label: t('Jumlah dibayar/diterima', 'Total payable/receivable'), value: total, style: 'grand' },
      ]}/>
      <DataTable headers={[t('Akun', 'Account'), t('Debit', 'Debit'), t('Kredit', 'Credit')]}
        rows={rows.map(([a, d, c], i) => ({ key: String(i), cells: [a as string, d ? rp(d as number) : '', c ? rp(c as number) : ''] }))}/>
    </div>
  </div>
}

function monthRange(month: string) {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { from: `${month}-01`, through: `${month}-${String(last).padStart(2, '0')}` }
}
function VatReturn({ company, canPost }: { company: string; canPost: boolean }) {
  const db = supabase!
  const t = useT()
  const language = useContext(Language)
  const money = (x: bigint) => formatMoney(x, language)
  const [month, setMonth] = useState(today().slice(0, 7))
  const [output, setOutput] = useState(0n), [input, setInput] = useState(0n)
  const [version, setVersion] = useState(0)
  const [message, setMessage] = useState(''), [error, setError] = useState('')
  useEffect(() => {
    if (!/^[0-9]{4}-[0-9]{2}$/.test(month)) return
    let live = true
    const { from, through } = monthRange(month)
    void Promise.all([
      db.rpc('kas_account_movement', { target: company, account: '2-1500', from_date: from, through_date: through }),
      db.rpc('kas_account_movement', { target: company, account: '1-1800', from_date: from, through_date: through }),
    ]).then(([o, i]) => {
      if (!live) return
      try {
        const out = (unwrap(o) as { debit: string; credit: string }[])[0], inn = (unwrap(i) as { debit: string; credit: string }[])[0]
        setOutput(cents(out.credit) - cents(out.debit)); setInput(cents(inn.debit) - cents(inn.credit)); setError('')
      } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    })
    return () => { live = false }
  }, [db, company, month, version])
  const due = output - input
  const amount = (x: bigint) => { const a = x < 0n ? -x : x; return `${a / 100n}.${String(a % 100n).padStart(2, '0')}` }
  const lines = [
    ...(output > 0n ? [{ account_code: '2-1500', debit: amount(output), credit: '0' }] : []),
    ...(input > 0n ? [{ account_code: '1-1800', debit: '0', credit: amount(input) }] : []),
    ...(due > 0n ? [{ account_code: '2-1800', debit: '0', credit: amount(due) }] : due < 0n ? [{ account_code: '1-1900', debit: amount(due), credit: '0' }] : []),
  ]
  return <div className="stack">
    <div className="fields"><Field label={t('Masa pajak', 'Tax period')}><input type="month" value={month} onChange={e => setMonth(e.target.value)}/></Field></div>
    {error && <Notice error>{errorText(t, error)}</Notice>}
    <table className="statement"><tbody>
      <tr><td>{t('PPN Keluaran (mutasi kredit 2-1500)', 'Output VAT (2-1500 credits)')}</td><td className="num">{money(output)}</td></tr>
      <tr><td>{t('PPN Masukan yang dapat dikreditkan (mutasi debit 1-1800)', 'Creditable input VAT (1-1800 debits)')}</td><td className="num">− {money(input)}</td></tr>
      <tr className="grand"><td>{due >= 0n ? t('PPN kurang bayar (disetor)', 'VAT payable') : t('PPN lebih bayar (dikompensasikan)', 'VAT overpaid (carried forward)')}</td><td className="num">{money(due < 0n ? -due : due)}</td></tr>
    </tbody></table>
    {message && <Notice>{message}</Notice>}
    {canPost && lines.length >= 2 && <div className="stack">
      <h2>{t('Jurnal akhir masa', 'End-of-period entry')}</h2>
      <DataTable headers={[t('Akun', 'Account'), t('Debit', 'Debit'), t('Kredit', 'Credit')]}
        rows={lines.map((l, i) => ({ key: String(i), cells: [l.account_code, l.debit !== '0' ? money(cents(l.debit)) : '', l.credit !== '0' ? money(cents(l.credit)) : ''] }))}/>
      <div><button className="primary" onClick={async () => {
        setError(''); setMessage('')
        try {
          unwrap(await db.rpc('kas_post_entry', { target: company, request_id: crypto.randomUUID(), booked_on: monthRange(month).through,
            description: `Kompensasi PPN masa ${month}`, items: lines, entry_kind: 'general' }))
          setMessage(t('Jurnal diposting. Setor PPN kurang bayar dengan jurnal Utang PPN (D) / Kas (K).', 'Posted. Pay the VAT due with VAT Payable (Dr) / Cash (Cr).'))
          setVersion(v => v + 1)
        } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
      }}>{t('Posting jurnal kompensasi PPN', 'Post VAT offset entry')}</button></div>
    </div>}
    <p className="muted">{t('Catat setiap faktur dengan akun PPN Keluaran (penjualan) dan PPN Masukan (pembelian) di menu Jurnal; SPT Masa PPN menghitung mutasinya dalam bulan terpilih.',
      'Record each invoice with Output VAT (sales) and Input VAT (purchases) in the Journal; the monthly return sums their movements for the selected month.')}</p>
  </div>
}
