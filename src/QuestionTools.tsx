// Alat soal di editor tugas (khusus guru/admin): buat soal otomatis dengan Gemini dan impor soal dari foto, Excel/CSV, atau Word.
// Semua hasil masuk sebagai draf soal di editor; guru memeriksa dan mengubahnya sebelum menyimpan tugas.
import { useEffect, useRef, useState } from 'react'
import { BookOpen, Camera, FileDown, Receipt, Sparkles, Upload, X } from 'lucide-react'
import { supabase, type Account } from './data'
import { Field, Notice, useT } from './ui'
import type { PackageItem } from './ukk'
import { cleanAccountMap, cleanDocAccounts, cleanOpening, recodeItems, type DocAccount, type DocOpening } from './docAccounts'
import { reportPrompts } from './ReportQuestion'
import { checkItems, parseCsv, readDocxText, readXlsx, rowsToItems, templateHeader, templateRows } from './questionImport'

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

export type AssignmentMeta = { title: string; instructions: string; overwrite: boolean }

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

// Naskah yang punya daftar akun dan neraca saldo sendiri menunggu pilihan guru sebelum soalnya dimasukkan.
type DocSetup = { items: unknown[]; meta?: AssignmentMeta; notes: string[]; note?: string; accounts: DocAccount[]; opening: DocOpening | null
  map: Map<string, string>; template: 'service' | 'trading' | 'manufacturing'; title: string; company: string; addName: boolean; withReport: boolean }
const rupiah = (n: number) => 'Rp' + n.toLocaleString('id-ID')
const monthEnd = (date: string) => { const [y, m] = date.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }
const materialErrors: Record<string, [string, string]> = {
  too_many_materials: ['Kelas ini sudah punya 20 materi, batas maksimal.', 'This class already has 20 materials.'],
  unbalanced: ['Neraca saldo naskah tidak seimbang. Pilih "Tanpa saldo awal" atau periksa naskahnya.', 'The trial balance does not balance.'],
  invalid_opening: ['Neraca saldo naskah tidak bisa dipakai (akun atau tanggalnya tidak cocok).', 'The trial balance could not be used.'],
  duplicate_account: ['Ada kode akun ganda di daftar akun naskah.', 'The chart of accounts has duplicate codes.'],
  invalid_accounts: ['Daftar akun naskah tidak bisa dipakai.', 'The chart of accounts could not be used.'],
  not_allowed: ['Hanya guru kelas ini yang bisa menambah materi.', 'Only this class teacher can add materials.'],
}

