import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Tanya guru AI: guru menyalakan per mata pelajaran dan menambah materi; hanya server (service_role) yang mencatat
// pertanyaan dan jawaban; batas harian, mati saat ujian, dan murid hanya melihat tanya-jawabnya sendiri.
const db = new PGlite()
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query, args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const asServer = () => db.exec('reset role; set role service_role')
const id = n => `00000000-0000-4000-ae37-00000000000${n}`
const owner = id(1), kepala = id(2), guru = id(3), ani = id(4), budi = id(5), kepala2 = id(6), citra = id(7)
const addUser = (user, name, role, email) => db.query(
  `insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,jsonb_build_object('display_name',$2::text,'role',$3::text),$4,now())`,
  [user, name, role, email])
const choice = JSON.stringify([{ kind: 'choice', prompt: 'Sebutkan ciri teks eksposisi pada paragraf berikut', options: ['A', 'B'], points: '10', answer: { choice: 0 } }])
const material = 'Teks eksposisi adalah teks yang memaparkan informasi atau pendapat secara objektif disertai fakta dan data pendukung.'
const subject = 'Bahasa Indonesia'
let kelas1, kelas3, tugas, ujian
const begin = (who, room, text = 'Apa itu teks eksposisi?') => db.query('select kas_tutor_begin($1,$2,$3,$4) as r', [who, room, subject, text])

before(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key,raw_user_meta_data jsonb,email text,
      email_confirmed_at timestamptz,created_at timestamptz not null default now(),last_sign_in_at timestamptz,banned_until timestamptz);
    create function auth.uid() returns uuid language sql as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    grant usage on schema auth to authenticated, anon, service_role;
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
  await db.query('insert into kas_private.platform_admins(user_id) values($1)', [owner])
  await acting(owner)
  const satu = (await rows("select * from kas_admin_school_create('SMK Satu','kepala@example.test')"))[0]
  const dua = (await rows("select * from kas_admin_school_create('SMK Dua','kepala2@example.test')"))[0]
  await acting(guru)
  await rows('select * from kas_school_request($1)', [satu.join_code])
  await acting(kepala)
  await db.query('select kas_teacher_review($1,$2,true)', [satu.school_id, guru])
  kelas1 = await scalar("select kas_class($1,$2,'X AK 1')", [satu.school_id, guru])
  await db.query("select * from kas_enroll_many($1,'{ani@example.test,budi@example.test}','service',2026)", [kelas1])
  await acting(kepala2)
  kelas3 = await scalar("select kas_class($1,$2,'XI AK 1')", [dua.school_id, kepala2])
  await db.query("select * from kas_enroll_many($1,'{citra@example.test}','service',2026)", [kelas3])
  await acting(guru)
  tugas = await scalar("select kas_assignment_save(null,$1,'Tugas eksposisi','',null,0,$2)", [kelas1, choice])
  await db.query("select kas_assignment_status($1,'published')", [tugas])
  ujian = await scalar("select kas_assignment_save(null,$1,'Ujian bahasa','',null,0,$2)", [kelas1, choice])
  await db.query("select kas_assignment_mode($1,'exam',30,false)", [ujian])
  await db.query("select kas_assignment_status($1,'published')", [ujian])
})
after(async () => db.close())

test('only the class teacher, the school admin and the owner manage materials and settings', async () => {
  for (const who of [ani, kepala2]) {
    await acting(who)
    await assert.rejects(db.query('select kas_tutor_material_add($1,$2,$3,$4)', [kelas1, subject, 'Eksposisi', material]), /not_allowed/)
    await assert.rejects(db.query('select kas_tutor_set($1,$2,true,20)', [kelas1, subject]), /not_allowed/)
  }
  await acting(guru)
  await assert.rejects(db.query('select kas_tutor_material_add($1,$2,$3,$4)', [kelas1, subject, 'Pendek', 'terlalu pendek']), /invalid_input/)
  await assert.rejects(db.query('select kas_tutor_set($1,$2,true,0)', [kelas1, subject]), /invalid_input/)
  const made = await scalar('select kas_tutor_material_add($1,$2,$3,$4)', [kelas1, subject, 'Eksposisi', material])
  await acting(kepala)
  const extra = await scalar('select kas_tutor_material_add($1,$2,$3,$4)', [kelas1, subject, 'Tambahan', material])
  await acting(owner)
  await db.query('select kas_tutor_material_remove($1)', [extra])
  await acting(ani)
  await assert.rejects(db.query('select kas_tutor_material_remove($1)', [made]), /not_allowed/)
  assert.deepEqual((await rows('select title from public.tutor_materials')).map(r => r.title), ['Eksposisi'])
  await acting(citra)
  assert.equal((await rows('select title from public.tutor_materials')).length, 0)
})

