// Langkah "Periksa hasil konversi": naskah soal (mis. paket UKK untuk MYOB) yang sudah diterjemahkan AI ke format KAS
// ditampilkan sebagai tabel yang bisa dibetulkan guru: data perusahaan, daftar akun, saldo awal, dan soal beserta kuncinya.
// Dari sini guru bisa menyimpan draf sebagai templat Excel KAS (dibuka lagi tanpa AI), membuat materi baru dari naskah,
// atau memasukkan soal dengan daftar akun materi yang sekarang.
import { BuktiEditor, NotaCard } from './NotaCard'
import { useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, FileDown, Plus, Trash2, X } from 'lucide-react'
import { AmountInput } from './AmountInput'
import { Field } from './ui'
import { accountStub, controlLine, draftIssues, editOpeningLines, kindLabels, matchCurrent, methodLabels, missingCodes, rupiah, stockLines, stockMethodLabels, stockValue, sum, type AssetMethod, type Draft, type DraftAsset, type DraftContact, type DraftItem, type DraftLine, type DraftStock, type Issue, type StockMethod } from './conversion'

type Tab = Issue['section'] | 'summary'
export type MaterialChoice = { title: string; addName: boolean; withReport: boolean; selfSetup: boolean }
const debitKinds = new Set(['asset', 'cost_of_sales', 'expense', 'other_expense'])
const emptyLine = (): DraftLine => ({ account_code: '', debit: '0', credit: '0' })
const typeLabels: Record<DraftItem['kind'], string> = { case: 'Jurnal', choice: 'Pilihan ganda', short: 'Isian' }

