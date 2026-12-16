import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Menu Ruang praktik: sekolah > kelas > mata pelajaran > tugas, sesuai peran. Owner hanya MELIHAT buku murid.
const db = new PGlite()
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query, args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const id = n => `00000000-0000-4000-ae20-00000000000${n}`
const owner = id(1), kepala = id(2), guru = id(3), ani = id(4), budi = id(5), kepala2 = id(6), citra = id(7), luar = id(8)
const addUser = (user, name, role, email) => db.query(
  `insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,jsonb_build_object('display_name',$2::text,'role',$3::text),$4,now())`,
  [user, name, role, email])
const choice = JSON.stringify([{ kind: 'choice', prompt: 'Kas termasuk kelompok?', options: ['Aset', 'Kewajiban'], points: '10', answer: { choice: 0 } }])
let kelas1, kelas2, kelas3, tugas1, draf, tugas3
const tree = async who => { await acting(who); return scalar('select kas_practice_tree()') }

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
  await addUser(owner, 'Owner', null, 'owner@example.test')
  await addUser(kepala, 'Bu Kepala', 'teacher', 'kepala@example.test')
  await addUser(guru, 'Pak Guru', 'teacher', 'guru@example.test')
  await addUser(ani, 'Ani', 'student', 'ani@example.test')
  await addUser(budi, 'Budi', 'student', 'budi@example.test')
  await addUser(kepala2, 'Pak Kepala Dua', 'teacher', 'kepala2@example.test')
  await addUser(citra, 'Citra', 'student', 'citra@example.test')
  await addUser(luar, 'Orang Luar', 'teacher', 'luar@example.test')
  await db.query('insert into kas_private.platform_admins(user_id) values($1)', [owner])
  await acting(owner)
  const satu = (await rows("select * from kas_admin_school_create('SMK Satu','kepala@example.test')"))[0]
  const dua = (await rows("select * from kas_admin_school_create('SMK Dua','kepala2@example.test')"))[0]
  await acting(guru)
  await rows('select * from kas_school_request($1)', [satu.join_code])
  await acting(kepala)
  await db.query('select kas_teacher_review($1,$2,true)', [satu.school_id, guru])
  kelas1 = await scalar("select kas_class($1,$2,'X AK 1')", [satu.school_id, guru])
  kelas2 = await scalar("select kas_class($1,$2,'X AK 2')", [satu.school_id, kepala])
  await db.query("select * from kas_enroll_many($1,'{ani@example.test,budi@example.test}','service',2026)", [kelas1])
  await acting(kepala2)
  kelas3 = await scalar("select kas_class($1,$2,'XI AK 1')", [dua.school_id, kepala2])
  await db.query("select * from kas_enroll_many($1,'{citra@example.test}','service',2026)", [kelas3])
  await acting(guru)
  tugas1 = await scalar("select kas_assignment_save(null,$1,'Kelompok akun','',null,0,$2)", [kelas1, choice])
  draf = await scalar("select kas_assignment_save(null,$1,'Ujian draf','',null,0,$2)", [kelas1, choice])
  await db.query("select kas_assignment_status($1,'published')", [tugas1])
  await acting(kepala2)
  tugas3 = await scalar("select kas_assignment_save(null,$1,'Tugas sekolah dua','',null,0,$2)", [kelas3, choice])
  await db.query("select kas_assignment_status($1,'published')", [tugas3])
})
after(async () => db.close())

test('the class teacher sets a subject on old and new assignments; others cannot', async () => {
  await acting(guru)
  await db.query("select kas_assignment_subject($1,'  Akuntansi Keuangan ')", [tugas1])
  await db.query("select kas_assignment_subject($1,'Komputer Akuntansi')", [draf])
  for (const who of [ani, kepala2, luar]) {
    await acting(who)
    await assert.rejects(db.query("select kas_assignment_subject($1,'Perpajakan')", [tugas1]), /not_allowed/)
  }
  await acting(guru)
  await assert.rejects(db.query('select kas_assignment_subject($1,$2)', [tugas1, 'x'.repeat(81)]), /invalid_input/)
  await db.exec('reset role')
  assert.deepEqual((await rows('select subject from public.assignments where id in ($1,$2) order by title', [tugas1, draf])).map(r => r.subject),
    ['Akuntansi Keuangan', 'Komputer Akuntansi'])
  await acting(guru)
  await db.query("select kas_assignment_subject($1,'  ')", [draf])
  await db.exec('reset role')
  assert.equal(await scalar('select subject from public.assignments where id = $1', [draf]), null)
})

test('the tree follows the role rules', async () => {
  const names = t => ({ schools: t.schools.map(s => s.name), classes: t.classes.map(c => c.name), tasks: t.assignments.map(a => a.title).sort(),
    books: t.books.length, students: t.students.map(s => s.name).sort() })
  assert.deepEqual(names(await tree(owner)), { schools: ['SMK Dua', 'SMK Satu'], classes: ['X AK 1', 'X AK 2', 'XI AK 1'],
    tasks: ['Kelompok akun', 'Tugas sekolah dua', 'Ujian draf'], books: 3, students: ['Ani', 'Budi', 'Citra'] })
  assert.deepEqual(names(await tree(kepala)), { schools: ['SMK Satu'], classes: ['X AK 1', 'X AK 2'],
    tasks: ['Kelompok akun', 'Ujian draf'], books: 2, students: ['Ani', 'Budi'] })
  assert.deepEqual(names(await tree(guru)), { schools: ['SMK Satu'], classes: ['X AK 1'],
    tasks: ['Kelompok akun', 'Ujian draf'], books: 2, students: ['Ani', 'Budi'] })
  const own = await tree(ani)
  assert.deepEqual(names(own), { schools: ['SMK Satu'], classes: ['X AK 1'], tasks: ['Kelompok akun'], books: 1, students: ['Ani'] })
  assert.equal(own.classes[0].staff, false)
  assert.equal(own.books[0].student_id, ani)
  assert.deepEqual(names(await tree(luar)), { schools: [], classes: [], tasks: [], books: 0, students: [] })
})

