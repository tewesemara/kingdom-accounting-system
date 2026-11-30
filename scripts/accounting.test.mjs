import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { cents, formatMoney } from '../src/money.ts'

const db = new PGlite()
const names = ['owner','accountant','viewer','school','teacher','student','other','admin']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-8000-' + String(i+1).padStart(12,'0')]))
const request = n => '11111111-0000-4000-8000-' + String(n).padStart(12,'0')
const rows = async (query, args) => (await db.query(query, args)).rows
async function acting(role, name) {
  await db.exec('reset role; set role ' + role)
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name] ?? ''])
}
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
const simpleLines = (from, to, debit, credit = debit) => JSON.stringify([
  { account_code: from, debit, credit: '0' }, { account_code: to, debit: '0', credit },
])
const post = (target, id, lines, day = '2026-01-02', opening = false) => scalar(
  'select public.kas_post($1,$2,$3,$4,$5,$6)', [target,request(id),day,'Fixture',lines,opening],
)
let company, otherCompany, practice, otherPractice

before(async () => {
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key,raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    grant usage on schema auth to authenticated, anon;
  `)
  const directory = new URL('../supabase/migrations/', import.meta.url)
  for (const file of (await readdir(directory)).sort()) await db.exec(await readFile(new URL(file,directory),'utf8'))
  for (const name of names) await db.query('insert into auth.users values($1,$2)',[users[name],JSON.stringify({ display_name:name })])
})
after(async () => db.close())

test('company templates, fiscal periods and company isolation', async () => {
  await acting('authenticated','owner')
  company = await scalar("select kas_company('Business','service','business')")
  otherCompany = await scalar("select kas_company('Trading','trading','business')")
  await db.query('select kas_year($1,2026)',[company])
  assert.equal(await scalar('select count(*)::int from accounting_periods where company_id=$1',[company]),12)
  assert.equal(await scalar("select count(*)::int from chart_of_accounts where company_id=$1 and code='1300'",[otherCompany]),1)
  assert.equal(await scalar("select count(*)::int from chart_of_accounts where company_id=$1 and code='1300'",[company]),0)
  await db.query("select kas_member($1,$2,'accountant')",[company,users.accountant])
  await db.query("select kas_member($1,$2,'viewer')",[company,users.viewer])
  await acting('authenticated','viewer')
  assert.deepEqual(await rows('select id from companies'),[{id:company}])
  assert.deepEqual(await rows("select * from kas_trial($1,'2026-12-31')",[otherCompany]),[])
  await assert.rejects(post(company,10,simpleLines('1100','4100','0.01')),/not_allowed/)
  await assert.rejects(db.query('delete from journal_entries'),/permission denied/)
  await acting('anon')
  await assert.rejects(db.query('select * from companies'),/permission denied/)
  await assert.rejects(db.query("select kas_company('Anon','service','business')"),/permission denied/)
})

test('opening, balanced atomic post, retries, decimal precision, reports and reversal', async () => {
  await acting('authenticated','accountant')
  await assert.rejects(db.query('select kas_year($1,2027)',[company]),/not_allowed/)
  await assert.rejects(post(company,1,simpleLines('1100','4100','200.20'),'2026-01-01',true),/invalid_opening/)
  await post(company,1,simpleLines('1100','3100','200.20'),'2026-01-01',true)
  assert.equal(await scalar('select count(*)::int from opening_balances'),2)
  await assert.rejects(post(company,2,simpleLines('1100','4100','0.30','0.29')),/unbalanced/)
  await assert.rejects(post(company,2,simpleLines('1100','9999','0.30')),/foreign key/)
  assert.equal(await scalar('select count(*)::int from journal_entries'),1)
  const lines = simpleLines('1100','4100','0.30')
  assert.equal(await post(company,2,lines),request(2))
  assert.equal(await post(company,2,lines),request(2))
  await assert.rejects(post(company,2,simpleLines('1100','4100','0.31')),/request_conflict/)
  await post(company,3,simpleLines('6100','1100','0.10'))
  const trial = await rows("select code,net from kas_trial($1,'2026-01-02') where net::numeric<>0",[company])
  assert.deepEqual(Object.fromEntries(trial.map(r => [r.code,r.net])),{'1100':'200.40','3100':'-200.20','4100':'-0.30','6100':'0.10'})
  const value = code => cents(trial.find(row => row.code === code).net)
  assert.equal(trial.reduce((sum,row) => sum + cents(row.net),0n),0n)
  assert.equal(-value('4100') - value('6100'),20n)
  assert.equal(value('1100'),-value('3100') - value('4100') - value('6100'))
  const ledger = await rows("select running from kas_ledger($1,'1100','2026-01-02','2026-01-02')",[company])
  assert.equal(ledger.at(-1).running,'200.40')
  await acting('authenticated','owner')
  await db.query('select kas_lock($1,2026,1)',[company])
  await assert.rejects(post(company,4,lines),/locked_period/)
  await db.query("select kas_reverse($1,$2,'2026-02-01','Reverse',$3)",[company,request(4),request(2)])
  assert.equal(await scalar("select net from kas_trial($1,'2026-02-01') where code='4100'",[company]),'0.00')
  await assert.rejects(db.query("select kas_reverse($1,$2,'2026-02-02','Reverse again',$3)",[company,request(5),request(2)]),/duplicate/)
  assert.equal(await scalar("select count(*)::int from audit_logs where action='journal_general'"),2)
  assert.equal(formatMoney(cents('999999999999999999.99'),'id'),'999.999.999.999.999.999,99')
})

test('school admin, teacher and isolated students; platform administration', async () => {
  await acting('authenticated','school')
  await scalar("select kas_company('School','manufacturing','education')")
  const school = await scalar('select id from schools')
  const classroom = await scalar("select kas_class($1,$2,'Class 1')",[school,users.teacher])
  await acting('authenticated','teacher')
  practice = await scalar("select kas_enroll($1,$2,'Practice A','manufacturing',2026)",[classroom,users.student])
  otherPractice = await scalar("select kas_enroll($1,$2,'Practice B','service',2026)",[classroom,users.other])
  assert.equal(await scalar('select count(*)::int from students'),2)
  await acting('authenticated','student')
  assert.deepEqual(await rows('select id from companies'),[{id:practice}])
  assert.deepEqual(await rows('select user_id from students'),[{user_id:users.student}])
  assert.equal(await scalar("select name_en from chart_of_accounts where code='1310'"),'Raw materials')
  await post(practice,6,simpleLines('1100','4100','1'))
  await assert.rejects(post(otherPractice,7,simpleLines('1100','4100','1')),/not_allowed/)
  await assert.rejects(db.query('select kas_lock($1,2026,1)',[practice]),/not_allowed/)
  assert.deepEqual(await rows('select * from kas_admin()'),[])
  await acting('authenticated','other')
  assert.deepEqual(await rows('select id from companies'),[{id:otherPractice}])
  assert.deepEqual(await rows('select id from journal_entries'),[])
  await acting('authenticated','teacher')
  assert.deepEqual(await rows('select id from journal_entries'),[{id:request(6)}])
  await db.exec('reset role')
  await db.query('insert into kas_private.platform_admins values($1)',[users.admin])
  await acting('authenticated','admin')
  assert.deepEqual(await rows('select * from kas_admin()'),[{companies:5,schools:1,profiles:8}])
  assert.deepEqual(await rows('select id from journal_entries'),[])
})
