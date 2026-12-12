import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Tahap 2 Education: ujian berwaktu, pengumpulan otomatis saat ditutup, dan bank soal.
const db = new PGlite()
const names = ['school','teacher','ani','budi','citra','teacher2','outsider']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-b000-' + String(i+1).padStart(12,'0')]))
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(name) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name]])
}
const line = (account_code, debit, credit = '0') => ({ account_code, debit, credit })
const items = [
  { kind:'case', prompt:'Setor modal', tx_date:'2026-02-02', points:'10', cp_element:'F2', answer:{ lines:[line('1-1100','500'),line('3-1000','0','500')] } },
  { kind:'choice', prompt:'Kas termasuk?', options:['Aset','Utang'], points:'10', cp_element:'F1', answer:{ choice:0 } },
]
let classroom, exam, task, school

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
  // Tes ini tidak menguji persetujuan akun (lihat approval.test.mjs): setiap pengguna boleh membuat sekolah.
  await db.exec("create or replace function kas_private.can_open_school() returns boolean language sql as 'select true'")
  for (const name of names) await db.query('insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,$2,$3,now())',
    [users[name],JSON.stringify({ display_name:name }),name+'@example.test'])
  await acting('school')
  await db.query("select kas_company('SMK','service','education')")
  school = await scalar('select id from schools limit 1')
  classroom = await scalar("select kas_class($1,$2,'XI AK 1')",[school,users.teacher])
  await db.query("select kas_class($1,$2,'XI AK 2')",[school,users.teacher2])
  await acting('teacher')
  await db.query("select * from kas_enroll_many($1,'{ani@example.test,budi@example.test,citra@example.test}','service',2026)",[classroom])
})
after(async () => db.close())

test('exam settings are locked after publishing and need a duration', async () => {
  await acting('teacher')
  exam = await scalar("select kas_assignment_save(null,$1,'Ulangan harian','',null,0,$2)",[classroom,JSON.stringify(items)])
  await assert.rejects(db.query("select kas_assignment_mode($1,'exam',null,true)",[exam]),/invalid_input/)
  await db.query("select kas_assignment_mode($1,'exam',30,true)",[exam])
  assert.deepEqual(await rows('select mode,duration_minutes,shuffle from assignments where id=$1',[exam]),[{ mode:'exam', duration_minutes:30, shuffle:true }])
  await db.query("select kas_assignment_status($1,'published')",[exam])
  await assert.rejects(db.query("select kas_assignment_mode($1,'task',null,false)",[exam]),/assignment_locked/)
  await acting('ani')
  await assert.rejects(db.query("select kas_assignment_mode($1,'task',null,false)",[exam]),/not_allowed/)
})

test('students must start the exam, and answers stop after the time is up', async () => {
  await acting('ani')
  await assert.rejects(db.query("select kas_answer_save($1,'{}')",[exam]),/exam_not_started/)
  const began = await scalar('select kas_exam_start($1)::text',[exam])
  assert.equal(await scalar('select kas_exam_start($1)::text',[exam]),began)
  await db.query('select kas_answer_save($1,$2)',[exam,JSON.stringify({ 2:{ choice:0 } })])
  await acting('budi')
  await db.query('select kas_exam_start($1)',[exam])
  await db.query('select kas_answer_save($1,$2)',[exam,JSON.stringify({ 1:{ lines:[line('1-1100','500'),line('3-1000','0','500')] }, 2:{ choice:1 } })])
  await db.exec('reset role')
  await db.query("update submissions set started_at = now() - interval '40 minutes' where assignment_id=$1 and student_id=$2",[exam,users.budi])
  await acting('budi')
  await assert.rejects(db.query("select kas_answer_save($1,'{}')",[exam]),/time_up/)
  await assert.rejects(db.query("select kas_answer_submit($1,'{}')",[exam]),/time_up/)
  await acting('ani')
  await db.query('select kas_answer_submit($1,$2)',[exam,JSON.stringify({ 1:{ lines:[line('1-1100','500'),line('3-1000','0','500')] }, 2:{ choice:0 } })])
  assert.equal(await scalar('select auto_score::text from submissions'),'20.00')
})

test('closing collects saved drafts automatically and posts their journals', async () => {
  await acting('teacher')
  let results = await rows('select display_name,status,started_at is not null as started from kas_assignment_results($1)',[exam])
  assert.deepEqual(results,[
    { display_name:'ani', status:'submitted', started:true }, { display_name:'budi', status:'draft', started:true },
    { display_name:'citra', status:'not_started', started:false },
  ])
  await db.query("select kas_assignment_status($1,'closed')",[exam])
  results = await rows('select display_name,status,final_grade::text from kas_assignment_results($1)',[exam])
  assert.deepEqual(results.map(r => [r.display_name,r.status,r.final_grade]),[['ani','submitted','100.00'],['budi','submitted','50.00'],['citra','not_started',null]])
  const budiCompany = await scalar('select id from companies where practice_student=$1',[users.budi])
  assert.equal(await scalar('select count(*)::int from journal_entries where company_id=$1',[budiCompany]),1)
  assert.equal(await scalar("select details->>'by' from audit_logs where company_id=$1 and action='assignment_submitted'",[budiCompany]),'teacher')
})

test('closing a plain task also collects saved drafts', async () => {
  await acting('teacher')
  task = await scalar("select kas_assignment_save(null,$1,'PR','',null,0,$2)",[classroom,JSON.stringify(items)])
  await db.query("select kas_assignment_status($1,'published')",[task])
  await acting('citra')
  await db.query('select kas_answer_save($1,$2)',[task,JSON.stringify({ 2:{ choice:0 } })])
  await acting('teacher')
  await db.query("select kas_assignment_status($1,'closed')",[task])
  assert.equal(await scalar('select final_grade::text from kas_assignment_results($1) where student_id=$2',[task,users.citra]),'50.00')
})

test('question bank: owners save and share questions; only educators see shared ones', async () => {
  await acting('teacher')
  await assert.rejects(db.query('select kas_bank_add($1,false)',[JSON.stringify([{ kind:'choice', prompt:'x', options:['a'], points:'5', answer:{ choice:0 } }])]),/invalid_item/)
  assert.equal(await scalar('select kas_bank_add($1,false)',[JSON.stringify(items)]),2)
  const [first] = await rows("select id from question_bank where kind='case'")
  assert.deepEqual(await rows("select cp_element,item->>'tx_date' as tx_date,item->'options' as options from question_bank where id=$1",[first.id]),
    [{ cp_element:'F2', tx_date:'2026-02-02', options:null }])
  await acting('teacher2')
  assert.equal(await scalar('select count(*)::int from question_bank'),0)
  await assert.rejects(db.query('select kas_bank_update($1,true,false)',[first.id]),/not_allowed/)
  await acting('teacher')
  await db.query('select kas_bank_update($1,true,false)',[first.id])
  await acting('teacher2')
  assert.equal(await scalar('select count(*)::int from question_bank'),1)
  await acting('ani')
  assert.equal(await scalar('select count(*)::int from question_bank'),0)
  await assert.rejects(db.query('select kas_bank_add($1,false)',[JSON.stringify(items)]),/not_allowed/)
  await acting('outsider')
  assert.equal(await scalar('select count(*)::int from question_bank'),0)
  await acting('teacher')
  await db.query('select kas_bank_update($1,null,true)',[first.id])
  assert.equal(await scalar('select count(*)::int from question_bank'),1)
})
