import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Pendaftaran siswa tertunda: guru mendaftarkan email sebelum siswa punya akun; siswa masuk kelas otomatis setelah
// mendaftar dan mengonfirmasi email.
const db = new PGlite()
const guru = '00000000-0000-4000-a800-000000000001', lain = '00000000-0000-4000-a800-000000000002'
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
let classroom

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
  for (const f of (await readdir(directory)).sort()) await db.exec(await readFile(new URL(f,directory),'utf8'))
  // Tes ini tidak menguji persetujuan akun (lihat approval.test.mjs): setiap pengguna boleh membuat sekolah.
  await db.exec("create or replace function kas_private.can_open_school() returns boolean language sql as 'select true'")
  for (const [id, email] of [[guru,'guru@example.test'],[lain,'lain@example.test']])
    await db.query("insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,'{\"display_name\":\"Guru\"}',$2,now())",[id,email])
  await acting(guru)
  await scalar("select kas_company_file('UD Tertunda','service',2026,null,'SMK Tertunda','','','','')")
  const school = await scalar('select id from schools limit 1')
  classroom = await scalar("select kas_class_by_email($1,'','X AKL 1')",[school])
})
after(async () => db.close())

test('unknown emails become pending enrollments; invalid emails are reported', async () => {
  await acting(guru)
  const result = await rows("select * from kas_enroll_many($1,'{Rina@Example.test, salah-email, guru@example.test}','trading',2026)",[classroom])
  assert.deepEqual(result.map(r => [r.email, r.status]), [['rina@example.test','pending'],['salah-email','invalid_email'],['guru@example.test','error']].map(([e,s]) => [e, s === 'error' ? 'invalid_student' : s]))
  assert.deepEqual((await rows('select email, account_template, fiscal_year from pending_enrollments')), [{ email:'rina@example.test', account_template:'trading', fiscal_year:2026 }])
  await acting(lain)
  assert.equal((await rows('select * from pending_enrollments')).length, 0, 'guru lain melihat pendaftaran tertunda')
  await assert.rejects(db.query("select kas_pending_cancel($1,'rina@example.test')",[classroom]), /not_allowed/)
})

test('the student is enrolled automatically only after confirming the email', async () => {
  const rina = '00000000-0000-4000-a800-000000000003'
  await db.exec('reset role')
  await db.query("insert into auth.users(id,raw_user_meta_data,email) values($1,'{\"display_name\":\"Rina\"}','RINA@example.test')",[rina])
  assert.equal(Number(await scalar('select count(*) from public.students where user_id=$1',[rina])), 0, 'masuk kelas sebelum konfirmasi email')
  await db.query('update auth.users set email_confirmed_at=now() where id=$1',[rina])
  assert.equal(Number(await scalar('select count(*) from public.students where user_id=$1 and class_id=$2',[rina, classroom])), 1)
  const company = (await rows('select id, template, name from public.companies where practice_student=$1',[rina]))[0]
  assert.equal(company.template, 'trading'); assert.equal(company.name, 'Latihan Rina')
  assert.equal(Number(await scalar("select count(*) from public.chart_of_accounts where company_id=$1 and code='5-1100'",[company.id])), 1)
  assert.equal(Number(await scalar('select count(*) from public.accounting_periods where company_id=$1 and year=2026',[company.id])), 12)
  assert.equal(Number(await scalar('select count(*) from public.pending_enrollments')), 0)
  await acting(rina)
  assert.deepEqual((await rows('select id from companies')).map(r => r.id), [company.id])
})

test('teachers can cancel a pending enrollment; re-enrolling a known student says already', async () => {
  await acting(guru)
  await db.query("select * from kas_enroll_many($1,'{budi@example.test}','service',2026)",[classroom])
  await db.query("select kas_pending_cancel($1,'budi@example.test')",[classroom])
  assert.equal(Number(await scalar('select count(*) from pending_enrollments')), 0)
  const again = await rows("select * from kas_enroll_many($1,'{rina@example.test}','service',2026)",[classroom])
  assert.equal(again[0].status, 'already')
})

test('confirmation without any signed-in user (as Supabase Auth does) still enrolls', async () => {
  await acting(guru)
  await db.query("select * from kas_enroll_many($1,'{dewi@example.test}','service',2026)",[classroom])
  const dewi = '00000000-0000-4000-a800-000000000004'
  await db.exec("reset role; select set_config('request.jwt.claim.sub','',false); select set_config('request.jwt.claims','',false)")
  await db.query("insert into auth.users(id,raw_user_meta_data,email) values($1,'{\"display_name\":\"Dewi\"}','dewi@example.test')",[dewi])
  await db.query('update auth.users set email_confirmed_at=now() where id=$1',[dewi])
  assert.equal(Number(await scalar('select count(*) from public.students where user_id=$1 and class_id=$2',[dewi, classroom])), 1)
  const log = await rows("select actor_id from public.audit_logs where action='student_enrolled' and details->>'user_id'=$1",[dewi])
  assert.deepEqual(log.map(r => r.actor_id), [guru])
})
