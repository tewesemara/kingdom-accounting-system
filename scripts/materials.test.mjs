import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Materi kelas: guru menambah materi (perusahaan latihan baru) di kelas yang sama tanpa kode kelas baru.
const db = new PGlite()
const guru = '00000000-0000-4000-a950-000000000001', lain = '00000000-0000-4000-a950-000000000002'
const rina = '00000000-0000-4000-a950-000000000003', budi = '00000000-0000-4000-a950-000000000004'
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(id) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const line = (account_code, debit, credit = '0') => ({ account_code, debit, credit })
let classroom, code, dagang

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
  await db.exec("create or replace function kas_private.can_open_school() returns boolean language sql as 'select true'")
  for (const [id, name, email] of [[guru,'Guru','guru@example.test'],[lain,'Lain','lain@example.test'],[rina,'Rina','rina@example.test'],[budi,'Budi','budi@example.test']])
    await db.query("insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,jsonb_build_object('display_name',$2::text),$3,now())",[id,name,email])
  await acting(guru)
  await scalar("select kas_company_file('UD Materi','service',2026,null,'SMK Materi','','','','')")
  const school = await scalar('select id from schools limit 1')
  classroom = await scalar("select kas_class_by_email($1,'','XI AKL 1')",[school])
  code = await scalar('select code from class_codes where class_id=$1',[classroom])
  await acting(rina)
  assert.equal((await rows('select * from kas_join_class($1)',[code]))[0].status, 'joined')
})
after(async () => db.close())

test('adding a material gives every student a new practice company; the old one stays', async () => {
  await acting(lain)
  await assert.rejects(db.query("select kas_material_add($1,'Dagang','trading',2026,null,true)",[classroom]), /not_allowed/)
  await acting(guru)
  await assert.rejects(db.query("select kas_material_add($1,'  ','trading',2026,null,true)",[classroom]), /invalid_input/)
  dagang = await scalar("select kas_material_add($1,'Perusahaan dagang','trading',2026,'UD Sinar Jaya',true)",[classroom])
  await acting(rina)
  const mine = await rows('select name, template, practice_material from companies order by name')
  assert.deepEqual(mine.map(c => [c.name, c.template]), [['Latihan Rina','service'],['UD Sinar Jaya – Rina','trading']])
  assert.equal(mine[1].practice_material, dagang)
  const company = mine.find(c => c.practice_material === dagang)
  assert.ok(company)
  assert.equal(Number(await scalar("select count(*) from accounting_periods p join companies c on c.id=p.company_id where c.practice_material=$1",[dagang])), 12)
  assert.equal((await rows('select title from class_materials')).length, 1, 'siswa tidak melihat daftar materi kelasnya')
  await acting(lain)
  assert.equal((await rows('select * from class_materials')).length, 0)
})

test('a student who joins later with the same code gets companies for every material', async () => {
  await acting(budi)
  assert.equal((await rows('select * from kas_join_class($1)',[code]))[0].status, 'joined')
  const names = (await rows('select name from companies order by name')).map(r => r.name)
  assert.deepEqual(names, ['Latihan Budi','UD Sinar Jaya – Budi'])
})

test('the teacher can rename a material and the base companies', async () => {
  await acting(guru)
  await db.query("select kas_material_rename($1,'Dagang semester 2','PT Maju',false)",[dagang])
  await db.query("select kas_base_company_rename($1,'CV Jasa Prima',true)",[classroom])
  await acting(budi)
  assert.deepEqual((await rows('select name from companies order by name')).map(r => r.name), ['CV Jasa Prima – Budi','PT Maju'])
  await acting(guru)
  await db.query("select kas_base_company_rename($1,'',true)",[classroom])
  await db.query("select kas_material_rename($1,'Dagang',null,true)",[dagang])
  await acting(budi)
  assert.deepEqual((await rows('select name from companies order by name')).map(r => r.name), ['Latihan Budi','Latihan Budi – Dagang'])
  await acting(lain)
  await assert.rejects(db.query("select kas_material_rename($1,'x',null,true)",[dagang]), /not_allowed/)
})

test('an assignment for a material posts journals to that material company', async () => {
  await acting(guru)
  const items = [{ kind:'case', prompt:'Setor modal', tx_date:'2026-01-02', points:'10',
    answer:{ lines:[line('1-1100','1000'),line('3-1000','0','1000')] } }]
  const assignment = await scalar("select kas_assignment_save(null,$1,'Dagang 1','',null,0,$2)",[classroom,JSON.stringify(items)])
  await db.query('select kas_assignment_material($1,$2)',[assignment,dagang])
  await assert.rejects(db.query('select kas_assignment_material($1,$2)',[assignment,'00000000-0000-4000-a950-0000000000ff']), /invalid_input/)
  await db.query("select kas_assignment_status($1,'published')",[assignment])
  await assert.rejects(db.query('select kas_assignment_material($1,null)',[assignment]), /assignment_locked/)
  await acting(rina)
  await db.query('select kas_answer_submit($1,$2)',[assignment,JSON.stringify({ 1:{ lines:[line('1-1100','1000'),line('3-1000','0','1000')] } })])
  const posted = await rows('select c.practice_material from journal_entries j join companies c on c.id=j.company_id')
  assert.deepEqual(posted.map(r => r.practice_material), [dagang])
})
