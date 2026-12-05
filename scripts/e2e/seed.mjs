// Mengisi Supabase LOKAL (bukan produksi) dengan data uji: guru, dua siswa, kelas, paket UKK jasa, jawaban, dan jurnal.
import { createClient } from '@supabase/supabase-js'
import { writeFileSync } from 'node:fs'
import { ukkJasa } from '../../src/ukk.ts'

const url = process.env.API_URL, anon = process.env.ANON_KEY, service = process.env.SERVICE_ROLE_KEY
export const PASSWORD = 'Kas-uji-lokal-2026'
const admin = createClient(url, service, { auth: { persistSession: false } })
const people = [['guru@kas.test', 'Bu Guru Uji'], ['siswa1@kas.test', 'Ani Siswa'], ['siswa2@kas.test', 'Budi Siswa']]
for (const [email, name] of people) {
  const { error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true, user_metadata: { display_name: name } })
  if (error && !/already/.test(error.message)) throw error
}
async function as(email) {
  const client = createClient(url, anon, { auth: { persistSession: false } })
  const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD })
  if (error) throw error
  return client
}
const ok = ({ data, error }) => { if (error) throw new Error(error.message + ' ' + (error.details ?? '')); return data }

const guru = await as('guru@kas.test')
const company = ok(await guru.rpc('kas_company_file', { company_name: 'UD Uji Coba', account_template: 'service', fiscal_year: 2026, school_org: null,
  school_name: 'SMK Uji Coba', company_address: 'Jl. Pendidikan 1', company_phone: '', company_email: '', company_tax_id: '' }))
const school = ok(await guru.from('schools').select('id').limit(1))[0].id
const classroom = ok(await guru.rpc('kas_class_by_email', { school, teacher_email: '', class_name: 'XII AKL 1' }))
const enrolled = ok(await guru.rpc('kas_enroll_many', { classroom, emails: ['siswa1@kas.test', 'siswa2@kas.test'], account_template: 'service', fiscal_year: 2026 }))
console.log('pendaftaran', JSON.stringify(enrolled))

const pkg = ukkJasa(2026)
const assignment = ok(await guru.rpc('kas_assignment_save', { target: null, classroom, assignment_title: pkg.title, body: pkg.instructions,
  due: null, final_check: pkg.final_points, items: pkg.items }))
ok(await guru.rpc('kas_assignment_status', { target: assignment, new_status: 'published' }))

const answer = (item, full) => item.kind === 'case' ? { lines: full ? item.answer.lines : item.answer.lines.slice(0, 1).concat([{ ...item.answer.lines[1] }]) }
  : item.kind === 'choice' ? (item.answer.choices ? { choices: item.answer.choices } : { choice: item.answer.choice }) : { text: item.answer.accepted[0] }
for (const [email, count] of [['siswa1@kas.test', pkg.items.length], ['siswa2@kas.test', 6]]) {
  const s = await as(email)
  const map = Object.fromEntries(pkg.items.slice(0, count).map((item, i) => [String(i + 1), answer(item, true)]))
  ok(await s.rpc('kas_answer_submit', { target: assignment, answer_map: map }))
}

// Jurnal guru di perusahaan contoh, untuk laporan: saldo awal, transaksi, penyesuaian.
const post = async (day, kind, lines) => ok(await guru.rpc('kas_post_entry', { target: company, request_id: crypto.randomUUID(), booked_on: day,
  description: kind === 'adjusting' ? 'Penyesuaian' : 'Transaksi ' + day, items: lines.map(([account_code, debit, credit]) => ({ account_code, debit, credit })), entry_kind: kind }))
await post('2026-01-01', 'opening', [['1-1100', '40000000', '0'], ['1-2100', '10000000', '0'], ['3-1000', '0', '50000000']])
await post('2026-01-05', 'general', [['1-1100', '6500000', '0'], ['1-1300', '1500000', '0'], ['4-1000', '0', '8000000']])
await post('2026-01-10', 'general', [['1-1400', '1200000', '0'], ['1-1100', '0', '1200000']])
await post('2026-01-25', 'general', [['6-1000', '2500000', '0'], ['1-1100', '0', '2500000']])
await post('2026-01-31', 'adjusting', [['6-1300', '700000', '0'], ['1-1400', '0', '700000']])
await post('2026-01-31', 'adjusting', [['6-1400', '200000', '0'], ['1-2110', '0', '200000']])

writeFileSync('e2e-ids.json', JSON.stringify({ company, classroom, assignment, title: pkg.title }, null, 2))
console.log('Data uji siap')
