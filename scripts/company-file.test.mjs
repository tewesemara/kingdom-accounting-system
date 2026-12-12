import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Wizard "Buat perusahaan baru" (gaya MYOB): perusahaan, informasi, daftar akun, dan tahun buku dalam satu langkah.
const db = new PGlite()
const names = ['guru','lain','siswa']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-e000-' + String(i+1).padStart(12,'0')]))
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(name) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name]])
}
const file = (name, template, year, org, school, address = '', phone = '', email = '', tax = '') =>
  scalar('select kas_company_file($1,$2,$3,$4,$5,$6,$7,$8,$9)', [name, template, year, org, school, address, phone, email, tax])
let first, org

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
    [users[name],JSON.stringify({ display_name:name }),name+'@example.test'])
})
after(async () => db.close())

test('new company file creates the school, company profile, accounts and an open fiscal year', async () => {
  await acting('guru')
  first = await file('UD Sumber Rezeki', 'trading', 2026, null, 'SMK Negeri 1 Contoh', 'Jl. Merdeka 1, Denpasar', '0361-123', 'ud@contoh.id', '01.234.567.8-901.000')
  const company = (await rows('select name,template,address,phone,email,tax_id,organization_id from companies where id=$1',[first]))[0]
  assert.equal(company.name, 'UD Sumber Rezeki'); assert.equal(company.template, 'trading')
  assert.equal(company.address, 'Jl. Merdeka 1, Denpasar'); assert.equal(company.tax_id, '01.234.567.8-901.000')
  org = company.organization_id
  assert.equal(await scalar('select name from schools where organization_id=$1',[org]), 'SMK Negeri 1 Contoh')
  assert.equal(Number(await scalar('select count(*) from accounting_periods where company_id=$1 and year=2026',[first])), 12)
  assert.equal(Number(await scalar("select count(*) from chart_of_accounts where company_id=$1 and code in ('1-1700','5-1100','1-1110')",[first])), 3)
  assert.equal(await scalar('select role_id from company_members where company_id=$1 and user_id=$2',[first,users.guru]), 'school_admin')
})

test('a second company can be added to the same school; other users cannot use it', async () => {
  await acting('guru')
  const second = await file('CV Jasa Bersih', 'service', 2027, org, null)
  assert.equal(await scalar('select organization_id from companies where id=$1',[second]), org)
  assert.equal(Number(await scalar('select count(*) from schools where organization_id=$1',[org])), 1)
  await acting('lain')
  await assert.rejects(file('Bukan Milik', 'service', 2026, org, null), /not_allowed/)
  await assert.rejects(file('', 'service', 2026, null, 'X'), /invalid_input/)
  await assert.rejects(file('A', 'service', 2026, null, ''), /invalid_input/)
  await assert.rejects(file('A', 'retail', 2026, null, 'X'), /invalid_input/)
})

test('company information can be edited by its admin only', async () => {
  await acting('guru')
  await db.query("select kas_company_profile($1,'UD Sumber Rezeki Baru','Jl. Baru 2','0361-999','baru@contoh.id','')",[first])
  assert.equal(await scalar('select name from companies where id=$1',[first]), 'UD Sumber Rezeki Baru')
  await acting('lain')
  await assert.rejects(db.query("select kas_company_profile($1,'X','','','','')",[first]), /not_allowed/)
})
