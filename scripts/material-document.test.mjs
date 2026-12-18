import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Materi dari naskah: daftar akun dan neraca saldo naskah (mis. paket UKK) dipasang di perusahaan latihan setiap murid.
const db = new PGlite()
const guru = '00000000-0000-4000-a951-000000000001', lain = '00000000-0000-4000-a951-000000000002'
const rina = '00000000-0000-4000-a951-000000000003', budi = '00000000-0000-4000-a951-000000000004'
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query, args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const line = (account_code, debit, credit = '0') => ({ account_code, debit, credit })
const accounts = [
  { code: '1-1110', name: 'Cash in Bank', kind: 'asset', normal: 'debit' },
  { code: '1-1210', name: 'Accounts Receivable', kind: 'asset', normal: 'debit' },
  { code: '1-3402', name: 'Equipment Accum Dep', kind: 'asset', normal: 'credit' },
  { code: '2-1310', name: 'VAT Out', kind: 'liability', normal: 'credit' },
  { code: '3-1100', name: 'Common Stock', kind: 'equity', normal: 'credit' },
  { code: '4-1100', name: 'Sales of merchandise', kind: 'revenue', normal: 'credit' },
  { code: '4-1200', name: 'Sales Discount', kind: 'revenue', normal: 'debit' },
]
const opening = { date: '2026-12-01', label: 'Neraca saldo per 1 Desember', lines: [
  line('1-1110', '900'), line('1-1210', '300'), line('4-1200', '20'),
  line('1-3402', '0', '120'), line('3-1100', '0', '600'), line('4-1100', '0', '500'),
] }
let classroom, code, naskah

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
  await db.exec("create or replace function kas_private.can_open_school() returns boolean language sql as 'select true'")
  for (const [id, name, email] of [[guru, 'Guru', 'guru@example.test'], [lain, 'Lain', 'lain@example.test'], [rina, 'Rina', 'rina@example.test'], [budi, 'Budi', 'budi@example.test']])
    await db.query("insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,jsonb_build_object('display_name',$2::text),$3,now())", [id, name, email])
  await acting(guru)
  await scalar("select kas_company_file('UD Naskah','service',2026,null,'SMK Naskah','','','','')")
  const school = await scalar('select id from schools limit 1')
  classroom = await scalar("select kas_class_by_email($1,'','XII AKL 1')", [school])
  code = await scalar('select code from class_codes where class_id=$1', [classroom])
  await acting(rina)
  assert.equal((await rows('select * from kas_join_class($1)', [code]))[0].status, 'joined')
})
after(async () => db.close())

const add = (acc, open, year = 2026) => db.query('select kas_material_from_document($1,$2,$3,$4,$5,$6,$7,$8) id',
  [classroom, 'UKK PT Mapan Jaya', 'trading', year, 'PT Mapan Jaya', true, JSON.stringify(acc), open === null ? null : JSON.stringify(open)])

test('only the class teacher can add a material from a document, and bad data is refused', async () => {
  await acting(lain)
  await assert.rejects(add(accounts, opening), /not_allowed/)
  await acting(guru)
  await assert.rejects(add([...accounts, accounts[0]], opening), /duplicate_account/)
  await assert.rejects(add(accounts, { ...opening, lines: [...opening.lines, line('1-1110', '1')] }), /unbalanced/)
  await assert.rejects(add(accounts, { ...opening, lines: [line('9-9999', '10'), line('3-1100', '0', '10')] }), /invalid_opening/)
  await assert.rejects(add(accounts, opening, 2025), /invalid_opening/)
  await assert.rejects(add([{ code: 'abc', name: 'x', kind: 'asset' }, accounts[0]], opening), /invalid_accounts/)
  assert.equal(Number(await scalar('select count(*) from class_materials')), 0)
})

