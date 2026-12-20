// Alat soal di editor tugas (khusus guru/admin): buat soal otomatis dengan Gemini dan impor soal dari foto, Excel/CSV, atau Word.
// Semua hasil masuk sebagai draf soal di editor; guru memeriksa dan mengubahnya sebelum menyimpan tugas.
import { useEffect, useRef, useState } from 'react'
import { BookOpen, Camera, FileDown, Receipt, Sparkles, Upload, X } from 'lucide-react'
import { supabase, type Account } from './data'
import { Field, Notice, useT } from './ui'
import type { PackageItem } from './ukk'
type SetupItem = Extract<PackageItem, { kind: 'setup' }>
const setupText = 'Siapkan data awal perusahaan sesuai naskah soal di menu Data awal: daftar akun, neraca saldo awal, piutang per pelanggan, utang per pemasok, persediaan awal, dan aset tetap. Nilai dihitung otomatis saat tugas dikumpulkan.'
import { cleanAccountMap, cleanDocAccounts, cleanOpening, mergeOpening, openingAccounts, recodeItems } from './docAccounts'
import { draftFromExtract, draftToRaw, draftToSheets, fixAssetAccounts, kasControlCodes, openingLinesWithContacts, recodeDraft, sheetsToDraft, type Draft } from './conversion'
import { guessBukti, settingsFromText, settleDocuments, type MaterialContext } from './bukti'
import { ConversionReview, type MaterialChoice } from './ConversionReview'
import { reportPrompts } from './ReportQuestion'
import { checkItems, parseCsv, readDocxText, readXlsxSheets, rowsToItems, templateHeader, templateRows } from './questionImport'

const companyTypes = ['Perusahaan jasa', 'Perusahaan dagang', 'Perusahaan manufaktur', 'Instansi pemerintah (SAP)', 'Koperasi simpan pinjam']
type Nota = { key: string; blob: Blob; name: string; url: string }
const perBatch = 10, maxQueue = 60
// Tombol kamera HP disembunyikan sementara atas permintaan Tewe (agar guru tidak bingung); ubah ke true untuk menampilkannya lagi.
const showCamera = false
// Mata pelajaran yang memakai jurnal dan daftar akun. Mapel lain (atau bila guru mematikan centangnya) memakai soal umum.
const accountingSubject = /akunt|keuangan|pajak|perbankan|\bakl\b|myob|lembaga|manufaktur|dagang|jurnal|spreadsheet/i
export const isAccountingSubject = (subject: string | null | undefined) => !subject?.trim() || accountingSubject.test(subject)
type Material = { name: string; text?: string; images?: { mime: string; data: string }[]; cut?: boolean }
const materialLimit = 60000, materialPages = 5, pdfBatch = 10, textPart = 110000
const kindOptions = [['case', 'Jurnal (transaksi)'], ['choice', 'Pilihan ganda'], ['multi', 'PG kompleks'], ['short', 'Isian singkat']] as const

// Foto diperkecil (sisi terpanjang 1600 px, JPEG) agar cepat dikirim dan hemat kuota.
// Teks panjang dipotong per bagian di batas paragraf agar tiap panggilan AI muat.
function splitText(text: string, size: number): string[] {
  const parts: string[] = []
  let current = ''
  for (const block of text.split(/\n{2,}/)) {
    for (let k = 0; k < block.length; k += size) {
      const piece = block.slice(k, k + size)
      if (current && current.length + piece.length + 2 > size) { parts.push(current); current = '' }
      current = current ? `${current}\n\n${piece}` : piece
    }
  }
  if (current.trim()) parts.push(current)
  return parts
}

async function photoData(file: Blob): Promise<{ mime: string; data: string }> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const url = canvas.toDataURL('image/jpeg', 0.85)
  return { mime: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) }
}

// Gambar nota pada soal (bucket privat soal-nota, dibuka lewat URL bertanda tangan).
export function NotaImage({ path }: { path: string }) {
  const t = useT()
  const [url, setUrl] = useState('')
  useEffect(() => {
    let live = true
    void supabase?.storage.from('soal-nota').createSignedUrl(path, 6 * 3600).then(r => { if (live) setUrl(r.data?.signedUrl ?? '') })
    return () => { live = false }
  }, [path])
  return <figure className="nota-image">
    {url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={t('Bukti transaksi', 'Source document')} loading="lazy"/></a>
      : <span className="muted">{t('Memuat gambar nota…', 'Loading receipt…')}</span>}
    <figcaption className="muted">{t('Bukti transaksi. Ketuk gambar untuk memperbesar.', 'Source document. Tap to enlarge.')}</figcaption>
  </figure>
}

export type AssignmentMeta = { title: string; instructions: string; overwrite: boolean; inventory?: string; tax?: string }
// Isi materi untuk nota otomatis Mode Transaksi: pelanggan/pemasok, barang, sistem persediaan, kode pajak.
export type NotaContext = { contacts: { kind: string; code?: string; name: string; amount?: string | number }[]; stock: { code: string; name: string; unit?: string; qty: string | number; unit_cost: string | number }[]; inventory: string; taxCode: string }
const docKindOptions = [['sales_invoice', 'Faktur penjualan'], ['purchase_invoice', 'Faktur pembelian'], ['customer_receipt', 'Penerimaan piutang'], ['supplier_payment', 'Pembayaran utang'], ['cash_in', 'Kas masuk lain'], ['cash_out', 'Kas keluar (beban)']] as const

// Potong satu nota dari halaman berdasarkan kotak [ymin,xmin,ymax,xmax] skala 0-1000 (dengan sedikit margin).
// Kotak tidak sah atau hampir seluruh halaman → halaman utuh.
export async function cropNota(jpegBase64: string, box: unknown): Promise<Blob> {
  const bytes = Uint8Array.from(atob(jpegBase64), c => c.charCodeAt(0))
  const whole = new Blob([bytes], { type: 'image/jpeg' })
  const b = Array.isArray(box) && box.length === 4 ? box.map(Number) : null
  if (!b || b.some(v => !Number.isFinite(v)) || b[2] <= b[0] || b[3] <= b[1]) return whole
  const [y0, x0, y1, x1] = b.map(v => Math.min(1000, Math.max(0, v)) / 1000)
  if ((y1 - y0) * (x1 - x0) > 0.9) return whole
  const bitmap = await createImageBitmap(whole)
  const pad = 0.015
  const left = Math.max(0, x0 - pad) * bitmap.width, top = Math.max(0, y0 - pad) * bitmap.height
  const width = Math.min(1, x1 + pad) * bitmap.width - left, height = Math.min(1, y1 + pad) * bitmap.height - top
  if (width < 40 || height < 40) return whole
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width); canvas.height = Math.round(height)
  canvas.getContext('2d')!.drawImage(bitmap, left, top, width, height, 0, 0, canvas.width, canvas.height)
  return await new Promise<Blob>(resolve => canvas.toBlob(out => resolve(out ?? whole), 'image/jpeg', 0.88))
}