test('students cannot write messages themselves; only the server can', async () => {
  await acting(ani)
  await assert.rejects(begin(ani, kelas1), /permission denied/)
  await assert.rejects(db.query("insert into public.tutor_messages(class_id,subject,student_id,question) values($1,$2,$3,'x')", [kelas1, subject, ani]), /permission denied/)
})

test('off until the teacher turns it on, but the teacher can try it first', async () => {
  await asServer()
  await assert.rejects(begin(ani, kelas1), /tutor_off/)
  const tried = (await begin(guru, kelas1)).rows[0].r
  assert.equal(tried.materials.length, 1)
  await assert.rejects(begin(citra, kelas1), /not_allowed/)
  await assert.rejects(db.query('select kas_tutor_begin($1,$2,$3,$4)', [ani, kelas1, 'Matematika', 'Apa itu?']), /tutor_off/)
  await acting(guru)
  await db.query('select kas_tutor_set($1,$2,true,2)', [kelas1, subject])
  await db.query('select kas_tutor_set($1,$2,true,5)', [kelas1, 'Matematika'])
  await asServer()
  await assert.rejects(db.query('select kas_tutor_begin($1,$2,$3,$4)', [ani, kelas1, 'Matematika', 'Apa itu?']), /no_material/)
})

test('the server gets the material, the running task questions without keys, and the daily limit holds', async () => {
  await asServer()
  const first = (await begin(ani, kelas1)).rows[0].r
  assert.equal(first.remaining, 1)
  assert.equal(first.class_name, 'X AK 1')
  assert.deepEqual(first.materials.map(m => m.title), ['Eksposisi'])
  assert.ok(first.tasks.some(q => q.startsWith('Sebutkan ciri teks eksposisi')))
  assert.ok(!JSON.stringify(first).includes('"answer"'))
  await db.query("select kas_tutor_finish($1,'Teks eksposisi memaparkan informasi.',true)", [first.id])
  const second = (await begin(ani, kelas1, 'Contohnya?')).rows[0].r
  assert.deepEqual(second.history, [{ q: 'Apa itu teks eksposisi?', a: 'Teks eksposisi memaparkan informasi.' }])
  await db.query("select kas_tutor_finish($1,'',false)", [second.id])
  // Pertanyaan yang gagal dijawab tidak dihitung.
  const third = (await begin(ani, kelas1, 'Lagi?')).rows[0].r
  assert.equal(third.remaining, 0)
  await assert.rejects(begin(ani, kelas1, 'Satu lagi?'), /daily_limit/)
  // Jawaban yang sudah tercatat tidak bisa ditimpa.
  await db.query("select kas_tutor_finish($1,'palsu',true)", [first.id])
  await db.exec('reset role')
  assert.equal(await scalar('select answer from public.tutor_messages where id = $1', [first.id]), 'Teks eksposisi memaparkan informasi.')
})

test('off while the student is in an exam', async () => {
  await acting(budi)
  await db.query('select kas_exam_start($1)', [ujian])
  await asServer()
  await assert.rejects(begin(budi, kelas1), /exam_active/)
  await acting(budi)
  await db.query('select kas_answer_submit($1,$2)', [ujian, JSON.stringify({ 1: { choice: 0 } })])
  await asServer()
  const after = (await begin(budi, kelas1)).rows[0].r
  assert.equal(after.remaining, 1)
})

test('students read only their own questions; staff and the owner read all of them', async () => {
  const seen = async who => { await acting(who); return (await rows('select distinct student_id from public.tutor_messages order by 1')).map(r => r.student_id) }
  assert.deepEqual(await seen(ani), [ani])
  assert.deepEqual(await seen(budi), [budi])
  for (const who of [guru, kepala, owner]) assert.deepEqual(await seen(who), [guru, ani, budi].sort())
  assert.deepEqual(await seen(kepala2), [])
})

test('the daily limit counts each subject separately', async () => {
  await db.exec('reset role')
  await db.query("insert into public.tutor_materials(class_id,subject,title,content) values($1,'Matematika','Bilangan',$2)", [kelas1, material])
  await asServer()
  const other = (await db.query('select kas_tutor_begin($1,$2,$3,$4) as r', [ani, kelas1, 'Matematika', 'Apa itu bilangan?'])).rows[0].r
  assert.equal(other.remaining, 4)
})
