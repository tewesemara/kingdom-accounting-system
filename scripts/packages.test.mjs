import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { tkaAkl, ukkDagang, ukkJasa, ukkPemerintah } from '../src/ukk.ts'

// Paket soal bawaan (UKK jasa, UKK dagang, latihan pemerintah, simulasi TKA AKL) harus lolos validasi soal di database,
// jurnal kuncinya seimbang, dan total poinnya 100.
const db = new PGlite()
const guru = '00000000-0000-4000-a400-000000000001'
const scalar = async (query, args) => Object.values((await db.query(query, args)).rows[0])[0]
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
  for (const f of (await readdir(directory)).sort()) await db.exec(await readFile(new URL(f,directory),'utf8'))
  // Tes ini tidak menguji persetujuan akun (lihat approval.test.mjs): setiap pengguna boleh membuat sekolah.
  await db.exec("create or replace function kas_private.can_open_school() returns boolean language sql as 'select true'")
  await db.query("insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,'{\"display_name\":\"guru\"}','guru@example.test',now())",[guru])
  await db.exec('set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[guru])
  await scalar("select kas_company_file('UD Paket','service',2026,null,'SMK Paket','','','','')")
  const school = await scalar('select id from schools limit 1')
  classroom = await scalar("select kas_class_by_email($1,'','XII AKL')",[school])
})
after(async () => db.close())

for (const [name, pkg] of [['UKK jasa', ukkJasa(2026)], ['UKK dagang', ukkDagang(2026)], ['latihan pemerintah', ukkPemerintah(2026)], ['TKA AKL', tkaAkl()]]) {
  test(`paket ${name}: 100 poin, jurnal kunci seimbang, diterima database`, async () => {
    const total = pkg.items.reduce((s, i) => s + Number(i.points), 0) + Number(pkg.final_points)
    assert.equal(total, 100)
    for (const item of pkg.items.filter(i => i.kind === 'case')) {
      const sum = side => item.answer.lines.reduce((s, l) => s + Number(l[side]), 0)
      assert.equal(sum('debit'), sum('credit'), item.prompt)
    }
    for (const item of pkg.items.filter(i => i.kind === 'choice'))
      for (const c of item.answer.choices ?? [item.answer.choice]) assert.ok(c < item.options.length, item.prompt)
    const id = await scalar('select kas_assignment_save(null,$1,$2,$3,null,$4,$5)',
      [classroom, pkg.title, pkg.instructions, pkg.final_points, JSON.stringify(pkg.items)])
    assert.equal(Number(await scalar('select count(*) from assignment_items where assignment_id=$1',[id])), pkg.items.length)
    assert.equal(Number(await scalar('select count(*) from assignment_items where assignment_id=$1 and multi',[id])),
      pkg.items.filter(i => i.answer.choices).length)
  })
}

test('paket TKA AKL mengikuti komposisi bentuk soal TKA: 30 soal, 18 PG, 7 benar/salah, 5 PG kompleks', () => {
  const items = tkaAkl().items
  const multi = items.filter(i => i.answer.choices).length
  const tf = items.filter(i => i.options?.length === 2 && i.options[0] === 'Benar').length
  assert.deepEqual([items.length, items.length - multi - tf, tf, multi], [30, 18, 7, 5])
})
