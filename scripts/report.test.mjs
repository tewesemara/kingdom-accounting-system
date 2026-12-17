import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Soal "Susun laporan keuangan": murid menyusun laporan, KAS mengoreksi per baris terhadap laporan otomatis.
const db = new PGlite()
const names = ['school','teacher','ani','budi','other']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-9000-' + String(i+1).padStart(12,'0')]))
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(name) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name]])
}
const line = (account_code, debit, credit = '0') => ({ account_code, debit, credit })
const caseItem = (prompt, tx_date, lines, points = '10') => ({ kind: 'case', prompt, tx_date, points, answer: { lines } })
const period = { source: 'student', from: '2026-01-01', to: '2026-12-31' }
const reportItem = (type, report = period, points = '20') => ({ kind: 'report', prompt: 'Susun laporan ' + type, points, report: { type, ...report } })
const journals = [
  caseItem('Setor modal tunai 10.000.000','2026-01-02',[line('1-1100','10000000'),line('3-1000','0','10000000')]),
  caseItem('Pendapatan jasa tunai 2.000.000','2026-01-05',[line('1-1100','2000000'),line('4-1000','0','2000000')]),
  caseItem('Bayar sewa 1.000.000','2026-01-10',[line('6-1100','1000000'),line('1-1100','0','1000000')]),
  caseItem('Prive 500.000','2026-01-20',[line('3-2000','500000'),line('1-1100','0','500000')]),
]
let classroom, assignment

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
    [users[name],JSON.stringify({ display_name:name, edition:'education' }),name+'@example.test'])
  await acting('school')
  await db.query("select kas_company('SMK','service','education')")
  const school = await scalar('select id from schools limit 1')
  classroom = await scalar("select kas_class($1,$2,'XI AK 1')",[school,users.teacher])
  await acting('teacher')
  await db.query("select kas_enroll($1,$2,'Jasa Ani','service',2026)",[classroom,users.ani])
  await db.query("select kas_enroll($1,$2,'Jasa Budi','service',2026)",[classroom,users.budi])
})
after(async () => db.close())

test('teacher saves report questions; invalid specs are rejected', async () => {
  await acting('teacher')
  const bad = [reportItem('cashflow'), reportItem('income', { source: 'student', from: '2026-12-31', to: '2026-01-01' }),
    reportItem('income', { source: 'key', trial: [line('1-1100','5'),line('3-1000','0','4')] })]
  for (const item of bad) await assert.rejects(db.query("select kas_assignment_save(null,$1,'x','',null,0,$2)",[classroom,JSON.stringify([item])]),/invalid_item/)
  assignment = await scalar("select kas_assignment_save(null,$1,'Siklus lengkap','',null,0,$2)",[classroom,JSON.stringify([
    ...journals, reportItem('income'), reportItem('equity'), reportItem('balance'), reportItem('worksheet')])])
  const saved = await rows('select item_no, kind, report from assignment_items where assignment_id=$1 and kind=$2 order by item_no',[assignment,'report'])
  assert.deepEqual(saved.map(r => r.report.type), ['income','equity','balance','worksheet'])
  assert.equal(saved[0].report.show_trial, true)
  await db.query("select kas_assignment_status($1,'published')",[assignment])
})

