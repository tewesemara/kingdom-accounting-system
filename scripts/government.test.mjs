import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Tahap 5b Education: template instansi pemerintah (SAP akrual), jurnal LO + LRA, anggaran.
const db = new PGlite()
const names = ['guru','siswa','luar']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-a300-' + String(i+1).padStart(12,'0')]))
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(name) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name]])
}
const line = (account_code, debit, credit = '0') => ({ account_code, debit, credit })
let company, practice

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
  await acting('guru')
  company = await scalar("select kas_company_file('Dinas Pendidikan Kota Contoh','government',2026,null,'SMK Contoh','','','','')")
  const school = await scalar('select id from schools limit 1')
  const classroom = await scalar("select kas_class_by_email($1,'','XII AKL')",[school])
  await db.query("select * from kas_enroll_many($1,'{siswa@example.test}','government',2026)",[classroom])
  practice = await scalar('select id from companies where practice_student=$1',[users.siswa])
})
after(async () => db.close())

test('government template seeds SAP accounts only, for teachers and student practice companies', async () => {
  await acting('guru')
  const kinds = await rows("select kind, count(*)::int n from chart_of_accounts where company_id=$1 group by kind order by kind",[company])
  assert.deepEqual(kinds.map(r => r.kind), ['asset','equity','expense','liability','lra_expense','lra_revenue','lra_sal','revenue'])
  assert.equal(Number(await scalar("select count(*) from chart_of_accounts where company_id=$1 and code in ('3-2000','1-1110','5-1000','1-1800')",[company])), 2)
  await acting('siswa')
  assert.equal(await scalar("select name from chart_of_accounts where company_id=$1 and code='8-2000'",[practice]), 'Belanja Barang dan Jasa')
})

test('a cash expenditure posts LO and LRA lines in one balanced entry; budgets feed the LRA', async () => {
  await acting('siswa')
  await db.query("select kas_post_entry($1,gen_random_uuid(),'2026-02-10','Belanja ATK tunai',$2,'general')",[practice, JSON.stringify([
    line('6-2000','2500000'), line('1-1110','0','2500000'), line('8-2000','2500000'), line('9-1000','0','2500000')])])
  await db.query("select kas_post_entry($1,gen_random_uuid(),'2026-02-15','Penerimaan retribusi',$2,'general')",[practice, JSON.stringify([
    line('1-1120','4000000'), line('4-2000','0','4000000'), line('9-1000','4000000'), line('7-2000','0','4000000')])])
  await db.query("select kas_budget_set($1,2026,'8-2000',10000000)",[practice])
  await db.query("select kas_budget_set($1,2026,'7-2000',15000000)",[practice])
  await db.query("select kas_budget_set($1,2026,'7-2000',12000000)",[practice])
  assert.deepEqual(await rows('select account_code, amount::text from government_budgets where company_id=$1 order by account_code',[practice]),
    [{ account_code:'7-2000', amount:'12000000.00' }, { account_code:'8-2000', amount:'10000000.00' }])
  await assert.rejects(db.query("select kas_budget_set($1,2026,'6-2000',1000)",[practice]), /invalid_account/)
  await db.query("select kas_budget_set($1,2026,'8-2000',0)",[practice])
  assert.equal(Number(await scalar('select count(*) from government_budgets where company_id=$1',[practice])), 1)
  const lines = await rows("select code, movement from kas_period_lines($1,'2026-01-01','2026-12-31') where code in ('7-2000','8-2000','9-1000') order by code",[practice])
  assert.deepEqual(lines.map(r => [r.code, r.movement]), [['7-2000','-4000000.00'],['8-2000','2500000.00'],['9-1000','1500000.00']])
  await acting('luar')
  await assert.rejects(db.query("select kas_budget_set($1,2026,'8-2000',1000)",[practice]), /not_allowed/)
})