test('every student gets the document accounts and the opening trial balance', async () => {
  await acting(guru)
  naskah = (await add(accounts, opening)).rows[0].id
  await acting(rina)
  const company = await scalar('select id from companies where practice_material=$1', [naskah])
  const coa = await rows('select code, kind, normal_balance from chart_of_accounts where company_id=$1 order by code', [company])
  assert.deepEqual(coa.map(a => a.code), accounts.map(a => a.code).sort())
  assert.equal(coa.find(a => a.code === '1-3402').normal_balance, 'credit')
  assert.equal(coa.find(a => a.code === '4-1200').normal_balance, 'debit')
  const entries = await rows('select entry_date::text d, memo, kind from journal_entries where company_id=$1', [company])
  assert.deepEqual(entries, [{ d: '2026-12-01', memo: 'Saldo awal dari naskah (Neraca saldo per 1 Desember)', kind: 'general' }])
  const sums = await rows('select sum(debit)::text dr, sum(credit)::text cr from journal_lines where company_id=$1', [company])
  assert.deepEqual(sums, [{ dr: '1220.00', cr: '1220.00' }])
  // Materi awal (template) tetap seperti biasa.
  assert.ok(Number(await scalar("select count(*) from chart_of_accounts a join companies c on c.id=a.company_id where c.practice_material is null")) > 20)
})

test('a student who joins later gets the same accounts and opening balance', async () => {
  await acting(budi)
  assert.equal((await rows('select * from kas_join_class($1)', [code]))[0].status, 'joined')
  const company = await scalar('select id from companies where practice_material=$1', [naskah])
  assert.equal(Number(await scalar('select count(*) from chart_of_accounts where company_id=$1', [company])), accounts.length)
  assert.equal(Number(await scalar('select count(*) from journal_lines where company_id=$1', [company])), opening.lines.length)
})

test('answers with document codes post after the opening balance and the worksheet balances', async () => {
  await acting(guru)
  const items = [{ kind: 'case', prompt: 'Penjualan kredit', tx_date: '2026-12-02', points: '10',
    answer: { lines: [line('1-1210', '110'), line('4-1100', '0', '100'), line('2-1310', '0', '10')] } }]
  const assignment = await scalar("select kas_assignment_save(null,$1,'UKK','',null,0,$2)", [classroom, JSON.stringify(items)])
  await db.query('select kas_assignment_material($1,$2)', [assignment, naskah])
  await db.query("select kas_assignment_status($1,'published')", [assignment])
  await acting(rina)
  await db.query('select kas_answer_submit($1,$2)', [assignment, JSON.stringify({ 1: { lines: items[0].answer.lines } })])
  const company = await scalar('select id from companies where practice_material=$1', [naskah])
  const sheet = await rows("select code, unadjusted from kas_worksheet($1,'2026-12-31','2026-01-01')", [company])
  const net = Object.fromEntries(sheet.map(r => [r.code, Number(r.unadjusted)]))
  assert.equal(net['1-1210'], 410)
  assert.equal(net['4-1100'], -600)
  assert.equal(sheet.reduce((s, r) => s + Number(r.unadjusted), 0), 0)
})

