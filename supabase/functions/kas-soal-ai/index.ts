// Soal otomatis dan impor soal untuk guru KAS dengan AI pilihan owner (Gemini, ChatGPT, atau Claude; lihat ai.ts).
// - mode "generate": buat soal + kunci jawaban sesuai jenis perusahaan, jenis soal, jumlah, dan tingkat kesulitan.
// - mode "extract": baca soal dari foto, halaman PDF hasil scan (Gemini vision), atau teks Word/PDF, lalu susun ulang jadi soal + kunci.
//   Naskah lengkap (mis. paket UKK) dibaca beserta jenis perusahaan dan ketentuannya; bagian lanjutan menerima "context" dari bagian awal.
//   Bila naskah punya daftar akun dan neraca saldo sendiri, keduanya ikut dikembalikan (doc_accounts, opening) beserta padanan
//   kodenya ke daftar akun tujuan (account_map), agar guru bisa membuat materi kelas dengan akun dan saldo awal naskah.
// - mode "material": buat soal baru HANYA dari isi materi guru (teks PDF/Word atau foto halaman buku).
// - "subject" = mata pelajaran tugas; "accounting" false = soal umum (pilihan ganda, PG kompleks, isian) tanpa jurnal dan daftar akun.
// - mode "receipt": baca 1-10 foto/halaman berisi nota; satu halaman bisa memuat beberapa nota. Satu soal jurnal per nota,
//   image_index menunjuk halamannya dan box_2d [ymin,xmin,ymax,xmax] (0-1000) letak nota agar aplikasi memotong gambarnya.
// - "transaction": true (dengan "extract" atau "generate"): soal Mode Transaksi. Setiap soal jurnal juga membawa "document"
//   (nota/faktur/bukti kas yang diinput murid di Mode Transaksi); kunci jurnalnya dihitung ulang aplikasi dari nota itu.
//   "generate" + transaction membuat nota contoh dari isi materi (pelanggan, pemasok, barang, persediaan, PPN) untuk satu bulan.
// Hasil hanya draf: aplikasi memeriksa (jurnal seimbang, kode akun dikenal) dan guru mengubahnya sebelum disimpan.
// Hanya guru/admin sekolah yang disetujui, atau owner KAS. Secret: GEMINI_API_KEY (sama dengan kas-faq-ai).
// Opsional: GEMINI_SOAL_MODEL (bawaan gemini-3.6-flash) dan GEMINI_SOAL_MODEL_BACKUP (bawaan gemini-3.5-flash-lite), dipakai pada otak "standar".
// Otak AI (penyedia, hemat/standar/pintar, kunci Gemini gratis/berbayar) dipilih owner di Konsol Owner.
// Membaca nota (mode "receipt") tetap memakai Gemini karena hanya Gemini yang menandai letak nota di gambar (box_2d).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { ask, plan, readConfig, readKeys, type Part } from './ai.ts'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

// Batas pemakaian agar kuota gratis aman (per instance fungsi): per guru per jam dan per hari, plus total harian.
const perHour = 10, perDay = 30, allPerDay = 300
const usage = new Map<string, number[]>()
let all: number[] = []

const RULES = `Anda membantu guru SMK jurusan Akuntansi dan Keuangan Lembaga (AKL) di Indonesia menyusun soal untuk aplikasi praktik akuntansi KAS.
Aturan:
- Tulis dalam bahasa Indonesia yang baku dan jelas, sesuai materi akuntansi SMK (SAK EP / SAP untuk instansi pemerintah).
- Jenis soal: "case" = transaksi yang harus dijurnal (kunci berupa baris jurnal), "choice" = pilihan ganda, "short" = isian singkat.
- Soal "case": tulis transaksi lengkap dengan nominal rupiah di teks soal (contoh "Rp5.000.000"). Kunci "lines" minimal 2 baris; setiap baris hanya berisi debit ATAU kredit (yang lain 0); total debit WAJIB sama dengan total kredit. Nominal berupa angka bulat tanpa titik.
- Kode akun WAJIB diambil dari DAFTAR AKUN yang diberikan (pakai kode persis, akun detail bukan akun induk). Bila daftar kosong, pakai kode akun berformat seperti 1-1100 Kas.
- "tx_date" format YYYY-MM-DD di dalam tahun buku yang diberikan; transaksi berurutan tanggalnya. "entry_kind" = "adjusting" untuk jurnal penyesuaian, selain itu "general".
- Soal "choice": 4 atau 5 pilihan tanpa huruf di depannya; "correct" berisi indeks jawaban benar mulai 0 (satu indeks; dua atau lebih hanya bila diminta PG kompleks).
- Soal "short": "accepted" berisi 1-5 variasi jawaban benar yang singkat.
- "cp_element" isi "F2" untuk jurnal/siklus akuntansi bila ragu, atau kosongkan.
- Jangan menulis nama orang nyata, merek nyata, atau data pribadi. Gunakan nama usaha dan orang fiktif.
- Isi juga "title" (judul tugas singkat, maks. 80 huruf, contoh "Latihan Jurnal Umum Perusahaan Jasa - Laundry Bersih") dan "instructions" (petunjuk pengerjaan untuk siswa, 4-8 baris berawalan "- ": gambaran singkat usaha dan periodenya, langkah mengerjakan di KAS (baca transaksi, pilih akun dari daftar, isi debit/kredit, pastikan seimbang), cara menjawab pilihan ganda/isian bila ada, dan pengingat waktu bila ujian berwaktu). Tulis untuk siswa SMK, kalimat sederhana.
- Setiap soal WAJIB lengkap: soal "case" wajib punya "lines", "tx_date", dan "entry_kind"; soal "choice" wajib punya "options" dan "correct"; soal "short" wajib punya "accepted". Isi "options"/"correct"/"accepted"/"lines" dengan larik kosong bila tidak dipakai jenis soalnya.`

