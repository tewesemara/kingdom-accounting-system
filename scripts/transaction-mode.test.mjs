import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// KAS v3.0 Mode Transaksi tahap 1: bukti (faktur, penerimaan, pembayaran, kas) membuat jurnal lewat mesin posting yang sama.
const db = new PGlite()
const names = ['school','teacher','ani','budi']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-d000-' + String(i+1).padStart(12,'0')]))
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(name) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name]])
}
let n = 0
const id = () => '44444444-0000-4000-8000-' + String(++n).padStart(12,'0')
const postDoc = (target, doc, request = id()) => scalar('select kas_document_post($1,$2,$3)', [target, request, JSON.stringify(doc)])
const journal = async (target, entry) => (await rows(
  `select account_code, debit::text, credit::text, contact_id from journal_lines where company_id=$1 and entry_id=$2 order by line_no`,
  [target, entry])).map(r => [r.account_code, r.debit, r.credit, r.contact_id ? 'kontak' : ''])
let periodic, perpetual, other, classroom, material, customer, supplier, item, itemP, customerP, supplierP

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
  classroom = await scalar("select kas_class($1,$2,'XI AK 2')",[school,users.teacher])
  await acting('teacher')
  await db.query("select * from kas_enroll_many($1,'{ani@example.test,budi@example.test}','trading',2026)",[classroom])
  periodic = await scalar('select id from companies where practice_student=$1',[users.ani])
  other = await scalar('select id from companies where practice_student=$1',[users.budi])
})
after(async () => db.close())

test('existing data keeps Mode Jurnal and periodic inventory by default', async () => {
  await acting('teacher')
  assert.equal(await scalar('select count(*)::int from assignments where work_mode <> $1',['journal']), 0)
  await acting('ani')
  const links = await scalar('select kas_links($1)',[periodic])
  assert.equal(links.inventory_system, 'periodic')
  assert.equal(links.links.receivable.code, '1-1300')
  assert.equal(links.links.output_vat.code, '2-1500')
  assert.deepEqual((await rows('select code from tax_codes order by sort')).map(r => r.code), ['PPN','PPN-DPP','BEBAS','PPN-SEPULUH'])
  await assert.rejects(db.query("select kas_company_inventory_system($1,'perpetual')",[periodic]), /follows_material/)
})

test('teacher picks the inventory system and tax code per material', async () => {
  await acting('teacher')
  material = await scalar("select kas_material_add($1,'Dagang perpetual','trading',2026,'UD Sinar Jaya',true)",[classroom])
  await db.query("select kas_material_settings($1,'perpetual','PPN-DPP')",[material])
  await assert.rejects(db.query("select kas_material_settings($1,'lifo','PPN')",[material]), /invalid_input/)
  await acting('ani')
  await assert.rejects(db.query("select kas_material_settings($1,'periodic','PPN')",[material]), /not_allowed/)
  perpetual = await scalar('select id from companies where practice_student=$1 and practice_material=$2',[users.ani, material])
  const links = await scalar('select kas_links($1)',[perpetual])
  assert.equal(links.inventory_system, 'perpetual')
  assert.equal(links.tax_code, 'PPN-DPP')
})

test('periodic: purchase invoice with freight and PPN, then sales invoice with DPP 11/12', async () => {
  await acting('ani')
  customer = await scalar("select kas_contact_save($1,null,'customer','P01','Toko Sinar')",[periodic])
  supplier = await scalar("select kas_contact_save($1,null,'supplier','S01','PT Grosir Jaya')",[periodic])
  await db.query(`select kas_contact_details($1,$2,'{"discount_pct":"2","discount_days":"10","due_days":"30"}')`,[periodic, customer])
  item = await scalar("select kas_item_save($1,null,'BRG-01','Buku tulis','pak','fifo')",[periodic])
  const buy = await postDoc(periodic, { kind:'purchase_invoice', date:'2026-03-02', contact_id:supplier, freight:'150000',
    lines:[{ item_id:item, qty:'30', price:'75000', tax_code:'PPN' }] })
  assert.deepEqual(await journal(periodic, buy), [
    ['5-1100','2250000.00','0.00',''], ['5-1400','150000.00','0.00',''], ['1-1800','270000.00','0.00',''], ['2-1100','0.00','2670000.00','kontak']])
  const header = (await rows('select number,total::text,subtotal::text,tax::text from source_documents where id=$1',[buy]))[0]
  assert.deepEqual(header, { number:'FB-0001', total:'2670000.00', subtotal:'2250000.00', tax:'270000.00' })
  assert.deepEqual((await rows('select kind,qty::text,unit_cost::text from inventory_moves where document_id=$1',[buy])), [{ kind:'in', qty:'30.00', unit_cost:'75000.00' }])

  const sale = await postDoc(periodic, { kind:'sales_invoice', date:'2026-03-05', contact_id:customer,
    lines:[{ item_id:item, qty:'10', price:'110000', discount_pct:'10', tax_code:'PPN-DPP' }] })
  // 10 x 110.000 - 10% = 990.000; DPP 11/12 = 907.500; PPN 12% = 108.900
  assert.deepEqual(await journal(periodic, sale), [
    ['1-1300','1098900.00','0.00','kontak'], ['4-1000','0.00','990000.00',''], ['2-1500','0.00','108900.00','']])
  assert.equal(await scalar('select discount_pct::text from source_documents where id=$1',[sale]), '2.00')
  assert.equal(await scalar("select count(*)::int from inventory_moves where document_id=$1 and kind='out'",[sale]), 1)
  // Mode Jurnal tetap membaca jurnal yang sama.
  assert.equal(await scalar("select running from kas_subledger($1,'customer','2026-03-31') order by entry_date desc limit 1",[periodic]), '1098900.00')
})

