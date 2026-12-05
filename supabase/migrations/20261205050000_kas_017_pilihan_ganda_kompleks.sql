-- KAS 017: soal pilihan ganda kompleks (lebih dari satu jawaban benar), sesuai bentuk soal TKA.
-- Soal pilihan dengan kunci {"choices":[...]} ditandai assignment_items.multi; jawaban siswa {"choices":[...]};
-- nilai penuh hanya jika himpunan pilihan siswa sama persis dengan kunci.

alter table public.assignment_items add column multi boolean not null default false;

create function kas_private.valid_choice(x jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare n integer;
begin
 if jsonb_typeof(x->'options') <> 'array' or jsonb_array_length(x->'options') not between 2 and 6
    or exists (select 1 from jsonb_array_elements(x->'options') o
               where jsonb_typeof(o) <> 'string' or length(btrim(o #>> '{}')) not between 1 and 500) then return false; end if;
 n := jsonb_array_length(x->'options');
 if x->'answer' ? 'choices' then
   return jsonb_typeof(x->'answer'->'choices') = 'array'
     and jsonb_array_length(x->'answer'->'choices') between 2 and n - 1
     and not exists (select 1 from jsonb_array_elements(x->'answer'->'choices') c
                     where jsonb_typeof(c) <> 'number' or (c #>> '{}') !~ '^[0-9]$' or (c #>> '{}')::integer >= n)
     and (select count(distinct c #>> '{}') from jsonb_array_elements(x->'answer'->'choices') c) = jsonb_array_length(x->'answer'->'choices');
 end if;
 return coalesce(x->'answer'->>'choice','') ~ '^[0-9]$' and (x->'answer'->>'choice')::integer < n;
end $$;
revoke all on function kas_private.valid_choice(jsonb) from public, anon, authenticated;
grant execute on function kas_private.valid_choice(jsonb) to authenticated;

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
     if not kas_private.valid_choice(x) then raise exception 'invalid_item' using detail = n::text; end if;
     insert into public.assignment_items(assignment_id,item_no,kind,prompt,tx_date,options,points,cp_element,multi)
     values (target, n, 'choice', btrim(x->>'prompt'), null, x->'options', (x->>'points')::numeric, element, x->'answer' ? 'choices');
     insert into public.assignment_keys values (target, n, case when x->'answer' ? 'choices'
       then jsonb_build_object('choices', (select jsonb_agg(distinct (c #>> '{}')::integer order by (c #>> '{}')::integer) from jsonb_array_elements(x->'answer'->'choices') c))
       else jsonb_build_object('choice', (x->'answer'->>'choice')::integer) end);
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
   return kas_private.valid_choice(x);
 end if;
 return jsonb_typeof(x->'answer'->'accepted') = 'array' and jsonb_array_length(x->'answer'->'accepted') between 1 and 10
   and not exists (select 1 from jsonb_array_elements(x->'answer'->'accepted') o
                   where jsonb_typeof(o) <> 'string' or length(btrim(o #>> '{}')) not between 1 and 200);
end $$;

create or replace function kas_private.grade(target uuid, student uuid) returns void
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
     ratio := case
       when item.key ? 'choices' then case when jsonb_typeof(ans->'choices') = 'array' and
         (select coalesce(jsonb_agg(distinct v order by v), '[]'::jsonb) from jsonb_array_elements_text(ans->'choices') t(c)
            cross join lateral (select case when c ~ '^[0-9]$' then c::integer end v) z where v is not null) = item.key->'choices'
         then 1 else 0 end
       when ans ? 'choice' and (ans->>'choice') = (item.key->>'choice') then 1 else 0 end;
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