// Naskah soal yang sudah diterjemahkan ke format KAS menunggu diperiksa guru sebelum soalnya dimasukkan (lihat ConversionReview).
type Review = { draft: Draft; notes: string[]; meta?: AssignmentMeta; aiMap: Map<string, string>; swaps?: [string, string, string][] }
const monthEnd = (date: string) => { const [y, m] = date.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }
const materialErrors: Record<string, [string, string]> = {
  too_many_materials: ['Kelas ini sudah punya 20 materi, batas maksimal.', 'This class already has 20 materials.'],
  unbalanced: ['Neraca saldo naskah tidak seimbang. Pilih "Tanpa saldo awal" atau periksa naskahnya.', 'The trial balance does not balance.'],
  invalid_opening: ['Neraca saldo naskah tidak bisa dipakai (akun atau tanggalnya tidak cocok).', 'The trial balance could not be used.'],
  duplicate_account: ['Ada kode akun ganda di daftar akun naskah.', 'The chart of accounts has duplicate codes.'],
  invalid_accounts: ['Daftar akun naskah tidak bisa dipakai.', 'The chart of accounts could not be used.'],
  invalid_contacts: ['Daftar pelanggan/pemasok tidak bisa dipakai (kode ganda atau tidak cocok dengan akun piutang/utang).', 'The customer/supplier list could not be used.'],
  invalid_assets: ['Daftar aset tetap tidak bisa dipakai (periksa tanggal, harga, umur, dan akunnya).', 'The fixed asset list could not be used.'],
  invalid_stock: ['Persediaan awal tidak bisa dipakai (periksa kode, jumlah, dan harga per unit).', 'The opening stock list could not be used.'],
  not_allowed: ['Hanya guru kelas ini yang bisa menambah materi.', 'Only this class teacher can add materials.'],
}

