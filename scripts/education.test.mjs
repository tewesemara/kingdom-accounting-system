import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Tahap 1 Education: profil default, elemen CP, laporan capaian, tahun ajaran, impor siswa.
const db = new PGlite()
const names = ['school','teacher','ani','budi','citra','other','biz']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-a000-' + String(i+1).padStart(12,'0')]))
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(name) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name]])
}
const line = (account_code, debit, credit = '0') => ({ account_code, debit, credit })
let classroom, assignment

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
  for (const file of (await readdir(directory)).sort()) await db.exec(await readFile(new URL(file,directory),'utf8'))
  // Tes ini tidak menguji persetujuan akun (lihat approval.test.mjs): setiap pengguna boleh membuat sekolah.
  await db.exec("create or replace function kas_private.can_open_school() returns boolean language sql as 'select true'")
  for (const name of names) {
    const meta = name === 'biz' ? { display_name:name, edition:'business' } : { display_name:name }
    await db.query('insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,$2,$3,now())',
      [users[name],JSON.stringify(meta),name+'@Example.test'])
  }
})
after(async () => db.close())

test('new profiles are always Education, even when Business is requested', async () => {
  assert.equal(await scalar('select edition from profiles where id=$1',[users.ani]),'education')
  assert.equal(await scalar('select edition from profiles where id=$1',[users.biz]),'education')
})

test('class grade, academic year and bulk enrollment by email', async () => {
  await acting('school')
  await db.query("select kas_company('SMK','service','education')")
  const school = await scalar('select id from schools limit 1')
  classroom = await scalar("select kas_class($1,$2,'XI AK 1')",[school,users.teacher])
  await acting('teacher')
  await db.query("select kas_class_details($1,'XI','2026/2027')",[classroom])
  assert.deepEqual(await rows('select grade,academic_year from classes where id=$1',[classroom]),[{ grade:'XI', academic_year:'2026/2027' }])
  await assert.rejects(db.query("select kas_class_details($1,'XI','2026/2028')",[classroom]),/invalid_input/)
  await assert.rejects(db.query("select kas_class_details($1,'XIII',null)",[classroom]),/invalid_input/)
  const result = await rows("select email,status from kas_enroll_many($1,$2,'service',2026)",
    [classroom,'{ani@example.test," BUDI@example.test ",nobody@example.test,teacher@example.test}'])
  assert.deepEqual(result,[
    { email:'ani@example.test', status:'enrolled' }, { email:'budi@example.test', status:'enrolled' },
    { email:'nobody@example.test', status:'pending' }, { email:'teacher@example.test', status:'invalid_student' },
  ])
  const again = await rows("select status from kas_enroll_many($1,'{ani@example.test,citra@example.test}','service',2026)",[classroom])
  assert.deepEqual(again.map(r => r.status),['already','enrolled'])
  assert.equal(await scalar('select count(*)::int from students where class_id=$1',[classroom]),3)
  assert.equal(await scalar("select name from companies where practice_student=$1",[users.ani]),'Latihan ani')
  await acting('ani')
  await assert.rejects(db.query("select kas_class_details($1,'X',null)",[classroom]),/not_allowed/)
  await assert.rejects(db.query("select * from kas_enroll_many($1,'{other@example.test}','service',2026)",[classroom]),/not_allowed/)
})

test('items carry CP elements and the report shows achievement per element', async () => {
  await acting('teacher')
  assert.equal(await scalar("select count(*)::int from cp_elements where phase='F'"),6)
  const bad = [{ kind:'choice', prompt:'x', options:['a','b'], points:'5', answer:{ choice:0 }, cp_element:'Z9' }]
  await assert.rejects(db.query("select kas_assignment_save(null,$1,'Salah','',null,0,$2)",[classroom,JSON.stringify(bad)]),/invalid_item/)
  const items = [
    { kind:'case', prompt:'Setor modal', tx_date:'2026-01-02', points:'10', cp_element:'F2',
      answer:{ lines:[line('1-1100','1000'),line('3-1000','0','1000')] } },
    { kind:'choice', prompt:'Kas termasuk?', options:['Aset','Utang'], points:'10', cp_element:'F1', answer:{ choice:0 } },
    { kind:'short', prompt:'Tanpa label', points:'5', answer:{ accepted:['ok'] } },
  ]
  assignment = await scalar("select kas_assignment_save(null,$1,'Tugas CP','',null,0,$2)",[classroom,JSON.stringify(items)])
  assert.deepEqual(await rows('select item_no,cp_element from assignment_items where assignment_id=$1 order by item_no',[assignment]),
    [{ item_no:1, cp_element:'F2' },{ item_no:2, cp_element:'F1' },{ item_no:3, cp_element:null }])
  await db.query("select kas_assignment_status($1,'published')",[assignment])
  await acting('ani')
  await db.query('select kas_answer_submit($1,$2)',[assignment,JSON.stringify({ 1:{ lines:[line('1-1100','1000'),line('3-1000','0','1000')] }, 2:{ choice:1 }, 3:{ text:'ok' } })])
  await acting('budi')
  await db.query('select kas_answer_submit($1,$2)',[assignment,JSON.stringify({ 2:{ choice:0 } })])
  await acting('teacher')
  const report = await rows('select display_name,cp_element,percent::text,items::int from kas_cp_report($1)',[classroom])
  assert.deepEqual(report,[
    { display_name:'ani', cp_element:'F1', percent:'0.0', items:1 }, { display_name:'ani', cp_element:'F2', percent:'100.0', items:1 },
    { display_name:'budi', cp_element:'F1', percent:'100.0', items:1 }, { display_name:'budi', cp_element:'F2', percent:'0.0', items:1 },
  ])
  await acting('ani')
  assert.deepEqual((await rows('select display_name from kas_cp_report($1)',[classroom])).map(r => r.display_name),['ani','ani'])
  await acting('other')
  await assert.rejects(db.query('select * from kas_cp_report($1)',[classroom]),/not_allowed/)
})
