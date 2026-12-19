import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// kas_050: murid menyiapkan sendiri data awal (akun, saldo awal per 1 Desember, piutang/utang per nama, persediaan, aset),
// lalu soal "Siapkan data awal" menilainya terhadap data awal materi.
const db = new PGlite()
const guru = '00000000-0000-4000-a952-000000000001', rina = '00000000-0000-4000-a952-000000000003', budi = '00000000-0000-4000-a952-000000000004'
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query, args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const line = (account_code, debit, credit = '0', contact) => ({ account_code, debit, credit, ...(contact ? { contact } : {}) })
// Kode seperti naskah UD Mitra: piutang 1-1200, persediaan 1-1300 (bukan kode bawaan KAS).
const accounts = [
  { code: '1-1100', name: 'Kas', kind: 'asset', normal: 'debit' },
  { code: '1-1200', name: 'Piutang Dagang', kind: 'asset', normal: 'debit' },
  { code: '1-1300', name: 'Persediaan Barang Dagang', kind: 'asset', normal: 'debit' },
  { code: '1-2100', name: 'Peralatan Toko', kind: 'asset', normal: 'debit' },
  { code: '1-2110', name: 'Akumulasi Penyusutan Peralatan Toko', kind: 'asset', normal: 'credit' },
  { code: '2-1100', name: 'Utang Dagang', kind: 'liability', normal: 'credit' },
  { code: '3-1100', name: 'Modal, Mitra', kind: 'equity', normal: 'credit' },
  { code: '6-1400', name: 'Beban Penyusutan', kind: 'expense', normal: 'debit' },
]
const opening = { date: '2026-12-01', label: 'Neraca saldo per 1 Desember', lines: [
  line('1-1100', '100'), line('1-1200', '30', '0', 'C-01'), line('1-1200', '12', '0', 'C-02'), line('1-1300', '64'), line('1-2100', '40'),
  line('1-2110', '0', '10'), line('2-1100', '0', '35', 'S-01'), line('3-1100', '0', '201'),
] }
const contacts = [{ kind: 'customer', code: 'C-01', name: 'Toko Berkah Jaya', amount: '30' }, { kind: 'customer', code: 'C-02', name: 'CV Cahaya', amount: '12' },
  { kind: 'supplier', code: 'S-01', name: 'PT Sinar', amount: '35' }]
const stock = [{ code: 'P-01', name: 'Rice Cooker', unit: 'unit', method: 'fifo', qty: '8', unit_cost: '5' }, { code: 'P-02', name: 'Setrika', unit: 'unit', method: 'fifo', qty: '12', unit_cost: '2' }]
const assets = [{ code: 'AT-01', name: 'Rak Display', acquired_on: '2025-01-01', cost: '40', residual: '0', life_years: 4, method: 'straight_line',
  asset_account: '1-2100', accum_account: '1-2110', expense_account: '6-1400' }]
let classroom, material, company, assignment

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
  for (const [id, name, email] of [[guru, 'Guru', 'guru@example.test'], [rina, 'Rina', 'rina@example.test'], [budi, 'Budi', 'budi@example.test']])
    await db.query("insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,jsonb_build_object('display_name',$2::text),$3,now())", [id, name, email])
  await acting(guru)
  await scalar("select kas_company_file('UD Data','trading',2026,null,'SMK Data','','','','')")
  const school = await scalar('select id from schools limit 1')
  classroom = await scalar("select kas_class_by_email($1,'','XII AKL 2')", [school])
  const code = await scalar('select code from class_codes where class_id=$1', [classroom])
  for (const who of [rina, budi]) { await acting(who); await rows('select * from kas_join_class($1)', [code]) }
  await acting(guru)
  material = await scalar('select kas_material_from_document($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [classroom, 'UD Mitra (isi sendiri)', 'trading', 2026, 'UD Mitra', true,
    JSON.stringify(accounts), JSON.stringify(opening), JSON.stringify(contacts), JSON.stringify(assets), JSON.stringify(stock), true])
})
after(async () => db.close())

test('a self-setup material gives every student an empty book they may set up themselves', async () => {
  await acting(rina)
  company = await scalar('select id from companies where practice_material=$1 and practice_student=$2', [material, rina])
  assert.equal(await scalar('select self_setup from companies where id=$1', [company]), true)
  assert.equal(Number(await scalar('select count(*) from chart_of_accounts where company_id=$1', [company])), 0)
  assert.equal(Number(await scalar('select count(*) from journal_entries where company_id=$1', [company])), 0)
  assert.equal(Number(await scalar('select count(*) from contacts where company_id=$1', [company])), 0)
  // Murid lain tidak boleh mengubah akun buku Rina; Rina tidak boleh mengubah akun buku materi biasa.
  await acting(budi)
  await assert.rejects(db.query("select kas_account($1,'1-1100','Kas','','asset')", [company]), /not_allowed/)
  await acting(rina)
  const other = await scalar('select id from companies where practice_student=$1 and practice_material is null', [rina])
  await assert.rejects(db.query("select kas_account($1,'1-1999','X','','asset')", [other]), /not_allowed/)
})

