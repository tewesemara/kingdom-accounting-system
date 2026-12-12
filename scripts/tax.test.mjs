import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Tahap 5 Education: akun pajak dan manufaktur, mutasi akun per periode.
const db = new PGlite()
const guru = '00000000-0000-4000-a200-000000000001'
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
let company, factory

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
  await db.query("insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,'{\"display_name\":\"guru\"}','guru@example.test',now())",[guru])
  await db.exec('set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[guru])
  company = await scalar("select kas_company_file('UD Pajak','trading',2026,null,'SMK Pajak','','','','')")
  const org = await scalar('select organization_id from companies where id=$1',[company])
  factory = await scalar("select kas_company_file('PT Pabrik','manufacturing',2026,$1,null,'','','','')",[org])
})
after(async () => db.close())

test('tax accounts exist for every template and applied overhead only for manufacturing', async () => {
  const codes = async (id) => (await rows("select code from chart_of_accounts where company_id=$1 and code in ('1-1800','1-1900','2-1500','2-1600','2-1700','2-1800','5-3900') order by code",[id])).map(r => r.code)
  assert.deepEqual(await codes(company), ['1-1800','1-1900','2-1500','2-1600','2-1700','2-1800'])
  assert.deepEqual(await codes(factory), ['1-1800','1-1900','2-1500','2-1600','2-1700','2-1800','5-3900'])
  assert.equal(await scalar("select normal_balance from chart_of_accounts where company_id=$1 and code='5-3900'",[factory]), 'credit')
})

test('account movement sums debits and credits within the period only', async () => {
  const post = (id, day, lines) => db.query("select kas_post_entry($1,gen_random_uuid(),$2,'x',$3,'general')",[company, day, JSON.stringify(lines)])
  await post(1, '2026-03-05', [{ account_code:'1-1100', debit:'11100000', credit:'0' }, { account_code:'4-1000', debit:'0', credit:'10000000' }, { account_code:'2-1500', debit:'0', credit:'1100000' }])
  await post(2, '2026-03-10', [{ account_code:'5-1100', debit:'5000000', credit:'0' }, { account_code:'1-1800', debit:'550000', credit:'0' }, { account_code:'1-1100', debit:'0', credit:'5550000' }])
  await post(3, '2026-04-02', [{ account_code:'1-1100', debit:'1110000', credit:'0' }, { account_code:'4-1000', debit:'0', credit:'1000000' }, { account_code:'2-1500', debit:'0', credit:'110000' }])
  assert.deepEqual((await rows("select * from kas_account_movement($1,'2-1500','2026-03-01','2026-03-31')",[company]))[0], { debit:'0.00', credit:'1100000.00' })
  assert.deepEqual((await rows("select * from kas_account_movement($1,'1-1800','2026-03-01','2026-03-31')",[company]))[0], { debit:'550000.00', credit:'0.00' })
})
