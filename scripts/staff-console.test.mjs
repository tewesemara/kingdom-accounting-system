import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Konsol Owner: aktifkan email langsung. Konsol Guru: hanya kelas dan murid yang diajar.
const db = new PGlite()
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const id = n => `00000000-0000-4000-ae10-00000000000${n}`
const owner = id(1), kepala = id(2), guru = id(3), murid = id(4), murid2 = id(5), baru = id(6), calonAdmin = id(7), admin2 = id(8)
const addUser = (user, name, role, email, confirmed = true) => db.query(
  `insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,jsonb_build_object('display_name',$2::text,'role',$3::text),$4,${confirmed ? 'now()' : 'null'})`,
  [user, name, role, email])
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
  await addUser(owner, 'Owner', null, 'owner@example.test')
  await addUser(kepala, 'Bu Kepala', 'teacher', 'kepala@example.test')
  await addUser(guru, 'Pak Guru', 'teacher', 'guru@example.test')
  await addUser(murid, 'Ani', 'student', 'ani@example.test')
  await addUser(murid2, 'Budi', 'student', 'budi@example.test')
  await addUser(baru, 'Bu Baru', 'teacher', 'baru@example.test', false)
  await addUser(admin2, 'Admin Dua', null, 'admin2@example.test')
  await db.query('insert into kas_private.platform_admins(user_id) values($1)', [owner])
  await db.query("insert into kas_private.platform_admins(user_id,level) values($1,'admin')", [admin2])
  await acting(owner)
  school = (await rows("select * from kas_admin_school_create('SMK Satu','kepala@example.test')"))[0]
  await rows("select * from kas_admin_school_create('SMK Dua','calon.admin@example.test')")
  await acting(guru)
  await rows('select * from kas_school_request($1)', [school.join_code])
  await acting(kepala)
  await db.query('select kas_teacher_review($1,$2,true)', [school.school_id, guru])
  const kelas = await scalar("select kas_class($1,$2,'X AK 1')", [school.school_id, guru])
  await scalar("select kas_class($1,$2,'X AK 2')", [school.school_id, kepala])
  await db.query("select * from kas_enroll_many($1,'{ani@example.test,budi@example.test}','service',2026)", [kelas])
})
after(async () => db.close())

const confirmed = async user => { await db.exec('reset role'); return scalar('select email_confirmed_at is not null from auth.users where id = $1', [user]) }

test('only KAS admins can confirm an email, and only for accounts they may manage', async () => {
  for (const who of [guru, kepala, murid]) {
    await acting(who)
    await assert.rejects(db.query('select kas_admin_confirm_email($1)', [baru]), /not_allowed/)
  }
  assert.equal(await confirmed(baru), false)
  await acting(owner)
  await assert.rejects(db.query('select kas_admin_confirm_email($1)', [owner]), /not_allowed/, 'not yourself')
  await acting(admin2)
  await assert.rejects(db.query('select kas_admin_confirm_email($1)', [owner]), /not_allowed/, 'a KAS Admin cannot act on the Super Admin')
})

test('the owner confirms an unconfirmed account once', async () => {
  await acting(owner)
  await db.query('select kas_admin_confirm_email($1)', [baru])
  assert.equal(await confirmed(baru), true)
  await acting(owner)
  await assert.rejects(db.query('select kas_admin_confirm_email($1)', [baru]), /already_confirmed/)
  await db.exec('reset role')
  assert.equal(await scalar("select count(*)::int from public.activity_logs where event = 'admin_action' and detail->>'action' = 'email_confirmed' and detail->>'target' = $1 and user_id = $2", [baru, owner]), 1)
})

test('confirming an invited school admin hands them the school', async () => {
  await db.exec('reset role')
  await addUser(calonAdmin, 'Calon Admin', 'school_admin', 'calon.admin@example.test', false)
  await acting(owner)
  let dua = (await rows('select * from kas_admin_schools()')).find(r => r.school_name === 'SMK Dua')
  assert.equal(dua.held_by_owner, true)
  await db.query('select kas_admin_confirm_email($1)', [calonAdmin])
  dua = (await rows('select * from kas_admin_schools()')).find(r => r.school_name === 'SMK Dua')
  assert.equal(dua.admin_id, calonAdmin)
  assert.equal(dua.held_by_owner, false)
})

test('Konsol Guru shows only the classes the teacher teaches, with their students', async () => {
  await acting(guru)
  const mine = await scalar('select kas_teacher_classes()')
  assert.deepEqual(mine.map(c => [c.name, c.school_name, c.students.map(s => s.name)]), [['X AK 1', 'SMK Satu', ['Ani', 'Budi']]])
  await acting(kepala)
  assert.deepEqual((await scalar('select kas_teacher_classes()')).map(c => [c.name, c.students.length]), [['X AK 2', 0]])
  await acting(murid)
  assert.deepEqual(await scalar('select kas_teacher_classes()'), [])
})

test('a school admin who also teaches at another school sees that class under Kelas yang saya ajar', async () => {
  // calonAdmin is admin of SMK Dua (previous test). SMK Satu's admin gives them a class by email.
  await acting(calonAdmin)
  await assert.rejects(rows('select * from kas_school_request($1)', [school.join_code]), /not_allowed/, 'school code join is for teachers only')
  await acting(kepala)
  await scalar("select kas_class_by_email($1,'calon.admin@example.test','XI AK 1')", [school.school_id])
  await acting(calonAdmin)
  const taught = await scalar('select kas_teacher_classes()')
  assert.deepEqual(taught.map(c => [c.name, c.school_name]), [['XI AK 1', 'SMK Satu']], 'only the class they teach, not the rest of SMK Satu')
  await db.exec('reset role')
  assert.equal(await scalar("select account_role from public.profiles where id = $1", [calonAdmin]), 'school_admin', 'still a school admin')
})
