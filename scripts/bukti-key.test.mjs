import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Kunci soal Mode Transaksi (src/bukti.ts) harus sama persis dengan jurnal yang dibuat server dari bukti yang benar.
const b = await import('../src/bukti.ts')
const db = new PGlite()
const names = ['school','teacher','ani']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-f000-' + String(i+1).padStart(12,'0')]))
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(name) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name]])
}
let n = 0
const id = () => '66666666-0000-4000-8000-' + String(++n).padStart(12,'0')
let classroom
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
  classroom = await scalar("select kas_class($1,$2,'XII AK')",[school,users.teacher])
  await acting('teacher')
  await db.query("select kas_enroll($1,$2,'Dagang ani','trading',2026)",[classroom,users.ani])
})
after(async () => db.close())

async function scenario(system, method) {
  await acting('teacher')
  const material = await scalar("select kas_material_add($1,$2,'trading',2026,'UD Uji',true)",[classroom, 'Uji ' + system + method])
  await db.query("select kas_material_settings($1,$2,'PPN')",[material, system])
  await acting('ani')
  const company = await scalar('select id from companies where practice_student=$1 and practice_material=$2',[users.ani, material])
  const accounts = await rows('select code,name,kind,is_header,is_active from chart_of_accounts where company_id=$1',[company])
  const expense = accounts.find(a => a.kind === 'expense' && !a.is_header).code
  const item = await scalar("select kas_item_save($1,null,'BRG-01','Kemeja','pcs',$2)",[company, method])
  const customer = await scalar("select kas_contact_save($1,null,'customer','P01','Toko Sinar')",[company])
  const supplier = await scalar("select kas_contact_save($1,null,'supplier','S01','PT Grosir')",[company])
  const docs = [
    { kind: 'purchase_invoice', number: 'FB-1', date: '2026-12-02', party: 'PT Grosir', freight: 50000, lines: [{ item_code: 'BRG-01', qty: 10, price: 70000 }] },
    { kind: 'purchase_invoice', number: 'FB-2', date: '2026-12-03', party: 'PT Grosir', tax_code: 'PPN-DPP', lines: [{ item_code: 'BRG-01', qty: 10, price: 76000, discount_pct: 5 }] },
    { kind: 'sales_invoice', number: 'FJ-1', date: '2026-12-05', party: 'Toko Sinar', tax_code: 'PPN-DPP', terms: '2/10, n/30', lines: [{ item_code: 'BRG-01', qty: 12, price: 100000 }] },
    { kind: 'sales_invoice', number: 'FJ-2', date: '2026-12-06', cash: true, lines: [{ description: 'Jasa pasang', account_code: '4-1000', qty: 1, price: 250000 }] },
    { kind: 'customer_receipt', number: 'BKM-1', date: '2026-12-10', party: 'Toko Sinar', terms: '2/10, n/30', settles: [{ invoice: 'FJ-1' }] },
    { kind: 'supplier_payment', number: 'BKK-1', date: '2026-12-12', party: 'PT Grosir', settles: [{ invoice: 'FB-1', amount: 500000 }] },
    { kind: 'cash_out', number: 'KK-1', date: '2026-12-13', lines: [{ account_code: expense, description: 'Listrik', price: 300000 }] },
    { kind: 'cash_in', number: 'KM-1', date: '2026-12-14', lines: [{ account_code: '3-1000', description: 'Setoran modal', price: 1000000 }] },
    // kas_048: PPN 10%, baris ongkos kirim tanpa PPN, dan potongan pembelian (perpetual: ke akun Potongan Pembelian bila ada).
    { kind: 'sales_invoice', number: 'FJ-3', date: '2026-12-15', party: 'Toko Sinar', tax_code: 'PPN-SEPULUH', lines: [{ item_code: 'BRG-01', qty: 2, price: 100000 },
      { account_code: '4-1000', description: 'Ongkos kirim', qty: 1, price: 25000, tax_code: 'BEBAS' }] },
    { kind: 'supplier_payment', number: 'BKK-2', date: '2026-12-16', party: 'PT Grosir', settles: [{ invoice: 'FB-2', amount: 500000, discount: 10000 }] },
  ].map(d => b.cleanBukti(d))
  const keys = b.buktiKeys(docs, { accounts, inventory: system, taxCode: 'PPN', stock: [{ code: 'BRG-01', name: 'Kemeja', method, qty: 0, unit_cost: 0 }] })
  for (const k of keys) assert.deepEqual(k.problems, [])
  const ids = {}
  for (const [i, d] of docs.entries()) {
    const request = id(); ids[d.number] = request
    const contact = d.kind === 'sales_invoice' || d.kind === 'customer_receipt' ? customer : supplier
    let doc
    if (d.kind.endsWith('invoice')) doc = { kind: d.kind, number: d.number, date: d.date, contact_id: d.cash ? null : contact, is_cash: !!d.cash,
      freight: d.freight ?? '0', lines: d.lines.map(l => ({ item_id: l.item_code ? item : null, account_code: l.item_code ? null : l.account_code,
        qty: l.qty, price: l.price, discount_pct: l.discount_pct ?? '0', tax_code: l.tax_code ?? d.tax_code ?? 'PPN' })) }
    else if (d.kind === 'customer_receipt' || d.kind === 'supplier_payment') {
      // Murid mengisi potongan dari syarat pembayaran (KAS menyarankannya di formulir).
      const open = await rows('select invoice_id, outstanding::text from kas_open_items($1,$2)',[company, contact])
      const inv = open.find(o => o.invoice_id === ids[d.settles[0].invoice])
      const applied = d.settles[0].amount ?? inv.outstanding
      const disc = d.settles[0].discount !== undefined ? String(d.settles[0].discount) : d.terms ? (Number(applied) * 0.02).toFixed(2) : '0'
      doc = { kind: d.kind, number: d.number, date: d.date, contact_id: contact, settlements: [{ invoice_id: inv.invoice_id, applied, discount: disc }] }
    } else doc = { kind: d.kind, number: d.number, date: d.date, lines: d.lines.map(l => ({ account_code: l.account_code, amount: l.price })) }
    await db.query('select kas_document_post($1,$2,$3)',[company, request, JSON.stringify(doc)])
    const server = await rows(`select account_code, sum(debit)::numeric d, sum(credit)::numeric c from journal_lines where company_id=$1 and entry_id=$2
      group by account_code, debit > 0 order by account_code, d`,[company, request])
    const mine = keys[i].lines.map(l => ({ account_code: l.account_code, d: Number(l.debit), c: Number(l.credit) }))
      .sort((x, y) => x.account_code.localeCompare(y.account_code) || x.d - y.d)
    assert.deepEqual(mine, server.map(r => ({ account_code: r.account_code, d: Number(r.d), c: Number(r.c) })), `${system}/${method} ${d.number}`)
  }
  return keys
}