export function QuestionTools({ accounts, year, room, first, mode, minutes, subject, classroom, onAdd, onMaterial }: {
  accounts: Account[]; year: number; room: number; first: number; mode: string; minutes: string; subject?: string | null
  classroom?: string
  onAdd: (items: PackageItem[], meta?: AssignmentMeta) => void
  onMaterial?: (material: { id: string; title: string; accounts: Account[]; year: number }) => void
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
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [report, setReport] = useState<{ added: number; problems: string[]; filled: boolean; note?: string } | null>(null)
  const [setup, setSetup] = useState<DocSetup | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const notaInput = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const [queue, setQueue] = useState<Nota[]>([])
  const postable = accounts.filter(a => !a.is_header && a.is_active !== false)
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

  async function callAi(body: Record<string, unknown>) {
    const { data, error: failure } = await supabase!.functions.invoke('kas-soal-ai', {
      body: { ...body, year, company, assignment_mode: mode, minutes, subject: subject ?? '', accounting, accounts: accounting ? postable.map(a => ({ code: a.code, name: a.name })) : [] },
    })
    let code = (data as { error?: string } | null)?.error ?? ''
    if (failure && 'context' in failure && failure.context instanceof Response) {
      try { code = ((await failure.context.json()) as { error?: string }).error ?? code } catch { /* biarkan */ }
    }
    const reply = data as { items?: unknown[]; title?: string; instructions?: string; company_type?: string; company_name?: string
      doc_accounts?: unknown[]; opening?: unknown; account_map?: unknown[] } | null
    if (reply?.items) return { items: reply.items, companyType: reply.company_type ?? '', companyName: reply.company_name ?? '',
      docAccounts: reply.doc_accounts ?? [], opening: reply.opening ?? null, accountMap: reply.account_map ?? [], meta: { title: reply.title ?? '', instructions: reply.instructions ?? '', overwrite: (body.mode === 'generate' || body.mode === 'material') && fillAll } }
    throw new Error(code === 'busy' ? t('Batas pemakaian AI gratis tercapai (10 kali per jam, 30 kali per hari per guru). Coba lagi nanti.', 'Free AI limit reached (10 per hour, 30 per day per teacher). Try again later.')
      : code === 'forbidden' ? t('Fitur ini khusus guru dan admin sekolah yang sudah disetujui.', 'Only approved teachers and school admins can use this.')
      : code === 'not_configured' ? t('Kunci Gemini belum dipasang di server.', 'The Gemini key is not configured on the server.')
      : code === 'too_large' ? t('Foto atau materi terlalu besar. Pakai lebih sedikit halaman.', 'The photo or material is too large. Use fewer pages.')
      : t('AI sedang tidak bisa dihubungi. Coba lagi sebentar lagi.', 'The AI could not be reached. Try again shortly.'))
  }

  async function run(label: string, work: () => Promise<void>) {
    setBusy(label); setError(''); setReport(null); setSetup(null)
    try { await work() } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    setBusy('')
  }

  const generate = () => run(t('Membuat soal…', 'Generating…'), async () => {
    const used = accounting ? kinds : kinds.filter(k => k !== 'case')
    if (!used.length) throw new Error(t('Pilih minimal satu jenis soal.', 'Choose at least one question type.'))
    const result = material
      ? await callAi({ mode: 'material', kinds: used, count: Number(count), level, topic, text: material.text ?? '', images: material.images ?? [] })
      : await callAi({ mode: 'generate', kinds: used, count: Number(count), level, topic })
    finish(result.items, result.meta)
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
        if (!opening && result.opening) opening = result.opening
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
    const list = accounting ? cleanDocAccounts(docAccounts) : []
    if (list.length < 5) { finish(collected, meta, notes, note); return }
    // Naskah punya daftar akun sendiri: guru memilih membuat materi baru dari naskah atau memakai daftar akun yang sekarang.
    const type = /dagang/i.test(companyType) ? 'trading' : /manufaktur/i.test(companyType) ? 'manufacturing' : 'service'
    const open = cleanOpening(opening, list, year)
    const name = companyName.trim().slice(0, 100)
    setSetup({ items: collected, meta, notes, note, accounts: list, opening: open, map: cleanAccountMap(mapping, codes), template: type,
      title: (name || t('Materi dari naskah', 'Material from document')).slice(0, 80), company: name, addName: true, withReport: !!open })
  }

  // Materi baru dari naskah: daftar akun naskah dipasang di perusahaan latihan setiap murid beserta jurnal saldo awal dari neraca saldonya.
  const useDocument = (doc: DocSetup) => run(t('Membuat materi dari naskah…', 'Creating the material…'), async () => {
    if (!classroom || !onMaterial) throw new Error(t('Simpan tugas di kelas dulu.', 'Save the assignment in a class first.'))
    const opening = doc.opening && doc.opening.debit === doc.opening.credit ? { date: doc.opening.date, label: doc.opening.label, lines: doc.opening.lines } : null
    const { data, error: failure } = await supabase!.rpc('kas_material_from_document', {
      classroom, material_title: doc.title.trim().slice(0, 80) || t('Materi dari naskah', 'Material from document'), account_template: doc.template,
      fiscal_year: year, company_name: doc.company.trim(), add_student_name: doc.addName, accounts: doc.accounts, opening })
    if (failure) {
      const known = Object.keys(materialErrors).find(k => failure.message.includes(k))
      throw new Error(known ? t(...materialErrors[known]) : failure.message)
    }
    const list: Account[] = doc.accounts.map(a => ({ code: a.code, name: a.name, name_en: a.name, kind: a.kind, normal_balance: a.normal }))
    onMaterial({ id: data as string, title: doc.title.trim(), accounts: list, year })
    const dates = (doc.items as { tx_date?: unknown }[]).map(i => String(i?.tx_date ?? '')).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()
    const last = dates[dates.length - 1] ?? doc.opening?.date ?? `${year}-12-31`
    const extra: PackageItem[] = doc.withReport ? [{ kind: 'report', prompt: reportPrompts.worksheet, points: '20', cp_element: 'F2', answer: {},
      report: { type: 'worksheet', source: 'student', from: `${year}-01-01`, to: monthEnd(last), show_trial: true } }] : []
    const extraNote = [doc.note, opening
      ? t(`Materi "${doc.title.trim()}" dibuat: ${doc.accounts.length} akun naskah dan saldo awal ${doc.opening!.label || doc.opening!.date} sudah ada di perusahaan latihan setiap murid. Tugas ini memakai materi tersebut.`,
        `Material created with ${doc.accounts.length} accounts and the opening balance.`)
      : t(`Materi "${doc.title.trim()}" dibuat dengan ${doc.accounts.length} akun naskah. Tugas ini memakai materi tersebut.`, `Material created with ${doc.accounts.length} accounts.`)].filter(Boolean).join(' ')
    finish(recodeItems(doc.items), doc.meta, doc.notes, extraNote, doc.accounts.map(a => a.code), extra)
  })

  // Tetap memakai daftar akun perusahaan latihan yang sekarang: kode naskah diganti ke padanannya.
  const useCurrent = (doc: DocSetup) => run(t('Memasukkan soal…', 'Adding questions…'), async () => {
    finish(recodeItems(doc.items, doc.map), doc.meta, doc.notes, doc.note)
  })

  const importFile = (file: File) => run(t('Membaca berkas…', 'Reading file…'), async () => {
    const name = file.name.toLowerCase()
    if (file.size > 15 * 1024 * 1024) throw new Error(t('Berkas lebih dari 15 MB.', 'File is larger than 15 MB.'))
    if (name.endsWith('.xlsx')) finish(rowsToItems(readXlsx(new Uint8Array(await file.arrayBuffer()))))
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
      <button type="button" className={open === 'ai' ? 'primary' : 'secondary'} onClick={() => setOpen(o => o === 'ai' ? '' : 'ai')}><Sparkles size={16}/>{t('Buat soal otomatis', 'Generate questions')}</button>
      <button type="button" className={open === 'file' ? 'primary' : 'secondary'} onClick={() => setOpen(o => o === 'file' ? '' : 'file')}><Upload size={16}/>{t('Impor soal (foto, PDF, Excel, Word)', 'Import questions (photo, PDF, Excel, Word)')}</button>
    </div>
    {open === 'ai' && <div className="stack">
      <p className="muted">{subject ? t(`Mata pelajaran tugas: ${subject}.`, `Assignment subject: ${subject}.`) : t('Tugas ini belum punya mata pelajaran.', 'This assignment has no subject yet.')}</p>
      <label className="choice"><input type="checkbox" checked={accounting} onChange={e => setAccountingChoice(e.target.checked)}/>
        {t('Soal akuntansi (ada soal jurnal dan memakai daftar akun)', 'Accounting questions (journal entries and chart of accounts)')}</label>
      <div className="fields">
        {accounting && <Field label={t('Jenis perusahaan', 'Company type')}><select value={company} onChange={e => setCompany(e.target.value)}>
          {companyTypes.map(c => <option key={c}>{c}</option>)}</select></Field>}
        <Field label={t('Jumlah soal (maks. 20)', 'Number of questions (max 20)')}><input type="number" min={1} max={20} value={count} onChange={e => setCount(e.target.value)}/></Field>
        <Field label={t('Tingkat kesulitan', 'Difficulty')}><select value={level} onChange={e => setLevel(e.target.value)}>
          <option value="mudah">{t('Mudah', 'Easy')}</option><option value="sedang">{t('Sedang', 'Medium')}</option>
          <option value="sulit">{t('Sulit', 'Hard')}</option><option value="hots">HOTS</option></select></Field>
      </div>
      <div className="actions">{shownKinds.map(([key, label]) => <label className="choice" key={key}>
        <input type="checkbox" checked={kinds.includes(key)} onChange={e => setKinds(k => e.target.checked ? [...k, key] : k.filter(x => x !== key))}/>{label}</label>)}</div>
      <Field label={material ? t('Fokus soal dari materi (opsional)', 'Focus within the material (optional)') : t('Topik atau materi (opsional)', 'Topic (optional)')}><input maxLength={300} value={topic}
        placeholder={accounting ? t('contoh: transaksi pembelian dan retur, jurnal penyesuaian akhir bulan', 'e.g. purchases and returns') : t('contoh: sistem peredaran darah, teks prosedur, persamaan linear', 'e.g. the circulatory system')}
        onChange={e => setTopic(e.target.value)}/></Field>
      <div className="material-pick stack">
        <strong>{t('Dari materi guru (opsional)', 'From your own material (optional)')}</strong>
        <p className="muted">{t('Pilih modul atau ringkasan materi (PDF, Word, teks) atau foto halaman buku (maks. 5). Soal dibuat hanya dari isi materi itu.',
          'Choose a module or summary (PDF, Word, text) or up to 5 page photos. Questions are written only from that material.')}</p>
        {material ? <div className="material-chosen">
          <BookOpen size={16}/><span>{material.name}</span>
          <button type="button" className="icon-button" aria-label={t('Lepas materi', 'Remove material')} disabled={!!busy} onClick={() => setMaterial(null)}><X size={14}/></button>
        </div> : <div className="actions"><button type="button" className="secondary" disabled={!!busy} onClick={() => materialInput.current?.click()}><BookOpen size={16}/>{t('Pilih materi', 'Choose material')}</button></div>}
        {material?.cut && <p className="muted">{t('Materi panjang, hanya bagian awalnya yang dipakai.', 'Long material; only the first part is used.')}</p>}
        <input ref={materialInput} type="file" hidden multiple accept=".pdf,application/pdf,.docx,.txt,.md,image/*" onChange={e => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) void pickMaterial(f) }}/>
      </div>
      <label className="choice"><input type="checkbox" checked={fillAll} onChange={e => setFillAll(e.target.checked)}/>
        {t('Isi juga judul tugas dan petunjuk pengerjaan untuk siswa (menimpa isian yang ada)', 'Also fill in the title and student instructions (replaces current text)')}</label>
      {accounting && !postable.length && <p className="muted">{t('Daftar akun perusahaan tujuan belum tersedia, jadi kode akun buatan AI perlu diperiksa manual.', 'No target chart of accounts yet; check account codes manually.')}</p>}
      <div className="actions"><button type="button" className="primary" disabled={!!busy} onClick={() => void generate()}><Sparkles size={16}/>{busy || (material ? t('Buat soal dari materi', 'Generate from material') : t('Buat soal', 'Generate'))}</button>
        <span className="muted">{t('Memakai Gemini gratis. Soal dan kunci tetap wajib diperiksa guru sebelum diterbitkan.', 'Uses free Gemini. Always review questions and keys before publishing.')}</span></div>
    </div>}
    {open === 'file' && <div className="stack">
      <p className="muted">{t('Foto soal (JPG/PNG), PDF, dan Word (.docx) dibaca dengan AI. PDF dibaca seluruhnya; PDF hasil scan dibaca 10 halaman per kali. Excel (.xlsx) atau CSV dibaca langsung tanpa AI bila memakai template.',
        'Photos, PDF and Word files are read with AI (whole PDF; scanned pages 10 at a time). Excel/CSV in the template format is read directly without AI.')}</p>
      <div className="actions">
        <button type="button" className="primary" disabled={!!busy} onClick={() => fileInput.current?.click()}><Upload size={16}/>{busy || t('Pilih berkas', 'Choose file')}</button>
        <button type="button" className="secondary" onClick={() => void downloadTemplate()}><FileDown size={16}/>{t('Unduh template Excel', 'Download Excel template')}</button>
        <input ref={fileInput} type="file" hidden accept=".xlsx,.csv,.docx,.pdf,application/pdf,image/*" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f) }}/>
      </div>
      {accounting && <div className="nota-import stack">
        <strong>{t('Foto nota / bukti transaksi (gaya MYOB)', 'Receipt / source document photos (MYOB style)')}</strong>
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
    {setup && <div className="notice doc-setup stack">
      <strong>{t('Naskah ini punya daftar akun dan neraca saldo sendiri.', 'This document has its own chart of accounts and trial balance.')}</strong>
      <p>{t(`${setup.items.length} soal terbaca, ${setup.accounts.length} akun`, `${setup.items.length} questions, ${setup.accounts.length} accounts`)}
        {setup.opening ? t(`, dan ${setup.opening.label || 'neraca saldo'} (debit ${rupiah(setup.opening.debit)}, kredit ${rupiah(setup.opening.credit)}${setup.opening.debit === setup.opening.credit ? ', seimbang' : ', TIDAK seimbang'}).`,
          `, and a trial balance (debit ${rupiah(setup.opening.debit)}, credit ${rupiah(setup.opening.credit)}).`) : t('. Neraca saldo tidak terbaca.', '. No trial balance was found.')}</p>
      <div className="doc-choice stack">
        <strong>{t('Buat materi baru dari naskah (disarankan untuk UKK)', 'Create a new material from the document (recommended)')}</strong>
        <p className="muted">{t('Setiap murid di kelas ini mendapat perusahaan latihan baru dengan daftar akun persis seperti naskah',
          'Every student gets a new practice company with the document accounts')}{setup.opening && setup.opening.debit === setup.opening.credit
          ? t(' dan saldo awal dari neraca saldonya, jadi buku besar dan neraca saldo akhir murid lengkap', ' and its opening balances') : ''}.
          {t(' Kunci jurnal memakai kode akun naskah, dan tugas ini otomatis memakai materi tersebut.', ' Keys use the document account codes.')}</p>
        <div className="fields">
          <Field label={t('Nama materi', 'Material name')}><input maxLength={80} value={setup.title} onChange={e => setSetup({ ...setup, title: e.target.value })}/></Field>
          <Field label={t('Nama perusahaan', 'Company name')}><input maxLength={100} value={setup.company} onChange={e => setSetup({ ...setup, company: e.target.value })}/></Field>
        </div>
        <label className="choice"><input type="checkbox" checked={setup.addName} onChange={e => setSetup({ ...setup, addName: e.target.checked })}/>
          {t('Tambahkan nama murid di belakang nama perusahaan', 'Add the student name after the company name')}</label>
        {setup.opening && <label className="choice"><input type="checkbox" checked={setup.withReport} onChange={e => setSetup({ ...setup, withReport: e.target.checked })}/>
          {t('Tambah soal kertas kerja (neraca saldo akhir periode, dinilai dari buku murid)', 'Add a worksheet question (closing trial balance)')}</label>}
        <div className="actions"><button type="button" className="primary" disabled={!!busy || !classroom || !onMaterial} onClick={() => void useDocument(setup)}>
          {t('Buat materi dan masukkan soal', 'Create material and add questions')}</button></div>
      </div>
      <div className="doc-choice stack">
        <strong>{t('Pakai daftar akun perusahaan latihan yang sekarang', 'Keep the current practice company accounts')}</strong>
        <p className="muted">{t(`Kode akun naskah di kunci diganti ke akun yang artinya sama (${setup.map.size} akun punya padanan). Neraca saldo naskah tidak dipasang.`,
          `Document codes are replaced by matching accounts (${setup.map.size} matched). The trial balance is not used.`)}</p>
        <div className="actions"><button type="button" className="secondary" disabled={!!busy} onClick={() => void useCurrent(setup)}>
          {t('Masukkan soal dengan akun sekarang', 'Add questions with current accounts')}</button></div>
      </div>
    </div>}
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
