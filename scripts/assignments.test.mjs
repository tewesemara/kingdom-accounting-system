import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Education Edition: tugas, penilaian otomatis, kunci jawaban, dan isolasi akses.
const db = new PGlite()
const names = ['school','teacher','ani','budi','other']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-9000-' + String(i+1).padStart(12,'0')]))
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(name) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name]])
}
const line = (account_code, debit, credit = '0') => ({ account_code, debit, credit })
const caseItem = (prompt, tx_date, lines, points = '10') => ({ kind: 'case', prompt, tx_date, points, answer: { lines } })
let classroom, aniCompany, assignment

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
    [users[name],JSON.stringify({ display_name:name, edition:'education' }),name+'@example.test'])
  await acting('school')
  await db.query("select kas_company('SMK','service','education')")
  const school = await scalar('select id from schools limit 1')
  classroom = await scalar("select kas_class($1,$2,'XI AK 1')",[school,users.teacher])
  await acting('teacher')
  aniCompany = await scalar("select kas_enroll($1,$2,'Jasa Ani','service',2026)",[classroom,users.ani])
  await db.query("select kas_enroll($1,$2,'Jasa Budi','service',2026)",[classroom,users.budi])
})
after(async () => db.close())

test('teacher creates, validates and publishes an assignment; keys stay hidden', async () => {
  await acting('teacher')
  const items = [
    caseItem('Setor modal tunai 10.000.000','2026-01-02',[line('1-1100','10000000'),line('3-1000','0','10000000')]),
    caseItem('Pendapatan jasa tunai 2.000.000','2026-01-05',[line('1-1100','2000000'),line('4-1000','0','2000000')]),
    caseItem('Bayar sewa 1.000.000','2026-01-10',[line('6-1100','1000000'),line('1-1100','0','1000000')]),
    { kind:'choice', prompt:'Kas termasuk kelompok?', options:['Aset','Kewajiban','Ekuitas'], points:'5', answer:{ choice:0 } },
    { kind:'short', prompt:'Persamaan dasar akuntansi', points:'5', answer:{ accepted:['Aset = Kewajiban + Ekuitas','Harta = Utang + Modal'] } },
  ]
  const unbalanced = [caseItem('x','2026-01-02',[line('1-1100','5'),line('3-1000','0','4')])]
  await assert.rejects(db.query("select kas_assignment_save(null,$1,'Salah','',null,0,$2)",[classroom,JSON.stringify(unbalanced)]),/invalid_item/)
  assignment = await scalar("select kas_assignment_save(null,$1,'Siklus jasa','Jurnal transaksi',null,10,$2)",[classroom,JSON.stringify(items)])
  await acting('ani')
  assert.equal(await scalar('select count(*)::int from assignments'),0)
  await assert.rejects(db.query("select kas_answer_save($1,'{}')",[assignment]),/not_allowed/)
  await acting('teacher')
  await db.query("select kas_assignment_status($1,'published')",[assignment])
  await assert.rejects(db.query("select kas_assignment_save($1,null,'x','',null,0,$2)",[assignment,JSON.stringify(items)]),/assignment_locked/)
  await acting('ani')
  assert.equal(await scalar('select count(*)::int from assignment_items where assignment_id=$1',[assignment]),5)
  assert.equal(await scalar('select count(*)::int from assignment_keys'),0)
  await acting('other')
  assert.equal(await scalar('select count(*)::int from assignments'),0)
})