test('the student adds, edits and deletes accounts', async () => {
  await acting(rina)
  for (const a of accounts) await db.query('select kas_account($1,$2,$3,$4,$5,false,$6)', [company, a.code, a.name, '', a.kind, a.normal])
  await db.query("select kas_account($1,'1-1999','Salah','','asset')", [company])
  await db.query("select kas_account_edit($1,'1-1999','1-1998','Salah lagi','asset')", [company])
  await db.query("select kas_account_delete($1,'1-1998')", [company])
  assert.equal(Number(await scalar('select count(*) from chart_of_accounts where company_id=$1', [company])), accounts.length)
  assert.equal(await scalar("select name_en from chart_of_accounts where company_id=$1 and code='1-1100'", [company]), 'Kas')
})

test('opening balance on 1 December with customers on 1-1200 Piutang Dagang, opening stock and assets', async () => {
  await acting(rina)
  const c1 = await scalar("select kas_contact_save($1,null,'customer','C-01','Toko Berkah Jaya')", [company])
  const c2 = await scalar("select kas_contact_save($1,null,'customer','C-02','CV Cahaya')", [company])
  const s1 = await scalar("select kas_contact_save($1,null,'supplier','S-01','PT Sinar')", [company])
  const items = [
    { ...line('1-1100', '100') }, { ...line('1-1200', '30'), contact_id: c1 }, { ...line('1-1200', '12'), contact_id: c2 }, line('1-1300', '64'),
    line('1-2100', '40'), line('1-2110', '0', '10'), { ...line('2-1100', '0', '35'), contact_id: s1 }, line('3-1100', '0', '201'),
  ]
  // Pelanggan tidak boleh di akun persediaan.
  await assert.rejects(db.query("select kas_opening_save($1,'2026-12-01','Saldo awal',$2)", [company, JSON.stringify([{ ...line('1-1300', '1'), contact_id: c1 }, line('3-1100', '0', '1')])]), /invalid_contact/)
  await assert.rejects(db.query("select kas_opening_save($1,'2026-12-02','Saldo awal',$2)", [company, JSON.stringify(items)]), /invalid_opening/)
  await db.query("select kas_opening_save($1,'2026-12-01','Neraca saldo per 1 Desember',$2)", [company, JSON.stringify(items)])
  const ledger = await rows("select contact_code, running from kas_subledger($1,'customer','2026-12-31') order by contact_code", [company])
  assert.deepEqual(ledger.map(r => [r.contact_code, Number(r.running)]), [['C-01', 30], ['C-02', 12]])
  await db.query("select kas_opening_stock_save($1,'2026-12-01',$2)", [company, JSON.stringify(stock)])
  const saved = await scalar('select kas_opening_stock($1)', [company])
  assert.deepEqual(saved.map(s => [s.code, Number(s.qty), Number(s.unit_cost)]), [['P-01', 8, 5], ['P-02', 12, 2]])
  await db.query("select kas_opening_stock_save($1,'2026-12-01',$2)", [company, JSON.stringify(stock.slice(0, 1))])
  assert.equal(Number(await scalar("select count(*) from inventory_moves where company_id=$1 and memo='Saldo awal'", [company])), 1)
})

test('accounts already used cannot be deleted or recoded, but can be renamed', async () => {
  await acting(rina)
  await assert.rejects(db.query("select kas_account_delete($1,'1-1100')", [company]), /account_in_use/)
  await assert.rejects(db.query("select kas_account_edit($1,'1-1100','1-1101','Kas','asset')", [company]), /account_in_use/)
  await db.query("select kas_account_edit($1,'1-1100','1-1100','Kas Besar','asset')", [company])
  await db.query("select kas_account_edit($1,'1-1100','1-1100','Kas','asset')", [company])
  assert.equal(await scalar("select name from chart_of_accounts where company_id=$1 and code='1-1100'", [company]), 'Kas')
})

test('the setup question grades each part against the material', async () => {
  await acting(guru)
  assignment = await scalar("select kas_assignment_save(null,$1,'Siapkan data awal','',null,0,$2)", [classroom, JSON.stringify([
    { kind: 'setup', prompt: 'Isi data awal UD Mitra', points: '50', setup: { sections: ['accounts', 'opening', 'contacts', 'stock', 'assets'] } }])])
  await assert.rejects(db.query("select kas_assignment_save(null,$1,'x','',null,0,$2)", [classroom, JSON.stringify([{ kind: 'setup', prompt: 'x', points: '5', setup: { sections: ['gaji'] } }])]), /invalid_item/)
  await db.query('select kas_assignment_material($1,$2)', [assignment, material])
  await db.query("select kas_assignment_status($1,'published')", [assignment])
  await acting(rina)
  await db.query('select kas_answer_submit($1,$2)', [assignment, '{}'])
  await acting(guru)
  const detail = await scalar('select detail from submission_items where assignment_id=$1 and student_id=$2', [assignment, rina])
  const parts = Object.fromEntries(Object.entries(detail.sections).map(([k, v]) => [k, [v.ok, v.possible]]))
  // Akun 8/8; saldo awal 7 akun + tanggal = 8/8; kontak 3/3; persediaan 1/2 (Setrika dihapus); aset 0/1 (belum diisi).
  assert.deepEqual(parts, { accounts: [8, 8], opening: [8, 8], contacts: [3, 3], stock: [1, 2], assets: [0, 1] })
  assert.deepEqual(detail.sections.stock.wrong, ['Setrika'])
  const score = await rows('select auto_score::text, max_score::text from submissions where assignment_id=$1 and student_id=$2', [assignment, rina])
  assert.deepEqual(score, [{ auto_score: String((50 * 20 / 22).toFixed(2)), max_score: '50.00' }])
})
