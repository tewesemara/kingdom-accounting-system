// Halaman PDF (mis. hasil scan nota) diubah menjadi gambar JPEG, satu gambar per halaman.
// pdf.js dimuat hanya saat guru memilih PDF agar aplikasi utama tetap ringan.
async function openPdf(file: File) {
  const pdfjs = await import('pdfjs-dist')
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  pdfjs.GlobalWorkerOptions.workerSrc = worker
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
  return { task, doc: await task.promise }
}

type TextPiece = { str?: string; hasEOL?: boolean; transform?: number[]; width?: number; height?: number }

// Potongan teks PDF digabung menurut letaknya: potongan yang bersambung (mis. "16.5" dan "00.000") tidak diberi spasi,
// potongan berjarak diberi spasi, dan baris baru mengikuti posisi vertikal.
export function joinText(items: readonly object[]): string {
  let out = ''
  let prev: { y: number; end: number; size: number; eol: boolean } | null = null
  for (const raw of items) {
    const item = raw as TextPiece
    if (typeof item.str !== 'string') continue
    const [, , , d = 10, x = 0, y = 0] = item.transform ?? []
    const size = Math.abs(d) || item.height || 10
    if (prev && !prev.eol) {
      if (Math.abs(y - prev.y) > Math.max(size, prev.size) * 0.5) out += '\n'
      else if (x - prev.end > Math.max(size, prev.size) * 0.15) out += ' '
    }
    out += item.str
    if (item.hasEOL) out += '\n'
    prev = { y, end: x + (item.width ?? 0), size, eol: !!item.hasEOL }
  }
  return out.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n').trim()
}

// Teks PDF materi (modul, ringkasan) untuk soal dari materi guru. PDF hasil scan tidak punya teks; kosong berarti pakai gambar halaman.
export async function pdfText(file: File, maxPages = 80): Promise<string> {
  const { task, doc } = await openPdf(file)
  const pages: string[] = []
  try {
    for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
      const page = await doc.getPage(n)
      const content = await page.getTextContent()
      pages.push(joinText(content.items))
      page.cleanup()
    }
  } finally { await task.destroy() }
  return pages.filter(Boolean).join('\n\n')
}

export async function pdfPageCount(file: File): Promise<number> {
  const { task, doc } = await openPdf(file)
  try { return doc.numPages } finally { await task.destroy() }
}

export async function pdfToImages(file: File, maxPages = 60, firstPage = 1): Promise<{ blob: Blob; name: string }[]> {
  const { task, doc } = await openPdf(file)
  const out: { blob: Blob; name: string }[] = []
  try {
    for (let n = firstPage; n <= Math.min(doc.numPages, firstPage + maxPages - 1); n++) {
      const page = await doc.getPage(n)
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: Math.min(3, 1600 / Math.max(base.width, base.height)) })
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height)
      const context = canvas.getContext('2d')!
      context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvas, canvasContext: context, viewport }).promise
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('render')), 'image/jpeg', 0.85))
      out.push({ blob, name: `${file.name} hal. ${n}` })
      page.cleanup()
    }
  } finally { await task.destroy() }
  return out
}
