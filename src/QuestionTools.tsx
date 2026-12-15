// Alat soal di editor tugas (khusus guru/admin): buat soal otomatis dengan Gemini dan impor soal dari foto, Excel/CSV, atau Word.
// Semua hasil masuk sebagai draf soal di editor; guru memeriksa dan mengubahnya sebelum menyimpan tugas.
import { useEffect, useRef, useState } from 'react'
import { Camera, FileDown, Receipt, Sparkles, Upload, X } from 'lucide-react'
import { supabase, type Account } from './data'
import { Field, Notice, useT } from './ui'
import type { PackageItem } from './ukk'
import { checkItems, parseCsv, readDocxText, readXlsx, rowsToItems, templateHeader, templateRows } from './questionImport'

const companyTypes = ['Perusahaan jasa', 'Perusahaan dagang', 'Perusahaan manufaktur', 'Instansi pemerintah (SAP)', 'Koperasi simpan pinjam']
type Nota = { key: string; blob: Blob; name: string; url: string }
const perBatch = 10, maxQueue = 60
// Tombol kamera HP disembunyikan sementara atas permintaan Tewe (agar guru tidak bingung); ubah ke true untuk menampilkannya lagi.
const showCamera = false
const kindOptions = [['case', 'Jurnal (transaksi)'], ['choice', 'Pilihan ganda'], ['multi', 'PG kompleks'], ['short', 'Isian singkat']] as const

// Foto diperkecil (sisi terpanjang 1600 px, JPEG) agar cepat dikirim dan hemat kuota.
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

