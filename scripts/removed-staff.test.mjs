import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Konsol Owner > akun guru yang dihapus tapi masih punya riwayat: aktifkan kembali, lepaskan email, hapus total.
const db = new PGlite()
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query, args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
async function asRoot() { await db.exec('reset role') }
const id = n => `00000000-0000-4000-ae52-00000000000${n}`
const owner = id(1), kepala = id(2), guru = id(3), guru2 = id(4), ani = id(5), adm = id(6)
const addUser = (user, name, role, email) => db.query(
  "insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,jsonb_build_object('display_name',$2::text,'role',$3::text,'email',$4::text),$4,now())",
  [user, name, role, email])
let school, kelas, ownCompany, aniCompany

before(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key,raw_user_meta_data jsonb,email text,email_change text default '',
      email_confirmed_at timestamptz,created_at timestamptz not null default now(),last_sign_in_at timestamptz,banned_until timestamptz);
    create table auth.identities(id serial primary key, user_id uuid not null references auth.users on delete cascade, provider text);
    create table auth.sessions(id serial primary key, user_id uuid not null references auth.users on delete cascade);
    create table auth.refresh_tokens(id serial primary key, user_id varchar(255));
    create function auth.uid() returns uuid language sql as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    grant usage on schema auth to authenticated, anon;
  `)
  const directory = new URL('../supabase/migrations/', import.meta.url)
  for (const f of (await readdir(directory)).sort()) await db.exec(await readFile(new URL(f, directory), 'utf8'))
  await db.exec("create or replace function kas_private.can_open_school() returns boolean language sql as 'select true'")
  await addUser(owner, 'Owner', null, 'owner@example.test')
  await addUser(kepala, 'Bu Kepala', 'teacher', 'kepala@example.test')
  await addUser(guru, 'Pak Guru', 'teacher', 'guru@example.test')
  await addUser(guru2, 'Pak Dua', 'teacher', 'dua@example.test')
  await addUser(ani, 'Ani', 'student', 'ani@example.test')
  await addUser(adm, 'Admin biasa', null, 'adm@example.test')
  await db.query("insert into auth.identities(user_id, provider) values($1,'google'),($1,'email'),($2,'google')", [guru2, guru])
  await db.query('insert into auth.sessions(user_id) values($1)', [guru2])
  await db.query('insert into auth.refresh_tokens(user_id) values($1)', [guru2])
  await db.query("insert into kas_private.platform_admins(user_id) values($1)", [owner])
  await db.query("insert into kas_private.platform_admins(user_id,level) values($1,'admin')", [adm])
  await acting(owner)
  school = (await rows("select * from kas_admin_school_create('SMK Satu','kepala@example.test')"))[0]
  for (const t of [guru, guru2]) { await acting(t); await rows('select * from kas_school_request($1)', [school.join_code]) }
  await acting(kepala)
  for (const t of [guru, guru2]) await db.query('select kas_teacher_review($1,$2,true)', [school.school_id, t])
  kelas = await scalar("select kas_class($1,$2,'X AK 1')", [school.school_id, guru])
  await acting(guru)
  await db.query("select * from kas_enroll_many($1,'{ani@example.test,calon@example.test}','service',2026)", [kelas])
  await db.query("select kas_company_file('UD Pribadi Guru','service',2026,null,'UD Pribadi Guru','','','','')")
  ownCompany = await scalar("select id from companies where name='UD Pribadi Guru'")
  await scalar('select kas_post_entry($1,$2,$3,$4,$5,$6)', [ownCompany, '52525252-0000-4000-8000-000000000001', '2026-01-02', 'Modal awal',
    JSON.stringify([{ account_code: '1-1100', debit: '1000000', credit: '0' }, { account_code: '3-1000', debit: '0', credit: '1000000' }]), 'general'])
  await asRoot()
  aniCompany = await scalar('select id from companies where practice_student=$1', [ani])
  // Pak Dua tercatat di log buku latihan murid: riwayat di perusahaan yang dipakai orang lain.
  await db.query("insert into audit_logs(company_id, actor_id, action, details) values($1,$2,'catatan','{}')", [aniCompany, guru2])
  await acting(owner)
  assert.equal(await scalar('select kas_admin_remove_staff($1)', [guru]), 'removed')
  assert.equal(await scalar('select kas_admin_remove_staff($1)', [guru2]), 'removed')
})
after(async () => db.close())

test('only the Super Admin sees and manages removed accounts', async () => {
  for (const who of [kepala, adm]) {
    await acting(who)
    await assert.rejects(db.query('select * from kas_admin_removed_staff()'), /not_allowed/)
    await assert.rejects(db.query('select kas_admin_restore_staff($1)', [guru2]), /not_allowed/)
    await assert.rejects(db.query('select kas_admin_release_email($1)', [guru2]), /not_allowed/)
    await assert.rejects(db.query("select kas_admin_purge_staff($1,'guru@example.test')", [guru]), /not_allowed/)
  }
})

test('the list shows removed accounts with their history', async () => {
  await acting(owner)
  const list = await rows('select * from kas_admin_removed_staff()')
  assert.deepEqual(list.map(r => r.email).sort(), ['dua@example.test', 'guru@example.test'])
  const g = list.find(r => r.user_id === guru)
  assert.equal(g.private_companies, 1)
  assert.equal(typeof Number(g.shared_journals), 'number')
  assert.ok(Number(g.journals) >= 1)
  const d = list.find(r => r.user_id === guru2)
  assert.equal(Number(d.logs), 1)
  assert.equal(d.email_released, false)
  // Akun aktif tidak bisa diaktifkan kembali / dilepas / dihapus lewat jalur ini.
  await assert.rejects(db.query('select kas_admin_restore_staff($1)', [kepala]), /not_removed/)
})

test('restore unblocks and approves the old account', async () => {
  await acting(owner)
  await db.query('select kas_admin_restore_staff($1)', [guru2])
  await asRoot()
  const u = (await rows('select u.banned_until, p.approval from auth.users u join profiles p on p.id=u.id where u.id=$1', [guru2]))[0]
  assert.equal(u.banned_until, null)
  assert.equal(u.approval, 'approved')
  await acting(owner)
  assert.ok(!(await rows('select * from kas_admin_removed_staff()')).some(r => r.user_id === guru2))
  assert.equal(await scalar('select kas_admin_remove_staff($1)', [guru2]), 'removed')
})

test('release email frees the address and drops every sign-in method', async () => {
  await acting(owner)
  await db.query('select kas_admin_release_email($1)', [guru2])
  await asRoot()
  const u = (await rows('select email, raw_user_meta_data, banned_until from auth.users where id=$1', [guru2]))[0]
  assert.equal(u.email, `${guru2}@dilepas.kas.invalid`)
  assert.equal(u.raw_user_meta_data.email, undefined)
  assert.ok(u.banned_until)
  assert.equal(await scalar('select count(*)::int from auth.identities where user_id=$1', [guru2]), 0)
  assert.equal(await scalar('select count(*)::int from auth.sessions where user_id=$1', [guru2]), 0)
  assert.equal(await scalar('select count(*)::int from auth.refresh_tokens where user_id=$1', [guru2]), 0)
  assert.equal(await scalar("select count(*)::int from auth.identities where user_id=$1", [guru]), 1)
  assert.equal(await scalar("select count(*)::int from auth.users where lower(email)='dua@example.test'"), 0)
  // Riwayatnya tetap ada atas nama akun lama.
  assert.equal(await scalar('select count(*)::int from audit_logs where actor_id=$1', [guru2]), 1)
  await acting(owner)
  const d = (await rows('select * from kas_admin_removed_staff()')).find(r => r.user_id === guru2)
  assert.equal(d.email_released, true)
  await assert.rejects(db.query('select kas_admin_restore_staff($1)', [guru2]), /email_released/)
  await assert.rejects(db.query('select kas_admin_release_email($1)', [guru2]), /email_released/)
})

test('full delete of a released account clears its logs but keeps the student book', async () => {
  await acting(owner)
  await assert.rejects(db.query("select kas_admin_purge_staff($1,'dua@example.test')", [guru2]), /confirm_mismatch/)
  assert.equal(await scalar('select kas_admin_purge_staff($1,$2)', [guru2, `${guru2}@dilepas.kas.invalid`]), 0)
  await asRoot()
  assert.equal(await scalar('select count(*)::int from auth.users where id=$1', [guru2]), 0)
  assert.equal(await scalar('select count(*)::int from audit_logs where actor_id=$1', [guru2]), 0)
  assert.equal(await scalar('select count(*)::int from companies where id=$1', [aniCompany]), 1)
})

test('full delete needs the exact email, then removes the account and its private company', async () => {
  await acting(owner)
  await assert.rejects(db.query("select kas_admin_purge_staff($1,'salah@example.test')", [guru]), /confirm_mismatch/)
  await acting(ani)
  await db.query('select kas_year($1,2026)', [aniCompany]).catch(() => {})
  const studentJournal = await db.query("select kas_post_entry($1,$2,'2026-01-03','Saldo dari guru',$3,'general')", [aniCompany, '52525252-0000-4000-8000-000000000002',
    JSON.stringify([{ account_code: '1-1100', debit: '500000', credit: '0' }, { account_code: '3-1000', debit: '0', credit: '500000' }])]).then(() => true, () => false)
  assert.ok(studentJournal, 'journal in the student book was posted')
  await asRoot()
  await db.query("update journal_entries set created_by=$1 where memo='Saldo dari guru'", [guru])
  await acting(owner)
  const listed = (await rows('select * from kas_admin_removed_staff()')).find(r => r.user_id === guru)
  assert.equal(Number(listed.shared_journals), 1)
  assert.equal(await scalar("select kas_admin_purge_staff($1,' GURU@example.test ')", [guru]), 1)
  await asRoot()
  assert.equal(await scalar('select count(*)::int from auth.users where id=$1', [guru]), 0)
  assert.equal(await scalar('select count(*)::int from profiles where id=$1', [guru]), 0)
  assert.equal(await scalar('select count(*)::int from companies where id=$1', [ownCompany]), 0)
  assert.equal(await scalar("select count(*)::int from schools where name='UD Pribadi Guru'"), 0)
  assert.equal(await scalar("select count(*)::int from organizations where name='UD Pribadi Guru'"), 0)
  // Kelas, murid, dan pendaftaran tertunda tetap ada, dipegang admin sekolah.
  assert.equal(await scalar('select teacher_id from classes where id=$1', [kelas]), kepala)
  assert.equal(await scalar('select count(*)::int from companies where id=$1', [aniCompany]), 1)
  assert.equal(await scalar("select created_by from pending_enrollments where email='calon@example.test'"), kepala)
  assert.equal(await scalar("select created_by from journal_entries where memo='Saldo dari guru'"), owner)
  const log = await scalar("select count(*)::int from activity_logs where detail->>'action'='staff_purged' and detail->>'email'='guru@example.test'")
  assert.equal(log, 1)
})