const GENERAL_RULES = `Anda membantu guru SMK di Indonesia menyusun soal untuk aplikasi kelas digital KAS.
Aturan:
- Tulis dalam bahasa Indonesia yang baku dan jelas, sesuai mata pelajaran yang diberikan dan tingkat SMK (Kurikulum Merdeka). Bila mata pelajarannya bahasa asing, soal boleh memakai bahasa itu.
- Jenis soal: "choice" = pilihan ganda, "short" = isian singkat. Jangan membuat soal "case" (jurnal).
- Soal "choice": 4 atau 5 pilihan tanpa huruf di depannya; "correct" berisi indeks jawaban benar mulai 0 (satu indeks; dua atau lebih hanya bila diminta PG kompleks). Pengecoh harus masuk akal, hanya satu jawaban yang benar.
- Soal "short": jawaban berupa kata, angka, atau frasa pendek; "accepted" berisi 1-5 variasi jawaban benar (ejaan lain, singkatan, angka dengan/tanpa satuan).
- Isi "lines" dengan larik kosong, "tx_date" dan "cp_element" dengan teks kosong, "entry_kind" = "general".
- Fakta harus benar. Bila soal dibuat dari materi guru, pakai HANYA isi materi itu dan jangan menambah fakta dari luar materi.
- Jangan menulis data pribadi orang nyata.
- Isi juga "title" (judul tugas singkat, maks. 80 huruf, menyebut mata pelajaran dan topiknya) dan "instructions" (petunjuk pengerjaan untuk siswa, 3-6 baris berawalan "- ": topik, cara menjawab pilihan ganda/isian, dan pengingat waktu bila ujian berwaktu). Tulis untuk siswa SMK, kalimat sederhana.
- Setiap soal WAJIB lengkap: soal "choice" wajib punya "options" dan "correct"; soal "short" wajib punya "accepted". Isi "options"/"correct"/"accepted" dengan larik kosong bila tidak dipakai jenis soalnya.`

const schema = {
  type: 'OBJECT',
  properties: {
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          kind: { type: 'STRING', enum: ['case', 'choice', 'short'] },
          prompt: { type: 'STRING' },
          tx_date: { type: 'STRING' },
          entry_kind: { type: 'STRING', enum: ['general', 'adjusting'] },
          points: { type: 'NUMBER' },
          cp_element: { type: 'STRING' },
          options: { type: 'ARRAY', items: { type: 'STRING' } },
          correct: { type: 'ARRAY', items: { type: 'INTEGER' } },
          accepted: { type: 'ARRAY', items: { type: 'STRING' } },
          image_index: { type: 'INTEGER' },
          document: {
            type: 'OBJECT',
            properties: {
              kind: { type: 'STRING', enum: ['sales_invoice', 'purchase_invoice', 'customer_receipt', 'supplier_payment', 'cash_in', 'cash_out'] },
              number: { type: 'STRING' }, date: { type: 'STRING' }, party: { type: 'STRING' }, party_code: { type: 'STRING' },
              cash: { type: 'BOOLEAN' }, terms: { type: 'STRING' }, tax_code: { type: 'STRING', enum: ['PPN', 'PPN-DPP', 'PPN-SEPULUH', 'BEBAS'] }, freight: { type: 'NUMBER' },
              cash_account: { type: 'STRING' }, note: { type: 'STRING' },
              lines: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: { item_code: { type: 'STRING' }, account_code: { type: 'STRING' }, description: { type: 'STRING' },
                    qty: { type: 'NUMBER' }, unit: { type: 'STRING' }, price: { type: 'NUMBER' }, discount_pct: { type: 'NUMBER' }, tax_code: { type: 'STRING', enum: ['PPN', 'PPN-DPP', 'PPN-SEPULUH', 'BEBAS'] } },
                  required: ['description', 'qty', 'price'],
                },
              },
              settles: {
                type: 'ARRAY',
                items: { type: 'OBJECT', properties: { invoice: { type: 'STRING' }, amount: { type: 'NUMBER' }, discount: { type: 'NUMBER' } }, required: ['invoice'] },
              },
            },
            required: ['kind', 'number', 'date', 'lines'],
          },
          box_2d: { type: 'ARRAY', items: { type: 'INTEGER' } },
          lines: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: { account_code: { type: 'STRING' }, debit: { type: 'NUMBER' }, credit: { type: 'NUMBER' } },
              required: ['account_code', 'debit', 'credit'],
            },
          },
        },
        required: ['kind', 'prompt', 'points', 'cp_element', 'tx_date', 'entry_kind', 'options', 'correct', 'accepted', 'lines'],
      },
    },
    title: { type: 'STRING' },
    instructions: { type: 'STRING' },
    company_type: { type: 'STRING' },
    company_name: { type: 'STRING' },
    inventory_system: { type: 'STRING', enum: ['periodic', 'perpetual'] },
    tax_code: { type: 'STRING', enum: ['PPN', 'PPN-DPP', 'PPN-SEPULUH', 'BEBAS'] },
    doc_accounts: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          code: { type: 'STRING' }, name: { type: 'STRING' },
          kind: { type: 'STRING', enum: ['asset', 'liability', 'equity', 'revenue', 'cost_of_sales', 'expense', 'other_income', 'other_expense'] },
          normal: { type: 'STRING', enum: ['debit', 'credit'] },
        },
        required: ['code', 'name', 'kind', 'normal'],
      },
    },
    opening: {
      type: 'OBJECT',
      properties: {
        date: { type: 'STRING' }, label: { type: 'STRING' },
        lines: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: { account_code: { type: 'STRING' }, account_name: { type: 'STRING' }, debit: { type: 'NUMBER' }, credit: { type: 'NUMBER' } },
            required: ['account_code', 'account_name', 'debit', 'credit'],
          },
        },
        total_debit: { type: 'NUMBER' }, total_credit: { type: 'NUMBER' },
      },
    },
    account_map: {
      type: 'ARRAY',
      items: { type: 'OBJECT', properties: { from: { type: 'STRING' }, to: { type: 'STRING' } }, required: ['from', 'to'] },
    },
    contacts: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { kind: { type: 'STRING', enum: ['customer', 'supplier'] }, code: { type: 'STRING' }, name: { type: 'STRING' }, amount: { type: 'NUMBER' } },
        required: ['kind', 'name', 'amount'],
      },
    },
    assets: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          code: { type: 'STRING' }, name: { type: 'STRING' }, acquired_on: { type: 'STRING' }, cost: { type: 'NUMBER' }, residual: { type: 'NUMBER' },
          life_years: { type: 'INTEGER' }, method: { type: 'STRING', enum: ['straight_line', 'declining', 'sum_years'] },
          asset_account: { type: 'STRING' }, accum_account: { type: 'STRING' }, expense_account: { type: 'STRING' },
        },
        required: ['name', 'acquired_on', 'cost', 'life_years', 'method', 'asset_account', 'accum_account', 'expense_account'],
      },
    },
    stock: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          code: { type: 'STRING' }, name: { type: 'STRING' }, unit: { type: 'STRING' }, method: { type: 'STRING', enum: ['fifo', 'average'] },
          qty: { type: 'NUMBER' }, unit_cost: { type: 'NUMBER' },
        },
        required: ['name', 'qty', 'unit_cost'],
      },
    },
  },
  required: ['title', 'instructions', 'items'],
}

