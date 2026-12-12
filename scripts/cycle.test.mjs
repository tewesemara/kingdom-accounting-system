import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Tahap 3 Education: jurnal penyesuaian dalam soal, kertas kerja, perubahan ekuitas, arus kas, latihan mandiri.
const db = new PGlite()
const names = ['school','teacher','ani','budi']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-c000-' + String(i+1).padStart(12,'0')]))
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(name) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name]])
}
const line = (account_code, debit, credit = '0') => ({ account_code, debit, credit })
const pair = (d, c, amount) => [line(d, amount), line(c, '0', amount)]
const cycle = [
  ['Setor modal', '2026-01-02', pair('1-1100','3-1000','50000000')],
  ['Sewa setahun dibayar di muka', '2026-01-03', pair('1-1500','1-1100','12000000')],
  ['Beli peralatan tunai', '2026-01-04', pair('1-2100','1-1100','18000000')],
  ['Beli perlengkapan kredit', '2026-01-05', pair('1-1400','2-1100','3000000')],
  ['Pendapatan jasa tunai', '2026-01-08', pair('1-1100','4-1000','6500000')],
  ['Pendapatan jasa kredit', '2026-01-12', pair('1-1300','4-1000','4000000')],
  ['Bayar gaji', '2026-01-15', pair('6-1000','1-1100','2500000')],
  ['Bayar utang', '2026-01-18', pair('2-1100','1-1100','1500000')],
  ['Terima piutang', '2026-01-20', pair('1-1100','1-1300','2500000')],
  ['Bayar listrik', '2026-01-25', pair('6-1200','1-1100','850000')],
  ['Prive', '2026-01-28', pair('3-2000','1-1100','1000000')],
].map(([prompt, tx_date, lines]) => ({ kind:'case', prompt, tx_date, points:'4', cp_element:'F2', answer:{ lines } }))
const adjusting = [
  ['Sewa terpakai', pair('6-1100','1-1500','1000000')],
  ['Perlengkapan terpakai', pair('6-1300','1-1400','1800000')],
  ['Penyusutan peralatan', pair('6-1400','1-2110','300000')],
  ['Gaji terutang', pair('6-1000','2-1200','500000')],
].map(([prompt, lines]) => ({ kind:'case', prompt, tx_date:'2026-01-31', points:'5', cp_element:'F2', entry_kind:'adjusting', answer:{ lines } }))
const answersFor = list => Object.fromEntries(list.map((item, i) => [String(i + 1), { lines: item.answer.lines }]))
let classroom, company, practiceTask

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
  const school = await scalar('select id from schools limit 1')
  classroom = await scalar("select kas_class($1,$2,'XII AK 1')",[school,users.teacher])
  await acting('teacher')
  await db.query("select * from kas_enroll_many($1,'{ani@example.test,budi@example.test}','service',2026)",[classroom])
  company = await scalar('select id from companies where practice_student=$1',[users.ani])
})
after(async () => db.close())

test('a full service-company case posts general and adjusting journals', async () => {
  await acting('teacher')
  const bad = [{ ...adjusting[0], entry_kind:'closing' }]
  await assert.rejects(db.query("select kas_assignment_save(null,$1,'x','',null,0,$2)",[classroom,JSON.stringify(bad)]),/invalid_item/)
  const all = [...cycle, ...adjusting]
  const ukk = await scalar("select kas_assignment_save(null,$1,'Simulasi UKK jasa','',null,12,$2)",[classroom,JSON.stringify(all)])
  assert.equal(await scalar("select count(*)::int from assignment_items where assignment_id=$1 and entry_kind='adjusting'",[ukk]),4)
  await db.query("select kas_assignment_status($1,'published')",[ukk])
  await acting('ani')
  await db.query('select kas_answer_submit($1,$2)',[ukk,JSON.stringify(answersFor(all))])
  assert.equal(await scalar('select (auto_score/max_score*100)::int from submissions'),100)
  assert.deepEqual(await rows('select kind,count(*)::int as n from journal_entries where company_id=$1 group by kind order by kind',[company]),
    [{ kind:'adjusting', n:4 },{ kind:'general', n:11 }])
})

test('worksheet separates the unadjusted trial balance from adjustments', async () => {
  await acting('ani')
  const sheet = Object.fromEntries((await rows("select code,unadjusted,adj_debit,adj_credit from kas_worksheet($1,'2026-01-31','2026-01-01')",[company]))
    .map(r => [r.code, [r.unadjusted, r.adj_debit, r.adj_credit]]))
  assert.deepEqual(sheet['1-1100'],['23150000.00','0.00','0.00'])
  assert.deepEqual(sheet['1-1400'],['3000000.00','0.00','1800000.00'])
  assert.deepEqual(sheet['6-1000'],['2500000.00','500000.00','0.00'])
  assert.deepEqual(sheet['2-1200'],['0.00','0.00','500000.00'])
  const totals = await rows("select sum(unadjusted::numeric)::text as base, sum(adj_debit::numeric)::text as d, sum(adj_credit::numeric)::text as c from kas_worksheet($1,'2026-01-31',null)",[company])
  assert.deepEqual(totals,[{ base:'0.00', d:'3600000.00', c:'3600000.00' }])
})

