import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Buat kelas dengan email guru; daftar kelas menampilkan nama dan email guru.
const db = new PGlite()
const names = ['admin','guru','luar']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-f000-' + String(i+1).padStart(12,'0')]))
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(name) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name]])
}
let school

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
  for (const name of names) await db.query('insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,$2,$3,now())',
    [users[name],JSON.stringify({ display_name:'Bu ' + name }),name+'@example.test'])
  await acting('admin')
  await db.query("select kas_company_file('UD Contoh','trading',2026,null,'SMK Saraswati','','','','')")
  school = await scalar('select id from schools limit 1')
})
after(async () => db.close())

test('a class is created with a teacher email, or for yourself when the email is empty', async () => {
  await acting('admin')
  const mine = await scalar("select kas_class_by_email($1,'','X AKL 1')",[school])
  const theirs = await scalar("select kas_class_by_email($1,' GURU@example.test ','X AKL 2')",[school])
  assert.equal(await scalar('select teacher_id from classes where id=$1',[mine]), users.admin)
  assert.equal(await scalar('select teacher_id from classes where id=$1',[theirs]), users.guru)
  await assert.rejects(db.query("select kas_class_by_email($1,'tidakada@example.test','X')",[school]), /user_not_found/)
  const list = await rows('select teacher_name, teacher_email from kas_class_teachers() order by teacher_email')
  assert.deepEqual(list.map(r => r.teacher_email), ['admin@example.test','guru@example.test'])
  assert.equal(list[1].teacher_name, 'Bu guru')
})

test('only the school owner can create classes, and outsiders see no teachers', async () => {
  await acting('luar')
  await assert.rejects(db.query("select kas_class_by_email($1,'','X')",[school]), /not_allowed/)
  assert.equal((await rows('select * from kas_class_teachers()')).length, 0)
})
