-- KAS 006: Education Edition — tugas (assignments) dengan penilaian otomatis.
-- Guru membuat tugas per kelas berisi soal studi kasus transaksi (siswa menjurnal),
-- pilihan ganda, dan isian singkat. Kunci jawaban disimpan terpisah dan baru terbuka
-- bagi siswa setelah tugas ditutup. Saat dikumpulkan, jawaban studi kasus diposting
-- sebagai jurnal di perusahaan latihan siswa, lalu dinilai otomatis per transaksi
-- ditambah pemeriksaan hasil akhir (saldo bersih per akun). Guru dapat mengubah nilai akhir.

-- 1. Tabel -------------------------------------------------------------------------
create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes,
  title text not null check (length(btrim(title)) between 1 and 160),
  instructions text not null default '' check (length(instructions) <= 4000),
  due_at timestamptz,
  status text not null default 'draft' check (status in ('draft','published','closed')),
  final_points numeric(7,2) not null default 0 check (final_points between 0 and 1000),
  created_by uuid not null references public.profiles,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index assignments_class_idx on public.assignments(class_id, created_at desc);

create table public.assignment_items (
  assignment_id uuid references public.assignments on delete cascade,
  item_no integer check (item_no between 1 and 100),
  kind text not null check (kind in ('case','choice','short')),
  prompt text not null check (length(btrim(prompt)) between 1 and 2000),
  tx_date date,
  options jsonb,
  points numeric(7,2) not null check (points > 0 and points <= 1000),
  primary key (assignment_id, item_no),
  check ((kind = 'case') = (tx_date is not null)),
  check ((kind = 'choice') = (options is not null))
);

create table public.assignment_keys (
  assignment_id uuid,
  item_no integer,
  answer jsonb not null,
  primary key (assignment_id, item_no),
  foreign key (assignment_id, item_no) references public.assignment_items on delete cascade
);

create table public.submissions (
  assignment_id uuid references public.assignments on delete cascade,
  student_id uuid references public.profiles,
  status text not null default 'draft' check (status in ('draft','submitted')),
  answers jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object'),
  practice_company uuid references public.companies,
  auto_score numeric(9,2),
  max_score numeric(9,2),
  final_earned numeric(9,2),
  teacher_grade numeric(5,2) check (teacher_grade between 0 and 100),
  teacher_note text check (length(teacher_note) <= 2000),
  saved_at timestamptz not null default now(),
  submitted_at timestamptz,
  graded_at timestamptz,
  primary key (assignment_id, student_id)
);
create index submissions_student_idx on public.submissions(student_id, assignment_id);

create table public.submission_items (
  assignment_id uuid,
  student_id uuid,
  item_no integer,
  earned numeric(9,2) not null,
  possible numeric(9,2) not null,
  correct boolean not null,
  detail jsonb not null default '{}'::jsonb,
  primary key (assignment_id, student_id, item_no),
  foreign key (assignment_id, student_id) references public.submissions on delete cascade
);

-- 2. Hak akses baca ------------------------------------------------------------------
create function kas_private.can_assignment(target uuid, write_access boolean) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (
   select 1 from public.assignments a where a.id = target
     and (kas_private.can_class(a.class_id, true)
          or (not write_access and a.status <> 'draft' and exists (
               select 1 from public.students s where s.class_id = a.class_id and s.user_id = (select auth.uid()))))
 )
$$;

do $$
declare t text;
begin
 foreach t in array array['assignments','assignment_items','assignment_keys','submissions','submission_items'] loop
   execute format('alter table public.%I enable row level security', t);
   execute format('revoke all on public.%I from public, anon, authenticated', t);
   execute format('grant select on public.%I to authenticated', t);
 end loop;
end $$;

create policy assignment_read on public.assignments for select to authenticated
  using (kas_private.can_assignment(id, false));
create policy assignment_item_read on public.assignment_items for select to authenticated
  using (kas_private.can_assignment(assignment_id, false));
create policy assignment_key_read on public.assignment_keys for select to authenticated
  using (kas_private.can_assignment(assignment_id, true)
     or (kas_private.can_assignment(assignment_id, false)
         and exists (select 1 from public.assignments a where a.id = assignment_id and a.status = 'closed')));
