import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Ganti nama dan hapus sekolah: hanya pemilik sekolah atau admin KAS; hapus hanya bila belum ada kelas.
const db = new PGlite()
const murid = '00000000-0000-4000-a960-000000000004', admin = '00000000-0000-4000-a960-000000000001', lain = '00000000-0000-4000-a960-000000000002', owner = '00000000-0000-4000-a960-000000000003'
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query, args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const lines = (debit, credit, amount) => JSON.stringify([
  { account_code: debit, debit: amount, credit: '0' }, { account_code: credit, debit: '0', credit: amount }])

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
  for (const [id, name, email] of [[murid, 'Murid', 'murid@example.test'], [admin, 'Admin', 'admin@example.test'], [lain, 'Lain', 'lain@example.test'], [owner, 'Owner', 'owner@example.test']])
    await db.query("insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,jsonb_build_object('display_name',$2::text),$3,now())", [id, name, email])
  await db.query('insert into kas_private.platform_admins(user_id) values($1)', [owner])
})
after(async () => db.close())

test('pemilik sekolah bisa mengganti nama; orang lain tidak', async () => {
  await acting(admin)
  await scalar("select kas_company_file('UD Contoh','service',2026,null,'SMK Salah Ketik','','','','')")
  const school = await scalar('select id from schools limit 1')
  await acting(lain)
  await assert.rejects(db.query("select kas_school_rename($1,'SMK Lain')", [school]), /not_allowed/)
  await acting(admin)
  await assert.rejects(db.query("select kas_school_rename($1,'   ')", [school]), /invalid_input/)
  await db.query("select kas_school_rename($1,'  SMK Negeri 1 Denpasar ')", [school])
  assert.equal(await scalar('select name from schools where id=$1', [school]), 'SMK Negeri 1 Denpasar')
  assert.equal(await scalar('select o.name from organizations o join schools s on s.organization_id=o.id where s.id=$1', [school]), 'SMK Negeri 1 Denpasar')
})

test('sekolah berisi kelas tidak bisa dihapus; sekolah kosong terhapus beserta perusahaan contohnya', async () => {
  await acting(admin)
  const school = await scalar('select id from schools limit 1')
  const company = await scalar('select id from companies limit 1')
  await db.query("select kas_post_entry($1,gen_random_uuid(),'2026-03-01','Setoran modal',$2::jsonb,'general')", [company, lines('1-1100', '3-1000', '5000000')])
  const classroom = await scalar("select kas_class_by_email($1,'','XI AKL 1')", [school])
  await assert.rejects(db.query('select kas_school_delete($1)', [school]), /school_has_classes/)
  await db.exec('reset role')
  await db.query('delete from class_codes where class_id=$1', [classroom])
  await db.query('delete from classes where id=$1', [classroom])
  await acting(lain)
  await assert.rejects(db.query('select kas_school_delete($1)', [school]), /not_allowed/)
  await acting(admin)
  await db.query('select kas_school_delete($1)', [school])
  await db.exec('reset role')
  assert.equal(Number(await scalar('select count(*) from schools')), 0)
  assert.equal(Number(await scalar('select count(*) from companies')), 0)
  assert.equal(Number(await scalar('select count(*) from journal_entries')), 0)
  assert.equal(Number(await scalar('select count(*) from organizations')), 0)
})

test('owner KAS bisa menghapus sekolah orang lain', async () => {
  await acting(admin)
  await scalar("select kas_company_file('UD Dua','trading',2026,null,'SMK Dua','','','','')")
  const school = await scalar('select id from schools limit 1')
  await acting(owner)
  await db.query("select kas_school_rename($1,'SMK Dua Baru')", [school])
  await db.query('select kas_school_delete($1)', [school])
  await db.exec('reset role')
  assert.equal(Number(await scalar('select count(*) from schools')), 0)
})

test('guru menghapus kelas: tugas, nilai, murid, dan perusahaan latihan ikut terhapus; lalu sekolah bisa dihapus', async () => {
  await acting(admin)
  await scalar("select kas_company_file('UD Tiga','service',2026,null,'SMK Tiga','','','','')")
  const school = await scalar('select id from schools limit 1')
  const classroom = await scalar("select kas_class_by_email($1,'','XI AKL 2')", [school])
  const code = await scalar('select code from class_codes where class_id=$1', [classroom])
  await db.query("select kas_material_add($1,'Dagang','trading',2026,'UD Dagang',true)", [classroom])
  const item = { kind: 'case', prompt: 'Setor modal', tx_date: '2026-01-02', points: '10', answer: {
    lines: [{ account_code: '1-1100', debit: '100', credit: '0' }, { account_code: '3-1000', debit: '0', credit: '100' }] } }
  const assignment = await scalar("select kas_assignment_save(null,$1,'Tugas 1','',null,0,$2)", [classroom, JSON.stringify([item])])
  await db.query("select kas_assignment_status($1,'published')", [assignment])
  await acting(murid)
  await rows('select * from kas_join_class($1)', [code])
  await db.query('select kas_answer_submit($1,$2)', [assignment, JSON.stringify({ 1: { lines: item.answer.lines } })])
  await db.exec('reset role')
  assert.equal(Number(await scalar('select count(*) from companies where practice_class=$1', [classroom])), 2)
  assert.equal(Number(await scalar('select count(*) from submissions')), 1)
  await acting(lain)
  await assert.rejects(db.query('select kas_class_delete($1)', [classroom]), /not_allowed/)
  await acting(murid)
  await assert.rejects(db.query('select kas_class_delete($1)', [classroom]), /not_allowed/)
  await acting(admin)
  await assert.rejects(db.query('select kas_school_delete($1)', [school]), /school_has_classes/)
  await db.query('select kas_class_delete($1)', [classroom])
  await db.exec('reset role')
  for (const table of ['classes', 'students', 'assignments', 'submissions', 'class_codes', 'class_materials'])
    assert.equal(Number(await scalar(`select count(*) from ${table}`)), 0, table)
  assert.equal(Number(await scalar('select count(*) from companies where practice_class is not null')), 0)
  assert.equal(Number(await scalar('select count(*) from profiles where id=$1', [murid])), 1, 'akun murid tetap ada')
  await acting(admin)
  await db.query('select kas_school_delete($1)', [school])
  await db.exec('reset role')
  assert.equal(Number(await scalar('select count(*) from companies')), 0)
})
