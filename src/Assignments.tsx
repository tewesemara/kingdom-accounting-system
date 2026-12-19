import { Fragment, useContext, useEffect, useRef, useState } from 'react'
import { ArrowLeft, CheckCircle2, CircleX, Clock, FileSpreadsheet, Library, Plus, Trash2 } from 'lucide-react'
import { noSubject } from './subjects'
import { supabase, unwrap, type Account, type Classroom, type CpElement, type School } from './data'
import { cents, formatMoney } from './money'
import { tkaAkl, ukkDagang, ukkJasa, ukkPemerintah } from './ukk'
import { NotaImage, QuestionTools, isAccountingSubject } from './QuestionTools'
import { ActionForm, DataTable, Field, Language, Notice, errorText, useT } from './ui'
import { splitScore } from './scoreSplit'
import { ReportAnswerForm, SharedTrialBalance, showsTrial, trialKeyOf, collectReport, emptyReport, reportNames, reportPrompts, reportTotals, sectionNames, totalNames, type ReportAnswer, type ReportDetail, type ReportSpec, type ReportType } from './ReportQuestion'
import { AmountInput } from './AmountInput'
import { StudentLedger, type LedgerEntry } from './StudentLedger'
import { buktiKeys, buktiMenus, buktiPrompt, cleanBukti, type Bukti, type MaterialContext } from './bukti'
import { BuktiEditor, NotaCard } from './NotaCard'
import { Transaksi } from './Transaksi'
import type { NotaContext } from './QuestionTools'
import { answerKeySheets, type ReportKey } from './answerKeyExport'

type Status = 'draft' | 'published' | 'closed'
type Assignment = { id: string; class_id: string; title: string; instructions: string; due_at: string | null; status: Status; final_points: string
  mode: 'task' | 'exam' | 'practice'; duration_minutes: number | null; shuffle: boolean; material_id: string | null; subject: string | null; work_mode?: 'journal' | 'transaction' | 'mixed'; key_after_submit?: boolean }
const assignmentColumns = 'id,class_id,title,instructions,due_at,status,final_points,mode,duration_minutes,shuffle,material_id,subject,work_mode,key_after_submit'
type Material = { id: string; title: string; self_setup?: boolean }
type ItemKind = 'case' | 'choice' | 'short' | 'report' | 'setup'
// Bagian soal "Siapkan data awal" (kas_051).
type SetupSection = 'accounts' | 'opening' | 'contacts' | 'stock' | 'assets'
const setupSections: [SetupSection, string, string][] = [
  ['accounts', 'Daftar akun (kode, nama, jenis)', 'Chart of accounts'], ['opening', 'Neraca saldo awal (tanggal dan saldo tiap akun)', 'Opening trial balance'],
  ['contacts', 'Piutang per pelanggan dan utang per pemasok', 'Customer and supplier balances'], ['stock', 'Persediaan awal per barang', 'Opening stock'],
  ['assets', 'Aset tetap (tanggal beli, harga, umur, metode)', 'Fixed assets'],
]
const setupPrompt = 'Siapkan data awal perusahaan sesuai naskah soal di menu Data awal: daftar akun, neraca saldo awal, piutang per pelanggan, utang per pemasok, persediaan awal, dan aset tetap. Nilai dihitung otomatis saat tugas dikumpulkan.'
type Item = { item_no: number; kind: ItemKind; prompt: string; tx_date: string | null; options: string[] | null; points: string; cp_element: string | null; entry_kind: 'general' | 'adjusting'; multi: boolean; image_path: string | null; report: ReportSpec | null; document: Bukti | null; setup?: { sections: SetupSection[] } | null }
type KeyLine = { account_code: string; debit: string; credit: string }
type Key = { item_no: number; answer: { lines?: KeyLine[]; choice?: number; choices?: number[]; accepted?: string[] } }
type Answer = { lines?: KeyLine[]; choice?: number; choices?: number[]; text?: string; report?: ReportAnswer; document_id?: string; number?: string }
type Submission = {
  assignment_id: string; status: 'draft' | 'submitted'; answers: Record<string, Answer>; auto_score: string | null; max_score: string | null
  final_earned: string | null; teacher_grade: string | null; teacher_note: string | null; submitted_at: string | null; started_at: string | null
  journal_posted_at: string | null
}
const submissionColumns = 'assignment_id,status,answers,auto_score,max_score,final_earned,teacher_grade,teacher_note,submitted_at,started_at,journal_posted_at'
type Scored = { item_no: number; earned: string; possible: string; correct: boolean; detail?: ReportDetail | Record<string, unknown> }
type Result = {
  student_id: string; display_name: string; status: string; auto_score: string | null; max_score: string | null
  auto_grade: string | null; teacher_grade: string | null; final_grade: string | null; teacher_note: string | null; submitted_at: string | null
  started_at: string | null
}
type BankRow = { id: string; owner_id: string; kind: ItemKind; cp_element: string | null; prompt: string; item: Payload; shared: boolean; created_at: string }
type Payload = { kind: ItemKind; prompt: string; points: string; cp_element: string | null; tx_date?: string; options?: string[]; entry_kind?: 'general' | 'adjusting'; image?: string; report?: ReportSpec; document?: Bukti; setup?: { sections: SetupSection[] }
  answer: { lines?: KeyLine[]; choice?: number; choices?: number[]; accepted?: string[] } }
type Line = { key: string; account_code: string; debit: string; credit: string }
type Draft = {
  key: string; kind: ItemKind; prompt: string; points: string; tx_date: string; lines: Line[]
  options: string[]; choice: number; multi: boolean; choices: number[]; accepted: string; cp_element: string; entry_kind: 'general' | 'adjusting'; image: string
  report: { type: ReportType; source: 'student' | 'key'; from: string; to: string; show_trial: boolean; trial: Line[] }
  // Soal Mode Transaksi: nota yang diinput murid. autoKey = kunci dihitung otomatis dari nota (berhenti bila guru mengubah kuncinya sendiri).
  document: Bukti | null; autoKey: boolean
  setup: SetupSection[]
}
type CpRow = { student_id: string; display_name: string; cp_element: string; earned: string; possible: string; percent: string | null; items: number }

const amountPattern = /^[0-9]{1,18}([.,][0-9]{1,2})?$/
const normalize = (amount: string) => (amount.trim() || '0').replace(',', '.')
const newLine = (): Line => ({ key: crypto.randomUUID(), account_code: '', debit: '', credit: '' })
const toLines = (lines?: KeyLine[]): Line[] => lines?.length
  ? lines.map(l => ({ key: crypto.randomUUID(), account_code: l.account_code, debit: l.debit === '0' ? '' : l.debit, credit: l.credit === '0' ? '' : l.credit }))
  : [newLine(), newLine()]
const fromLines = (lines: Line[]): KeyLine[] => lines
  .filter(l => l.account_code || l.debit.trim() || l.credit.trim())
  .map(l => ({ account_code: l.account_code.trim(), debit: normalize(l.debit), credit: normalize(l.credit) }))
const newReport = (type: ReportType = 'income', year = new Date().getFullYear(), show_trial = type !== 'trial'): Draft['report'] =>
  ({ type, source: 'student', from: `${year}-01-01`, to: `${year}-12-31`, show_trial, trial: [newLine(), newLine()] })
const toReport = (spec: ReportSpec | null | undefined): Draft['report'] => !spec ? newReport()
  : spec.source === 'key' ? { ...newReport(spec.type), source: 'key', trial: toLines(spec.trial) }
  : { type: spec.type, source: 'student', from: spec.from, to: spec.to, show_trial: spec.show_trial, trial: [newLine(), newLine()] }
