import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Pilihan ganda kompleks: lebih dari satu jawaban benar; nilai penuh hanya jika pilihan siswa sama persis dengan kunci.
const db = new PGlite()
const names = ['guru','ani','budi','citra']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-a500-' + String(i+1).padStart(12,'0')]))
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(name) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name]])
}
let classroom, assignment
const multi = { kind:'choice', prompt:'Akun yang termasuk aset adalah… (pilih semua yang benar)', options:['Kas','Utang Usaha','Piutang Usaha','Modal'], points:'10', answer:{ choices:[2,0] } }
const single = { kind:'choice', prompt:'Saldo normal Kas?', options:['Debit','Kredit'], points:'5', answer:{ choice:0 } }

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
  for (const name of names) await db.query('insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,$2,$3,now())',
    [users[name],JSON.stringify({ display_name:name }),name+'@example.test'])
  await acting('guru')
  await scalar("select kas_company_file('UD Multi','service',2026,null,'SMK Multi','','','','')")
  const school = await scalar('select id from schools limit 1')
  classroom = await scalar("select kas_class_by_email($1,'','XII AKL')",[school])
  await db.query("select * from kas_enroll_many($1,'{ani@example.test,budi@example.test,citra@example.test}','service',2026)",[classroom])
})
after(async () => db.close())

test('multiple-answer items are validated, flagged, and keyed as a sorted set', async () => {
  await acting('guru')
  const bad = [{ ...multi, answer:{ choices:[0] } }, { ...multi, answer:{ choices:[0,1,2,3] } }, { ...multi, answer:{ choices:[0,0] } }, { ...multi, answer:{ choices:[0,7] } }]
  for (const item of bad) await assert.rejects(db.query("select kas_assignment_save(null,$1,'x','',null,0,$2)",[classroom, JSON.stringify([item])]), /invalid_item/)
  assignment = await scalar("select kas_assignment_save(null,$1,'PG kompleks','',null,0,$2)",[classroom, JSON.stringify([multi, single])])
  assert.deepEqual((await rows('select item_no, multi from assignment_items where assignment_id=$1 order by item_no',[assignment])).map(r => r.multi), [true, false])
  assert.deepEqual((await rows('select answer from assignment_keys where assignment_id=$1 and item_no=1',[assignment]))[0].answer, { choices:[0,2] })
  assert.equal(await scalar("select kas_bank_add($1,false)",[JSON.stringify([multi])]), 1)
  await db.query("select kas_assignment_status($1,'published')",[assignment])
})

test('only an exact set earns full points', async () => {
  const submit = async (name, answers) => { await acting(name); await db.query('select kas_answer_submit($1,$2)',[assignment, JSON.stringify(answers)]) }
  await submit('ani', { 1: { choices:[2,0] }, 2: { choice:0 } })
  await submit('budi', { 1: { choices:[0] }, 2: { choice:1 } })
  await submit('citra', { 1: { choices:[0,1,2] }, 2: { choice:0 } })
  await acting('guru')
  const score = async (name) => scalar('select auto_score::text from submissions where assignment_id=$1 and student_id=$2',[assignment, users[name]])
  assert.deepEqual([await score('ani'), await score('budi'), await score('citra')], ['15.00','0.00','5.00'])
})
