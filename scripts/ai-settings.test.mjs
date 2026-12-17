import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Otak AI: hanya Super Admin KAS yang bisa mengganti; semua pengguna masuk bisa membaca pilihan aktif (dipakai fungsi AI).
const db = new PGlite()
const rows = async (query, args) => (await db.query(query, args)).rows
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const owner = '00000000-0000-4000-ae20-000000000001', admin = '00000000-0000-4000-ae20-000000000002', guru = '00000000-0000-4000-ae20-000000000003'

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
  for (const [id, name, role] of [[owner, 'Owner', null], [admin, 'Admin', null], [guru, 'Pak Guru', 'teacher']])
    await db.query(`insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,jsonb_build_object('display_name',$2::text,'role',$3::text),$4,now())`,
      [id, name, role, name.replace(' ', '').toLowerCase() + '@example.test'])
  await db.query('insert into kas_private.platform_admins(user_id) values($1)', [owner])
  await db.query("insert into kas_private.platform_admins(user_id,level) values($1,'admin')", [admin])
})
after(async () => db.close())

test('bawaan: otak standar dengan kunci gratis, terbaca oleh guru', async () => {
  await acting(guru)
  assert.deepEqual((await rows('select kas_ai_config() as c'))[0].c, { provider: 'gemini', brain: 'standar', key_tier: 'gratis' })
  await assert.rejects(db.query('select * from kas_private.ai_settings'), /permission denied/)
})

test('guru dan Admin KAS biasa tidak bisa mengganti otak AI', async () => {
  for (const who of [guru, admin]) {
    await acting(who)
    await assert.rejects(db.query("select kas_admin_set_ai('pintar','berbayar')"), /not_allowed/)
  }
  await acting(guru)
  await assert.rejects(db.query('select * from kas_admin_ai_settings()'), /not_allowed/)
  await acting(admin)
  assert.equal((await rows('select * from kas_admin_ai_settings()'))[0].brain, 'standar')
})

test('Super Admin mengganti otak AI, tercatat di aktivitas', async () => {
  await acting(owner)
  await assert.rejects(db.query("select kas_admin_set_ai('jenius','gratis')"), /invalid_input/)
  await db.query("select kas_admin_set_ai('hemat','berbayar')")
  const [row] = await rows('select * from kas_admin_ai_settings()')
  assert.equal(row.brain, 'hemat'); assert.equal(row.key_tier, 'berbayar'); assert.equal(row.updated_by_name, 'Owner')
  await acting(guru)
  assert.deepEqual((await rows('select kas_ai_config() as c'))[0].c, { provider: 'gemini', brain: 'hemat', key_tier: 'berbayar' })
  await db.exec('reset role')
  const [log] = await rows("select detail from public.activity_logs where event = 'admin_action' order by occurred_at desc limit 1")
  assert.equal(log.detail.action, 'ai_changed'); assert.equal(log.detail.from_brain, 'standar'); assert.equal(log.detail.brain, 'hemat')
})

test('Super Admin memilih penyedia ChatGPT atau Claude; penyedia lain ditolak', async () => {
  await acting(owner)
  await assert.rejects(db.query("select kas_admin_set_ai('standar','gratis','grok')"), /invalid_input/)
  await db.query("select kas_admin_set_ai('pintar','gratis','claude')")
  assert.equal((await rows('select * from kas_admin_ai_settings()'))[0].provider, 'claude')
  await acting(guru)
  assert.deepEqual((await rows('select kas_ai_config() as c'))[0].c, { provider: 'claude', brain: 'pintar', key_tier: 'gratis' })
  await acting(owner)
  await db.query("select kas_admin_set_ai('hemat','gratis','openai')")
  await db.exec('reset role')
  const [log] = await rows("select detail from public.activity_logs where event = 'admin_action' order by occurred_at desc limit 1")
  assert.equal(log.detail.provider, 'openai'); assert.equal(log.detail.from_provider, 'claude')
})