create policy submission_read on public.submissions for select to authenticated
  using (student_id = (select auth.uid()) or kas_private.can_assignment(assignment_id, true));
create policy submission_item_read on public.submission_items for select to authenticated
  using (student_id = (select auth.uid()) or kas_private.can_assignment(assignment_id, true));

-- 3. Validasi baris jurnal (kunci dan jawaban) -------------------------------------------
create function kas_private.valid_lines(lines jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare x jsonb; dr numeric := 0; cr numeric := 0; d numeric; c numeric;
begin
 if lines is null or jsonb_typeof(lines) <> 'array' or jsonb_array_length(lines) not between 2 and 50 then return false; end if;
 for x in select value from jsonb_array_elements(lines) loop
   if jsonb_typeof(x) <> 'object' or length(btrim(coalesce(x->>'account_code',''))) not between 1 and 20
      or coalesce(x->>'debit','') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$'
      or coalesce(x->>'credit','') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$' then return false; end if;
   d := (x->>'debit')::numeric; c := (x->>'credit')::numeric;
   if (d = 0) = (c = 0) then return false; end if;
   dr := dr + d; cr := cr + c;
 end loop;
 return dr > 0 and dr = cr;
end $$;

create function kas_private.normal_text(value text) returns text
language sql immutable set search_path='' as $$
 select lower(regexp_replace(btrim(coalesce(value,'')), '\s+', ' ', 'g'))
$$;

-- 4. Guru: simpan tugas (hanya selama draf) --------------------------------------------
create function kas_private.save_assignment(target uuid, classroom uuid, assignment_title text, body text,
  due timestamptz, final_check numeric, items jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare current_status text; current_class uuid; x jsonb; n integer; kind_name text; has_case boolean := false;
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
   if jsonb_typeof(x) <> 'object' or kind_name not in ('case','choice','short')
      or length(btrim(coalesce(x->>'prompt',''))) not between 1 and 2000
      or coalesce(x->>'points','') !~ '^[0-9]{1,4}([.][0-9]{1,2})?$' or (x->>'points')::numeric <= 0 then
     raise exception 'invalid_item' using detail = n::text;
   end if;
   if kind_name = 'case' then
     if coalesce(x->>'tx_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or not kas_private.valid_lines(x->'answer'->'lines') then raise exception 'invalid_item' using detail = n::text; end if;
     has_case := true;
     insert into public.assignment_items values (target, n, 'case', btrim(x->>'prompt'), (x->>'tx_date')::date, null, (x->>'points')::numeric);
     insert into public.assignment_keys values (target, n, jsonb_build_object('lines', x->'answer'->'lines'));
   elsif kind_name = 'choice' then
     if jsonb_typeof(x->'options') <> 'array' or jsonb_array_length(x->'options') not between 2 and 6
        or exists (select 1 from jsonb_array_elements(x->'options') o
                   where jsonb_typeof(o) <> 'string' or length(btrim(o #>> '{}')) not between 1 and 500)
        or coalesce(x->'answer'->>'choice','') !~ '^[0-9]$'
        or (x->'answer'->>'choice')::integer >= jsonb_array_length(x->'options') then
       raise exception 'invalid_item' using detail = n::text;
     end if;
     insert into public.assignment_items values (target, n, 'choice', btrim(x->>'prompt'), null, x->'options', (x->>'points')::numeric);
     insert into public.assignment_keys values (target, n, jsonb_build_object('choice', (x->'answer'->>'choice')::integer));
   else
     if jsonb_typeof(x->'answer'->'accepted') <> 'array' or jsonb_array_length(x->'answer'->'accepted') not between 1 and 10
        or exists (select 1 from jsonb_array_elements(x->'answer'->'accepted') o
                   where jsonb_typeof(o) <> 'string' or length(btrim(o #>> '{}')) not between 1 and 200) then
       raise exception 'invalid_item' using detail = n::text;
     end if;
     insert into public.assignment_items values (target, n, 'short', btrim(x->>'prompt'), null, null, (x->>'points')::numeric);
     insert into public.assignment_keys values (target, n, jsonb_build_object('accepted', x->'answer'->'accepted'));
   end if;
 end loop;
 if final_check > 0 and not has_case then raise exception 'invalid_input'; end if;
 return target;
end $$;

create function kas_private.set_assignment_status(target uuid, new_status text) returns void
language plpgsql security definer set search_path='' as $$
declare current_status text; current_class uuid;
begin
 select class_id, status into current_class, current_status from public.assignments where id = target for update;
 if not found or not kas_private.can_class(current_class, true) then raise exception 'not_allowed'; end if;
 if not ((current_status = 'draft' and new_status = 'published')
      or (current_status = 'published' and new_status = 'closed')
      or (current_status = 'closed' and new_status = 'published')) then raise exception 'invalid_status'; end if;
 update public.assignments set status = new_status, updated_at = now() where id = target;
end $$;

create function kas_private.delete_assignment(target uuid) returns void
language plpgsql security definer set search_path='' as $$
declare current_class uuid;
begin
 select class_id into current_class from public.assignments where id = target and status = 'draft' for update;
 if not found or not kas_private.can_class(current_class, true) then raise exception 'not_allowed'; end if;
 delete from public.assignments where id = target;
end $$;

-- 5. Penilaian otomatis ----------------------------------------------------------------
create function kas_private.line_set(lines jsonb)
returns table(account_code text, side text, amount numeric)
language sql immutable set search_path='' as $$
 select btrim(x->>'account_code'),
        case when (x->>'debit')::numeric > 0 then 'D' else 'C' end,
        greatest((x->>'debit')::numeric, (x->>'credit')::numeric)
 from jsonb_array_elements(case when kas_private.valid_lines(lines) then lines else '[]'::jsonb end) x
$$;

create function kas_private.grade(target uuid, student uuid) returns void
language plpgsql security definer set search_path='' as $$
declare item record; answers jsonb; ans jsonb; earned numeric; ratio numeric; matched integer; nk integer; na integer;
  total numeric := 0; possible numeric := 0; final_pts numeric; final_ratio numeric := 1; accounts integer;
begin
 select s.answers, a.final_points into answers, final_pts
 from public.submissions s join public.assignments a on a.id = s.assignment_id
 where s.assignment_id = target and s.student_id = student;
 delete from public.submission_items where assignment_id = target and student_id = student;
 for item in select i.item_no, i.kind, i.points, k.answer as key from public.assignment_items i
   join public.assignment_keys k using (assignment_id, item_no) where i.assignment_id = target order by i.item_no loop
   ans := answers -> item.item_no::text;
   ratio := 0;
   if item.kind = 'case' then
     select count(*) into nk from kas_private.line_set(item.key->'lines');
     select count(*) into na from kas_private.line_set(ans->'lines');
     select coalesce(sum(least(k.n, a.n)), 0) into matched
     from (select account_code, side, amount, count(*) n from kas_private.line_set(item.key->'lines') group by 1,2,3) k
     join (select account_code, side, amount, count(*) n from kas_private.line_set(ans->'lines') group by 1,2,3) a
       using (account_code, side, amount);
     ratio := case when greatest(nk, na) = 0 then 0 else matched::numeric / greatest(nk, na) end;
     earned := round(item.points * ratio, 2);
     insert into public.submission_items values (target, student, item.item_no, earned, item.points, ratio = 1,
       jsonb_build_object('matched', matched, 'key_lines', nk, 'answer_lines', na));
   elsif item.kind = 'choice' then
     ratio := case when ans ? 'choice' and (ans->>'choice') = (item.key->>'choice') then 1 else 0 end;
     earned := item.points * ratio;
     insert into public.submission_items values (target, student, item.item_no, earned, item.points, ratio = 1, '{}'::jsonb);
   else
     ratio := case when exists (select 1 from jsonb_array_elements_text(item.key->'accepted') v
                  where kas_private.normal_text(v) = kas_private.normal_text(ans->>'text')
                    and kas_private.normal_text(ans->>'text') <> '') then 1 else 0 end;
     earned := item.points * ratio;
     insert into public.submission_items values (target, student, item.item_no, earned, item.points, ratio = 1, '{}'::jsonb);
   end if;
   total := total + earned; possible := possible + item.points;
 end loop;
 if final_pts > 0 then
   with key_net as (
     select l.account_code, sum(case l.side when 'D' then l.amount else -l.amount end) net
     from public.assignment_keys k join public.assignment_items i using (assignment_id, item_no)
     cross join lateral kas_private.line_set(k.answer->'lines') l
     where k.assignment_id = target and i.kind = 'case' group by 1
   ), ans_net as (
     select l.account_code, sum(case l.side when 'D' then l.amount else -l.amount end) net
     from public.assignment_items i
     cross join lateral kas_private.line_set(answers -> i.item_no::text -> 'lines') l
     where i.assignment_id = target and i.kind = 'case' group by 1
   ), joined as (
     select coalesce(k.net, 0) kn, coalesce(a.net, 0) an
     from key_net k full join ans_net a using (account_code)
     where coalesce(k.net, 0) <> 0 or coalesce(a.net, 0) <> 0
   )
   select count(*), count(*) filter (where kn = an) into accounts, matched from joined;
   final_ratio := case when accounts = 0 then 1 else matched::numeric / accounts end;
   total := total + round(final_pts * final_ratio, 2); possible := possible + final_pts;
 end if;
 update public.submissions set auto_score = total, max_score = possible,
   final_earned = case when final_pts > 0 then round(final_pts * final_ratio, 2) end, graded_at = now()
 where assignment_id = target and student_id = student;
end $$;

-- 6. Siswa: simpan dan kumpulkan -------------------------------------------------------
create function kas_private.save_answers(target uuid, answer_map jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare room uuid; due timestamptz; state text;
begin
 select a.class_id, a.due_at into room, due from public.assignments a where a.id = target and a.status = 'published';
 if not found or not exists (select 1 from public.students s where s.class_id = room and s.user_id = auth.uid()) then
   raise exception 'not_allowed';
 end if;
 if due is not null and now() > due then raise exception 'past_due'; end if;
 if answer_map is null or jsonb_typeof(answer_map) <> 'object' or length(answer_map::text) > 200000
    or exists (select 1 from jsonb_object_keys(answer_map) k where k !~ '^[0-9]{1,3}$') then raise exception 'invalid_input'; end if;
 select status into state from public.submissions where assignment_id = target and student_id = auth.uid() for update;
 if state = 'submitted' then raise exception 'already_submitted'; end if;
 insert into public.submissions(assignment_id, student_id, answers) values (target, auth.uid(), answer_map)
 on conflict (assignment_id, student_id) do update set answers = excluded.answers, saved_at = now();
end $$;

create function kas_private.submit_answers(target uuid, answer_map jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare item record; room uuid; title_text text; practice uuid; ans jsonb;
begin
 perform kas_private.save_answers(target, answer_map);
 select class_id, title into room, title_text from public.assignments where id = target;
 for item in select item_no, kind, tx_date, prompt from public.assignment_items where assignment_id = target and kind = 'case' order by item_no loop
   ans := answer_map -> item.item_no::text -> 'lines';
   if ans is not null and jsonb_typeof(ans) = 'array' and jsonb_array_length(ans) > 0 and not kas_private.valid_lines(ans) then
     raise exception 'invalid_answer' using detail = item.item_no::text;
   end if;
 end loop;
 select id into practice from public.companies where practice_class = room and practice_student = auth.uid();
 if practice is null then raise exception 'missing_practice'; end if;
 for item in select item_no, tx_date, prompt from public.assignment_items where assignment_id = target and kind = 'case' order by item_no loop
   ans := answer_map -> item.item_no::text -> 'lines';
   if kas_private.valid_lines(ans) then
     perform kas_private.post(practice, md5(target::text || ':' || auth.uid()::text || ':' || item.item_no)::uuid, item.tx_date,
       left(title_text || ' #' || item.item_no || ' — ' || item.prompt, 240), ans, 'general', null);
   end if;
 end loop;
 update public.submissions set status = 'submitted', submitted_at = now(), practice_company = practice
 where assignment_id = target and student_id = auth.uid();
 perform kas_private.grade(target, auth.uid());
 perform kas_private.audit(practice, 'assignment_submitted', jsonb_build_object('assignment_id', target));
end $$;

-- 7. Guru: rekap nilai dan ubah nilai ------------------------------------------------------
create function kas_private.assignment_results(target uuid)
returns table(student_id uuid, display_name text, status text, auto_score numeric, max_score numeric,
  auto_grade numeric, teacher_grade numeric, final_grade numeric, teacher_note text, submitted_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.can_assignment(target, true) then raise exception 'not_allowed'; end if;
 return query
 select st.user_id, p.display_name, coalesce(s.status, 'not_started'), s.auto_score, s.max_score,
   case when s.max_score > 0 then round(s.auto_score * 100 / s.max_score, 2) end,
   s.teacher_grade,
   coalesce(s.teacher_grade, case when s.max_score > 0 then round(s.auto_score * 100 / s.max_score, 2) end),
   s.teacher_note, s.submitted_at
 from public.assignments a join public.students st on st.class_id = a.class_id
 join public.profiles p on p.id = st.user_id
 left join public.submissions s on s.assignment_id = a.id and s.student_id = st.user_id
 where a.id = target order by p.display_name;
end $$;

create function kas_private.set_grade(target uuid, student uuid, grade numeric, note text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_assignment(target, true) then raise exception 'not_allowed'; end if;
 if (grade is not null and (grade < 0 or grade > 100)) or length(coalesce(note,'')) > 2000 then raise exception 'invalid_input'; end if;
 update public.submissions set teacher_grade = grade, teacher_note = nullif(btrim(coalesce(note,'')), '')
 where assignment_id = target and student_id = student and status = 'submitted';
 if not found then raise exception 'not_submitted'; end if;
end $$;

-- 8. RPC publik ------------------------------------------------------------------------
create function public.kas_assignment_save(target uuid, classroom uuid, assignment_title text, body text,
  due timestamptz, final_check numeric, items jsonb)
returns uuid language sql set search_path='' as $$
 select kas_private.save_assignment(target, classroom, assignment_title, body, due, final_check, items) $$;
create function public.kas_assignment_status(target uuid, new_status text)
returns void language sql set search_path='' as $$ select kas_private.set_assignment_status(target, new_status) $$;
create function public.kas_assignment_delete(target uuid)
returns void language sql set search_path='' as $$ select kas_private.delete_assignment(target) $$;
create function public.kas_answer_save(target uuid, answer_map jsonb)
returns void language sql set search_path='' as $$ select kas_private.save_answers(target, answer_map) $$;
create function public.kas_answer_submit(target uuid, answer_map jsonb)
returns void language sql set search_path='' as $$ select kas_private.submit_answers(target, answer_map) $$;
create function public.kas_assignment_results(target uuid)
returns table(student_id uuid, display_name text, status text, auto_score numeric, max_score numeric,
  auto_grade numeric, teacher_grade numeric, final_grade numeric, teacher_note text, submitted_at timestamptz)
language sql stable set search_path='' as $$ select * from kas_private.assignment_results(target) $$;
create function public.kas_assignment_grade(target uuid, student uuid, grade numeric, note text)
returns void language sql set search_path='' as $$ select kas_private.set_grade(target, student, grade, note) $$;

-- 9. Hak eksekusi ----------------------------------------------------------------------
do $$
declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_catalog.pg_proc p
   where (p.pronamespace='kas_private'::regnamespace and p.proname in ('can_assignment','valid_lines','normal_text',
          'save_assignment','set_assignment_status','delete_assignment','line_set','grade','save_answers','submit_answers',
          'assignment_results','set_grade'))
      or (p.pronamespace='public'::regnamespace and p.proname in ('kas_assignment_save','kas_assignment_status',
          'kas_assignment_delete','kas_answer_save','kas_answer_submit','kas_assignment_results','kas_assignment_grade'))
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
end $$;
grant execute on function kas_private.can_assignment(uuid,boolean), kas_private.valid_lines(jsonb), kas_private.normal_text(text),
  kas_private.save_assignment(uuid,uuid,text,text,timestamptz,numeric,jsonb), kas_private.set_assignment_status(uuid,text),
  kas_private.delete_assignment(uuid), kas_private.save_answers(uuid,jsonb), kas_private.submit_answers(uuid,jsonb),
  kas_private.assignment_results(uuid), kas_private.set_grade(uuid,uuid,numeric,text) to authenticated;
grant execute on function public.kas_assignment_save(uuid,uuid,text,text,timestamptz,numeric,jsonb),
  public.kas_assignment_status(uuid,text), public.kas_assignment_delete(uuid), public.kas_answer_save(uuid,jsonb),
  public.kas_answer_submit(uuid,jsonb), public.kas_assignment_results(uuid),
  public.kas_assignment_grade(uuid,uuid,numeric,text) to authenticated;
