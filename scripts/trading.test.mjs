import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Tahap 4a Education: akun dagang, pelanggan/pemasok, buku pembantu, jurnal khusus, kartu persediaan.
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
let company, other, n = 0
const post = (lines, day) => scalar('select kas_post_entry($1,$2,$3,$4,$5,$6)',
  [company, '22222222-0000-4000-8000-' + String(++n).padStart(12,'0'), day, 'Transaksi ' + n, JSON.stringify(lines), 'general'])
let customer, supplier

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
  // Tes ini tidak menguji persetujuan akun (lihat approval.test.mjs): setiap pengguna boleh membuat sekolah.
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
})
after(async () => db.close())

test('trading practice companies get purchase, freight and petty cash accounts', async () => {
  await acting('ani')
  const codes = (await rows("select code from chart_of_accounts where company_id=$1 and code in ('1-1110','5-1100','5-1200','5-1300','5-1400','6-1700') order by code",[company])).map(r => r.code)
  assert.deepEqual(codes,['1-1110','5-1100','5-1200','5-1300','5-1400','6-1700'])
  assert.equal(await scalar("select normal_balance from chart_of_accounts where company_id=$1 and code='5-1200'",[company]),'credit')
})

test('contacts are per company and journal lines carry them into the subsidiary ledgers', async () => {
  await acting('ani')
  customer = await scalar("select kas_contact_save($1,null,'customer','P01','Toko Sinar')",[company])
  supplier = await scalar("select kas_contact_save($1,null,'supplier','S01','PT Grosir Jaya')",[company])
  await assert.rejects(db.query("select kas_contact_save($1,null,'customer','P 01','x')",[company]),/invalid_input/)
  await acting('budi')
  assert.equal(await scalar('select count(*)::int from contacts'),0)
  await assert.rejects(db.query("select kas_contact_save($1,null,'customer','X','x')",[company]),/not_allowed/)
  await acting('ani')
  await post([line('5-1100','4000000'), line('2-1100','0','4000000',supplier)],'2026-03-02')
  await post([line('1-1300','6000000','0',customer), line('4-1000','0','6000000')],'2026-03-05')
  await post([line('1-1100','2500000'), line('1-1300','0','2500000',customer)],'2026-03-10')
  await post([line('2-1100','1500000','0',supplier), line('1-1100','0','1500000')],'2026-03-12')
  await post([line('6-1700','100000'), line('1-1100','0','100000')],'2026-03-13')
  await post([line('1-1100','10000000'), line('3-1000','0','10000000')],'2026-03-01')
  const otherContact = await (async () => { await acting('budi'); const id = await scalar("select kas_contact_save($1,null,'customer','Z','Lain')",[other]); await acting('ani'); return id })()
  await assert.rejects(post([line('1-1300','1','0',otherContact), line('4-1000','0','1')],'2026-03-15'),/invalid_contact/)
  const receivable = await rows("select contact_code,debit,credit,running from kas_subledger($1,'customer','2026-03-31')",[company])
  assert.deepEqual(receivable.map(r => [r.contact_code,r.running]),[['P01','6000000.00'],['P01','3500000.00']])
  const payable = await rows("select contact_code,running from kas_subledger($1,'supplier','2026-03-31')",[company])
  assert.deepEqual(payable.map(r => r.running),['4000000.00','2500000.00'])
  const entry = await scalar("select id from journal_entries where company_id=$1 and memo='Transaksi 2'",[company])
  await db.query("select kas_reverse($1,'33333333-0000-4000-8000-000000000001','2026-03-20','Batal',$2)",[company,entry])
  assert.equal((await rows("select running from kas_subledger($1,'customer','2026-03-31')",[company])).at(-1).running,'-2500000.00')
})

test('special journals classify entries into five books', async () => {
  await acting('ani')
  const books = await rows("select memo,book from kas_special_journal($1,'2026-03-01','2026-03-31')",[company])
  assert.deepEqual(Object.fromEntries(books.map(b => [b.memo,b.book])),{
    'Transaksi 6':'cash_receipts', 'Transaksi 1':'purchases', 'Transaksi 2':'sales', 'Transaksi 3':'cash_receipts',
    'Transaksi 4':'cash_payments', 'Transaksi 5':'cash_payments', 'Batal':'general',
  })
  const sale = books.find(b => b.memo === 'Transaksi 2')
  assert.ok(sale)
})

test('inventory items and moves; issues cannot exceed stock', async () => {
  await acting('ani')
  const item = await scalar("select kas_item_save($1,null,'BRG-01','Buku tulis','pak','fifo')",[company])
  await db.query("select kas_move_add($1,$2,'2026-03-01','in',10,50000,'Saldo awal')",[company,item])
  await db.query("select kas_move_add($1,$2,'2026-03-05','in',20,55000,'Pembelian')",[company,item])
  await db.query("select kas_move_add($1,$2,'2026-03-08','out',15,null,'Penjualan')",[company,item])
  await assert.rejects(db.query("select kas_move_add($1,$2,'2026-03-09','out',16,null,'Terlalu banyak')",[company,item]),/insufficient_stock/)
  await assert.rejects(db.query("select kas_move_add($1,$2,'2026-03-09','in',1,null,'Tanpa harga')",[company,item]),/invalid_input/)
  assert.equal(await scalar('select count(*)::int from inventory_moves where item_id=$1',[item]),3)
  await acting('budi')
  assert.equal(await scalar('select count(*)::int from inventory_items'),0)
  await assert.rejects(db.query("select kas_move_add($1,$2,'2026-03-09','in',1,1,'x')",[company,item]),/not_allowed/)
})