const newDraft = (kind: ItemKind, year?: number, type?: ReportType): Draft => ({
  key: crypto.randomUUID(), kind, prompt: kind === 'report' ? reportPrompts[type ?? 'income'] : kind === 'setup' ? setupPrompt : '', points: kind === 'case' ? '10' : kind === 'report' || kind === 'setup' ? '20' : '5',
  tx_date: '', lines: [newLine(), newLine()],
  options: ['', '', '', ''], choice: 0, multi: false, choices: [], accepted: '', cp_element: '', entry_kind: 'general', image: '',
  report: newReport(type, year), document: null, autoKey: false, setup: setupSections.map(([k]) => k),
})
const itemColumns = 'item_no,kind,prompt,tx_date,options,points,cp_element,entry_kind,multi,image_path,report,document,setup'
const toPayload = (d: Draft): Payload => ({
  kind: d.kind, prompt: d.prompt, points: d.points.replace(',', '.'), cp_element: d.cp_element || null,
  ...(d.kind === 'case' ? { tx_date: d.tx_date, entry_kind: d.entry_kind, ...(d.image ? { image: d.image } : {}), ...(d.document ? { document: cleanBukti(d.document) ?? d.document } : {}), answer: { lines: fromLines(d.lines) } } : {}),
  ...(d.kind === 'choice' ? choicePayload(d) : {}),
  ...(d.kind === 'short' ? { answer: { accepted: d.accepted.split('\n').map(a => a.trim()).filter(Boolean) } } : {}),
  ...(d.kind === 'report' ? { answer: {}, report: d.report.source === 'key'
    ? { type: d.report.type, source: 'key', trial: fromLines(d.report.trial) }
    : { type: d.report.type, source: 'student', from: d.report.from, to: d.report.to, show_trial: d.report.show_trial } } : {}),
  ...(d.kind === 'setup' ? { answer: {}, setup: { sections: d.setup } } : {}),
} as Payload)
// Pilihan kosong dibuang; indeks kunci dipetakan ulang ke urutan pilihan yang tersisa.
function choicePayload(d: Draft) {
  const kept = d.options.map((o, i) => [o.trim(), i] as const).filter(([o]) => o)
  const at = (i: number) => kept.findIndex(([, j]) => j === i)
  return { options: kept.map(([o]) => o), answer: d.multi ? { choices: d.choices.map(at).filter(i => i >= 0).sort((a, b) => a - b) } : { choice: at(d.choice) } }
}
const fromPayload = (p: Payload): Draft => ({
  key: crypto.randomUUID(), kind: p.kind, prompt: p.prompt, points: String(Number(p.points)), tx_date: p.tx_date ?? '',
  lines: toLines(p.answer.lines), options: p.options?.length ? [...p.options] : ['', '', '', ''], choice: p.answer.choice ?? 0,
  multi: Array.isArray(p.answer.choices), choices: p.answer.choices ?? [],
  accepted: (p.answer.accepted ?? []).join('\n'), cp_element: p.cp_element ?? '', entry_kind: p.entry_kind ?? 'general', image: p.image ?? '',
  report: toReport(p.report), document: p.kind === 'case' ? p.document ?? null : null, autoKey: p.kind === 'case' && !!p.document,
  setup: p.setup?.sections?.length ? [...p.setup.sections] : setupSections.map(([k]) => k),
  ...(p.kind === 'case' && p.document ? { prompt: buktiPrompt(p.document), tx_date: p.document.date } : {}),
})
// Urutan acak yang tetap untuk satu siswa (ujian dengan opsi acak).
function seeded(seed: string) {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619) }
  return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return (h >>> 0) / 4294967296 }
}
function shuffled<T>(list: T[], seed: string): T[] {
  const random = seeded(seed), out = [...list]
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]] }
  return out
}
async function exportSheets(name: string, sheets: import('./excel').Sheet[]) {
  const { workbook, download } = await import('./excel')
  download(workbook(sheets), name.replace(/[\\/:*?"<>|]+/g, ' ').trim() + '.xlsx')
}
function useCpElements() {
  const [elements, setElements] = useState<CpElement[]>([])
  useEffect(() => {
    let live = true
    void supabase!.from('cp_elements').select('code,phase,name,sort').order('sort').then(r => { if (live) setElements((r.data ?? []) as CpElement[]) })
    return () => { live = false }
  }, [])
  return elements
}
function CpSelect({ value, onChange, elements }: { value: string; onChange: (v: string) => void; elements: CpElement[] }) {
  const t = useT()
  return <Field label={t('Elemen CP', 'Curriculum element')}><select value={value} onChange={e => onChange(e.target.value)}>
    <option value="">{t('— tanpa label —', '— no label —')}</option>
    {(['E', 'F'] as const).map(phase => <optgroup key={phase} label={t('Fase ', 'Phase ') + phase}>
      {elements.filter(e => e.phase === phase).map(e => <option key={e.code} value={e.code}>{e.code} · {e.name}</option>)}
    </optgroup>)}
  </select></Field>
}
const percent = (value: string | null) => value === null ? '—' : String(Number(value))
const statusNames: Record<string, [string, string]> = {
  draft: ['Draf', 'Draft'], published: ['Diterbitkan', 'Published'], closed: ['Ditutup', 'Closed'],
  submitted: ['Dikumpulkan', 'Submitted'], not_started: ['Belum mulai', 'Not started'], working: ['Sedang mengerjakan', 'In progress'],
  journals: ['Jurnal dikumpulkan, laporan belum', 'Journals in, reports pending'],
}
const kindNames: Record<ItemKind, [string, string]> = {
  case: ['Studi kasus (jurnal)', 'Case study (journal)'], choice: ['Pilihan ganda', 'Multiple choice'], short: ['Isian singkat', 'Short answer'],
  report: ['Susun laporan keuangan', 'Prepare financial statements'], setup: ['Siapkan data awal', 'Set up opening data'],
}
const workModeNames: Record<string, [string, string]> = { journal: ['Mode Jurnal', 'Journal mode'], transaction: ['Mode Transaksi', 'Transaction mode'], mixed: ['Jurnal + Transaksi', 'Journal + Transaction'] }
// Cara mengerjakan tugas mengikuti isi soal: soal bernota dikerjakan di Mode Transaksi, soal jurnal biasa di Mode Jurnal.
type WorkMode = 'journal' | 'transaction' | 'mixed'
function useWorkModes(list: Assignment[]) {
  const [modes, setModes] = useState<Record<string, WorkMode>>({})
  const ids = list.map(a => a.id).join(',')
  useEffect(() => {
    if (!ids) { setModes({}); return }
    let live = true
    void (async () => {
      try {
        const rows = unwrap(await supabase!.from('assignment_items').select('assignment_id,kind,nota:document->>number')
          .in('assignment_id', ids.split(',')).eq('kind', 'case')) as { assignment_id: string; nota: string | null }[]
        const count: Record<string, [number, number]> = {}
        for (const r of rows) { const c = count[r.assignment_id] ??= [0, 0]; c[0]++; if (r.nota) c[1]++ }
        const next: Record<string, WorkMode> = {}
        for (const id of ids.split(',')) { const [cases, docs] = count[id] ?? [0, 0]; next[id] = docs === 0 ? 'journal' : docs === cases ? 'transaction' : 'mixed' }
        if (live) setModes(next)
      } catch { /* label tetap memakai nilai tersimpan */ }
    })()
    return () => { live = false }
  }, [ids])
  return (a: Assignment): WorkMode => modes[a.id] ?? a.work_mode ?? 'journal'
}
const badgeClass = (status: string) => status === 'published' || status === 'submitted' ? 'badge good' : status === 'draft' ? 'badge warn' : 'badge'

function useFailure() {
  const t = useT()
  const [error, setError] = useState('')
  const fail = (e: unknown) => setError(errorText(t, e instanceof Error ? e.message : String(e)))
  return { error, setError, fail }
}

function LineEditor({ lines, setLines, accounts, readOnly = false, label }: {
  lines: Line[]; setLines: (lines: Line[]) => void; accounts: Account[]; readOnly?: boolean; label: string
}) {
  const t = useT()
  const language = useContext(Language)
  const listId = 'acc-' + label.replace(/\W/g, '')
  const total = (side: 'debit' | 'credit') => lines.reduce((sum, l) => amountPattern.test(l[side].trim()) ? sum + cents(normalize(l[side])) : sum, 0n)
  const update = (key: string, field: 'account_code' | 'debit' | 'credit', value: string) =>
    setLines(lines.map(l => l.key === key ? { ...l, [field]: value } : l))
  const postable = accounts.filter(a => !a.is_header && a.is_active !== false)
  const balanced = total('debit') === total('credit') && total('debit') > 0n
  return <div className="stack assignment-lines">
    {accounts.length > 0 && <datalist id={listId}>{postable.map(a => <option key={a.code} value={a.code}>{t(a.name, a.name_en)}</option>)}</datalist>}
    {lines.map((line, index) => <div className="journal-line" key={line.key}>
      <Field label={t('Akun', 'Account') + ' ' + (index + 1)}>{postable.length && !readOnly
        ? <select value={line.account_code} onChange={e => update(line.key, 'account_code', e.target.value)}>
            <option value="">{t('Pilih akun', 'Choose account')}</option>
            {!postable.some(a => a.code === line.account_code) && line.account_code && <option value={line.account_code}>{line.account_code}</option>}
            {postable.map(a => <option key={a.code} value={a.code}>{a.code} · {t(a.name, a.name_en)}</option>)}</select>
        : <input value={line.account_code} readOnly={readOnly} list={listId} placeholder="1-1100" onChange={e => update(line.key, 'account_code', e.target.value)}/>}</Field>
      <Field label={t('Debit', 'Debit')}><AmountInput calculator readOnly={readOnly} value={line.debit} placeholder="0" onChange={v => update(line.key, 'debit', v)}/></Field>
      <Field label={t('Kredit', 'Credit')}><AmountInput calculator readOnly={readOnly} value={line.credit} placeholder="0" onChange={v => update(line.key, 'credit', v)}/></Field>
      {!readOnly && <button className="icon-button" type="button" disabled={lines.length <= 2} aria-label={t('Hapus baris', 'Remove line') + ' ' + (index + 1)}
        onClick={() => setLines(lines.filter(l => l.key !== line.key))}><Trash2 size={17}/></button>}
    </div>)}
    <div className="actions spread">
      {!readOnly ? <button type="button" className="secondary" disabled={lines.length >= 50} onClick={() => setLines([...lines, newLine()])}>
        <Plus size={16}/>{t('Tambah baris', 'Add line')}</button> : <span/>}
      <span>{t('Debit', 'Debit')} <strong>{formatMoney(total('debit'), language)}</strong> · {t('Kredit', 'Credit')} <strong>{formatMoney(total('credit'), language)}</strong>
        {' '}<span className={balanced ? 'badge good' : 'badge warn'}>{balanced ? t('Seimbang', 'Balanced') : t('Belum seimbang', 'Not balanced')}</span></span>
    </div>
  </div>
}

function KeyLines({ lines }: { lines: KeyLine[] }) {
  const t = useT()
  const language = useContext(Language)
  const money = (v: string) => v === '0' || v === '0.00' ? '' : formatMoney(cents(v), language)
  return <DataTable headers={[t('Akun', 'Account'), t('Debit', 'Debit'), t('Kredit', 'Credit')]}
    rows={lines.map((l, i) => ({ key: String(i), cells: [l.account_code, money(l.debit), money(l.credit)] }))}/>
}

// Pilihan mata pelajaran dari daftar yang diketik guru untuk kelas ini. Mata pelajaran lama di luar daftar tetap ditampilkan agar tidak hilang.
function SubjectSelect({ value, onChange, options, small = false }: { value: string; onChange: (v: string) => void; options: string[]; small?: boolean }) {
  const t = useT()
  return <select className={small ? 'subject-select' : undefined} value={value} onChange={e => onChange(e.target.value)}
    aria-label={t('Mata pelajaran', 'Subject')} title={t('Mata pelajaran', 'Subject')}>
    <option value="">{t(...noSubject)}</option>
    {value && !options.includes(value) && <option value={value}>{value}</option>}
    {options.map(name => <option key={name} value={name}>{name}</option>)}
  </select>
}

// ---------------------------------------------------------------- Guru
function Editor({ assignment, classroom, subjects, onDone }: { assignment: Assignment | null; classroom: string; subjects: string[]; onDone: () => void }) {
  const db = supabase!
  const t = useT()
  const [title, setTitle] = useState(assignment?.title ?? '')
  const [instructions, setInstructions] = useState(assignment?.instructions ?? '')
  // Editor dibuka dari atas; soal baru hasil Buat soal otomatis/impor ditampilkan mulai dari soal pertamanya (bukan baris paling bawah).
  const [jumpTo, setJumpTo] = useState('')
  useEffect(() => { window.scrollTo({ top: 0 }) }, [])
  useEffect(() => {
    if (!jumpTo) return
    const timer = setTimeout(() => document.getElementById('q-' + jumpTo)?.scrollIntoView({ block: 'start' }), 0)
    return () => clearTimeout(timer)
  }, [jumpTo])
  const [due, setDue] = useState(assignment?.due_at ? toLocalInput(assignment.due_at) : '')
  const [finalPoints, setFinalPoints] = useState(assignment ? String(Number(assignment.final_points)) : '10')
  const [mode, setMode] = useState<Assignment['mode']>(assignment?.mode ?? 'task')
  const [minutes, setMinutes] = useState(String(assignment?.duration_minutes ?? 60))
  const [shuffle, setShuffle] = useState(assignment?.shuffle ?? false)
  // Kunci jawaban terbuka bagi murid segera setelah ia mengumpulkan (bahan belajar). Hanya bila guru memilihnya; bawaan mati.
  const [keyAfter, setKeyAfter] = useState(Boolean(assignment?.key_after_submit))
  const [material, setMaterial] = useState(assignment?.material_id ?? '')
  const [subject, setSubject] = useState(assignment?.subject ?? '')
  const [materials, setMaterials] = useState<Material[]>([])
  const [picking, setPicking] = useState(false)
  const [bankMessage, setBankMessage] = useState('')
  const [drafts, setDrafts] = useState<Draft[]>([])
  // Selama tabel periksa naskah/AI terbuka, formulir soal disembunyikan agar soal kosong tidak tampak di bawah tabel periksa.
  const [reviewing, setReviewing] = useState(false)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [year, setYear] = useState(new Date().getFullYear())
  // Isi materi untuk kunci soal Mode Transaksi: sistem persediaan, kode pajak, persediaan awal, saldo pelanggan/pemasok.
  const [notaContext, setNotaContext] = useState<NotaContext>({ contacts: [], stock: [], inventory: 'periodic', taxCode: 'PPN' })
  const [keyNotes, setKeyNotes] = useState<Record<string, string[]>>({})
  const [aiHint, setAiHint] = useState<{ inventory?: string; tax?: string }>({})
  const [ready, setReady] = useState(!assignment)
  const elements = useCpElements()
  const { error, fail } = useFailure()
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const list = unwrap(await db.from('class_materials').select('id,title,self_setup').eq('class_id', classroom).order('created_at')) as Material[]
        if (live) setMaterials(list)
        if (assignment) {
          const [items, keys] = await Promise.all([
            db.from('assignment_items').select(itemColumns).eq('assignment_id', assignment.id).order('item_no'),
            db.from('assignment_keys').select('item_no,answer').eq('assignment_id', assignment.id),
          ])
          const keyed = new Map((unwrap(keys) as Key[]).map(k => [k.item_no, k.answer]))
          if (!live) return
          setDrafts((unwrap(items) as Item[]).map(item => {
            const key = keyed.get(item.item_no) ?? {}
            return {
              key: crypto.randomUUID(), kind: item.kind, prompt: item.prompt, points: String(Number(item.points)),
              tx_date: item.tx_date ?? '', lines: toLines(key.lines), options: item.options ?? ['', '', '', ''],
              choice: key.choice ?? 0, multi: Array.isArray(key.choices), choices: key.choices ?? [], accepted: (key.accepted ?? []).join('\n'), cp_element: item.cp_element ?? '', entry_kind: item.entry_kind ?? 'general', image: item.image_path ?? '',
              report: toReport(item.report), document: item.document ?? null, autoKey: false,
              setup: item.setup?.sections?.length ? [...item.setup.sections] : setupSections.map(([k]) => k),
            }
          }))
          setReady(true)
        } else setDrafts([newDraft('case')])
      } catch (e) { if (live) fail(e) }
    })()
    return () => { live = false }
  }, [assignment?.id, classroom]) // eslint-disable-line react-hooks/exhaustive-deps
  // Daftar akun diambil dari perusahaan latihan materi yang dipilih (jasa, dagang, dst.).
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        // Materi dari naskah menyimpan daftar akunnya sendiri, jadi tetap tersedia walau kelas belum punya murid.
        if (material) {
          const own = unwrap(await db.from('class_materials').select('accounts,fiscal_year,contacts,stock,inventory_system,tax_code').eq('id', material).limit(1)) as { accounts: { code: string; name: string; kind: string; normal: 'debit' | 'credit' }[] | null; fiscal_year: number
            contacts: NotaContext['contacts'] | null; stock: NotaContext['stock'] | null; inventory_system: string; tax_code: string }[]
          if (live && own[0]) setNotaContext({ contacts: own[0].contacts ?? [], stock: own[0].stock ?? [], inventory: own[0].inventory_system, taxCode: own[0].tax_code })
          if (own[0]?.accounts?.length) {
            if (!live) return
            setAccounts(own[0].accounts.map(a => ({ code: a.code, name: a.name, name_en: a.name, kind: a.kind, normal_balance: a.normal })))
            setYear(own[0].fiscal_year)
            return
          }
        }
        if (!material && live) setNotaContext({ contacts: [], stock: [], inventory: 'periodic', taxCode: 'PPN' })
        const base = db.from('companies').select('id').eq('practice_class', classroom)
        const practice = unwrap(await (material ? base.eq('practice_material', material) : base.is('practice_material', null)).limit(1))
        const [coa, years] = practice.length ? await Promise.all([
          db.from('chart_of_accounts').select('code,name,name_en,kind,is_header,is_active').eq('company_id', practice[0].id).order('code').then(unwrap),
          db.from('fiscal_years').select('year').eq('company_id', practice[0].id).order('year', { ascending: false }).limit(1).then(unwrap),
        ]) : [[], []]
        if (!live) return
        setAccounts(coa as Account[])
        if ((years as { year: number }[]).length) setYear((years as { year: number }[])[0].year)
      } catch (e) { if (live) fail(e) }
    })()
    return () => { live = false }
  }, [classroom, material]) // eslint-disable-line react-hooks/exhaustive-deps
  const change = (key: string, patch: Partial<Draft>) => setDrafts(list => list.map(d => d.key === key ? { ...d, ...patch } : d))
  // Kunci soal bukti dihitung ulang dari nota setiap kali nota, urutan soal, atau pengaturan materi berubah
  // (berurutan tanggal: faktur sebelum pelunasannya, kartu persediaan berjalan). Kunci yang diubah guru sendiri tidak ditimpa.
  useEffect(() => {
    const docs = drafts.filter(d => d.kind === 'case' && d.document)
    if (!docs.length) { setKeyNotes({}); return }
    const ctx: MaterialContext = { accounts, inventory: notaContext.inventory === 'perpetual' ? 'perpetual' : 'periodic', taxCode: notaContext.taxCode,
      stock: notaContext.stock, contacts: notaContext.contacts }
    const results = buktiKeys(docs.map(d => d.document!), ctx)
    setKeyNotes(Object.fromEntries(docs.map((d, i) => [d.key, results[i].problems])))
    const updates = new Map(docs.map((d, i) => [d.key, results[i].lines]))
    const differs = docs.some(d => d.autoKey && JSON.stringify(fromLines(d.lines)) !== JSON.stringify(updates.get(d.key)))
    if (differs) setDrafts(list => list.map(d => d.autoKey && updates.has(d.key) ? { ...d, lines: toLines(updates.get(d.key)) } : d))
  }, [drafts, accounts, notaContext])
  const docDrafts = drafts.filter(d => d.kind === 'case' && d.document)
  const move = (index: number, step: number) => setDrafts(list => {
    const next = [...list]; const [item] = next.splice(index, 1); next.splice(index + step, 0, item); return next
  })
  const withFinal = drafts.some(d => d.kind === 'case') && (Number(finalPoints.replace(',', '.')) || 0) > 0
  const total = Math.round((drafts.reduce((sum, d) => sum + (Number(d.points.replace(',', '.')) || 0), 0) + (withFinal ? Number(finalPoints.replace(',', '.')) || 0 : 0)) * 100) / 100
  const [scoreTotal, setScoreTotal] = useState('100')
  // Membagi skor total ke setiap soal (dan poin cek hasil akhir bila dipakai); poin tetap bisa diubah manual sesudahnya.
  const split = (mode: 'weight' | 'equal') => {
    const target = Number(scoreTotal.replace(',', '.'))
    if (!(target > 0 && target <= 100000)) return
    const shares = splitScore([...drafts.map(d => Number(d.points.replace(',', '.')) || 0), ...(withFinal ? [Number(finalPoints.replace(',', '.'))] : [])], target, mode)
    setDrafts(list => list.map((d, i) => ({ ...d, points: shares[i] })))
    if (withFinal) setFinalPoints(shares[shares.length - 1])
  }
  const targetNumber = Number(scoreTotal.replace(',', '.'))
  if (!ready) return <section className="panel">{error ? <Notice error>{error}</Notice> : <p role="status">{t('Memuat tugas…', 'Loading assignment…')}</p>}</section>
  return <section className="panel stack">
    <div className="actions"><button className="secondary" type="button" onClick={onDone}><ArrowLeft size={16}/>{t('Kembali', 'Back')}</button></div>
    <h2>{assignment ? t('Ubah tugas', 'Edit assignment') : t('Tugas baru', 'New assignment')}</h2>
    {error && <Notice error>{error}</Notice>}
    {!accounts.length && isAccountingSubject(subject) && <Notice>{t('Daftarkan minimal satu siswa ke kelas ini agar daftar akun perusahaan latihan bisa dipakai untuk kunci jurnal. Sementara itu, ketik kode akun secara manual (contoh 1-1100).',
      'Enroll at least one student so the practice company accounts can be used for journal keys. Meanwhile, type account codes manually (e.g. 1-1100).')}</Notice>}
    <QuestionTools accounts={accounts} year={year} first={drafts.filter(d => d.prompt.trim()).length + 1}
      room={100 - drafts.filter(d => d.prompt.trim()).length} mode={mode} minutes={minutes} subject={subject} classroom={classroom}
      onReviewing={setReviewing} notaContext={notaContext}
      onMaterial={made => { setMaterials(list => [...list, { id: made.id, title: made.title, self_setup: made.self_setup }]); setAccounts(made.accounts); setYear(made.year); setMaterial(made.id) }}
      onAdd={(items, meta) => {
        const added = items.map(fromPayload)
        setDrafts(list => [...list.filter(d => d.prompt.trim() !== ''), ...added].slice(0, 100))
        if (added.length) setJumpTo(added[0].key)
        // Soal dari AI juga mengisi judul dan petunjuk siswa (menimpa bila guru mencentang pilihannya, selain itu hanya bila masih kosong).
        if (meta?.title && (meta.overwrite || !title.trim())) setTitle(meta.title.slice(0, 160))
        if (meta?.instructions && (meta.overwrite || !instructions.trim())) setInstructions(meta.instructions.slice(0, 4000))
        if (items.some(i => 'document' in i && i.document)) setAiHint({ inventory: meta?.inventory, tax: meta?.tax })
      }}/>
    {reviewing && <p className="muted">{t('Judul, petunjuk, dan soal tugas muncul lagi di sini setelah Anda memilih tombol di bawah tabel periksa (memasukkan soal atau membatalkan).',
      'The assignment form returns here after you choose an action under the review table.')}</p>}
    {!reviewing && <ActionForm label={t('Simpan draf tugas', 'Save assignment draft')} onSubmit={async () => {
      const items = drafts.map(toPayload)
      const unbalanced = drafts.findIndex(d => {
        if (d.kind !== 'case') return false
        const lines = fromLines(d.lines)
        if (lines.length < 2 || lines.some(l => !amountPattern.test(l.debit) || !amountPattern.test(l.credit))) return true
        const debit = lines.reduce((s, l) => s + cents(l.debit), 0n), credit = lines.reduce((s, l) => s + cents(l.credit), 0n)
        return debit === 0n || debit !== credit || lines.some(l => (cents(l.debit) === 0n) === (cents(l.credit) === 0n))
      })
      if (unbalanced >= 0) throw new Error(t(`Soal ${unbalanced + 1}: kunci jurnal belum seimbang atau ada baris yang berisi debit dan kredit sekaligus.`,
        `Question ${unbalanced + 1}: the key journal is not balanced or a line has both debit and credit.`))
      const badReport = drafts.findIndex(d => {
        if (d.kind !== 'report') return false
        if (d.report.source === 'student') return !d.report.from || !d.report.to || d.report.from > d.report.to
        const lines = fromLines(d.report.trial)
        if (lines.length < 2 || lines.some(l => !amountPattern.test(l.debit) || !amountPattern.test(l.credit))) return true
        const debit = lines.reduce((s, l) => s + cents(l.debit), 0n), credit = lines.reduce((s, l) => s + cents(l.credit), 0n)
        return debit === 0n || debit !== credit || lines.some(l => (cents(l.debit) === 0n) === (cents(l.credit) === 0n))
      })
      if (badReport >= 0) throw new Error(t(`Soal ${badReport + 1}: periode laporan belum benar, atau neraca saldo dari guru belum seimbang.`,
        `Question ${badReport + 1}: the report period is invalid, or the teacher trial balance is not balanced.`))
      const badSetup = drafts.findIndex(d => d.kind === 'setup' && !d.setup.length)
      if (badSetup >= 0) throw new Error(t(`Soal ${badSetup + 1}: pilih minimal satu bagian data awal yang dinilai.`, `Question ${badSetup + 1}: choose at least one section to grade.`))
      if (drafts.some(d => d.kind === 'setup') && !materials.find(m => m.id === material)?.self_setup)
        throw new Error(t('Soal "Siapkan data awal" butuh materi yang dibuat dengan pilihan "Murid mengisi data awal sendiri". Pilih materi seperti itu di kolom Materi.',
          'A "Set up opening data" question needs a material created with "Students enter the opening data themselves".'))
      const badDoc = drafts.findIndex(d => d.kind === 'case' && d.document && !cleanBukti(d.document))
      if (badDoc >= 0) throw new Error(t(`Soal ${badDoc + 1}: nota belum lengkap (jenis, nomor, dan tanggal wajib diisi).`, `Question ${badDoc + 1}: the source document needs a type, number and date.`))
      if (mode === 'exam' && !(Number(minutes) >= 5 && Number(minutes) <= 600)) throw new Error(t('Durasi ujian 5–600 menit.', 'Exam duration must be 5–600 minutes.'))
      const bad = drafts.findIndex(d => d.kind === 'choice' && !d.multi && (d.options[d.choice] ?? '').trim() === '')
      if (bad >= 0) throw new Error(t(`Soal ${bad + 1}: jawaban benar harus pada pilihan yang terisi.`, `Question ${bad + 1}: the correct answer must be a filled option.`))
      const badMulti = drafts.findIndex(d => {
        if (d.kind !== 'choice' || !d.multi) return false
        const filled = d.options.filter(o => o.trim()).length, right = d.choices.filter(i => (d.options[i] ?? '').trim()).length
        return right < 2 || right >= filled
      })
      if (badMulti >= 0) throw new Error(t(`Soal ${badMulti + 1}: PG kompleks perlu minimal 2 jawaban benar dan minimal 1 jawaban salah.`,
        `Question ${badMulti + 1}: a multiple-answer question needs at least 2 correct and at least 1 wrong option.`))
      const id = unwrap(await db.rpc('kas_assignment_save', {
        target: assignment?.id ?? null, classroom, assignment_title: title, body: instructions,
        due: due ? new Date(due).toISOString() : null,
        final_check: drafts.some(d => d.kind === 'case') ? (finalPoints || '0').replace(',', '.') : '0', items,
      })) as string
      unwrap(await db.rpc('kas_assignment_mode', { target: id, new_mode: mode, minutes: mode === 'exam' ? Number(minutes) : null, shuffled: shuffle }))
      const wantKey = mode === 'task' && keyAfter
      if (wantKey !== Boolean(assignment?.key_after_submit))
        unwrap(await db.rpc('kas_assignment_key_after', { target: id, enabled: wantKey }))
      if ((assignment?.material_id ?? '') !== material || (!assignment && material))
        unwrap(await db.rpc('kas_assignment_material', { target: id, material: material || null }))
      if ((assignment?.subject ?? '') !== subject.trim())
        unwrap(await db.rpc('kas_assignment_subject', { target: id, subject_name: subject.trim() || null }))
      // Tugas dengan soal bukti dikerjakan di Mode Transaksi (semua soal jurnal berupa bukti) atau campuran.
      const cases = drafts.filter(d => d.kind === 'case').length, docs = drafts.filter(d => d.kind === 'case' && d.document).length
      const workMode = docs === 0 ? (assignment?.work_mode && assignment.work_mode !== 'journal' ? 'journal' : null) : docs === cases ? 'transaction' : 'mixed'
      if (workMode && workMode !== (assignment?.work_mode ?? 'journal'))
        unwrap(await db.rpc('kas_assignment_work_mode', { target: id, new_mode: workMode }))
      onDone()
    }}>
      <div className="fields">
        <Field label={t('Judul', 'Title')}><input required maxLength={160} value={title} onChange={e => setTitle(e.target.value)}/></Field>
        <Field label={t('Jenis', 'Type')}><select value={mode} onChange={e => setMode(e.target.value as Assignment['mode'])}>
          <option value="task">{t('Tugas (tanpa batas durasi)', 'Assignment (no time limit)')}</option>
          <option value="exam">{t('Ujian berwaktu', 'Timed exam')}</option>
          <option value="practice">{t('Latihan mandiri (boleh diulang)', 'Self-practice (retryable)')}</option></select></Field>
        <Field label={t('Mata pelajaran', 'Subject')}>
          <SubjectSelect value={subject} onChange={setSubject} options={subjects}/></Field>
        {materials.length > 0 && <Field label={t('Materi / perusahaan latihan', 'Material / practice company')}>
          <select value={material} onChange={e => setMaterial(e.target.value)}>
            <option value="">{t('Materi awal', 'First material')}</option>
            {materials.map(m => <option key={m.id} value={m.id}>{m.title}</option>)}</select></Field>}
        {mode === 'exam' && <Field label={t('Durasi ujian (menit)', 'Exam duration (minutes)')}><input type="number" min={5} max={600} required value={minutes} onChange={e => setMinutes(e.target.value)}/></Field>}
        <Field label={t('Batas waktu (opsional)', 'Deadline (optional)')}><input type="datetime-local" value={due} onChange={e => setDue(e.target.value)}/></Field>
        <Field label={t('Poin cek hasil akhir (saldo per akun)', 'Final result check points (balance per account)')}>
          <input inputMode="decimal" value={finalPoints} onChange={e => setFinalPoints(e.target.value)} disabled={!drafts.some(d => d.kind === 'case')}/></Field>
      </div>
      <label className="choice"><input type="checkbox" checked={shuffle} onChange={e => setShuffle(e.target.checked)}/>
        <span>{t('Acak urutan soal dan pilihan jawaban untuk setiap siswa', 'Shuffle question and option order for each student')}</span></label>
      {mode === 'task' && <label className="choice"><input type="checkbox" checked={keyAfter} onChange={e => setKeyAfter(e.target.checked)}/>
        <span>{t('Kirim kunci jawaban ke murid setelah ia mengumpulkan (jurnal, kertas kerja, dan laporan, bisa diunduh Excel untuk belajar). Bila tidak dicentang, kunci terbuka setelah tugas ditutup.',
          'Send the answer key to each student after they submit (journals, worksheet and statements, downloadable as Excel for study). If unticked, the key opens when the assignment is closed.')}</span></label>}
      {mode === 'practice' && <p className="muted">{t('Latihan mandiri: kunci jawaban langsung terlihat setelah siswa mengumpulkan, siswa boleh mengulang, dan jurnal tidak diposting ke buku besar perusahaan latihan.',
        'Self-practice: the answer key shows right after submitting, students may retry, and journals are not posted to the practice company ledger.')}</p>}
      {mode === 'exam' && <p className="muted">{t('Waktu siswa dihitung sejak menekan Mulai. Jawaban tersimpan otomatis dan dikumpulkan saat waktu habis atau saat ujian ditutup.',
        'Each student\'s time starts when they press Start. Answers autosave and are submitted when time runs out or when the exam is closed.')}</p>}
      <Field label={t('Petunjuk untuk siswa', 'Instructions for students')}><textarea rows={3} maxLength={4000} value={instructions} onChange={e => setInstructions(e.target.value)}/></Field>
      {docDrafts.length > 0 && <MaterialSettings material={material} context={notaContext} hint={aiHint} count={docDrafts.length}
        onChange={(inventory, taxCode) => setNotaContext(c => ({ ...c, inventory, taxCode }))}/>}
      {drafts.map((d, index) => <fieldset className="question" key={d.key} id={'q-' + d.key}>
        <legend>{t('Soal', 'Question')} {index + 1} · {t(...kindNames[d.kind])}</legend>
        <div className="fields">
          <Field label={t('Jenis soal', 'Question type')}><select value={d.kind} onChange={e => change(d.key, { kind: e.target.value as ItemKind })}>
            {(Object.keys(kindNames) as ItemKind[]).map(k => <option key={k} value={k}>{t(...kindNames[k])}</option>)}</select></Field>
          <Field label={t('Poin', 'Points')}><input inputMode="decimal" required value={d.points} onChange={e => change(d.key, { points: e.target.value })}/></Field>
          {d.kind === 'case' && <Field label={t('Tanggal transaksi', 'Transaction date')}><input type="date" required value={d.tx_date} onChange={e => change(d.key, { tx_date: e.target.value })}/></Field>}
          {d.kind === 'case' && <Field label={t('Jenis jurnal', 'Journal type')}><select value={d.entry_kind} onChange={e => change(d.key, { entry_kind: e.target.value as Draft['entry_kind'] })}>
            <option value="general">{t('Jurnal umum', 'General journal')}</option><option value="adjusting">{t('Jurnal penyesuaian', 'Adjusting entry')}</option></select></Field>}
          <CpSelect value={d.cp_element} elements={elements} onChange={v => change(d.key, { cp_element: v })}/>
        </div>
        <Field label={d.kind === 'case' ? t('Transaksi', 'Transaction') : t('Pertanyaan', 'Question')}>
          <textarea rows={2} required maxLength={2000} value={d.prompt} onChange={e => change(d.key, { prompt: e.target.value })}/></Field>
        {d.kind === 'case' && d.image && <div className="stack"><NotaImage path={d.image}/>
          <div className="actions"><button type="button" className="secondary" onClick={() => change(d.key, { image: '' })}><Trash2 size={16}/>{t('Lepas gambar nota', 'Remove receipt image')}</button></div></div>}
        {d.kind === 'case' && d.document && <div className="stack">
          <p className="muted"><span className="badge good">{t('Mode Transaksi', 'Transaction Mode')}</span> {t(`Murid menginput nota ini di Mode Transaksi › ${buktiMenus[d.document.kind].id}. Jurnal dari bukti yang ia simpan dinilai terhadap kunci di bawah.`,
            `Students enter this document under Transaction Mode › ${buktiMenus[d.document.kind].en}. The journal from their saved document is graded against the key below.`)}</p>
          <NotaCard doc={d.document}/>
          <BuktiEditor doc={d.document} onChange={document => change(d.key, { document, tx_date: document.date, autoKey: true })}/>
          {(keyNotes[d.key] ?? []).length > 0 && <Notice>{(keyNotes[d.key] ?? []).join(' ')}</Notice>}
        </div>}
        {d.kind === 'case' && <><p className="muted">{d.document
          ? (d.autoKey ? t('Kunci jurnal dihitung otomatis dari nota dengan rumus yang sama dengan Mode Transaksi. Bila Anda mengubahnya sendiri, kunci tidak dihitung ulang lagi.',
              'The key is computed from the document with the same formulas as Transaction Mode. Editing it yourself stops automatic updates.')
            : t('Kunci jurnal diubah sendiri (tidak dihitung otomatis).', 'The key was edited by hand (not computed automatically).'))
          : t('Kunci jurnal — siswa mendapat poin sebanding dengan baris yang tepat (akun, sisi, dan nominal).',
          'Key journal — students earn points in proportion to matching lines (account, side, and amount).')}</p>
          <LineEditor label={d.key} lines={d.lines} accounts={accounts} setLines={lines => change(d.key, { lines, autoKey: false })}/>
          {d.document && <div className="actions">
            {!d.autoKey && <button type="button" className="secondary" onClick={() => change(d.key, { autoKey: true })}>{t('Hitung ulang kunci dari nota', 'Recompute the key from the document')}</button>}
            <button type="button" className="secondary" onClick={() => change(d.key, { document: null, autoKey: false })}>{t('Jadikan soal jurnal biasa', 'Make it a normal journal question')}</button>
          </div>}</>}
        {d.kind === 'choice' && <div className="stack">
          <label className="choice"><input type="checkbox" checked={d.multi} onChange={e => change(d.key, { multi: e.target.checked, choices: e.target.checked ? [d.choice] : [] })}/>
            {t('Pilihan ganda kompleks (lebih dari satu jawaban benar)', 'Multiple-answer question (more than one correct option)')}</label>
          {d.options.map((option, i) => <div className="choice-edit" key={i}>
            {d.multi
              ? <input type="checkbox" checked={d.choices.includes(i)} aria-label={t('Jawaban benar', 'Correct answer') + ' ' + String.fromCharCode(65 + i)}
                  onChange={e => change(d.key, { choices: e.target.checked ? [...d.choices, i] : d.choices.filter(c => c !== i) })}/>
              : <input type="radio" name={'correct-' + d.key} checked={d.choice === i} onChange={() => change(d.key, { choice: i })}
                  aria-label={t('Jawaban benar', 'Correct answer') + ' ' + String.fromCharCode(65 + i)}/>}
            <span>{String.fromCharCode(65 + i)}.</span>
            <input value={option} maxLength={500} placeholder={t('Pilihan', 'Option') + ' ' + String.fromCharCode(65 + i)}
              onChange={e => change(d.key, { options: d.options.map((o, j) => j === i ? e.target.value : o) })}/>
          </div>)}
          <p className="muted">{d.multi ? t('Centang semua jawaban yang benar. Siswa mendapat poin penuh hanya jika pilihannya sama persis dengan kunci.', 'Tick every correct option. Students earn full points only when their selection matches the key exactly.')
            : t('Tandai bulatan pada jawaban yang benar. Pilihan kosong diabaikan.', 'Mark the correct answer. Empty options are ignored.')}</p>
          <div className="actions">
            <button type="button" className="secondary" disabled={d.options.length >= 6} onClick={() => change(d.key, { options: [...d.options, ''] })}><Plus size={16}/>{t('Tambah pilihan', 'Add option')}</button>
            <button type="button" className="secondary" disabled={d.options.length <= 2} onClick={() => change(d.key, {
              options: d.options.slice(0, -1), choice: Math.min(d.choice, d.options.length - 2), choices: d.choices.filter(c => c < d.options.length - 1) })}>{t('Kurangi pilihan', 'Remove option')}</button>
          </div></div>}
        {d.kind === 'short' && <Field label={t('Jawaban yang diterima (satu per baris; huruf besar/kecil dan spasi berlebih diabaikan)',
          'Accepted answers (one per line; case and extra spaces are ignored)')}>
          <textarea rows={2} value={d.accepted} onChange={e => change(d.key, { accepted: e.target.value })}/></Field>}
        {d.kind === 'setup' && <div className="stack">
          <p className="muted">{t('Murid mengisi data awal sendiri di menu Data awal pada buku latihan materi ini. Saat tugas dikumpulkan, KAS membandingkan isinya dengan data awal materi (kunci) untuk setiap bagian yang dicentang. Poin dibagi sebanding dengan isian yang tepat.',
            'Students enter the opening data under Opening data in their practice book. On submit, KAS compares it with the material data for each ticked section.')}</p>
          {setupSections.map(([k, id, en]) => <label className="choice" key={k}><input type="checkbox" checked={d.setup.includes(k)}
            onChange={e => change(d.key, { setup: e.target.checked ? [...d.setup, k] : d.setup.filter(x => x !== k) })}/><span>{t(id, en)}</span></label>)}
          {!materials.find(m => m.id === material)?.self_setup && <Notice>{t('Materi yang dipilih belum memakai pilihan "Murid mengisi data awal sendiri", jadi buku murid sudah berisi data awal dari guru. Buat materi baru dengan pilihan itu (Kelas > Materi kelas, atau Impor naskah), lalu pilih materinya di atas.',
            'The chosen material already gives students the opening data. Create a material with "Students enter the opening data themselves" and choose it above.')}</Notice>}
        </div>}
        {d.kind === 'report' && <div className="stack">
          <div className="fields">
            <Field label={t('Laporan yang disusun', 'Statement to prepare')}><select value={d.report.type} onChange={e => {
              const type = e.target.value as ReportType
              change(d.key, { report: { ...d.report, type, ...(type === 'trial' ? { source: 'student' as const, show_trial: false } : {}) }, ...(Object.values(reportPrompts).includes(d.prompt.trim()) || !d.prompt.trim() ? { prompt: reportPrompts[type] } : {}) })
            }}>{(Object.keys(reportNames) as ReportType[]).filter(k => k !== 'worksheet' || d.report.type === 'worksheet').map(k => <option key={k} value={k}>{t(...reportNames[k])}</option>)}</select></Field>
            {d.report.type !== 'trial' && <Field label={t('Sumber angka', 'Source of figures')}><select value={d.report.source} onChange={e => change(d.key, { report: { ...d.report, source: e.target.value as 'student' | 'key' } })}>
              <option value="student">{t('Jurnal murid sendiri (bertahap / lengkap)', "Student's own journals (step-by-step / full cycle)")}</option>
              <option value="key">{t('Neraca saldo dari guru (soal jadi)', 'Trial balance from the teacher (fixed numbers)')}</option></select></Field>}
            {d.report.source === 'student' && <>
              <Field label={t('Periode dari', 'Period from')}><input type="date" required value={d.report.from} onChange={e => change(d.key, { report: { ...d.report, from: e.target.value } })}/></Field>
              <Field label={t('Sampai', 'Through')}><input type="date" required value={d.report.to} onChange={e => change(d.key, { report: { ...d.report, to: e.target.value } })}/></Field></>}
          </div>
          {d.report.source === 'student' && <>
            {d.report.type === 'trial' && <p className="muted">{t('Murid menyusun neraca saldo dari Buku besarnya sendiri. Kunci dihitung dari saldo sebelum penyesuaian perusahaan latihan setiap murid.',
              "Students prepare the trial balance from their own General ledger. The key uses each student's balances before adjustments.")}</p>}
            {d.report.type !== 'trial' && <label className="choice"><input type="checkbox" checked={d.report.show_trial} onChange={e => change(d.key, { report: { ...d.report, show_trial: e.target.checked } })}/>
              <span>{t('Tampilkan neraca saldo murid di soal (mode bertahap). Matikan untuk mode lengkap: murid menyusun laporan dari jurnalnya sendiri.',
                'Show the student trial balance in the question (step-by-step). Turn off for the full cycle: students work from their own journals.')}</span></label>}
            <p className="muted">{t('Kunci dihitung otomatis dari neraca saldo setelah penyesuaian perusahaan latihan setiap murid saat mengumpulkan, jadi kesalahan jurnal tidak dihukum dua kali. Bila tugas ini juga berisi soal jurnal, jurnal itu ikut dihitung.',
              "The key is computed automatically from each student's adjusted trial balance when they submit, so journal mistakes are not punished twice. Journal questions in this assignment are included.")}</p></>}
          {d.report.source === 'key' && <>
            <p className="muted">{t('Isi neraca saldo setelah penyesuaian. Semua murid menyusun laporan dari angka yang sama; kunci laporan dihitung otomatis dari neraca saldo ini.',
              'Enter the adjusted trial balance. Every student prepares the statement from the same numbers; the key is computed from it automatically.')}</p>
            <LineEditor label={'tb' + d.key} lines={d.report.trial} accounts={accounts} setLines={trial => change(d.key, { report: { ...d.report, trial } })}/>
            {drafts.some(x => x.kind === 'case') && <div className="actions"><button type="button" className="secondary" onClick={() => {
              const net = new Map<string, bigint>()
              for (const x of drafts.filter(x => x.kind === 'case')) for (const l of fromLines(x.lines)) {
                if (!amountPattern.test(l.debit) || !amountPattern.test(l.credit)) continue
                net.set(l.account_code, (net.get(l.account_code) ?? 0n) + cents(l.debit) - cents(l.credit))
              }
              const money = (v: bigint) => (Number(v) / 100).toFixed(2).replace(/\.00$/, '')
              const trial = [...net.entries()].filter(([, v]) => v !== 0n).sort(([a], [b]) => a.localeCompare(b))
                .map(([code, v]) => ({ key: crypto.randomUUID(), account_code: code, debit: v > 0n ? money(v) : '', credit: v < 0n ? money(-v) : '' }))
              change(d.key, { report: { ...d.report, trial: trial.length >= 2 ? trial : d.report.trial } })
            }}>{t('Isi dari kunci jurnal soal di tugas ini', 'Fill from the journal keys in this assignment')}</button></div>}</>}
        </div>}
        <div className="actions">
          <button type="button" className="secondary" disabled={index === 0} onClick={() => move(index, -1)}>↑ {t('Naik', 'Up')}</button>
          <button type="button" className="secondary" disabled={index === drafts.length - 1} onClick={() => move(index, 1)}>↓ {t('Turun', 'Down')}</button>
          <button type="button" className="secondary" disabled={drafts.length <= 1} onClick={() => setDrafts(list => list.filter(x => x.key !== d.key))}>
            <Trash2 size={16}/>{t('Hapus soal', 'Delete question')}</button>
          {d.kind !== 'report' && d.kind !== 'setup' && <button type="button" className="secondary" onClick={async () => {
            setBankMessage('')
            try { unwrap(await db.rpc('kas_bank_add', { items: [toPayload(d)], share: false })); setBankMessage(t(`Soal ${index + 1} disimpan ke bank soal.`, `Question ${index + 1} saved to the question bank.`)) }
            catch (e) { setBankMessage(errorText(t, e instanceof Error ? e.message : String(e))) }
          }}><Library size={16}/>{t('Simpan ke bank', 'Save to bank')}</button>}
        </div>
      </fieldset>)}
      <div className="actions spread">
        <div className="actions">{(Object.keys(kindNames) as ItemKind[]).map(k => <button key={k} type="button" className="secondary" disabled={drafts.length >= 100}
          onClick={() => setDrafts(list => [...list, newDraft(k, year)])}><Plus size={16}/>{t(...kindNames[k])}</button>)}
          <button type="button" className="secondary" disabled={drafts.length > 96} title={t('Neraca saldo, laba rugi, perubahan modal, dan neraca dari buku besar murid sendiri', 'Trial balance, income statement, changes in equity and balance sheet from the student own ledger')}
            onClick={() => setDrafts(list => [...list.filter(d => d.prompt.trim() !== ''), ...(['trial', 'income', 'equity', 'balance'] as ReportType[])
              .map(type => ({ ...newDraft('report', year, type), report: newReport(type, year, false) }))])}>
            <Plus size={16}/>{t('Paket siklus lengkap (neraca saldo + 3 laporan)', 'Full cycle set (trial balance + 3 statements)')}</button>
          <button type="button" className="secondary" onClick={() => setPicking(p => !p)}><Library size={16}/>{t('Ambil dari bank soal', 'Add from question bank')}</button></div>
        <span>{t('Total poin', 'Total points')} <strong>{total}</strong>
          {targetNumber > 0 && total !== targetNumber && <> <span className="badge warn">{t(`belum ${targetNumber}`, `not ${targetNumber}`)}</span></>}</span>
      </div>
      <div className="actions score-split">
        <label className="field"><span>{t('Skor total tugas', 'Assignment total score')}</span>
          <input inputMode="decimal" value={scoreTotal} onChange={e => setScoreTotal(e.target.value)} placeholder="100"/></label>
        <button type="button" className="secondary" onClick={() => split('weight')}>{t('Bagi sesuai bobot soal', 'Split by question weight')}</button>
        <button type="button" className="secondary" onClick={() => split('equal')}>{t('Bagi rata', 'Split equally')}</button>
        <span className="muted">{t('KAS mengisi poin setiap soal sehingga jumlahnya sama dengan skor total. Poin tetap bisa diubah sendiri sesudahnya.',
          'KAS fills each question\'s points so they add up to the total. You can still edit them afterwards.')}</span>
      </div>
    </ActionForm>}
    {bankMessage && <Notice>{bankMessage}</Notice>}
    {picking && <BankList elements={elements} onPick={picked => {
      setDrafts(list => [...list.filter(d => d.prompt.trim() !== '' || list.length > 1), ...picked.map(fromPayload)].slice(0, 100))
      setPicking(false)
    }}/>}
  </section>
}