test('customer receipt settles the invoice with a cash discount; over-settling is refused', async () => {
  await acting('ani')
  const [invoice] = await rows('select invoice_id, outstanding::text from kas_open_items($1,$2)',[periodic, customer])
  assert.equal(invoice.outstanding, '1098900.00')
  await assert.rejects(postDoc(periodic, { kind:'customer_receipt', date:'2026-03-10', contact_id:customer,
    settlements:[{ invoice_id:invoice.invoice_id, applied:'2000000' }] }), /over_settled/)
  const receipt = await postDoc(periodic, { kind:'customer_receipt', date:'2026-03-10', contact_id:customer,
    settlements:[{ invoice_id:invoice.invoice_id, applied:'1098900', discount:'19800' }] })
  assert.deepEqual(await journal(periodic, receipt), [
    ['1-1100','1079100.00','0.00',''], ['4-1200','19800.00','0.00',''], ['1-1300','0.00','1098900.00','kontak']])
  assert.equal((await rows('select * from kas_open_items($1,$2)',[periodic, customer])).length, 0)
  assert.equal(await scalar('select number from source_documents where id=$1',[receipt]), 'BKM-0001')
  // Faktur yang sudah dilunasi tidak bisa dibatalkan sebelum penerimaannya dibatalkan.
  await assert.rejects(db.query('select kas_document_void($1,$2,$3,null)',[periodic, invoice.invoice_id, id()]), /document_settled/)
})

test('supplier payment with purchase discount (periodic) and cash in/out documents', async () => {
  await acting('ani')
  const [bill] = await rows('select invoice_id from kas_open_items($1,$2)',[periodic, supplier])
  const pay = await postDoc(periodic, { kind:'supplier_payment', date:'2026-03-11', contact_id:supplier,
    settlements:[{ invoice_id:bill.invoice_id, applied:'1000000', discount:'20000' }] })
  assert.deepEqual(await journal(periodic, pay), [
    ['2-1100','1000000.00','0.00','kontak'], ['1-1100','0.00','980000.00',''], ['5-1300','0.00','20000.00','']])
  assert.equal(await scalar('select outstanding::text from kas_open_items($1,$2)',[periodic, supplier]), '1670000.00')
  const capital = await postDoc(periodic, { kind:'cash_in', date:'2026-03-01', reference:'Setoran pemilik',
    lines:[{ account_code:'3-1000', amount:'10000000' }] })
  assert.deepEqual(await journal(periodic, capital), [['1-1100','10000000.00','0.00',''], ['3-1000','0.00','10000000.00','']])
  const freight = await postDoc(periodic, { kind:'cash_out', date:'2026-03-12', cash_account:'1-1200',
    lines:[{ account_code:'6-1700', amount:'50000', description:'Ongkos kirim' }] })
  assert.deepEqual(await journal(periodic, freight), [['6-1700','50000.00','0.00',''], ['1-1200','0.00','50000.00','']])
  await assert.rejects(postDoc(periodic, { kind:'cash_out', date:'2026-03-12', lines:[{ account_code:'1-1100', amount:'1' }] }), /invalid_lines/)
})

