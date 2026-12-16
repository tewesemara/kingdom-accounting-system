import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Konsol Owner > Daftar sekolah: setiap sekolah dengan admin, guru, jumlah kelas dan murid.
const db = new PGlite()
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const id = n => `00000000-0000-4000-ae00-00000000000${n}`
const owner = id(1), kepala = id(2), guru = id(3), murid = id(4), murid2 = id(5), calon = id(6)
const addUser = (user, name, role, email) => db.query(
  "insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,jsonb_build_object('display_name',$2::text,'role',$3::text),$4,now())",
  [user, name, role, email])
let school, invited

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
  await addUser(owner, 'Owner', null, 'owner@example.test')
  await addUser(kepala, 'Bu Kepala', 'teacher', 'kepala@example.test')
  await addUser(guru, 'Pak Guru', 'teacher', 'guru@example.test')
  await addUser(murid, 'Ani', 'student', 'ani@example.test')
  await addUser(murid2, 'Budi', 'student', 'budi@example.test')
  await addUser(calon, 'Calon', 'teacher', 'calon@example.test')
  await db.query('insert into kas_private.platform_admins(user_id) values($1)', [owner])
  await acting(owner)
  school = (await rows("select * from kas_admin_school_create('SMK Satu','kepala@example.test')"))[0]
  invited = (await rows("select * from kas_admin_school_create('SMK Dua','belum@example.test')"))[0]
  await acting(guru)
  await rows('select * from kas_school_request($1)', [school.join_code])
  await acting(calon)
  await rows('select * from kas_school_request($1)', [school.join_code])
  await acting(kepala)
  await db.query('select kas_teacher_review($1,$2,true)', [school.school_id, guru])
  const kelas = await scalar("select kas_class($1,$2,'X AK 1')", [school.school_id, guru])
  await scalar("select kas_class($1,$2,'X AK 2')", [school.school_id, kepala])
  await db.query("select * from kas_enroll_many($1,'{ani@example.test,budi@example.test}','service',2026)", [kelas])
})
after(async () => db.close())

test('only KAS admins can read the school list', async () => {
  await acting(guru)
  await assert.rejects(db.query('select * from kas_admin_schools()'), /not_allowed/)
})

test('each school shows its admin, teachers, class and student counts', async () => {
  await acting(owner)
  const list = await rows('select * from kas_admin_schools()')
  assert.deepEqual(list.map(r => r.school_name), ['SMK Dua', 'SMK Satu'])
  const satu = list.find(r => r.school_name === 'SMK Satu')
  assert.equal(satu.admin_id, kepala)
  assert.equal(satu.admin_email, 'kepala@example.test')
  assert.equal(satu.held_by_owner, false)
  assert.equal(satu.classes, 2)
  assert.equal(satu.students, 2)
  assert.equal(satu.join_code, school.join_code)
  assert.deepEqual(satu.teachers.map(g => [g.name, g.status, g.classes, g.blocked]),
    [['Calon', 'pending', 0, false], ['Pak Guru', 'approved', 1, false]])
  const dua = list.find(r => r.school_name === 'SMK Dua')
  assert.equal(dua.held_by_owner, true)
  assert.equal(dua.invite_email, 'belum@example.test')
  assert.deepEqual(dua.teachers, [])
})

test('deactivate and remove from the list update it', async () => {
  await acting(owner)
  await db.query('select kas_admin_block_user($1,true)', [guru])
  let satu = (await rows("select * from kas_admin_schools() where school_name='SMK Satu'"))[0]
  assert.equal(satu.teachers.find(g => g.user_id === guru).blocked, true)
  await db.query('select kas_admin_block_user($1,false)', [guru])
  assert.ok(['deleted', 'removed'].includes(await scalar('select kas_admin_remove_staff($1)', [kepala])))
  satu = (await rows("select * from kas_admin_schools() where school_name='SMK Satu'"))[0]
  assert.equal(satu.held_by_owner, true)
  assert.equal(satu.classes, 2, 'classes stay')
  assert.equal(satu.students, 2, 'students stay')
})

test('school people: owner and the school admin see teachers, classes and students; teachers and students do not', async () => {
  const kepala2 = id(7), guru2 = id(8), murid3 = id(9)
  await db.exec('reset role')
  await addUser(kepala2, 'Pak Kepala Dua', 'teacher', 'kepala2@example.test')
  await addUser(guru2, 'Bu Guru Dua', 'teacher', 'guru2@example.test')
  await addUser(murid3, 'Citra', 'student', 'citra@example.test')
  await acting(owner)
  const dua = (await rows("select * from kas_admin_schools() where school_name='SMK Dua'"))[0]
  assert.equal(await scalar('select kas_admin_school_invite_set($1,$2)', [dua.school_id, 'kepala2@example.test']), 'assigned')
  await acting(guru2)
  await rows('select * from kas_school_request($1)', [dua.join_code])
  await acting(kepala2)
  await db.query('select kas_teacher_review($1,$2,true)', [dua.school_id, guru2])
  const kelas = await scalar("select kas_class($1,$2,'XI AK 1')", [dua.school_id, guru2])
  await db.query("select * from kas_enroll_many($1,'{citra@example.test}','service',2026)", [kelas])
  const mine = await scalar('select kas_school_people($1)', [dua.school_id])
  assert.deepEqual(mine.teachers.map(g => g.name), ['Bu Guru Dua'])
  assert.deepEqual(mine.classes.map(c => [c.name, c.teacher_name, c.students.map(s => s.name)]), [['XI AK 1', 'Bu Guru Dua', ['Citra']]])
  await assert.rejects(db.query('select kas_school_people($1)', [school.school_id]), /not_allowed/, 'other school is hidden from a school admin')
  await assert.rejects(db.query('select * from kas_admin_schools()'), /not_allowed/)
  await acting(guru2)
  await assert.rejects(db.query('select kas_school_people($1)', [dua.school_id]), /not_allowed/)
  await acting(murid3)
  await assert.rejects(db.query('select kas_school_people($1)', [dua.school_id]), /not_allowed/)
  await acting(owner)
  assert.equal((await scalar('select kas_school_people($1)', [dua.school_id])).classes[0].students.length, 1)
})