// Pengaturan materi yang dipakai kunci soal bukti (sistem persediaan dan kode pajak), dengan saran dari naskah bila berbeda.
function MaterialSettings({ material, context, hint, count, onChange }: { material: string; context: NotaContext; hint: { inventory?: string; tax?: string }; count: number
  onChange: (inventory: string, taxCode: string) => void }) {
  const db = supabase!
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const save = async (inventory: string, taxCode: string) => {
    setBusy(true); setMessage('')
    try { unwrap(await db.rpc('kas_material_settings', { material, system: inventory, tax: taxCode })); onChange(inventory, taxCode) }
    catch (e) { setMessage(errorText(t, e instanceof Error ? e.message : String(e))) } finally { setBusy(false) }
  }
  const names: Record<string, string> = { periodic: t('periodik', 'periodic'), perpetual: t('perpetual', 'perpetual') }
  const differs = (hint.inventory && hint.inventory !== context.inventory) || (hint.tax && hint.tax !== context.taxCode)
  return <div className="notice stack">
    <strong>{t(`${count} soal Mode Transaksi. Kuncinya memakai pengaturan materi:`, `${count} Transaction Mode questions. Keys use the material settings:`)}</strong>
    {material ? <div className="fields">
      <Field label={t('Sistem persediaan', 'Inventory system')}><select value={context.inventory} disabled={busy} onChange={e => void save(e.target.value, context.taxCode)}>
        <option value="periodic">{t('Periodik', 'Periodic')}</option><option value="perpetual">{t('Perpetual', 'Perpetual')}</option></select></Field>
      <Field label={t('Kode pajak bawaan', 'Default tax code')}><select value={context.taxCode} disabled={busy} onChange={e => void save(context.inventory, e.target.value)}>
        <option value="PPN">PPN 12%</option><option value="PPN-DPP">PPN 12% DPP 11/12</option><option value="BEBAS">{t('Bebas PPN', 'No VAT')}</option></select></Field>
    </div> : <p className="muted">{t('Materi awal memakai persediaan periodik dan PPN 12%. Pilih materi lain di atas untuk mengubahnya.', 'The first material uses periodic inventory and 12% VAT.')}</p>}
    {differs && <p>{t(`Naskah menyebut persediaan ${names[hint.inventory ?? context.inventory] ?? hint.inventory} dan pajak ${hint.tax ?? context.taxCode}. Samakan pengaturan materi agar kuncinya sesuai naskah.`,
      `The paper says ${hint.inventory ?? context.inventory} inventory and ${hint.tax ?? context.taxCode}; match the material settings.`)}
      {material && <> <button type="button" className="secondary" disabled={busy} onClick={() => void save(hint.inventory ?? context.inventory, hint.tax ?? context.taxCode)}>{t('Pakai pengaturan naskah', 'Use the paper settings')}</button></>}</p>}
    <p className="muted">{t('Perubahan berlaku untuk semua buku murid di materi ini. Kunci soal bukti dihitung ulang otomatis.', 'Changes apply to every student book in this material; keys are recomputed.')}</p>
    {message && <Notice error>{message}</Notice>}
  </div>
}

