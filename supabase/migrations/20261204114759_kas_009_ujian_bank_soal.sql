-- KAS 009: Tahap 2 blueprint KAS Education — ujian berwaktu dan bank soal.
-- Ujian: siswa menekan Mulai, waktunya dihitung dari saat itu (dibatasi batas waktu tugas bila ada);
-- jawaban yang tersimpan dikumpulkan otomatis saat guru menutup tugas/ujian.
-- Bank soal: guru menyimpan soal beserta kuncinya untuk dipakai ulang, dan dapat membagikannya ke guru lain.

-- 1. Mode ujian ----------------------------------------------------------------------------
alter table public.assignments
  add column mode text not null default 'task' check (mode in ('task','exam')),
  add column duration_minutes integer check (duration_minutes between 5 and 600),
  add column shuffle boolean not null default false,
  add constraint assignments_exam_duration check ((mode = 'exam') = (duration_minutes is not null));
alter table public.submissions add column started_at timestamptz;

create function kas_private.set_assignment_mode(target uuid, new_mode text, minutes integer, shuffled boolean) returns void
language plpgsql security definer set search_path='' as $$
declare current_status text; current_class uuid;
begin
 select class_id, status into current_class, current_status from public.assignments where id = target for update;
 if not found or not kas_private.can_class(current_class, true) then raise exception 'not_allowed'; end if;
 if current_status <> 'draft' then raise exception 'assignment_locked'; end if;
 if new_mode not in ('task','exam') or (new_mode = 'exam' and (minutes is null or minutes not between 5 and 600)) then
   raise exception 'invalid_input';
 end if;
 update public.assignments set mode = new_mode, duration_minutes = case when new_mode = 'exam' then minutes end,
   shuffle = coalesce(shuffled, false), updated_at = now() where id = target;
end $$;

-- Batas akhir pengerjaan seorang siswa (null = tanpa batas). Ujian diberi kelonggaran 2 menit untuk pengiriman.
create function kas_private.answer_deadline(target uuid, student uuid) returns timestamptz
language sql stable security definer set search_path='' as $$
 select case when a.mode = 'exam' then
          least(a.due_at, s.started_at + make_interval(mins => a.duration_minutes) + interval '2 minutes')
        else a.due_at end
 from public.assignments a left join public.submissions s on s.assignment_id = a.id and s.student_id = student
 where a.id = target
$$;

create function kas_private.start_exam(target uuid) returns timestamptz
language plpgsql security definer set search_path='' as $$
declare room uuid; due timestamptz; kind text; began timestamptz; state text;
begin
 select a.class_id, a.due_at, a.mode into room, due, kind from public.assignments a where a.id = target and a.status = 'published';
 if not found or kind <> 'exam' or not exists (select 1 from public.students s where s.class_id = room and s.user_id = auth.uid()) then
   raise exception 'not_allowed';
 end if;
 select started_at, status into began, state from public.submissions where assignment_id = target and student_id = auth.uid() for update;
 if state = 'submitted' then raise exception 'already_submitted'; end if;
 if began is not null then return began; end if;
 if due is not null and now() > due then raise exception 'past_due'; end if;
 insert into public.submissions(assignment_id, student_id, started_at) values (target, auth.uid(), now())
 on conflict (assignment_id, student_id) do update set started_at = now();
 return now();
end $$;