// Format "document" (Mode Transaksi), dipakai saat membaca naskah dan saat membuat nota otomatis.
const DOCUMENT_RULES = `MODE TRANSAKSI (input bukti seperti di MYOB): murid TIDAK menulis jurnal, tetapi menginput bukti transaksi; jurnalnya dibuat aplikasi. Untuk setiap soal "case" yang berasal dari satu bukti transaksi, isi "document":
- "kind": "sales_invoice" (faktur/nota penjualan, tunai atau kredit), "purchase_invoice" (faktur/nota pembelian, tunai atau kredit), "customer_receipt" (penerimaan pelunasan piutang dari pelanggan), "supplier_payment" (pembayaran utang kepada pemasok), "cash_in" (kas masuk lain: setoran modal, pinjaman, pendapatan lain-lain), "cash_out" (kas keluar lain: beban, prive, pembelian aset atau perlengkapan secara tunai).
- "number": nomor dokumen persis seperti di naskah (bila tidak ada, buat berurutan FJ-001, FB-001, BKM-001, BKK-001, KM-001, KK-001). "date": YYYY-MM-DD.
- "party": nama pelanggan/pemasok persis seperti di daftar pelanggan/pemasok; "party_code": kodenya bila ada. Kosongkan untuk penjualan tunai tanpa nama dan untuk kas masuk/keluar lain.
- "cash": true bila dibayar tunai saat itu juga (nota kontan), false bila kredit. "terms": syarat pembayaran seperti "2/10, n/30" bila ada.
- "tax_code": "PPN" = PPN 12% dari harga, "PPN-DPP" = PPN 12% x DPP 11/12 (sama dengan PPN 11% dari harga), "PPN-SEPULUH" = PPN 10% dari harga (tarif lama, banyak dipakai naskah UKK), "BEBAS" = tanpa PPN. Pakai tarif yang tertulis di naskah.
- "lines" WAJIB diisi untuk faktur (jangan kosong): salin setiap baris barang dari tabel faktur (kuantitas, kode barang, uraian, harga satuan). Satu baris per barang/jasa, "item_code" = kode barang di kartu persediaan (kosong untuk jasa atau bukan barang dagangan), "description", "qty", "unit", "price" = harga satuan SEBELUM PPN, "discount_pct" = diskon dagang dalam persen (0 bila tidak ada). Untuk jasa atau bukan barang dagangan isi "account_code" (akun pendapatan, beban, atau aset dari DAFTAR AKUN). Untuk "cash_in"/"cash_out": satu baris per akun lawan dengan "account_code", "description", "qty" 1, dan "price" = jumlah rupiahnya.
- "freight": ongkos angkut yang ditanggung pembeli pada faktur pembelian (0 bila tidak ada). Pada faktur penjualan, pendapatan angkut/ongkos kirim yang ditagih ke pembeli (Freight Collected) menjadi satu baris tambahan dengan "account_code" akun pendapatan angkut, "qty" 1, "price" = jumlahnya, dan "tax_code" "BEBAS" bila tidak kena PPN (tanda N-T).
- "tax_code" di baris hanya diisi bila pajak baris itu berbeda dari "tax_code" nota.
- "settles" untuk "customer_receipt"/"supplier_payment": setiap faktur yang dilunasi: "invoice" = nomor faktur (atau "Saldo awal" bila melunasi saldo awal piutang/utang), "amount" = jumlah tagihan yang dilunasi termasuk PPN (sebelum potongan), "discount" = potongan tunai yang diambil (0 bila tidak).
- "cash_account": kode akun bank dari DAFTAR AKUN bila dibayar lewat bank/cek; kosong bila lewat kas.
- "note": keterangan singkat yang perlu dibaca murid, tanpa menyebut akun atau jurnal.
Bukti kas masuk/keluar dipakai bila semua akun lawannya berada di satu sisi (kas keluar: semua akun lawan di debit; kas masuk: semua di kredit), misalnya pengisian kembali kas kecil (satu baris per beban dari voucher kas kecil), angsuran pinjaman dan bunganya, pelunasan kartu kredit. Pelunasan utang/piutang yang disertai denda memakai "cash_out"/"cash_in" dengan pihak pemasok/pelanggannya: satu baris akun utang/piutang dan satu baris denda.
Retur penjualan/pembelian, jurnal penyesuaian, memo, dan transaksi yang punya akun lawan di dua sisi (misalnya gaji dipotong PPh, penjualan aset tetap dengan laba/rugi) tetap soal "case" biasa tanpa "document". Tetap isi "lines" kunci jurnal untuk setiap soal "case".
Ganti juga tahun pada tanggal-tanggal di teks soal menjadi tahun buku tujuan agar sama dengan "tx_date".
Isi juga "inventory_system" ("perpetual" atau "periodic" sesuai ketentuan naskah atau materi) dan "tax_code" (kode pajak yang paling sering dipakai).`

