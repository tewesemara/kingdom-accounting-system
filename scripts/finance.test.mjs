import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Tahap 4b Education: kas kecil, saldo akun, aset tetap dan penyusutan, akun obligasi.
const db = new PGlite()
const names = ['guru','ani','budi']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-a100-' + String(i+1).padStart(12,'0')]))
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(name) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name]])
}
const line = (account_code, debit, credit = '0') => ({ account_code, debit, credit })
let company, n = 0
const post = (lines, day, kind = 'general') => scalar('select kas_post_entry($1,$2,$3,$4,$5,$6)',
  [company, '33333333-0000-4000-8000-' + String(++n).padStart(12,'0'), day, 'Transaksi ' + n, JSON.stringify(lines), kind])
const balance = async (code, day = '2026-12-31') => scalar('select kas_account_balance($1,$2,$3)', [company, code, day])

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
  await db.query("select kas_company_file('UD Contoh','trading',2026,null,'SMK Contoh','','','','')")
  const school = await scalar('select id from schools limit 1')
  const classroom = await scalar("select kas_class_by_email($1,'','XI AKL')",[school])
  await db.query("select * from kas_enroll_many($1,'{ani@example.test}','service',2026)",[classroom])
  company = await scalar('select id from companies where practice_student=$1',[users.ani])
  await acting('ani')
  await db.query('select kas_year($1,2027)',[company]).catch(() => {})
  await post([line('1-1100','100000000'), line('3-1000','0','100000000')], '2026-01-02')
})
after(async () => db.close())

test('bond and interest payable accounts exist for every template', async () => {
  await acting('ani')
  const codes = (await rows("select code, normal_balance from chart_of_accounts where company_id=$1 and code in ('2-1400','2-2200','2-2210','2-2220') order by code",[company]))
  assert.deepEqual(codes.map(r => r.code), ['2-1400','2-2200','2-2210','2-2220'])
  assert.equal(codes.find(r => r.code === '2-2210').normal_balance, 'debit')
})

test('petty cash imprest: vouchers, status, and replenishment journal', async () => {
  await acting('ani')
  await post([line('1-1110','1000000'), line('1-1100','0','1000000')], '2026-02-01')
  await scalar("select kas_petty_add($1,'2026-02-03','BKK-01','Beli ATK','6-1300',150000)",[company])
  await scalar("select kas_petty_add($1,'2026-02-05','BKK-02','Ongkos kirim','6-1900',75000)",[company])
  const extra = await scalar("select kas_petty_add($1,'2026-02-06','BKK-03','Fotokopi','6-1300',25000)",[company])
  await assert.rejects(db.query("select kas_petty_add($1,'2026-02-06','','Tarik kas','1-1100',1000)",[company]), /invalid_account/)
  let status = (await rows("select * from kas_petty_status($1,'2026-02-28')",[company]))[0]
  assert.deepEqual(status, { fund: '1000000.00', spent: '250000.00', on_hand: '750000.00' })
  await db.query('select kas_petty_delete($1,$2)',[company, extra])
  await assert.rejects(db.query("select kas_petty_replenish($1,'2026-02-28','2-1100')",[company]), /invalid_input/)
  const entry = await scalar("select kas_petty_replenish($1,'2026-02-28','1-1100')",[company])
  const lines = await rows('select account_code, debit::text, credit::text from journal_lines where entry_id=$1 order by line_no',[entry])
  assert.deepEqual(lines, [{ account_code:'6-1300', debit:'150000.00', credit:'0.00' }, { account_code:'6-1900', debit:'75000.00', credit:'0.00' },
    { account_code:'1-1100', debit:'0.00', credit:'225000.00' }])
  status = (await rows("select * from kas_petty_status($1,'2026-02-28')",[company]))[0]
  assert.deepEqual(status, { fund: '1000000.00', spent: '0.00', on_hand: '1000000.00' })
  await assert.rejects(db.query("select kas_petty_replenish($1,'2026-02-28','1-1100')",[company]), /nothing_to_post/)
  assert.equal(await balance('1-1100','2026-02-28'), '98775000.00')
})

