-- KAS 047: soal Mode Transaksi (bukti). Hanya menambah: satu kolom baru (kosong), dua fungsi baru, dan empat fungsi yang diganti
-- isinya (create or replace). Tidak ada data lama yang diubah atau dihapus.
-- Soal bukti = soal 'case' yang membawa document (nota/faktur yang dibaca murid). Murid tidak mengetik jurnal: ia menginput bukti
-- di Mode Transaksi, lalu jurnal dari bukti yang ia simpan dinilai terhadap kunci (akun, sisi, nominal), sama seperti soal jurnal.

-- 1. Isi nota pada soal (hanya untuk ditampilkan; kunci tetap di assignment_keys).
alter table public.assignment_items add column document jsonb
  check (document is null or (jsonb_typeof(document) = 'object' and length(document::text) <= 12000));

create function kas_private.clean_document(x jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
begin
 if x is null or jsonb_typeof(x) <> 'object' then return null; end if;
 if coalesce(x->>'kind','') not in ('sales_invoice','purchase_invoice','customer_receipt','supplier_payment','cash_in','cash_out')
    or length(btrim(coalesce(x->>'number',''))) not between 1 and 40
    or (x ? 'lines' and jsonb_typeof(x->'lines') <> 'array')
    or length(x::text) > 12000 then return null; end if;
 return x;
end $$;

-- 2. Simpan tugas: soal 'case' boleh membawa "document".
CREATE OR REPLACE FUNCTION kas_private.save_assignment(target uuid, classroom uuid, assignment_title text, body text, due timestamp with time zone, final_check numeric, items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare current_status text; current_class uuid; x jsonb; n integer; kind_name text; has_case boolean := false; element text; posting text; picture text; spec jsonb; nota jsonb;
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
     nota := null;
     if x ? 'document' and jsonb_typeof(x->'document') <> 'null' then
       nota := kas_private.clean_document(x->'document');
       if nota is null then raise exception 'invalid_item' using detail = n::text; end if;
     end if;
     if coalesce(x->>'tx_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or not kas_private.valid_lines(x->'answer'->'lines') then raise exception 'invalid_item' using detail = n::text; end if;
     has_case := true;
     insert into public.assignment_items(assignment_id,item_no,kind,prompt,tx_date,options,points,cp_element,entry_kind,document)
     values (target, n, 'case', btrim(x->>'prompt'), (x->>'tx_date')::date, null, (x->>'points')::numeric, element, posting, nota);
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

-- 3. Jawaban soal bukti diambil dari bukti yang murid simpan di perusahaan latihannya:
--    bukti yang ia pilih di soal ({"document_id": ...}), atau bila tidak memilih, bukti dengan jenis dan nomor yang sama dengan nota.
--    Satu bukti hanya dipakai untuk satu soal. Jurnal bukti digabung per akun dan sisi, lalu disimpan sebagai jawaban soal itu.
create function kas_private.document_answers(target uuid, student uuid, practice uuid) returns void
language plpgsql security definer set search_path='' as $$
declare item record; amap jsonb; picked text; doc_id uuid; doc_number text; doc_entry uuid; lines jsonb; used uuid[] := '{}';
begin
 select s.answers into amap from public.submissions s where s.assignment_id = target and s.student_id = student for update;
 if not found then return; end if;
 for item in select i.item_no, i.document from public.assignment_items i
   where i.assignment_id = target and i.kind = 'case' and i.document is not null order by i.item_no loop
   picked := amap -> item.item_no::text ->> 'document_id';
   doc_id := null;
   if picked ~ '^[0-9a-fA-F-]{36}$' then
     select d.id, d.number, d.entry_id into doc_id, doc_number, doc_entry from public.source_documents d
     where d.company_id = practice and d.id = picked::uuid and d.status = 'posted' and d.entry_id is not null and not (d.id = any(used));
   end if;
   if doc_id is null then
     select d.id, d.number, d.entry_id into doc_id, doc_number, doc_entry from public.source_documents d
     where d.company_id = practice and d.status = 'posted' and d.entry_id is not null and not (d.id = any(used))
       and d.kind = item.document->>'kind' and lower(btrim(d.number)) = lower(btrim(item.document->>'number'))
     order by d.created_at limit 1;
   end if;
   if doc_id is null then
     amap := amap - item.item_no::text;
     continue;
   end if;
   used := used || doc_id;
   select coalesce(jsonb_agg(jsonb_build_object('account_code', g.account_code, 'debit', g.debit::text, 'credit', g.credit::text) order by g.first), '[]'::jsonb)
   into lines from (
     select l.account_code, sum(l.debit) debit, sum(l.credit) credit, min(l.line_no) first
     from public.journal_lines l where l.company_id = practice and l.entry_id = doc_entry
     group by l.account_code, l.debit > 0
   ) g;
   amap := amap || jsonb_build_object(item.item_no::text, jsonb_build_object('document_id', doc_id, 'number', doc_number, 'lines', lines));
 end loop;
 update public.submissions set answers = amap where assignment_id = target and student_id = student;
end $$;
revoke all on function kas_private.document_answers(uuid,uuid,uuid), kas_private.clean_document(jsonb) from public, anon, authenticated;

-- 4. Pengumpulan akhir: jawaban soal bukti diambil dulu dari bukti murid; soal bukti tidak diposting lagi (buktinya sudah berjurnal).
CREATE OR REPLACE FUNCTION kas_private.finalize(target uuid, student uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare item record; room uuid; title_text text; practice uuid; answer_map jsonb; ans jsonb; assignment_mode text; material uuid; posted timestamptz;
begin
 select a.class_id, a.title, a.mode, a.material_id, s.journal_posted_at into room, title_text, assignment_mode, material, posted
 from public.assignments a join public.submissions s on s.assignment_id = a.id and s.student_id = student
 where a.id = target and s.status = 'draft' for update of s;
 if not found then raise exception 'not_submitted'; end if;
 select id into practice from public.companies
 where practice_class = room and practice_student = student and practice_material is not distinct from material;
 if practice is null then raise exception 'missing_practice'; end if;
 -- Setelah tahap 1, jawaban soal bukti sudah terkunci; selain itu diambil sekarang.
 if posted is null then perform kas_private.document_answers(target, student, practice); end if;
 select answers into answer_map from public.submissions where assignment_id = target and student_id = student;
 if assignment_mode <> 'practice' then
   for item in select item_no, tx_date, prompt, entry_kind from public.assignment_items where assignment_id = target and kind = 'case' and document is null order by item_no loop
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
end $function$;

-- 5. Tahap 1 tugas dua tahap: soal bukti dikunci (jawaban diambil dari bukti), soal jurnal diposting seperti biasa.
CREATE OR REPLACE FUNCTION kas_private.submit_journals(target uuid, answer_map jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare item record; ans jsonb; room uuid; title_text text; assignment_mode text; material uuid; practice uuid; stored jsonb; posted timestamptz;
begin
 if not exists (select 1 from public.assignment_items where assignment_id = target and kind = 'case')
    or not exists (select 1 from public.assignment_items where assignment_id = target and kind = 'report') then
   raise exception 'not_allowed';
 end if;
 perform kas_private.save_answers(target, answer_map);
 select a.class_id, a.title, a.mode, a.material_id, s.journal_posted_at
   into room, title_text, assignment_mode, material, posted
 from public.assignments a join public.submissions s on s.assignment_id = a.id and s.student_id = auth.uid()
 where a.id = target and s.status = 'draft' for update of s;
 if not found then raise exception 'not_allowed'; end if;
 if posted is not null then return; end if;
 select id into practice from public.companies
 where practice_class = room and practice_student = auth.uid() and practice_material is not distinct from material;
 if practice is null then raise exception 'missing_practice'; end if;
 perform kas_private.document_answers(target, auth.uid(), practice);
 select answers into stored from public.submissions where assignment_id = target and student_id = auth.uid();
 for item in select item_no from public.assignment_items where assignment_id = target and kind = 'case' and document is null order by item_no loop
   ans := stored -> item.item_no::text -> 'lines';
   if ans is not null and jsonb_typeof(ans) = 'array' and jsonb_array_length(ans) > 0 and not kas_private.valid_lines(ans) then
     raise exception 'invalid_answer' using detail = item.item_no::text;
   end if;
 end loop;
 if assignment_mode <> 'practice' then
   for item in select item_no, tx_date, prompt, entry_kind from public.assignment_items where assignment_id = target and kind = 'case' and document is null order by item_no loop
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

-- 6. Penilaian: pada latihan mandiri, jurnal soal bukti tidak ditambahkan lagi ke dasar laporan (buktinya sudah diposting).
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
     -- Soal bukti tidak ikut: buktinya sudah berjurnal di buku murid (kas_047).
     extra := case when assignment_mode = 'practice' then (
       select coalesce(jsonb_agg(answers -> i.item_no::text -> 'lines'), '[]'::jsonb) from public.assignment_items i
       where i.assignment_id = target and i.kind = 'case' and i.document is null and kas_private.valid_lines(answers -> i.item_no::text -> 'lines')) end;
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
