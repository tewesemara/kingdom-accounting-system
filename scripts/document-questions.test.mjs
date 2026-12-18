import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// KAS 047: soal Mode Transaksi. Murid menginput bukti; jurnal bukti yang disimpan dinilai terhadap kunci.
const db = new PGlite()
const names = ['school','teacher','ani','budi','cici']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-e000-' + String(i+1).padStart(12,'0')]))
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(name) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name]])
}
let n = 0
const id = () => '55555555-0000-4000-8000-' + String(++n).padStart(12,'0')
const line = (account_code, debit, credit = '0') => ({ account_code, debit, credit })
let classroom, assignment, staged
const book = name => scalar('select id from companies where practice_student=$1',[users[name]])
const nota = { kind: 'sales_invoice', number: 'FJ-001', date: '2026-12-03', party: 'Toko Sinar', lines: [{ description: 'Jasa', qty: 2, price: 500000 }], tax_code: 'PPN' }
// Faktur penjualan kredit 1.000.000 + PPN 12% = 1.120.000
const key = [line('1-1300','1120000'), line('4-1000','0','1000000'), line('2-1500','0','120000')]
const bukti = (extra = {}) => ({ kind: 'case', prompt: 'Faktur penjualan FJ-001 kepada Toko Sinar', points: '10', tx_date: '2026-12-03', entry_kind: 'general',
  document: nota, answer: { lines: key }, ...extra })
async function sale(name, number, withTax = true) {
  const target = await book(name)
  const contact = (await rows("select id from contacts where company_id=$1 and code='P01'",[target]))[0]?.id
    ?? await scalar("select kas_contact_save($1,null,'customer','P01','Toko Sinar')",[target])
  const doc = { kind: 'sales_invoice', date: '2026-12-03', number, contact_id: contact,
    lines: [{ account_code: '4-1000', description: 'Jasa', qty: '2', price: '500000', tax_code: withTax ? 'PPN' : null }] }
  const request = id()
  await db.query('select kas_document_post($1,$2,$3)',[target, request, JSON.stringify(doc)])
  return request
}
const entries = async name => scalar("select count(*)::int from journal_entries where company_id=$1 and kind <> 'opening'",[await book(name)])

