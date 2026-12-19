import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// kas_053: owner menjadikan guru admin sekolah; admin lama kembali menjadi guru biasa.
const db = new PGlite()
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query, args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const id = n => `00000000-0000-4000-ad53-00000000000${n}`
const owner = id(1), kepala = id(2), guru = id(3), guru2 = id(4), murid = id(5), luar = id(6)
const addUser = (user, name, role, email) => db.query(
  "insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,jsonb_build_object('display_name',$2::text,'role',$3::text),$4,now())",
  [user, name, role, email])
let school, kelasKepala, kelasGuru2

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
  await addUser(owner, 'Owner', null, 'owner@example.test')
  await addUser(kepala, 'Bu Kepala', 'teacher', 'kepala@example.test')
  await addUser(guru, 'Pak Guru', 'teacher', 'guru@example.test')
  await addUser(guru2, 'Bu Guru Dua', 'teacher', 'guru2@example.test')
  await addUser(murid, 'Ani', 'student', 'ani@example.test')
  await addUser(luar, 'Guru Luar', 'teacher', 'luar@example.test')
  await db.query('insert into kas_private.platform_admins(user_id) values($1)', [owner])
  await acting(owner)
  school = (await rows("select * from kas_admin_school_create('SMK Satu','kepala@example.test')"))[0]
  for (const g of [guru, guru2]) {
    await acting(g)
    await rows('select * from kas_school_request($1)', [school.join_code])
    await acting(kepala)
    await db.query('select kas_teacher_review($1,$2,true)', [school.school_id, g])
  }
  await acting(kepala)
  kelasKepala = await scalar("select kas_class($1,$2,'X AK 1')", [school.school_id, kepala])
  await acting(guru2)
  kelasGuru2 = await scalar("select kas_class($1,$2,'X AK 2')", [school.school_id, guru2])
  await acting(kepala)
  await db.query("select * from kas_enroll_many($1,'{ani@example.test}','service',2026)", [kelasGuru2])
  await db.query("select * from kas_enroll_many($1,'{ani@example.test}','service',2026)", [kelasKepala])
})
after(async () => db.close())

test('only KAS admins can promote, and only a teacher of that school', async () => {
  for (const who of [kepala, guru, murid]) {
    await acting(who)
    await assert.rejects(db.query('select kas_admin_promote_teacher($1,$2)', [school.school_id, guru]), /not_allowed/)
  }
  await acting(owner)
  await assert.rejects(db.query('select kas_admin_promote_teacher($1,$2)', [school.school_id, luar]), /invalid_input/)
  await assert.rejects(db.query('select kas_admin_promote_teacher($1,$2)', [school.school_id, kepala]), /invalid_input/)
})

test('the teacher becomes school admin and the old admin goes back to teaching', async () => {
  await acting(owner)
  assert.equal(await scalar('select kas_admin_promote_teacher($1,$2)', [school.school_id, guru]), 'replaced')
  await db.exec('reset role')
  assert.equal(await scalar('select o.owner_id from schools s join organizations o on o.id = s.organization_id where s.id = $1', [school.school_id]), guru)
  assert.deepEqual(await rows('select account_role, approval from profiles where id = $1', [guru]), [{ account_role: 'school_admin', approval: 'approved' }])
  assert.deepEqual(await rows('select account_role, approval from profiles where id = $1', [kepala]), [{ account_role: 'teacher', approval: 'approved' }])
  assert.equal(await scalar('select status from school_teachers where school_id = $1 and user_id = $2', [school.school_id, kepala]), 'approved')
  assert.equal(await scalar('select count(*)::int from school_teachers where school_id = $1 and user_id = $2', [school.school_id, guru]), 0)
  // Kelas admin lama tetap miliknya; buku murid kelas guru lain tidak lagi bisa ia buka.
  assert.equal(await scalar('select teacher_id from classes where id = $1', [kelasKepala]), kepala)
  const access = async (user, room) => scalar(`select count(*)::int from company_members m join companies c on c.id = m.company_id
    where m.user_id = $1 and c.practice_class = $2`, [user, room])
  assert.ok(await access(kepala, kelasKepala) > 0)
  assert.equal(await access(kepala, kelasGuru2), 0)
  assert.ok(await access(guru, kelasGuru2) > 0)
  // Admin baru mengelola sekolah: membuat kelas untuk guru lain.
  await acting(guru)
  assert.ok(await scalar("select kas_class_by_email($1,'guru2@example.test','XI AK 1')", [school.school_id]))
  // Admin lama sebagai guru masih bisa membuat kelasnya sendiri.
  await acting(kepala)
  assert.ok(await scalar("select kas_class($1,$2,'XII AK 1')", [school.school_id, kepala]))
})

test('the school list shows the new admin and the old admin among the teachers', async () => {
  await acting(owner)
  const row = (await rows('select * from kas_admin_schools()')).find(r => r.school_id === school.school_id)
  assert.equal(row.admin_id, guru)
  assert.ok(row.teachers.some(t => t.user_id === kepala && t.status === 'approved'))
  assert.ok(!row.teachers.some(t => t.user_id === guru))
})
