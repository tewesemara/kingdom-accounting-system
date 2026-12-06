import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Owner (Super Admin) menghapus sekolah, guru, atau siswa beserta datanya, dengan konfirmasi nama/email.
const db = new PGlite()
const names = ['owner', 'adminkas', 'kepala', 'pengajar', 'ani', 'budi', 'kepala2']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-b800-' + String(i + 1).padStart(12, '0')]))
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query, args))[0])[0]
const count = async (query, args) => Number(await scalar(query, args))
async function acting(name) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name]])
}
async function asRoot(query, args) { await db.exec('reset role'); return rows(query, args) }
let schoolA, schoolB, classroom, n = 0
const post = (company, debit, credit) => scalar('select kas_post_entry($1,$2,$3,$4,$5,$6)', [company,
  '33333333-0000-4000-8000-' + String(++n).padStart(12, '0'), '2026-01-05', 'Setoran modal ' + n,
  JSON.stringify([{ account_code: debit, debit: '1000', credit: '0' }, { account_code: credit, debit: '0', credit: '1000' }]), 'general'])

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
  for (const file of (await readdir(directory)).sort()) await db.exec(await readFile(new URL(file, directory), 'utf8'))
  for (const name of names) await db.query('insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,$2,$3,now())',
    [users[name], JSON.stringify({ display_name: name }), name + '@example.test'])
  await db.query("insert into kas_private.platform_admins(user_id, level) values ($1,'super_admin'), ($2,'admin')", [users.owner, users.adminkas])

  await acting('kepala')
  await scalar("select kas_company_file('UD Contoh','service',2026,null,'SMK Alfa','','','','')")
  schoolA = await scalar("select id from schools where name='SMK Alfa'")
  classroom = await scalar("select kas_class_by_email($1,'pengajar@example.test','XI AKL 1')", [schoolA])
  const enrolled = await rows("select status from kas_enroll_many($1,'{ani@example.test,budi@example.test}','service',2026)", [classroom])
  assert.deepEqual(enrolled.map(r => r.status), ['enrolled', 'enrolled'])
  await acting('ani')
  const aniCompany = await scalar('select id from companies')
  await post(aniCompany, '1-1100', '3-1000')
  await acting('pengajar')
  await post(aniCompany, '1-1100', '3-1000')

  await acting('kepala2')
  await scalar("select kas_company_file('CV Beta','service',2026,null,'SMK Beta','','','','')")
  await db.exec('reset role')
  schoolB = await scalar("select id from schools where name='SMK Beta'")
})
after(async () => db.close())

test('only the super admin can delete; admins can list schools; others see nothing', async () => {
  await acting('adminkas')
  const list = await rows('select name, classes, students, owner_email from kas_owner_schools()')
  assert.deepEqual(list.map(s => [s.name, Number(s.classes), Number(s.students), s.owner_email]),
    [['SMK Alfa', 1, 2, 'kepala@example.test'], ['SMK Beta', 0, 0, 'kepala2@example.test']])
  await assert.rejects(db.query("select kas_owner_delete_school($1,'SMK Beta')", [schoolB]), /not_allowed/)
  await assert.rejects(db.query("select kas_owner_delete_account($1,'budi@example.test')", [users.budi]), /not_allowed/)
  await acting('kepala')
  await assert.rejects(db.query('select * from kas_owner_schools()'), /not_allowed/)
  await assert.rejects(db.query("select kas_owner_delete_account($1,'budi@example.test')", [users.budi]), /not_allowed/)
  await assert.rejects(db.query('select kas_private.purge_companies($1)', [[]]), /permission denied/)
})

test('confirmation must match, and protected accounts cannot be deleted', async () => {
  await acting('owner')
  await assert.rejects(db.query("select kas_owner_delete_school($1,'SMK Salah')", [schoolB]), /confirm_mismatch/)
  await assert.rejects(db.query("select kas_owner_delete_account($1,'orang@example.test')", [users.budi]), /confirm_mismatch/)
  await assert.rejects(db.query("select kas_owner_delete_account($1,'owner@example.test')", [users.owner]), /not_allowed/)
  await assert.rejects(db.query("select kas_owner_delete_account($1,'adminkas@example.test')", [users.adminkas]), /not_allowed/)
  await assert.rejects(db.query("select kas_owner_delete_account($1,'kepala2@example.test')", [users.kepala2]), /owns_school/)
})

test('deleting a student removes the account, practice company, journals and enrolment only', async () => {
  await db.exec('reset role')
  const aniCompany = await scalar('select id from companies where practice_student=$1', [users.ani])
  assert.equal(await count('select count(*) from journal_entries where company_id=$1', [aniCompany]), 2)
  await acting('owner')
  await db.query("select kas_owner_delete_account($1,' ANI@example.test ')", [users.ani])
  await db.exec('reset role')
  assert.equal(await count('select count(*) from auth.users where id=$1', [users.ani]), 0)
  assert.equal(await count('select count(*) from profiles where id=$1', [users.ani]), 0)
  assert.equal(await count('select count(*) from companies where id=$1', [aniCompany]), 0)
  assert.equal(await count('select count(*) from journal_entries where company_id=$1', [aniCompany]), 0)
  assert.equal(await count('select count(*) from students where user_id=$1', [users.ani]), 0)
  assert.equal(await count('select count(*) from students where user_id=$1', [users.budi]), 1, 'siswa lain tetap')
  assert.equal(await count('select count(*) from classes where id=$1', [classroom]), 1)
  const log = await rows("select detail->>'action' as action from activity_logs where user_id=$1 and event='admin_action'", [users.owner])
  assert.ok(log.some(l => l.action === 'account_deleted'))
})

test('deleting a teacher removes the classes they teach; student accounts stay', async () => {
  await acting('owner')
  await db.query("select kas_owner_delete_account($1,'pengajar@example.test')", [users.pengajar])
  await db.exec('reset role')
  assert.equal(await count('select count(*) from auth.users where id=$1', [users.pengajar]), 0)
  assert.equal(await count('select count(*) from classes where id=$1', [classroom]), 0)
  assert.equal(await count('select count(*) from companies where practice_student=$1', [users.budi]), 0)
  assert.equal(await count('select count(*) from auth.users where id=$1', [users.budi]), 1, 'akun siswa tetap ada')
  assert.equal(await count('select count(*) from schools where id=$1', [schoolA]), 1)
})

test('deleting a school removes its organization when it has no other school; then its owner can be deleted', async () => {
  await acting('owner')
  await db.query("select kas_owner_delete_school($1,'SMK Alfa')", [schoolA])
  await db.exec('reset role')
  assert.equal(await count("select count(*) from schools where name='SMK Alfa'"), 0)
  assert.equal(await count('select count(*) from organizations where owner_id=$1', [users.kepala]), 0)
  assert.equal(await count("select count(*) from companies where name='UD Contoh'"), 0)
  assert.equal(await count("select count(*) from schools where name='SMK Beta'"), 1, 'sekolah lain tetap')
  assert.equal(await count("select count(*) from companies where name='CV Beta'"), 1)
  assert.equal(await count('select count(*) from auth.users where id=$1', [users.kepala]), 1, 'akun pemilik tetap ada')
  await acting('owner')
  await db.query("select kas_owner_delete_account($1,'kepala@example.test')", [users.kepala])
  await db.exec('reset role')
  assert.equal(await count('select count(*) from auth.users where id=$1', [users.kepala]), 0)
})