function BankList({ elements, onPick }: { elements: CpElement[]; onPick?: (items: Payload[]) => void }) {
  const db = supabase!
  const t = useT()
  const [rows, setRows] = useState<BankRow[] | null>(null)
  const [me, setMe] = useState('')
  const [element, setElement] = useState('')
  const [kind, setKind] = useState('')
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<string[]>([])
  const [version, setVersion] = useState(0)
  const { error, fail, setError } = useFailure()
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [list, session] = await Promise.all([
          db.from('question_bank').select('id,owner_id,kind,cp_element,prompt,item,shared,created_at').order('created_at', { ascending: false }).limit(500),
          db.auth.getSession(),
        ])
        if (!live) return
        setRows(unwrap(list) as BankRow[]); setMe(session.data.session?.user.id ?? '')
      } catch (e) { if (live) fail(e) }
    })()
    return () => { live = false }
  }, [version]) // eslint-disable-line react-hooks/exhaustive-deps
  const visible = (rows ?? []).filter(r => (!element || r.cp_element === element) && (!kind || r.kind === kind)
    && (!query || r.prompt.toLowerCase().includes(query.toLowerCase())))
  const act = async (row: BankRow, share: boolean | null, remove: boolean) => {
    setError('')
    try { unwrap(await db.rpc('kas_bank_update', { question: row.id, share, remove })); setVersion(v => v + 1) } catch (e) { fail(e) }
  }
  return <section className="stack bank">
    <h3>{onPick ? t('Pilih soal dari bank', 'Pick questions from the bank') : t('Bank soal', 'Question bank')}</h3>
    {error && <Notice error>{error}</Notice>}
    <div className="fields">
      <Field label={t('Cari', 'Search')}><input type="search" value={query} onChange={e => setQuery(e.target.value)}/></Field>
      <Field label={t('Elemen CP', 'Curriculum element')}><select value={element} onChange={e => setElement(e.target.value)}>
        <option value="">{t('Semua', 'All')}</option>{elements.map(e => <option key={e.code} value={e.code}>{e.code} · {e.name}</option>)}</select></Field>
      <Field label={t('Jenis soal', 'Question type')}><select value={kind} onChange={e => setKind(e.target.value)}>
        <option value="">{t('Semua', 'All')}</option>{(Object.keys(kindNames) as ItemKind[]).map(k => <option key={k} value={k}>{t(...kindNames[k])}</option>)}</select></Field>
    </div>
    {rows === null ? <p role="status">{t('Memuat…', 'Loading…')}</p>
      : <DataTable headers={[...(onPick ? [''] : []), t('Soal', 'Question'), t('Jenis', 'Type'), 'CP', t('Poin', 'Points'), t('Pemilik', 'Owner'), ...(onPick ? [] : [''])]}
        rows={visible.map(r => ({ key: r.id, cells: [
          ...(onPick ? [<input type="checkbox" aria-label={t('Pilih', 'Select')} checked={chosen.includes(r.id)}
            onChange={e => setChosen(c => e.target.checked ? [...c, r.id] : c.filter(x => x !== r.id))}/>] : []),
          <span className="pre-line">{r.prompt.length > 140 ? r.prompt.slice(0, 140) + '…' : r.prompt}</span>,
          t(...kindNames[r.kind]), r.cp_element ?? '—', String(Number(r.item.points)),
          r.owner_id === me ? (r.shared ? <span className="badge good">{t('Milik saya · dibagikan', 'Mine · shared')}</span> : t('Milik saya', 'Mine'))
            : <span className="badge admin">{t('Dibagikan guru lain', 'Shared by a colleague')}</span>,
          ...(onPick ? [] : [r.owner_id === me ? <div className="actions">
            <button className="link-button" onClick={() => void act(r, !r.shared, false)}>{r.shared ? t('Berhenti berbagi', 'Stop sharing') : t('Bagikan', 'Share')}</button>
            <button className="link-button" onClick={() => { if (window.confirm(t('Hapus soal ini dari bank?', 'Delete this question from the bank?'))) void act(r, null, true) }}>{t('Hapus', 'Delete')}</button>
          </div> : '']),
        ] }))}/>}
    {onPick && <div className="actions">
      <button type="button" className="primary" disabled={!chosen.length} onClick={() => onPick((rows ?? []).filter(r => chosen.includes(r.id)).map(r => r.item))}>
        {t(`Tambahkan ${chosen.length} soal`, `Add ${chosen.length} questions`)}</button></div>}
    <p className="muted">{t('Soal yang dibagikan dapat dilihat dan dipakai semua guru KAS, termasuk kuncinya. Siswa tidak dapat melihat bank soal.',
      'Shared questions, including their keys, are visible to every KAS teacher. Students cannot see the question bank.')}</p>
  </section>
}

