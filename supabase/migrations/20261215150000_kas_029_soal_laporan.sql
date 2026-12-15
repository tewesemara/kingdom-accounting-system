-- KAS 029: jenis soal "Susun laporan keuangan".
-- Murid menyusun sendiri kertas kerja, laba rugi, perubahan modal, atau neraca di formulir kosong.
-- KAS mengoreksi setiap baris dengan membandingkannya dengan laporan yang dihitung otomatis dari:
--   source = 'student' : neraca saldo setelah penyesuaian perusahaan latihan murid itu sendiri (periode from..to),
--                        jadi kesalahan jurnal tidak dihukum dua kali;
--   source = 'key'     : neraca saldo yang diberikan guru (semua murid mengerjakan angka yang sama).
-- Status per baris: ok (benar), amount (jumlah salah), section (salah kelompok/kolom), extra (akun tidak perlu);
-- akun yang seharusnya ada tetapi tidak ditulis dicatat di "missing".

alter table public.assignment_items add column report jsonb;
alter table public.assignment_items drop constraint assignment_items_kind_check;
alter table public.assignment_items add constraint assignment_items_kind_check
  check (kind in ('case','choice','short','report'));
alter table public.assignment_items add constraint assignment_items_report_check
  check ((kind = 'report') = (report is not null));

