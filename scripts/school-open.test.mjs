import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// kas_052: admin sekolah yang disetujui membuat sekolah dengan nama saja, tanpa perusahaan.
const db = new PGlite()
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query, args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const id = n => `00000000-0000-4000-ad52-00000000000${n}`
const admin = id(1), menunggu = id(2), murid = id(3)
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
  await addUser(admin, 'Pak Admin', 'school_admin', 'admin@example.test')
  await addUser(menunggu, 'Bu Menunggu', 'school_admin', 'tunggu@example.test')
  await addUser(murid, 'Ani', 'student', 'ani@example.test')
  await db.exec('reset role')
  await db.query("update public.profiles set approval = 'approved' where id = $1", [admin])
})
after(async () => db.close())

test('an approved school admin opens a school by name only, with a join code and no company', async () => {
  await acting(admin)
  const [made] = await rows("select * from kas_school_open('  SMK Negeri 1 Denpasar ')")
  assert.match(made.join_code, /^[A-Z0-9]{4,}$/)
  assert.equal(await scalar('select name from public.schools where id = $1', [made.school_id]), 'SMK Negeri 1 Denpasar')
  await db.exec('reset role')
  assert.equal(await scalar('select count(*)::int from public.companies c join public.schools s on s.organization_id = c.organization_id where s.id = $1', [made.school_id]), 0)
  assert.equal(await scalar('select o.owner_id from public.schools s join public.organizations o on o.id = s.organization_id where s.id = $1', [made.school_id]), admin)
  // Pemilik sekolah langsung bisa membuat kelas di sekolah itu.
  await acting(admin)
  const kelas = await scalar("select kas_class_by_email($1, '', 'X AKL 1')", [made.school_id])
  assert.ok(kelas)
})

test('the same name twice is refused, bad names are refused', async () => {
  await acting(admin)
  await assert.rejects(db.query("select * from kas_school_open('smk negeri 1 denpasar')"), /duplicate/)
  await assert.rejects(db.query("select * from kas_school_open('   ')"), /invalid_input/)
})

test('unapproved admins and students cannot open a school', async () => {
  for (const who of [menunggu, murid]) {
    await acting(who)
    await assert.rejects(db.query("select * from kas_school_open('SMK Lain')"), /approval_required/)
  }
})