export function QuestionTools({ accounts, year, room, first, mode, minutes, subject, classroom, onAdd, onMaterial, onReviewing, notaContext }: {
  accounts: Account[]; year: number; room: number; first: number; mode: string; minutes: string; subject?: string | null
  classroom?: string
  onAdd: (items: PackageItem[], meta?: AssignmentMeta) => void
  onMaterial?: (material: { id: string; title: string; accounts: Account[]; year: number; self_setup?: boolean }) => void
  // Dipanggil saat tabel periksa naskah/AI dibuka atau ditutup, agar editor tugas bisa menyembunyikan daftar soalnya.
  onReviewing?: (open: boolean) => void
  notaContext?: NotaContext
}) {
  const t = useT()
  const [open, setOpen] = useState<'' | 'ai' | 'file'>('')
  const [company, setCompany] = useState(companyTypes[0])
  // Jenis soal mengikuti mata pelajaran tugas; guru tetap bisa mengubah centang "Soal akuntansi".
  const [accountingChoice, setAccountingChoice] = useState<boolean | null>(null)
  useEffect(() => { setAccountingChoice(null) }, [subject])
  const accounting = accountingChoice ?? isAccountingSubject(subject)
  const [kinds, setKinds] = useState<string[]>(() => isAccountingSubject(subject) ? ['case'] : ['choice'])
  useEffect(() => { if (!accounting) setKinds(k => { const rest = k.filter(x => x !== 'case'); return rest.length ? rest : ['choice'] }) }, [accounting])
  const shownKinds = kindOptions.filter(([key]) => accounting || key !== 'case')
  const [material, setMaterial] = useState<Material | null>(null)
  const materialInput = useRef<HTMLInputElement>(null)
  const [count, setCount] = useState('5')
  const [level, setLevel] = useState('sedang')
  const [topic, setTopic] = useState('')
  const [fillAll, setFillAll] = useState(true)
  // Soal otomatis dengan saldo awal: AI ikut menyusun neraca saldo awal, pelanggan/pemasok, dan aset tetap, lalu dipasang sebagai materi baru.
  const [withOpening, setWithOpening] = useState(false)
  // Mode Transaksi: naskah dibaca menjadi soal input bukti, atau AI membuat nota/faktur contoh dari isi materi.
  const [bukti, setBukti] = useState(false)
  const [notaMode, setNotaMode] = useState(false)
  const [month, setMonth] = useState(`${year}-12`)
  const [docKinds, setDocKinds] = useState<string[]>(['sales_invoice', 'purchase_invoice', 'customer_receipt', 'supplier_payment', 'cash_out'])
  const [busy, setBusyState] = useState('')
  const busyLabel = useRef('')
  const setBusy = (label: string) => { busyLabel.current = label; setBusyState(label) }
  const [error, setError] = useState('')
  const [report, setReport] = useState<{ added: number; problems: string[]; filled: boolean; note?: string } | null>(null)
  const [review, setReview] = useState<Review | null>(null)
  // Saat tabel periksa hasil AI/naskah muncul, tampilkan dari bagian atasnya.
  const reviewBox = useRef<HTMLDivElement>(null)
  const reviewOpen = review !== null
  useEffect(() => { if (reviewOpen) reviewBox.current?.scrollIntoView({ block: 'start' }) }, [reviewOpen])
  useEffect(() => { onReviewing?.(reviewOpen) }, [reviewOpen]) // eslint-disable-line react-hooks/exhaustive-deps
  const fileInput = useRef<HTMLInputElement>(null)
  const notaInput = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const [queue, setQueue] = useState<Nota[]>([])
  const postable = accounts.filter(a => !a.is_header && a.is_active !== false)
  // Sebelum tabel periksa: akun akumulasi aset yang salah ketik dibetulkan, dan (Mode Transaksi) setiap transaksi dijadikan nota yang
  // dilengkapi dari teks soal dan kunci naskah. Nota hanya dipakai bila kunci yang dihitung KAS sama dengan kunci naskah.
  const prepareReview = (input: Draft, meta?: AssignmentMeta): { draft: Draft; notes: string[]; meta?: AssignmentMeta } => {
    const { draft, fixed } = fixAssetAccounts(input)
    const notes = fixed.length ? [t(`Akun akumulasi penyusutan dibetulkan: ${fixed.join('; ')}.`, `Accumulated depreciation accounts fixed: ${fixed.join('; ')}.`)] : []
    if (!(bukti && accounting)) return { draft, notes, meta }
    const found = settingsFromText(`${draft.instructions}\n${meta?.instructions ?? ''}`)
    const inventory: 'periodic' | 'perpetual' = (meta?.inventory === 'perpetual' || meta?.inventory === 'periodic' ? meta.inventory : found.inventory)
      ?? (notaContext?.inventory === 'perpetual' ? 'perpetual' : 'periodic')
    const tax = found.tax ?? meta?.tax ?? notaContext?.taxCode ?? 'PPN'
    const own = draft.accounts.length > 0
    const ctx: MaterialContext = { accounts: own ? draft.accounts : postable, inventory, taxCode: tax,
      stock: own ? draft.stock ?? [] : notaContext?.stock ?? [], contacts: own ? draft.contacts ?? [] : notaContext?.contacts ?? [] }
    const cases = draft.items.map((item, index) => ({ item, index })).filter(x => x.item.kind === 'case' && x.item.entry_kind === 'general')
    const result = settleDocuments(cases.map(({ item }) => ({ prompt: item.prompt, lines: item.lines,
      document: item.document ?? guessBukti(item.prompt, item.tx_date, ctx.contacts ?? []) ?? undefined })), ctx)
    const items = draft.items.slice()
    cases.forEach(({ index }, n) => {
      const doc = result.items[n].document
      const { document: _old, ...rest } = items[index]
      items[index] = doc ? { ...rest, document: doc } : rest
    })
    const total = cases.length
    notes.push(t(`Mode Transaksi: ${result.kept} dari ${total} transaksi menjadi nota yang diinput murid. Kunci jurnal setiap nota sama dengan kunci naskah${result.notes.length ? `, kecuali HPP pada ${result.notes.length} faktur penjualan yang dijelaskan di bawah` : ''} (persediaan ${inventory === 'perpetual' ? 'perpetual' : 'periodik'}, ${tax === 'PPN-SEPULUH' ? 'PPN 10%' : tax === 'PPN-DPP' ? 'PPN 12% DPP 11/12' : tax === 'BEBAS' ? 'tanpa PPN' : 'PPN 12%'}).`,
      `Transaction Mode: ${result.kept} of ${total} transactions became documents whose journal matches the paper's key.`))
    if (result.dropped.length) notes.push(t(`Tetap soal jurnal karena tidak bisa diinput sebagai nota: ${result.dropped.map(d => `${d.number} (${d.reason})`).join('; ')}.`,
      `Kept as journal questions: ${result.dropped.map(d => `${d.number} (${d.reason})`).join('; ')}.`))
    notes.push(...result.notes.map(n => n.text))
    return { draft: { ...draft, items }, notes, meta: { title: meta?.title ?? draft.title, instructions: meta?.instructions ?? draft.instructions, overwrite: meta?.overwrite ?? false, inventory, tax } }
  }
  const codes = postable.map(a => a.code)

  const finish = (raw: unknown, meta?: AssignmentMeta, extra: string[] = [], note?: string, known = codes, added: PackageItem[] = []) => {
    const { items, problems } = checkItems(raw, { accounts: known, date: `${year}-01-01`, numberFrom: first })
    problems.unshift(...extra)
    const kept = [...items, ...added].slice(0, Math.max(room, 0))
    if (kept.length < items.length) problems.push(t(`${items.length - kept.length} soal tidak dimasukkan karena batas 100 soal per tugas.`, `${items.length - kept.length} questions skipped (100 per assignment limit).`))
    if (!kept.length) throw new Error(t('Tidak ada soal yang terbaca. Periksa berkas atau coba lagi.', 'No questions found. Check the file or try again.'))
    onAdd(kept, meta)
    setReport({ added: kept.length, problems, filled: !!meta, note })
  }

  // AI Google kadang penuh. Bila server melapor penuh atau terlalu lama, peramban menunggu lalu mencoba lagi sendiri (3 kali percobaan);
  // percobaan yang gagal karena penuh tidak dihitung ke batas pemakaian guru.
  async function callAi(body: Record<string, unknown>) {
    const label = busyLabel.current
    let data: unknown = null, code = ''
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (attempt > 1) {
        setBusy(t(`AI Google sedang penuh. Mencoba lagi (${attempt} dari 3)…`, `The AI is busy. Retrying (${attempt} of 3)…`))
        await new Promise(r => setTimeout(r, attempt === 2 ? 15000 : 40000))
      }
      const result = await supabase!.functions.invoke('kas-soal-ai', {
        body: { ...(bukti && accounting && body.mode === 'extract' ? { transaction: true } : {}), ...body, year, company, assignment_mode: mode, minutes, subject: subject ?? '', accounting, accounts: accounting ? postable.map(a => ({ code: a.code, name: a.name })) : [] },
      })
      data = result.data; code = (data as { error?: string } | null)?.error ?? ''
      let status = 0
      if (result.error && 'context' in result.error && result.error.context instanceof Response) {
        status = result.error.context.status
        try { code = ((await result.error.context.json()) as { error?: string }).error ?? code } catch { /* biarkan */ }
      }
      const retry = code === 'overloaded' || code === 'upstream' || (!!result.error && !code && (status === 0 || status >= 500))
      if (!retry) break
    }
    if (label) setBusy(label)
    const reply = data as { items?: unknown[]; title?: string; instructions?: string; company_type?: string; company_name?: string; inventory_system?: string; tax_code?: string
      doc_accounts?: unknown[]; opening?: unknown; account_map?: unknown[]; contacts?: unknown[]; assets?: unknown[]; stock?: unknown[] } | null
    // Nota (Mode Transaksi) hanya dipakai bila guru memintanya; selain itu soal tetap soal jurnal biasa.
    const wantsDocs = body.transaction === true || (bukti && accounting && body.mode === 'extract')
    if (reply?.items) return { items: wantsDocs ? reply.items : reply.items.map(i => { if (!i || typeof i !== 'object') return i; const { document: _d, ...rest } = i as Record<string, unknown>; return rest }), companyType: reply.company_type ?? '', companyName: reply.company_name ?? '',
      docAccounts: reply.doc_accounts ?? [], opening: reply.opening ?? null, accountMap: reply.account_map ?? [],
      contacts: reply.contacts ?? [], assets: reply.assets ?? [], stock: reply.stock ?? [], meta: { title: reply.title ?? '', instructions: reply.instructions ?? '', overwrite: (body.mode === 'generate' || body.mode === 'material') && fillAll,
        ...(reply.inventory_system ? { inventory: reply.inventory_system } : {}), ...(reply.tax_code ? { tax: reply.tax_code } : {}) } }
    throw new Error(code === 'busy' ? t('Batas pemakaian AI gratis tercapai (10 kali per jam, 30 kali per hari per guru). Coba lagi nanti.', 'Free AI limit reached (10 per hour, 30 per day per teacher). Try again later.')
      : code === 'forbidden' ? t('Fitur ini khusus guru dan admin sekolah yang sudah disetujui.', 'Only approved teachers and school admins can use this.')
      : code === 'not_configured' ? t('Kunci Gemini belum dipasang di server.', 'The Gemini key is not configured on the server.')
      : code === 'too_large' ? t('Foto atau materi terlalu besar. Pakai lebih sedikit halaman.', 'The photo or material is too large. Use fewer pages.')
      : code === 'overloaded' ? t('AI Google sedang penuh. KAS sudah mencoba 3 kali; coba lagi beberapa menit lagi. Percobaan ini tidak mengurangi batas pemakaian Bapak/Ibu.', 'The AI is overloaded. Try again in a few minutes; this did not count toward your limit.')
      : t('AI sedang tidak bisa dihubungi. Coba lagi sebentar lagi.', 'The AI could not be reached. Try again shortly.'))
  }

  async function run(label: string, work: () => Promise<void>) {
    setBusy(label); setError(''); setReport(null)
    try { await work() } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    setBusy('')
  }

  const generate = () => run(t('Membuat soal…', 'Generating…'), async () => {
    setReview(null)
    if (accounting && notaMode) {
      if (!docKinds.length) throw new Error(t('Pilih minimal satu jenis bukti.', 'Choose at least one document type.'))
      const ctx = notaContext ?? { contacts: [], stock: [], inventory: 'periodic', taxCode: 'PPN' }
      const result = await callAi({ mode: 'generate', transaction: true, kinds: ['case'], count: Number(count), level, topic, month, doc_kinds: docKinds,
        contacts: ctx.contacts.slice(0, 60), stock: ctx.stock.slice(0, 60), inventory_system: ctx.inventory, tax_code: ctx.taxCode })
      const made = (result.items as { document?: unknown }[]).filter(i => i?.document)
      if (!made.length) throw new Error(t('AI tidak membuat nota. Coba lagi.', 'The AI made no source documents. Try again.'))
      finish(made, result.meta)
      return
    }
    const used = accounting ? kinds : kinds.filter(k => k !== 'case')
    if (!used.length) throw new Error(t('Pilih minimal satu jenis soal.', 'Choose at least one question type.'))
    const opening = accounting && withOpening && !material
    const result = material
      ? await callAi({ mode: 'material', kinds: used, count: Number(count), level, topic, text: material.text ?? '', images: material.images ?? [] })
      : await callAi({ mode: 'generate', kinds: used, count: Number(count), level, topic, with_opening: opening })
    if (!opening) { finish(result.items, result.meta); return }
    // Daftar akun perusahaan tujuan dipakai sebagai daftar akun materi baru; guru memeriksa saldo awal di tabel konversi.
    const fixed = openingAccounts(result.opening, cleanDocAccounts(postable.map(a => ({ code: a.code, name: a.name, kind: a.kind, normal: a.normal_balance }))))
    const draft = draftFromExtract({ items: result.items, companyType: company, companyName: '', title: result.meta.title, instructions: result.meta.instructions,
      accounts: fixed.accounts, opening: cleanOpening(fixed.opening, fixed.accounts, year), contacts: result.contacts, assets: result.assets, stock: result.stock }, year)
    if (!draft.items.length) throw new Error(t('Tidak ada soal yang terbuat. Coba lagi.', 'No questions were generated. Try again.'))
    setReview({ draft, notes: [draft.opening ? t('Saldo awal buatan AI ada di tab Saldo awal, Piutang & utang, Persediaan awal, dan Aset tetap. Periksa dulu, lalu pilih "Buat materi dan masukkan soal" agar terpasang di buku setiap murid.',
      'Check the AI-made opening balance, then create a material.') : t('AI tidak menyusun neraca saldo awal. Coba lagi atau isi saldo awal sendiri di tab Saldo awal.', 'The AI did not produce an opening balance.')],
      meta: result.meta, aiMap: new Map() })
  })

  // Materi guru (PDF, Word, teks, atau foto halaman buku) dibaca di perangkat; hanya teksnya (atau foto yang diperkecil) yang dikirim ke AI.
  const pickMaterial = (files: File[]) => run(t('Membaca materi…', 'Reading material…'), async () => {
    const file = files[0]
    if (!file) return
    const name = file.name.toLowerCase()
    if (files.some(f => f.size > 25 * 1024 * 1024)) throw new Error(t('Berkas lebih dari 25 MB.', 'File is larger than 25 MB.'))
    const withText = (text: string, label: string): Material => {
      const clean = text.replace(/\n{3,}/g, '\n\n').trim()
      if (clean.length < 40) throw new Error(t('Materi hampir kosong. Periksa berkasnya.', 'The material is almost empty.'))
      return { name: label, text: clean.slice(0, materialLimit), cut: clean.length > materialLimit }
    }
    if (name.endsWith('.pdf') || file.type === 'application/pdf') {
      const { pdfText, pdfToImages } = await import('./pdfPages')
      let text = ''
      try { text = await pdfText(file) } catch { throw new Error(t('PDF tidak bisa dibaca. Pastikan bukan PDF berkata sandi.', 'Could not read the PDF.')) }
      if (text.replace(/\s/g, '').length >= 200) setMaterial(withText(text, file.name))
      else {
        // PDF hasil scan: kirim beberapa halaman pertama sebagai gambar.
        const pages = await pdfToImages(file, materialPages)
        if (!pages.length) throw new Error(t('PDF kosong.', 'The PDF is empty.'))
        setMaterial({ name: `${file.name} (${pages.length} halaman pertama, hasil scan)`, images: await Promise.all(pages.map(p => photoData(p.blob))) })
      }
    } else if (name.endsWith('.docx')) setMaterial(withText(readDocxText(new Uint8Array(await file.arrayBuffer())), file.name))
    else if (name.endsWith('.txt') || name.endsWith('.md')) setMaterial(withText(await file.text(), file.name))
    else if (files.every(f => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic)$/i.test(f.name))) {
      const photos = files.slice(0, materialPages)
      setMaterial({ name: photos.length > 1 ? t(`${photos.length} foto halaman`, `${photos.length} page photos`) : file.name, images: await Promise.all(photos.map(photoData)), cut: files.length > materialPages })
    } else throw new Error(t('Format materi belum didukung. Pakai PDF, Word (.docx), teks (.txt), atau foto halaman.', 'Unsupported material. Use PDF, Word (.docx), text or page photos.'))
  })

  // Naskah panjang dibaca per bagian. Bagian lanjutan menerima konteks dari bagian awal (teks awal dokumen, atau ringkasan
  // ketentuan dari bagian pertama untuk PDF hasil scan) agar jenis perusahaan dan ketentuan soal tetap dipakai.
  // Bila satu bagian gagal (mis. batas AI tercapai), soal dari bagian sebelumnya tetap dimasukkan.
  async function extractParts(parts: ({ text: string } | { pages: [number, number] })[], scanned: boolean, total = 0, file?: File) {
    const collected: unknown[] = [], notes: string[] = [], mapping: unknown[] = []
    let meta: AssignmentMeta | undefined, companyType = '', companyName = '', context = '', docAccounts: unknown[] = [], opening: unknown = null
    const contacts: unknown[] = [], assets: unknown[] = [], stock: unknown[] = []
    for (let n = 0; n < parts.length; n++) {
      const part = parts[n]
      if (parts.length > 1) setBusy('pages' in part
        ? t(`Membaca halaman ${part.pages[0]}–${part.pages[1]} dari ${total}…`, `Reading pages ${part.pages[0]}–${part.pages[1]} of ${total}…`)
        : t(`Membaca bagian ${n + 1} dari ${parts.length}…`, `Reading part ${n + 1} of ${parts.length}…`))
      try {
        let body: Record<string, unknown>
        if ('pages' in part) {
          const { pdfToImages } = await import('./pdfPages')
          const images = await Promise.all((await pdfToImages(file!, part.pages[1] - part.pages[0] + 1, part.pages[0])).map(p => photoData(p.blob)))
          body = { mode: 'extract', images }
        } else body = { mode: 'extract', text: part.text }
        if (n > 0 && context) body.context = context
        const result = await callAi(body)
        collected.push(...result.items)
        mapping.push(...result.accountMap)
        if (!docAccounts.length && result.docAccounts.length) docAccounts = result.docAccounts
        // Neraca saldo yang terpotong di dua bagian (halaman) digabung: baris dari bagian berikutnya ditambahkan.
        if (!opening && result.opening) opening = result.opening
        else if (opening && result.opening) opening = mergeOpening(opening, result.opening)
        if (!contacts.length) contacts.push(...result.contacts)
        if (!assets.length) assets.push(...result.assets)
        if (!stock.length) stock.push(...result.stock)
        if (!companyName) companyName = result.companyName
        if (n === 0) {
          meta = result.meta; companyType = result.companyType
          const first = parts[0]
          context = !scanned && 'text' in first ? first.text.slice(0, 15000)
            : [companyType && `Jenis perusahaan: ${companyType}.`, result.meta.instructions].filter(Boolean).join('\n')
        }
      } catch (e) {
        if (!collected.length) throw e
        notes.push(t(`Bagian ${n + 1}–${parts.length} belum terbaca: ${e instanceof Error ? e.message : e} Impor ulang sisanya nanti.`,
          `Parts ${n + 1}–${parts.length} were not read: ${e instanceof Error ? e.message : e}`))
        break
      }
    }
    const note = companyType ? t(`Jenis perusahaan terbaca dari berkas: ${companyType}.`, `Company type read from the file: ${companyType}.`) : undefined
    if (!accounting) { finish(collected, meta, notes, note); return }
    // Soal akuntansi: hasil baca AI diterjemahkan dulu ke draf berformat KAS (daftar akun, saldo awal, soal dan kunci) untuk diperiksa guru.
    const list = cleanDocAccounts(docAccounts)
    const fixed = list.length >= 5 ? openingAccounts(opening, list) : { accounts: [], opening: null }
    const accountsFound = fixed.accounts
    const draft = draftFromExtract({ items: collected, companyType, companyName, title: meta?.title ?? '', instructions: meta?.instructions ?? '',
      accounts: accountsFound, opening: accountsFound.length ? cleanOpening(fixed.opening, accountsFound, year) : null,
      contacts: accountsFound.length ? contacts : [], assets: accountsFound.length ? assets : [], stock: accountsFound.length ? stock : [] }, year)
    if (!draft.items.length) throw new Error(t('Tidak ada soal yang terbaca. Periksa berkas atau coba lagi.', 'No questions found. Check the file or try again.'))
    // Piutang/utang usaha naskah dipindah ke kode 1-13xx / 2-11xx agar buku pembantu pelanggan dan pemasok berjalan.
    const ctl = kasControlCodes(draft)
    if (ctl.swaps.length) notes.push(t(`Kode akun disesuaikan agar buku pembantu pelanggan/pemasok di KAS berjalan: ${ctl.swaps.map(([from, to, name]) => `${name} ${from} menjadi ${to}`).join('; ')}.`,
      `Account codes adjusted for the subsidiary ledgers: ${ctl.swaps.map(([from, to, name]) => `${name} ${from} → ${to}`).join('; ')}.`))
    const swap = new Map(ctl.swaps.map(([from, to]) => [from, to]))
    const aiMap = new Map([...cleanAccountMap(mapping, codes)].map(([from, to]) => [swap.get(from) ?? from, to]))
    const ready = prepareReview(ctl.draft, meta)
    setReview({ draft: ready.draft, notes: [...(note ? [note] : []), ...notes, ...ready.notes], meta: ready.meta, aiMap, swaps: ctl.swaps })
  }

  const reviewMeta = (r: Review): AssignmentMeta => ({ title: r.draft.title, instructions: r.draft.instructions, overwrite: r.meta?.overwrite ?? false,
    ...(r.meta?.inventory ? { inventory: r.meta.inventory } : {}), ...(r.meta?.tax ? { tax: r.meta.tax } : {}) })

  // Materi baru dari naskah: daftar akun naskah dipasang di perusahaan latihan setiap murid beserta jurnal saldo awal dari neraca saldonya.
  const useDocument = (r: Review, choice: MaterialChoice) => run(t('Membuat materi dari naskah…', 'Creating the material…'), async () => {
    if (!classroom || !onMaterial) throw new Error(t('Simpan tugas di kelas dulu.', 'Save the assignment in a class first.'))
    // Murid mengisi data awal sendiri: kode akun naskah dipakai apa adanya (pertukaran kode piutang/utang dibatalkan), karena murid
    // mengetik kode dari naskah dan buku pembantu kini mengenali akun piutang/utang dari namanya.
    const draft = choice.selfSetup && r.swaps?.length ? recodeDraft(r.draft, new Map(r.swaps.map(([from, to]) => [to, from]))) : r.draft
    const opening = draft.opening?.lines.length ? { date: draft.opening.date, label: draft.opening.label, lines: openingLinesWithContacts(draft) } : null
    const { data, error: failure } = await supabase!.rpc('kas_material_from_document', {
      classroom, material_title: choice.title.slice(0, 80), account_template: draft.template,
      fiscal_year: year, company_name: draft.company.trim(), add_student_name: choice.addName, accounts: draft.accounts, opening,
      contacts: draft.contacts?.length ? draft.contacts : null,
      assets: draft.assets?.length ? draft.assets.map(a => ({ ...a, life_years: Number(a.life_years) })) : null,
      stock: draft.stock?.length ? draft.stock : null, self_setup: choice.selfSetup })
    if (failure) {
      const known = Object.keys(materialErrors).find(k => failure.message.includes(k))
      throw new Error(known ? t(...materialErrors[known]) : failure.message)
    }
    // Sistem persediaan dan kode pajak materi baru mengikuti naskah, supaya kunci nota Mode Transaksi sama dengan yang dihitung di tabel periksa.
    if (r.meta?.inventory === 'perpetual' || r.meta?.inventory === 'periodic') {
      const { error: settingsFailure } = await supabase!.rpc('kas_material_settings', { material: data as string, system: r.meta.inventory, tax: r.meta.tax || 'PPN' })
      if (settingsFailure) console.warn('kas_material_settings', settingsFailure.message)
    }
    const list: Account[] = draft.accounts.map(a => ({ code: a.code, name: a.name, name_en: a.name, kind: a.kind, normal_balance: a.normal }))
    onMaterial({ id: data as string, title: choice.title, accounts: list, year, self_setup: choice.selfSetup })
    const dates = draft.items.map(i => i.tx_date).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()
    const last = dates[dates.length - 1] ?? opening?.date ?? `${year}-12-31`
    // Neraca lajur sementara tidak dipakai (nanti jadi tugas tersendiri); soal laporan: laba rugi, perubahan modal, neraca.
    const extra: PackageItem[] = choice.withReport ? (['income', 'equity', 'balance'] as const).map(type => ({ kind: 'report' as const, prompt: reportPrompts[type], points: '10', cp_element: 'F2', answer: {},
      report: { type, source: 'student' as const, from: `${year}-01-01`, to: monthEnd(last), show_trial: true } })) : []
    const sections = ['accounts', ...(opening ? ['opening'] : []), ...(draft.contacts?.length ? ['contacts'] : []), ...(draft.stock?.length ? ['stock'] : []), ...(draft.assets?.length ? ['assets'] : [])] as SetupItem['setup']['sections']
    const setupItem: SetupItem[] = choice.selfSetup ? [{ kind: 'setup', prompt: setupText, points: '20', cp_element: null, answer: {}, setup: { sections } }] : []
    const extraNote = choice.selfSetup
      ? t(`Materi "${choice.title}" dibuat. Buku latihan murid dimulai kosong: murid mengisi sendiri daftar akun dan data awal di menu Data awal. Soal "Siapkan data awal" ditambahkan dan dinilai otomatis dari data naskah.`,
        'Material created. Students start with an empty book and enter the opening data themselves; a graded "Set up opening data" question was added.')
      : opening
      ? t(`Materi "${choice.title}" dibuat: ${draft.accounts.length} akun naskah dan saldo awal ${opening.label || opening.date} sudah ada di perusahaan latihan setiap murid. Tugas ini memakai materi tersebut.`,
        `Material created with ${draft.accounts.length} accounts and the opening balance.`)
      : t(`Materi "${choice.title}" dibuat dengan ${draft.accounts.length} akun naskah. Tugas ini memakai materi tersebut.`, `Material created with ${draft.accounts.length} accounts.`)
    finish(draftToRaw(draft.items), reviewMeta(r), [], extraNote, draft.accounts.map(a => a.code), [...setupItem, ...extra])
    setReview(null)
  })

  // Tetap memakai daftar akun perusahaan latihan yang sekarang: kode naskah diganti ke padanannya.
  const useCurrent = (r: Review, map: Map<string, string>) => run(t('Memasukkan soal…', 'Adding questions…'), async () => {
    finish(recodeItems(draftToRaw(r.draft.items), map), reviewMeta(r))
    setReview(null)
  })

  // Hasil konversi disimpan sebagai templat Excel KAS yang bisa dibuka lagi lewat Impor soal tanpa AI.
  async function downloadDraft(draft: Draft) {
    const { workbook, download } = await import('./excel')
    const name = (draft.company || draft.title || 'naskah').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60)
    download(workbook(draftToSheets(draft, year)), `Templat KAS - ${name}.xlsx`)
  }

  const importFile = (file: File) => run(t('Membaca berkas…', 'Reading file…'), async () => {
    setReview(null)
    const name = file.name.toLowerCase()
    if (file.size > 15 * 1024 * 1024) throw new Error(t('Berkas lebih dari 15 MB.', 'File is larger than 15 MB.'))
    if (name.endsWith('.xlsx')) {
      // Templat naskah KAS (hasil konversi yang disimpan) dibuka lagi di tabel periksa tanpa AI; templat soal biasa langsung masuk.
      const sheets = readXlsxSheets(new Uint8Array(await file.arrayBuffer()))
      const saved = sheetsToDraft(Object.fromEntries(sheets), year)
      if (saved) {
        if (!saved.draft.items.length) throw new Error(t('Templat naskah tidak berisi soal.', 'The template has no questions.'))
        const notes = saved.year !== year ? [t(`Templat ini untuk tahun buku ${saved.year}, sedangkan tugas ini tahun ${year}. Ubah tanggalnya bila perlu.`, `This template is for ${saved.year}; the assignment uses ${year}.`)] : []
        const ready = prepareReview(saved.draft)
        setReview({ draft: ready.draft, notes: [...notes, ...ready.notes], meta: ready.meta, aiMap: new Map() })
      } else finish(rowsToItems(sheets.find(([n]) => n.trim().toLowerCase() === 'soal')?.[1] ?? sheets[0][1]))
    }
    else if (name.endsWith('.csv') || name.endsWith('.txt')) finish(rowsToItems(parseCsv(await file.text())))
    else if (name.endsWith('.docx')) {
      const text = readDocxText(new Uint8Array(await file.arrayBuffer()))
      if (!text) throw new Error(t('Dokumen Word kosong.', 'The Word document is empty.'))
      await extractParts(splitText(text, textPart).map(part => ({ text: part })), false)
    } else if (name.endsWith('.pdf') || file.type === 'application/pdf') {
      // Seluruh PDF dibaca. PDF berteks dikirim per bagian (maks. 110.000 huruf); PDF hasil scan dikirim 10 halaman per kali.
      // Bila satu bagian gagal (mis. batas AI tercapai), soal dari bagian sebelumnya tetap dimasukkan.
      const { pdfText, pdfPageCount } = await import('./pdfPages')
      let text = '', total = 0
      try { [text, total] = await Promise.all([pdfText(file, Infinity), pdfPageCount(file)]) } catch { throw new Error(t('PDF tidak bisa dibaca. Pastikan bukan PDF berkata sandi.', 'Could not read the PDF.')) }
      if (!total) throw new Error(t('PDF kosong.', 'The PDF is empty.'))
      const scanned = text.replace(/\s/g, '').length < 200
      if (!scanned) await extractParts(splitText(text, textPart).map(part => ({ text: part })), false)
      else {
        const parts: { pages: [number, number] }[] = []
        for (let from = 1; from <= total; from += pdfBatch) parts.push({ pages: [from, Math.min(from + pdfBatch - 1, total)] })
        await extractParts(parts, true, total, file)
      }
    } else if (file.type.startsWith('image/') || /\.(jpe?g|png|webp|heic)$/.test(name)) {
      const result = await callAi({ mode: 'extract', image: await photoData(file) })
      finish(result.items, result.meta, [], result.companyType ? t(`Jenis perusahaan terbaca dari berkas: ${result.companyType}.`, `Company type read from the file: ${result.companyType}.`) : undefined)
    }
    else throw new Error(t('Format belum didukung. Pakai foto (JPG/PNG), PDF, Excel (.xlsx/.csv), atau Word (.docx). Untuk .xls/.doc lama, simpan ulang sebagai .xlsx/.docx.',
      'Unsupported format. Use a photo (JPG/PNG), PDF, Excel (.xlsx/.csv) or Word (.docx).'))
  })

  // Foto nota/bukti transaksi: nota dikumpulkan dulu di antrean (kamera HP, foto, atau halaman PDF hasil scan),
  // lalu diproses 10 nota per kali agar mudah diperiksa. Gambar diunggah ke bucket soal-nota dan ikut tampil di soal.
  async function addNota(files: File[]) {
    setError('')
    const added: Nota[] = []
    for (const file of files) {
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        setBusy(t('Membaca PDF…', 'Reading PDF…'))
        try {
          const { pdfToImages } = await import('./pdfPages')
          for (const page of await pdfToImages(file, maxQueue)) added.push({ key: crypto.randomUUID(), blob: page.blob, name: page.name, url: URL.createObjectURL(page.blob) })
        } catch { setError(t(`PDF "${file.name}" tidak bisa dibaca. Pastikan bukan PDF berkata sandi.`, `Could not read PDF "${file.name}".`)) }
        finally { setBusy('') }
      } else if (file.type.startsWith('image/') || /\.(jpe?g|png|webp|heic)$/i.test(file.name)) {
        added.push({ key: crypto.randomUUID(), blob: file, name: file.name, url: URL.createObjectURL(file) })
      }
    }
    setQueue(q => {
      const next = [...q, ...added]
      if (next.length > maxQueue) setError(t(`Antrean maksimal ${maxQueue} nota; sisanya tidak dimasukkan.`, `The queue holds at most ${maxQueue} receipts.`))
      next.slice(maxQueue).forEach(n => URL.revokeObjectURL(n.url))
      return next.slice(0, maxQueue)
    })
  }
  const dropNota = (key: string) => setQueue(q => { q.filter(n => n.key === key).forEach(n => URL.revokeObjectURL(n.url)); return q.filter(n => n.key !== key) })

  const processNota = () => run(t('Membaca nota…', 'Reading receipts…'), async () => {
    const batch = queue.slice(0, perBatch)
    if (!batch.length) throw new Error(t('Tambahkan foto nota dulu.', 'Add receipt photos first.'))
    const db = supabase!
    const { data: session } = await db.auth.getSession()
    const uid = session.session?.user.id
    if (!uid) throw new Error(t('Sesi berakhir, silakan masuk lagi.', 'Session expired, please sign in again.'))
    const images = await Promise.all(batch.map(n => photoData(n.blob)))
    // AI mengenali setiap nota (satu halaman bisa berisi beberapa nota) beserta letaknya; gambar dipotong per nota lalu diunggah.
    const result = await callAi({ mode: 'receipt', images })
    const raw = result.items as { image_index?: unknown; box_2d?: unknown; tx_date?: unknown }[]
    const items = await Promise.all(raw.map(async item => {
      const index = Number(item.image_index)
      const source = Number.isInteger(index) ? images[index] : undefined
      if (!source) return { ...item, image: undefined }
      const data = await cropNota(source.data, item.box_2d)
      const path = `${uid}/${crypto.randomUUID()}.jpg`
      const { error: failed } = await db.storage.from('soal-nota').upload(path, data, { contentType: 'image/jpeg' })
      if (failed) throw new Error(t('Gagal menyimpan foto nota: ', 'Could not store the receipt: ') + failed.message)
      return { ...item, image: path }
    }))
    items.sort((x, y) => String(x.tx_date ?? '').localeCompare(String(y.tx_date ?? '')))
    finish(items, result.meta)
    batch.forEach(n => URL.revokeObjectURL(n.url))
    setQueue(q => q.filter(n => !batch.some(b => b.key === n.key)))
  })

  async function downloadTemplate() {
    const { workbook, download } = await import('./excel')
    const help = [
      ['Jenis', 'jurnal (atau "penyesuaian" di kolom Jurnal), pg, pgk (PG kompleks), isian'],
      ['Jurnal', 'Satu baris per akun. Baris pertama berisi soal; baris berikutnya cukup isi Akun, Debit, Kredit. Debit harus sama dengan kredit.'],
      ['Kunci', 'PG: huruf jawaban (C). PG kompleks: beberapa huruf (A, C, D). Isian: jawaban yang diterima dipisah tanda |'],
      ['Tanggal', 'Format 2026-01-31 atau 31/01/2026. Wajib untuk soal jurnal.'],
      ['Akun', 'Kode akun perusahaan tujuan, lihat lembar "Daftar akun".'],
    ]
    const sheets = [
      { name: 'Soal', header: templateHeader, rows: templateRows(year) },
      { name: 'Petunjuk', header: ['Kolom', 'Cara mengisi'], rows: help, widths: [14, 110] },
      ...(postable.length ? [{ name: 'Daftar akun', header: ['Kode', 'Nama akun'], rows: postable.map(a => [a.code, a.name]) }] : []),
    ]
    download(workbook(sheets), 'Template impor soal KAS.xlsx')
  }

  return <div className="question-tools stack">
    <div className="actions">
      <button type="button" className={open === 'ai' ? 'primary' : 'secondary'} onClick={() => setOpen(o => o === 'ai' ? '' : 'ai')}><Sparkles size={16}/>{t('Buat soal otomatis', 'Generate questions')}<span className="badge warn beta-badge">Beta</span></button>
      <button type="button" className={open === 'file' ? 'primary' : 'secondary'} onClick={() => setOpen(o => o === 'file' ? '' : 'file')}><Upload size={16}/>{t('Impor soal (foto, PDF, Excel, Word)', 'Import questions (photo, PDF, Excel, Word)')}</button>
    </div>
    {open === 'ai' && <div className="stack">
      <p className="notice beta-note">{t('Fitur AI masih tahap Beta: kadang lambat (sampai sekitar 2 menit) atau gagal saat server AI sedang sibuk. Bila gagal, coba lagi beberapa menit kemudian, atau pakai template Excel di Impor soal yang langsung jadi tanpa AI. Selalu periksa soal dan kuncinya sebelum diterbitkan.',
        'AI features are in Beta: they can be slow (up to about 2 minutes) or fail when the AI server is busy. If that happens, try again in a few minutes, or use the Excel template under Import questions, which works without AI. Always check the questions and keys before publishing.')}</p>
      <p className="muted">{subject ? t(`Mata pelajaran tugas: ${subject}.`, `Assignment subject: ${subject}.`) : t('Tugas ini belum punya mata pelajaran.', 'This assignment has no subject yet.')}</p>
      <label className="choice"><input type="checkbox" checked={accounting} onChange={e => setAccountingChoice(e.target.checked)}/>
        {t('Soal akuntansi (ada soal jurnal dan memakai daftar akun)', 'Accounting questions (journal entries and chart of accounts)')}</label>
      {accounting && <label className="choice"><input type="checkbox" checked={notaMode} onChange={e => setNotaMode(e.target.checked)}/>
        {t('Nota & faktur untuk Mode Transaksi: AI membuat bukti transaksi contoh dari isi materi (pelanggan, pemasok, barang, persediaan, PPN); murid menginput buktinya, kunci dihitung otomatis.',
          'Source documents for Transaction Mode: the AI writes sample invoices and receipts from the material; students enter them and the key is computed automatically.')}</label>}
      {accounting && notaMode && <div className="stack">
        <div className="fields">
          <Field label={t('Bulan transaksi', 'Month')}><input type="month" value={month} onChange={e => setMonth(e.target.value)}/></Field>
        </div>
        <div className="actions">{docKindOptions.map(([key, label]) => <label className="choice" key={key}>
          <input type="checkbox" checked={docKinds.includes(key)} onChange={e => setDocKinds(k => e.target.checked ? [...k, key] : k.filter(x => x !== key))}/>{label}</label>)}</div>
        <p className="muted">{notaContext && (notaContext.contacts.length || notaContext.stock.length)
          ? t(`Memakai isi materi: ${notaContext.contacts.length} pelanggan/pemasok, ${notaContext.stock.length} barang, persediaan ${notaContext.inventory === 'perpetual' ? 'perpetual' : 'periodik'}, kode pajak ${notaContext.taxCode}.`,
            `Uses the material: ${notaContext.contacts.length} contacts, ${notaContext.stock.length} items.`)
          : t('Materi ini belum punya daftar pelanggan, pemasok, atau barang. AI akan membuatnya sendiri; murid perlu membuat kartunya dulu di menu Kartu.',
            'This material has no contacts or items yet; the AI will invent them and students create the cards first.')}</p>
      </div>}
      <div className="fields">
        {accounting && <Field label={t('Jenis perusahaan', 'Company type')}><select value={company} onChange={e => setCompany(e.target.value)}>
          {companyTypes.map(c => <option key={c}>{c}</option>)}</select></Field>}
        <Field label={t('Jumlah soal (maks. 20)', 'Number of questions (max 20)')}><input type="number" min={1} max={20} value={count} onChange={e => setCount(e.target.value)}/></Field>
        <Field label={t('Tingkat kesulitan', 'Difficulty')}><select value={level} onChange={e => setLevel(e.target.value)}>
          <option value="mudah">{t('Mudah', 'Easy')}</option><option value="sedang">{t('Sedang', 'Medium')}</option>
          <option value="sulit">{t('Sulit', 'Hard')}</option><option value="hots">HOTS</option></select></Field>
      </div>
      {!(accounting && notaMode) && <div className="actions">{shownKinds.map(([key, label]) => <label className="choice" key={key}>
        <input type="checkbox" checked={kinds.includes(key)} onChange={e => setKinds(k => e.target.checked ? [...k, key] : k.filter(x => x !== key))}/>{label}</label>)}</div>}
      <Field label={material ? t('Fokus soal dari materi (opsional)', 'Focus within the material (optional)') : t('Topik atau materi (opsional)', 'Topic (optional)')}><input maxLength={300} value={topic}
        placeholder={accounting ? t('contoh: transaksi pembelian dan retur, jurnal penyesuaian akhir bulan', 'e.g. purchases and returns') : t('contoh: sistem peredaran darah, teks prosedur, persamaan linear', 'e.g. the circulatory system')}
        onChange={e => setTopic(e.target.value)}/></Field>
      {!(accounting && notaMode) && <div className="material-pick stack">
        <strong>{t('Dari materi guru (opsional)', 'From your own material (optional)')}</strong>
        <p className="muted">{t('Pilih modul atau ringkasan materi (PDF, Word, teks) atau foto halaman buku (maks. 5). Soal dibuat hanya dari isi materi itu.',
          'Choose a module or summary (PDF, Word, text) or up to 5 page photos. Questions are written only from that material.')}</p>
        {material ? <div className="material-chosen">
          <BookOpen size={16}/><span>{material.name}</span>
          <button type="button" className="icon-button" aria-label={t('Lepas materi', 'Remove material')} disabled={!!busy} onClick={() => setMaterial(null)}><X size={14}/></button>
        </div> : <div className="actions"><button type="button" className="secondary" disabled={!!busy} onClick={() => materialInput.current?.click()}><BookOpen size={16}/>{t('Pilih materi', 'Choose material')}</button></div>}
        {material?.cut && <p className="muted">{t('Materi panjang, hanya bagian awalnya yang dipakai.', 'Long material; only the first part is used.')}</p>}
        <input ref={materialInput} type="file" hidden multiple accept=".pdf,application/pdf,.docx,.txt,.md,image/*" onChange={e => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) void pickMaterial(f) }}/>
      </div>}
      <label className="choice"><input type="checkbox" checked={fillAll} onChange={e => setFillAll(e.target.checked)}/>
        {t('Isi juga judul tugas dan petunjuk pengerjaan untuk siswa (menimpa isian yang ada)', 'Also fill in the title and student instructions (replaces current text)')}</label>
      {accounting && !material && !notaMode && <label className="choice"><input type="checkbox" checked={withOpening} disabled={!postable.length} onChange={e => setWithOpening(e.target.checked)}/>
        {t('Dengan saldo awal: AI juga menyusun neraca saldo awal 1 Januari, daftar piutang per pelanggan, utang per pemasok, persediaan awal, dan aset tetap. Semuanya dipasang di buku setiap murid lewat materi baru.',
          'With opening balances: the AI also builds the opening trial balance, customers, suppliers and fixed assets, installed in every student’s book as a new material.')}</label>}
      {accounting && !postable.length && <p className="muted">{t('Daftar akun perusahaan tujuan belum tersedia, jadi kode akun buatan AI perlu diperiksa manual.', 'No target chart of accounts yet; check account codes manually.')}</p>}
      <div className="actions"><button type="button" className="primary" disabled={!!busy} onClick={() => void generate()}><Sparkles size={16}/>{busy || (accounting && notaMode ? t('Buat nota otomatis', 'Generate documents') : material ? t('Buat soal dari materi', 'Generate from material') : t('Buat soal', 'Generate'))}</button>
        <span className="muted">{t('Memakai Gemini gratis. Soal dan kunci tetap wajib diperiksa guru sebelum diterbitkan.', 'Uses free Gemini. Always review questions and keys before publishing.')}</span></div>
    </div>}
    {open === 'file' && <div className="stack">
      <p className="notice beta-note">{t('Impor dari foto, PDF, dan Word memakai AI (tahap Beta): kadang lambat (sampai sekitar 2 menit) atau gagal saat server AI sedang sibuk. Bila gagal, coba lagi beberapa menit kemudian, atau pakai template Excel yang langsung jadi tanpa AI. Selalu periksa soal dan kuncinya sebelum diterbitkan.',
        'Photo, PDF and Word import uses AI (Beta): it can be slow (up to about 2 minutes) or fail when the AI server is busy. If that happens, try again in a few minutes, or use the Excel template, which works without AI. Always check the questions and keys before publishing.')}</p>
      <p className="muted">{t('Foto soal (JPG/PNG), PDF, dan Word (.docx) dibaca dengan AI. PDF dibaca seluruhnya; PDF hasil scan dibaca 10 halaman per kali. Naskah akuntansi (mis. soal UKK) diterjemahkan dulu ke format KAS dan ditampilkan untuk diperiksa; hasilnya bisa disimpan sebagai templat Excel KAS. Excel (.xlsx) atau CSV dibaca langsung tanpa AI bila memakai template.',
        'Photos, PDF and Word files are read with AI (whole PDF; scanned pages 10 at a time). Excel/CSV in the template format is read directly without AI.')}</p>
      <label className="choice"><input type="checkbox" checked={accounting} onChange={e => setAccountingChoice(e.target.checked)}/>
        {t('Soal akuntansi (ada soal jurnal dan memakai daftar akun)', 'Accounting questions (journal entries and chart of accounts)')}</label>
      {/* Pilihan cara mengerjakan dibuat menonjol dan dipilih sebelum memilih berkas. */}
      {accounting && <fieldset className="mode-pick">
        <legend>{t('Mode soal transaksi: pilih sebelum memilih berkas', 'How students answer: choose before picking the file')}</legend>
        <label className="choice"><input type="radio" name="impor-mode" checked={!bukti} onChange={() => setBukti(false)}/>
          <span><strong>{t('Mode Jurnal', 'Journal Mode')}</strong> {t('— murid menulis jurnal untuk setiap transaksi (seperti biasa).', '— students write a journal entry for each transaction (as before).')}</span></label>
        <label className="choice"><input type="radio" name="impor-mode" checked={bukti} onChange={() => setBukti(true)}/>
          <span><strong>{t('Mode Transaksi', 'Transaction Mode')}</strong> {t('— setiap faktur, nota, dan bukti kas di naskah menjadi nota yang diinput murid di Mode Transaksi; kunci jurnal dihitung otomatis. Retur dan penyesuaian tetap soal jurnal.',
            '— every invoice, receipt and cash voucher becomes a document students enter in Transaction Mode; the key is computed automatically. Returns and adjustments stay journal questions.')}</span></label>
      </fieldset>}
      <div className="actions">
        <button type="button" className="primary" disabled={!!busy} onClick={() => fileInput.current?.click()}><Upload size={16}/>{busy || (accounting && bukti ? t('Pilih berkas (Mode Transaksi)', 'Choose file (Transaction Mode)') : t('Pilih berkas', 'Choose file'))}</button>
        <button type="button" className="secondary" onClick={() => void downloadTemplate()}><FileDown size={16}/>{t('Unduh template Excel', 'Download Excel template')}</button>
        <input ref={fileInput} type="file" hidden accept=".xlsx,.csv,.docx,.pdf,application/pdf,image/*" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f) }}/>
      </div>
      {accounting && <div className="nota-import stack">
        <strong>{t('Foto nota / bukti transaksi', 'Receipt / source document photos')}</strong>
        <p className="muted">{t('Pilih foto nota atau PDF hasil scan (satu halaman boleh berisi beberapa nota; KAS memisahkannya per nota). AI memisahkan setiap nota (dari batas kertas, nomor, dan tanggalnya), membuat satu soal jurnal per nota beserta kuncinya, dan potongan gambar nota tampil di soal murid. Diproses 10 halaman/foto per kali agar mudah diperiksa.',
          'Collect receipts with the phone camera, photos, or a scanned PDF (one receipt per page). The AI writes one journal question per receipt, 10 at a time, and the photo is shown in the question.')}</p>
        <div className="actions">
          {showCamera && <button type="button" className="secondary" disabled={!!busy} onClick={() => cameraInput.current?.click()}><Camera size={16}/>{t('Kamera HP', 'Phone camera')}</button>}
          <button type="button" className="secondary" disabled={!!busy} onClick={() => notaInput.current?.click()}><Upload size={16}/>{t('Pilih foto atau PDF scan', 'Choose photos or scanned PDF')}</button>
        </div>
        <input ref={cameraInput} type="file" hidden accept="image/*" capture="environment" onChange={e => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) void addNota(f) }}/>
        <input ref={notaInput} type="file" hidden multiple accept="image/*,application/pdf,.pdf" onChange={e => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) void addNota(f) }}/>
        {queue.length > 0 && <>
          <div className="nota-queue">{queue.map((n, i) => <figure key={n.key} className={i < perBatch ? 'next' : ''}>
            <img src={n.url} alt={n.name}/>
            <figcaption>{i + 1}</figcaption>
            <button type="button" className="icon-button" aria-label={t('Hapus nota', 'Remove receipt') + ' ' + (i + 1)} disabled={!!busy} onClick={() => dropNota(n.key)}><X size={14}/></button>
          </figure>)}</div>
          <div className="actions">
            <button type="button" className="primary" disabled={!!busy} onClick={() => void processNota()}><Receipt size={16}/>
              {busy || (queue.length > perBatch
                ? t(`Buat soal dari halaman 1–${perBatch} (sisa ${queue.length - perBatch})`, `Create questions from receipts 1–${perBatch} (${queue.length - perBatch} left)`)
                : t(`Buat soal dari ${queue.length} halaman/foto`, `Create questions from ${queue.length} receipts`))}</button>
            <span className="muted">{t(`${queue.length} halaman/foto dalam antrean. Yang bergaris biru diproses berikutnya.`, `${queue.length} receipts queued.`)}</span>
          </div></>}
      </div>}
    </div>}
    {review && <div ref={reviewBox} className="review-anchor"><ConversionReview draft={review.draft} year={year} current={postable} aiMap={review.aiMap} notes={review.notes} busy={!!busy}
      canMaterial={!!classroom && !!onMaterial} onChange={draft => setReview({ ...review, draft })} onDownload={() => void downloadDraft(review.draft)}
      onMaterial={choice => void useDocument(review, choice)} onCurrent={map => void useCurrent(review, map)} onCancel={() => setReview(null)}/></div>}
    {busy && <p role="status" className="muted">{busy}</p>}
    {error && <Notice error>{error}</Notice>}
    {report && <div className="notice import-report" role="status">
      <strong>{t(`${report.added} soal ditambahkan ke draf di bawah.`, `${report.added} questions added below.`)}</strong>{' '}
      {report.filled ? t('Judul, petunjuk untuk siswa, dan pengaturan tugas juga sudah diisi. Periksa sekilas, lalu tekan Simpan draf tugas.', 'Title, instructions and settings were filled in too. Review, then save the draft.')
        : t('Periksa soal dan kuncinya, lalu tekan Simpan draf tugas.', 'Review them, then save the draft.')}
      {report.note && <p>{report.note}</p>}
      {report.problems.length > 0 && <ul>{report.problems.map(p => <li key={p}>{p}</li>)}</ul>}
    </div>}
  </div>
}
