import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Peran akun (Guru/Murid) yang dipilih saat mendaftar.
const db = new PGlite()
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const user = n => `00000000-0000-4000-ab00-00000000000${n}`
async function signUp(n, meta) {
  await db.exec('reset role')
  await db.query('insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,$2,$3,now())', [user(n), meta, `u${n}@example.test`])
}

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
})
after(async () => db.close())

test('email sign-up stores the chosen role; unknown roles are ignored', async () => {
  await signUp(1, { display_name: 'Bu Guru', role: 'teacher' })
  await signUp(2, { display_name: 'Murid', role: 'student' })
  await signUp(3, { display_name: 'Aneh', role: 'owner' })
  const roles = await rows('select display_name, account_role from public.profiles order by display_name')
  assert.deepEqual(roles.map(r => [r.display_name, r.account_role]), [['Aneh', null], ['Bu Guru', 'teacher'], ['Murid', 'student']])
})

test('an account without a role (Google) picks it once and cannot change it', async () => {
  await signUp(4, { full_name: 'Google User' })
  await acting(user(4))
  assert.equal(await scalar('select account_role from profiles where id=$1', [user(4)]), null)
  await assert.rejects(db.query("select kas_account_role('admin')"), /invalid_input/)
  await db.query("select kas_account_role('student')")
  assert.equal(await scalar('select account_role from profiles where id=$1', [user(4)]), 'student')
  await assert.rejects(db.query("select kas_account_role('teacher')"), /invalid_input/)
  await acting(user(1))
  await assert.rejects(db.query("select kas_account_role('student')"), /invalid_input/)
})