test('student submission posts journals and is graded per line plus final check', async () => {
  await acting('budi')
  await db.query('select kas_answer_save($1,$2)',[assignment,JSON.stringify({ 1:{ lines:[line('1-1100','1')] } })])
  await assert.rejects(db.query('select kas_answer_submit($1,$2)',[assignment,
    JSON.stringify({ 1:{ lines:[line('1-1100','1'),line('3-1000','0','2')] } })]),/invalid_answer/)
  await acting('ani')
  assert.equal(await scalar('select count(*)::int from submissions'),0)
  await db.query('select kas_answer_submit($1,$2)',[assignment,JSON.stringify({
    1:{ lines:[line('1-1100','10000000.00'),line('3-1000','0','10000000')] },
    2:{ lines:[line('1-1100','2000000'),line('4-1000','0','2000000')] },
    3:{ lines:[line('6-1200','1000000'),line('1-1100','0','1000000')] },
    4:{ choice:0 },
    5:{ text:'  harta =  utang + MODAL ' },
  })])
  const [submission] = await rows('select auto_score::text,max_score::text,final_earned::text from submissions')
  assert.deepEqual(submission,{ auto_score:'41.00', max_score:'50.00', final_earned:'6.00' })
  const earned = await rows('select item_no,earned::text,correct from submission_items order by item_no')
  assert.deepEqual(earned.map(r => r.earned),['10.00','10.00','5.00','5.00','5.00'])
  assert.equal(await scalar('select count(*)::int from journal_entries where company_id=$1',[aniCompany]),3)
  assert.equal(await scalar("select net from kas_trial($1,'2026-12-31') where code='1-1100'",[aniCompany]),'11000000.00')
  await assert.rejects(db.query("select kas_answer_save($1,'{}')",[assignment]),/already_submitted/)
})

test('key after submit: only students who submitted see the key, before the teacher closes', async () => {
  await acting('ani')
  assert.equal(await scalar('select count(*)::int from assignment_keys where assignment_id=$1',[assignment]),0)
  await assert.rejects(db.query('select kas_assignment_key_after($1,true)',[assignment]),/not_allowed/)
  await acting('teacher')
  await db.query('select kas_assignment_key_after($1,true)',[assignment])
  await acting('ani')
  assert.equal(await scalar('select count(*)::int from assignment_keys where assignment_id=$1',[assignment]),5)
  await acting('budi')
  assert.equal(await scalar('select count(*)::int from assignment_keys where assignment_id=$1',[assignment]),0)
  await acting('other')
  assert.equal(await scalar('select count(*)::int from assignment_keys'),0)
  await acting('teacher')
  await db.query('select kas_assignment_key_after($1,false)',[assignment])
  await acting('ani')
  assert.equal(await scalar('select count(*)::int from assignment_keys where assignment_id=$1',[assignment]),0)
})

test('teacher reviews results, overrides a grade, and closing reveals the key', async () => {
  await acting('teacher')
  const results = await rows('select display_name,status,final_grade::text from kas_assignment_results($1)',[assignment])
  assert.deepEqual(results,[{ display_name:'ani', status:'submitted', final_grade:'82.00' },{ display_name:'budi', status:'draft', final_grade:null }])
  await db.query("select kas_assignment_grade($1,$2,85,'Akun beban keliru')",[assignment,users.ani])
  assert.equal(await scalar('select final_grade::text from kas_assignment_results($1) where student_id=$2',[assignment,users.ani]),'85.00')
  await assert.rejects(db.query('select kas_assignment_grade($1,$2,90,null)',[assignment,users.budi]),/not_submitted/)
  await acting('ani')
  await assert.rejects(db.query('select * from kas_assignment_results($1)',[assignment]),/not_allowed/)
  await assert.rejects(db.query('select kas_assignment_grade($1,$2,100,null)',[assignment,users.ani]),/not_allowed/)
  await assert.rejects(db.query('delete from submissions'),/permission denied/)
  await acting('teacher')
  await db.query("select kas_assignment_status($1,'closed')",[assignment])
  await acting('ani')
  assert.equal(await scalar('select count(*)::int from assignment_keys where assignment_id=$1',[assignment]),5)
  await acting('other')
  assert.equal(await scalar('select count(*)::int from assignment_keys'),0)
  await acting('school')
  assert.equal(await scalar('select count(*)::int from kas_assignment_results($1)',[assignment]),2)
})

test('soal boleh membawa gambar nota (path bucket soal-nota) dan path tidak sah ditolak', async () => {
  await acting('teacher')
  const path = '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.jpg'
  const item = { ...caseItem('Nota pembelian perlengkapan', '2026-01-05', [line('1-1400', '500000'), line('1-1100', '0', '500000')]), image: path }
  const id = await scalar("select kas_assignment_save(null,$1,'Nota','',null,0,$2)", [classroom, JSON.stringify([item])])
  assert.equal(await scalar('select image_path from assignment_items where assignment_id=$1', [id]), path)
  await assert.rejects(db.query("select kas_assignment_save(null,$1,'Nota','',null,0,$2)", [classroom, JSON.stringify([{ ...item, image: '../rahasia.jpg' }])]), /invalid_item/)
})