test('a material can carry customers, suppliers and fixed assets; a January 1 balance becomes the opening journal', async () => {
  await acting(guru)
  const acc = [...accounts.filter(a => !['1-1300','2-1100','1-2100','1-2110','6-1400'].includes(a.code)),
    { code: '1-1300', name: 'Piutang Usaha', kind: 'asset', normal: 'debit' }, { code: '2-1100', name: 'Utang Usaha', kind: 'liability', normal: 'credit' },
    { code: '1-2100', name: 'Peralatan', kind: 'asset', normal: 'debit' }, { code: '1-2110', name: 'Akumulasi Penyusutan', kind: 'asset', normal: 'credit' },
    { code: '6-1400', name: 'Beban Penyusutan', kind: 'expense', normal: 'debit' }]
  const cap = acc.find(a => a.kind === 'equity' && a.normal === 'credit').code
  const open = { date: '2026-01-01', label: 'Neraca saldo awal', lines: [
    { account_code: '1-1300', debit: '300', credit: '0', contact: 'P01' }, { account_code: '1-1300', debit: '200', credit: '0', contact: 'P02' },
    { account_code: '1-2100', debit: '1000', credit: '0' }, { account_code: '1-2110', debit: '0', credit: '250' },
    { account_code: '2-1100', debit: '0', credit: '150', contact: 'S01' }, { account_code: cap, debit: '0', credit: '1100' }] }
  const contacts = [{ kind: 'customer', code: 'P01', name: 'Toko Sinar', amount: '300' }, { kind: 'customer', code: 'P02', name: 'UD Bulan', amount: '200' },
    { kind: 'supplier', code: 'S01', name: 'PT Grosir', amount: '150' }]
  const assets = [{ code: 'AT-01', name: 'Komputer', acquired_on: '2024-03-01', cost: '1000', residual: '0', life_years: 4, method: 'straight_line',
    asset_account: '1-2100', accum_account: '1-2110', expense_account: '6-1400' }]
  const call = (c, a, o = open) => db.query('select kas_material_from_document($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) id',
    [classroom, 'UKK lengkap', 'trading', 2026, 'PT Lengkap', true, JSON.stringify(acc), JSON.stringify(o), JSON.stringify(c), JSON.stringify(a)])
  await assert.rejects(call([contacts[0]], assets), /invalid_contacts/)
  await assert.rejects(call(contacts.map(c => c.code === 'S01' ? { ...c, kind: 'customer' } : c), assets), /invalid_contacts/)
  await assert.rejects(call(contacts, [{ ...assets[0], expense_account: '9-9999' }]), /invalid_assets/)
  await assert.rejects(call(contacts, [{ ...assets[0], residual: '1000' }]), /invalid_assets/)
  const material = (await call(contacts, assets)).rows[0].id
  await acting(rina)
  const company = await scalar('select id from companies where practice_material=$1', [material])
  assert.deepEqual(await rows("select kind, code, name from contacts where company_id=$1 order by code", [company]),
    [{ kind: 'customer', code: 'P01', name: 'Toko Sinar' }, { kind: 'customer', code: 'P02', name: 'UD Bulan' }, { kind: 'supplier', code: 'S01', name: 'PT Grosir' }])
  assert.equal(await scalar("select kind from journal_entries where company_id=$1", [company]), 'opening')
  assert.equal(Number(await scalar('select count(*) from opening_balances where company_id=$1', [company])), 6)
  const receivable = await rows("select contact_code, running from kas_subledger($1,'customer','2026-01-31')", [company])
  assert.deepEqual(receivable.map(r => [r.contact_code, r.running]), [['P01', '300.00'], ['P02', '200.00']])
  assert.deepEqual(await rows("select code, cost::text, life_years from fixed_assets where company_id=$1", [company]), [{ code: 'AT-01', cost: '1000.00', life_years: 4 }])
  // Murid bisa membetulkan saldo awal hasil materi di menu Saldo awal.
  await db.query("select kas_opening_save($1,'2026-01-01','Saldo awal',$2)", [company, JSON.stringify([
    { account_code: '1-2100', debit: '1000', credit: '0' }, { account_code: cap, debit: '0', credit: '1000' }])])
})

test('a material can carry opening stock; every student gets the stock cards with the opening quantity', async () => {
  await acting(guru)
  const acc = [...accounts, { code: '1-1700', name: 'Persediaan Barang Dagang', kind: 'asset', normal: 'debit' }]
  const open = { date: '2026-01-01', label: 'Neraca saldo awal', lines: [line('1-1700', '500'), line('3-1100', '0', '500')] }
  const stock = [{ code: 'BRG-01', name: 'Buku tulis', unit: 'pak', method: 'fifo', qty: '10', unit_cost: '30' },
    { code: 'BRG-02', name: 'Pulpen', unit: 'dus', method: 'average', qty: '4', unit_cost: '50' }]
  const call = s => db.query('select kas_material_from_document($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) id',
    [classroom, 'Dagang dengan persediaan', 'trading', 2026, 'UD Stok', true, JSON.stringify(acc), JSON.stringify(open), null, null, JSON.stringify(s)])
  await assert.rejects(call([{ ...stock[0], qty: '0' }]), /invalid_stock/)
  await assert.rejects(call([stock[0], { ...stock[1], code: 'brg-01' }]), /invalid_stock/)
  const material = (await call(stock)).rows[0].id
  await acting(rina)
  const company = await scalar('select id from companies where practice_material=$1', [material])
  assert.deepEqual(await rows(`select i.code, i.method, m.move_date::text, m.kind, m.qty::text, m.unit_cost::text, m.memo from inventory_items i
    join inventory_moves m on m.item_id = i.id and m.company_id = i.company_id where i.company_id=$1 order by i.code`, [company]), [
    { code: 'BRG-01', method: 'fifo', move_date: '2026-01-01', kind: 'in', qty: '10.00', unit_cost: '30.00', memo: 'Saldo awal' },
    { code: 'BRG-02', method: 'average', move_date: '2026-01-01', kind: 'in', qty: '4.00', unit_cost: '50.00', memo: 'Saldo awal' }])
})
