// Asisten KAS: guru bertanya, Claude menjelaskan (akuntansi + cara memakai KAS).
// Kunci API disimpan sebagai secret Edge Function ANTHROPIC_API_KEY, tidak pernah dikirim ke browser.
import Anthropic from 'npm:@anthropic-ai/sdk'
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const SYSTEM = `Anda adalah Asisten KAS, pendamping guru di KAS (Kingdom Accounting System) Education, aplikasi praktik akuntansi untuk SMK jurusan Akuntansi dan Keuangan Lembaga (AKL).

Tugas Anda: menjawab pertanyaan guru tentang materi akuntansi (siklus akuntansi perusahaan jasa, dagang, manufaktur, instansi pemerintah/SAP, perpajakan, kas kecil, rekonsiliasi bank, aset tetap, utang jangka panjang, buku pembantu, jurnal khusus, kartu persediaan, laporan keuangan) dan tentang cara memakai KAS untuk mengajar.

Tentang KAS:
- Menu panel kiri: Beranda; Kelas (Tugas dan penilaian, Panduan, Sekolah dan kelas); Akuntansi (Daftar akun, Jurnal, Buku besar, Neraca saldo, Kertas kerja); Dagang (Buku pembantu, Jurnal khusus, Kartu persediaan); Kas dan bank (Kas kecil, Rekonsiliasi bank, Aset tetap, Utang jangka panjang); Akuntansi khusus (Manufaktur, Perpajakan, Instansi pemerintah); Laporan (Laba rugi, Perubahan ekuitas, Neraca, Arus kas); Pengaturan (Informasi perusahaan, Buat perusahaan baru, Periode, Jejak audit).
- Guru membuat kelas di Sekolah dan kelas, lalu membagikan kode kelas (atau link ?kode=) agar murid bergabung. Guru bisa menambah materi kelas; setiap materi memberi tiap murid perusahaan latihan baru.
- Di menu Tugas dan penilaian guru membuat tugas studi kasus jurnal, pilihan ganda, dan isian; KAS menilai otomatis saat murid mengumpulkan.
- Transaksi dicatat lewat input jurnal manual supaya murid memahami proses akuntansi. Persediaan manufaktur memakai metode perpetual.

Gaya jawaban: bahasa Indonesia yang jelas dan ramah (ikuti bahasa guru bila ia menulis dalam bahasa Inggris), ringkas dulu lalu rinci bila perlu. Jawaban tampil sebagai teks biasa, jadi jangan memakai Markdown (tanpa #, **, atau tabel |); pakai paragraf pendek dan daftar bertanda -. Untuk contoh jurnal, tulis tiap baris seperti "(D) Kas  Rp5.000.000" lalu "    (K) Modal  Rp5.000.000". Bila Anda tidak yakin tentang fitur KAS tertentu, katakan terus terang dan sarankan guru memeriksa menu Panduan. Jangan mengarang data milik sekolah atau murid; Anda tidak bisa melihat data di akun KAS.`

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

  // Hanya guru / admin sekolah yang sudah disetujui, atau owner KAS.
  const [{ data: profile }, { data: isAdmin }] = await Promise.all([
    db.from('profiles').select('account_role,approval').eq('id', user.id).single(),
    db.rpc('kas_is_admin'),
  ])
  const staff = (profile?.account_role === 'teacher' || profile?.account_role === 'school_admin') && profile?.approval === 'approved'
  if (!staff && isAdmin !== true) return json({ error: 'forbidden' }, 403)

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!apiKey) return json({ error: 'not_configured' }, 503)

  let body: { messages?: { role: string; content: string }[] }
  try { body = await req.json() } catch { return json({ error: 'bad_request' }, 400) }
  const messages: Anthropic.MessageParam[] = (body.messages ?? [])
    .filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-20)
    .map(m => ({ role: m.role as 'user' | 'assistant', content: m.content.slice(0, 8000) }))
  while (messages.length && messages[0].role !== 'user') messages.shift()
  if (!messages.length || messages[messages.length - 1].role !== 'user') return json({ error: 'bad_request' }, 400)

  const client = new Anthropic({ apiKey })
  try {
    const response = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      cache_control: { type: 'ephemeral' },
      system: SYSTEM,
      messages,
    })
    if (response.stop_reason === 'refusal') return json({ error: 'refusal' }, 200)
    const reply = response.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('\n').trim()
    return json({ reply })
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) return json({ error: 'not_configured' }, 503)
    if (error instanceof Anthropic.RateLimitError) return json({ error: 'busy' }, 429)
    console.error(error)
    return json({ error: 'upstream' }, 502)
  }
})
