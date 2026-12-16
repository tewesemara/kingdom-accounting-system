import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Owner membuatkan sekolah + admin sekolah: langsung untuk akun yang ada, lewat undangan email untuk yang belum mendaftar.
const db = new PGlite()
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const id = n => `00000000-0000-4000-ad00-00000000000${n}`
const owner = id(1), lama = id(2), baru = id(3), guru = id(4)
const addUser = (user, name, role, email, confirmed = true) => db.query(
  "insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,jsonb_build_object('display_name',$2::text,'role',$3::text),$4,$5)",
  [user, name, role, email, confirmed ? new Date() : null])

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
  await addUser(lama, 'Bu Lama', 'teacher', 'Lama@Example.test')
  await addUser(guru, 'Guru', 'teacher', 'guru@example.test')
  await db.query('insert into kas_private.platform_admins(user_id) values($1)', [owner])
})
after(async () => db.close())

test('only the owner can create a school with an admin', async () => {
  await acting(guru)
  await assert.rejects(db.query("select * from kas_admin_school_create('SMK X','x@example.test')"), /not_allowed/)
  await assert.rejects(db.query('select * from kas_admin_school_invites()'), /not_allowed/)
  await acting(owner)
  await assert.rejects(db.query("select * from kas_admin_school_create('','x@example.test')"), /invalid_input/)
  await assert.rejects(db.query("select * from kas_admin_school_create('SMK X','bukan-email')"), /invalid_input/)
})

test('an existing account becomes an approved school admin who owns the new school at once', async () => {
  await acting(owner)
  const [made] = await rows("select * from kas_admin_school_create(' SMK Lama ',' lama@example.test ')")
  assert.equal(made.status, 'assigned')
  assert.match(made.join_code, /^[A-HJ-NP-Z2-9]{6}$/)
  await db.exec('reset role')
  assert.deepEqual(await rows('select account_role, approval from profiles where id=$1', [lama]), [{ account_role: 'school_admin', approval: 'approved' }])
  assert.equal(await scalar('select o.owner_id from schools s join organizations o on o.id=s.organization_id where s.id=$1', [made.school_id]), lama)
  await acting(lama)
  assert.deepEqual((await rows('select name from schools')).map(r => r.name), ['SMK Lama'])
  await db.query("select kas_company_file('UD Lama','service',2026,null,'SMK Kedua','','','','')")
})

test('a new email gets an invite; signing up hands the school over and teachers can join meanwhile', async () => {
  await acting(owner)
  const [made] = await rows("select * from kas_admin_school_create('SMK Baru','baru@example.test')")
  assert.equal(made.status, 'invited')
  assert.deepEqual((await rows('select school_name, email from kas_admin_school_invites()')), [{ school_name: 'SMK Baru', email: 'baru@example.test' }])
  await acting(guru)
  assert.equal((await rows('select * from kas_school_request($1)', [made.join_code]))[0].status, 'requested')
  await db.exec('reset role')
  await addUser(baru, 'Pak Baru', 'student', 'baru@example.test', false)
  assert.equal(await scalar('select count(*)::int from school_admin_invites'), 1, 'unconfirmed email does not claim')
  await db.query('update auth.users set email_confirmed_at=now() where id=$1', [baru])
  assert.equal(await scalar('select count(*)::int from school_admin_invites'), 0)
  assert.deepEqual(await rows('select account_role, approval from profiles where id=$1', [baru]), [{ account_role: 'school_admin', approval: 'approved' }])
  await acting(baru)
  assert.deepEqual((await rows('select school_id, status from kas_school_teachers()')).map(r => r.status), ['pending'])
  await db.query('select kas_teacher_review($1,$2,true)', [made.school_id, guru])
})

test('the owner can change or cancel a pending invite', async () => {
  await acting(owner)
  const [made] = await rows("select * from kas_admin_school_create('SMK Ganti','salah@example.test')")
  assert.equal(await scalar('select kas_admin_school_invite_set($1,$2)', [made.school_id, 'Benar@example.test']), 'invited')
  assert.equal((await rows('select email from kas_admin_school_invites()'))[0].email, 'benar@example.test')
  assert.equal(await scalar('select kas_admin_school_invite_set($1,$2)', [made.school_id, 'guru@example.test']), 'assigned')
  await db.exec('reset role')
  assert.equal(await scalar('select account_role from profiles where id=$1', [guru]), 'school_admin')
  await acting(owner)
  const [other] = await rows("select * from kas_admin_school_create('SMK Batal','batal@example.test')")
  assert.equal(await scalar('select kas_admin_school_invite_set($1,$2)', [other.school_id, '']), 'cancelled')
  assert.equal((await rows('select * from kas_admin_school_invites()')).length, 0)
})