export function QuestionTools({ accounts, year, room, first, mode, minutes, onAdd }: {
  accounts: Account[]; year: number; room: number; first: number; mode: string; minutes: string
  onAdd: (items: PackageItem[], meta?: AssignmentMeta) => void
}) {
  const t = useT()
  const [open, setOpen] = useState<'' | 'ai' | 'file'>('')
  const [company, setCompany] = useState(companyTypes[0])
  const [kinds, setKinds] = useState<string[]>(['case'])
  const [count, setCount] = useState('5')
  const [level, setLevel] = useState('sedang')
  const [topic, setTopic] = useState('')
  const [fillAll, setFillAll] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [report, setReport] = useState<{ added: number; problems: string[]; filled: boolean } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const notaInput = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const [queue, setQueue] = useState<Nota[]>([])
  const postable = accounts.filter(a => !a.is_header && a.is_active !== false)
  const codes = postable.map(a => a.code)

  const finish = (raw: unknown, meta?: AssignmentMeta) => {
    const { items, problems } = checkItems(raw, { accounts: codes, date: `${year}-01-01`, numberFrom: first })
    const kept = items.slice(0, Math.max(room, 0))
    if (kept.length < items.length) problems.push(t(`${items.length - kept.length} soal tidak dimasukkan karena batas 100 soal per tugas.`, `${items.length - kept.length} questions skipped (100 per assignment limit).`))
    if (!kept.length) throw new Error(t('Tidak ada soal yang terbaca. Periksa berkas atau coba lagi.', 'No questions found. Check the file or try again.'))
    onAdd(kept, meta)
    setReport({ added: kept.length, problems, filled: !!meta })
  }

  async function callAi(body: Record<string, unknown>) {
    const { data, error: failure } = await supabase!.functions.invoke('kas-soal-ai', {
      body: { ...body, year, company, assignment_mode: mode, minutes, accounts: postable.map(a => ({ code: a.code, name: a.name })) },
    })
    let code = (data as { error?: string } | null)?.error ?? ''
    if (failure && 'context' in failure && failure.context instanceof Response) {
      try { code = ((await failure.context.json()) as { error?: string }).error ?? code } catch { /* biarkan */ }
    }
    const reply = data as { items?: unknown[]; title?: string; instructions?: string } | null
    if (reply?.items) return { items: reply.items, meta: { title: reply.title ?? '', instructions: reply.instructions ?? '', overwrite: body.mode === 'generate' && fillAll } }
    throw new Error(code === 'busy' ? t('Batas pemakaian AI gratis tercapai (10 kali per jam, 30 kali per hari per guru). Coba lagi nanti.', 'Free AI limit reached (10 per hour, 30 per day per teacher). Try again later.')
      : code === 'forbidden' ? t('Fitur ini khusus guru dan admin sekolah yang sudah disetujui.', 'Only approved teachers and school admins can use this.')
      : code === 'not_configured' ? t('Kunci Gemini belum dipasang di server.', 'The Gemini key is not configured on the server.')
      : code === 'too_large' ? t('Foto terlalu besar.', 'The photo is too large.')
      : t('AI sedang tidak bisa dihubungi. Coba lagi sebentar lagi.', 'The AI could not be reached. Try again shortly.'))
  }

  async function run(label: string, work: () => Promise<void>) {
    setBusy(label); setError(''); setReport(null)
    try { await work() } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    setBusy('')
  }

  const generate = () => run(t('Membuat soal…', 'Generating…'), async () => {
    if (!kinds.length) throw new Error(t('Pilih minimal satu jenis soal.', 'Choose at least one question type.'))
    const result = await callAi({ mode: 'generate', kinds, count: Number(count), level, topic })
    finish(result.items, result.meta)
  })

  const importFile = (file: File) => run(t('Membaca berkas…', 'Reading file…'), async () => {
    const name = file.name.toLowerCase()
    if (file.size > 15 * 1024 * 1024) throw new Error(t('Berkas lebih dari 15 MB.', 'File is larger than 15 MB.'))
    if (name.endsWith('.xlsx')) finish(rowsToItems(readXlsx(new Uint8Array(await file.arrayBuffer()))))
    else if (name.endsWith('.csv') || name.endsWith('.txt')) finish(rowsToItems(parseCsv(await file.text())))
    else if (name.endsWith('.docx')) {
      const text = readDocxText(new Uint8Array(await file.arrayBuffer()))
      if (!text) throw new Error(t('Dokumen Word kosong.', 'The Word document is empty.'))
      const result = await callAi({ mode: 'extract', text })
      finish(result.items, result.meta)
    } else if (file.type.startsWith('image/') || /\.(jpe?g|png|webp|heic)$/.test(name)) {
      const result = await callAi({ mode: 'extract', image: await photoData(file) })
      finish(result.items, result.meta)
    }
    else throw new Error(t('Format belum didukung. Pakai foto (JPG/PNG), Excel (.xlsx/.csv), atau Word (.docx). Untuk .xls/.doc lama, simpan ulang sebagai .xlsx/.docx.',
      'Unsupported format. Use a photo (JPG/PNG), Excel (.xlsx/.csv) or Word (.docx).'))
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
      <button type="button" className={open === 'file' ? 'primary' : 'secondary'} onClick={() => setOpen(o => o === 'file' ? '' : 'file')}><Upload size={16}/>{t('Impor soal (foto, Excel, Word)', 'Import questions (photo, Excel, Word)')}</button>
    </div>
    {open === 'ai' && <div className="stack">
      <div className="fields">
        <Field label={t('Jenis perusahaan', 'Company type')}><select value={company} onChange={e => setCompany(e.target.value)}>
          {companyTypes.map(c => <option key={c}>{c}</option>)}</select></Field>
        <Field label={t('Jumlah soal (maks. 20)', 'Number of questions (max 20)')}><input type="number" min={1} max={20} value={count} onChange={e => setCount(e.target.value)}/></Field>
        <Field label={t('Tingkat kesulitan', 'Difficulty')}><select value={level} onChange={e => setLevel(e.target.value)}>
          <option value="mudah">{t('Mudah', 'Easy')}</option><option value="sedang">{t('Sedang', 'Medium')}</option>
          <option value="sulit">{t('Sulit', 'Hard')}</option><option value="hots">HOTS</option></select></Field>
      </div>
      <div className="actions">{kindOptions.map(([key, label]) => <label className="choice" key={key}>
        <input type="checkbox" checked={kinds.includes(key)} onChange={e => setKinds(k => e.target.checked ? [...k, key] : k.filter(x => x !== key))}/>{label}</label>)}</div>
      <Field label={t('Topik atau materi (opsional)', 'Topic (optional)')}><input maxLength={300} value={topic} placeholder={t('contoh: transaksi pembelian dan retur, jurnal penyesuaian akhir bulan', 'e.g. purchases and returns')}
        onChange={e => setTopic(e.target.value)}/></Field>
      <label className="choice"><input type="checkbox" checked={fillAll} onChange={e => setFillAll(e.target.checked)}/>
        {t('Isi juga judul tugas dan petunjuk pengerjaan untuk siswa (menimpa isian yang ada)', 'Also fill in the title and student instructions (replaces current text)')}</label>
      {!postable.length && <p className="muted">{t('Daftar akun perusahaan tujuan belum tersedia, jadi kode akun buatan AI perlu diperiksa manual.', 'No target chart of accounts yet; check account codes manually.')}</p>}
      <div className="actions"><button type="button" className="primary" disabled={!!busy} onClick={() => void generate()}><Sparkles size={16}/>{busy || t('Buat soal', 'Generate')}</button>
        <span className="muted">{t('Memakai Gemini gratis. Soal dan kunci tetap wajib diperiksa guru sebelum diterbitkan.', 'Uses free Gemini. Always review questions and keys before publishing.')}</span></div>
    </div>}
    {open === 'file' && <div className="stack">
      <p className="muted">{t('Foto soal (JPG/PNG) dan Word (.docx) dibaca dengan AI. Excel (.xlsx) atau CSV dibaca langsung tanpa AI bila memakai template.',
        'Photos and Word files are read with AI. Excel/CSV in the template format is read directly without AI.')}</p>
      <div className="actions">
        <button type="button" className="primary" disabled={!!busy} onClick={() => fileInput.current?.click()}><Upload size={16}/>{busy || t('Pilih berkas', 'Choose file')}</button>
        <button type="button" className="secondary" onClick={() => void downloadTemplate()}><FileDown size={16}/>{t('Unduh template Excel', 'Download Excel template')}</button>
        <input ref={fileInput} type="file" hidden accept=".xlsx,.csv,.docx,image/*" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f) }}/>
      </div>
      <div className="nota-import stack">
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
      </div>
    </div>}
    {busy && <p role="status" className="muted">{busy}</p>}
    {error && <Notice error>{error}</Notice>}
    {report && <div className="notice import-report" role="status">
      <strong>{t(`${report.added} soal ditambahkan ke draf di bawah.`, `${report.added} questions added below.`)}</strong>{' '}
      {report.filled ? t('Judul, petunjuk untuk siswa, dan pengaturan tugas juga sudah diisi. Periksa sekilas, lalu tekan Simpan draf tugas.', 'Title, instructions and settings were filled in too. Review, then save the draft.')
        : t('Periksa soal dan kuncinya, lalu tekan Simpan draf tugas.', 'Review them, then save the draft.')}
      {report.problems.length > 0 && <ul>{report.problems.map(p => <li key={p}>{p}</li>)}</ul>}
    </div>}
  </div>
}