before(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key,raw_user_meta_data jsonb,email text,
      email_confirmed_at timestamptz,created_at timestamptz not null default now(),last_sign_in_at timestamptz,banned_until timestamptz);
    create function auth.uid() returns uuid language sql as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    grant usage on schema auth to authenticated, anon;
  `)
  const directory = new URL('../supabase/migrations/', import.meta.url)
  for (const file of (await readdir(directory)).sort()) await db.exec(await readFile(new URL(file,directory),'utf8'))
  await db.exec("create or replace function kas_private.can_open_school() returns boolean language sql as 'select true'")
  for (const name of names) await db.query('insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,$2,$3,now())',
    [users[name],JSON.stringify({ display_name:name, edition:'education' }),name+'@example.test'])
  await acting('school')
  await db.query("select kas_company('SMK','service','education')")
  const school = await scalar('select id from schools limit 1')
  classroom = await scalar("select kas_class($1,$2,'XI AK 3')",[school,users.teacher])
  await acting('teacher')
  for (const name of ['ani','budi','cici']) await db.query("select kas_enroll($1,$2,$3,'trading',2026)",[classroom,users[name],'Dagang '+name])
})
after(async () => db.close())

test('teacher saves a document question; a bad document is refused', async () => {
  await acting('teacher')
  await assert.rejects(db.query("select kas_assignment_save(null,$1,'x','',null,0,$2)",[classroom,JSON.stringify([bukti({ document: { kind: 'gift', number: 'X' } })])]),/invalid_item/)
  assignment = await scalar("select kas_assignment_save(null,$1,'Bukti','',null,0,$2)",[classroom,JSON.stringify([bukti(),
    { kind: 'case', prompt: 'Jurnal biasa: setor modal', points: '10', tx_date: '2026-12-01', entry_kind: 'general', answer: { lines: [line('1-1100','100'), line('3-1000','0','100')] } }])])
  const saved = await rows('select item_no, document from assignment_items where assignment_id=$1 order by item_no',[assignment])
  assert.equal(saved[0].document.number, 'FJ-001')
  assert.equal(saved[1].document, null)
  await db.query("select kas_assignment_work_mode($1,'mixed')",[assignment])
  await db.query("select kas_assignment_status($1,'published')",[assignment])
  // Murid melihat nota di soal
  await acting('ani')
  assert.equal((await rows('select document from assignment_items where assignment_id=$1 and item_no=1',[assignment]))[0].document.party, 'Toko Sinar')
})

test('auto match by number: full marks, the document is not posted twice, journal question still posts', async () => {
  await acting('ani')
  await sale('ani', 'fj-001')
  assert.equal(await entries('ani'), 1)
  await db.query('select kas_answer_submit($1,$2)',[assignment, JSON.stringify({ 2: { lines: [line('1-1100','100'), line('3-1000','0','100')] } })])
  assert.equal(await entries('ani'), 2)
  const items = await rows('select item_no, earned::text, correct from submission_items where assignment_id=$1 and student_id=$2 order by item_no',[assignment,users.ani])
  assert.deepEqual(items.map(i => [i.item_no, i.correct]), [[1, true], [2, true]])
  const answers = await scalar('select answers from submissions where assignment_id=$1 and student_id=$2',[assignment,users.ani])
  assert.equal(answers['1'].number, 'fj-001')
  assert.equal(answers['1'].lines.length, 3)
})

test('picked document wins over the number; a wrong document earns partial marks; foreign documents are ignored', async () => {
  await acting('cici')
  const cici = await sale('cici', 'FJ-001')
  await acting('budi')
  const wrong = await sale('budi', 'FAKTUR-9', false)          // tanpa PPN: hanya baris penjualan yang cocok
  // Bukti milik murid lain tidak bisa dipakai
  await db.query('select kas_answer_save($1,$2)',[assignment, JSON.stringify({ 1: { document_id: cici } })])
  await db.query('select kas_answer_submit($1,$2)',[assignment, JSON.stringify({ 1: { document_id: cici } })])
  let item = (await rows('select earned::text, detail from submission_items where assignment_id=$1 and student_id=$2 and item_no=1',[assignment,users.budi]))[0]
  assert.equal(Number(item.earned), 0)
  // Murid lain: pilih bukti sendiri walau nomornya berbeda
  await acting('cici')
  await db.query('select kas_answer_submit($1,$2)',[assignment, JSON.stringify({ 1: { document_id: cici } })])
  item = (await rows('select correct from submission_items where assignment_id=$1 and student_id=$2 and item_no=1',[assignment,users.cici]))[0]
  assert.equal(item.correct, true)
  // Bukti yang salah isi (tanpa PPN) yang dipilih murid: nilai sebagian (1 dari 3 baris)
  await acting('teacher')
  const again = await scalar("select kas_assignment_save(null,$1,'Bukti lagi','',null,0,$2)",[classroom,JSON.stringify([bukti()])])
  await db.query("select kas_assignment_status($1,'published')",[again])
  await acting('budi')
  await db.query('select kas_answer_submit($1,$2)',[again, JSON.stringify({ 1: { document_id: wrong } })])
  item = (await rows('select earned::text, correct from submission_items where assignment_id=$1 and student_id=$2',[again,users.budi]))[0]
  assert.equal(item.correct, false)
  assert.equal(Number(item.earned), 3.33)
})

test('two-stage: stage 1 locks the document answer without posting it again', async () => {
  await acting('teacher')
  staged = await scalar("select kas_assignment_save(null,$1,'Bukti dua tahap','',null,0,$2)",[classroom,JSON.stringify([
    bukti({ document: { ...nota, number: 'FJ-002' } }),
    { kind: 'report', prompt: 'Neraca saldo', points: '10', answer: {}, report: { type: 'trial', source: 'student', from: '2026-01-01', to: '2026-12-31' } }])])
  await db.query("select kas_assignment_status($1,'published')",[staged])
  await acting('budi')
  const before = await entries('budi')
  await sale('budi', 'FJ-002')
  await db.query('select kas_journal_submit($1,$2)',[staged, JSON.stringify({})])
  assert.equal(await entries('budi'), before + 1)
  const answers = await scalar('select answers from submissions where assignment_id=$1 and student_id=$2',[staged,users.budi])
  assert.equal(answers['1'].number, 'FJ-002')
  // Bukti lain yang disimpan sesudah tahap 1 tidak mengubah jawaban yang sudah terkunci
  await db.query('select kas_answer_submit($1,$2)',[staged, JSON.stringify({ 1: { document_id: id() } })])
  const item = (await rows('select correct from submission_items where assignment_id=$1 and student_id=$2 and item_no=1',[staged,users.budi]))[0]
  assert.equal(item.correct, true)
  assert.equal(await entries('budi'), before + 1)
})

test('no document saved: the question scores zero and nothing breaks', async () => {
  await acting('teacher')
  const third = await scalar("select kas_assignment_save(null,$1,'Bukti kosong','',null,0,$2)",[classroom,JSON.stringify([bukti({ document: { ...nota, number: 'FJ-777' } })])])
  await db.query("select kas_assignment_status($1,'published')",[third])
  await acting('ani')
  await db.query('select kas_answer_submit($1,$2)',[third, JSON.stringify({})])
  const item = (await rows('select earned::text from submission_items where assignment_id=$1 and student_id=$2',[third,users.ani]))[0]
  assert.equal(Number(item.earned), 0)
})
