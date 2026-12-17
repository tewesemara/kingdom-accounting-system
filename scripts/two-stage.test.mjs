import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Tugas dua tahap: murid mengumpulkan jurnal dulu (masuk buku besar), lalu menyusun neraca saldo dan laporan.
const db = new PGlite()
const names = ['school','teacher','ani','budi','cici']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-9000-' + String(i+1).padStart(12,'0')]))
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(name) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name]])
}
const line = (account_code, debit, credit = '0') => ({ account_code, debit, credit })
const caseItem = (prompt, tx_date, lines, points = '10') => ({ kind: 'case', prompt, tx_date, points, answer: { lines } })
const period = { source: 'student', from: '2026-01-01', to: '2026-12-31' }
const reportItem = (type, report = period, points = '20') => ({ kind: 'report', prompt: 'Susun ' + type, points, report: { type, ...report } })
const journals = [
  caseItem('Setor modal tunai 10.000.000','2026-01-02',[line('1-1100','10000000'),line('3-1000','0','10000000')]),
  caseItem('Pendapatan jasa tunai 2.000.000','2026-01-05',[line('1-1100','2000000'),line('4-1000','0','2000000')]),
  caseItem('Bayar sewa 1.000.000','2026-01-10',[line('6-1100','1000000'),line('1-1100','0','1000000')]),
]
const journalAnswers = () => Object.fromEntries(journals.map((j, i) => [i + 1, { lines: j.answer.lines }]))
const postedLines = async (student) => scalar(`select count(*)::int from journal_lines l join journal_entries e on e.id=l.entry_id
  join submissions s on s.practice_company=e.company_id where s.assignment_id=$1 and s.student_id=$2`,[assignment,users[student]])
let classroom, assignment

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
  classroom = await scalar("select kas_class($1,$2,'XI AK 1')",[school,users.teacher])
  await acting('teacher')
  for (const name of ['ani','budi','cici']) await db.query("select kas_enroll($1,$2,$3,'service',2026)",[classroom,users[name],'Jasa '+name])
})
after(async () => db.close())

test('trial balance questions: only from the student books, never with a given trial', async () => {
  await acting('teacher')
  const bad = [reportItem('trial', { source: 'key', trial: [line('1-1100','5'),line('3-1000','0','5')] })]
  for (const item of bad) await assert.rejects(db.query("select kas_assignment_save(null,$1,'x','',null,0,$2)",[classroom,JSON.stringify([item])]),/invalid_item/)
  assignment = await scalar("select kas_assignment_save(null,$1,'Dua tahap','',null,0,$2)",[classroom,JSON.stringify([
    ...journals, reportItem('trial', { ...period, show_trial: true }), reportItem('income')])])
  const saved = await rows("select report from assignment_items where assignment_id=$1 and kind='report' order by item_no",[assignment])
  assert.equal(saved[0].report.type, 'trial')
  assert.equal(saved[0].report.show_trial, false)
  await db.query("select kas_assignment_status($1,'published')",[assignment])
})

test('stage 1 posts the journals to the student ledger and locks them', async () => {
  await acting('ani')
  await assert.rejects(db.query('select kas_journal_submit($1,$2)',[assignment,JSON.stringify({ ...journalAnswers(), 2: { lines: [line('1-1100','5')] } })]),/invalid_answer/)
  await db.query('select kas_journal_submit($1,$2)',[assignment,JSON.stringify(journalAnswers())])
  const sub = (await rows('select status, journal_posted_at, practice_company from submissions where assignment_id=$1 and student_id=$2',[assignment,users.ani]))[0]
  assert.equal(sub.status, 'draft')
  assert.ok(sub.journal_posted_at)
  assert.equal(await postedLines('ani'), 6)
  // Jurnal tidak bisa diubah lagi lewat simpan biasa
  await db.query('select kas_answer_save($1,$2)',[assignment,JSON.stringify({ 1: { lines: [line('1-1100','1')] } })])
  const answers = await scalar('select answers from submissions where assignment_id=$1 and student_id=$2',[assignment,users.ani])
  assert.equal(answers['1'].lines[0].debit, '10000000')
  // Mengulang tahap 1 tidak memposting dua kali
  await db.query('select kas_journal_submit($1,$2)',[assignment,JSON.stringify(journalAnswers())])
  assert.equal(await postedLines('ani'), 6)
})

test('stage 2: trial balance is graded from the posted ledger, final submit does not double post', async () => {
  await acting('ani')
  const answers = { ...journalAnswers(), 1: { lines: [line('1-1100','1')] },
    4: { report: { rows: [
      { section: 'tb_d', account_code: '1-1100', amount: '11000000' },
      { section: 'tb_k', account_code: '3-1000', amount: '10000000' },
      { section: 'tb_k', account_code: '4-1000', amount: '2000000' },
      { section: 'tb_d', account_code: '6-1100', amount: '1000000' }], totals: { total_debit: '12000000', total_credit: '12000000' } } },
    5: { report: { rows: [
      { section: 'revenue', account_code: '4-1000', amount: '2000000' },
      { section: 'expense', account_code: '6-1100', amount: '1000000' }], totals: { net_income: '1000000' } } } }
  await db.query('select kas_answer_submit($1,$2)',[assignment,JSON.stringify(answers)])
  assert.equal(await postedLines('ani'), 6)
  const items = Object.fromEntries((await rows('select item_no, correct, detail from submission_items where assignment_id=$1 and student_id=$2',[assignment,users.ani])).map(r => [r.item_no, r]))
  assert.equal(items[1].correct, true)          // jawaban jurnal tetap yang dikumpulkan di tahap 1
  assert.equal(items[4].correct, true)
  assert.equal(items[5].correct, true)
})

test('a student who never used stage 1 still submits in one go', async () => {
  await acting('budi')
  await db.query('select kas_answer_submit($1,$2)',[assignment,JSON.stringify(journalAnswers())])
  assert.equal(await postedLines('budi'), 6)
  assert.equal(await scalar('select status from submissions where assignment_id=$1 and student_id=$2',[assignment,users.budi]), 'submitted')
})

test('practice mode only locks the journals, nothing is posted', async () => {
  await acting('teacher')
  const practice = await scalar("select kas_assignment_save(null,$1,'Latihan dua tahap','',null,0,$2)",[classroom,JSON.stringify([
    ...journals, reportItem('trial')])])
  await db.query("select kas_assignment_mode($1,'practice',null,false)",[practice])
  await db.query("select kas_assignment_status($1,'published')",[practice])
  await acting('cici')
  await db.query('select kas_journal_submit($1,$2)',[practice,JSON.stringify(journalAnswers())])
  const posted = await scalar(`select count(*)::int from journal_entries e join submissions s on s.practice_company=e.company_id
    where s.assignment_id=$1 and s.student_id=$2 and e.kind <> 'opening'`,[practice,users.cici])
  assert.equal(posted, 0)
  assert.ok(await scalar('select journal_posted_at from submissions where assignment_id=$1 and student_id=$2',[practice,users.cici]))
})

test('stage 1 is refused for an assignment without both journals and reports', async () => {
  await acting('teacher')
  const plain = await scalar("select kas_assignment_save(null,$1,'Jurnal saja','',null,0,$2)",[classroom,JSON.stringify(journals)])
  await db.query("select kas_assignment_status($1,'published')",[plain])
  await acting('ani')
  await assert.rejects(db.query('select kas_journal_submit($1,$2)',[plain,JSON.stringify(journalAnswers())]),/not_allowed/)
})
