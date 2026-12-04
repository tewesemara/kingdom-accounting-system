-- KAS 010: Tahap 3 blueprint KAS Education — siklus akuntansi perusahaan jasa lengkap.
-- 1. Soal studi kasus dapat berupa jurnal penyesuaian (diposting sebagai jurnal penyesuaian).
-- 2. Mode latihan mandiri: kunci terlihat setelah mengumpulkan, boleh diulang, tidak diposting ke buku besar.
-- 3. Data kertas kerja (neraca lajur), perubahan ekuitas, dan arus kas (metode langsung).

-- 1. Jenis jurnal per soal studi kasus ------------------------------------------------------
alter table public.assignment_items add column entry_kind text not null default 'general'
  check (entry_kind in ('general','adjusting'));

-- Simpan tugas: menerima entry_kind untuk soal studi kasus.
create or replace function kas_private.save_assignment(target uuid, classroom uuid, assignment_title text, body text,
  due timestamptz, final_check numeric, items jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare current_status text; current_class uuid; x jsonb; n integer; kind_name text; has_case boolean := false; element text; posting text;
begin
 if auth.uid() is null then raise exception 'not_allowed'; end if;
 if length(btrim(coalesce(assignment_title,''))) not between 1 and 160 or length(coalesce(body,'')) > 4000
    or final_check is null or final_check < 0 or final_check > 1000 then raise exception 'invalid_input'; end if;
 if items is null or jsonb_typeof(items) <> 'array' or jsonb_array_length(items) not between 1 and 100 then
   raise exception 'invalid_item';
 end if;
 if target is null then
   if not kas_private.can_class(classroom, true) then raise exception 'not_allowed'; end if;
   insert into public.assignments(class_id,title,instructions,due_at,final_points,created_by)
   values (classroom, btrim(assignment_title), coalesce(body,''), due, final_check, auth.uid()) returning id into target;
 else
   select class_id, status into current_class, current_status from public.assignments where id = target for update;
   if not found or not kas_private.can_class(current_class, true) then raise exception 'not_allowed'; end if;
   if current_status <> 'draft' then raise exception 'assignment_locked'; end if;
   update public.assignments set title = btrim(assignment_title), instructions = coalesce(body,''), due_at = due,
     final_points = final_check, updated_at = now() where id = target;
   delete from public.assignment_items where assignment_id = target;
 end if;
 for x, n in select value, ordinality from jsonb_array_elements(items) with ordinality loop
   kind_name := x->>'kind';
   element := nullif(btrim(coalesce(x->>'cp_element','')), '');
   posting := coalesce(nullif(x->>'entry_kind',''), 'general');
   if jsonb_typeof(x) <> 'object' or kind_name not in ('case','choice','short')
      or length(btrim(coalesce(x->>'prompt',''))) not between 1 and 2000
      or coalesce(x->>'points','') !~ '^[0-9]{1,4}([.][0-9]{1,2})?$' or (x->>'points')::numeric <= 0
      or (element is not null and not exists (select 1 from public.cp_elements where code = element))
      or posting not in ('general','adjusting') then
     raise exception 'invalid_item' using detail = n::text;
   end if;
   if kind_name = 'case' then
     if coalesce(x->>'tx_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or not kas_private.valid_lines(x->'answer'->'lines') then raise exception 'invalid_item' using detail = n::text; end if;
     has_case := true;
     insert into public.assignment_items(assignment_id,item_no,kind,prompt,tx_date,options,points,cp_element,entry_kind)
     values (target, n, 'case', btrim(x->>'prompt'), (x->>'tx_date')::date, null, (x->>'points')::numeric, element, posting);
     insert into public.assignment_keys values (target, n, jsonb_build_object('lines', x->'answer'->'lines'));
   elsif kind_name = 'choice' then
     if jsonb_typeof(x->'options') <> 'array' or jsonb_array_length(x->'options') not between 2 and 6
        or exists (select 1 from jsonb_array_elements(x->'options') o
                   where jsonb_typeof(o) <> 'string' or length(btrim(o #>> '{}')) not between 1 and 500)
        or coalesce(x->'answer'->>'choice','') !~ '^[0-9]$'
        or (x->'answer'->>'choice')::integer >= jsonb_array_length(x->'options') then
       raise exception 'invalid_item' using detail = n::text;
     end if;
     insert into public.assignment_items(assignment_id,item_no,kind,prompt,tx_date,options,points,cp_element)
     values (target, n, 'choice', btrim(x->>'prompt'), null, x->'options', (x->>'points')::numeric, element);
     insert into public.assignment_keys values (target, n, jsonb_build_object('choice', (x->'answer'->>'choice')::integer));
   else
     if jsonb_typeof(x->'answer'->'accepted') <> 'array' or jsonb_array_length(x->'answer'->'accepted') not between 1 and 10
        or exists (select 1 from jsonb_array_elements(x->'answer'->'accepted') o
                   where jsonb_typeof(o) <> 'string' or length(btrim(o #>> '{}')) not between 1 and 200) then
       raise exception 'invalid_item' using detail = n::text;
     end if;
     insert into public.assignment_items(assignment_id,item_no,kind,prompt,tx_date,options,points,cp_element)
     values (target, n, 'short', btrim(x->>'prompt'), null, null, (x->>'points')::numeric, element);
     insert into public.assignment_keys values (target, n, jsonb_build_object('accepted', x->'answer'->'accepted'));
   end if;
 end loop;
 if final_check > 0 and not has_case then raise exception 'invalid_input'; end if;
 return target;
end $$;

-- 2. Latihan mandiri ---------------------------------------------------------------------------
alter table public.assignments drop constraint assignments_mode_check;
alter table public.assignments add constraint assignments_mode_check check (mode in ('task','exam','practice'));

create or replace function kas_private.set_assignment_mode(target uuid, new_mode text, minutes integer, shuffled boolean) returns void
language plpgsql security definer set search_path='' as $$
declare current_status text; current_class uuid;
begin
 select class_id, status into current_class, current_status from public.assignments where id = target for update;
 if not found or not kas_private.can_class(current_class, true) then raise exception 'not_allowed'; end if;
 if current_status <> 'draft' then raise exception 'assignment_locked'; end if;
 if new_mode not in ('task','exam','practice') or (new_mode = 'exam' and (minutes is null or minutes not between 5 and 600)) then
   raise exception 'invalid_input';
 end if;
 update public.assignments set mode = new_mode, duration_minutes = case when new_mode = 'exam' then minutes end,
   shuffle = coalesce(shuffled, false), updated_at = now() where id = target;
end $$;

-- Mengumpulkan: latihan mandiri tidak memposting jurnal (agar bisa diulang); jurnal penyesuaian diposting sebagai penyesuaian.
create or replace function kas_private.finalize(target uuid, student uuid) returns void
language plpgsql security definer set search_path='' as $$
declare item record; room uuid; title_text text; practice uuid; answer_map jsonb; ans jsonb; assignment_mode text;
begin
 select a.class_id, a.title, a.mode, s.answers into room, title_text, assignment_mode, answer_map
 from public.assignments a join public.submissions s on s.assignment_id = a.id and s.student_id = student
 where a.id = target and s.status = 'draft' for update of s;
 if not found then raise exception 'not_submitted'; end if;
 select id into practice from public.companies where practice_class = room and practice_student = student;
 if practice is null then raise exception 'missing_practice'; end if;
 if assignment_mode <> 'practice' then
   for item in select item_no, tx_date, prompt, entry_kind from public.assignment_items where assignment_id = target and kind = 'case' order by item_no loop
     ans := answer_map -> item.item_no::text -> 'lines';
     if kas_private.valid_lines(ans) then
       perform kas_private.post(practice, md5(target::text || ':' || student::text || ':' || item.item_no)::uuid, item.tx_date,
         left(title_text || ' #' || item.item_no || ' — ' || item.prompt, 240), ans, item.entry_kind, null);
     end if;
   end loop;
 end if;
 update public.submissions set status = 'submitted', submitted_at = now(), practice_company = practice
 where assignment_id = target and student_id = student;
 perform kas_private.grade(target, student);
 perform kas_private.audit(practice, 'assignment_submitted',
   jsonb_build_object('assignment_id', target, 'by', case when student = auth.uid() then 'student' else 'teacher' end));
end $$;

drop policy assignment_key_read on public.assignment_keys;
create policy assignment_key_read on public.assignment_keys for select to authenticated
  using (kas_private.can_assignment(assignment_id, true)
     or (kas_private.can_assignment(assignment_id, false)
         and exists (select 1 from public.assignments a where a.id = assignment_id
                     and (a.status = 'closed' or (a.mode = 'practice' and exists (
                       select 1 from public.submissions s where s.assignment_id = a.id
                         and s.student_id = (select auth.uid()) and s.status = 'submitted'))))));

create function kas_private.practice_retry(target uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not exists (select 1 from public.assignments a join public.students s on s.class_id = a.class_id
   where a.id = target and a.mode = 'practice' and a.status = 'published' and s.user_id = auth.uid()) then
   raise exception 'not_allowed';
 end if;
 delete from public.submissions where assignment_id = target and student_id = auth.uid();
end $$;

-- Bank soal menyimpan jenis jurnal soal studi kasus.
create or replace function kas_private.valid_item(x jsonb) returns boolean
language plpgsql stable set search_path='' as $$
declare kind_name text := x->>'kind'; element text := nullif(btrim(coalesce(x->>'cp_element','')), '');
begin
 if jsonb_typeof(x) <> 'object' or kind_name is null or kind_name not in ('case','choice','short')
    or length(btrim(coalesce(x->>'prompt',''))) not between 1 and 2000
    or coalesce(x->>'points','') !~ '^[0-9]{1,4}([.][0-9]{1,2})?$' or (x->>'points')::numeric <= 0
    or coalesce(nullif(x->>'entry_kind',''),'general') not in ('general','adjusting')
    or (element is not null and not exists (select 1 from public.cp_elements where code = element)) then return false; end if;
 if kind_name = 'case' then
   return coalesce(x->>'tx_date','') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and kas_private.valid_lines(x->'answer'->'lines');
 elsif kind_name = 'choice' then
   return jsonb_typeof(x->'options') = 'array' and jsonb_array_length(x->'options') between 2 and 6
     and not exists (select 1 from jsonb_array_elements(x->'options') o
                     where jsonb_typeof(o) <> 'string' or length(btrim(o #>> '{}')) not between 1 and 500)
     and coalesce(x->'answer'->>'choice','') ~ '^[0-9]$'
     and (x->'answer'->>'choice')::integer < jsonb_array_length(x->'options');
 end if;
 return jsonb_typeof(x->'answer'->'accepted') = 'array' and jsonb_array_length(x->'answer'->'accepted') between 1 and 10
   and not exists (select 1 from jsonb_array_elements(x->'answer'->'accepted') o
                   where jsonb_typeof(o) <> 'string' or length(btrim(o #>> '{}')) not between 1 and 200);
end $$;

create or replace function kas_private.bank_add(items jsonb, share boolean) returns integer
language plpgsql security definer set search_path='' as $$
declare x jsonb; n integer := 0;
begin
 if not kas_private.is_educator() then raise exception 'not_allowed'; end if;
 if items is null or jsonb_typeof(items) <> 'array' or jsonb_array_length(items) not between 1 and 100 then raise exception 'invalid_item'; end if;
 for x in select value from jsonb_array_elements(items) loop
   if not kas_private.valid_item(x) then raise exception 'invalid_item' using detail = (n + 1)::text; end if;
   insert into public.question_bank(owner_id, kind, cp_element, prompt, item, shared)
   values (auth.uid(), x->>'kind', nullif(btrim(coalesce(x->>'cp_element','')), ''), btrim(x->>'prompt'),
     jsonb_build_object('kind', x->'kind', 'prompt', btrim(x->>'prompt'), 'points', x->'points', 'tx_date', x->'tx_date',
       'options', x->'options', 'cp_element', nullif(btrim(coalesce(x->>'cp_element','')), ''), 'answer', x->'answer',
       'entry_kind', coalesce(nullif(x->>'entry_kind',''), 'general'))
       - (case when x->>'kind' = 'case' then 'options' else 'tx_date' end)
       - (case when x->>'kind' = 'case' then 'x' else 'entry_kind' end),
     coalesce(share, false));
   n := n + 1;
 end loop;
 return n;
end $$;

-- 3. Laporan siklus akuntansi -------------------------------------------------------------------
-- Kertas kerja: saldo sebelum penyesuaian (tanpa jurnal penutup) dan jurnal penyesuaian per akun.
create function public.kas_worksheet(target uuid, through_date date, from_date date default null)
returns table(code text, name text, name_en text, kind text, normal_balance text, unadjusted text, adj_debit text, adj_credit text)
language sql stable set search_path='' as $$
 with totals as (
   select l.account_code,
     sum(case when j.kind not in ('adjusting','closing') then l.debit - l.credit else 0 end) base,
     sum(case when j.kind = 'adjusting' then l.debit else 0 end) ad,
     sum(case when j.kind = 'adjusting' then l.credit else 0 end) ac
   from public.journal_entries j join public.journal_lines l on (j.company_id,j.id)=(l.company_id,l.entry_id)
   where j.company_id=target and j.entry_date<=through_date and (from_date is null or j.entry_date>=from_date)
   group by l.account_code
 )
 select a.code,a.name,a.name_en,a.kind,a.normal_balance,
   coalesce(t.base,0)::numeric(20,2)::text, coalesce(t.ad,0)::numeric(20,2)::text, coalesce(t.ac,0)::numeric(20,2)::text
 from public.chart_of_accounts a left join totals t on t.account_code=a.code
 where a.company_id=target and not a.is_header order by a.code
$$;

-- Saldo awal periode, mutasi periode (tanpa jurnal penutup), dan mutasi jurnal penutup per akun.
create function public.kas_period_lines(target uuid, from_date date, through_date date)
returns table(code text, name text, name_en text, kind text, normal_balance text, opening text, movement text, closing text)
language sql stable set search_path='' as $$
 with totals as (
   select l.account_code,
     sum(case when j.entry_date < from_date then l.debit - l.credit else 0 end) o,
     sum(case when j.entry_date >= from_date and j.kind <> 'closing' then l.debit - l.credit else 0 end) m,
     sum(case when j.entry_date >= from_date and j.kind = 'closing' then l.debit - l.credit else 0 end) c
   from public.journal_entries j join public.journal_lines l on (j.company_id,j.id)=(l.company_id,l.entry_id)
   where j.company_id=target and j.entry_date<=through_date
   group by l.account_code
 )
 select a.code,a.name,a.name_en,a.kind,a.normal_balance,
   coalesce(t.o,0)::numeric(20,2)::text, coalesce(t.m,0)::numeric(20,2)::text, coalesce(t.c,0)::numeric(20,2)::text
 from public.chart_of_accounts a left join totals t on t.account_code=a.code
 where a.company_id=target and not a.is_header order by a.code
$$;

-- Arus kas metode langsung: untuk setiap jurnal yang menyentuh kas/bank (1-11xx, 1-12xx), uang masuk/keluar
-- dibebankan ke akun lawannya. Jurnal saldo awal dan penutup tidak dihitung.
create function public.kas_cash_flow(target uuid, from_date date, through_date date)
returns table(code text, name text, name_en text, kind text, amount text)
language sql stable set search_path='' as $$
 with cash_entries as (
   select j.id from public.journal_entries j join public.journal_lines l on (j.company_id,j.id)=(l.company_id,l.entry_id)
   where j.company_id=target and j.entry_date between from_date and through_date and j.kind not in ('opening','closing')
     and (l.account_code like '1-11%' or l.account_code like '1-12%')
   group by j.id
 ), flows as (
   select l.account_code, sum(l.credit - l.debit) amount
   from public.journal_lines l join cash_entries e on e.id=l.entry_id
   where l.company_id=target and not (l.account_code like '1-11%' or l.account_code like '1-12%')
   group by l.account_code
 )
 select a.code,a.name,a.name_en,a.kind,f.amount::numeric(20,2)::text
 from flows f join public.chart_of_accounts a on a.company_id=target and a.code=f.account_code
 where f.amount <> 0 order by a.code
$$;

create function public.kas_practice_retry(target uuid)
returns void language sql set search_path='' as $$ select kas_private.practice_retry(target) $$;

do $$
declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_catalog.pg_proc p
   where (p.pronamespace='kas_private'::regnamespace and p.proname in ('practice_retry'))
      or (p.pronamespace='public'::regnamespace and p.proname in ('kas_worksheet','kas_period_lines','kas_cash_flow','kas_practice_retry'))
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
end $$;
grant execute on function kas_private.practice_retry(uuid) to authenticated;
grant execute on function public.kas_worksheet(uuid,date,date), public.kas_period_lines(uuid,date,date),
  public.kas_cash_flow(uuid,date,date), public.kas_practice_retry(uuid) to authenticated;
