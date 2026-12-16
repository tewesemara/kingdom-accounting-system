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
})
after(async () => db.close())

test('company templates, fiscal periods and company isolation', async () => {
  await acting('authenticated','owner')
  company = await scalar("select kas_company('Sekolah Jasa','service','education')")
  otherCompany = await scalar("select kas_company('Sekolah Dagang','trading','education')")
  await assert.rejects(db.query("select kas_company('Bisnis','service','business')"),/not_allowed/)
  await db.query('select kas_year($1,2026)',[company])
  assert.equal(await scalar('select count(*)::int from accounting_periods where company_id=$1',[company]),12)
  assert.equal(await scalar("select count(*)::int from chart_of_accounts where company_id=$1 and code='1-1700'",[otherCompany]),1)
  assert.equal(await scalar("select count(*)::int from chart_of_accounts where company_id=$1 and code='1-1700'",[company]),0)
  await acting('authenticated','viewer')
  assert.deepEqual(await rows('select id from companies'),[])
  assert.deepEqual(await rows("select * from kas_trial($1,'2026-12-31')",[otherCompany]),[])
  await assert.rejects(post(company,10,simpleLines('1-1100','4-1000','0.01')),/not_allowed/)
  await assert.rejects(db.query('delete from journal_entries'),/permission denied/)
  await acting('anon')
  await assert.rejects(db.query('select * from companies'),/permission denied/)
  await assert.rejects(db.query("select kas_company('Anon','service','education')"),/permission denied/)
})

test('opening, balanced atomic post, retries, decimal precision, reports and reversal', async () => {
  await acting('authenticated','accountant')
  await assert.rejects(db.query('select kas_year($1,2027)',[company]),/not_allowed/)
  await acting('authenticated','owner')
  await assert.rejects(post(company,1,simpleLines('1-1100','4-1000','200.20'),'2026-01-01',true),/invalid_opening/)
  await post(company,1,simpleLines('1-1100','3-1000','200.20'),'2026-01-01',true)
  assert.equal(await scalar('select count(*)::int from opening_balances'),2)
  await assert.rejects(post(company,2,simpleLines('1-1100','4-1000','0.30','0.29')),/unbalanced/)
  await assert.rejects(post(company,2,simpleLines('1-1100','9999','0.30')),/invalid_account/)
  assert.equal(await scalar('select count(*)::int from journal_entries'),1)
  const lines = simpleLines('1-1100','4-1000','0.30')
  assert.equal(await post(company,2,lines),request(2))
  assert.equal(await post(company,2,lines),request(2))
  await assert.rejects(post(company,2,simpleLines('1-1100','4-1000','0.31')),/request_conflict/)
  await post(company,3,simpleLines('6-1000','1-1100','0.10'))
  const trial = await rows("select code,net from kas_trial($1,'2026-01-02') where net::numeric<>0",[company])
  assert.deepEqual(Object.fromEntries(trial.map(r => [r.code,r.net])),{'1-1100':'200.40','3-1000':'-200.20','4-1000':'-0.30','6-1000':'0.10'})
  const value = code => cents(trial.find(row => row.code === code).net)
  assert.equal(trial.reduce((sum,row) => sum + cents(row.net),0n),0n)
  assert.equal(-value('4-1000') - value('6-1000'),20n)
  assert.equal(value('1-1100'),-value('3-1000') - value('4-1000') - value('6-1000'))
  const ledger = await rows("select running from kas_ledger($1,'1-1100','2026-01-02','2026-01-02')",[company])
  assert.equal(ledger.at(-1).running,'200.40')
  await acting('authenticated','owner')
  await db.query('select kas_lock($1,2026,1)',[company])
  await assert.rejects(post(company,4,lines),/locked_period/)
  await db.query("select kas_reverse($1,$2,'2026-02-01','Reverse',$3)",[company,request(4),request(2)])
  assert.equal(await scalar("select net from kas_trial($1,'2026-02-01') where code='4-1000'",[company]),'0.00')
  await assert.rejects(db.query("select kas_reverse($1,$2,'2026-02-02','Reverse again',$3)",[company,request(5),request(2)]),/invalid_original/)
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
  assert.equal(await scalar("select name_en from chart_of_accounts where code='1-1710'"),'Raw Materials Inventory')
  await post(practice,6,simpleLines('1-1100','4-1000','1'))
  await assert.rejects(post(otherPractice,7,simpleLines('1-1100','4-1000','1')),/not_allowed/)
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
  assert.deepEqual(await rows('select * from kas_admin()'),[{companies:5,schools:3,profiles:8}])
  // KAS 034: Super Owner boleh melihat (bukan menulis) jurnal di buku latihan murid.
  assert.deepEqual(await rows('select id from journal_entries'),[{id:request(6)}])
})