test('fixed asset schedules: straight line with partial first year, double declining, sum of years', async () => {
  await acting('ani')
  const save = (code, date, cost, residual, life, method) => scalar("select kas_asset_save($1,$2,'Aset '||$2,$3,$4,$5,$6,$7,'1-2100','1-2110','6-1400')",
    [company, code, date, cost, residual, life, method])
  const sl = await save('AT-01','2026-04-01',12000000,0,4,'straight_line')
  const schedule = await rows('select year, amount, accumulated, book_value from kas_asset_schedule($1,$2)',[company, sl])
  assert.deepEqual(schedule.map(r => [r.year, r.amount]), [[2026,'2250000.00'],[2027,'3000000.00'],[2028,'3000000.00'],[2029,'3000000.00'],[2030,'750000.00']])
  assert.equal(schedule.at(-1).book_value, '0.00')
  const ddb = await save('AT-02','2026-01-10',10000000,1000000,4,'declining')
  assert.deepEqual((await rows('select amount from kas_asset_schedule($1,$2)',[company, ddb])).map(r => r.amount),
    ['5000000.00','2500000.00','1250000.00','250000.00'])
  const syd = await save('AT-03','2026-01-01',11000000,1000000,4,'sum_years')
  assert.deepEqual((await rows('select amount from kas_asset_schedule($1,$2)',[company, syd])).map(r => r.amount),
    ['4000000.00','3000000.00','2000000.00','1000000.00'])
  await assert.rejects(save('AT-04','2026-01-01',1000,1000,4,'straight_line'), /invalid_input/)
  await assert.rejects(db.query("select kas_asset_save($1,'X','X','2026-01-01',100,0,2,'straight_line','1-0000','1-2110','6-1400')",[company]), /invalid_account/)
})

test('posting depreciation creates one adjusting entry per year', async () => {
  await acting('ani')
  const asset = await scalar("select id from fixed_assets where company_id=$1 and code='AT-01'",[company])
  const entry = await scalar('select kas_asset_depreciate($1,$2,2026)',[company, asset])
  const head = (await rows('select entry_date::text, kind from journal_entries where id=$1',[entry]))[0]
  assert.deepEqual(head, { entry_date: '2026-12-31', kind: 'adjusting' })
  assert.equal(await balance('1-2110'), '-2250000.00')
  await assert.rejects(db.query('select kas_asset_depreciate($1,$2,2026)',[company, asset]), /already_posted/)
  await assert.rejects(db.query('select kas_asset_depreciate($1,$2,2040)',[company, asset]), /nothing_to_post/)
  await assert.rejects(db.query('select kas_asset_delete($1,$2)',[company, asset]), /already_posted/)
  assert.equal((await rows('select entry_id from kas_asset_schedule($1,$2) where year=2026',[company, asset]))[0].entry_id, entry)
  await acting('budi')
  await assert.rejects(db.query('select kas_asset_depreciate($1,$2,2027)',[company, asset]), /not_allowed/)
  assert.equal((await rows('select * from fixed_assets')).length, 0)
})

test('opening accumulated depreciation for an older asset spreads the remaining value over later years', async () => {
  await acting('ani')
  const old = await scalar("select kas_asset_save($1,'AT-05','Kendaraan lama','2022-01-01',10000000,0,5,'straight_line','1-2100','1-2110','6-1400')",[company])
  const plan = async () => (await rows('select year, amount, accumulated, opening from kas_asset_schedule($1,$2)',[company, old]))
    .map(r => [r.year, r.amount, r.opening])
  await db.query('select kas_asset_opening($1,$2,2024,null)',[company, old])
  assert.deepEqual(await plan(), [[2024,'6000000.00',true],[2025,'2000000.00',false],[2026,'2000000.00',false]])
  await db.query('select kas_asset_opening($1,$2,2024,7000000)',[company, old])
  assert.deepEqual(await plan(), [[2024,'7000000.00',true],[2025,'1500000.00',false],[2026,'1500000.00',false]])
  await assert.rejects(db.query('select kas_asset_opening($1,$2,2021,0)',[company, old]), /invalid_input/)
  await assert.rejects(db.query('select kas_asset_opening($1,$2,2024,10000001)',[company, old]), /invalid_input/)
  await assert.rejects(db.query('select kas_asset_depreciate($1,$2,2024)',[company, old]), /nothing_to_post/)
  await db.query('select kas_asset_opening($1,$2,null,null)',[company, old])
  assert.equal((await plan()).length, 5)
  await db.query('select kas_asset_opening($1,$2,2024,7000000)',[company, old])
})