const clean = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max) : ''
const kindNames: Record<string, string> = { case: 'jurnal (studi kasus transaksi)', choice: 'pilihan ganda', short: 'isian singkat', multi: 'pilihan ganda kompleks (2-3 jawaban benar)' }
const generalLevels: Record<string, string> = { mudah: 'mudah (mengingat dan memahami)', sedang: 'sedang (memahami dan menerapkan)', sulit: 'sulit (menerapkan dan menganalisis)', hots: 'HOTS (menganalisis, mengevaluasi, studi kasus)' }
const levels: Record<string, string> = { mudah: 'mudah (transaksi dasar, 2 baris jurnal)', sedang: 'sedang', sulit: 'sulit (transaksi majemuk, potongan, PPN, atau penyesuaian; jurnal bisa lebih dari 2 baris)', hots: 'HOTS / analisis kasus' }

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

  const [{ data: profile }, { data: isAdmin }] = await Promise.all([
    db.from('profiles').select('account_role,approval').eq('id', user.id).single(),
    db.rpc('kas_is_admin'),
  ])
  const staff = (profile?.account_role === 'teacher' || profile?.account_role === 'school_admin') && profile?.approval === 'approved'
  if (!staff && isAdmin !== true) return json({ error: 'forbidden' }, 403)

  // Otak AI dipilih owner di Konsol Owner (kas_ai_config): penyedia, tingkat otak, dan kunci Gemini.
  const { data: rawConfig } = await db.rpc('kas_ai_config')
  const config = readConfig(rawConfig)
  const keys = readKeys(name => Deno.env.get(name))
  if (config.wantsPaid && !keys.geminiPaid) console.error('kunci Gemini berbayar dipilih tetapi GEMINI_API_KEY_PAID belum dipasang; memakai kunci gratis')

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return json({ error: 'bad_request' }, 400) }
  // Konsol Owner menanyakan kunci mana yang sudah terpasang (tanpa memperlihatkan isinya).
  if (body.mode === 'status') {
    if (isAdmin !== true) return json({ error: 'forbidden' }, 403)
    const first = plan(config, keys, ['x', 'x'])[0]
    return json({ provider: config.provider, brain: config.brain, key_tier: config.wantsPaid ? 'berbayar' : 'gratis',
      free_key: !!keys.gemini, paid_key: !!keys.geminiPaid, openai_key: !!keys.openai, claude_key: !!keys.claude,
      using: first ? first.provider : null })
  }

  const accounts = (Array.isArray(body.accounts) ? body.accounts : []).slice(0, 400)
    .map(a => `${clean((a as { code?: unknown })?.code, 20)} ${clean((a as { name?: unknown })?.name, 80)}`.trim()).filter(Boolean)
  const year = Number(body.year) >= 2000 && Number(body.year) <= 2100 ? Number(body.year) : new Date().getFullYear()
  const company = clean(body.company, 120) || 'perusahaan jasa'
  const modes: Record<string, string> = { task: 'tugas biasa tanpa batas durasi', exam: `ujian berwaktu ${Math.min(Math.max(Number(body.minutes) || 60, 5), 600)} menit`, practice: 'latihan mandiri yang boleh diulang, kunci terlihat setelah mengumpulkan' }
  const subject = clean(body.subject, 80)
  // Soal akuntansi (jurnal + daftar akun) hanya bila guru memilihnya; selain itu soal umum sesuai mata pelajaran.
  const accounting = body.accounting !== false
  const rules = accounting ? RULES : GENERAL_RULES
  const generalKinds = new Set(['choice', 'multi', 'short'])
  const accountText = accounting ? `${subject ? `Mata pelajaran: ${subject}. ` : ''}Tahun buku: ${year}. Jenis perusahaan: ${company}. Jenis tugas: ${modes[clean(body.assignment_mode, 10)] ?? modes.task}.\nDAFTAR AKUN perusahaan tujuan:\n${accounts.join('\n') || '(kosong)'}`
    : `Mata pelajaran: ${subject || '(tidak disebut, simpulkan dari topik atau materi)'}. Jenis tugas: ${modes[clean(body.assignment_mode, 10)] ?? modes.task}.`
  const pickKinds = (fallback: string) => {
    const chosen = (Array.isArray(body.kinds) ? body.kinds : []).filter(k => typeof k === 'string' && kindNames[k] && (accounting || generalKinds.has(k))) as string[]
    return chosen.length ? chosen : [fallback]
  }

  let parts: Part[]
  const transaction = accounting && body.transaction === true
  if (body.mode === 'generate' && transaction) {
    const count = Math.min(Math.max(Math.round(Number(body.count) || 10), 1), 20)
    const level = levels[clean(body.level, 10)] ?? levels.sedang
    const topic = clean(body.topic, 300)
    const month = /^\d{4}-\d{2}$/.test(clean(body.month, 7)) ? clean(body.month, 7) : `${year}-12`
    const docNames: Record<string, string> = { sales_invoice: 'faktur penjualan (kredit dan tunai)', purchase_invoice: 'faktur pembelian (kredit dan tunai)', customer_receipt: 'penerimaan pelunasan piutang', supplier_payment: 'pembayaran utang', cash_in: 'kas masuk lain', cash_out: 'kas keluar untuk beban' }
    const wanted = (Array.isArray(body.doc_kinds) ? body.doc_kinds : []).filter(k => typeof k === 'string' && docNames[k]) as string[]
    const people = (Array.isArray(body.contacts) ? body.contacts : []).slice(0, 60).map(c => {
      const x = c as Record<string, unknown>
      return `${clean(x.kind, 10) === 'supplier' ? 'Pemasok' : 'Pelanggan'} ${clean(x.code, 20)} ${clean(x.name, 80)}${Number(x.amount) > 0 ? ` (saldo awal Rp${Math.round(Number(x.amount))})` : ''}`
    })
    const goods = (Array.isArray(body.stock) ? body.stock : []).slice(0, 60).map(g => {
      const x = g as Record<string, unknown>
      return `${clean(x.code, 30)} ${clean(x.name, 80)}${clean(x.unit, 20) ? ` (${clean(x.unit, 20)})` : ''}: stok awal ${Number(x.qty) || 0}, harga pokok Rp${Math.round(Number(x.unit_cost) || 0)} per unit`
    })
    const system = clean(body.inventory_system, 10) === 'perpetual' ? 'perpetual' : 'periodik'
    const tax = ['PPN', 'PPN-DPP', 'PPN-SEPULUH', 'BEBAS'].includes(clean(body.tax_code, 12)) ? clean(body.tax_code, 12) : 'PPN'
    parts = [{ text: `${accountText}

${DOCUMENT_RULES}

Buat tepat ${count} bukti transaksi fiktif yang runtut untuk ${company} selama bulan ${month} (tanggal ${month}-01 sampai akhir bulan), tingkat kesulitan ${level}.
Jenis bukti yang dipakai: ${(wanted.length ? wanted : Object.keys(docNames)).map(k => docNames[k]).join(', ')} (bagi kira-kira rata, faktur lebih dulu daripada pelunasannya).
${topic ? `Permintaan guru: ${topic}
` : ''}Sistem persediaan materi: ${system}. Kode pajak bawaan: ${tax}.
PELANGGAN DAN PEMASOK materi (pakai kode dan nama persis):
${people.join('\n') || '(kosong: buat 2-3 pelanggan P01.. dan 2 pemasok S01.. fiktif)'}
BARANG DAGANGAN materi (pakai kode persis):
${goods.join('\n') || '(kosong: buat 2-4 barang BRG-01.. fiktif bila perusahaan dagang)'}
Aturan: setiap bukti = satu soal "case" dengan "document" lengkap, "lines" kunci jurnal, "tx_date" = tanggal bukti, "entry_kind" "general", poin 10. "prompt" = jenis dokumen, nomor, tanggal, dan pihak lawan saja (murid membaca angka dari nota). Pelunasan hanya untuk faktur kredit yang dibuat lebih dulu di daftar ini atau saldo awal pelanggan/pemasok di atas, dan tidak melebihi tagihannya; potongan tunai hanya bila dibayar dalam masa potongan. Jangan menjual barang melebihi stok (stok awal ditambah pembelian sebelumnya). Harga jual wajar di atas harga pokok. Angka bulat rupiah.` }]
  } else if (body.mode === 'generate') {
    const count = Math.min(Math.max(Math.round(Number(body.count) || 5), 1), 20)
    const kinds = pickKinds(accounting ? 'case' : 'choice')
    const level = accounting ? levels[clean(body.level, 10)] ?? levels.sedang : generalLevels[clean(body.level, 10)] ?? generalLevels.sedang
    const topic = clean(body.topic, 300)
    parts = [{ text: `${accountText}\n\nBuat tepat ${count} soal baru, tingkat kesulitan ${level}.
Jenis soal: ${kinds.map(k => kindNames[k]).join(', ')}${kinds.length > 1 ? ' (bagi jumlahnya kira-kira rata)' : ''}.
${topic ? `Topik / materi yang diminta guru: ${topic}\n` : ''}${accounting ? 'Untuk soal jurnal, susun sebagai rangkaian transaksi satu usaha fiktif dalam satu bulan agar runtut. Poin: jurnal 10, pilihan ganda 5, isian 5.' : 'Poin: pilihan ganda 5, PG kompleks 5, isian 5.'}${accounting && body.with_opening === true ? `

SALDO AWAL (wajib). Usaha fiktif ini sudah berjalan, jadi buat juga:
- "opening": neraca saldo awal per 1 Januari ${year} ("date" = "${year}-01-01", "label" = "Neraca saldo awal 1 Januari ${year}"). "lines" hanya akun neraca (aset, kewajiban, modal) dari DAFTAR AKUN tujuan dengan kode persis, angka bulat wajar untuk usaha kecil, aset di debit, kewajiban dan modal di kredit, akumulasi penyusutan di kredit. Total debit WAJIB sama dengan total kredit (selisihkan ke akun modal).
- "contacts": bila neraca saldo memuat Piutang Usaha, buat 2-4 pelanggan (kind "customer", code P01, P02, ..., nama toko/orang fiktif, "amount" = sisa piutangnya) yang jumlahnya PERSIS sama dengan saldo Piutang Usaha. Bila memuat Utang Usaha, buat 1-3 pemasok (kind "supplier", code S01, ...) yang jumlahnya PERSIS sama dengan saldo Utang Usaha.
- "assets": untuk setiap akun aset tetap yang bersaldo (peralatan, kendaraan, gedung, mesin), satu atau dua aset dengan nama, "acquired_on" sebelum ${year}-01-01, "cost" yang jumlahnya sama dengan saldo akun aset itu, "residual", "life_years", "method" "straight_line", dan kode akun aset, akumulasi penyusutan, serta beban penyusutan dari DAFTAR AKUN tujuan. Saldo akumulasi penyusutan di neraca saldo sebaiknya sesuai umur aset yang sudah berjalan.
- "stock": bila perusahaan dagang (atau DAFTAR AKUN memuat akun Persediaan Barang Dagang), buat 3-5 barang dagangan fiktif dengan code BRG-01, ..., "unit" (pcs, kg, dus, ...), "method" "fifo", "qty", dan "unit_cost" (harga pokok per unit) yang jumlah nilainya (qty x unit_cost) PERSIS sama dengan saldo akun persediaan di neraca saldo awal. Kosongkan bila bukan perusahaan dagang/manufaktur.
- Semua soal jurnal bertanggal SETELAH 1 Januari ${year}, melanjutkan saldo awal itu, dan memakai nama pelanggan/pemasok di atas (misalnya pelunasan piutang dari pelanggan P01). Kosongkan "doc_accounts" dan "account_map".` : ''}` }]
  } else if (body.mode === 'material') {
    // Soal baru dari materi guru: teks (PDF/Word/TXT) atau 1-10 foto halaman.
    const count = Math.min(Math.max(Math.round(Number(body.count) || 5), 1), 20)
    const kinds = pickKinds(accounting ? 'case' : 'choice')
    const level = accounting ? levels[clean(body.level, 10)] ?? levels.sedang : generalLevels[clean(body.level, 10)] ?? generalLevels.sedang
    const topic = clean(body.topic, 300)
    const text = typeof body.text === 'string' ? body.text.replace(/\u0000/g, '').slice(0, 60000).trim() : ''
    const images = (Array.isArray(body.images) ? body.images : []) as { mime?: unknown; data?: unknown }[]
    if (!text && !images.length) return json({ error: 'bad_request' }, 400)
    if (images.length > 10 || images.some(i => typeof i?.data !== 'string' || typeof i?.mime !== 'string' || !/^image\/(png|jpe?g|webp)$/.test(i.mime))) return json({ error: 'bad_request' }, 400)
    if (images.reduce((n, i) => n + (i.data as string).length, 0) > 20_000_000) return json({ error: 'too_large' }, 413)
    const ask = `${accountText}\n\nBerikut materi pelajaran dari guru${images.length ? ` (${images.length} foto halaman)` : ''}. Buat tepat ${count} soal baru yang menguji pemahaman materi ini SAJA, tingkat kesulitan ${level}.
Jenis soal: ${kinds.map(k => kindNames[k]).join(', ')}${kinds.length > 1 ? ' (bagi jumlahnya kira-kira rata)' : ''}.
${topic ? `Fokus yang diminta guru: ${topic}\n` : ''}Sebar soal ke seluruh bagian materi, jangan hanya bagian awal. Jangan menyalin kalimat materi mentah-mentah sebagai soal; ubah menjadi pertanyaan. Poin: ${accounting ? 'jurnal 10, ' : ''}pilihan ganda 5, isian 5.`
    parts = [{ text: text ? `${ask}\n\nISI MATERI:\n${text}` : ask }, ...images.map(i => ({ inline_data: { mime_type: i.mime as string, data: i.data as string } }))]
  } else if (body.mode === 'extract') {
    const image = body.image as { mime?: unknown; data?: unknown } | undefined
    // Halaman PDF hasil scan dikirim sebagai 1-10 gambar sekaligus.
    const pages = (Array.isArray(body.images) ? body.images : []) as { mime?: unknown; data?: unknown }[]
    const doc = clean(body.text, 120000)
    // Dokumen panjang dikirim per bagian; "context" = bagian awal dokumen atau ringkasan ketentuan dari bagian pertama.
    const context = clean(body.context, 20000)
    const where = pages.length ? `${pages.length} halaman` : image ? 'gambar' : 'dokumen'
    const note = accounting ? `${subject ? `Mata pelajaran: ${subject}. ` : ''}Tahun buku tujuan di KAS: ${year}. Jenis tugas: ${modes[clean(body.assignment_mode, 10)] ?? modes.task}.
DAFTAR AKUN perusahaan tujuan di KAS:
${accounts.join('\n') || '(kosong)'}

Salin SEMUA soal yang ada di ${where} berikut (jangan mengarang soal baru, jangan menghilangkan nominal). Maksimal 40 soal.
Dokumen bisa berupa naskah soal lengkap (misalnya paket Uji Kompetensi): identitas perusahaan, ketentuan atau kebijakan akuntansi, daftar akun, neraca saldo, daftar pelanggan/pemasok, kartu persediaan, lalu bukti transaksi. Baca SELURUH dokumen dulu sebelum menyusun soal.
1. Jenis perusahaan: simpulkan dari dokumen (jasa, dagang, manufaktur, instansi pemerintah, atau koperasi), misalnya "jual beli barang" berarti dagang. Isi "company_type" dengan "Perusahaan jasa", "Perusahaan dagang", "Perusahaan manufaktur", "Instansi pemerintah", atau "Koperasi". Bila dokumen tidak menyebut, pakai: ${company}.
2. Ketentuan soal: terapkan SEMUA ketentuan dan kebijakan akuntansi di dokumen pada setiap kunci jurnal, misalnya tarif PPN Masukan/Keluaran, syarat potongan (2/10, n/30) dan apakah potongan ikut mengurangi PPN, denda keterlambatan, biaya angkut (FOB, ditanggung pembeli = pendapatan angkut/Freight Collected), metode persediaan (perpetual: setiap penjualan dan retur juga mencatat harga pokok; periodik: pakai akun Pembelian/Retur Pembelian), metode penilaian (rata-rata bergerak, FIFO; pakai kartu persediaan bila ada), dan sistem kas kecil (imprest/dana tetap: voucher kas kecil tidak dijurnal sendiri, bebannya dicatat saat pengisian kembali; fluktuasi: setiap voucher dijurnal).
3. Bagian informasi (identitas, ketentuan, daftar akun, neraca saldo, daftar saldo, kartu persediaan, petunjuk pengerjaan) BUKAN soal. Ringkas bagian itu di "instructions" untuk siswa: nama dan jenis usaha, periode, ketentuan penting (PPN, syarat potongan, denda, metode persediaan, kas kecil), lalu langkah mengerjakan di KAS.
4. Setiap bukti transaksi (faktur penjualan/pembelian, nota kontan, nota kredit/debit atau retur, bukti kas masuk/keluar, cek, voucher kas kecil, memo) menjadi SATU soal "case", kecuali voucher kas kecil pada sistem imprest. Teks soal wajib memuat semua data yang dibutuhkan siswa karena siswa tidak melihat dokumen aslinya: jenis dan nomor dokumen, tanggal, pihak lawan, barang/jasa (jumlah unit, harga), subtotal, potongan, PPN, ongkos angkut, denda, total, dan faktur yang dilunasi atau diretur. Bila harga pokok dibutuhkan (perpetual), sebutkan harga pokok per unit dari kartu persediaan.
5. Pola jurnal perusahaan dagang (sesuaikan dengan ketentuan dan nama akun yang ada): penjualan kredit = Piutang (D); Penjualan, PPN Keluaran, Pendapatan angkut (K); ditambah HPP (D) / Persediaan (K) bila perpetual. Retur penjualan = Retur Penjualan (atau Penjualan bila tidak ada akun retur) dan PPN Keluaran (D) / Piutang (K); ditambah Persediaan (D) / HPP (K) bila perpetual. Pelunasan piutang = Kas/Bank dan Potongan Penjualan (dan PPN Keluaran bila potongan mengurangi PPN) (D) / Piutang (K); denda yang diterima = Pendapatan Denda (K). Pembelian kredit = Persediaan (perpetual) atau Pembelian (periodik) dan PPN Masukan (D) / Utang (K). Retur pembelian = Utang (D) / Persediaan atau Retur Pembelian, dan PPN Masukan (K). Pelunasan utang = Utang (D) / Kas/Bank, Potongan Pembelian (atau Persediaan bila perpetual dan tidak ada akun potongan), PPN Masukan bila potongan mengurangi PPN (K); denda yang dibayar = Beban Denda (D).
6. Kode akun di kunci jurnal: bila dokumen punya DAFTAR AKUN sendiri, pakai kode akun DOKUMEN (sama dengan "doc_accounts"; SETIAP kode yang dipakai di "lines" kunci, "opening", atau "assets" WAJIB ada di "doc_accounts" dengan nama akunnya, jangan memakai kode yang tidak ada di daftar akun dokumen; bila dokumen menyebut akun yang tidak tercantum di daftar akunnya, tambahkan ke "doc_accounts" dengan kode baru yang tidak bentrok), lalu isi "account_map" dengan pasangan {from: kode dokumen, to: kode akun yang artinya sama di DAFTAR AKUN tujuan} untuk setiap akun dokumen yang dipakai di kunci atau neraca saldo ("to" kosong bila tidak ada padanan atau daftar tujuan kosong). Bila dokumen tidak punya daftar akun, pakai DAFTAR AKUN tujuan (kode persis, akun detail) dan kosongkan "account_map".
7. "tx_date" = tanggal dokumen; bila tahunnya berbeda dari tahun buku tujuan, ganti tahunnya menjadi ${year} (tanggal dan bulan tetap). Urutkan soal sesuai tanggal.
8. Soal pilihan ganda atau isian di dokumen disalin sebagai "choice" atau "short". Bila kunci tertulis, pakai kunci itu; bila tidak ada, buat kunci yang benar.
9. Daftar akun dokumen: salin SEMUA akun detail ke "doc_accounts" dengan kode berformat seperti 1-1110 (angka pertama, tanda hubung, sisa angka), nama akun persis, "kind" (asset, liability, equity, revenue, cost_of_sales, expense, other_income, other_expense) dan "normal" (saldo normal). Akun kontra: akumulasi penyusutan dan cadangan kerugian piutang = asset normal credit; potongan dan retur penjualan = revenue normal debit; potongan dan retur pembelian = cost_of_sales normal credit; prive = equity normal debit. Bila kode di daftar akun ganda atau salah ketik, pakai kode dari neraca saldo agar setiap kode unik. Kosongkan bila dokumen tidak memuat daftar akun.
10. Neraca saldo / saldo awal: bila dokumen memuat neraca saldo atau daftar saldo awal, isi "opening": "date" = tanggal neraca saldo itu (YYYY-MM-DD, tahun diganti ${year}), "label" = judulnya (misalnya "Neraca saldo per 1 Desember"), "lines" = setiap akun yang bersaldo, dengan kode akun DOKUMEN yang ada di "doc_accounts" (bila kode di neraca saldo berbeda format atau berbeda nomor dari daftar akun, cocokkan dengan nama akunnya; bila akunnya belum ada, tambahkan ke "doc_accounts"), debit atau kredit sesuai kolomnya (yang lain 0, angka bulat tanpa titik), dan "account_name" = nama akun persis seperti tertulis. Salin SEMUA baris berurutan dari atas sampai bawah, termasuk akun pengurang di kolom kredit (akumulasi penyusutan, cadangan kerugian piutang) dan prive/beban di kolom debit; jangan melewatkan baris dan jangan menggabungkan dua akun. Baca setiap angka digit demi digit (perhatikan jumlah nol). "total_debit" dan "total_credit" = angka baris JUMLAH/TOTAL yang tercetak di naskah (0 bila tidak ada). Sebelum menjawab, jumlahkan sendiri kolom debit dan kredit yang kamu salin; bila tidak sama dengan baris jumlah di naskah, baca ulang neraca saldo dan betulkan angka atau baris yang terlewat. Neraca saldo awal BUKAN soal. Kosongkan bila tidak ada.
11. "company_name" = nama perusahaan di dokumen (misalnya "PT Maju Jaya"), atau kosong.
12. Daftar saldo piutang / utang: bila dokumen memuat daftar pelanggan (debitur) atau daftar saldo piutang per nama, isi "contacts" dengan kind "customer"; daftar pemasok (kreditur) atau saldo utang per nama dengan kind "supplier". "code" = kode di dokumen (atau kosong), "name" = nama, "amount" = saldonya (0 bila hanya daftar nama). Kosongkan bila tidak ada.
13. Daftar aktiva tetap: bila dokumen memuat daftar aset tetap, isi "assets": "code", "name", "acquired_on" (tanggal perolehan YYYY-MM-DD, tahun ASLI dari dokumen, jangan diganti), "cost" (harga perolehan), "residual" (nilai residu, 0 bila tidak ada), "life_years" (umur ekonomis), "method" (straight_line = garis lurus, declining = saldo menurun, sum_years = jumlah angka tahun), dan kode akun DOKUMEN untuk akun aset, akumulasi penyusutan, dan beban penyusutannya ("asset_account", "accum_account", "expense_account"). Kosongkan bila tidak ada.
14. Persediaan awal: bila dokumen memuat kartu persediaan, daftar persediaan barang, atau rincian saldo awal persediaan per barang, isi "stock": "code" (kode barang di dokumen atau kosong), "name" (nama barang), "unit" (satuan), "method" ("fifo" atau "average" sesuai metode penilaian di ketentuan), "qty" (jumlah unit saldo awal) dan "unit_cost" (harga pokok per unit saldo awal). Kosongkan bila tidak ada.
Bagian daftar piutang, daftar utang, persediaan awal, dan aktiva tetap WAJIB diisi bila dokumen memuatnya, walaupun tampil sebagai tabel atau lampiran.`
      : `${accountText}\n\nSalin SEMUA soal yang ada di ${where} berikut apa adanya (jangan mengarang soal baru, jangan menghilangkan nominal). Tentukan jenis tiap soal. Bila kunci jawaban tertulis, pakai kunci itu; bila tidak ada, buat kunci yang benar. Bagian petunjuk dan ketentuan bukan soal; ringkas di "instructions". Maksimal 40 soal.`
    const noted = transaction ? `${note}\n\n${DOCUMENT_RULES}` : note
    const head = context ? `${noted}\n\nKONTEKS DARI BAGIAN AWAL DOKUMEN YANG SAMA (ketentuan dan informasi; pakai untuk kunci, JANGAN dijadikan soal lagi):\n${context}` : noted
    if (pages.length) {
      if (pages.length > 10 || pages.some(i => typeof i?.data !== 'string' || typeof i?.mime !== 'string' || !/^image\/(png|jpe?g|webp)$/.test(i.mime))) return json({ error: 'bad_request' }, 400)
      if (pages.reduce((n, i) => n + (i.data as string).length, 0) > 20_000_000) return json({ error: 'too_large' }, 413)
      parts = [{ text: head }, ...pages.map(i => ({ inline_data: { mime_type: i.mime as string, data: i.data as string } }))]
    } else if (image && typeof image.data === 'string' && typeof image.mime === 'string' && /^image\/(png|jpe?g|webp|heic|heif)$/.test(image.mime)) {
      if (image.data.length > 7_000_000) return json({ error: 'too_large' }, 413)
      parts = [{ text: head }, { inline_data: { mime_type: image.mime, data: image.data } }]
    } else if (doc) parts = [{ text: `${head}\n\nISI DOKUMEN:\n${doc}` }]
    else return json({ error: 'bad_request' }, 400)
  } else if (body.mode === 'receipt') {
    const images = (Array.isArray(body.images) ? body.images : []) as { mime?: unknown; data?: unknown }[]
    if (!images.length || images.length > 10) return json({ error: 'bad_request' }, 400)
    if (images.some(i => typeof i?.data !== 'string' || typeof i?.mime !== 'string' || !/^image\/(png|jpe?g|webp)$/.test(i.mime))) return json({ error: 'bad_request' }, 400)
    if (images.reduce((n, i) => n + (i.data as string).length, 0) > 20_000_000) return json({ error: 'too_large' }, 413)
    parts = [{ text: `${accountText}\n\nBerikut ${images.length} foto bukti transaksi (nota, faktur, kuitansi, bukti kas keluar/masuk, memo, atau nota debit/kredit), berurutan dengan indeks 0 sampai ${images.length - 1}.
Satu foto/halaman bisa berisi LEBIH DARI SATU nota (misalnya 2 nota hasil scan dalam satu halaman). Kenali setiap nota secara terpisah dari batas kertasnya, kop/nomor nota, dan tanggal transaksinya; dua blok dengan tanggal atau nomor berbeda adalah dua nota. Untuk SETIAP nota buat SATU soal jenis "case" (jurnal) dengan "image_index" = indeks foto tempat nota itu berada dan "box_2d" = kotak pembatas nota itu saja dalam format [ymin, xmin, ymax, xmax] berskala 0-1000 terhadap ukuran foto (seluruh foto = [0,0,1000,1000] bila hanya satu nota). Urutkan soal menurut tanggal transaksi. Jenis perusahaan disimpulkan dari isi nota dan daftar akun; perusahaan pemilik buku adalah pihak yang menerima/menerbitkan nota sesuai konteks (pembeli bila nota dari pemasok, penjual bila faktur ke pelanggan).
Aturan soal nota:
- "prompt": sebut jenis dokumen, nomor, tanggal, dan pihak lawan, lalu perintah mencatat jurnal, misalnya "Perhatikan Faktur No. F-102 tanggal 5 Januari dari Toko Maju pada gambar. Catatlah jurnal transaksi tersebut." JANGAN menulis nominal di teks soal: murid harus membaca nominal dari gambar. Bila ada informasi penting yang tidak tertulis di nota (misalnya syarat pembayaran), tambahkan satu kalimat keterangan.
- "tx_date" = tanggal pada nota, disesuaikan ke tahun buku bila tahun tidak terbaca. "lines" = kunci jurnal yang benar dari nominal di nota (perhatikan diskon, PPN, ongkos kirim, uang muka, tunai/kredit). Debit = kredit.
- Bila sebuah foto tidak terbaca atau bukan bukti transaksi, lewati foto itu.
- "title" dan "instructions" ditulis untuk latihan membaca bukti transaksi.` }, ...images.map(i => ({ inline_data: { mime_type: i.mime as string, data: i.data as string } }))]
  } else return json({ error: 'bad_request' }, 400)

  const now = Date.now()
  const mine = (usage.get(user.id) ?? []).filter(t => now - t < 86400_000)
  all = all.filter(t => now - t < 86400_000)
  if (mine.filter(t => now - t < 3600_000).length >= perHour || mine.length >= perDay || all.length >= allPerDay) return json({ error: 'busy' }, 429)
  usage.set(user.id, [...mine, now]); all.push(now)

  const lite = 'gemini-3.5-flash-lite', flash = 'gemini-3.6-flash'
  const geminiPair: [string, string] = config.brain === 'hemat' ? [lite, flash] : config.brain === 'pintar' ? [flash, lite]
    : [Deno.env.get('GEMINI_SOAL_MODEL') || flash, Deno.env.get('GEMINI_SOAL_MODEL_BACKUP') || lite]
  // Nota foto: hanya Gemini (letak nota di gambar). Selain itu penyedia pilihan owner, dengan Gemini sebagai cadangan.
  const attempts = plan(body.mode === 'receipt' ? { ...config, provider: 'gemini' } : config, keys, geminiPair)
  if (!attempts.length) return json({ error: 'not_configured' }, 503)
  // AI kadang penuh (503) atau lambat. Coba ulang dengan jeda, gantian model utama dan cadangan,
  // tapi berhenti sebelum batas waktu fungsi (sekitar 150 detik) agar guru tetap mendapat pesan yang jelas.
  const deadline = now + 135_000
  const refused = new Set<string>()
  let last = { status: 0, text: '', message: '' as string | undefined }
  for (const [i, route] of attempts.entries()) {
    if (refused.has(route.provider)) continue
    const left = deadline - Date.now()
    if (left < 15_000) break
    if (i > 0 && (last.status === 503 || last.status === 500 || last.status === 0)) await new Promise(r => setTimeout(r, Math.min(3000 * i, left - 12_000)))
    const label = `${route.provider} ${route.model}`
    // Model utama yang lambat (misalnya gemini-3.6-flash saat penuh) tidak boleh menghabiskan seluruh waktu:
    // sisakan sekitar 50 detik untuk model cadangan berikutnya agar guru tetap mendapat hasil.
    const next = attempts.slice(i + 1).find(r => !refused.has(r.provider) && (r.provider !== route.provider || r.model !== route.model))
    const room = deadline - Date.now()
    const timeoutMs = next && room - 50_000 >= 30_000 ? Math.min(room - 50_000, 85_000) : room
    try { last = await ask(route, { system: rules, parts, schema, maxTokens: body.mode === 'extract' ? 32768 : 16384, timeoutMs }, config.brain) }
    catch (error) { console.error(label, 'gagal/timeout', String(error)); last = { status: 0, text: '', message: String(error) }; continue }
    if (last.status !== 200) console.error(label, last.status, last.message)
    if (last.status === 200 && last.text) {
      try {
        const parsed = JSON.parse(last.text)
        if (Array.isArray(parsed?.items)) return json({ items: parsed.items.slice(0, 40).map((item: Record<string, unknown>) => {
            // Nota hanya dikembalikan bila guru meminta soal Mode Transaksi; impor dan soal otomatis biasa tetap soal jurnal.
            if (transaction || !item || typeof item !== 'object') return item
            const { document: _unused, ...rest } = item
            return rest
          }), title: clean(parsed.title, 160), instructions: typeof parsed.instructions === 'string' ? parsed.instructions.trim().slice(0, 4000) : '', company_type: clean(parsed.company_type, 60),
          company_name: clean(parsed.company_name, 100),
          inventory_system: parsed.inventory_system === 'perpetual' || parsed.inventory_system === 'periodic' ? parsed.inventory_system : '',
          tax_code: ['PPN', 'PPN-DPP', 'PPN-SEPULUH', 'BEBAS'].includes(parsed.tax_code) ? parsed.tax_code : '',
          doc_accounts: Array.isArray(parsed.doc_accounts) ? parsed.doc_accounts.slice(0, 300) : [],
          opening: parsed.opening && typeof parsed.opening === 'object' && Array.isArray(parsed.opening.lines) ? { date: clean(parsed.opening.date, 10), label: clean(parsed.opening.label, 120), lines: parsed.opening.lines.slice(0, 300), total_debit: Number(parsed.opening.total_debit) || 0, total_credit: Number(parsed.opening.total_credit) || 0 } : null,
          account_map: Array.isArray(parsed.account_map) ? parsed.account_map.slice(0, 300) : [],
          contacts: Array.isArray(parsed.contacts) ? parsed.contacts.slice(0, 200) : [],
          assets: Array.isArray(parsed.assets) ? parsed.assets.slice(0, 100) : [],
          stock: Array.isArray(parsed.stock) ? parsed.stock.slice(0, 200) : [] })
      } catch { console.error('json', label, last.text.slice(0, 200)) }
      continue
    }
    // Kunci salah atau permintaan ditolak penyedia ini: lewati penyedia ini, lanjut ke cadangan.
    if (last.status === 401 || last.status === 403 || last.status === 400 || last.status === 404) refused.add(route.provider)
  }
  console.error('AI akhir', last.status, last.message)
  if (last.status === 429) return json({ error: 'busy' }, 429)
  if (last.status === 401 || last.status === 403) return json({ error: 'not_configured' }, 503)
  // AI penuh atau terlalu lama: percobaan ini tidak dihitung ke batas pemakaian guru, dan peramban mencoba lagi sendiri.
  usage.set(user.id, (usage.get(user.id) ?? []).filter(t => t !== now)); const k = all.lastIndexOf(now); if (k >= 0) all.splice(k, 1)
  if (last.status === 503 || last.status === 500 || last.status === 0) return json({ error: 'overloaded' }, 503)
  return json({ error: 'upstream' }, 502)
})