function toLocalInput(iso: string) {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function Results({ assignment, onBack }: { assignment: Assignment; onBack: () => void }) {
  const db = supabase!
  const t = useT()
  const [rows, setRows] = useState<Result[]>([])
  const [scores, setScores] = useState<(Scored & { student_id: string })[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [version, setVersion] = useState(0)
  const { error, fail } = useFailure()
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [result, scored, list] = await Promise.all([
          db.rpc('kas_assignment_results', { target: assignment.id }),
          db.from('submission_items').select('student_id,item_no,earned,possible,correct').eq('assignment_id', assignment.id),
          db.from('assignment_items').select(itemColumns).eq('assignment_id', assignment.id).order('item_no'),
        ])
        if (!live) return
        setRows(unwrap(result) as Result[]); setScores(unwrap(scored)); setItems(unwrap(list) as Item[])
      } catch (e) { if (live) fail(e) }
    })()
    return () => { live = false }
  }, [assignment.id, version]) // eslint-disable-line react-hooks/exhaustive-deps
  const submitted = rows.filter(r => r.status === 'submitted')
  const average = submitted.length ? (submitted.reduce((s, r) => s + Number(r.final_grade ?? 0), 0) / submitted.length).toFixed(1) : '—'
  const shownStatus = (r: Result) => r.status === 'draft' && r.started_at ? 'working' : r.status
  const exportGrades = () => exportSheets(`Nilai ${assignment.title}`, [{
    name: t('Nilai', 'Grades'),
    header: [t('Siswa', 'Student'), t('Status', 'Status'), t('Poin', 'Points'), t('Poin maksimum', 'Max points'), t('Nilai otomatis', 'Auto grade'),
      t('Nilai akhir', 'Final grade'), t('Catatan guru', 'Teacher note'), t('Dikumpulkan', 'Submitted'), ...items.map(i => `#${i.item_no}${i.cp_element ? ' ' + i.cp_element : ''}`)],
    rows: rows.map(r => [r.display_name, t(...(statusNames[shownStatus(r)] ?? [r.status, r.status])),
      r.auto_score === null ? null : Number(r.auto_score), r.max_score === null ? null : Number(r.max_score),
      r.auto_grade === null ? null : Number(r.auto_grade), r.final_grade === null ? null : Number(r.final_grade), r.teacher_note,
      r.submitted_at ? new Date(r.submitted_at) : null,
      ...items.map(i => { const x = scores.find(y => y.student_id === r.student_id && y.item_no === i.item_no); return x ? Number(x.earned) : null })]),
  }])
  return <section className="panel stack">
    <div className="actions spread"><button className="secondary" type="button" onClick={onBack}><ArrowLeft size={16}/>{t('Kembali', 'Back')}</button>
      <button className="secondary" type="button" disabled={!rows.length} onClick={() => void exportGrades().catch(fail)}><FileSpreadsheet size={16}/>{t('Ekspor Excel', 'Export to Excel')}</button></div>
    <h2>{t('Nilai', 'Grades')} · {assignment.title}</h2>
    {error && <Notice error>{error}</Notice>}
    <div className="metrics">
      <div><span>{t('Siswa', 'Students')}</span><strong>{rows.length}</strong></div>
      <div><span>{t('Sudah mengumpulkan', 'Submitted')}</span><strong>{submitted.length}</strong></div>
      <div><span>{t('Rata-rata nilai', 'Average grade')}</span><strong>{average}</strong></div>
    </div>
    <DataTable headers={[t('Siswa', 'Student'), t('Status', 'Status'), t('Poin', 'Points'), t('Nilai otomatis', 'Auto grade'),
      t('Nilai akhir', 'Final grade'), ...items.map(i => '#' + i.item_no), '']}
      rows={rows.map(r => ({ key: r.student_id, cells: [
        r.display_name,
        <span className={badgeClass(shownStatus(r))}>{t(...(statusNames[shownStatus(r)] ?? [r.status, r.status]))}</span>,
        r.max_score ? `${Number(r.auto_score)} / ${Number(r.max_score)}` : '—',
        percent(r.auto_grade),
        <strong>{percent(r.final_grade)}{r.teacher_grade !== null && <span className="badge admin"> {t('diubah guru', 'teacher')}</span>}</strong>,
        ...items.map(i => {
          const s = scores.find(x => x.student_id === r.student_id && x.item_no === i.item_no)
          return s ? <span title={`${Number(s.earned)} / ${Number(s.possible)}`}>{s.correct ? <CheckCircle2 size={16} className="ok-icon"/> : Number(s.earned) > 0 ? '½' : <CircleX size={16} className="no-icon"/>}</span> : '—'
        }),
        r.status === 'submitted' ? <details className="grade-edit"><summary>{t('Ubah nilai', 'Adjust')}</summary>
          <ActionForm label={t('Simpan nilai', 'Save grade')} onSubmit={async form => {
            const raw = String(form.get('grade') ?? '').trim().replace(',', '.')
            unwrap(await db.rpc('kas_assignment_grade', { target: assignment.id, student: r.student_id,
              grade: raw === '' ? null : raw, note: String(form.get('note') ?? '') }))
            setVersion(v => v + 1)
          }}>
            <Field label={t('Nilai akhir 0–100 (kosongkan untuk memakai nilai otomatis)', 'Final grade 0–100 (empty uses the auto grade)')}>
              <input name="grade" inputMode="decimal" defaultValue={r.teacher_grade === null ? '' : String(Number(r.teacher_grade))}/></Field>
            <Field label={t('Catatan untuk siswa', 'Note for the student')}><textarea name="note" rows={2} maxLength={2000} defaultValue={r.teacher_note ?? ''}/></Field>
          </ActionForm></details> : '',
      ] }))}/>
    <p className="muted">{t('Nilai otomatis = poin per soal (jurnal dinilai per baris akun, sisi, dan nominal) ditambah poin cek hasil akhir, dibagi total poin × 100.',
      'Auto grade = points per question (journals scored per matching account, side, and amount line) plus the final check points, divided by total points × 100.')}</p>
  </section>
}