test('periodic keys equal the server journals', async () => { await scenario('periodic', 'fifo') })
test('perpetual FIFO keys equal the server journals (COGS from the stock card)', async () => {
  const keys = await scenario('perpetual', 'fifo')
  assert.ok(keys[2].lines.some(l => l.account_code === '5-1000' && Number(l.debit) > 0))
})
test('perpetual moving average keys equal the server journals', async () => { await scenario('perpetual', 'average') })

test('cleanBukti reads AI numbers and refuses unreadable notas', () => {
  assert.equal(b.num('Rp1.250.000'), '1250000')
  assert.equal(b.num('1250000,5'), '1250000.5')
  assert.equal(b.cleanBukti({ kind: 'gift', number: '1', date: '2026-01-01' }), null)
  assert.equal(b.cleanBukti({ kind: 'cash_in', number: 'KM-1', date: '2025-03-04' }, 2026).date, '2026-03-04')
  assert.deepEqual(b.parseTerms('2/10, n/30'), { pct: '2', days: 10 })
  assert.equal(b.parseTerms('n/30'), null)
})

test('problems are reported: unknown item in perpetual, unknown invoice, missing stock', () => {
  const accounts = [['1-1100','Kas','asset'],['1-1300','Piutang Usaha','asset'],['1-1700','Persediaan Barang Dagang','asset'],['2-1500','PPN Keluaran','liability'],
    ['4-1000','Penjualan','revenue'],['5-1000','Harga Pokok Penjualan','cost_of_sales']].map(([code,name,kind]) => ({ code, name, kind }))
  const ctx = { accounts, inventory: 'perpetual', taxCode: 'PPN', stock: [{ code: 'A', name: 'Apel', qty: 2, unit_cost: 1000 }] }
  const keys = b.buktiKeys([
    b.cleanBukti({ kind: 'sales_invoice', number: 'F1', date: '2026-01-02', party: 'X', lines: [{ item_code: 'A', qty: 3, price: 2000 }] }),
    b.cleanBukti({ kind: 'sales_invoice', number: 'F2', date: '2026-01-03', party: 'X', lines: [{ description: 'Jeruk', qty: 1, price: 2000 }] }),
    b.cleanBukti({ kind: 'customer_receipt', number: 'R1', date: '2026-01-04', party: 'X', settles: [{ invoice: 'F9' }] }),
  ], ctx)
  assert.match(keys[0].problems.join(' '), /Stok/)
  assert.match(keys[1].problems.join(' '), /Jeruk/)
  assert.match(keys[2].problems.join(' '), /F9/)
  // Nama akun naskah dipakai untuk menebak akun terhubung
  assert.equal(b.guessLinks([{ code: '1-1210', name: 'Piutang Dagang', kind: 'asset' }]).receivable, '1-1210')
})
