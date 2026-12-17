import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Buku latihan materi yang hanya dipakai tugas draf tidak terlihat oleh murid sampai tugasnya diterbitkan.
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


test('a book for a material used only by a draft assignment stays hidden from the student until it is published', async () => {
  await acting(guru)
  naskah = (await add(accounts, opening)).rows[0].id
  const items = [{ kind: 'case', prompt: 'Penjualan kredit', tx_date: '2026-12-02', points: '10',
    answer: { lines: [line('1-1210', '110'), line('4-1100', '0', '100'), line('2-1310', '0', '10')] } }]
  const assignment = await scalar("select kas_assignment_save(null,$1,'UKK','',null,0,$2)", [classroom, JSON.stringify(items)])
  await db.query('select kas_assignment_material($1,$2)', [assignment, naskah])
  const company = await scalar('select id from companies where practice_material=$1', [naskah])

  // Murid: buku naskah tidak ada di Ruang praktik dan isinya tidak bisa dibaca. Buku utamanya tetap ada.
  await acting(rina)
  const books = async () => (await scalar('select kas_practice_tree()')).books.map(b => b.material_id)
  assert.deepEqual(await books(), [null])
  assert.equal(Number(await scalar('select count(*) from companies where id=$1', [company])), 0)
  assert.equal(Number(await scalar('select count(*) from chart_of_accounts where company_id=$1', [company])), 0)
  assert.equal(Number(await scalar('select count(*) from journal_lines where company_id=$1', [company])), 0)
  assert.equal(Number(await scalar('select count(*) from companies where practice_material is null')), 1)

  // Guru tetap melihat buku murid itu.
  await acting(guru)
  assert.ok((await scalar('select kas_practice_tree()')).books.some(b => b.id === company))
  assert.equal(Number(await scalar('select count(*) from journal_lines where company_id=$1', [company])), opening.lines.length)

  // Setelah diterbitkan, murid melihat dan bisa mengerjakan bukunya.
  await db.query("select kas_assignment_status($1,'published')", [assignment])
  await acting(rina)
  assert.deepEqual((await books()).sort(), [naskah, null].sort())
  assert.equal(Number(await scalar('select count(*) from journal_lines where company_id=$1', [company])), opening.lines.length)
  await db.query('select kas_answer_submit($1,$2)', [assignment, JSON.stringify({ 1: { lines: items[0].answer.lines } })])
  assert.equal(Number(await scalar('select count(*) from journal_entries where company_id=$1', [company])), 2)
})

test('a material that no assignment uses stays visible to the student', async () => {
  await acting(guru)
  const free = (await db.query('select kas_material_from_document($1,$2,$3,$4,$5,$6,$7,$8) id',
    [classroom, 'Latihan bebas', 'trading', 2026, 'UD Bebas', true, JSON.stringify(accounts), JSON.stringify(opening)])).rows[0].id
  await acting(rina)
  assert.ok((await scalar('select kas_practice_tree()')).books.some(b => b.material_id === free))
})
