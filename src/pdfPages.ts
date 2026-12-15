// Halaman PDF (mis. hasil scan nota) diubah menjadi gambar JPEG, satu gambar per halaman.
// pdf.js dimuat hanya saat guru memilih PDF agar aplikasi utama tetap ringan.
export async function pdfToImages(file: File, maxPages = 60): Promise<{ blob: Blob; name: string }[]> {
  const pdfjs = await import('pdfjs-dist')
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  pdfjs.GlobalWorkerOptions.workerSrc = worker
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
  const doc = await task.promise
  const out: { blob: Blob; name: string }[] = []
  try {
    for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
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
