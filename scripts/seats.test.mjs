import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Daftar murid dan denah meja: guru melihat data lengkap dan mengatur meja; murid hanya melihat denah.
const db = new PGlite()
const guru = '00000000-0000-4000-a970-000000000001', lain = '00000000-0000-4000-a970-000000000002'
const rina = '00000000-0000-4000-a970-000000000003', budi = '00000000-0000-4000-a970-000000000004'
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query, args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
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
  for (const f of (await readdir(directory)).sort()) await db.exec(await readFile(new URL(f, directory), 'utf8'))
  await db.exec("create or replace function kas_private.can_open_school() returns boolean language sql as 'select true'")
  for (const [id, name, email] of [[guru, 'Guru', 'guru@example.test'], [lain, 'Lain', 'lain@example.test'], [rina, 'Rina', 'rina@example.test'], [budi, 'Budi', 'budi@example.test']])
    await db.query("insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,jsonb_build_object('display_name',$2::text),$3,now())", [id, name, email])
  await acting(guru)
  await scalar("select kas_company_file('UD Denah','service',2026,null,'SMK Denah','','','','')")
  const school = await scalar('select id from schools limit 1')
  classroom = await scalar("select kas_class_by_email($1,'','XI AKL 1')", [school])
  const code = await scalar('select code from class_codes where class_id=$1', [classroom])
  for (const id of [rina, budi]) { await acting(id); await rows('select * from kas_join_class($1)', [code]) }
})
after(async () => db.close())

const roster = async () => (await rows('select kas_class_roster($1) r', [classroom]))[0].r

test('guru melihat daftar murid lengkap dengan denah bawaan', async () => {
  await acting(guru)
  const r = await roster()
  assert.equal(r.can_edit, true)
  assert.equal(r.saved, false)
  assert.equal(r.seat_cols, 6)
  assert.deepEqual(r.students.map(s => s.name), ['Budi', 'Rina'])
  assert.equal(r.students[1].email, 'rina@example.test')
  assert.equal(r.students[1].submitted, 0)
  assert.equal(r.students[1].seat_row, null)
})

test('guru menyimpan denah; murid hanya melihat mejanya sendiri', async () => {
  await acting(guru)
  await db.query('select kas_seats_save($1,4,6,2,$2::jsonb)', [classroom, JSON.stringify([
    { user_id: rina, seat_row: 1, seat_col: 1 }, { user_id: budi, seat_row: 1, seat_col: 2 }])])
  await acting(rina)
  const r = await roster()
  assert.equal(r.can_edit, false)
  assert.equal(r.seat_rows, 4)
  const me = r.students.find(s => s.me)
  assert.deepEqual([me.name, me.seat_row, me.seat_col, me.email, me.nis, me.average], ['Rina', 1, 1, null, null, null])
  assert.deepEqual(r.students.map(s => s.name), ['Rina'], 'murid tidak melihat nama teman sekelas')
  assert.deepEqual(r.taken, [[1, 2]], 'meja teman hanya posisinya')
  assert.ok(!JSON.stringify(r).includes('Budi'))
  await assert.rejects(db.query('select kas_seats_save($1,4,6,2,$2::jsonb)', [classroom, '[]']), /not_allowed/)
  const direct = await rows('select * from class_seats').catch(() => [])
  assert.equal(direct.length, 0, 'tabel tidak bisa dibaca langsung')
})

test('denah ditolak bila meja dobel, di luar ukuran, atau bukan murid kelas', async () => {
  await acting(guru)
  const bad = [
    [{ user_id: rina, seat_row: 1, seat_col: 1 }, { user_id: budi, seat_row: 1, seat_col: 1 }],
    [{ user_id: rina, seat_row: 5, seat_col: 1 }],
    [{ user_id: lain, seat_row: 1, seat_col: 1 }],
  ]
  for (const seats of bad) await assert.rejects(db.query('select kas_seats_save($1,4,6,2,$2::jsonb)', [classroom, JSON.stringify(seats)]), /invalid_input/)
  await acting(lain)
  await assert.rejects(db.query('select kas_class_roster($1)', [classroom]), /not_allowed/)
})

test('menghapus kelas ikut menghapus denah', async () => {
  await acting(guru)
  await db.query('select kas_class_delete($1)', [classroom])
  await db.exec('reset role')
  assert.equal(Number(await scalar('select count(*) from class_seats')), 0)
  assert.equal(Number(await scalar('select count(*) from class_seat_layouts')), 0)
})
