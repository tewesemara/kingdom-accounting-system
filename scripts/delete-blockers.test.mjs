import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Konsol Owner > Pengguna aplikasi: alasan akun belum bisa dihapus (sekolah, kelas, murid, jurnal).
const db = new PGlite()
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query, args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const id = n => `00000000-0000-4000-ae53-00000000000${n}`
const owner = id(1), guru = id(2), ani = id(3), kosong = id(4)
const addUser = (user, name, role, email) => db.query(
  "insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,jsonb_build_object('display_name',$2::text,'role',$3::text),$4,now())",
  [user, name, role, email])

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
  for (const f of (await readdir(directory)).sort()) await db.exec(await readFile(new URL(f, directory), 'utf8'))
  await db.exec("create or replace function kas_private.can_open_school() returns boolean language sql as 'select true'")
  await addUser(owner, 'Owner', null, 'owner@example.test')
  await addUser(guru, 'Pak Guru', 'teacher', 'guru@example.test')
  await addUser(ani, 'Ani', 'student', 'ani@example.test')
  await addUser(kosong, 'Kosong', 'teacher', 'kosong@example.test')
  await db.query('insert into kas_private.platform_admins(user_id) values($1)', [owner])
  await acting(guru)
  await db.query("select kas_company_file('SMK Gadungan','service',2026,null,'SMK Gadungan','','','','')")
  const school = await scalar("select id from schools where name='SMK Gadungan'")
  const kelas = await scalar("select kas_class_by_email($1,'','XAKL1')", [school])
  await db.query("select * from kas_enroll_many($1,'{ani@example.test}','service',2026)", [kelas])
})
after(async () => db.close())

test('only KAS admins can read why an account cannot be deleted', async () => {
  await acting(guru)
  await assert.rejects(db.query('select kas_admin_delete_blockers($1)', [ani]), /not_allowed/)
})

test('a teacher holding a school and a class lists both', async () => {
  await acting(owner)
  const b = await scalar('select kas_admin_delete_blockers($1)', [guru])
  assert.equal(b.role, 'teacher')
  assert.deepEqual(b.schools.map(s => [s.name, Number(s.classes)]), [['SMK Gadungan', 1]])
  assert.deepEqual(b.classes.map(k => [k.name, k.school, Number(k.students)]), [['XAKL1', 'SMK Gadungan', 1]])
  assert.ok(Number(b.companies) >= 1)
  await assert.rejects(db.query('select kas_admin_delete_user($1)', [guru]), /user_has_data/)
})

test('a student lists the class they are enrolled in', async () => {
  await acting(owner)
  const b = await scalar('select kas_admin_delete_blockers($1)', [ani])
  assert.deepEqual(b.student_in.map(k => [k.name, k.school]), [['XAKL1', 'SMK Gadungan']])
})

test('an empty account has nothing blocking it', async () => {
  await acting(owner)
  const b = await scalar('select kas_admin_delete_blockers($1)', [kosong])
  assert.deepEqual([b.schools, b.classes, b.student_in], [[], [], []])
  assert.deepEqual([b.companies, b.journals, b.logs, b.assignments, b.materials, b.submissions, b.other_orgs].map(Number), [0, 0, 0, 0, 0, 0, 0])
  await db.query('select kas_admin_delete_user($1)', [kosong])
})
