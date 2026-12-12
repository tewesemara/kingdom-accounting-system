import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Kode kelas: setiap kelas punya kode; siswa bergabung sendiri dan otomatis mendapat perusahaan latihan.
const db = new PGlite()
const guru = '00000000-0000-4000-a900-000000000001', lain = '00000000-0000-4000-a900-000000000002'
const rina = '00000000-0000-4000-a900-000000000003', tebak = '00000000-0000-4000-a900-000000000004'
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const join = async code => (await rows('select * from kas_join_class($1)', [code]))[0]
let classroom, code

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
  for (const [id, name, email] of [[guru,'Guru','guru@example.test'],[lain,'Lain','lain@example.test'],[rina,'Rina','rina@example.test'],[tebak,'Tebak','tebak@example.test']])
    await db.query("insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,jsonb_build_object('display_name',$2::text),$3,now())",[id,name,email])
  await acting(guru)
  await scalar("select kas_company_file('UD Kode','service',2026,null,'SMK Kode','','','','')")
  const school = await scalar('select id from schools limit 1')
  classroom = await scalar("select kas_class_by_email($1,'','X AKL 2')",[school])
})
after(async () => db.close())

test('a new class gets a 6-character code that only its teacher can see', async () => {
  await acting(guru)
  const entry = (await rows('select code, active, account_template from class_codes where class_id=$1',[classroom]))[0]
  assert.match(entry.code, /^[A-HJ-NP-Z2-9]{6}$/)
  assert.equal(entry.active, true); assert.equal(entry.account_template, 'service')
  code = entry.code
  await acting(lain)
  assert.equal((await rows('select * from class_codes')).length, 0, 'pengguna lain melihat kode kelas')
  await assert.rejects(db.query("select kas_class_code($1,'trading',2026,true,false)",[classroom]), /not_allowed/)
})

test('the teacher sets the practice template and fiscal year; regenerating replaces the code', async () => {
  await acting(guru)
  assert.equal(await scalar("select kas_class_code($1,'trading',2027,true,false)",[classroom]), code)
  const fresh = await scalar("select kas_class_code($1,'trading',2027,true,true)",[classroom])
  assert.notEqual(fresh, code)
  await acting(lain)
  assert.equal((await join(code)).status, 'invalid_code', 'kode lama masih berlaku')
  code = fresh
  await acting(guru)
  await assert.rejects(db.query("select kas_class_code($1,'bukan',2027,true,false)",[classroom]), /invalid_input/)
})

test('a student joins with the code (case and spaces ignored) and gets a practice company', async () => {
  // Email Rina juga masih tercatat sebagai pendaftaran tertunda: setelah bergabung, catatan itu dihapus.
  await db.exec('reset role')
  await db.query("insert into public.pending_enrollments(class_id,email,account_template,fiscal_year,created_by) values($1,'rina@example.test','service',2026,$2)",[classroom, guru])
  await acting(rina)
  const result = await join(' ' + code.slice(0,3).toLowerCase() + '-' + code.slice(3) + ' ')
  assert.equal(result.status, 'joined'); assert.equal(result.class_name, 'X AKL 2')
  const company = (await rows('select id, name, template from companies'))[0]
  assert.equal(company.id, result.company_id); assert.equal(company.name, 'Latihan Rina'); assert.equal(company.template, 'trading')
  assert.equal(Number(await scalar('select count(*) from accounting_periods where company_id=$1 and year=2027',[company.id])), 12)
  assert.equal(Number(await scalar('select count(*) from students where user_id=$1',[rina])), 1)
  assert.equal(Number(await scalar("select count(*) from classes where id=$1",[classroom])), 1, 'siswa tidak melihat kelasnya')
  await db.exec('reset role')
  assert.equal(Number(await scalar('select count(*) from public.pending_enrollments where class_id=$1',[classroom])), 0)
  await acting(rina)
  const again = await join(code)
  assert.equal(again.status, 'already'); assert.equal(again.company_id, company.id)
  await acting(guru)
  assert.equal(Number(await scalar('select count(*) from students where class_id=$1',[classroom])), 1)
})

test('a closed code refuses new students; the teacher cannot join as a student', async () => {
  await acting(guru)
  await db.query("select kas_class_code($1,'trading',2027,false,false)",[classroom])
  await acting(lain)
  assert.equal((await join(code)).status, 'closed')
  await acting(guru)
  await db.query("select kas_class_code($1,'trading',2027,true,false)",[classroom])
  assert.equal((await join(code)).status, 'invalid_student')
  await acting(lain)
  assert.equal((await join(code)).status, 'joined')
})

test('guessing is limited to 10 wrong codes per 15 minutes', async () => {
  await acting(tebak)
  for (let i = 0; i < 10; i++) assert.equal((await join('ZZZZZ' + i)).status, 'invalid_code')
  assert.equal((await join(code)).status, 'too_many_attempts')
  assert.equal(Number(await scalar("select count(*) from students where user_id=$1",[tebak])), 0)
})

test('a Google sign-up gets its name from full_name and can join with the code', async () => {
  const google = '00000000-0000-4000-a900-000000000005'
  await db.exec('reset role')
  await db.query(`insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at)
    values($1,'{"full_name":"Sari Google","name":"Sari Google","avatar_url":"x"}','sari@gmail.test',now())`,[google])
  assert.equal(await scalar('select display_name from public.profiles where id=$1',[google]), 'Sari Google')
  await acting(google)
  assert.equal((await join(code)).status, 'joined')
  assert.equal(await scalar('select name from companies'), 'Latihan Sari Google')
})