test('submission status per student for staff and the owner only', async () => {
  await acting(ani)
  await db.query('select kas_answer_submit($1,$2)', [tugas1, JSON.stringify({ 1: { choice: 0 } })])
  for (const who of [owner, kepala, guru]) {
    await acting(who)
    const list = await rows('select display_name, status, final_grade::text as grade from kas_practice_task($1)', [tugas1])
    assert.deepEqual(list, [{ display_name: 'Ani', status: 'submitted', grade: '100.00' }, { display_name: 'Budi', status: 'not_started', grade: null }])
  }
  for (const who of [ani, kepala2, luar]) {
    await acting(who)
    await assert.rejects(db.query('select * from kas_practice_task($1)', [tugas1]), /not_allowed/)
  }
})

test('the owner can read every practice book but cannot post to it', async () => {
  await db.exec('reset role')
  const book = await scalar('select id from public.companies where practice_student = $1', [citra])
  await acting(owner)
  assert.equal(await scalar('select count(*)::int from public.journal_entries where company_id = $1', [book]) >= 0, true)
  assert.ok(await scalar('select count(*)::int from public.chart_of_accounts where company_id = $1', [book]) > 0, 'owner sees the chart of accounts')
  assert.equal(await scalar("select kas_private.can_company($1,'read')", [book]), true)
  assert.equal(await scalar("select kas_private.can_company($1,'post')", [book]), false)
  for (const who of [kepala, guru, luar]) {
    await acting(who)
    assert.equal(await scalar('select count(*)::int from public.chart_of_accounts where company_id = $1', [book]), 0, 'other schools stay hidden')
  }
})

test('the class name can be changed by the teacher, the school admin and the owner only', async () => {
  const nameOf = async () => { await db.exec('reset role'); return scalar('select name from public.classes where id=$1', [kelas1]) }
  for (const who of [ani, kepala2, luar]) {
    await acting(who)
    await assert.rejects(db.query("select kas_class_rename($1,'Kelas lain')", [kelas1]), /not_allowed/)
  }
  assert.equal(await nameOf(), 'X AK 1')
  await acting(guru)
  await assert.rejects(db.query("select kas_class_rename($1,'   ')", [kelas1]), /invalid_input/)
  await assert.rejects(db.query('select kas_class_rename($1,$2)', [kelas1, 'x'.repeat(121)]), /invalid_input/)
  await db.query("select kas_class_rename($1,'  X AKL 1 ')", [kelas1])
  assert.equal(await nameOf(), 'X AKL 1')
  await acting(kepala)
  await db.query("select kas_class_rename($1,'X AKL 1 Pagi')", [kelas1])
  assert.equal(await nameOf(), 'X AKL 1 Pagi')
  await acting(owner)
  await db.query("select kas_class_rename($1,'X AK 1')", [kelas1])
  assert.equal(await nameOf(), 'X AK 1')
})

test('class subjects are typed by the teacher, the school admin or the owner and appear in the tree', async () => {
  const subjectsOf = async () => { await db.exec('reset role'); return scalar('select subjects from public.classes where id=$1', [kelas1]) }
  assert.deepEqual(await subjectsOf(), [])
  for (const who of [ani, kepala2, luar]) {
    await acting(who)
    await assert.rejects(db.query('select kas_class_subjects($1,$2)', [kelas1, ['Akuntansi Dasar']]), /not_allowed/)
  }
  await acting(guru)
  await assert.rejects(db.query('select kas_class_subjects($1,$2)', [kelas1, ['x'.repeat(81)]]), /invalid_input/)
  await assert.rejects(db.query('select kas_class_subjects($1,$2)', [kelas1, Array.from({ length: 31 }, (_, i) => 'Mapel ' + i)]), /invalid_input/)
  await db.query('select kas_class_subjects($1,$2)', [kelas1, ['  Akuntansi Dasar ', '', 'Spreadsheet', 'Akuntansi Dasar', '   ']])
  assert.deepEqual(await subjectsOf(), ['Akuntansi Dasar', 'Spreadsheet'])
  assert.deepEqual((await tree(guru)).classes[0].subjects, ['Akuntansi Dasar', 'Spreadsheet'])
  assert.deepEqual((await tree(ani)).classes[0].subjects, ['Akuntansi Dasar', 'Spreadsheet'])
  await acting(kepala)
  await db.query('select kas_class_subjects($1,$2)', [kelas1, ['Perbankan Dasar']])
  assert.deepEqual(await subjectsOf(), ['Perbankan Dasar'])
  await acting(owner)
  await db.query('select kas_class_subjects($1,$2)', [kelas1, []])
  assert.deepEqual(await subjectsOf(), [])
})