test('blueprint COA kinds, adjusting/closing journals and header accounts', async () => {
  await db.exec('reset role')
  await acting('authenticated','owner')
  const books = await scalar("select kas_company('Blueprint','trading','education')")
  await db.query('select kas_year($1,2026)',[books])
  assert.equal(await scalar("select kind from chart_of_accounts where company_id=$1 and code='5-1000'",[books]),'cost_of_sales')
  assert.equal(await scalar("select normal_balance from chart_of_accounts where company_id=$1 and code='1-2110'",[books]),'credit')
  const entry = (id, lines, kind, day = '2026-03-01') => scalar(
    'select kas_post_entry($1,$2,$3,$4,$5,$6)', [books,request(id),day,'Fixture',lines,kind])
  await assert.rejects(entry(20,simpleLines('1-0000','4-1000','5'),'general'),/invalid_account/)
  await entry(20,simpleLines('1-1300','4-1000','5000000'),'general')
  await entry(21,simpleLines('5-1000','1-1700','3000000'),'general')
  await entry(22,simpleLines('9-1000','1-1200','10000'),'adjusting')
  await assert.rejects(entry(23,simpleLines('4-1000','3-9000','5000000'),'closing'),/invalid_closing/)
  await entry(23,simpleLines('4-1000','3-9000','5000000'),'closing','2026-12-31')
  await db.query("select kas_account_active($1,'6-1100',false)",[books])
  await assert.rejects(entry(24,simpleLines('6-1100','1-1100','1'),'general'),/invalid_account/)
})

test('Business edition is removed: roles, templates and business RPCs are gone', async () => {
  await db.exec('reset role')
  assert.deepEqual((await rows('select id from roles order by id')).map(r => r.id),['school_admin','student','super_admin','teacher'])
  for (const fn of ['kas_member','kas_member_email','kas_member_remove','kas_members','kas_setup','kas_setup_complete'])
    assert.equal(await scalar("select count(*)::int from pg_proc where proname=$1 and pronamespace='public'::regnamespace",[fn]),0)
  assert.equal(await scalar("select to_regclass('public.company_settings') is null"),true)
  assert.equal(await scalar("select count(*)::int from profiles where edition<>'education'"),0)
  await acting('authenticated','owner')
  await assert.rejects(db.query("select kas_company('Hotel','hotel','education')"),/invalid_input/)
})

