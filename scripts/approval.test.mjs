import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Persetujuan akun: admin sekolah disetujui owner; guru disetujui admin sekolahnya atau owner.
const db = new PGlite()
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const id = n => `00000000-0000-4000-ac00-00000000000${n}`
const owner = id(1), admin = id(2), guru = id(3), murid = id(4), guru2 = id(5)
const school = (name) => scalar("select kas_company_file('UD Sekolah','service',2026,null,$1,'','','','')", [name])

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
  for (const [user, name, role] of [[owner,'Owner',null],[admin,'Admin Sekolah','school_admin'],[guru,'Guru','teacher'],[murid,'Murid','student'],[guru2,'Guru Dua','teacher']])
    await db.query("insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,jsonb_build_object('display_name',$2::text,'role',$3::text),$4,now())",
      [user, name, role, `${name.toLowerCase().replace(/ /g,'')}@example.test`])
  await db.query('insert into kas_private.platform_admins(user_id) values($1)', [owner])
})
after(async () => db.close())

test('school admins and teachers start pending and cannot open a school; students never can', async () => {
  await db.exec('reset role')
  assert.deepEqual((await rows('select account_role, approval from public.profiles where id = any($1) order by display_name', [[admin, guru, murid]]))
    .map(r => [r.account_role, r.approval]), [['school_admin','pending'],['teacher','pending'],['student',null]])
  for (const user of [admin, guru, murid]) {
    await acting(user)
    await assert.rejects(school('SMK Coba'), /approval_required/)
  }
  await acting(admin)
  await assert.rejects(db.query('select * from kas_admin_approvals()'), /not_allowed/)
  await assert.rejects(db.query('select kas_admin_review($1,true)', [guru]), /not_allowed/)
})

test('the owner approves the school admin, who then opens a school with a school code', async () => {
  await acting(owner)
  const pending = await rows('select user_id, approval from kas_admin_approvals()')
  assert.ok(pending.some(r => r.user_id === admin && r.approval === 'pending'))
  await db.query('select kas_admin_review($1,true)', [admin])
  await acting(admin)
  await school('SMK Persetujuan')
  const code = await scalar('select join_code from schools')
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/)
})

test('a teacher requests with the school code; the school admin approves; the teacher creates own classes there', async () => {
  await acting(admin)
  const code = await scalar('select join_code from schools')
  await acting(murid)
  await assert.rejects(db.query('select * from kas_school_request($1)', [code]), /not_allowed/)
  await acting(guru)
  assert.equal((await rows('select * from kas_school_request($1)', ['ZZZZZZ']))[0].status, 'invalid_code')
  const asked = (await rows('select * from kas_school_request($1)', [code.toLowerCase()]))[0]
  assert.equal(asked.status, 'requested'); assert.equal(asked.school_name, 'SMK Persetujuan')
  assert.equal((await rows('select * from kas_school_request($1)', [code]))[0].status, 'pending')
  const schoolId = (await rows('select school_id from school_teachers'))[0].school_id
  await assert.rejects(db.query("select kas_class_by_email($1,'','X AKL 1')", [schoolId]), /not_allowed/)
  assert.equal((await rows('select * from schools')).length, 0, 'guru menunggu sudah melihat sekolah')
  await acting(guru2)
  await assert.rejects(db.query('select kas_teacher_review($1,$2,true)', [schoolId, guru]), /not_allowed/)
  await acting(admin)
  const list = await rows('select display_name, status from kas_school_teachers()')
  assert.deepEqual(list.map(r => [r.display_name, r.status]), [['Guru','pending']])
  await db.query('select kas_teacher_review($1,$2,true)', [schoolId, guru])
  await acting(guru)
  assert.equal(await scalar('select approval from profiles where id=$1', [guru]), 'approved')
  assert.equal((await rows('select name from schools'))[0].name, 'SMK Persetujuan')
  const room = await scalar("select kas_class_by_email($1,'','X AKL 1')", [schoolId])
  assert.equal(await scalar('select teacher_id from classes where id=$1', [room]), guru)
  await assert.rejects(db.query("select kas_class_by_email($1,'gurudua@example.test','X AKL 2')", [schoolId]), /not_allowed/)
  assert.ok(await scalar('select code from class_codes where class_id=$1', [room]))
})

test('the school admin can decline a request; the owner can approve a teacher directly', async () => {
  await acting(admin)
  const code = await scalar('select join_code from schools')
  const schoolId = await scalar('select id from schools')
  await acting(guru2)
  await db.query('select * from kas_school_request($1)', [code])
  await acting(admin)
  await db.query('select kas_teacher_review($1,$2,false)', [schoolId, guru2])
  await acting(guru2)
  assert.equal((await rows('select * from school_teachers')).length, 0)
  await acting(owner)
  await db.query('select kas_admin_review($1,true)', [guru2])
  await acting(guru2)
  assert.equal(await scalar('select approval from profiles where id=$1', [guru2]), 'approved')
  await school('SMK Guru Mandiri')
})