create or replace function kas_private.save_answers(target uuid, answer_map jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare room uuid; kind text; state text; began timestamptz; limit_at timestamptz;
begin
 select a.class_id, a.mode into room, kind from public.assignments a where a.id = target and a.status = 'published';
 if not found or not exists (select 1 from public.students s where s.class_id = room and s.user_id = auth.uid()) then
   raise exception 'not_allowed';
 end if;
 if answer_map is null or jsonb_typeof(answer_map) <> 'object' or length(answer_map::text) > 200000
    or exists (select 1 from jsonb_object_keys(answer_map) k where k !~ '^[0-9]{1,3}$') then raise exception 'invalid_input'; end if;
 select status, started_at into state, began from public.submissions where assignment_id = target and student_id = auth.uid() for update;
 if state = 'submitted' then raise exception 'already_submitted'; end if;
 if kind = 'exam' and began is null then raise exception 'exam_not_started'; end if;
 limit_at := kas_private.answer_deadline(target, auth.uid());
 if limit_at is not null and now() > limit_at then
   if kind = 'exam' then raise exception 'time_up'; end if;
   raise exception 'past_due';
 end if;
 insert into public.submissions(assignment_id, student_id, answers) values (target, auth.uid(), answer_map)
 on conflict (assignment_id, student_id) do update set answers = excluded.answers, saved_at = now();
end $$;

-- Mengumpulkan jawaban tersimpan seorang siswa: posting jurnal ke perusahaan latihannya lalu menilai.
-- Dipanggil oleh siswa saat mengumpulkan, atau oleh guru saat menutup tugas (atas nama siswa).
create function kas_private.finalize(target uuid, student uuid) returns void
language plpgsql security definer set search_path='' as $$
declare item record; room uuid; title_text text; practice uuid; answer_map jsonb; ans jsonb;
begin
 select a.class_id, a.title, s.answers into room, title_text, answer_map
 from public.assignments a join public.submissions s on s.assignment_id = a.id and s.student_id = student
 where a.id = target and s.status = 'draft' for update of s;
 if not found then raise exception 'not_submitted'; end if;
 select id into practice from public.companies where practice_class = room and practice_student = student;
 if practice is null then raise exception 'missing_practice'; end if;
 for item in select item_no, tx_date, prompt from public.assignment_items where assignment_id = target and kind = 'case' order by item_no loop
   ans := answer_map -> item.item_no::text -> 'lines';
   if kas_private.valid_lines(ans) then
     perform kas_private.post(practice, md5(target::text || ':' || student::text || ':' || item.item_no)::uuid, item.tx_date,
       left(title_text || ' #' || item.item_no || ' — ' || item.prompt, 240), ans, 'general', null);
   end if;
 end loop;
 update public.submissions set status = 'submitted', submitted_at = now(), practice_company = practice
 where assignment_id = target and student_id = student;
 perform kas_private.grade(target, student);
 perform kas_private.audit(practice, 'assignment_submitted',
   jsonb_build_object('assignment_id', target, 'by', case when student = auth.uid() then 'student' else 'teacher' end));
end $$;

create or replace function kas_private.submit_answers(target uuid, answer_map jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare item record; ans jsonb;
begin
 perform kas_private.save_answers(target, answer_map);
 for item in select item_no from public.assignment_items where assignment_id = target and kind = 'case' order by item_no loop
   ans := answer_map -> item.item_no::text -> 'lines';
   if ans is not null and jsonb_typeof(ans) = 'array' and jsonb_array_length(ans) > 0 and not kas_private.valid_lines(ans) then
     raise exception 'invalid_answer' using detail = item.item_no::text;
   end if;
 end loop;
 perform kas_private.finalize(target, auth.uid());
end $$;

-- Menutup tugas/ujian mengumpulkan otomatis semua jawaban tersimpan yang belum dikumpulkan.
create or replace function kas_private.set_assignment_status(target uuid, new_status text) returns void
language plpgsql security definer set search_path='' as $$
declare current_status text; current_class uuid; pending record;
begin
 select class_id, status into current_class, current_status from public.assignments where id = target for update;
 if not found or not kas_private.can_class(current_class, true) then raise exception 'not_allowed'; end if;
 if not ((current_status = 'draft' and new_status = 'published')
      or (current_status = 'published' and new_status = 'closed')
      or (current_status = 'closed' and new_status = 'published')) then raise exception 'invalid_status'; end if;
 update public.assignments set status = new_status, updated_at = now() where id = target;
 if new_status = 'closed' then
   for pending in select student_id from public.submissions where assignment_id = target and status = 'draft' loop
     begin
       perform kas_private.finalize(target, pending.student_id);
     exception when others then
       null; -- mis. periode terkunci: jawaban tetap tersimpan sebagai draf
     end;
   end loop;
 end if;
end $$;

drop function public.kas_assignment_results(uuid);
drop function kas_private.assignment_results(uuid);
create function kas_private.assignment_results(target uuid)
returns table(student_id uuid, display_name text, status text, auto_score numeric, max_score numeric,
  auto_grade numeric, teacher_grade numeric, final_grade numeric, teacher_note text, submitted_at timestamptz, started_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.can_assignment(target, true) then raise exception 'not_allowed'; end if;
 return query
 select st.user_id, p.display_name, coalesce(s.status, 'not_started'), s.auto_score, s.max_score,
   case when s.max_score > 0 then round(s.auto_score * 100 / s.max_score, 2) end,
   s.teacher_grade,
   coalesce(s.teacher_grade, case when s.max_score > 0 then round(s.auto_score * 100 / s.max_score, 2) end),
   s.teacher_note, s.submitted_at, s.started_at
 from public.assignments a join public.students st on st.class_id = a.class_id
 join public.profiles p on p.id = st.user_id
 left join public.submissions s on s.assignment_id = a.id and s.student_id = st.user_id
 where a.id = target order by p.display_name;
end $$;
create function public.kas_assignment_results(target uuid)
returns table(student_id uuid, display_name text, status text, auto_score numeric, max_score numeric,
  auto_grade numeric, teacher_grade numeric, final_grade numeric, teacher_note text, submitted_at timestamptz, started_at timestamptz)
language sql stable set search_path='' as $$ select * from kas_private.assignment_results(target) $$;

-- 2. Bank soal -------------------------------------------------------------------------------
create function kas_private.is_educator() returns boolean
language sql stable security definer set search_path='' as $$
 select exists (select 1 from public.classes where teacher_id = (select auth.uid()))
     or exists (select 1 from public.schools s join public.organizations o on o.id = s.organization_id where o.owner_id = (select auth.uid()))
$$;

-- Validasi satu soal dalam bentuk yang sama dengan editor tugas.
create function kas_private.valid_item(x jsonb) returns boolean
language plpgsql stable set search_path='' as $$
declare kind_name text := x->>'kind'; element text := nullif(btrim(coalesce(x->>'cp_element','')), '');
begin
 if jsonb_typeof(x) <> 'object' or kind_name is null or kind_name not in ('case','choice','short')
    or length(btrim(coalesce(x->>'prompt',''))) not between 1 and 2000
    or coalesce(x->>'points','') !~ '^[0-9]{1,4}([.][0-9]{1,2})?$' or (x->>'points')::numeric <= 0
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

create table public.question_bank (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles on delete cascade,
  kind text not null check (kind in ('case','choice','short')),
  cp_element text references public.cp_elements,
  prompt text not null,
  item jsonb not null,
  shared boolean not null default false,
  created_at timestamptz not null default now()
);
create index question_bank_owner_idx on public.question_bank(owner_id, created_at desc);
create index question_bank_shared_idx on public.question_bank(cp_element) where shared;
alter table public.question_bank enable row level security;
revoke all on public.question_bank from public, anon, authenticated;
grant select on public.question_bank to authenticated;
create policy bank_read on public.question_bank for select to authenticated
  using (owner_id = (select auth.uid()) or (shared and (select kas_private.is_educator())));

create function kas_private.bank_add(items jsonb, share boolean) returns integer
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
       'options', x->'options', 'cp_element', nullif(btrim(coalesce(x->>'cp_element','')), ''), 'answer', x->'answer')
       - (case when x->>'kind' = 'case' then 'options' else 'tx_date' end),
     coalesce(share, false));
   n := n + 1;
 end loop;
 return n;
end $$;

create function kas_private.bank_update(question uuid, share boolean, remove boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if remove then
   delete from public.question_bank where id = question and owner_id = auth.uid();
 else
   update public.question_bank set shared = coalesce(share, shared) where id = question and owner_id = auth.uid();
 end if;
 if not found then raise exception 'not_allowed'; end if;
end $$;

-- 3. RPC publik dan hak eksekusi ---------------------------------------------------------------
create function public.kas_assignment_mode(target uuid, new_mode text, minutes integer, shuffled boolean)
returns void language sql set search_path='' as $$ select kas_private.set_assignment_mode(target, new_mode, minutes, shuffled) $$;
create function public.kas_exam_start(target uuid)
returns timestamptz language sql set search_path='' as $$ select kas_private.start_exam(target) $$;
create function public.kas_bank_add(items jsonb, share boolean default false)
returns integer language sql set search_path='' as $$ select kas_private.bank_add(items, share) $$;
create function public.kas_bank_update(question uuid, share boolean default null, remove boolean default false)
returns void language sql set search_path='' as $$ select kas_private.bank_update(question, share, remove) $$;

do $$
declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_catalog.pg_proc p
   where (p.pronamespace='kas_private'::regnamespace and p.proname in ('set_assignment_mode','answer_deadline','start_exam',
          'finalize','assignment_results','is_educator','valid_item','bank_add','bank_update'))
      or (p.pronamespace='public'::regnamespace and p.proname in ('kas_assignment_mode','kas_exam_start','kas_bank_add',
          'kas_bank_update','kas_assignment_results'))
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
end $$;
grant execute on function kas_private.set_assignment_mode(uuid,text,integer,boolean), kas_private.start_exam(uuid),
  kas_private.assignment_results(uuid), kas_private.is_educator(), kas_private.bank_add(jsonb,boolean),
  kas_private.bank_update(uuid,boolean,boolean) to authenticated;
grant execute on function public.kas_assignment_mode(uuid,text,integer,boolean), public.kas_exam_start(uuid),
  public.kas_bank_add(jsonb,boolean), public.kas_bank_update(uuid,boolean,boolean), public.kas_assignment_results(uuid) to authenticated;