test('a correct report earns full points, mistakes are marked per row', async () => {
  await acting('ani')
  const answers = Object.fromEntries(journals.map((j, i) => [i + 1, { lines: j.answer.lines }]))
  answers[5] = { report: { rows: [
    { section: 'revenue', account_code: '4-1000', amount: '2000000' },
    { section: 'expense', account_code: '6-1100', amount: '1000000' }], totals: { net_income: '1000000' } } }
  answers[6] = { report: { rows: [], totals: { opening: '10000000', net_income: '1000000', drawing: '500000', ending: '10500000' } } }
  answers[7] = { report: { rows: [
    { section: 'asset', account_code: '1-1100', amount: '10000000' },      // jumlah salah (seharusnya 10.500.000)
    { section: 'liability', account_code: '6-1100', amount: '1000000' }],  // akun beban tidak termasuk neraca
    totals: { total_assets: '10500000', total_liabilities: '0', ending_equity: '10500000', total_liabilities_equity: '10500000' } } }
  answers[8] = { report: { rows: [
    { section: 'nr_d', account_code: '1-1100', amount: '10500000' },
    { section: 'nr_k', account_code: '3-1000', amount: '10000000' },
    { section: 'nr_d', account_code: '3-2000', amount: '500000' },
    { section: 'lr_d', account_code: '4-1000', amount: '2000000' },        // salah kolom
    { section: 'lr_d', account_code: '6-1100', amount: '1000000' }], totals: { net_income: '1000000' } } }
  await db.query('select kas_answer_submit($1,$2)',[assignment,JSON.stringify(answers)])
  const items = Object.fromEntries((await rows('select item_no, earned, possible, correct, detail from submission_items where assignment_id=$1 and student_id=$2',[assignment,users.ani]))
    .map(r => [r.item_no, r]))
  assert.equal(items[5].correct, true); assert.equal(Number(items[5].earned), 20)
  assert.equal(items[6].correct, true)
  assert.deepEqual(items[7].detail.rows, ['amount','extra'])
  assert.deepEqual(items[7].detail.totals, { total_assets: 'ok', total_liabilities: 'ok', ending_equity: 'ok', total_liabilities_equity: 'ok' })
  assert.equal(items[7].detail.possible, 6)                                // 1 akun + 1 baris lebih + 4 total
  assert.equal(Number(items[7].earned), Math.round(20 * 4 / 6 * 100) / 100)
  assert.deepEqual(items[8].detail.rows, ['ok','ok','ok','section','ok'])
  assert.deepEqual(items[8].detail.missing, [])
})

test('reports follow the student own journals, so a journal error is not punished twice', async () => {
  await acting('budi')
  const answers = Object.fromEntries(journals.map((j, i) => [i + 1, { lines: j.answer.lines }]))
  answers[3] = { lines: [line('6-1100','1200000'), line('1-1100','0','1200000')] }   // salah nominal sewa
  answers[5] = { report: { rows: [
    { section: 'revenue', account_code: '4-1000', amount: '2000000' },
    { section: 'expense', account_code: '6-1100', amount: '1200000' }], totals: { net_income: '800000' } } }
  answers[7] = { report: { rows: [{ section: 'asset', account_code: '1-1100', amount: '10300000' }],
    totals: { total_assets: '10300000', total_liabilities: '0', ending_equity: '10300000', total_liabilities_equity: '10300000' } } }
  await db.query('select kas_answer_submit($1,$2)',[assignment,JSON.stringify(answers)])
  const items = Object.fromEntries((await rows('select item_no, correct, detail from submission_items where assignment_id=$1 and student_id=$2',[assignment,users.budi])).map(r => [r.item_no, r]))
  assert.equal(items[3].correct, false)
  assert.equal(items[5].correct, true)
  assert.equal(items[7].correct, true)
  assert.deepEqual(items[6].detail.totals, { opening: 'missing', net_income: 'missing', drawing: 'missing', ending: 'missing' })
  assert.deepEqual(items[8].detail.missing.sort(), ['1-1100','3-1000','3-2000','4-1000','6-1100'])
})

test('report key is visible to the student only after closing; teacher sees any student', async () => {
  await acting('budi')
  await assert.rejects(db.query('select kas_report_key($1,5)',[assignment]),/not_allowed/)
  await acting('teacher')
  const key = await scalar('select kas_report_key($1,5,$2)',[assignment,users.budi])
  assert.equal(Number(key.totals.net_income), 800000)
  await db.query("select kas_assignment_status($1,'closed')",[assignment])
  await acting('budi')
  assert.equal(Number((await scalar('select kas_report_key($1,7)',[assignment])).totals.total_assets), 10300000)
  await acting('other')
  await assert.rejects(db.query('select kas_report_key($1,7,$2)',[assignment,users.budi]),/not_allowed/)
})

