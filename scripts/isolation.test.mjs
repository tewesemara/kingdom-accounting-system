import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Audit keamanan: data antar sekolah dan antar siswa tidak boleh bocor, lewat tabel maupun fungsi laporan.
const db = new PGlite()
const names = ['adminA','guruA','siswaA1','siswaA2','adminB','siswaB1','tamu']
const users = Object.fromEntries(names.map((name, i) => [name, '00000000-0000-4000-a600-' + String(i+1).padStart(12,'0')]))
const rows = async (query, args) => (await db.query(query, args)).rows
const scalar = async (query, args) => Object.values((await rows(query,args))[0])[0]
async function acting(name) {
  await db.exec('reset role; set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[name]])
}
const line = (account_code, debit, credit = '0') => ({ account_code, debit, credit })
const ids = {}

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
    [users[name],JSON.stringify({ display_name:name }),name.toLowerCase()+'@example.test'])
  for (const [admin, school, student, extra] of [['adminA','SMK A','siswaa1@example.test','siswaa2@example.test'],['adminB','SMK B','siswab1@example.test',null]]) {
    await acting(admin)
    ids[admin + 'Company'] = await scalar("select kas_company_file($1,'service',2026,null,$2,'','','','')",['Contoh ' + school, school])
    const schoolId = await scalar('select id from schools limit 1')
    const teacher = admin === 'adminA' ? 'guruA@example.test' : ''
    ids[admin + 'Class'] = await scalar("select kas_class_by_email($1,$2,'XII AKL')",[schoolId, teacher])
    await db.query("select * from kas_enroll_many($1,$2,'service',2026)",[ids[admin + 'Class'], '{' + [student, extra].filter(Boolean).join(',') + '}'])
  }
  await acting('guruA')
  ids.assignment = await scalar("select kas_assignment_save(null,$1,'Tugas A','',null,0,$2)",[ids.adminAClass, JSON.stringify([
    { kind:'case', prompt:'Setor modal', tx_date:'2026-01-02', points:'10', answer:{ lines:[line('1-1100','1000'), line('3-1000','0','1000')] } }])])
  await db.query("select kas_assignment_status($1,'published')",[ids.assignment])
  for (const s of ['siswaA1','siswaA2']) {
    await acting(s)
    ids[s] = await scalar('select id from companies where practice_student=$1',[users[s]])
    await db.query('select kas_answer_submit($1,$2)',[ids.assignment, JSON.stringify({ 1: { lines:[line('1-1100','1000'), line('3-1000','0','1000')] } })])
  }
  await acting('siswaB1')
  ids.siswaB1 = await scalar('select id from companies where practice_student=$1',[users.siswaB1])
})
after(async () => db.close())

const tables = ['companies','company_members','chart_of_accounts','journal_entries','journal_lines','accounting_periods','fiscal_years','classes','students',
  'assignments','assignment_items','assignment_keys','submissions','submission_items','contacts','inventory_items','fixed_assets','petty_cash_vouchers','audit_logs','organizations','schools']

test('school B admin sees nothing from school A in any table', async () => {
  await acting('adminB')
  for (const t of tables) {
    const leaked = (await rows(`select to_jsonb(${t}.*)::text j from ${t}`)).filter(r => [ids.adminACompany, ids.adminAClass, ids.siswaA1, ids.siswaA2, ids.assignment].some(id => r.j.includes(id)))
    assert.equal(leaked.length, 0, `bocor di tabel ${t}`)
  }
  for (const [fn, args] of [['kas_trial($1,$2)', [ids.siswaA1, '2026-12-31']], ['kas_ledger($1,$2,$3,$4)', [ids.siswaA1, '1-1100', '2026-12-31', '2026-01-01']],
    ['kas_period_lines($1,$2,$3)', [ids.siswaA1, '2026-01-01', '2026-12-31']], ['kas_worksheet($1,$2,$3)', [ids.siswaA1, '2026-12-31', '2026-01-01']],
    ['kas_special_journal($1,$2,$3)', [ids.siswaA1, '2026-01-01', '2026-12-31']], ['kas_assignment_results($1)', [ids.assignment]], ['kas_cp_report($1)', [ids.adminAClass]]]) {
    const result = await db.query(`select * from ${fn}`, args).then(r => r.rows, () => [])
    const nonzero = result.filter(r => !Object.values(r).every(v => v === null || v === '0.00' || v === '0' || typeof v === 'string' && /^[0-9-]+$/.test(v) === false && false))
    assert.ok(result.every(r => !JSON.stringify(r).includes('1000.00')) , `fungsi ${fn} membocorkan saldo`)
    assert.ok(nonzero.length === 0 || !JSON.stringify(result).includes('siswaA1'), `fungsi ${fn} membocorkan nama`)
  }
  await assert.rejects(db.query("select kas_post_entry($1,gen_random_uuid(),'2026-02-01','x',$2,'general')",[ids.siswaA1, JSON.stringify([line('1-1100','5'),line('3-1000','0','5')])]), /not_allowed/)
  await assert.rejects(db.query("select kas_assignment_status($1,'closed')",[ids.assignment]), /not_allowed/)
  await assert.rejects(db.query("select kas_class_by_email((select id from schools limit 1),'','x')").then(() => db.query("select kas_enroll_many($1,'{siswab1@example.test}','service',2026)",[ids.adminAClass])), /not_allowed/)
})

test('a student sees only their own practice company, submission and score', async () => {
  await acting('siswaA1')
  assert.deepEqual((await rows('select id from companies')).map(r => r.id), [ids.siswaA1])
  assert.equal((await rows('select * from submissions')).length, 1)
  assert.equal((await rows('select * from students')).length, 1)
  assert.equal((await rows("select * from kas_trial($1,'2026-12-31')",[ids.siswaA2])).filter(r => r.net !== '0.00').length, 0)
  await assert.rejects(db.query("select kas_post_entry($1,gen_random_uuid(),'2026-02-01','x',$2,'general')",[ids.siswaA2, JSON.stringify([line('1-1100','5'),line('3-1000','0','5')])]), /not_allowed/)
  await assert.rejects(db.query("select kas_assignment_grade($1,$2,100,'')",[ids.assignment, users.siswaA1]), /not_allowed/)
  await assert.rejects(db.query('select kas_assignment_save($1,$2,$3,$4,null,0,$5)',[ids.assignment, ids.adminAClass, 'x', '', JSON.stringify([{ kind:'short', prompt:'x', points:'1', answer:{ accepted:['a'] } }])]), /not_allowed/)
  assert.equal((await rows('select * from assignment_keys')).length, 0, 'kunci jawaban terlihat sebelum tugas ditutup')
})

test('a signed-in user with no school sees nothing and cannot read admin functions', async () => {
  await acting('tamu')
  for (const t of tables) assert.equal((await rows(`select * from ${t}`)).length, 0, `tamu melihat ${t}`)
  await assert.rejects(db.query('select * from kas_admin_users()'), /not_allowed/)
})

test('the class teacher sees results of their class but not of another school', async () => {
  await acting('guruA')
  assert.equal((await rows('select * from kas_assignment_results($1)',[ids.assignment])).length, 2)
  assert.equal((await rows('select * from companies where id=$1',[ids.siswaB1])).length, 0)
  assert.equal((await rows("select * from kas_trial($1,'2026-12-31')",[ids.siswaB1])).filter(r => r.net !== '0.00').length, 0)
  await assert.rejects(db.query("select kas_assignment_grade($1,$2,90,'')",[ids.assignment, users.siswaB1]), /not_allowed|not_submitted|invalid/)
})
