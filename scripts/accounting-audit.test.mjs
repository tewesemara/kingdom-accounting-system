import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Audit akuntansi: dua tahun buku lengkap (saldo awal, transaksi, penyesuaian, penutup) — neraca saldo, kertas kerja,
// laba rugi, perubahan modal, dan neraca harus seimbang tanpa selisih satu sen pun.
const db = new PGlite()
const guru = '00000000-0000-4000-a700-000000000001'
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
const cents = v => BigInt(Math.round(Number(v) * 100))
const line = (account_code, debit, credit = '0') => ({ account_code, debit, credit })
let company, n = 0
const post = (day, kind, lines) => db.query("select kas_post_entry($1,$2,$3,'x',$4,$5)",
  [company, '44444444-0000-4000-8000-' + String(++n).padStart(12,'0'), day, JSON.stringify(lines), kind])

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
  company = await scalar("select kas_company_file('Jasa Audit','service',2026,null,'SMK Audit','','','','')")
  await db.query('select kas_year($1,2027)',[company])
  // Tahun 1
  await post('2026-01-01','opening',[line('1-1100','50000000'), line('1-2100','12000000'), line('3-1000','0','62000000')])
  await post('2026-03-10','general',[line('1-1100','8000000'), line('1-1300','2000000'), line('4-1000','0','10000000')])
  await post('2026-04-01','general',[line('1-1500','6000000'), line('1-1100','0','6000000')])
  await post('2026-05-01','general',[line('6-1000','3000000'), line('1-1100','0','3000000')])
  await post('2026-06-01','general',[line('3-2000','500000'), line('1-1100','0','500000')])
  await post('2026-12-31','adjusting',[line('6-1100','4500000'), line('1-1500','0','4500000')])
  await post('2026-12-31','adjusting',[line('6-1400','1000000'), line('1-2110','0','1000000')])
  // Penutup tahun 1: pendapatan 10.000.000, beban 8.500.000 → laba 1.500.000; prive 500.000
  await post('2026-12-31','closing',[line('4-1000','10000000'), line('3-9000','0','10000000')])
  await post('2026-12-31','closing',[line('3-9000','8500000'), line('6-1000','0','3000000'), line('6-1100','0','4500000'), line('6-1400','0','1000000')])
  await post('2026-12-31','closing',[line('3-9000','1500000'), line('3-1000','0','1500000')])
  await post('2026-12-31','closing',[line('3-1000','500000'), line('3-2000','0','500000')])
  // Tahun 2
  await post('2027-02-01','general',[line('1-1100','2000000'), line('1-1300','0','2000000')])
  await post('2027-03-01','general',[line('1-1100','7000000'), line('4-1000','0','7000000')])
  await post('2027-03-15','general',[line('6-1200','800000'), line('1-1100','0','800000')])
  await post('2027-12-31','adjusting',[line('6-1100','1500000'), line('1-1500','0','1500000')])
})
after(async () => db.close())

const sum = (list, f) => list.reduce((s, r) => s + f(r), 0n)

test('trial balance always balances (debit = credit) at every date', async () => {
  for (const day of ['2026-01-01','2026-06-30','2026-12-31','2027-03-31','2027-12-31']) {
    const trial = await rows('select * from kas_trial($1,$2)',[company, day])
    assert.equal(sum(trial, r => cents(r.debit)), sum(trial, r => cents(r.credit)), day)
    assert.equal(sum(trial, r => cents(r.net)), 0n, day)
  }
})

test('worksheet for year 2 carries real-account balances and balances in every column pair', async () => {
  const ws = await rows("select * from kas_worksheet($1,'2027-12-31','2027-01-01')",[company])
  const get = code => ws.find(r => r.code === code)
  assert.equal(get('1-1100').unadjusted, '56700000.00')   // 48.500.000 akhir tahun 1 + 2.000.000 + 7.000.000 − 800.000
  assert.equal(get('1-2110').unadjusted, '-1000000.00')
  assert.equal(get('3-1000').unadjusted, '-63000000.00')  // 62.000.000 + 1.500.000 − 500.000
  assert.equal(get('4-1000').unadjusted, '-7000000.00')    // hanya tahun 2
  assert.equal(sum(ws, r => cents(r.unadjusted)), 0n, 'neraca saldo kertas kerja tidak seimbang')
  assert.equal(sum(ws, r => cents(r.adj_debit)), sum(ws, r => cents(r.adj_credit)))
  const adjusted = r => cents(r.unadjusted) + cents(r.adj_debit) - cents(r.adj_credit)
  const nominal = ws.filter(r => !['asset','liability','equity'].includes(r.kind)), real = ws.filter(r => ['asset','liability','equity'].includes(r.kind))
  const profit = -sum(nominal, adjusted)
  assert.equal(profit, 4700000_00n)                         // 7.000.000 − 800.000 − 1.500.000
  assert.equal(sum(real, adjusted) + -profit, 0n, 'kolom neraca tidak seimbang setelah laba ditambahkan')
})

test('year 1 worksheet without a start date matches the full-history trial balance', async () => {
  const ws = await rows("select * from kas_worksheet($1,'2026-12-31',null)",[company])
  assert.equal(sum(ws, r => cents(r.unadjusted)), 0n)
  assert.equal(ws.find(r => r.code === '1-1100').unadjusted, '48500000.00')
})

test('equity statement and balance sheet agree (period lines)', async () => {
  const pl = await rows("select * from kas_period_lines($1,'2027-01-01','2027-12-31')",[company])
  const total = r => cents(r.opening) + cents(r.movement) + cents(r.closing)
  assert.equal(sum(pl, total), 0n)
  const assets = sum(pl.filter(r => r.kind === 'asset'), total)
  const liabilities = -sum(pl.filter(r => r.kind === 'liability'), total)
  const equity = -sum(pl.filter(r => r.kind === 'equity'), total)
  const profit = -sum(pl.filter(r => !['asset','liability','equity'].includes(r.kind)), total)
  assert.equal(assets, liabilities + equity + profit)
  const openingEquity = -sum(pl.filter(r => r.kind === 'equity'), r => cents(r.opening))
  assert.equal(openingEquity, 63000000_00n)
})

test('cash flow for year 2 equals the change in cash', async () => {
  const flows = await rows("select * from kas_cash_flow($1,'2027-01-01','2027-12-31')",[company])
  assert.equal(sum(flows, r => cents(r.amount)), 8200000_00n)  // 56.700.000 − 48.500.000
})
