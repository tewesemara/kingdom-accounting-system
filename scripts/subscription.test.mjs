import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Langganan tahap 1: paket, uji coba awal sampai 30 Juni 2027, kode webinar, faktur dan Tandai lunas oleh Admin KAS.
const db = new PGlite()
const rows = async (query, args) => (await db.query(query, args)).rows
const one = async (query, args) => Object.values((await rows(query, args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const owner = '00000000-0000-4000-ae50-000000000001', kepsek = '00000000-0000-4000-ae50-000000000002',
  guru = '00000000-0000-4000-ae50-000000000003', murid = '00000000-0000-4000-ae50-000000000004', lain = '00000000-0000-4000-ae50-000000000005'
let schoolId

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
  for (const [id, name, role] of [[owner, 'Owner', null], [kepsek, 'Bu Kepsek', 'teacher'], [guru, 'Pak Guru', 'teacher'], [murid, 'Murid', 'student'], [lain, 'Guru Lain', 'teacher']])
    await db.query(`insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,jsonb_build_object('display_name',$2::text,'role',$3::text),$4,now())`,
      [id, name, role, name.replace(' ', '').toLowerCase() + '@example.test'])
  await db.query('insert into kas_private.platform_admins(user_id) values($1)', [owner])
  await db.exec(`update public.profiles set account_role = 'school_admin', approval = 'approved' where id = '${kepsek}'`)
  const org = await one("insert into public.organizations(name,edition,owner_id) values('SMK Contoh','education',$1) returning id", [kepsek])
  schoolId = await one("insert into public.schools(organization_id,name) values($1,'SMK Contoh') returning id", [org])
  const room = await one("insert into public.classes(school_id,teacher_id,name) values($1,$2,'X AKL 1') returning id", [schoolId, guru])
  await db.query('insert into public.students(class_id,user_id) values($1,$2)', [room, murid])
})
after(async () => db.close())

test('daftar paket terbaca tanpa masuk; harga sesuai usulan', async () => {
  await db.exec('reset role; set role anon')
  const plans = await rows('select id, price_year, price_per_student, max_classes from public.plans order by sort')
  assert.deepEqual(plans.map(p => p.id), ['gratis', 'guru_pro', 'sekolah', 'kawasan'])
  assert.equal(Number(plans[1].price_year), 450000); assert.equal(Number(plans[2].price_per_student), 25000)
  await assert.rejects(db.query('select kas_my_subscription()'), /permission denied/)
})

test('guru tanpa langganan memakai uji coba awal sampai 30 Juni 2027; pemakaian dihitung', async () => {
  await acting(guru)
  const me = await one('select kas_my_subscription()')
  assert.equal(me.plan.plan_id, 'guru_pro'); assert.equal(me.plan.early, true); assert.equal(me.plan.ends_on, '2027-06-30')
  assert.equal(me.classes, 1); assert.equal(me.students, 1); assert.deepEqual(me.invoices, [])
  await assert.rejects(db.query('select * from kas_private.subscriptions'), /permission denied/)
})

test('admin sekolah melihat langganan sekolahnya, guru lain tidak', async () => {
  await acting(kepsek)
  const s = await one('select kas_school_subscription($1)', [schoolId])
  assert.equal(s.school_name, 'SMK Contoh'); assert.equal(s.plan.plan_id, 'sekolah'); assert.equal(s.plan.early, true)
  assert.equal(s.students, 1); assert.equal(s.teachers, 1)
  await acting(guru)
  await assert.rejects(db.query('select kas_school_subscription($1)', [schoolId]), /not_allowed/)
})

test('kode webinar: dibuat owner, dipakai guru sekali, ditolak bila habis atau dipakai murid', async () => {
  await acting(guru)
  await assert.rejects(db.query("select kas_admin_create_code('WEB-1',90,1,'2027-12-31')"), /not_allowed/)
  await acting(owner)
  await assert.rejects(db.query("select kas_admin_create_code('ab',90,1,'2027-12-31')"), /invalid_input/)
  await db.query("select kas_admin_create_code('webinar-akl',90,1,'2099-12-31')")
  await assert.rejects(db.query("select kas_admin_create_code('WEBINAR-AKL',30,5,'2099-12-31')"), /code_exists/)
  await acting(murid)
  await assert.rejects(db.query("select kas_redeem_code('WEBINAR-AKL')"), /not_allowed/)
  await acting(guru)
  await assert.rejects(db.query("select kas_redeem_code('SALAH')"), /code_invalid/)
  assert.equal(await one("select kas_redeem_code(' webinar-akl ') = current_date + 90"), true)
  await assert.rejects(db.query("select kas_redeem_code('WEBINAR-AKL')"), /code_used/)
  const me = await one('select kas_my_subscription()')
  assert.equal(me.plan.source, 'webinar'); assert.equal(me.plan.early, false); assert.equal(me.codes[0].code, 'WEBINAR-AKL')
  await acting(lain)
  await assert.rejects(db.query("select kas_redeem_code('WEBINAR-AKL')"), /code_full/)
  await acting(owner)
  await db.query("select kas_admin_set_code_active('WEBINAR-AKL', false)")
  const admin = await one('select kas_admin_subscriptions()')
  assert.equal(admin.codes[0].used, 1); assert.equal(admin.codes[0].active, false)
})

test('owner mengatur langganan sekolah, membuat faktur, dan menandai lunas; tercatat di aktivitas', async () => {
  await acting(guru)
  await assert.rejects(db.query("select kas_admin_set_subscription('school',$1,'sekolah','active','2028-06-30',324)", [schoolId]), /not_allowed/)
  await acting(owner)
  await assert.rejects(db.query("select kas_admin_set_subscription('school',$1,'guru_pro','active','2028-06-30',324)", [schoolId]), /invalid_input/)
  await db.query("select kas_admin_set_subscription('school',$1,'sekolah','pending','2028-06-30',324,'Tahun ajaran 2027/2028')", [schoolId])
  const num = await one("select kas_admin_create_invoice('school',$1,'Paket Sekolah 324 murid',8100000,'2027-08-31')", [schoolId])
  assert.match(num, /^KAS-\d{4}-0001$/)
  await assert.rejects(db.query("select kas_admin_create_invoice('school',$1,'x',0,'2027-08-31')", [schoolId]), /invalid_input/)
  const list = await one('select kas_admin_subscriptions()')
  const inv = list.invoices.find(i => i.number === num)
  assert.equal(inv.name, 'SMK Contoh'); assert.equal(inv.status, 'pending')
  await db.query("select kas_admin_set_invoice($1,'paid','transfer')", [inv.id])
  await db.query("select kas_admin_set_subscription('school',$1,'sekolah','active','2028-06-30',324)", [schoolId])
  await acting(kepsek)
  const s = await one('select kas_school_subscription($1)', [schoolId])
  assert.equal(s.plan.status, 'active'); assert.equal(s.plan.seats, 324); assert.equal(s.plan.early, false)
  assert.equal(s.invoices[0].status, 'paid'); assert.equal(s.invoices[0].method, 'transfer')
  await acting(guru)
  const me = await one('select kas_my_subscription()')
  assert.equal(me.school_cover.school_name, 'SMK Contoh')
  await db.exec('reset role')
  const actions = (await rows("select detail->>'action' as a from public.activity_logs where event = 'admin_action'")).map(r => r.a)
  for (const a of ['subscription_set', 'invoice_created', 'invoice_paid', 'code_created', 'code_disabled']) assert.ok(actions.includes(a), a)
})

test('menu langganan tersembunyi dari guru sampai owner menampilkannya; Admin KAS selalu melihat', async () => {
  await acting(guru)
  assert.equal(await one('select kas_billing_visible()'), false)
  await assert.rejects(db.query('select kas_admin_set_billing_visible(true)'), /not_allowed/)
  await acting(owner)
  assert.equal(await one('select kas_billing_visible()'), true)
  assert.equal((await one('select kas_admin_billing_settings()')).visible, false)
  await db.query('select kas_admin_set_billing_visible(true)')
  await acting(guru)
  assert.equal(await one('select kas_billing_visible()'), true)
  await acting(owner)
  await db.query('select kas_admin_set_billing_visible(false)')
  assert.equal((await one('select kas_admin_billing_settings()')).updated_by_name, 'Owner')
  await acting(kepsek)
  assert.equal(await one('select kas_billing_visible()'), false)
})