test('a school admin can deactivate and remove only their own teachers and students; teachers and students cannot', async () => {
  const kepala2 = id(7), guru2 = id(8), murid3 = id(9)
  await acting(owner)
  const dua = (await rows("select * from kas_admin_schools() where school_name='SMK Dua'"))[0]
  const kelas = (await scalar('select kas_school_people($1)', [dua.school_id])).classes[0].class_id
  await acting(guru2)
  await assert.rejects(db.query('select kas_person_block($1,true)', [murid3]), /not_allowed/, 'teacher cannot deactivate')
  await assert.rejects(db.query('select kas_class_remove_student($1,$2)', [kelas, murid3]), /not_allowed/, 'teacher cannot remove')
  await acting(murid3)
  await assert.rejects(db.query('select kas_person_block($1,true)', [guru2]), /not_allowed/)
  await acting(kepala2)
  await assert.rejects(db.query('select kas_person_block($1,true)', [guru]), /not_allowed/, 'teacher of another school')
  await assert.rejects(db.query('select kas_person_block($1,true)', [owner]), /not_allowed/)
  await assert.rejects(db.query('select kas_person_block($1,true)', [kepala2]), /not_allowed/, 'not themselves')
  await assert.rejects(db.query('select kas_school_remove_teacher($1,$2)', [school.school_id, guru]), /not_allowed/)
  await db.query('select kas_person_block($1,true)', [murid3])
  await db.query('select kas_person_block($1,true)', [guru2])
  let people = await scalar('select kas_school_people($1)', [dua.school_id])
  assert.equal(people.teachers[0].blocked, true)
  assert.equal(people.classes[0].students[0].blocked, true)
  await db.query('select kas_person_block($1,false)', [guru2])
  await db.query('select kas_class_remove_student($1,$2)', [kelas, murid3])
  await db.query('select kas_school_remove_teacher($1,$2)', [dua.school_id, guru2])
  people = await scalar('select kas_school_people($1)', [dua.school_id])
  assert.deepEqual(people.teachers, [])
  assert.deepEqual(people.classes[0].students, [])
  assert.equal(people.classes[0].teacher_id, kepala2, 'class moves to the school admin')
  await db.exec('reset role')
  assert.equal(await scalar('select count(*)::int from auth.users where id=$1', [murid3]), 1, 'student account kept')
  assert.equal(await scalar('select count(*)::int from companies where practice_student=$1', [murid3]), 0, 'practice company removed')
})

test('the owner can remove a student from any class', async () => {
  await acting(owner)
  const satu = (await rows("select * from kas_admin_schools() where school_name='SMK Satu'"))[0]
  const people = await scalar('select kas_school_people($1)', [satu.school_id])
  const room = people.classes.find(c => c.students.length)
  await db.query('select kas_person_block($1,true)', [room.students[0].user_id])
  await db.query('select kas_class_remove_student($1,$2)', [room.class_id, room.students[0].user_id])
  assert.equal((await scalar('select kas_school_people($1)', [satu.school_id])).classes.find(c => c.class_id === room.class_id).students.length, 1)
})

test('a teacher sees only their own classes; a student sees only classmates, without email or delete options', async () => {
  await acting(owner)
  const satu = (await rows("select * from kas_admin_schools() where school_name='SMK Satu'"))[0]
  const people = await scalar('select kas_school_people($1)', [satu.school_id])
  const mine = people.classes.find(c => c.teacher_id === guru), other = people.classes.find(c => c.teacher_id !== guru)
  await acting(guru)
  assert.deepEqual((await rows('select id from classes')).map(r => r.id), [mine.class_id])
  await assert.rejects(db.query('select kas_class_roster($1)', [other.class_id]), /not_allowed/)
  assert.equal((await scalar('select kas_class_roster($1)', [mine.class_id])).students.length, 1)
  const pupil = mine.students[0].user_id
  await acting(pupil)
  const view = await scalar('select kas_class_roster($1)', [mine.class_id])
  assert.equal(view.can_edit, false)
  assert.equal(view.students[0].email, null)
  await assert.rejects(db.query('select kas_class_roster($1)', [other.class_id]), /not_allowed/)
  await assert.rejects(db.query('select kas_class_remove_student($1,$2)', [mine.class_id, pupil]), /not_allowed/)
})