function CpReport({ classroom, onBack, mine = false }: { classroom: Classroom; onBack?: () => void; mine?: boolean }) {
  const db = supabase!
  const t = useT()
  const elements = useCpElements()
  const [rows, setRows] = useState<CpRow[] | null>(null)
  const { error, fail } = useFailure()
  useEffect(() => {
    let live = true
    void (async () => {
      try { const data = unwrap(await db.rpc('kas_cp_report', { classroom: classroom.id })) as CpRow[]; if (live) setRows(data) }
      catch (e) { if (live) fail(e) }
    })()
    return () => { live = false }
  }, [classroom.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const used = elements.filter(e => rows?.some(r => r.cp_element === e.code))
  const students = [...new Map((rows ?? []).map(r => [r.student_id, r.display_name])).entries()]
  const cell = (student: string, code: string) => {
    const r = rows?.find(x => x.student_id === student && x.cp_element === code)
    if (!r || r.percent === null) return '—'
    const p = Number(r.percent)
    return <span className={p >= 75 ? 'badge good' : p >= 50 ? 'badge warn' : 'badge danger'} title={`${Number(r.earned)} / ${Number(r.possible)} · ${r.items} ${t('soal', 'items')}`}>{p}%</span>
  }
  const average = (code: string) => {
    const list = (rows ?? []).filter(r => r.cp_element === code)
    const earned = list.reduce((s, r) => s + Number(r.earned), 0), possible = list.reduce((s, r) => s + Number(r.possible), 0)
    return possible > 0 ? Math.round(earned * 1000 / possible) / 10 + '%' : '—'
  }
  return <section className="panel stack">
    {onBack && <div className="actions spread"><button className="secondary" type="button" onClick={onBack}><ArrowLeft size={16}/>{t('Kembali', 'Back')}</button>
      <button className="secondary" type="button" disabled={!used.length} onClick={() => void exportSheets(`Capaian CP ${classroom.name}`, [{
        name: t('Capaian per elemen', 'Achievement'),
        header: [t('Siswa', 'Student'), ...used.map(e => `${e.code} (%)`)],
        rows: students.map(([id, name]) => [name, ...used.map(e => { const r = rows?.find(x => x.student_id === id && x.cp_element === e.code); return r?.percent == null ? null : Number(r.percent) })]),
      }, { name: t('Elemen CP', 'Elements'), header: [t('Kode', 'Code'), t('Elemen', 'Element')], rows: used.map(e => [e.code, e.name]) }]).catch(fail)}>
        <FileSpreadsheet size={16}/>{t('Ekspor Excel', 'Export to Excel')}</button></div>}
    <h2>{mine ? t('Capaian saya per elemen CP', 'My achievement per curriculum element') : t('Capaian per elemen CP', 'Achievement per curriculum element')} · {classroom.name}</h2>
    {error && <Notice error>{error}</Notice>}
    {rows === null ? <p role="status">{t('Memuat…', 'Loading…')}</p> : !used.length
      ? <p className="empty">{t('Belum ada data. Capaian muncul setelah siswa mengumpulkan tugas yang soalnya diberi label elemen CP.',
          'No data yet. Achievement appears once students submit assignments whose questions carry a curriculum element.')}</p>
      : <DataTable headers={[t('Siswa', 'Student'), ...used.map(e => e.code)]} rows={[
          ...students.map(([id, name]) => ({ key: id, cells: [name, ...used.map(e => cell(id, e.code))] })),
          ...(mine ? [] : [{ key: 'avg', cells: [<strong>{t('Rata-rata kelas', 'Class average')}</strong>, ...used.map(e => <strong>{average(e.code)}</strong>)] }]),
        ]}/>}
    {used.length > 0 && <ul className="muted cp-legend">{used.map(e => <li key={e.code}><b>{e.code}</b> — {e.name}</li>)}</ul>}
    <p className="muted">{t('Persentase = poin diperoleh ÷ poin maksimum dari soal berlabel elemen tersebut, pada tugas yang sudah dikumpulkan. Hijau ≥ 75%, kuning 50–74%, merah < 50%.',
      'Percentage = points earned ÷ maximum points on questions labelled with that element, across submitted assignments. Green ≥ 75%, amber 50–74%, red < 50%.')}</p>
  </section>
}

function TeacherView({ classes }: { classes: Classroom[] }) {
  const db = supabase!
  const t = useT()
  const [classroom, setClassroom] = useState(classes[0]?.id ?? '')
  const [list, setList] = useState<Assignment[]>([])
  const workModeOf = useWorkModes(list)
  const [mode, setMode] = useState<{ view: 'list' } | { view: 'edit'; assignment: Assignment | null } | { view: 'results'; assignment: Assignment } | { view: 'cp' } | { view: 'bank' }>({ view: 'list' })
  const elements = useCpElements()
  const [version, setVersion] = useState(0)
  const { error, setError, fail } = useFailure()
  useEffect(() => {
    if (!classroom) return
    let live = true
    void (async () => {
      try {
        const data = unwrap(await db.from('assignments').select(assignmentColumns)
          .eq('class_id', classroom).order('created_at', { ascending: false }))
        if (live) setList(data as Assignment[])
      } catch (e) { if (live) fail(e) }
    })()
    return () => { live = false }
  }, [classroom, version]) // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (fn: () => PromiseLike<{ error: { message: string } | null; data: unknown }>) => {
    setError('')
    try { unwrap(await fn()); setVersion(v => v + 1) } catch (e) { fail(e) }
  }
  const room = classes.find(c => c.id === classroom)
  if (mode.view === 'edit') return <Editor assignment={mode.assignment} classroom={classroom} subjects={room?.subjects ?? []} onDone={() => { setMode({ view: 'list' }); setVersion(v => v + 1) }}/>
  if (mode.view === 'results') return <Results assignment={mode.assignment} onBack={() => setMode({ view: 'list' })}/>
  if (mode.view === 'cp' && room) return <CpReport classroom={room} onBack={() => setMode({ view: 'list' })}/>
  if (mode.view === 'bank') return <section className="panel stack">
    <div className="actions"><button className="secondary" type="button" onClick={() => setMode({ view: 'list' })}><ArrowLeft size={16}/>{t('Kembali', 'Back')}</button></div>
    <BankList elements={elements}/>
    <p className="muted">{t('Tambahkan soal ke bank dari editor tugas dengan tombol "Simpan ke bank" pada setiap soal.', 'Add questions to the bank from the assignment editor with the "Save to bank" button on each question.')}</p>
  </section>
  return <section className="panel stack">
    <div className="actions spread">
      <h2>{t('Tugas kelas', 'Class assignments')}</h2>
      <div className="actions">
        <Field label={t('Kelas', 'Class')}><select value={classroom} onChange={e => setClassroom(e.target.value)}>
          {classes.map(c => <option key={c.id} value={c.id}>{c.name}{c.academic_year ? ` (${c.academic_year})` : ''}</option>)}</select></Field>
        <button className="secondary" type="button" onClick={() => setMode({ view: 'bank' })}><Library size={16}/>{t('Bank soal', 'Question bank')}</button>
        <button className="secondary" type="button" onClick={() => setMode({ view: 'cp' })}>{t('Capaian per elemen', 'Achievement by element')}</button>
        {([['jasa', 'Perusahaan Jasa', 'Service company', 'Paket UKK jasa', 'Service UKK package'],
          ['dagang', 'Perusahaan Dagang', 'Trading company', 'Paket UKK dagang', 'Trading UKK package'],
          ['pemerintah', 'Instansi Pemerintah', 'Government entity', 'Paket latihan pemerintah', 'Government practice package']] as const).map(([key, id, en, labelId, labelEn]) =>
        <button key={key} className="secondary" type="button" onClick={() => void act(async () => {
          if (!window.confirm(t(`Buat draf ujian "Simulasi UKK ${id}" (${key === 'pemerintah' ? 14 : 20} soal, 120 menit) untuk kelas ini?${key === 'pemerintah' ? ' Perusahaan latihan siswa harus memakai template Instansi pemerintah.' : ''} Draf masih bisa diubah sebelum diterbitkan.`,
            `Create a draft "${en} UKK simulation" exam (${key === 'pemerintah' ? 14 : 20} questions, 120 minutes) for this class? The draft can still be edited before publishing.`)))
            return { data: null, error: null }
          const practice = unwrap(await db.from('companies').select('id').eq('practice_class', classroom).limit(1)) as { id: string }[]
          let year = new Date().getFullYear()
          if (practice.length) {
            const years = unwrap(await db.from('fiscal_years').select('year').eq('company_id', practice[0].id).order('year', { ascending: false }).limit(1)) as { year: number }[]
            if (years.length) year = years[0].year
          }
          const pkg = key === 'jasa' ? ukkJasa(year) : key === 'dagang' ? ukkDagang(year) : ukkPemerintah(year)
          const id2 = unwrap(await db.rpc('kas_assignment_save', { target: null, classroom, assignment_title: pkg.title, body: pkg.instructions,
            due: null, final_check: pkg.final_points, items: pkg.items })) as string
          return db.rpc('kas_assignment_mode', { target: id2, new_mode: 'exam', minutes: 120, shuffled: false })
        })}>{t(labelId, labelEn)}</button>)}
        <button className="secondary" type="button" onClick={() => void act(async () => {
          if (!window.confirm(t('Buat draf ujian "Simulasi TKA AKL" (30 soal, 60 menit, urutan soal diacak) untuk kelas ini? Draf masih bisa diubah sebelum diterbitkan.',
            'Create a draft "TKA AKL simulation" exam (30 questions, 60 minutes, shuffled) for this class? The draft can still be edited before publishing.')))
            return { data: null, error: null }
          const pkg = tkaAkl()
          const id = unwrap(await db.rpc('kas_assignment_save', { target: null, classroom, assignment_title: pkg.title, body: pkg.instructions,
            due: null, final_check: pkg.final_points, items: pkg.items })) as string
          return db.rpc('kas_assignment_mode', { target: id, new_mode: 'exam', minutes: 60, shuffled: true })
        })}>{t('Simulasi TKA AKL', 'TKA AKL simulation')}</button>
        <button className="primary" type="button" onClick={() => setMode({ view: 'edit', assignment: null })}><Plus size={16}/>{t('Tugas baru', 'New assignment')}</button>
      </div>
    </div>
    {error && <Notice error>{error}</Notice>}
    <DataTable headers={[t('Judul', 'Title'), t('Jenis', 'Type'), t('Status', 'Status'), t('Batas waktu', 'Deadline'), t('Aksi', 'Actions')]}
      rows={list.map(a => ({ key: a.id, cells: [
        <div className="title-subject">{a.title}
          <SubjectSelect small value={a.subject ?? ''} options={room?.subjects ?? []}
            onChange={next => void act(() => db.rpc('kas_assignment_subject', { target: a.id, subject_name: next || null }))}/></div>,
        a.mode === 'exam' ? <span className="badge admin"><Clock size={13}/>{t(`Ujian ${a.duration_minutes} mnt`, `Exam ${a.duration_minutes} min`)}</span>
          : a.mode === 'practice' ? <span className="badge good">{t('Latihan mandiri', 'Self-practice')}</span> : t('Tugas', 'Assignment'),
        <span className="title-subject"><span className={badgeClass(a.status)}>{t(...statusNames[a.status])}</span>
          <span className="badge" title={t('Mengikuti isi soal: soal bernota dikerjakan di Mode Transaksi, soal jurnal biasa di Mode Jurnal.',
            'Follows the questions: questions with a document are done in Transaction Mode, plain journal questions in Journal Mode.')}>{t(...workModeNames[workModeOf(a)])}</span>
          {a.mode === 'task' && a.key_after_submit && a.status !== 'closed' && <span className="badge good" title={t('Murid langsung mendapat kunci jawaban setelah mengumpulkan.', 'Students get the answer key right after submitting.')}>
            {t('Kunci dikirim setelah kumpul', 'Key sent on submit')}</span>}</span>,
        a.due_at ? new Date(a.due_at).toLocaleString() : '—',
        <div className="actions">
          {a.status === 'draft' && <>
            <button className="link-button" onClick={() => setMode({ view: 'edit', assignment: a })}>{t('Ubah', 'Edit')}</button>
            <button className="link-button" onClick={() => {
              if (window.confirm(t('Terbitkan tugas ini? Setelah terbit, soal tidak dapat diubah.', 'Publish this assignment? Questions cannot be changed afterwards.')))
                void act(() => db.rpc('kas_assignment_status', { target: a.id, new_status: 'published' }))
            }}>{t('Terbitkan', 'Publish')}</button>
            <button className="link-button" onClick={() => {
              if (window.confirm(t('Hapus draf tugas ini?', 'Delete this draft?'))) void act(() => db.rpc('kas_assignment_delete', { target: a.id }))
            }}>{t('Hapus', 'Delete')}</button></>}
          {a.status !== 'draft' && <button className="link-button" onClick={() => setMode({ view: 'results', assignment: a })}>{t('Lihat nilai', 'View grades')}</button>}
          {a.status === 'published' && <button className="link-button" onClick={() => {
            if (window.confirm(t('Tutup? Jawaban tersimpan yang belum dikumpulkan akan dikumpulkan otomatis, siswa tidak bisa mengerjakan lagi, dan kunci jawaban terlihat oleh siswa.',
              'Close? Saved answers that were not submitted are submitted automatically, students can no longer work on it, and the answer key becomes visible to them.')))
              void act(() => db.rpc('kas_assignment_status', { target: a.id, new_status: 'closed' }))
          }}>{t('Tutup', 'Close')}</button>}
          {a.status === 'closed' && <button className="link-button" onClick={() => void act(() => db.rpc('kas_assignment_status', { target: a.id, new_status: 'published' }))}>
            {t('Buka lagi', 'Reopen')}</button>}
          {a.status === 'published' && a.mode === 'task' && <button className="link-button" onClick={() => {
            if (a.key_after_submit || window.confirm(t('Kirim kunci jawaban ke murid yang sudah mengumpulkan? Murid yang mengumpulkan nanti juga langsung mendapat kuncinya. Murid yang belum mengumpulkan tidak bisa melihatnya.',
              'Send the answer key to students who have submitted? Students who submit later get it right away too. Students who have not submitted cannot see it.')))
              void act(() => db.rpc('kas_assignment_key_after', { target: a.id, enabled: !a.key_after_submit }))
          }}>{a.key_after_submit ? t('Tahan kunci sampai ditutup', 'Hold key until closed') : t('Kirim kunci setelah mengumpulkan', 'Send key after submitting')}</button>}
        </div>,
      ] }))}/>
  </section>
}

function AsyncButton({ label, done, run, primary = false }: { label: string; done: string; run: () => Promise<boolean>; primary?: boolean }) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  return <div className="stack">
    <button type="button" className={primary ? 'primary' : 'secondary'} disabled={busy} onClick={async () => {
      setBusy(true); setMessage('')
      try { if (await run()) { setFailed(false); setMessage(done) } }
      catch (e) { setFailed(true); setMessage(errorText(t, e instanceof Error ? e.message : String(e))) }
      finally { setBusy(false) }
    }}>{busy ? t('Memproses…', 'Working…') : label}</button>
    {message && <Notice error={failed}>{message}</Notice>}
  </div>
}

