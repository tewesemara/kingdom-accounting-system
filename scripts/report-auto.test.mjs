import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { basisOf, fillReport } from '../src/reportAuto.ts'

// Laporan keuangan yang terisi otomatis: bila murid memilih semua akun di kelompok yang benar,
// jumlah dan total yang diisi KAS sama persis dengan kunci server, sehingga nilainya penuh.
const db = new PGlite()
const line = (account_code, debit, credit = '0') => ({ account_code, debit, credit })
// Neraca saldo UD Mitra Sejahtera (disederhanakan dan diseimbangkan), termasuk akun pengurang.
const trial = [line('1-1100','85000000'), line('1-1200','42000000'), line('1-1300','64000000'), line('1-2100','40000000'),
  line('1-2110','0','10000000'), line('2-1100','0','35000000'), line('3-1100','0','86500000'),
  line('4-1100','0','420000000'), line('4-1200','6000000'), line('5-1100','265000000'), line('5-1200','0','5000000'),
  line('6-1100','54000000'), line('7-1100','0','2000000'), line('8-1100','2500000')]
const spec = type => ({ type, source: 'key', trial })
before(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
    create table auth.users(id uuid primary key,raw_user_meta_data jsonb,email text,email_confirmed_at timestamptz,created_at timestamptz not null default now(),last_sign_in_at timestamptz,banned_until timestamptz);
    create function auth.uid() returns uuid language sql as $$ select null::uuid $$;`)
  const directory = new URL('../supabase/migrations/', import.meta.url)
  for (const file of (await readdir(directory)).sort()) await db.exec(await readFile(new URL(file, directory), 'utf8'))
})
after(async () => db.close())

const expected = async type => (await db.query('select kas_private.report_expected($1::jsonb, null, null) e', [JSON.stringify(spec(type))])).rows[0].e
const score = async (type, answer) => (await db.query('select kas_private.report_score(kas_private.report_expected($1::jsonb, null, null), $2::jsonb) s',
  [JSON.stringify(spec(type)), JSON.stringify(answer)])).rows[0].s
const basis = basisOf(trial.map(l => ({ code: l.account_code, debit: l.debit, credit: l.credit })), () => undefined)
const picked = rows => ({ rows: rows.map(r => ({ section: r.section, account_code: r.account_code, amount: '' })), totals: {} })

test('laba rugi dan neraca: pilih akun yang benar, jumlah dan total otomatis sama dengan kunci', async () => {
  for (const type of ['income', 'balance']) {
    const key = await expected(type)
    const answer = fillReport(type, picked(key.rows), basis)
    const s = await score(type, answer)
    assert.equal(s.ok, s.possible, `${type}: ${JSON.stringify(s)}`)
  }
})

test('perubahan modal: murid memilih akun modal dan prive, saldonya terisi dari neraca saldo', async () => {
  const key = await expected('equity')
  const empty = fillReport('equity', { rows: [], totals: {} }, basis)
  assert.equal(empty.totals.opening, ''); assert.equal(empty.totals.ending, '')
  const answer = fillReport('equity', { rows: [], totals: {}, picks: { opening: '3-1100' } }, basis)
  assert.equal(answer.totals.opening, key.totals.opening); assert.equal(answer.totals.drawing, key.totals.drawing)
  const s = await score('equity', answer)
  assert.equal(s.ok, s.possible)
  const swapped = fillReport('equity', { rows: [], totals: {}, picks: { opening: '1-1100', drawing: '3-1100' } }, basis)
  const w = await score('equity', swapped)
  assert.equal(w.totals.opening, 'wrong'); assert.equal(w.totals.drawing, 'wrong'); assert.equal(w.totals.ending, 'wrong')
  assert.equal(w.totals.net_income, 'ok')
})

test('akun terlewat membuat laba dan total salah; akun salah kelompok tetap ditandai', async () => {
  const key = await expected('income')
  const answer = fillReport('income', picked(key.rows.filter(r => r.account_code !== '6-1100')), basis)
  const s = await score('income', answer)
  assert.equal(s.totals.net_income, 'wrong')
  assert.deepEqual(s.missing, ['6-1100'])
  const wrongGroup = fillReport('balance', picked((await expected('balance')).rows.map(r => r.account_code === '2-1100' ? { ...r, section: 'asset' } : r)), basis)
  const b = await score('balance', wrongGroup)
  assert.ok(b.rows.includes('section'))
  assert.equal(b.totals.total_assets, 'wrong')
})

test('laporan berantai: laba dari laba rugi murid, modal akhir dari perubahan modal murid', async () => {
  const key = await expected('equity')
  const right = fillReport('equity', { rows: [], totals: {}, picks: { opening: '3-1100' } }, basis, { net_income: key.totals.net_income })
  assert.equal((await score('equity', right)).ok, 4)
  const carried = fillReport('equity', { rows: [], totals: {}, picks: { opening: '3-1100' } }, basis, { net_income: '1000' })
  const w = await score('equity', carried)
  assert.equal(w.totals.net_income, 'wrong'); assert.equal(w.totals.ending, 'wrong'); assert.equal(w.totals.opening, 'ok')
  const waiting = fillReport('equity', { rows: [], totals: {}, picks: { opening: '3-1100' } }, basis, { net_income: null })
  assert.equal(waiting.totals.net_income, ''); assert.equal(waiting.totals.ending, '')
  const balanceKey = await expected('balance')
  const noEquity = fillReport('balance', picked(balanceKey.rows), basis, { ending: null })
  assert.equal(noEquity.totals.ending_equity, ''); assert.equal(noEquity.totals.total_liabilities_equity, '')
  const fromEquity = fillReport('balance', picked(balanceKey.rows), basis, { ending: right.totals.ending })
  const b = await score('balance', fromEquity)
  assert.equal(b.ok, b.possible)
})