test('perpetual: sales invoice adds HPP at FIFO cost; selling more than in stock is refused', async () => {
  await acting('ani')
  customerP = await scalar("select kas_contact_save($1,null,'customer','P01','CV Maju')",[perpetual])
  supplierP = await scalar("select kas_contact_save($1,null,'supplier','S01','PT Sumber')",[perpetual])
  itemP = await scalar("select kas_item_save($1,null,'BRG-01','Kemeja','pcs','fifo')",[perpetual])
  const buy1 = await postDoc(perpetual, { kind:'purchase_invoice', date:'2026-03-02', contact_id:supplierP,
    lines:[{ item_id:itemP, qty:'10', price:'70000', tax_code:'PPN-DPP' }] })
  assert.deepEqual(await journal(perpetual, buy1), [
    ['1-1700','700000.00','0.00',''], ['1-1800','77000.00','0.00',''], ['2-1100','0.00','777000.00','kontak']])
  await postDoc(perpetual, { kind:'purchase_invoice', date:'2026-03-03', is_cash:true,
    lines:[{ item_id:itemP, qty:'10', price:'76000' }] })
  // 12 keluar: 10 x 70.000 + 2 x 76.000 = 852.000. Dua baris barang yang sama dalam satu faktur memakai lapisan berurutan.
  const sale = await postDoc(perpetual, { kind:'sales_invoice', date:'2026-03-04', contact_id:customerP,
    lines:[{ item_id:itemP, qty:'8', price:'100000', tax_code:'BEBAS' }, { item_id:itemP, qty:'4', price:'100000', tax_code:'BEBAS' }] })
  assert.deepEqual(await journal(perpetual, sale), [
    ['1-1300','1200000.00','0.00','kontak'], ['4-1000','0.00','1200000.00',''], ['5-1000','852000.00','0.00',''], ['1-1700','0.00','852000.00','']])
  assert.deepEqual((await rows('select cost::text from source_document_lines where document_id=$1 order by line_no',[sale])).map(r => r.cost), ['560000.00','292000.00'])
  assert.equal(await scalar('select kas_issue_cost($1,$2,$3,$4)::text',[perpetual, itemP, '2026-03-31', 8]), '608000.00')
  await assert.rejects(postDoc(perpetual, { kind:'sales_invoice', date:'2026-03-05', contact_id:customerP,
    lines:[{ item_id:itemP, qty:'9', price:'1', tax_code:'BEBAS' }] }), /insufficient_stock/)
  assert.equal(await scalar("select count(*)::int from source_documents where company_id=$1 and kind='sales_invoice'",[perpetual]), 1)
})

test('void reverses the journal and removes stock moves; the document stays as batal', async () => {
  await acting('ani')
  const sale = await scalar("select id from source_documents where company_id=$1 and kind='sales_invoice'",[perpetual])
  const reversal = await scalar('select kas_document_void($1,$2,$3,$4)',[perpetual, sale, id(), '2026-03-06'])
  assert.equal(await scalar('select kind from journal_entries where id=$1',[reversal]), 'reversal')
  assert.equal(await scalar('select status from source_documents where id=$1',[sale]), 'void')
  assert.equal(await scalar('select count(*)::int from inventory_moves where document_id=$1',[sale]), 0)
  assert.equal(await scalar('select count(*)::int from kas_open_items($1,$2)',[perpetual, customerP]), 0)
  // Pembelian yang barangnya sudah terjual (sesudah pembelian itu) tidak boleh dibatalkan.
  const sale2 = await postDoc(perpetual, { kind:'sales_invoice', date:'2026-03-07', is_cash:true,
    lines:[{ item_id:itemP, qty:'1', price:'100000', tax_code:'BEBAS' }] })
  const buy1 = await scalar("select id from source_documents where company_id=$1 and number='FB-0001'",[perpetual])
  await assert.rejects(db.query('select kas_document_void($1,$2,$3,null)',[perpetual, buy1, id()]), /stock_used/)
  assert.ok(sale2)
})