test('equity statement data and direct cash flow', async () => {
  await acting('ani')
  const lines = await rows("select code,kind,movement from kas_period_lines($1,'2026-01-01','2026-01-31') where movement::numeric<>0",[company])
  const net = code => Number(lines.find(r => r.code === code).movement)
  const income = -lines.filter(r => ['revenue','other_income','expense','cost_of_sales','other_expense'].includes(r.kind)).reduce((s,r) => s + Number(r.movement),0)
  assert.equal(income,3550000)
  assert.equal(-net('3-1000') + income - net('3-2000'),52550000)
  const flow = Object.fromEntries((await rows("select code,amount from kas_cash_flow($1,'2026-01-01','2026-01-31')",[company])).map(r => [r.code, Number(r.amount)]))
  assert.deepEqual(flow,{ '1-1300':2500000, '1-1500':-12000000, '1-2100':-18000000, '2-1100':-1500000, '3-1000':50000000, '3-2000':-1000000,
    '4-1000':6500000, '6-1000':-2500000, '6-1200':-850000 })
  assert.equal(Object.values(flow).reduce((s,v) => s + v,0),23150000)
})

test('self-practice shows the key right after submitting, posts nothing and can be retried', async () => {
  await acting('teacher')
  practiceTask = await scalar("select kas_assignment_save(null,$1,'Latihan jurnal','',null,0,$2)",[classroom,JSON.stringify(cycle.slice(0,2))])
  await db.query("select kas_assignment_mode($1,'practice',null,false)",[practiceTask])
  await db.query("select kas_assignment_status($1,'published')",[practiceTask])
  const before = await scalar('select count(*)::int from journal_entries where company_id=$1',[company])
  await acting('ani')
  assert.equal(await scalar('select count(*)::int from assignment_keys where assignment_id=$1',[practiceTask]),0)
  await db.query('select kas_answer_submit($1,$2)',[practiceTask,JSON.stringify({ 1:{ lines:pair('1-1100','3-1000','1') } })])
  assert.equal(await scalar('select count(*)::int from assignment_keys where assignment_id=$1',[practiceTask]),2)
  assert.equal(await scalar("select auto_score::text from submissions where assignment_id=$1",[practiceTask]),'0.00')
  await acting('budi')
  assert.equal(await scalar('select count(*)::int from assignment_keys where assignment_id=$1',[practiceTask]),0)
  await db.query('select kas_practice_retry($1)',[practiceTask])
  await acting('ani')
  await db.query('select kas_practice_retry($1)',[practiceTask])
  assert.equal(await scalar('select count(*)::int from submissions where assignment_id=$1',[practiceTask]),0)
  assert.equal(await scalar('select count(*)::int from assignment_keys where assignment_id=$1',[practiceTask]),0)
  await db.query('select kas_answer_submit($1,$2)',[practiceTask,JSON.stringify(answersFor(cycle.slice(0,2)))])
  assert.equal(await scalar("select auto_score::text from submissions where assignment_id=$1",[practiceTask]),'8.00')
  await db.exec('reset role')
  assert.equal(await scalar('select count(*)::int from journal_entries where company_id=$1',[company]),before)
  await acting('teacher')
  const exam = await scalar("select kas_assignment_save(null,$1,'Ujian','',null,0,$2)",[classroom,JSON.stringify(cycle.slice(0,1))])
  await db.query("select kas_assignment_mode($1,'exam',30,false)",[exam])
  await db.query("select kas_assignment_status($1,'published')",[exam])
  await acting('ani')
  await assert.rejects(db.query('select kas_practice_retry($1)',[exam]),/not_allowed/)
})

test('the built-in service UKK package is accepted and scores 100 with the key', async () => {
  const { ukkJasa } = await import('../src/ukk.ts')
  const pkg = ukkJasa(2026)
  await acting('teacher')
  const id = await scalar('select kas_assignment_save(null,$1,$2,$3,null,$4,$5)',[classroom,pkg.title,pkg.instructions,pkg.final_points,JSON.stringify(pkg.items)])
  await db.query("select kas_assignment_mode($1,'exam',120,false)",[id])
  await db.query("select kas_assignment_status($1,'published')",[id])
  await acting('budi')
  await db.query('select kas_exam_start($1)',[id])
  const answers = Object.fromEntries(pkg.items.map((item, i) => [String(i + 1),
    item.kind === 'case' ? { lines: item.answer.lines } : item.kind === 'choice' ? { choice: item.answer.choice } : { text: item.answer.accepted[1] }]))
  await db.query('select kas_answer_submit($1,$2)',[id,JSON.stringify(answers)])
  assert.equal(await scalar('select (auto_score/max_score*100)::int from submissions where assignment_id=$1',[id]),100)
})