test('journal lines that debit a fixed asset account are suggested as new assets until registered or skipped', async () => {
  await acting('ani')
  const entry = await post([line('1-2100','6000000'), line('1-2100','2500000'), line('1-1100','0','8500000')], '2026-03-01')
  const candidates = async () => (await rows('select entry_id, line_no, entry_date::text, account_code, amount from kas_asset_candidates($1)',[company]))
  const found = await candidates()
  assert.deepEqual(found.map(c => [c.line_no, c.entry_date, c.account_code, c.amount]), [[1,'2026-03-01','1-2100','6000000.00'],[2,'2026-03-01','1-2100','2500000.00']])
  const laptop = await scalar("select kas_asset_save($1,'AT-06','Laptop','2026-03-01',6000000,0,4,'straight_line','1-2100','1-2110','6-1400')",[company])
  await db.query('select kas_asset_link($1,$2,$3,1)',[company, laptop, entry])
  assert.deepEqual((await candidates()).map(c => c.line_no), [2])
  await assert.rejects(db.query('select kas_asset_link($1,$2,$3,3)',[company, laptop, entry]), /invalid_input/)
  await db.query('select kas_asset_skip($1,$2,2,true)',[company, entry])
  assert.equal((await candidates()).length, 0)
  await db.query('select kas_asset_skip($1,$2,2,false)',[company, entry])
  assert.equal((await candidates()).length, 1)
  await acting('budi')
  await assert.rejects(db.query('select kas_asset_skip($1,$2,2,true)',[company, entry]), /not_allowed/)
  assert.equal((await rows('select * from kas_asset_candidates($1)',[company])).length, 0)
})

test('opening balance journal supplies the asset value and its accumulated depreciation', async () => {
  await acting('guru')
  const before = new Set((await rows('select id from companies')).map(r => r.id))
  await db.query("select kas_company_file('UD Saldo Awal','trading',2026,null,'SMK Contoh','','','','')")
  const own = (await rows('select id from companies')).map(r => r.id).find(id => !before.has(id))
  const opening = await scalar('select kas_post_entry($1,$2,$3,$4,$5,$6)', [own, '44444444-0000-4000-8000-000000000001', '2026-01-01', 'Saldo awal',
    JSON.stringify([line('1-2200','40000000'), line('1-2210','0','15000000'), line('3-1000','0','25000000')]), 'opening'])
  const found = (await rows('select entry_id, line_no, kind, account_code, amount from kas_asset_candidates($1) where entry_id=$2',[own, opening]))
  assert.deepEqual(found.map(c => [c.kind, c.account_code, c.amount]), [['opening','1-2200','40000000.00']])
  const truck = await scalar("select kas_asset_save($1,'AT-07','Truk','2023-01-01',40000000,0,8,'straight_line','1-2200','1-2210','6-1400')",[own])
  await db.query('select kas_asset_link($1,$2,$3,$4)',[own, truck, opening, found[0].line_no])
  const plan = (await rows('select year, amount, opening from kas_asset_schedule($1,$2)',[own, truck]))
  assert.deepEqual(plan.slice(0, 2).map(r => [r.year, r.amount, r.opening]), [[2025,'15000000.00',true],[2026,'5000000.00',false]])
  assert.equal(plan.length, 6)
  assert.equal((await rows('select * from kas_asset_candidates($1) where entry_id=$2',[own, opening])).length, 0)
  // aset kedua di akun akumulasi yang sama: akumulasi memakai jadwal karena saldo awal akunnya gabungan
  const pickup = await scalar("select kas_asset_save($1,'AT-08','Pikap','2024-01-01',10000000,0,5,'straight_line','1-2200','1-2210','6-1400')",[own])
  assert.equal(await scalar('select kas_asset_opening_from_books($1,$2)',[own, pickup]), 'schedule')
  assert.equal((await rows('select amount from kas_asset_schedule($1,$2) where opening',[own, pickup]))[0].amount, '4000000.00')
  const fresh = await scalar("select kas_asset_save($1,'AT-09','Motor','2026-02-01',10000000,0,5,'straight_line','1-2200','1-2210','6-1400')",[own])
  await assert.rejects(db.query('select kas_asset_opening_from_books($1,$2)',[own, fresh]), /acquired_after_opening/)
})