test('opening balances per customer can be settled; links can point at document-style accounts', async () => {
  await acting('ani')
  await acting('budi')
  const cust = await scalar("select kas_contact_save($1,null,'customer','C1','Toko Lama')",[other])
  await db.query(`select kas_post_entry($1,$2,'2026-01-01','Saldo awal',$3,'opening')`, [other, id(),
    JSON.stringify([{ account_code:'1-1300', debit:'500000', credit:'0', contact_id:cust }, { account_code:'3-1000', debit:'0', credit:'500000' }])])
  const open = await rows('select invoice_id, number, outstanding::text from kas_open_items($1,$2)',[other, cust])
  assert.deepEqual(open, [{ invoice_id:null, number:'Saldo awal', outstanding:'500000.00' }])
  const r = await postDoc(other, { kind:'customer_receipt', date:'2026-02-03', contact_id:cust, settlements:[{ invoice_id:null, applied:'200000' }] })
  assert.deepEqual(await journal(other, r), [['1-1100','200000.00','0.00',''], ['1-1300','0.00','200000.00','kontak']])
  assert.equal(await scalar('select outstanding::text from kas_open_items($1,$2)',[other, cust]), '300000.00')
  // Akun terhubung: arahkan penjualan ke akun lain milik perusahaan sendiri; akun asing ditolak.
  await db.query(`select kas_links_set($1,'{"sales":"4-1100"}')`,[other])
  assert.equal((await scalar('select kas_links($1)',[other])).links.sales.code, '4-1100')
  await assert.rejects(db.query(`select kas_links_set($1,'{"sales":"9-9999"}')`,[other]), /invalid_account/)
  await assert.rejects(db.query(`select kas_links_set($1,'{"bogus":"4-1000"}')`,[other]), /invalid_input/)
  await db.query(`select kas_links_set($1,'{"sales":""}')`,[other])
  assert.equal((await scalar('select kas_links($1)',[other])).links.sales.code, '4-1000')
})

test('students cannot read or post into another student book; locked periods and missing contacts are refused', async () => {
  await acting('budi')
  assert.equal(await scalar('select count(*)::int from source_documents where company_id=$1',[periodic]), 0)
  await assert.rejects(postDoc(periodic, { kind:'cash_in', date:'2026-03-01', lines:[{ account_code:'3-1000', amount:'1' }] }), /not_allowed/)
  await assert.rejects(db.query('select * from kas_documents($1)',[periodic]), /not_allowed/)
  await acting('ani')
  await assert.rejects(postDoc(periodic, { kind:'sales_invoice', date:'2026-03-05', lines:[{ item_id:item, qty:'1', price:'1' }] }), /missing_contact/)
  await assert.rejects(postDoc(periodic, { kind:'sales_invoice', date:'2026-03-05', contact_id:supplier, lines:[{ item_id:item, qty:'1', price:'1' }] }), /invalid_contact/)
  await assert.rejects(postDoc(periodic, { kind:'sales_invoice', date:'2027-03-05', contact_id:customer, lines:[{ item_id:item, qty:'1', price:'1' }] }), /missing_period/)
  await assert.rejects(postDoc(periodic, { kind:'sales_invoice', number:'FJ-0001', date:'2026-03-05', contact_id:customer, lines:[{ item_id:item, qty:'1', price:'1' }] }), /duplicate_number/)
  // Kirim ulang permintaan yang sama tidak membuat bukti ganda.
  const req = id()
  await postDoc(periodic, { kind:'cash_in', date:'2026-03-20', lines:[{ account_code:'3-1000', amount:'5' }] }, req)
  await postDoc(periodic, { kind:'cash_in', date:'2026-03-20', lines:[{ account_code:'3-1000', amount:'5' }] }, req)
  assert.equal(await scalar("select count(*)::int from source_documents where company_id=$1 and kind='cash_in'",[periodic]), 2)
  const list = await rows('select number, kind, outstanding::text from kas_documents($1)',[periodic])
  assert.ok(list.some(d => d.number === 'FJ-0001' && d.outstanding === '0.00'))
  // Tabel hanya bisa dibaca, tidak bisa ditulis langsung.
  await assert.rejects(db.query("update source_documents set total=0 where company_id=$1",[periodic]), /permission denied/)
})

test('teacher sets the work mode of a draft assignment only', async () => {
  await acting('teacher')
  const items = [{ kind:'choice', prompt:'Faktur penjualan kredit dicatat ke?', options:['Piutang','Kas','Penjualan'], points:'5', answer:{ choice:0 } }]
  const assignment = await scalar("select kas_assignment_save(null,$1,'Transaksi dagang','',null,0,$2)",[classroom, JSON.stringify(items)])
  assert.equal(await scalar('select work_mode from assignments where id=$1',[assignment]), 'journal')
  await db.query("select kas_assignment_work_mode($1,'transaction')",[assignment])
  assert.equal(await scalar('select work_mode from assignments where id=$1',[assignment]), 'transaction')
  await assert.rejects(db.query("select kas_assignment_work_mode($1,'myob')",[assignment]), /invalid_input/)
  await acting('ani')
  await assert.rejects(db.query("select kas_assignment_work_mode($1,'mixed')",[assignment]), /not_allowed/)
  await acting('teacher')
  await db.query("select kas_assignment_status($1,'published')",[assignment])
  await assert.rejects(db.query("select kas_assignment_work_mode($1,'mixed')",[assignment]), /assignment_locked/)
})