export function ConversionReview({ draft, year, current, aiMap, notes, busy, canMaterial, onChange, onDownload, onMaterial, onCurrent, onCancel }: {
  draft: Draft; year: number; current: { code: string; name: string }[]; aiMap: Map<string, string>; notes: string[]; busy: boolean
  canMaterial: boolean; onChange: (draft: Draft) => void; onDownload: () => void; onMaterial: (choice: MaterialChoice) => void
  onCurrent: (map: Map<string, string>) => void; onCancel: () => void
}) {
  const [tab, setTab] = useState<Tab>('summary')
  const [title, setTitle] = useState(() => (draft.company || draft.title || 'Materi dari naskah').slice(0, 80))
  const [addName, setAddName] = useState(true)
  const [withReport, setWithReport] = useState(!!draft.opening)
  const [selfSetup, setSelfSetup] = useState(false)
  const issues = useMemo(() => draftIssues(draft, year, current.map(a => a.code)), [draft, year, current])
  const map = useMemo(() => matchCurrent(draft, current, aiMap), [draft, current, aiMap])
  const count = (section: Issue['section']) => issues.filter(i => i.section === section).length
  const codes = draft.accounts.length ? draft.accounts : current.map(a => ({ code: a.code, name: a.name, kind: '', normal: 'debit' as const }))
  const cases = draft.items.filter(i => i.kind === 'case').length
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch })
  const setItem = (i: number, patch: Partial<DraftItem>) => set({ items: draft.items.map((x, n) => n === i ? { ...x, ...patch } : x) })
  const accountIssues = count('accounts') + count('opening') + count('contacts') + count('stock') + count('assets')
  const unmatched = draft.accounts.filter(a => !map.has(a.code)).length

  const tabs: [Tab, string, number][] = [
    ['summary', 'Ringkasan', 0], ['accounts', `Daftar akun (${draft.accounts.length})`, count('accounts')],
    ['opening', 'Saldo awal', count('opening')],
    ['contacts', `Piutang & utang (${(draft.contacts ?? []).length})`, count('contacts')],
    ['stock', `Persediaan awal (${(draft.stock ?? []).length})`, count('stock')],
    ['assets', `Aset tetap (${(draft.assets ?? []).length})`, count('assets')],
    ['items', `Soal (${draft.items.length})`, count('items')],
  ]
  const missing = missingCodes(draft)
  // Tombol cepat: akun yang dipakai kunci/saldo awal tetapi belum ada di daftar akun ditambahkan, guru tinggal mengisi namanya.
  const addMissing = missing.length > 0 && <div className="notice">
    <p>{`Akun ${missing.join(', ')} dipakai di kunci atau saldo awal tetapi belum ada di daftar akun naskah.`}</p>
    <div className="actions"><button type="button" className="secondary" onClick={() => { set({ accounts: [...draft.accounts, ...missing.map(accountStub)] }); setTab('accounts') }}>
      <Plus size={16}/>Tambahkan ke daftar akun lalu isi namanya</button></div></div>

  const lineTable = (lines: DraftLine[], change: (lines: DraftLine[]) => void, label: string) => {
    const d = sum(lines, 'debit'), c = sum(lines, 'credit')
    const edit = (i: number, patch: Partial<DraftLine>) => change(lines.map((l, n) => n === i ? { ...l, ...patch } : l))
    return <table className="convert-lines">
      <thead><tr><th>Akun</th><th>Debit</th><th>Kredit</th><th/></tr></thead>
      <tbody>{lines.map((l, i) => <tr key={i} className={l.account_code && !codes.some(a => a.code === l.account_code) ? 'bad' : ''}>
        <td><select value={l.account_code} aria-label={`${label} baris ${i + 1} akun`} onChange={e => edit(i, { account_code: e.target.value })}>
          <option value="">Pilih akun…</option>
          {l.account_code && !codes.some(a => a.code === l.account_code) && <option value={l.account_code}>{l.account_code} (tidak ada di daftar)</option>}
          {codes.map(a => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</select></td>
        <td><AmountInput aria-label={`${label} baris ${i + 1} debit`} value={l.debit === '0' ? '' : l.debit} onChange={v => edit(i, { debit: v || '0', ...(v && v !== '0' ? { credit: '0' } : {}) })}/></td>
        <td><AmountInput aria-label={`${label} baris ${i + 1} kredit`} value={l.credit === '0' ? '' : l.credit} onChange={v => edit(i, { credit: v || '0', ...(v && v !== '0' ? { debit: '0' } : {}) })}/></td>
        <td><button type="button" className="icon-button" aria-label={`Hapus baris ${i + 1}`} onClick={() => change(lines.filter((_, n) => n !== i))}><X size={14}/></button></td>
      </tr>)}</tbody>
      <tfoot><tr className={d === c && d > 0n ? 'ok' : 'bad'}><td><button type="button" className="link-button" onClick={() => change([...lines, emptyLine()])}><Plus size={14}/>Tambah baris</button></td>
        <td>{rupiah(d)}</td><td>{rupiah(c)}</td><td>{d === c && d > 0n ? <CheckCircle2 size={16}/> : <AlertTriangle size={16}/>}</td></tr></tfoot>
    </table>
  }

  const contacts = draft.contacts ?? [], assets = draft.assets ?? []
  const setContact = (c: DraftContact, patch: Partial<DraftContact>) => set({ contacts: contacts.map(x => x === c ? { ...x, ...patch } : x) })
  const contactTable = (kind: DraftContact['kind']) => {
    const mine = contacts.filter(c => c.kind === kind)
    const control = controlLine(draft, kind)
    const total = mine.reduce((t, c) => t + BigInt(Math.round(Number(c.amount || '0') * 100)), 0n)
    const who = kind === 'customer' ? 'pelanggan' : 'pemasok'
    return <div className="stack">
      <strong>{kind === 'customer' ? 'Piutang per pelanggan' : 'Utang per pemasok'}</strong>
      <p className="muted">{control
        ? `Rincian ini menjadi buku pembantu ${kind === 'customer' ? 'piutang' : 'utang'}. Totalnya harus sama dengan saldo akun ${control.account_code}.`
        : `Daftar ${who} dibuat di buku murid. Saldonya hanya masuk buku pembantu bila akun ${kind === 'customer' ? 'Piutang Usaha/Dagang' : 'Utang Usaha/Dagang'} ada di saldo awal.`}</p>
      {mine.length > 0 && <div className="convert-scroll"><table className="convert-lines convert-contacts">
        <thead><tr><th>Kode</th><th>Nama {who}</th><th>Saldo</th><th/></tr></thead>
        <tbody>{mine.map((c, i) => <tr key={i}>
          <td><input aria-label={`Kode ${who} ${i + 1}`} maxLength={20} value={c.code} onChange={e => setContact(c, { code: e.target.value.replace(/\s/g, '') })}/></td>
          <td><input aria-label={`Nama ${who} ${i + 1}`} maxLength={120} value={c.name} onChange={e => setContact(c, { name: e.target.value })}/></td>
          <td><AmountInput aria-label={`Saldo ${who} ${i + 1}`} value={c.amount === '0' ? '' : c.amount} onChange={v => setContact(c, { amount: v || '0' })}/></td>
          <td><button type="button" className="icon-button" aria-label={`Hapus ${who} ${i + 1}`} onClick={() => set({ contacts: contacts.filter(x => x !== c) })}><X size={14}/></button></td>
        </tr>)}</tbody>
        <tfoot><tr><td/><td>Total</td><td>{rupiah(total)}</td><td/></tr></tfoot>
      </table></div>}
      <div className="actions"><button type="button" className="link-button" onClick={() => set({ contacts: [...contacts, { kind, code: (kind === 'customer' ? 'P' : 'S') + String(mine.length + 1).padStart(2, '0'), name: '', amount: '0' }] })}>
        <Plus size={14}/>Tambah {who}</button></div>
    </div>
  }
  const setAsset = (a: DraftAsset, patch: Partial<DraftAsset>) => set({ assets: assets.map(x => x === a ? { ...x, ...patch } : x) })
  const accountPick = (a: DraftAsset, field: 'asset_account' | 'accum_account' | 'expense_account', label: string) =>
    <select aria-label={label} value={a[field]} onChange={e => setAsset(a, { [field]: e.target.value })}>
      <option value="">Pilih akun…</option>
      {a[field] && !codes.some(c => c.code === a[field]) && <option value={a[field]}>{a[field]} (tidak ada di daftar)</option>}
      {codes.map(c => <option key={c.code} value={c.code}>{c.code} {c.name}</option>)}</select>
  const assetTable = () => <div className="stack">
    <strong>Aset tetap</strong>
    <p className="muted">Aset lama ini dipasang di menu Aset tetap setiap murid (untuk jadwal penyusutan). Harga perolehannya sebaiknya sama dengan saldo awal akun asetnya.</p>
    {assets.length > 0 && <div className="convert-scroll"><table className="convert-lines convert-assets">
      <thead><tr><th>Kode</th><th>Nama aset</th><th>Tanggal beli</th><th>Harga perolehan</th><th>Nilai sisa</th><th>Umur (th)</th><th>Metode</th><th>Akun aset</th><th>Akun akumulasi</th><th>Akun beban</th><th/></tr></thead>
      <tbody>{assets.map((a, i) => <tr key={i}>
        <td><input aria-label={`Kode aset ${i + 1}`} maxLength={20} value={a.code} onChange={e => setAsset(a, { code: e.target.value.replace(/\s/g, '') })}/></td>
        <td><input aria-label={`Nama aset ${i + 1}`} maxLength={120} value={a.name} onChange={e => setAsset(a, { name: e.target.value })}/></td>
        <td><input type="date" aria-label={`Tanggal beli aset ${i + 1}`} value={a.acquired_on} onChange={e => setAsset(a, { acquired_on: e.target.value })}/></td>
        <td><AmountInput aria-label={`Harga perolehan aset ${i + 1}`} value={a.cost === '0' ? '' : a.cost} onChange={v => setAsset(a, { cost: v || '0' })}/></td>
        <td><AmountInput aria-label={`Nilai sisa aset ${i + 1}`} value={a.residual === '0' ? '' : a.residual} onChange={v => setAsset(a, { residual: v || '0' })}/></td>
        <td><input aria-label={`Umur aset ${i + 1}`} inputMode="numeric" value={a.life_years} onChange={e => setAsset(a, { life_years: e.target.value.replace(/[^\d]/g, '').slice(0, 2) })}/></td>
        <td><select aria-label={`Metode aset ${i + 1}`} value={a.method} onChange={e => setAsset(a, { method: e.target.value as AssetMethod })}>
          {Object.entries(methodLabels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
        <td>{accountPick(a, 'asset_account', `Akun aset ${i + 1}`)}</td>
        <td>{accountPick(a, 'accum_account', `Akun akumulasi aset ${i + 1}`)}</td>
        <td>{accountPick(a, 'expense_account', `Akun beban aset ${i + 1}`)}</td>
        <td><button type="button" className="icon-button" aria-label={`Hapus aset ${i + 1}`} onClick={() => set({ assets: assets.filter(x => x !== a) })}><X size={14}/></button></td>
      </tr>)}</tbody>
    </table></div>}
    <div className="actions"><button type="button" className="link-button" onClick={() => set({ assets: [...assets, { code: 'AT-' + String(assets.length + 1).padStart(2, '0'), name: '', acquired_on: '', cost: '0', residual: '0', life_years: '', method: 'straight_line', asset_account: '', accum_account: '', expense_account: '' }] })}>
      <Plus size={14}/>Tambah aset tetap</button></div>
  </div>

  const stock = draft.stock ?? []
  const setStock = (st: DraftStock, patch: Partial<DraftStock>) => set({ stock: stock.map(x => x === st ? { ...x, ...patch } : x) })
  const qtyText = (v: string) => v.replace(',', '.').replace(/[^\d.]/g, '').slice(0, 14)
  const stockTable = () => {
    const lines = stockLines(draft)
    const book = lines.reduce((t, l) => t + BigInt(Math.round(Number(l.debit || '0') * 100)) - BigInt(Math.round(Number(l.credit || '0') * 100)), 0n)
    const total = stock.reduce((t, st) => t + stockValue(st), 0n)
    return <div className="stack">
      <p className="muted">{`Barang ini dipasang di Kartu persediaan setiap murid sebagai saldo awal (barang masuk pada tanggal saldo awal).${lines.length ? ` Totalnya harus sama dengan saldo akun persediaan ${lines.map(l => l.account_code).join(', ')} (${rupiah(book)}).` : ''}`}</p>
      {stock.length > 0 && <div className="convert-scroll"><table className="convert-lines convert-stock">
        <thead><tr><th>Kode</th><th>Nama barang</th><th>Satuan</th><th>Metode</th><th>Jumlah</th><th>Harga per unit</th><th>Nilai</th><th/></tr></thead>
        <tbody>{stock.map((st, i) => <tr key={i}>
          <td><input aria-label={`Kode barang ${i + 1}`} maxLength={20} value={st.code} onChange={e => setStock(st, { code: e.target.value.replace(/\s/g, '') })}/></td>
          <td><input aria-label={`Nama barang ${i + 1}`} maxLength={120} value={st.name} onChange={e => setStock(st, { name: e.target.value })}/></td>
          <td><input aria-label={`Satuan barang ${i + 1}`} maxLength={20} value={st.unit} onChange={e => setStock(st, { unit: e.target.value })}/></td>
          <td><select aria-label={`Metode barang ${i + 1}`} value={st.method} onChange={e => setStock(st, { method: e.target.value as StockMethod })}>
            {Object.entries(stockMethodLabels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
          <td><input aria-label={`Jumlah barang ${i + 1}`} inputMode="decimal" value={st.qty === '0' ? '' : st.qty} onChange={e => setStock(st, { qty: qtyText(e.target.value) || '0' })}/></td>
          <td><AmountInput aria-label={`Harga per unit barang ${i + 1}`} value={st.unit_cost === '0' ? '' : st.unit_cost} onChange={v => setStock(st, { unit_cost: v || '0' })}/></td>
          <td>{rupiah(stockValue(st))}</td>
          <td><button type="button" className="icon-button" aria-label={`Hapus barang ${i + 1}`} onClick={() => set({ stock: stock.filter(x => x !== st) })}><X size={14}/></button></td>
        </tr>)}</tbody>
        <tfoot><tr className={!lines.length || total === book ? 'ok' : 'bad'}><td/><td>Total</td><td/><td/><td/><td/><td>{rupiah(total)}</td><td/></tr></tfoot>
      </table></div>}
      {!stock.length && <p className="muted">Naskah ini tidak memuat kartu atau daftar persediaan awal. Tambahkan bila perlu.</p>}
      <div className="actions"><button type="button" className="link-button" onClick={() => set({ stock: [...stock, { code: 'BRG-' + String(stock.length + 1).padStart(2, '0'), name: '', unit: 'unit', method: 'fifo', qty: '0', unit_cost: '0' }] })}>
        <Plus size={14}/>Tambah barang</button></div>
    </div>
  }

  const issueList = (section?: Issue['section']) => {
    const shown = section ? issues.filter(i => i.section === section) : issues
    if (!shown.length) return null
    return <ul className="convert-issues">{shown.slice(0, 12).map((i, n) => <li key={n}>
      <button type="button" className="link-button" onClick={() => setTab(i.section)}>{i.text}</button></li>)}
      {shown.length > 12 && <li>{`dan ${shown.length - 12} catatan lain.`}</li>}</ul>
  }

  return <div className="convert-review stack">
    <div className="convert-head">
      <div><strong>Periksa hasil konversi ke format KAS</strong>
        <p className="muted">{`${draft.company || 'Perusahaan tanpa nama'} · ${draft.accounts.length} akun · saldo awal ${draft.opening ? draft.opening.lines.length + ' baris' : 'tidak ada'}${contacts.length ? ` · ${contacts.length} pelanggan/pemasok` : ''}${stock.length ? ` · ${stock.length} barang persediaan` : ''}${assets.length ? ` · ${assets.length} aset tetap` : ''} · ${cases} soal jurnal, ${draft.items.length - cases} soal lain`}</p></div>
      <button type="button" className="icon-button" aria-label="Tutup tanpa memasukkan soal" disabled={busy} onClick={onCancel}><X size={16}/></button>
    </div>
    <p className={issues.length ? 'convert-status warn' : 'convert-status ok'}>
      {issues.length ? <><AlertTriangle size={16}/>{`${issues.length} catatan perlu dibetulkan. Ketuk catatan untuk membuka bagiannya.`}</>
        : <><CheckCircle2 size={16}/>Semua bagian rapi: akun lengkap, saldo awal seimbang, dan setiap kunci jurnal seimbang.</>}</p>
    <div className="convert-tabs" role="tablist">{tabs.map(([key, label, n]) => <button key={key} type="button" role="tab" aria-selected={tab === key}
      className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}{n > 0 && <span className="badge">{n}</span>}</button>)}</div>

    {tab === 'summary' && <div className="stack">
      {issueList()}
      {notes.length > 0 && <ul className="muted">{notes.map(n => <li key={n}>{n}</li>)}</ul>}
      <div className="fields">
        <Field label="Nama perusahaan"><input maxLength={100} value={draft.company} onChange={e => set({ company: e.target.value })}/></Field>
        <Field label="Jenis perusahaan"><select value={draft.template} onChange={e => set({ template: e.target.value as Draft['template'] })}>
          <option value="service">Perusahaan jasa</option><option value="trading">Perusahaan dagang</option><option value="manufacturing">Perusahaan manufaktur</option></select></Field>
      </div>
      <Field label="Judul tugas"><input maxLength={160} value={draft.title} onChange={e => set({ title: e.target.value })}/></Field>
      <Field label="Petunjuk untuk siswa (ketentuan soal)"><textarea rows={4} maxLength={4000} value={draft.instructions} onChange={e => set({ instructions: e.target.value })}/></Field>
    </div>}

    {tab === 'accounts' && <div className="stack">
      {issueList('accounts')}
      {!draft.accounts.length && <p className="muted">Naskah ini tidak punya daftar akun. Soal memakai daftar akun materi yang sekarang, atau tambahkan akunnya di sini.</p>}
      <div className="convert-scroll"><table className="convert-table">
        <thead><tr><th>Kode</th><th>Nama akun</th><th>Jenis</th><th>Saldo normal</th><th/></tr></thead>
        <tbody>{draft.accounts.map((a, i) => <tr key={i} className={issues.some(x => x.section === 'accounts' && x.index === i) ? 'bad' : ''}>
          <td><input aria-label={`Kode akun baris ${i + 1}`} value={a.code} maxLength={13} onChange={e => set({ accounts: draft.accounts.map((x, n) => n === i ? { ...x, code: e.target.value.trim() } : x) })}/></td>
          <td><input aria-label={`Nama akun baris ${i + 1}`} value={a.name} maxLength={120} onChange={e => set({ accounts: draft.accounts.map((x, n) => n === i ? { ...x, name: e.target.value } : x) })}/></td>
          <td><select aria-label={`Jenis akun baris ${i + 1}`} value={a.kind} onChange={e => set({ accounts: draft.accounts.map((x, n) => n === i ? { ...x, kind: e.target.value, normal: debitKinds.has(e.target.value) ? 'debit' : 'credit' } : x) })}>
            <option value="">Pilih…</option>{Object.entries(kindLabels).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
          <td><select aria-label={`Saldo normal baris ${i + 1}`} value={a.normal} onChange={e => set({ accounts: draft.accounts.map((x, n) => n === i ? { ...x, normal: e.target.value as 'debit' | 'credit' } : x) })}>
            <option value="debit">Debit</option><option value="credit">Kredit</option></select></td>
          <td><button type="button" className="icon-button" aria-label={`Hapus akun ${a.code}`} onClick={() => set({ accounts: draft.accounts.filter((_, n) => n !== i) })}><Trash2 size={14}/></button></td>
        </tr>)}</tbody>
      </table></div>
      <div className="actions"><button type="button" className="secondary" onClick={() => set({ accounts: [...draft.accounts, { code: '', name: '', kind: '', normal: 'debit' }] })}><Plus size={16}/>Tambah akun</button></div>
    </div>}

    {tab === 'opening' && <div className="stack">
      {addMissing}
      {issueList('opening')}
      {draft.opening ? <>
        <div className="fields">
          <Field label="Tanggal saldo awal"><input type="date" value={draft.opening.date} onChange={e => set({ opening: { ...draft.opening!, date: e.target.value } })}/></Field>
          <Field label="Keterangan"><input maxLength={120} value={draft.opening.label} onChange={e => set({ opening: { ...draft.opening!, label: e.target.value } })}/></Field>
        </div>
        <p className="muted">Saldo awal ini menjadi jurnal pembuka di perusahaan latihan setiap murid bila Bapak/Ibu membuat materi baru dari naskah.</p>
        <div className="convert-scroll">{lineTable(draft.opening.lines, lines => set({ opening: editOpeningLines(draft.opening!, lines) }), 'Saldo awal')}</div>
        <div className="actions"><button type="button" className="secondary" onClick={() => set({ opening: null, contacts: [], assets: [], stock: [] })}><Trash2 size={16}/>Tanpa saldo awal</button></div>
        <p className="muted">Rincian piutang/utang per nama, persediaan awal, dan aset tetap ada di tab masing-masing.</p>
      </> : <>
        <p className="muted">Naskah ini tidak punya neraca saldo yang terbaca. Murid mulai dari saldo nol.</p>
        <div className="actions"><button type="button" className="secondary" onClick={() => set({ opening: { date: `${year}-01-01`, label: 'Neraca saldo awal', lines: [emptyLine(), emptyLine()] } })}><Plus size={16}/>Isi saldo awal</button></div>
      </>}
    </div>}

    {tab === 'contacts' && <div className="stack">
      {issueList('contacts')}
      {contactTable('customer')}
      {contactTable('supplier')}
    </div>}

    {tab === 'stock' && <div className="stack">
      {issueList('stock')}
      {stockTable()}
    </div>}

    {tab === 'assets' && <div className="stack">
      {issueList('assets')}
      {assetTable()}
    </div>}

    {tab === 'items' && <div className="stack">
      {addMissing}
      {issueList('items')}
      {draft.items.map((item, i) => <div key={i} className={issues.some(x => x.section === 'items' && x.index === i) ? 'convert-item bad' : 'convert-item'}>
        <div className="convert-item-head"><strong>{`Soal ${i + 1}`}</strong><span className="muted">{typeLabels[item.kind]}</span>
          <button type="button" className="icon-button" aria-label={`Hapus soal ${i + 1}`} onClick={() => set({ items: draft.items.filter((_, n) => n !== i) })}><Trash2 size={14}/></button></div>
        <textarea rows={item.kind === 'case' ? 2 : 3} aria-label={`Teks soal ${i + 1}`} value={item.prompt} onChange={e => setItem(i, { prompt: e.target.value })}/>
        {item.kind === 'case' && <>
          <div className="fields">
            <Field label="Tanggal"><input type="date" value={item.tx_date} onChange={e => setItem(i, { tx_date: e.target.value })}/></Field>
            <Field label="Jurnal"><select value={item.entry_kind} onChange={e => setItem(i, { entry_kind: e.target.value as DraftItem['entry_kind'] })}>
              <option value="general">Umum</option><option value="adjusting">Penyesuaian</option></select></Field>
            <Field label="Poin"><input inputMode="numeric" value={item.points} onChange={e => setItem(i, { points: e.target.value.replace(/[^\d]/g, '') })}/></Field>
          </div>
          {item.document ? <div className="stack">
            <p className="muted">Soal Mode Transaksi: murid menginput nota ini. Kunci jurnalnya dihitung otomatis dari nota setelah soal dimasukkan ke tugas.</p>
            <NotaCard doc={item.document}/>
            <BuktiEditor doc={item.document} onChange={document => setItem(i, { document, tx_date: document.date })}/>
          </div> : <div className="convert-scroll">{lineTable(item.lines, lines => setItem(i, { lines }), `Soal ${i + 1}`)}</div>}
        </>}
        {item.kind === 'choice' && <div className="stack">{item.options.map((o, n) => <label key={n} className="choice">
          <input type="checkbox" checked={item.correct.includes(n)} aria-label={`Kunci pilihan ${'ABCDEF'[n]}`}
            onChange={e => setItem(i, { correct: e.target.checked ? [...item.correct, n].sort() : item.correct.filter(x => x !== n) })}/>
          <span>{'ABCDEF'[n]}.</span><input value={o} onChange={e => setItem(i, { options: item.options.map((x, k) => k === n ? e.target.value : x) })}/></label>)}</div>}
        {item.kind === 'short' && <Field label="Jawaban yang diterima (pisahkan dengan |)"><input value={item.accepted.join(' | ')}
          onChange={e => setItem(i, { accepted: e.target.value.split('|').map(a => a.trim()).filter(Boolean) })}/></Field>}
      </div>)}
    </div>}

    <div className="convert-actions stack">
      <div className="doc-choice stack">
        <strong>Simpan hasil konversi</strong>
        <p className="muted">Unduh sebagai templat Excel KAS. Berkas ini bisa diubah di Excel dan diimpor lagi kapan saja tanpa AI, untuk kelas lain atau tahun depan.</p>
        <div className="actions"><button type="button" className="secondary" disabled={busy} onClick={onDownload}><FileDown size={16}/>Unduh templat KAS (Excel)</button></div>
      </div>
      {draft.accounts.length > 0 && <div className="doc-choice stack">
        <strong>Buat materi baru dari naskah (disarankan untuk UKK)</strong>
        <p className="muted">{`Setiap murid mendapat perusahaan latihan dengan ${draft.accounts.length} akun${draft.opening ? ', saldo awal' : ''}${contacts.length ? ', pelanggan/pemasok' : ''}${stock.length ? ', persediaan awal' : ''}${assets.length ? ', aset tetap' : ''}. Tugas ini memakai materi tersebut.`}</p>
        <div className="fields"><Field label="Nama materi"><input maxLength={80} value={title} onChange={e => setTitle(e.target.value)}/></Field></div>
        <label className="choice"><input type="checkbox" checked={addName} onChange={e => setAddName(e.target.checked)}/>Tambahkan nama murid di belakang nama perusahaan</label>
        {draft.opening && <label className="choice"><input type="checkbox" checked={withReport} onChange={e => setWithReport(e.target.checked)}/>Tambah soal laporan keuangan (laba rugi, perubahan modal, neraca)</label>}
        <label className="choice"><input type="checkbox" checked={selfSetup} onChange={e => setSelfSetup(e.target.checked)}/>Murid mengisi data awal sendiri (daftar akun, saldo awal, piutang, utang, persediaan, aset tetap), dinilai otomatis dengan soal "Siapkan data awal"</label>
        <div className="actions"><button type="button" className="primary" disabled={busy || !canMaterial || issues.length > 0 || !title.trim()}
          onClick={() => onMaterial({ title: title.trim(), addName, withReport: withReport && !!draft.opening, selfSetup })}>Buat materi dan masukkan soal</button>
          {issues.length > 0 && <span className="muted">Betulkan catatan di atas dulu.</span>}
          {!canMaterial && <span className="muted">Simpan tugas di kelas dulu.</span>}</div>
      </div>}
      <div className="doc-choice stack">
        <strong>Pakai daftar akun materi yang sekarang</strong>
        <p className="muted">{draft.accounts.length
          ? `Kode akun naskah di kunci diganti ke akun yang sama artinya (${map.size} punya padanan${unmatched ? `, ${unmatched} belum` : ''}). Saldo awal naskah tidak dipasang.`
          : 'Soal dimasukkan dengan kode akun apa adanya.'}</p>
        <div className="actions"><button type="button" className="secondary" disabled={busy || count('items') > 0 || !draft.items.length} onClick={() => onCurrent(map)}>Masukkan soal dengan akun sekarang</button>
          {accountIssues > 0 && count('items') === 0 && <span className="muted">Catatan daftar akun dan saldo awal tidak berpengaruh di pilihan ini.</span>}</div>
      </div>
    </div>
  </div>
}
