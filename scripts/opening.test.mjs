import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Menu Saldo awal ala MYOB: satu jurnal saldo awal yang bisa disimpan ulang, dengan rincian pelanggan/pemasok.
const db = new PGlite()
const names = ['school','teacher','ani','budi']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-d000-' + String(i+1).padStart(12,'0')]))
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(name) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name]])
}
const line = (account_code, debit, credit = '0', contact_id) => ({ account_code, debit, credit, ...(contact_id ? { contact_id } : {}) })
let company, other, customer, customer2, supplier, n = 0
const save = (lines, day = '2026-01-01', target = company) => scalar('select kas_opening_save($1,$2,$3,$4)', [target, day, 'Saldo awal', JSON.stringify(lines)])
const post = (lines, day, kind = 'general') => scalar('select kas_post_entry($1,$2,$3,$4,$5,$6)',
  [company, '22222222-0000-4000-8000-' + String(++n).padStart(12,'0'), day, 'Transaksi ' + n, JSON.stringify(lines), kind])
const trial = async day => Object.fromEntries((await rows('select code,net from kas_trial($1,$2)', [company, day]))
  .filter(r => Number(r.net) !== 0).map(r => [r.code, r.net]))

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
  for (const file of (await readdir(directory)).sort()) await db.exec(await readFile(new URL(file,directory),'utf8'))
  await db.exec("create or replace function kas_private.can_open_school() returns boolean language sql as 'select true'")
  for (const name of names) await db.query('insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,$2,$3,now())',
    [users[name],JSON.stringify({ display_name:name }),name+'@example.test'])
  await acting('school')
  await db.query("select kas_company('SMK','service','education')")
  const school = await scalar('select id from schools limit 1')
  const classroom = await scalar("select kas_class($1,$2,'XI AK 2')",[school,users.teacher])
  await acting('teacher')
  await db.query("select * from kas_enroll_many($1,'{ani@example.test,budi@example.test}','trading',2026)",[classroom])
  company = await scalar('select id from companies where practice_student=$1',[users.ani])
  other = await scalar('select id from companies where practice_student=$1',[users.budi])
  await acting('ani')
  customer = await scalar("select kas_contact_save($1,null,'customer','P01','Toko Sinar')",[company])
  customer2 = await scalar("select kas_contact_save($1,null,'customer','P02','Toko Bulan')",[company])
  supplier = await scalar("select kas_contact_save($1,null,'supplier','S01','PT Grosir')",[company])
})
after(async () => db.close())

test('opening balance form becomes one opening journal that feeds the trial balance and subsidiary ledgers', async () => {
  await acting('ani')
  await save([line('1-1100','5000000'), line('1-1300','2000000','0',customer), line('1-1300','1000000','0',customer2),
    line('1-2100','4000000'), line('1-2110','0','1000000'), line('2-1100','0','1500000',supplier), line('3-1000','0','9500000')])
  assert.equal(await scalar("select count(*)::int from journal_entries where company_id=$1 and kind='opening'",[company]),1)
  assert.equal(await scalar('select count(*)::int from opening_balances where company_id=$1',[company]),7)
  // Transaksi bulan berjalan: neraca saldo akhir = saldo awal + jurnal.
  await post([line('1-1100','1500000'), line('1-1300','0','1500000',customer)],'2026-01-10')
  await post([line('1-1300','3000000','0',customer2), line('4-1000','0','3000000')],'2026-01-15')
  assert.deepEqual(await trial('2026-01-31'), {
    '1-1100':'6500000.00','1-1300':'4500000.00','1-2100':'4000000.00','1-2110':'-1000000.00',
    '2-1100':'-1500000.00','3-1000':'-9500000.00','4-1000':'-3000000.00' })
  const receivable = await rows("select contact_code,running from kas_subledger($1,'customer','2026-01-31')",[company])
  const last = Object.fromEntries(receivable.map(r => [r.contact_code, r.running]))
  assert.deepEqual(last, { P01:'500000.00', P02:'4000000.00' })
})

test('opening balance can be saved again after transactions exist, replacing the old one', async () => {
  await acting('ani')
  const before = await scalar("select id from journal_entries where company_id=$1 and kind='opening'",[company])
  await save([line('1-1100','6000000'), line('1-1300','2000000','0',customer), line('3-1000','0','8000000')])
  const entries = await rows("select id from journal_entries where company_id=$1 and kind='opening'",[company])
  assert.equal(entries.length,1)
  assert.notEqual(entries[0].id,before)
  assert.equal((await trial('2026-01-31'))['1-1100'],'7500000.00')
  assert.equal(await scalar("select count(*)::int from audit_logs where company_id=$1 and action='opening_saved'",[company]),2)
})

test('opening balance rules: January 1, balanced, balance-sheet accounts, matching contacts, permissions', async () => {
  await acting('ani')
  await assert.rejects(save([line('1-1100','1'), line('3-1000','0','1')],'2026-02-01'),/invalid_opening/)
  await assert.rejects(save([line('1-1100','2'), line('3-1000','0','1')]),/unbalanced/)
  await assert.rejects(save([line('1-1100','1'), line('4-1000','0','1')]),/invalid_opening/)
  await assert.rejects(save([line('1-1300','1','0',supplier), line('3-1000','0','1')]),/invalid_contact/)
  await assert.rejects(save([line('1-1100','1','0',customer), line('3-1000','0','1')]),/invalid_contact/)
  await assert.rejects(save([line('1-1100','1','1'), line('3-1000','0','1')]),/invalid_amount/)
  await assert.rejects(save([line('1-1100','1'), line('3-1000','0','1')],'2027-01-01'),/missing_period/)
  await acting('budi')
  await assert.rejects(save([line('1-1100','1'), line('3-1000','0','1')]),/not_allowed/)
  await save([line('1-1100','1'), line('3-1000','0','1')],'2026-01-01',other)
  assert.equal(await scalar("select count(*)::int from journal_entries where kind='opening'"),1)
})

test('a journal before the new opening date blocks it, and a locked January blocks changes', async () => {
  await db.exec('reset role')
  await db.query("insert into fiscal_years values($1,2027)",[company])
  await db.query("insert into accounting_periods(company_id,year,month) select $1,2027,m from generate_series(1,12) m",[company])
  await acting('ani')
  await assert.rejects(save([line('1-1100','1'), line('3-1000','0','1')],'2027-01-01'),/opening_after_entries/)
  await db.exec('reset role')
  await db.query("update accounting_periods set locked=true where company_id=$1 and year=2026 and month=1",[company])
  await acting('ani')
  await assert.rejects(save([line('1-1100','1'), line('3-1000','0','1')]),/locked_period/)
  await assert.rejects(save([]),/locked_period/)
})

test('saving an empty list removes the opening balance', async () => {
  await acting('budi')
  assert.equal(await save([],'2026-01-01',other),null)
  assert.equal(await scalar("select count(*)::int from journal_entries where company_id=$1",[other]),0)
  // Setelah dihapus, jurnal saldo awal biasa kembali bisa diposting sebagai jurnal pertama.
  await db.query("select kas_post_entry($1,'44444444-0000-4000-8000-000000000001','2026-01-01','Saldo awal',$2,'opening')",
    [other, JSON.stringify([line('1-1100','10'), line('3-1000','0','10')])])
})
