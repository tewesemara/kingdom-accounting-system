// Buku besar murid di dalam tugas dua tahap: setelah jurnal dikumpulkan, murid melihat buku besarnya sendiri di halaman tugas
// untuk menyusun neraca saldo dan laporan. Tugas/ujian: dari jurnal yang sudah diposting ke perusahaan latihan.
// Latihan mandiri: jurnal tidak diposting, jadi jawaban jurnal murid ditambahkan di sini sebagai catatan sementara.
import { useContext, useEffect, useMemo, useState } from 'react'
import { supabase, unwrap, type Account } from './data'
import { cents, formatMoney } from './money'
import { DataTable, Language, Notice, errorText, useT } from './ui'

export type LedgerEntry = { id: string; date: string; memo: string; kind: string; lines: { account_code: string; debit: string; credit: string }[] }
type Row = { key: string; date: string; memo: string; kind: string; debit: bigint; credit: bigint; balance: bigint }

const kindLabel: Record<string, [string, string]> = {
  opening: ['Saldo awal', 'Opening'], adjusting: ['Penyesuaian', 'Adjusting'], closing: ['Penutup', 'Closing'], reversal: ['Pembalik', 'Reversal'],
}

// Saldo berjalan per akun: debit menambah, kredit mengurangi; tanda D/K mengikuti sisi saldonya.
export function ledgerRows(entries: LedgerEntry[], code: string): Row[] {
  let balance = 0n
  return [...entries].sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'opening' ? -1 : b.kind === 'opening' ? 1 : 0))
    .flatMap(e => e.lines.filter(l => l.account_code === code).map((l, i) => {
      const debit = cents(l.debit || '0'), credit = cents(l.credit || '0')
      balance += debit - credit
      return { key: `${e.id}:${i}`, date: e.date, memo: e.memo, kind: e.kind, debit, credit, balance }
    }))
}

export function StudentLedger({ company, through, extra, accounts }: { company: string | null; through: string; extra: LedgerEntry[]; accounts: Account[] }) {
  const db = supabase!
  const t = useT()
  const language = useContext(Language)
  const money = (v: bigint) => formatMoney(v, language)
  const [posted, setPosted] = useState<LedgerEntry[] | null>(null)
  const [error, setError] = useState('')
  const [account, setAccount] = useState('')
  useEffect(() => {
    let live = true
    if (!company) { setPosted([]); return }
    void (async () => {
      try {
        const heads = unwrap(await db.from('journal_entries').select('id,entry_date,memo,kind').eq('company_id', company)
          .lte('entry_date', through).order('entry_date').limit(1000)) as { id: string; entry_date: string; memo: string; kind: string }[]
        const lines: { entry_id: string; line_no: number; account_code: string; debit: string; credit: string }[] = []
        for (let i = 0; i < heads.length; i += 150) {
          const ids = heads.slice(i, i + 150).map(h => h.id)
          lines.push(...unwrap(await db.from('journal_lines').select('entry_id,line_no,account_code,debit::text,credit::text')
            .eq('company_id', company).in('entry_id', ids).order('line_no')) as typeof lines)
        }
        if (!live) return
        setPosted(heads.map(h => ({ id: h.id, date: h.entry_date, memo: h.memo, kind: h.kind,
          lines: lines.filter(l => l.entry_id === h.id).map(l => ({ account_code: l.account_code, debit: l.debit, credit: l.credit })) })))
      } catch (e) { if (live) setError(errorText(t, e instanceof Error ? e.message : String(e))) }
    })()
    return () => { live = false }
  }, [company, through]) // eslint-disable-line react-hooks/exhaustive-deps
  const entries = useMemo(() => [...(posted ?? []), ...extra.filter(e => e.date <= through)], [posted, extra, through])
  const used = useMemo(() => {
    const codes = new Set(entries.flatMap(e => e.lines.map(l => l.account_code)))
    return [...codes].sort().map(code => ({ code, name: (() => { const a = accounts.find(x => x.code === code); return a ? t(a.name, a.name_en) : '' })() }))
  }, [entries, accounts]) // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = used.some(u => u.code === account) ? account : used[0]?.code ?? ''
  const rows = chosen ? ledgerRows(entries, chosen) : []
  const side = (v: bigint) => v === 0n ? '0' : `${money(v < 0n ? -v : v)} ${v > 0n ? t('(D)', '(Dr)') : t('(K)', '(Cr)')}`
  return <section className="student-ledger stack">
    <h3>{t('Buku besar Anda', 'Your general ledger')}</h3>
    {error && <Notice error>{error}</Notice>}
    {posted === null && !error && <p role="status">{t('Memuat buku besar…', 'Loading ledger…')}</p>}
    {posted !== null && !used.length && <p className="muted">{t('Belum ada jurnal di buku besar.', 'No journals in the ledger yet.')}</p>}
    {used.length > 0 && <>
      <label className="field"><span>{t('Akun', 'Account')}</span>
        <select value={chosen} onChange={e => setAccount(e.target.value)}>
          {used.map(u => <option key={u.code} value={u.code}>{u.code} · {u.name}</option>)}</select></label>
      <DataTable headers={[t('Tanggal', 'Date'), t('Keterangan', 'Description'), t('Debit', 'Debit'), t('Kredit', 'Credit'), t('Saldo', 'Balance')]}
        rows={rows.map(r => ({ key: r.key, cells: [new Date(r.date + 'T00:00').toLocaleDateString(),
          <span>{r.memo}{kindLabel[r.kind] && <> <span className={r.kind === 'adjusting' ? 'badge warn' : 'badge'}>{t(...kindLabel[r.kind])}</span></>}</span>,
          r.debit ? money(r.debit) : '', r.credit ? money(r.credit) : '', side(r.balance)] }))}/>
      <div className="actions">{used.map(u => <button key={u.code} type="button" className={u.code === chosen ? 'chip active' : 'chip'} onClick={() => setAccount(u.code)}>{u.code}</button>)}</div>
    </>}
  </section>
}
