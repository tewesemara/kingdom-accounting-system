// Nota/faktur pada soal Mode Transaksi: tampilan untuk murid (NotaCard) dan isian untuk guru (BuktiEditor).
// Murid membaca nota ini lalu menginputnya di Mode Transaksi; akun lawan tidak ditampilkan (itu bagian yang dinilai).
import { useContext } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Field, Language, useT } from './ui'
import { formatMoney } from './money'
import { buktiKinds, buktiMenus, num, taxCodes, type Bukti, type BuktiKind, type BuktiLine, type BuktiSettle } from './bukti'
import { hundredths, invoiceTotals, roundDiv } from './transaksi'

const sen = (value: unknown) => hundredths(num(value) || '0') ?? 0n

export function NotaCard({ doc }: { doc: Bukti }) {
  const t = useT()
  const language = useContext(Language)
  const money = (v: bigint) => formatMoney(v, language)
  const menu = buktiMenus[doc.kind]
  const invoice = doc.kind === 'sales_invoice' || doc.kind === 'purchase_invoice'
  const settle = doc.kind === 'customer_receipt' || doc.kind === 'supplier_payment'
  const taxOf = (code: string) => taxCodes.find(c => c.code === code)
  const docTax = doc.tax_code ?? 'PPN'
  const lines = (doc.lines ?? []).map(l => ({ qty: num(l.qty), price: num(l.price), discount_pct: num(l.discount_pct ?? '') || '', tax_code: l.tax_code || docTax, account: '' }))
  const totals = invoice ? invoiceTotals(lines, taxCodes, doc.kind === 'purchase_invoice' ? sen(doc.freight) : 0n) : null
  const date = new Date(doc.date + 'T00:00').toLocaleDateString(language === 'id' ? 'id-ID' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  const otherParty = doc.kind === 'sales_invoice' || doc.kind === 'customer_receipt' ? t('Pelanggan', 'Customer') : t('Pemasok', 'Supplier')
  return <article className="nota-card" aria-label={t(...menu.doc)}>
    <header><strong>{t(...menu.doc).toUpperCase()}</strong><span>No. {doc.number}</span></header>
    <dl>
      <div><dt>{t('Tanggal', 'Date')}</dt><dd>{date}</dd></div>
      {doc.party && <div><dt>{invoice || settle ? otherParty : t('Pihak', 'Party')}</dt><dd>{doc.party_code ? `${doc.party_code} · ` : ''}{doc.party}</dd></div>}
      {invoice && <div><dt>{t('Pembayaran', 'Payment')}</dt><dd>{doc.cash ? t('Tunai', 'Cash') : t('Kredit', 'Credit')}{doc.terms ? ` · ${doc.terms}` : ''}</dd></div>}
      {settle && doc.terms && <div><dt>{t('Syarat', 'Terms')}</dt><dd>{doc.terms}</dd></div>}
    </dl>
    {invoice && totals && <table className="statement nota-lines"><thead><tr><th>{t('Barang / jasa', 'Item / service')}</th><th className="num">{t('Kuantitas', 'Qty')}</th>
      <th className="num">{t('Harga', 'Price')}</th><th className="num">{t('Diskon', 'Disc')}</th><th className="num">{t('Jumlah', 'Amount')}</th></tr></thead>
      <tbody>{(doc.lines ?? []).map((l, i) => <tr key={i}><td>{[l.item_code, l.description].filter(Boolean).join(' · ') || '—'}
        {l.tax_code === 'BEBAS' && docTax !== 'BEBAS' && <span className="muted"> ({t('tidak kena PPN', 'no VAT')})</span>}</td>
        <td className="num">{Number(num(l.qty) || 0).toLocaleString(language)} {l.unit ?? ''}</td><td className="num">{money(sen(l.price))}</td>
        <td className="num">{Number(num(l.discount_pct ?? '') || 0) ? `${Number(num(l.discount_pct ?? ''))}%` : ''}</td><td className="num">{money(totals.amounts[i] ?? 0n)}</td></tr>)}
        <tr className="total"><td colSpan={4}>{t('Subtotal', 'Subtotal')}</td><td className="num">{money(totals.subtotal)}</td></tr>
        {totals.taxes.filter(x => x.tax).map(x => <tr key={x.code}><td colSpan={4}>{taxOf(x.code)?.name ?? x.code}{x.dpp !== x.base ? ` (DPP ${money(x.dpp)})` : ''}</td><td className="num">{money(x.tax)}</td></tr>)}
        {totals.freight > 0n && <tr><td colSpan={4}>{t('Ongkos angkut', 'Freight')}</td><td className="num">{money(totals.freight)}</td></tr>}
        <tr className="grand"><td colSpan={4}>{t('Total', 'Total')}</td><td className="num">{money(totals.total)}</td></tr></tbody></table>}
    {settle && <table className="statement nota-lines"><thead><tr><th>{t('Untuk pelunasan', 'In payment of')}</th><th className="num">{t('Jumlah', 'Amount')}</th><th className="num">{t('Potongan', 'Discount')}</th></tr></thead>
      <tbody>{(doc.settles ?? []).map((s, i) => <tr key={i}><td>{s.invoice || '—'}</td><td className="num">{s.amount ? money(sen(s.amount)) : t('sisa tagihan', 'balance due')}</td>
        <td className="num">{s.discount ? money(sen(s.discount)) : ''}</td></tr>)}
        {(doc.settles ?? []).every(s => s.amount) && <tr className="grand"><td>{doc.kind === 'customer_receipt' ? t('Uang diterima', 'Cash received') : t('Uang dibayar', 'Cash paid')}</td>
          <td className="num" colSpan={2}>{money((doc.settles ?? []).reduce((s, x) => s + sen(x.amount) - sen(x.discount), 0n))}</td></tr>}</tbody></table>}
    {(doc.kind === 'cash_in' || doc.kind === 'cash_out') && <table className="statement nota-lines"><thead><tr><th>{t('Keterangan', 'Description')}</th><th className="num">{t('Jumlah', 'Amount')}</th></tr></thead>
      <tbody>{(doc.lines ?? []).map((l, i) => <tr key={i}><td>{l.description || '—'}</td><td className="num">{money(roundDiv(sen(l.qty ?? '1') * sen(l.price), 100n))}</td></tr>)}
        <tr className="grand"><td>{t('Total', 'Total')}</td><td className="num">{money((doc.lines ?? []).reduce((s, l) => s + roundDiv(sen(l.qty ?? '1') * sen(l.price), 100n), 0n))}</td></tr></tbody></table>}
    {doc.note && <p className="muted">{doc.note}</p>}
  </article>
}

// Isian nota untuk guru (memperbaiki hasil baca AI). Perubahan apa pun membuat kunci dihitung ulang.
export function BuktiEditor({ doc, onChange }: { doc: Bukti; onChange: (doc: Bukti) => void }) {
  const t = useT()
  const set = (patch: Partial<Bukti>) => onChange({ ...doc, ...patch })
  const invoice = doc.kind === 'sales_invoice' || doc.kind === 'purchase_invoice'
  const settle = doc.kind === 'customer_receipt' || doc.kind === 'supplier_payment'
  const lines = doc.lines ?? [], settles = doc.settles ?? []
  const setLine = (i: number, patch: Partial<BuktiLine>) => set({ lines: lines.map((l, j) => j === i ? { ...l, ...patch } : l) })
  const setSettle = (i: number, patch: Partial<BuktiSettle>) => set({ settles: settles.map((s, j) => j === i ? { ...s, ...patch } : s) })
  return <details className="bukti-editor"><summary>{t('Ubah isi nota', 'Edit the source document')}</summary>
    <div className="fields">
      <Field label={t('Jenis bukti', 'Document type')}><select value={doc.kind} onChange={e => set({ kind: e.target.value as BuktiKind })}>
        {buktiKinds.map(k => <option key={k} value={k}>{t(...buktiMenus[k].doc)}</option>)}</select></Field>
      <Field label={t('Nomor', 'Number')}><input maxLength={40} value={doc.number} onChange={e => set({ number: e.target.value })}/></Field>
      <Field label={t('Tanggal', 'Date')}><input type="date" value={doc.date} onChange={e => set({ date: e.target.value })}/></Field>
      <Field label={t('Pelanggan / pemasok', 'Customer / supplier')}><input maxLength={120} value={doc.party ?? ''} onChange={e => set({ party: e.target.value })}/></Field>
      <Field label={t('Kode kontak', 'Contact code')}><input maxLength={20} value={doc.party_code ?? ''} onChange={e => set({ party_code: e.target.value })}/></Field>
      {(invoice || settle) && <Field label={t('Syarat (mis. 2/10, n/30)', 'Terms (e.g. 2/10, n/30)')}><input maxLength={40} value={doc.terms ?? ''} onChange={e => set({ terms: e.target.value })}/></Field>}
      {invoice && <Field label={t('Pajak', 'Tax')}><select value={doc.tax_code ?? ''} onChange={e => set({ tax_code: e.target.value || undefined })}>
        <option value="">{t('Ikut materi', 'Material default')}</option>{taxCodes.map(c => <option key={c.code} value={c.code}>{c.name}</option>)}</select></Field>}
      {doc.kind === 'purchase_invoice' && <Field label={t('Ongkos angkut', 'Freight')}><input inputMode="decimal" value={String(doc.freight ?? '')} onChange={e => set({ freight: e.target.value })}/></Field>}
      <Field label={t('Kode akun kas/bank (kosong = kas)', 'Cash/bank account (empty = cash)')}><input maxLength={20} value={doc.cash_account ?? ''} onChange={e => set({ cash_account: e.target.value || undefined })}/></Field>
    </div>
    {invoice && <label className="choice"><input type="checkbox" checked={!!doc.cash} onChange={e => set({ cash: e.target.checked })}/>{t('Tunai', 'Cash')}</label>}
    {!settle && <div className="table-scroll"><table className="doc-lines"><thead><tr>
      {invoice && <th>{t('Kode barang', 'Item code')}</th>}<th>{t('Kode akun (jasa/lawan)', 'Account (service/other)')}</th><th>{t('Keterangan', 'Description')}</th>
      {invoice && <th className="num">{t('Kuantitas', 'Qty')}</th>}<th className="num">{invoice ? t('Harga', 'Price') : t('Jumlah', 'Amount')}</th>{invoice && <th className="num">{t('Diskon %', 'Disc %')}</th>}{invoice && <th>{t('Pajak baris', 'Line tax')}</th>}<th/></tr></thead>
      <tbody>{lines.map((l, i) => <tr key={i}>
        {invoice && <td><input value={l.item_code ?? ''} onChange={e => setLine(i, { item_code: e.target.value || undefined })}/></td>}
        <td><input value={l.account_code ?? ''} onChange={e => setLine(i, { account_code: e.target.value || undefined })}/></td>
        <td><input value={l.description ?? ''} onChange={e => setLine(i, { description: e.target.value })}/></td>
        {invoice && <td><input inputMode="decimal" value={String(l.qty ?? '')} onChange={e => setLine(i, { qty: e.target.value })}/></td>}
        <td><input inputMode="decimal" value={String(l.price ?? '')} onChange={e => setLine(i, { price: e.target.value })}/></td>
        {invoice && <td><input inputMode="decimal" value={String(l.discount_pct ?? '')} onChange={e => setLine(i, { discount_pct: e.target.value })}/></td>}
        {invoice && <td><select value={l.tax_code ?? ''} aria-label={t('Pajak baris', 'Line tax')} onChange={e => setLine(i, { tax_code: e.target.value || undefined })}>
          <option value="">{t('Ikut nota', 'Same as document')}</option>{taxCodes.map(c => <option key={c.code} value={c.code}>{c.name}</option>)}</select></td>}
        <td><button type="button" className="icon-button" aria-label={t('Hapus baris', 'Remove line')} onClick={() => set({ lines: lines.filter((_, j) => j !== i) })}><Trash2 size={16}/></button></td>
      </tr>)}</tbody></table></div>}
    {!settle && <div className="actions"><button type="button" className="secondary" onClick={() => set({ lines: [...lines, { description: '', qty: '1', price: '' }] })}><Plus size={16}/>{t('Tambah baris', 'Add line')}</button></div>}
    {settle && <div className="table-scroll"><table className="doc-lines"><thead><tr><th>{t('Nomor faktur (atau Saldo awal)', 'Invoice number (or Saldo awal)')}</th>
      <th className="num">{t('Jumlah dilunasi (kosong = sisa)', 'Amount (empty = balance)')}</th><th className="num">{t('Potongan', 'Discount')}</th><th/></tr></thead>
      <tbody>{settles.map((s, i) => <tr key={i}>
        <td><input value={s.invoice ?? ''} onChange={e => setSettle(i, { invoice: e.target.value })}/></td>
        <td><input inputMode="decimal" value={String(s.amount ?? '')} onChange={e => setSettle(i, { amount: e.target.value || undefined })}/></td>
        <td><input inputMode="decimal" value={String(s.discount ?? '')} onChange={e => setSettle(i, { discount: e.target.value || undefined })}/></td>
        <td><button type="button" className="icon-button" aria-label={t('Hapus baris', 'Remove line')} onClick={() => set({ settles: settles.filter((_, j) => j !== i) })}><Trash2 size={16}/></button></td>
      </tr>)}</tbody></table></div>}
    {settle && <div className="actions"><button type="button" className="secondary" onClick={() => set({ settles: [...settles, { invoice: '' }] })}><Plus size={16}/>{t('Tambah faktur', 'Add invoice')}</button></div>}
    <Field label={t('Keterangan untuk murid', 'Note for students')}><input maxLength={400} value={doc.note ?? ''} onChange={e => set({ note: e.target.value || undefined })}/></Field>
  </details>
}
