// Cadangan AI untuk chat FAQ KAS: bila pertanyaan tidak cocok dengan FAQ, Gemini menjawab
// berdasarkan isi FAQ yang dikirim aplikasi. Kunci disimpan sebagai secret Edge Function GEMINI_API_KEY.
// Opsional: GEMINI_MODEL (bawaan gemini-3.5-flash-lite) dan GEMINI_MODEL_BACKUP (bawaan gemini-3.6-flash, dipakai bila kuota model utama habis), dipakai pada otak "standar".
// Otak AI (hemat/standar/pintar) dan kunci (gratis/berbayar) dipilih owner di Konsol Owner.
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const SYSTEM = `Anda adalah asisten FAQ untuk KAS (Kingdom Accounting System) Education, aplikasi praktik akuntansi untuk SMK jurusan Akuntansi dan Keuangan Lembaga (AKL). Penanya adalah guru atau murid.

Jawab berdasarkan FAQ KAS di bawah. Untuk konsep akuntansi umum (jurnal, siklus akuntansi, perusahaan jasa/dagang/manufaktur, SAP, pajak) Anda boleh menjelaskan dengan pengetahuan akuntansi Indonesia yang lazim diajarkan di SMK, memakai kode akun KAS dari FAQ bila relevan.
Aturan penting:
- Di KAS semua transaksi dicatat lewat input jurnal manual; tidak ada input nota otomatis.
- Jangan mengarang menu, tombol, atau fitur KAS yang tidak disebut di FAQ. Bila tidak tahu, katakan terus terang dan sarankan membuka menu Kelas › Panduan atau bertanya ke guru.
- Tolak dengan sopan pertanyaan yang tidak berkaitan dengan KAS atau akuntansi.
- Jawab dalam bahasa penanya (bawaan bahasa Indonesia), ringkas dan ramah, maksimal sekitar 200 kata.
- Tulis teks biasa tanpa Markdown (tanpa #, **, atau tabel). Pisahkan paragraf dengan baris kosong; untuk daftar, awali baris dengan "- ".
- Contoh jurnal ditulis seperti "- Kas 1-1100 (D) / Modal Pemilik 3-1000 (K) Rp5.000.000".`

// Batas sederhana per pengguna agar kuota gratis tidak dihabiskan satu orang (per instance fungsi).
const recent = new Map<string, number[]>()
const perHour = 30

async function gemini(apiKey: string, model: string, system: string, question: string) {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: question }] }],
      generationConfig: { temperature: 0.3, maxOutputTokens: 2048 },
    }),
  })
  const body = await res.json().catch(() => ({}))
  const text = (body?.candidates?.[0]?.content?.parts ?? [])
    .map((p: { text?: string; thought?: boolean }) => (p.thought ? '' : p.text ?? '')).join('').trim()
  return { status: res.status, text, message: body?.error?.message as string | undefined }
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  const auth = req.headers.get('Authorization') ?? ''
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
  })
  const { data: userData } = await db.auth.getUser(auth.replace(/^Bearer\s+/i, ''))
  const user = userData?.user
  if (!user) return json({ error: 'unauthorized' }, 401)

  // Otak AI dipilih owner di Konsol Owner (kas_ai_config). Kunci berbayar: secret GEMINI_API_KEY_PAID.
  const { data: config } = await db.rpc('kas_ai_config')
  const brain = (config as { brain?: string } | null)?.brain ?? 'standar'
  const paidKey = Deno.env.get('GEMINI_API_KEY_PAID')
  const wantsPaid = (config as { key_tier?: string } | null)?.key_tier === 'berbayar'
  const apiKey = wantsPaid && paidKey ? paidKey : Deno.env.get('GEMINI_API_KEY')
  if (!apiKey) return json({ error: 'not_configured' }, 503)

  let body: { question?: unknown; context?: unknown }
  try { body = await req.json() } catch { return json({ error: 'bad_request' }, 400) }
  const question = typeof body.question === 'string' ? body.question.trim().slice(0, 1000) : ''
  const context = typeof body.context === 'string' ? body.context.slice(0, 60000) : ''
  if (!question) return json({ error: 'bad_request' }, 400)

  const now = Date.now()
  const times = (recent.get(user.id) ?? []).filter(t => now - t < 3600_000)
  if (times.length >= perHour) return json({ error: 'busy' }, 429)
  recent.set(user.id, [...times, now])

  const system = `${SYSTEM}\n\nFAQ KAS:\n${context}`
  const lite = 'gemini-3.5-flash-lite', flash = 'gemini-3.6-flash'
  const models = brain === 'hemat' ? [lite, flash] : brain === 'pintar' ? [flash, lite]
    : [Deno.env.get('GEMINI_MODEL') || lite, Deno.env.get('GEMINI_MODEL_BACKUP') || flash]
  let last = { status: 0, text: '', message: '' as string | undefined }
  for (const model of models) {
    try { last = await gemini(apiKey, model, system, question) } catch (error) { console.error(error); continue }
    if (last.status === 200 && last.text) return json({ reply: last.text })
    if (last.status === 400 || last.status === 401 || last.status === 403) break
  }
  console.error('gemini', last.status, last.message)
  if (last.status === 429) return json({ error: 'busy' }, 429)
  if (last.status === 400 || last.status === 401 || last.status === 403) return json({ error: 'not_configured' }, 503)
  return json({ error: 'upstream' }, 502)
})
