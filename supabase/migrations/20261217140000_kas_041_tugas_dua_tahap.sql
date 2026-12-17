-- 041: Tugas dua tahap dan soal Neraca saldo (tambahan saja, tidak menghapus atau mengubah data yang ada).
-- Tugas yang berisi soal jurnal DAN soal laporan dikerjakan dua tahap:
--   1. murid mengumpulkan jurnal: jurnal diposting ke perusahaan latihannya (latihan mandiri: hanya dikunci, tidak diposting),
--   2. bagian laporan terbuka; murid melihat buku besarnya sendiri, menyusun neraca saldo dan laporan, lalu mengumpulkan tugas.
-- Setelah tahap 1, jawaban jurnal tidak bisa diubah lagi.

-- 1. Penanda tahap 1 pada jawaban murid.
alter table public.submissions add column if not exists journal_posted_at timestamptz;

-- 2. Simpan jawaban: setelah jurnal dikumpulkan, jawaban jurnal yang tersimpan dipertahankan.
create or replace function kas_private.save_answers(target uuid, answer_map jsonb)
 returns void language plpgsql security definer set search_path to '' as $function$
declare room uuid; kind text; state text; began timestamptz; limit_at timestamptz; posted timestamptz; stored jsonb;
begin
 select a.class_id, a.mode into room, kind from public.assignments a where a.id = target and a.status = 'published';
 if not found or not exists (select 1 from public.students s where s.class_id = room and s.user_id = auth.uid()) then
   raise exception 'not_allowed';
 end if;
 if answer_map is null or jsonb_typeof(answer_map) <> 'object' or length(answer_map::text) > 200000
    or exists (select 1 from jsonb_object_keys(answer_map) k where k !~ '^[0-9]{1,3}$') then raise exception 'invalid_input'; end if;
 select status, started_at, journal_posted_at, answers into state, began, posted, stored
 from public.submissions where assignment_id = target and student_id = auth.uid() for update;
 if state = 'submitted' then raise exception 'already_submitted'; end if;
 if kind = 'exam' and began is null then raise exception 'exam_not_started'; end if;
 limit_at := kas_private.answer_deadline(target, auth.uid());
 if limit_at is not null and now() > limit_at then
   if kind = 'exam' then raise exception 'time_up'; end if;
   raise exception 'past_due';
 end if;
 if posted is not null then
   select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into answer_map from jsonb_each(answer_map) e
   where not exists (select 1 from public.assignment_items i where i.assignment_id = target and i.kind = 'case' and i.item_no::text = e.key);
   select answer_map || coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into answer_map from jsonb_each(stored) e
   where exists (select 1 from public.assignment_items i where i.assignment_id = target and i.kind = 'case' and i.item_no::text = e.key);
 end if;
 insert into public.submissions(assignment_id, student_id, answers) values (target, auth.uid(), answer_map)
 on conflict (assignment_id, student_id) do update set answers = excluded.answers, saved_at = now();
end $function$;

