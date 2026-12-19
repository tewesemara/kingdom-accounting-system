-- KAS 049: kunci jawaban terbuka untuk murid segera setelah ia mengumpulkan tugas (bahan belajar), tidak perlu menunggu guru
-- menutup tugas. Pilihan per tugas (assignments.key_after_submit, bawaan mati). Kunci hanya terkirim bila
-- guru menyalakannya (permintaan Tewe: jangan otomatis agar tidak dipakai teman yang belum mengerjakan). Ujian berwaktu tidak terpengaruh: kunci ujian tetap terbuka setelah ujian ditutup.
-- Hanya menambah satu kolom, satu fungsi pembantu, satu RPC, dan mengganti kebijakan baca kunci + kas_private.report_key.

alter table public.assignments add column key_after_submit boolean not null default false;

-- Murid (pemanggil) boleh melihat kunci tugas ini?
create function kas_private.key_open(target uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (select 1 from public.assignments a where a.id = target and (a.status = 'closed'
   or ((a.mode = 'practice' or (a.mode = 'task' and a.key_after_submit)) and exists (
     select 1 from public.submissions s where s.assignment_id = a.id and s.student_id = (select auth.uid()) and s.status = 'submitted'))))
$$;
revoke all on function kas_private.key_open(uuid) from public, anon;
grant execute on function kas_private.key_open(uuid) to authenticated;

drop policy assignment_key_read on public.assignment_keys;
create policy assignment_key_read on public.assignment_keys for select to authenticated
  using (kas_private.can_assignment(assignment_id, true)
     or (kas_private.can_assignment(assignment_id, false) and kas_private.key_open(assignment_id)));

CREATE OR REPLACE FUNCTION kas_private.report_key(target uuid, item integer, student uuid) returns jsonb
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
   if state is distinct from 'submitted' or not kas_private.key_open(target) then raise exception 'not_allowed'; end if;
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

-- Guru: nyalakan/matikan kunci setelah murid mengumpulkan (kapan saja, juga setelah terbit).
create function public.kas_assignment_key_after(target uuid, enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
declare cls uuid;
begin
 select class_id into cls from public.assignments where id = target for update;
 if not found or not kas_private.can_class(cls, true) then raise exception 'not_allowed'; end if;
 if enabled is null then raise exception 'invalid_input'; end if;
 update public.assignments set key_after_submit = enabled, updated_at = now() where id = target;
end $$;
revoke all on function public.kas_assignment_key_after(uuid,boolean) from public, anon;
grant execute on function public.kas_assignment_key_after(uuid,boolean) to authenticated;