// ---------------------------------------------------------------- Siswa
function AnswerSheet({ assignment, user, onBack }: { assignment: Assignment; user: string; onBack: () => void }) {
  const db = supabase!
  const t = useT()
  const language = useContext(Language)
  const [items, setItems] = useState<Item[]>([])
  const [keys, setKeys] = useState<Key[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [submission, setSubmission] = useState<Submission | null>(null)
  const [scores, setScores] = useState<Scored[]>([])
  const [answers, setAnswers] = useState<Record<string, Answer>>({})
  const [lines, setLines] = useState<Record<string, Line[]>>({})
  const [company, setCompany] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [version, setVersion] = useState(0)
  // Soal Mode Transaksi: bukti yang sudah disimpan murid di perusahaan latihannya.
  const [docs, setDocs] = useState<StudentDoc[]>([])
  const [docVersion, setDocVersion] = useState(0)
  const { error, fail } = useFailure()
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [list, mine, scored, keyed, practice] = await Promise.all([
          db.from('assignment_items').select(itemColumns).eq('assignment_id', assignment.id).order('item_no'),
          db.from('submissions').select(submissionColumns)
            .eq('assignment_id', assignment.id).eq('student_id', user).maybeSingle(),
          db.from('submission_items').select('item_no,earned,possible,correct,detail').eq('assignment_id', assignment.id).eq('student_id', user),
          db.from('assignment_keys').select('item_no,answer').eq('assignment_id', assignment.id),
          (assignment.material_id
            ? db.from('companies').select('id').eq('practice_class', assignment.class_id).eq('practice_student', user).eq('practice_material', assignment.material_id)
            : db.from('companies').select('id').eq('practice_class', assignment.class_id).eq('practice_student', user).is('practice_material', null)).maybeSingle(),
        ])
        const company = unwrap(practice) as { id: string } | null
        const coa = company ? unwrap(await db.from('chart_of_accounts').select('code,name,name_en,kind,is_header,is_active')
          .eq('company_id', company.id).order('code')) : []
        if (!live) return
        const sub = (mine.error ? null : mine.data) as Submission | null
        const itemList = unwrap(list) as Item[]
        setItems(itemList); setSubmission(sub); setScores(unwrap(scored)); setKeys(unwrap(keyed) as Key[]); setAccounts(coa); setCompany(company?.id ?? null)
        const saved = sub?.answers ?? {}
        setAnswers(saved)
        setLines(Object.fromEntries(itemList.filter(i => i.kind === 'case').map(i => [String(i.item_no), toLines(saved[i.item_no]?.lines)])))
        setLoaded(true)
      } catch (e) { if (live) fail(e) }
    })()
    return () => { live = false }
  }, [assignment.id, version]) // eslint-disable-line react-hooks/exhaustive-deps
  const hasDocs = items.some(i => i.kind === 'case' && i.document)
  useEffect(() => {
    if (!company || !hasDocs) return
    let live = true
    void db.rpc('kas_documents', { target: company }).then(r => { if (live && !r.error) setDocs((r.data ?? []) as StudentDoc[]) })
    return () => { live = false }
  }, [company, hasDocs, docVersion]) // eslint-disable-line react-hooks/exhaustive-deps
  // Bukti untuk satu soal: pilihan murid, atau bukti yang jenis dan nomornya sama dengan nota (seperti penilaian di server).
  const docFor = (item: Item) => {
    const picked = answers[String(item.item_no)]?.document_id
    const posted = docs.filter(d => d.status === 'posted')
    if (picked) return posted.find(d => d.id === picked) ?? null
    return posted.find(d => d.kind === item.document!.kind && d.number.trim().toLowerCase() === item.document!.number.trim().toLowerCase()) ?? null
  }
  const answeredCase = (item: Item, map: Record<string, Answer>) => item.document ? Boolean(map[String(item.item_no)]?.document_id || docFor(item)) : Boolean(map[String(item.item_no)])
  const done = submission?.status === 'submitted'
  const isExam = assignment.mode === 'exam'
  const started = submission?.started_at ? new Date(submission.started_at).getTime() : null
  const due = assignment.due_at ? new Date(assignment.due_at).getTime() : null
  const deadline = isExam
    ? (started === null ? null : Math.min(started + (assignment.duration_minutes ?? 0) * 60000, due ?? Infinity))
    : due
  const [now, setNow] = useState(() => Date.now())
  const [timeNote, setTimeNote] = useState('')
  const running = isExam && started !== null && !done && assignment.status === 'published'
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])
  const open = assignment.status === 'published' && !done && (isExam ? started !== null && deadline !== null && now < deadline : !(due !== null && due < now))
  const remaining = deadline === null ? null : Math.max(0, Math.floor((deadline - now) / 1000))
  const showScores = !isExam || assignment.status === 'closed'
  // Tugas dua tahap: soal jurnal dan soal laporan dalam satu tugas. Tahap 1 jurnal, tahap 2 neraca saldo dan laporan.
  const staged = items.some(i => i.kind === 'case') && items.some(i => i.kind === 'report')
  const journalsIn = Boolean(submission?.journal_posted_at)
  const stageOne = staged && !journalsIn && !done
  const stageTwo = staged && journalsIn && !done
  // Satu neraca saldo (dengan jumlah) sebelum soal laporan pertama, bukan di setiap soal. Tidak dipakai bila murid sendiri harus menyusun neraca saldo.
  const trialSpecs = items.filter(i => i.kind === 'report' && i.report && showsTrial(i.report)).map(i => i.report!)
  const sharedTrial = !items.some(i => i.kind === 'report' && i.report?.type === 'trial') && trialSpecs.length > 0
    && trialSpecs.every(spec => trialKeyOf(spec) === trialKeyOf(trialSpecs[0])) ? trialSpecs[0] : null
  // Latihan mandiri tidak memposting jurnal: jurnal murid yang seimbang di tugas ini ikut menjadi dasar laporan yang terisi otomatis (sama seperti penilaian).
  const practiceLines = items.filter(i => i.kind === 'case' && !i.document).flatMap(i => {
    const lines = (answers[String(i.item_no)]?.lines ?? []).filter(l => l.account_code && (Number(l.debit) || Number(l.credit)))
    const debit = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0), credit = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0)
    return lines.length >= 2 && Math.abs(debit - credit) < 0.005 ? lines : []
  })
  // Laporan berantai: laba bersih di perubahan modal dari laporan laba rugi murid, modal akhir di neraca dari perubahan modal murid.
  const chainTotal = (type: ReportType, key: string, ready: (r: ReportAnswer) => boolean) => {
    const item = items.find(i => i.kind === 'report' && i.report?.type === type)
    if (!item) return undefined
    const report = answers[String(item.item_no)]?.report
    const value = report?.totals[key]?.trim()
    return report && ready(report) && value ? value : null
  }
  const chain = {
    net_income: chainTotal('income', 'net_income', r => r.rows.some(x => x.account_code)),
    ending: chainTotal('equity', 'ending', () => true),
  }
  const ledgerThrough = items.reduce((last, i) => {
    const d = i.report?.source === 'student' ? i.report.to : i.kind === 'case' ? i.tx_date ?? '' : ''
    return d > last ? d : last
  }, '')
  const practiceEntries: LedgerEntry[] = assignment.mode === 'practice' ? items.filter(i => i.kind === 'case' && i.tx_date && !i.document).flatMap(i => {
    const ls = submission?.answers?.[i.item_no]?.lines ?? []
    return ls.length >= 2 ? [{ id: 'soal-' + i.item_no, date: i.tx_date!, memo: t(`Jawaban soal ${i.item_no}`, `Answer to question ${i.item_no}`),
      kind: i.entry_kind === 'adjusting' ? 'adjusting' : 'general', lines: ls }] : []
  }) : []
  const collect = (): Record<string, Answer> => {
    const out: Record<string, Answer> = {}
    for (const item of items) {
      const no = String(item.item_no)
      if (item.kind === 'case' && item.document) {
        if (answers[no]?.document_id) out[no] = { document_id: answers[no].document_id }
      } else if (item.kind === 'case') {
        const ls = (lines[no] ?? []).filter(l => l.account_code || l.debit.trim() || l.credit.trim())
        if (ls.some(l => !amountPattern.test(normalize(l.debit)) || !amountPattern.test(normalize(l.credit))))
          throw new Error(t(`Soal ${no}: nominal tidak valid (maksimal dua desimal).`, `Question ${no}: invalid amount (at most two decimals).`))
        if (ls.length) out[no] = { lines: fromLines(ls) }
      } else if (item.kind === 'choice' && item.multi && answers[no]?.choices?.length) out[no] = { choices: answers[no].choices }
      else if (item.kind === 'choice' && answers[no]?.choice !== undefined) out[no] = { choice: answers[no].choice }
      else if (item.kind === 'short' && answers[no]?.text?.trim()) out[no] = { text: answers[no].text }
      else if (item.kind === 'report') { const report = collectReport(answers[no]?.report, no, t); if (report) out[no] = { report } }
    }
    return out
  }
  // Ujian: simpan otomatis tiap 30 detik dan kumpulkan saat waktu habis.
  const collectRef = useRef(collect)
  collectRef.current = collect
  const autoSubmitted = useRef(false)
  useEffect(() => {
    if (!running || !open) return
    const timer = setInterval(() => {
      try { void db.rpc('kas_answer_save', { target: assignment.id, answer_map: collectRef.current() }) } catch { /* nominal belum valid: lewati */ }
    }, 30000)
    return () => clearInterval(timer)
  }, [running, open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!running || remaining !== 0 || autoSubmitted.current) return
    autoSubmitted.current = true
    void (async () => {
      try {
        let answerMap: Record<string, Answer> = {}
        try { answerMap = collectRef.current() } catch { /* jawaban tidak valid tidak ikut */ }
        unwrap(await db.rpc('kas_answer_submit', { target: assignment.id, answer_map: answerMap }))
        setTimeNote(t('Waktu habis. Jawaban Anda sudah dikumpulkan otomatis.', 'Time is up. Your answers were submitted automatically.'))
      } catch {
        setTimeNote(t('Waktu habis. Jawaban terakhir yang tersimpan akan dikumpulkan saat guru menutup ujian.', 'Time is up. Your last saved answers will be submitted when the teacher closes the exam.'))
      }
      setVersion(v => v + 1)
    })()
  }, [running, remaining]) // eslint-disable-line react-hooks/exhaustive-deps
  const order = assignment.shuffle ? shuffled(items, user + assignment.id) : items
  const optionOrder = (item: Item) => {
    const indexes = (item.options ?? []).map((_, i) => i)
    return assignment.shuffle ? shuffled(indexes, user + assignment.id + item.item_no) : indexes
  }
  const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  const scoreOf = (no: number) => scores.find(s => s.item_no === no)
  const keyOf = (no: number) => keys.find(k => k.item_no === no)?.answer
  // Kunci jawaban terbuka: setelah ditutup, latihan mandiri, atau tugas yang kuncinya dikirim begitu murid mengumpulkan.
  const keyOpen = done && (assignment.status === 'closed' || assignment.mode === 'practice' || (assignment.mode === 'task' && Boolean(assignment.key_after_submit)))
  const downloadKey = async () => {
    const reports = new Map<number, ReportKey>()
    for (const item of items.filter(i => i.kind === 'report' && i.report))
      reports.set(item.item_no, unwrap(await db.rpc('kas_report_key', { target: assignment.id, item: item.item_no })) as ReportKey)
    const nameOf = (code: string) => { const a = accounts.find(x => x.code === code); return a ? (language === 'en' && a.name_en ? a.name_en : a.name) : '' }
    const pair = (names: Record<string, [string, string]>, k: string) => names[k] ? t(...names[k]) : k
    const sheets = answerKeySheets(items, new Map(keys.map(k => [k.item_no, k.answer])), reports, {
      t, accountName: nameOf, section: k => pair(sectionNames, k), total: k => pair(totalNames, k),
      report: k => pair(reportNames, k), totalsOf: k => reportTotals[k as ReportType] ?? [],
    }, assignment.shuffle ? no => order.findIndex(i => i.item_no === no) + 1 : undefined)
    await exportSheets(`${t('Kunci jawaban', 'Answer key')} - ${assignment.title.slice(0, 60)}`, sheets)
    return true
  }
  const grade = submission && submission.max_score && Number(submission.max_score) > 0
    ? (submission.teacher_grade !== null ? Number(submission.teacher_grade) : Math.round(Number(submission.auto_score) * 10000 / Number(submission.max_score)) / 100)
    : null
  return <section className="panel stack">
    <div className="actions"><button className="secondary" type="button" onClick={onBack}><ArrowLeft size={16}/>{t('Kembali', 'Back')}</button></div>
    <h2>{assignment.title}</h2>
    {assignment.instructions && <p className="pre-line">{assignment.instructions}</p>}
    {assignment.due_at && <p className="muted">{t('Batas waktu', 'Deadline')}: {new Date(assignment.due_at).toLocaleString()}</p>}
    {isExam && <p className="muted">{t(`Ujian berwaktu · ${assignment.duration_minutes} menit · ${items.length} soal`, `Timed exam · ${assignment.duration_minutes} minutes · ${items.length} questions`)}</p>}
    {error && <Notice error>{error}</Notice>}
    {timeNote && <Notice>{timeNote}</Notice>}
    {running && open && remaining !== null && <div className={remaining <= 300 ? 'exam-timer warn' : 'exam-timer'} role="timer" aria-live="off">
      <Clock size={18}/>{t('Sisa waktu', 'Time left')} <strong>{clock(remaining)}</strong>
      <span className="muted">{t('Jawaban tersimpan otomatis tiap 30 detik.', 'Answers autosave every 30 seconds.')}</span></div>}
    {loaded && isExam && started === null && !done && assignment.status === 'published' && <section className="exam-start stack">
      <p>{t(`Setelah menekan Mulai, Anda punya ${assignment.duration_minutes} menit. Waktu tetap berjalan walau halaman ditutup. Jawaban dikumpulkan otomatis saat waktu habis.`,
        `After pressing Start you have ${assignment.duration_minutes} minutes. The clock keeps running even if you close the page. Answers are submitted automatically when time runs out.`)}</p>
      <AsyncButton primary label={t('Mulai ujian', 'Start exam')} done="" run={async () => {
        if (!window.confirm(t('Mulai ujian sekarang? Waktu mulai dihitung.', 'Start the exam now? The clock starts.'))) return false
        unwrap(await db.rpc('kas_exam_start', { target: assignment.id }))
        setVersion(v => v + 1)
        return false
      }}/>
    </section>}
    {done && !showScores && <Notice>{t('Ujian sudah dikumpulkan. Nilai akan terlihat setelah guru menutup ujian.', 'Exam submitted. Your grade appears after the teacher closes the exam.')}</Notice>}
    {done && showScores && <div className="metrics">
      <div><span>{t('Nilai', 'Grade')}</span><strong>{grade ?? '—'}</strong></div>
      <div><span>{t('Poin otomatis', 'Auto points')}</span><strong>{Number(submission!.auto_score)} / {Number(submission!.max_score)}</strong></div>
      {submission!.final_earned !== null && <div><span>{t('Cek hasil akhir', 'Final check')}</span><strong>{Number(submission!.final_earned)} / {Number(assignment.final_points)}</strong></div>}
    </div>}
    {keyOpen && keys.length + items.filter(i => i.kind === 'report').length > 0 && <div className="actions">
      <Notice>{t('Kunci jawaban sudah dikirim untuk bahan belajar: lihat kunci di setiap soal, atau unduh semuanya (jurnal, kertas kerja/neraca lajur, dan laporan) sebagai file Excel.',
        'The answer key is now available for study: see it under each question, or download everything (journals, worksheet and statements) as an Excel file.')}</Notice>
      <AsyncButton label={t('Unduh kunci jawaban (Excel)', 'Download answer key (Excel)')} done={t('File kunci jawaban diunduh.', 'Answer key downloaded.')} run={downloadKey}/></div>}
    {done && showScores && submission!.teacher_note && <Notice>{t('Catatan guru', 'Teacher note')}: {submission!.teacher_note}</Notice>}
    {done && assignment.mode !== 'practice' && <Notice>{t('Jawaban jurnal Anda sudah diposting ke perusahaan latihan — lihat di Buku besar, Kertas kerja, dan laporan keuangan.',
      'Your journal answers were posted to your practice company — see the General ledger, Worksheet, and financial statements.')}</Notice>}
    {done && assignment.mode === 'practice' && assignment.status === 'published' && <div className="actions">
      <Notice>{t('Latihan mandiri: bandingkan jawaban Anda dengan kunci di setiap soal, lalu ulangi bila perlu.', 'Self-practice: compare your answers with the key on each question, then retry if needed.')}</Notice>
      <AsyncButton label={t('Ulangi latihan', 'Retry practice')} done="" run={async () => {
        if (!window.confirm(t('Ulangi latihan? Jawaban dan nilai sebelumnya dihapus.', 'Retry? Your previous answers and score are cleared.'))) return false
        unwrap(await db.rpc('kas_practice_retry', { target: assignment.id }))
        setVersion(v => v + 1)
        return false
      }}/></div>}
    {loaded && hasDocs && !done && <Notice>{t('Tugas ini memakai Mode Transaksi: baca setiap nota, lalu input buktinya (tombol "Input bukti ini" di soal, atau menu Mode Transaksi). Jurnal yang dibuat KAS dari bukti Anda yang dinilai. Bukti dicocokkan dengan nomornya, atau pilih sendiri buktinya di soal.',
      'This assignment uses Transaction Mode: read each document and enter it (the "Enter this document" button, or the Transaction Mode menu). The journal KAS makes from your document is graded. Documents match by number, or pick one yourself.')}</Notice>}
    {loaded && stageOne && <Notice>{t('Tugas ini dua tahap. Tahap 1: kerjakan dan kumpulkan jurnal. Setelah itu jurnal Anda masuk ke Buku besar, lalu bagian neraca saldo dan laporan terbuka.',
      'This assignment has two stages. Stage 1: answer and submit the journals. They are then posted to your General ledger and the trial balance and statements open.')}</Notice>}
    {loaded && stageTwo && <Notice>{assignment.mode === 'practice'
      ? t('Tahap 2: jurnal Anda sudah dikumpulkan dan tidak bisa diubah. Latihan mandiri tidak memposting jurnal, jadi buku besar di bawah dihitung dari jawaban jurnal Anda. Susun neraca saldo dan laporan, lalu kumpulkan tugas.',
        'Stage 2: your journals are in and locked. Self-practice does not post journals, so the ledger below is built from your journal answers. Prepare the trial balance and statements, then submit.')
      : t('Tahap 2: jurnal Anda sudah dikumpulkan dan diposting ke Buku besar. Susun neraca saldo dan laporan dari buku besar di bawah, lalu kumpulkan tugas. Laporan otomatis di menu disembunyikan sampai tugas ini dikumpulkan.',
        'Stage 2: your journals are in and posted to the General ledger. Prepare the trial balance and statements from the ledger below, then submit. Automatic reports in the menu are hidden until you submit.')}</Notice>}
    {loaded && stageTwo && <StudentLedger company={company} through={ledgerThrough || `${new Date().getFullYear()}-12-31`} extra={practiceEntries} accounts={accounts}/>}
    {!loaded ? <p role="status">{t('Memuat soal…', 'Loading questions…')}</p> : (isExam && started === null && !done && assignment.status === 'published') ? null : order.filter(item => !(stageOne && item.kind === 'report') && !(stageTwo && item.kind === 'case')).map((item, position, shown) => {
      const firstReport = sharedTrial && item.kind === 'report' && shown.findIndex(i => i.kind === 'report') === position
      const no = String(item.item_no)
      const s = showScores ? scoreOf(item.item_no) : undefined
      const key = keyOf(item.item_no)
      return <Fragment key={no}>{firstReport && <SharedTrialBalance spec={sharedTrial} company={company} accounts={accounts}/>}<fieldset className="question">
        <legend>{t('Soal', 'Question')} {assignment.shuffle ? position + 1 : no} · {item.kind === 'report' && item.report ? t(...reportNames[item.report.type]) : t(...kindNames[item.kind])}{item.cp_element ? ` · ${item.cp_element}` : ''} · {Number(item.points)} {t('poin', 'pts')}
          {s && <> {' '}<span className={s.correct ? 'badge good' : Number(s.earned) > 0 ? 'badge warn' : 'badge danger'}>{Number(s.earned)} / {Number(s.possible)}</span></>}</legend>
        <p className="pre-line">{item.kind === 'case' && item.tx_date ? <strong>{new Date(item.tx_date + 'T00:00').toLocaleDateString()} — </strong> : null}
          {item.kind === 'case' && item.entry_kind === 'adjusting' && <span className="badge warn">{t('Jurnal penyesuaian', 'Adjusting entry')}</span>} {item.prompt}</p>
        {item.image_path && <NotaImage path={item.image_path}/>}
        {item.kind === 'case' && item.document && <BuktiAnswer doc={item.document} company={company} open={open && !stageTwo} done={done || stageTwo}
          docs={docs} picked={answers[no]?.document_id ?? ''} matched={docFor(item)} saved={answers[no]}
          onPick={id => setAnswers(a => ({ ...a, [no]: id ? { document_id: id } : {} }))} onPosted={() => setDocVersion(v => v + 1)}/>}
        {item.kind === 'case' && !item.document && <LineEditor label={'a' + no} lines={lines[no] ?? []} accounts={accounts} readOnly={!open || stageTwo}
          setLines={next => setLines(current => ({ ...current, [no]: next }))}/>}
        {item.kind === 'choice' && <div className="stack">{optionOrder(item).map((i, shown) => <label className="choice" key={i}>
          {item.multi
            ? <input type="checkbox" disabled={!open} checked={answers[no]?.choices?.includes(i) ?? false}
                onChange={e => setAnswers(a => { const now = a[no]?.choices ?? []
                  return { ...a, [no]: { choices: e.target.checked ? [...now, i] : now.filter(c => c !== i) } } })}/>
            : <input type="radio" name={'q' + no} disabled={!open} checked={answers[no]?.choice === i}
                onChange={() => setAnswers(a => ({ ...a, [no]: { choice: i } }))}/>}
          <span>{String.fromCharCode(65 + shown)}. {(item.options ?? [])[i]}</span>
          {(key?.choice === i || key?.choices?.includes(i)) && <span className="badge good">{t('Kunci', 'Key')}</span>}
        </label>)}{item.multi && <p className="muted">{t('Pilih semua jawaban yang benar.', 'Select every correct answer.')}</p>}</div>}
        {item.kind === 'short' && <><input disabled={!open} maxLength={500} value={answers[no]?.text ?? ''}
          onChange={e => setAnswers(a => ({ ...a, [no]: { text: e.target.value } }))}/>
          {key?.accepted && <p className="muted">{t('Kunci', 'Key')}: {key.accepted.join(' / ')}</p>}</>}
        {item.kind === 'report' && item.report && <ReportAnswerForm assignment={assignment.id} itemNo={item.item_no} spec={item.report} accounts={accounts}
          company={company} readOnly={!open} answer={answers[no]?.report ?? emptyReport()}
          setAnswer={report => setAnswers(a => ({ ...a, [no]: { report } }))}
          detail={s?.detail && 'possible' in s.detail ? s.detail as ReportDetail : null}
          canSeeKey={keyOpen} sharedTrial={Boolean(sharedTrial)}
          extra={assignment.mode === 'practice' ? practiceLines : undefined} chain={chain}/>}
        {item.kind === 'setup' && <SetupAnswer sections={item.setup?.sections ?? []} detail={s?.detail as SetupDetail | undefined}/>}
        {item.kind === 'case' && key?.lines && <details><summary>{t('Kunci jawaban', 'Answer key')}</summary><KeyLines lines={key.lines}/></details>}
      </fieldset></Fragment>
    })}
    {loaded && open && <div className="actions">
      <AsyncButton label={t('Simpan jawaban sementara', 'Save draft answers')} done={t('Jawaban disimpan.', 'Answers saved.')} run={async () => {
        unwrap(await db.rpc('kas_answer_save', { target: assignment.id, answer_map: collect() }))
        return true
      }}/>
      {stageOne && <AsyncButton primary label={hasDocs ? t('Kumpulkan bukti dan jurnal (tahap 1)', 'Submit documents and journals (stage 1)') : t('Kumpulkan jurnal (tahap 1)', 'Submit journals (stage 1)')} done={t('Jurnal dikumpulkan.', 'Journals submitted.')} run={async () => {
        const answerMap = collect()
        const missing = items.filter(i => i.kind === 'case' && !answeredCase(i, answerMap)).length
        if (!window.confirm(missing
          ? t(`${missing} soal jurnal belum dijawab. Tetap kumpulkan jurnal? Jurnal tidak bisa diubah lagi.`, `${missing} journal questions are unanswered. Submit the journals anyway? They cannot be changed afterwards.`)
          : t('Kumpulkan jurnal? Jurnal tidak bisa diubah lagi dan akan masuk ke Buku besar. Setelah itu bagian neraca saldo dan laporan terbuka.',
            'Submit the journals? They cannot be changed afterwards and go to your General ledger. The trial balance and statements then open.'))) return false
        unwrap(await db.rpc('kas_journal_submit', { target: assignment.id, answer_map: answerMap }))
        window.dispatchEvent(new Event('kas:stage'))
        setVersion(v => v + 1)
        return true
      }}/>}
      {!stageOne && <AsyncButton primary label={isExam ? t('Kumpulkan ujian', 'Submit exam') : t('Kumpulkan tugas', 'Submit assignment')} done={t('Tugas dikumpulkan.', 'Assignment submitted.')} run={async () => {
        const answerMap = collect()
        const missing = items.filter(i => i.kind === 'case' ? !answeredCase(i, answerMap) : !answerMap[String(i.item_no)]).length
        if (!window.confirm(missing
          ? t(`${missing} soal belum dijawab. Tetap kumpulkan? Jawaban tidak bisa diubah lagi.`, `${missing} questions are unanswered. Submit anyway? Answers cannot be changed afterwards.`)
          : t('Kumpulkan tugas? Jawaban tidak bisa diubah lagi dan jurnal akan diposting ke perusahaan latihan.', 'Submit? Answers cannot be changed afterwards and journals will be posted to your practice company.'))) return false
        unwrap(await db.rpc('kas_answer_submit', { target: assignment.id, answer_map: answerMap }))
        window.dispatchEvent(new Event('kas:stage'))
        setVersion(v => v + 1)
        return true
      }}/>}
    </div>}
    {loaded && !open && !done && !(isExam && started === null && assignment.status === 'published') && !timeNote
      && <Notice>{t('Tidak menerima jawaban lagi. Jawaban yang sudah tersimpan dikumpulkan saat guru menutupnya.', 'No longer accepting answers. Saved answers are submitted when the teacher closes it.')}</Notice>}
  </section>
}