-- Pengumpulan akhir memeriksa jawaban jurnal yang tersimpan (setelah tahap 1, jurnal yang terkunci itulah yang dinilai).
create or replace function kas_private.submit_answers(target uuid, answer_map jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare item record; ans jsonb; stored jsonb;
begin
 perform kas_private.save_answers(target, answer_map);
 select answers into stored from public.submissions where assignment_id = target and student_id = auth.uid();
 for item in select item_no from public.assignment_items where assignment_id = target and kind = 'case' order by item_no loop
   ans := stored -> item.item_no::text -> 'lines';
   if ans is not null and jsonb_typeof(ans) = 'array' and jsonb_array_length(ans) > 0 and not kas_private.valid_lines(ans) then
     raise exception 'invalid_answer' using detail = item.item_no::text;
   end if;
 end loop;
 perform kas_private.finalize(target, auth.uid());
end $$;


-- 3. Tahap 1: kumpulkan jurnal. Jurnal diposting dengan nomor yang sama seperti saat tugas dikumpulkan,
--    jadi pengumpulan akhir tidak memposting dua kali.
create or replace function kas_private.submit_journals(target uuid, answer_map jsonb)
 returns void language plpgsql security definer set search_path to '' as $function$
declare item record; ans jsonb; room uuid; title_text text; assignment_mode text; material uuid; practice uuid; stored jsonb; posted timestamptz;
begin
 if not exists (select 1 from public.assignment_items where assignment_id = target and kind = 'case')
    or not exists (select 1 from public.assignment_items where assignment_id = target and kind = 'report') then
   raise exception 'not_allowed';
 end if;
 perform kas_private.save_answers(target, answer_map);
 select a.class_id, a.title, a.mode, a.material_id, s.answers, s.journal_posted_at
   into room, title_text, assignment_mode, material, stored, posted
 from public.assignments a join public.submissions s on s.assignment_id = a.id and s.student_id = auth.uid()
 where a.id = target and s.status = 'draft' for update of s;
 if not found then raise exception 'not_allowed'; end if;
 if posted is not null then return; end if;
 for item in select item_no from public.assignment_items where assignment_id = target and kind = 'case' order by item_no loop
   ans := stored -> item.item_no::text -> 'lines';
   if ans is not null and jsonb_typeof(ans) = 'array' and jsonb_array_length(ans) > 0 and not kas_private.valid_lines(ans) then
     raise exception 'invalid_answer' using detail = item.item_no::text;
   end if;
 end loop;
 select id into practice from public.companies
 where practice_class = room and practice_student = auth.uid() and practice_material is not distinct from material;
 if practice is null then raise exception 'missing_practice'; end if;
 if assignment_mode <> 'practice' then
   for item in select item_no, tx_date, prompt, entry_kind from public.assignment_items where assignment_id = target and kind = 'case' order by item_no loop
     ans := stored -> item.item_no::text -> 'lines';
     if kas_private.valid_lines(ans) then
       perform kas_private.post(practice, md5(target::text || ':' || auth.uid()::text || ':' || item.item_no)::uuid, item.tx_date,
         left(title_text || ' #' || item.item_no || ' — ' || item.prompt, 240), ans, item.entry_kind, null);
     end if;
   end loop;
 end if;
 update public.submissions set journal_posted_at = now(), practice_company = practice
 where assignment_id = target and student_id = auth.uid();
 perform kas_private.audit(practice, 'assignment_journals_submitted', jsonb_build_object('assignment_id', target));
end $function$;

create or replace function public.kas_journal_submit(target uuid, answer_map jsonb)
 returns void language sql set search_path to '' as $function$ select kas_private.submit_journals(target, answer_map) $function$;
revoke all on function kas_private.submit_journals(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.kas_journal_submit(uuid, jsonb) from public, anon, authenticated;
grant execute on function kas_private.submit_journals(uuid, jsonb) to authenticated;
grant execute on function public.kas_journal_submit(uuid, jsonb) to authenticated;

-- 4. Soal "Neraca saldo": hanya dari jurnal murid sendiri, dan neraca saldo tidak pernah ditampilkan di soalnya.
create or replace function kas_private.clean_report(x jsonb)
 returns jsonb language plpgsql immutable set search_path to '' as $function$
declare kind_name text; source_name text; from_date date; to_date date;
begin
 if x is null or jsonb_typeof(x) <> 'object' then return null; end if;
 kind_name := x->>'type'; source_name := x->>'source';
 if kind_name is null or kind_name not in ('trial','worksheet','income','equity','balance') then return null; end if;
 if kind_name = 'trial' and source_name is distinct from 'student' then return null; end if;
 if source_name = 'student' then
   if coalesce(x->>'from','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or coalesce(x->>'to','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return null; end if;
   from_date := (x->>'from')::date; to_date := (x->>'to')::date;
   if from_date > to_date then return null; end if;
   return jsonb_build_object('type', kind_name, 'source', 'student', 'from', from_date::text, 'to', to_date::text,
     'show_trial', kind_name <> 'trial' and coalesce((x->>'show_trial')::boolean, true));
 elsif source_name = 'key' then
   if not kas_private.valid_lines(x->'trial') then return null; end if;
   return jsonb_build_object('type', kind_name, 'source', 'key', 'trial',
     (select jsonb_agg(jsonb_build_object('account_code', btrim(l->>'account_code'), 'debit', l->>'debit', 'credit', l->>'credit'))
      from jsonb_array_elements(x->'trial') l));
 end if;
 return null;
end $function$;

-- Neraca saldo memakai saldo sebelum penyesuaian; laporan lain tetap memakai saldo setelah penyesuaian.
create or replace function kas_private.report_basis(spec jsonb, company uuid, extra jsonb)
 returns table(code text, kind text, normal text, net numeric) language plpgsql stable security definer set search_path to '' as $function$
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
     select w.code c, w.kind kd, w.normal_balance nb,
       w.unadjusted::numeric + case when spec->>'type' = 'trial' then 0 else w.adj_debit::numeric - w.adj_credit::numeric end n
     from public.kas_worksheet(company, (spec->>'to')::date, (spec->>'from')::date) w
   ), x as (
     select l.account_code c, sum(case l.side when 'D' then l.amount else -l.amount end) n
     from jsonb_array_elements(coalesce(extra, '[]'::jsonb)) e cross join lateral kas_private.line_set(e.value) l group by 1
   )
   select w.c, w.kd, coalesce(w.nb, case when w.kd in ('asset','cost_of_sales','expense','other_expense') then 'debit' else 'credit' end),
     w.n + coalesce(x.n, 0)
   from w left join x on x.c = w.c;
 end if;
end $function$;

create or replace function kas_private.report_expected(spec jsonb, company uuid, extra jsonb)
 returns jsonb language plpgsql stable security definer set search_path to '' as $function$
declare income_kinds text[] := array['revenue','cost_of_sales','expense','other_income','other_expense'];
  basis jsonb; profit numeric; capital numeric; drawing numeric; assets numeric; liabilities numeric; ending numeric; rows jsonb;
begin
 select coalesce(jsonb_agg(jsonb_build_object('code', b.code, 'kind', b.kind, 'normal', b.normal, 'net', b.net) order by b.code), '[]'::jsonb)
 into basis from kas_private.report_basis(spec, company, extra) b where b.net <> 0;
 if spec->>'type' = 'trial' then
   select coalesce(jsonb_agg(jsonb_build_object('section', case when (e->>'net')::numeric > 0 then 'tb_d' else 'tb_k' end,
     'account_code', e->>'code', 'amount', abs((e->>'net')::numeric)::text)), '[]'::jsonb)
   into rows from jsonb_array_elements(basis) e;
   return jsonb_build_object('rows', rows, 'totals', jsonb_build_object(
     'total_debit', (select coalesce(sum((e->>'net')::numeric), 0) from jsonb_array_elements(basis) e where (e->>'net')::numeric > 0)::text,
     'total_credit', (select coalesce(-sum((e->>'net')::numeric), 0) from jsonb_array_elements(basis) e where (e->>'net')::numeric < 0)::text));
 end if;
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
end $function$;