test('owner console: monitoring RPCs are admin-only and admin levels are managed by the super admin', async () => {
  await acting('authenticated','owner')
  await assert.rejects(db.query('select kas_admin_overview()'),/not_allowed/)
  await assert.rejects(db.query('select * from kas_admin_users()'),/not_allowed/)
  await assert.rejects(db.query("select kas_admin_set('owner@example.test','admin')"),/not_allowed/)
  assert.equal(await scalar('select kas_is_admin()'),false)
  await db.query("select kas_log_activity('login')")
  await db.query("select kas_log_activity('login')")
  await assert.rejects(db.query('select * from activity_logs'),/permission denied/)
  await acting('authenticated','admin')
  assert.equal(await scalar('select kas_admin_level()'),'super_admin')
  const overview = await scalar('select kas_admin_overview()')
  assert.equal(overview.users,8)
  assert.equal(overview.active_today >= 1,true)
  const list = await rows('select email,roles,is_admin,admin_level from kas_admin_users()')
  assert.equal(list.length,8)
  assert.deepEqual(list.find(u => u.email === 'admin@example.test').admin_level,'super_admin')
  assert.deepEqual(list.find(u => u.email === 'owner@example.test').roles,['school_admin'])
  const activity = await rows('select action,source from kas_admin_activity(500,$1)',[users.owner])
  assert.equal(activity.filter(a => a.action === 'login').length,1)
  assert.equal(activity.some(a => a.source === 'transaksi'),true)
  assert.equal((await rows('select * from kas_admin_daily(7)')).length,7)
  await db.query("select kas_admin_set('accountant@example.test','admin')")
  await assert.rejects(db.query("select kas_admin_set('admin@example.test',null)"),/not_allowed/)
  await acting('authenticated','accountant')
  assert.equal(await scalar('select kas_admin_level()'),'admin')
  assert.equal((await rows('select * from kas_admin_users()')).length,8)
  await assert.rejects(db.query("select kas_admin_set('viewer@example.test','admin')"),/not_allowed/)
  await acting('authenticated','admin')
  await db.query("select kas_admin_set('accountant@example.test',null)")
  await acting('authenticated','accountant')
  await assert.rejects(db.query('select kas_admin_overview()'),/not_allowed/)
  await acting('anon')
  await assert.rejects(db.query('select kas_admin_overview()'),/permission denied/)
})

test('owner console user management: admins manage regular users only; accounts with data cannot be deleted', async () => {
  await db.exec('reset role')
  await db.query("insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values('00000000-0000-4000-8000-000000000099','{\"display_name\":\"Spare\"}','spare@example.test',now())")
  const spare = '00000000-0000-4000-8000-000000000099'
  await acting('authenticated','owner')
  await assert.rejects(db.query("select kas_admin_update_user($1,'X','business')",[spare]),/not_allowed/)
  await acting('authenticated','admin')
  await db.query("select kas_admin_set('accountant@example.test','admin')")
  await db.query("select kas_admin_set('viewer@example.test','super_admin')")
  let list = await rows('select email,manageable,blocked from kas_admin_users()')
  const flag = email => list.find(u => u.email === email)
  assert.equal(flag('admin@example.test').manageable,false)
  assert.equal(flag('accountant@example.test').manageable,true)
  await acting('authenticated','accountant')
  list = await rows('select email,manageable,blocked from kas_admin_users()')
  assert.equal(flag('viewer@example.test').manageable,false)
  assert.equal(flag('admin@example.test').manageable,false)
  assert.equal(flag('spare@example.test').manageable,true)
  await assert.rejects(db.query("select kas_admin_set('other@example.test','admin')"),/not_allowed/)
  await assert.rejects(db.query('select kas_admin_delete_user($1)',[users.admin]),/not_allowed/)
  await assert.rejects(db.query('select kas_admin_block_user($1,true)',[users.viewer]),/not_allowed/)
  await assert.rejects(db.query("select kas_admin_update_user($1,'Hacked','business')",[users.admin]),/not_allowed/)
  await db.query("select kas_admin_update_user($1,'Spare Renamed','education')",[spare])
  await db.query('select kas_admin_block_user($1,true)',[spare])
  list = await rows('select email,manageable,blocked from kas_admin_users()')
  assert.equal(flag('spare@example.test').blocked,true)
  await db.query('select kas_admin_block_user($1,false)',[spare])
  await assert.rejects(db.query('select kas_admin_delete_user($1)',[users.owner]),/user_has_data/)
  await db.query('select kas_admin_delete_user($1)',[spare])
  assert.equal((await rows('select * from kas_admin_users() where email=$1',['spare@example.test'])).length,0)
  const log = await rows("select action from kas_admin_activity(50,$1) where action='admin_action'",[users.accountant])
  assert.equal(log.length,4)
  await acting('authenticated','admin')
  await db.query("select kas_admin_set('accountant@example.test',null)")
  await db.query("select kas_admin_set('viewer@example.test',null)")
  await acting('authenticated','owner')
  await assert.rejects(db.query("select kas_log_activity('admin_action')"),/invalid_event/)
})