type StudentDoc = { id: string; kind: string; number: string; doc_date: string; contact_name: string | null; total: string; status: string }
// Soal Mode Transaksi di halaman murid: nota, formulir Mode Transaksi di tempat, dan bukti yang dipakai untuk menjawab.
function BuktiAnswer({ doc, company, open, done, docs, picked, matched, saved, onPick, onPosted }: {
  doc: Bukti; company: string | null; open: boolean; done: boolean; docs: StudentDoc[]; picked: string; matched: StudentDoc | null; saved?: Answer
  onPick: (id: string) => void; onPosted: () => void }) {
  const t = useT()
  const language = useContext(Language)
  const [entering, setEntering] = useState(false)
  const menu = buktiMenus[doc.kind]
  const sameKind = docs.filter(d => d.status === 'posted' && d.kind === doc.kind)
  return <div className="stack bukti-answer">
    <NotaCard doc={doc}/>
    {open && <>
      <p className="muted">{t(`Input nota ini di Mode Transaksi › ${menu.id} dengan nomor bukti ${doc.number}. KAS membuat jurnalnya; jurnal itulah yang dinilai.`,
        `Enter this document under Transaction Mode › ${menu.en} with document number ${doc.number}. KAS makes the journal, and that journal is graded.`)}</p>
      <div className="actions">
        <button type="button" className={entering ? 'primary' : 'secondary'} disabled={!company} onClick={() => setEntering(e => !e)}>
          {entering ? t('Tutup formulir', 'Close the form') : t('Input bukti ini', 'Enter this document')}</button>
        <Field label={t('Bukti yang dipakai untuk soal ini', 'Document used for this question')}><select value={picked} onChange={e => onPick(e.target.value)}>
          <option value="">{t(`Otomatis: bukti bernomor ${doc.number}`, `Automatic: document numbered ${doc.number}`)}</option>
          {sameKind.map(d => <option key={d.id} value={d.id}>{d.number} · {d.doc_date}{d.contact_name ? ` · ${d.contact_name}` : ''} · {formatMoney(cents(String(d.total)), language)}</option>)}
        </select></Field>
      </div>
      <p className={matched ? 'muted' : 'muted warn-text'}>{matched
        ? t(`Bukti yang akan dinilai: ${matched.number} (${formatMoney(cents(String(matched.total)), language)}).`, `Document to be graded: ${matched.number}.`)
        : t('Belum ada bukti yang cocok. Simpan buktinya dulu, atau pilih bukti di atas.', 'No matching document yet. Save it first, or pick one above.')}</p>
      {entering && company && <div className="bukti-form"><Transaksi company={company} section={menu.section} canPost onPosted={onPosted}/></div>}
    </>}
    {done && saved?.lines?.length ? <details><summary>{t(`Jurnal dari bukti Anda (${saved.number ?? ''})`, `Journal from your document (${saved.number ?? ''})`)}</summary><KeyLines lines={saved.lines}/></details>
      : done ? <p className="muted">{t('Tidak ada bukti yang dinilai untuk soal ini.', 'No document was graded for this question.')}</p> : null}
  </div>
}

function StudentView({ user, classes }: { user: string; classes: Classroom[] }) {
  const db = supabase!
  const t = useT()
  const [list, setList] = useState<Assignment[]>([])
  const [subs, setSubs] = useState<Submission[]>([])
  const workModeOf = useWorkModes(list)
  const [opened, setOpened] = useState<Assignment | null>(null)
  const [version, setVersion] = useState(0)
  const { error, fail } = useFailure()
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [a, s] = await Promise.all([
          db.from('assignments').select(assignmentColumns).neq('status', 'draft').order('created_at', { ascending: false }),
          db.from('submissions').select(submissionColumns).eq('student_id', user),
        ])
        if (!live) return
        const mine = new Set(classes.map(c => c.id))
        setList((unwrap(a) as Assignment[]).filter(x => mine.has(x.class_id))); setSubs(unwrap(s) as Submission[])
      } catch (e) { if (live) fail(e) }
    })()
    return () => { live = false }
  }, [user, version, classes.length]) // eslint-disable-line react-hooks/exhaustive-deps
  if (opened) return <AnswerSheet assignment={opened} user={user} onBack={() => { setOpened(null); setVersion(v => v + 1) }}/>
  const className = (id: string) => classes.find(c => c.id === id)?.name ?? ''
  return <section className="panel stack">
    <h2>{t('Tugas saya', 'My assignments')}</h2>
    {error && <Notice error>{error}</Notice>}
    <DataTable headers={[t('Tugas', 'Assignment'), t('Kelas', 'Class'), t('Batas waktu', 'Deadline'), t('Status', 'Status'), t('Nilai', 'Grade'), '']}
      rows={list.map(a => {
        const s = subs.find(x => x.assignment_id === a.id)
        const status = s?.status === 'submitted' ? 'submitted' : a.status === 'closed' ? 'closed' : s?.journal_posted_at ? 'journals' : s?.started_at ? 'working' : s ? 'draft' : 'not_started'
        const hidden = a.mode === 'exam' && a.status !== 'closed'
        const grade = !hidden && s?.status === 'submitted' && s.max_score && Number(s.max_score) > 0
          ? (s.teacher_grade !== null ? Number(s.teacher_grade) : Math.round(Number(s.auto_score) * 10000 / Number(s.max_score)) / 100) : null
        return { key: a.id, cells: [<span>{a.title}{a.mode === 'exam' && <> <span className="badge admin"><Clock size={13}/>{t(`Ujian ${a.duration_minutes} mnt`, `Exam ${a.duration_minutes} min`)}</span></>}
          {a.mode === 'practice' && <> <span className="badge good">{t('Latihan', 'Practice')}</span></>}
          {workModeOf(a) !== 'journal' && <> <span className="badge">{t('Mode Transaksi', 'Transaction Mode')}</span></>}</span>, className(a.class_id), a.due_at ? new Date(a.due_at).toLocaleString() : '—',
          <span className={badgeClass(status)}>{t(...statusNames[status])}</span>, grade ?? '—',
          <button className="link-button" onClick={() => setOpened(a)}>{status === 'submitted' || a.status === 'closed' ? t('Lihat', 'View')
            : a.mode === 'exam' && status === 'not_started' ? t('Mulai ujian', 'Start exam') : t('Kerjakan', 'Work on it')}</button>] }
      })}/>
    {classes.map(c => <CpReport key={c.id} classroom={c} mine/>)}
  </section>
}

export function Assignments({ user, classes, schools }: { user: string; classes: Classroom[]; schools: School[] }) {
  const db = supabase!
  const t = useT()
  const [studentClasses, setStudentClasses] = useState<string[] | null>(null)
  useEffect(() => {
    let live = true
    void db.from('students').select('class_id').eq('user_id', user).then(r => { if (live) setStudentClasses((r.data ?? []).map(x => x.class_id as string)) })
    return () => { live = false }
  }, [db, user])
  const teaching = classes.filter(c => c.teacher_id === user || schools.some(s => s.id === c.school_id))
  const learning = classes.filter(c => studentClasses?.includes(c.id))
  if (studentClasses === null) return <p role="status">{t('Memuat…', 'Loading…')}</p>
  if (!teaching.length && !learning.length) return <section className="panel"><p>{t('Belum ada kelas. Guru membuat tugas untuk kelas yang diajarnya; siswa melihat tugas setelah didaftarkan ke kelas.',
    'No classes yet. Teachers create assignments for their classes; students see assignments once enrolled.')}</p></section>
  return <div className="stack">
    {teaching.length > 0 && <TeacherView classes={teaching}/>}
    {learning.length > 0 && <StudentView user={user} classes={learning}/>}
  </div>
}

// Dipakai pratinjau (demo dengan data contoh) dan pengujian tampilan.
export { Editor as AssignmentEditor, AnswerSheet }

type SetupDetail = { ok?: number; possible?: number; sections?: Record<string, { ok: number; possible: number; wrong?: string[] }> }
// Soal "Siapkan data awal": murid mengisi di menu Data awal; setelah dinilai tampil hasil per bagian dan isian yang belum tepat.
export function SetupAnswer({ sections, detail }: { sections: SetupSection[]; detail?: SetupDetail }) {
  const t = useT()
  const scored = detail?.sections
  return <div className="stack">
    <p className="muted">{t('Kerjakan di menu Data awal (Daftar akun, Neraca saldo awal, Piutang per pelanggan, Utang per pemasok, Persediaan awal, Aset tetap) pada buku latihan tugas ini. Yang dinilai:',
      'Work under Opening data in this assignment’s practice book. Graded sections:')}</p>
    <ul className="setup-sections">{setupSections.filter(([k]) => sections.includes(k)).map(([k, id, en]) => {
      const part = scored?.[k]
      return <li key={k}>{t(id, en)}{part && <> {' '}<span className={part.ok === part.possible ? 'badge good' : part.ok > 0 ? 'badge warn' : 'badge danger'}>{part.ok} / {part.possible}</span>
        {part.wrong && part.wrong.length > 0 && <span className="muted"> · {t('belum tepat: ', 'not yet right: ')}{part.wrong.slice(0, 12).join(', ')}{part.wrong.length > 12 ? ` (+${part.wrong.length - 12})` : ''}</span>}</>}</li>
    })}</ul>
  </div>
}