test('teacher-given trial balance: every student works on the same numbers (self-practice)', async () => {
  await acting('teacher')
  const trial = [line('1-1100','7000000'), line('1-1500','3000000'), line('1-1510','0','500000'), line('2-1100','0','1500000'),
    line('3-1000','0','8000000'), line('3-2000','200000'), line('4-1000','0','4000000'), line('6-1100','3800000')]
  const practice = await scalar("select kas_assignment_save(null,$1,'Soal jadi','',null,0,$2)",[classroom,JSON.stringify([
    reportItem('balance', { source: 'key', trial }), reportItem('equity', { source: 'key', trial })])])
  await db.query("select kas_assignment_mode($1,'practice',null,false)",[practice])
  await db.query("select kas_assignment_status($1,'published')",[practice])
  await acting('ani')
  await db.query('select kas_answer_submit($1,$2)',[practice,JSON.stringify({
    1: { report: { rows: [
      { section: 'asset', account_code: '1-1100', amount: '7000000' }, { section: 'asset', account_code: '1-1500', amount: '3000000' },
      { section: 'asset', account_code: '1-1510', amount: '-500000' }, { section: 'liability', account_code: '2-1100', amount: '1500000' }],
      totals: { total_assets: '9500000', total_liabilities: '1500000', ending_equity: '8000000', total_liabilities_equity: '9500000' } } },
    2: { report: { totals: { opening: '8000000', net_income: '200000', drawing: '200000', ending: '8000000' } } },
  })])
  const items = await rows('select item_no, correct, detail from submission_items where assignment_id=$1 and student_id=$2 order by item_no',[practice,users.ani])
  assert.equal(items[0].correct, true)
  assert.equal(items[1].correct, true)
  const key = await scalar('select kas_report_key($1,1)',[practice])
  assert.equal(key.rows.length, 4)
})

test('auto totals: derived totals are computed on screen and not graded; other inputs still are', async () => {
  await acting('teacher')
  const trial = [line('1-1100','7000000'), line('1-1500','3000000'), line('1-1510','0','500000'), line('2-1100','0','1500000'),
    line('3-1000','0','8000000'), line('3-2000','200000'), line('4-1000','0','4000000'), line('6-1100','3800000')]
  const auto = { source: 'key', trial, auto_totals: true }
  const practice = await scalar("select kas_assignment_save(null,$1,'Total otomatis','',null,0,$2)",[classroom,JSON.stringify([
    reportItem('balance', auto), reportItem('income', auto), reportItem('equity', auto), reportItem('income', { source: 'key', trial })])])
  const saved = await rows('select report from assignment_items where assignment_id=$1 order by item_no',[practice])
  assert.deepEqual(saved.map(r => r.report.auto_totals), [true, true, true, false])
  await db.query("select kas_assignment_mode($1,'practice',null,false)",[practice])
  await db.query("select kas_assignment_status($1,'published')",[practice])
  await acting('budi')
  const income = { rows: [{ section: 'revenue', account_code: '4-1000', amount: '4000000' }, { section: 'expense', account_code: '6-1100', amount: '3800000' }], totals: {} }
  await db.query('select kas_answer_submit($1,$2)',[practice,JSON.stringify({
    1: { report: { rows: [
      { section: 'asset', account_code: '1-1100', amount: '7000000' }, { section: 'asset', account_code: '1-1500', amount: '3000000' },
      { section: 'asset', account_code: '1-1510', amount: '-500000' }, { section: 'liability', account_code: '2-1100', amount: '1500000' }],
      totals: { ending_equity: '8000000', total_assets: '1' } } },
    2: { report: income },
    3: { report: { totals: { opening: '8000000', net_income: '200000', drawing: '200000' } } },
    4: { report: income },
  })])
  const items = await rows('select item_no, correct, detail from submission_items where assignment_id=$1 and student_id=$2 order by item_no',[practice,users.budi])
  assert.equal(items[0].correct, true)
  assert.deepEqual(items[0].detail.totals, { ending_equity: 'ok' })
  assert.equal(items[1].correct, true)
  assert.equal(items[1].detail.possible, 2)
  assert.equal(items[2].correct, true)
  assert.equal(items[3].correct, false)                                     // manual: laba bersih wajib diisi
  assert.deepEqual(items[3].detail.totals, { net_income: 'missing' })
  const key = await scalar('select kas_report_key($1,1)',[practice])
  assert.equal(Number(key.derived.total_assets), 9500000)
  assert.equal(key.totals.total_assets, undefined)
})