-- Spesifikasi soal laporan yang sudah dibersihkan, atau null bila tidak sah.
create function kas_private.clean_report(x jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare kind_name text; source_name text; from_date date; to_date date;
begin
 if x is null or jsonb_typeof(x) <> 'object' then return null; end if;
 kind_name := x->>'type'; source_name := x->>'source';
 if kind_name is null or kind_name not in ('worksheet','income','equity','balance') then return null; end if;
 if source_name = 'student' then
   if coalesce(x->>'from','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or coalesce(x->>'to','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return null; end if;
   from_date := (x->>'from')::date; to_date := (x->>'to')::date;
   if from_date > to_date then return null; end if;
   return jsonb_build_object('type', kind_name, 'source', 'student', 'from', from_date::text, 'to', to_date::text,
     'show_trial', coalesce((x->>'show_trial')::boolean, true));
 elsif source_name = 'key' then
   if not kas_private.valid_lines(x->'trial') then return null; end if;
   return jsonb_build_object('type', kind_name, 'source', 'key', 'trial',
     (select jsonb_agg(jsonb_build_object('account_code', btrim(l->>'account_code'), 'debit', l->>'debit', 'credit', l->>'credit'))
      from jsonb_array_elements(x->'trial') l));
 end if;
 return null;
end $$;

-- Neraca saldo setelah penyesuaian (sebelum penutupan) yang menjadi dasar laporan. net = debit - kredit.
create function kas_private.report_basis(spec jsonb, company uuid, extra jsonb)
returns table(code text, kind text, normal text, net numeric)
language plpgsql stable security definer set search_path='' as $$
begin
 if spec->>'source' = 'key' then
   return query
   with t as (
     select l.account_code c, sum(case l.side when 'D' then l.amount else -l.amount end) n
     from kas_private.line_set(spec->'trial') l group by 1
   ), k as (
     select t.c, t.n, coalesce(a.kind, case left(t.c, 1) when '1' then 'asset' when '2' then 'liability' when '3' then 'equity'
       when '4' then 'revenue' when '5' then 'cost_of_sales' when '7' then 'other_income' when '8' then 'other_expense' else 'expense' end) kd,
       a.normal_balance nb
     from t left join public.chart_of_accounts a on a.company_id = company and a.code = t.c
   )
   select k.c, k.kd, coalesce(k.nb, case when k.kd in ('asset','cost_of_sales','expense','other_expense') then 'debit' else 'credit' end), k.n
   from k;
 elsif company is not null then
   return query
   with w as (
     select w.code c, w.kind kd, w.normal_balance nb, w.unadjusted::numeric + w.adj_debit::numeric - w.adj_credit::numeric n
     from public.kas_worksheet(company, (spec->>'to')::date, (spec->>'from')::date) w
   ), x as (
     select l.account_code c, sum(case l.side when 'D' then l.amount else -l.amount end) n
     from jsonb_array_elements(coalesce(extra, '[]'::jsonb)) e cross join lateral kas_private.line_set(e.value) l group by 1
   )
   select w.c, w.kd, coalesce(w.nb, case when w.kd in ('asset','cost_of_sales','expense','other_expense') then 'debit' else 'credit' end),
     w.n + coalesce(x.n, 0)
   from w left join x on x.c = w.c;
 end if;
end $$;

-- Laporan yang benar: baris {section, account_code, amount} dan total-total.
create function kas_private.report_expected(spec jsonb, company uuid, extra jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare income_kinds text[] := array['revenue','cost_of_sales','expense','other_income','other_expense'];
  basis jsonb; profit numeric; capital numeric; drawing numeric; assets numeric; liabilities numeric; ending numeric; rows jsonb;
begin
 select coalesce(jsonb_agg(jsonb_build_object('code', b.code, 'kind', b.kind, 'normal', b.normal, 'net', b.net) order by b.code), '[]'::jsonb)
 into basis from kas_private.report_basis(spec, company, extra) b where b.net <> 0;
 select -coalesce(sum((e->>'net')::numeric) filter (where e->>'kind' = any(income_kinds)), 0),
        -coalesce(sum((e->>'net')::numeric) filter (where e->>'kind' = 'equity' and e->>'normal' <> 'debit'), 0),
        coalesce(sum((e->>'net')::numeric) filter (where e->>'kind' = 'equity' and e->>'normal' = 'debit'), 0),
        coalesce(sum((e->>'net')::numeric) filter (where e->>'kind' = 'asset'), 0),
        -coalesce(sum((e->>'net')::numeric) filter (where e->>'kind' = 'liability'), 0)
 into profit, capital, drawing, assets, liabilities from jsonb_array_elements(basis) e;
 ending := capital + profit - drawing;
 if spec->>'type' = 'income' then
   select coalesce(jsonb_agg(jsonb_build_object('section', e->>'kind', 'account_code', e->>'code', 'amount',
     (case when e->>'kind' in ('revenue','other_income') then -1 else 1 end * (e->>'net')::numeric)::text)), '[]'::jsonb)
   into rows from jsonb_array_elements(basis) e where e->>'kind' = any(income_kinds);
   return jsonb_build_object('rows', rows, 'totals', jsonb_build_object('net_income', profit::text));
 elsif spec->>'type' = 'equity' then
   return jsonb_build_object('rows', '[]'::jsonb, 'totals', jsonb_build_object('opening', capital::text,
     'net_income', profit::text, 'drawing', drawing::text, 'ending', ending::text));
 elsif spec->>'type' = 'balance' then
   select coalesce(jsonb_agg(jsonb_build_object('section', e->>'kind', 'account_code', e->>'code', 'amount',
     (case when e->>'kind' = 'liability' then -1 else 1 end * (e->>'net')::numeric)::text)), '[]'::jsonb)
   into rows from jsonb_array_elements(basis) e where e->>'kind' in ('asset','liability');
   return jsonb_build_object('rows', rows, 'totals', jsonb_build_object('total_assets', assets::text,
     'total_liabilities', liabilities::text, 'ending_equity', ending::text, 'total_liabilities_equity', (liabilities + ending)::text));
 end if;
 -- Kertas kerja: saldo disesuaikan setiap akun dipindahkan ke kolom laba rugi atau neraca, debit atau kredit.
 select coalesce(jsonb_agg(jsonb_build_object('account_code', e->>'code',
     'section', case when e->>'kind' = any(income_kinds) then 'lr_' else 'nr_' end || case when (e->>'net')::numeric > 0 then 'd' else 'k' end,
     'amount', abs((e->>'net')::numeric)::text)), '[]'::jsonb)
 into rows from jsonb_array_elements(basis) e;
 return jsonb_build_object('rows', rows, 'totals', jsonb_build_object('net_income', profit::text));
end $$;

-- Membandingkan jawaban murid dengan laporan yang benar, baris demi baris.
create function kas_private.report_score(expected jsonb, answer jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare x jsonb; e jsonb; code text; amount numeric; seen text[] := '{}'; statuses jsonb := '[]'::jsonb; ok integer := 0; extra integer := 0;
  missing jsonb; totals jsonb := '{}'::jsonb; total_key text; total_value jsonb; given text; status text; expected_rows integer; total_count integer := 0;
  pattern text := '^-?[0-9]{1,18}([.][0-9]{1,2})?$';
begin
 expected_rows := jsonb_array_length(coalesce(expected->'rows', '[]'::jsonb));
 if jsonb_typeof(answer->'rows') = 'array' then
   for x in select value from jsonb_array_elements(answer->'rows') limit 200 loop
     code := btrim(coalesce(x->>'account_code', ''));
     amount := case when btrim(coalesce(x->>'amount', '')) ~ pattern then btrim(x->>'amount')::numeric end;
     select value into e from jsonb_array_elements(expected->'rows') where value->>'account_code' = code limit 1;
     if e is null or code = '' or code = any(seen) then status := 'extra'; extra := extra + 1;
     elsif e->>'section' is distinct from x->>'section' then status := 'section';
     elsif amount is null or amount <> (e->>'amount')::numeric then status := 'amount';
     else status := 'ok'; ok := ok + 1;
     end if;
     if e is not null and code <> '' then seen := seen || code; end if;
     statuses := statuses || to_jsonb(status);
     e := null;
   end loop;
 end if;
 select coalesce(jsonb_agg(value->>'account_code'), '[]'::jsonb) into missing
 from jsonb_array_elements(coalesce(expected->'rows', '[]'::jsonb)) where not (value->>'account_code' = any(seen));
 for total_key, total_value in select key, value from jsonb_each(coalesce(expected->'totals', '{}'::jsonb)) loop
   total_count := total_count + 1;
   given := btrim(coalesce(answer->'totals'->>total_key, ''));
   if given = '' then status := 'missing';
   elsif given ~ pattern and given::numeric = (total_value #>> '{}')::numeric then status := 'ok'; ok := ok + 1;
   else status := 'wrong';
   end if;
   totals := totals || jsonb_build_object(total_key, status);
 end loop;
 return jsonb_build_object('ok', ok, 'possible', expected_rows + extra + total_count, 'rows', statuses, 'missing', missing, 'totals', totals);
end $$;

-- Kunci laporan untuk ditampilkan: murid melihat kuncinya sendiri setelah tugas ditutup (atau setelah mengumpulkan latihan);
-- guru dapat melihat kunci setiap murid. Untuk sumber 'key' guru boleh memanggilnya tanpa murid.
create function kas_private.report_key(target uuid, item integer, student uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare spec jsonb; assignment_status text; assignment_mode text; state text; practice uuid; answers jsonb; extra jsonb;
begin
 select i.report, a.status, a.mode into spec, assignment_status, assignment_mode
 from public.assignment_items i join public.assignments a on a.id = i.assignment_id
 where i.assignment_id = target and i.item_no = item and i.kind = 'report';
 if not found then raise exception 'not_allowed'; end if;
 student := coalesce(student, auth.uid());
 if kas_private.can_assignment(target, true) then
   null;
 elsif student = auth.uid() then
   select s.status into state from public.submissions s where s.assignment_id = target and s.student_id = student;
   if state is distinct from 'submitted' or not (assignment_status = 'closed' or assignment_mode = 'practice') then raise exception 'not_allowed'; end if;
 else
   raise exception 'not_allowed';
 end if;
 select s.practice_company, s.answers into practice, answers from public.submissions s where s.assignment_id = target and s.student_id = student;
 if practice is null and spec->>'source' = 'student' then
   select c.id into practice from public.companies c join public.assignments a on a.id = target
   where c.practice_class = a.class_id and c.practice_student = student and c.practice_material is not distinct from a.material_id;
 end if;
 if assignment_mode = 'practice' and answers is not null then
   select coalesce(jsonb_agg(answers -> i.item_no::text -> 'lines'), '[]'::jsonb) into extra from public.assignment_items i
   where i.assignment_id = target and i.kind = 'case' and kas_private.valid_lines(answers -> i.item_no::text -> 'lines');
 end if;
 return kas_private.report_expected(spec, practice, extra);
end $$;

create function public.kas_report_key(target uuid, item integer, student uuid default null)
returns jsonb language sql stable set search_path='' as $$ select kas_private.report_key(target, item, student) $$;

CREATE OR REPLACE FUNCTION kas_private.save_assignment(target uuid, classroom uuid, assignment_title text, body text, due timestamp with time zone, final_check numeric, items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare current_status text; current_class uuid; x jsonb; n integer; kind_name text; has_case boolean := false; element text; posting text; picture text; spec jsonb;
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
   picture := nullif(btrim(coalesce(x->>'image','')), '');
   if jsonb_typeof(x) <> 'object' or kind_name not in ('case','choice','short','report')
      or length(btrim(coalesce(x->>'prompt',''))) not between 1 and 2000
      or coalesce(x->>'points','') !~ '^[0-9]{1,4}([.][0-9]{1,2})?$' or (x->>'points')::numeric <= 0
      or (element is not null and not exists (select 1 from public.cp_elements where code = element))
      or posting not in ('general','adjusting')
      or (picture is not null and picture !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp)$') then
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
   elsif kind_name = 'report' then
     spec := kas_private.clean_report(x->'report');
     if spec is null then raise exception 'invalid_item' using detail = n::text; end if;
     insert into public.assignment_items(assignment_id,item_no,kind,prompt,tx_date,options,points,cp_element,report)
     values (target, n, 'report', btrim(x->>'prompt'), null, null, (x->>'points')::numeric, element, spec);
     insert into public.assignment_keys values (target, n, jsonb_build_object('report', spec->>'type'));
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
   if picture is not null then
     update public.assignment_items set image_path = picture where assignment_id = target and item_no = n;
   end if;
 end loop;
 if final_check > 0 and not has_case then raise exception 'invalid_input'; end if;
 return target;
end $function$;

CREATE OR REPLACE FUNCTION kas_private.grade(target uuid, student uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare item record; answers jsonb; ans jsonb; earned numeric; ratio numeric; matched integer; nk integer; na integer;
  total numeric := 0; possible numeric := 0; final_pts numeric; final_ratio numeric := 1; accounts integer;
  practice uuid; assignment_mode text; extra jsonb; expected jsonb; result jsonb;
begin
 select s.answers, a.final_points, s.practice_company, a.mode into answers, final_pts, practice, assignment_mode
 from public.submissions s join public.assignments a on a.id = s.assignment_id
 where s.assignment_id = target and s.student_id = student;
 delete from public.submission_items where assignment_id = target and student_id = student;
 for item in select i.item_no, i.kind, i.points, i.report, k.answer as key from public.assignment_items i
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
   elsif item.kind = 'report' then
     -- Latihan mandiri tidak memposting jurnal: jawaban jurnal di tugas ini ikut dihitung ke dasar laporan.
     extra := case when assignment_mode = 'practice' then (
       select coalesce(jsonb_agg(answers -> i.item_no::text -> 'lines'), '[]'::jsonb) from public.assignment_items i
       where i.assignment_id = target and i.kind = 'case' and kas_private.valid_lines(answers -> i.item_no::text -> 'lines')) end;
     expected := kas_private.report_expected(item.report, practice, extra);
     result := kas_private.report_score(expected, ans->'report');
     ratio := case when (result->>'possible')::numeric > 0 then (result->>'ok')::numeric / (result->>'possible')::numeric else 0 end;
     earned := round(item.points * ratio, 2);
     insert into public.submission_items values (target, student, item.item_no, earned, item.points, ratio = 1, result);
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
end $function$;

revoke all on function kas_private.clean_report(jsonb), kas_private.report_basis(jsonb,uuid,jsonb),
  kas_private.report_expected(jsonb,uuid,jsonb), kas_private.report_score(jsonb,jsonb),
  kas_private.report_key(uuid,integer,uuid), public.kas_report_key(uuid,integer,uuid) from public, anon, authenticated;
grant execute on function kas_private.report_key(uuid,integer,uuid), public.kas_report_key(uuid,integer,uuid) to authenticated;
