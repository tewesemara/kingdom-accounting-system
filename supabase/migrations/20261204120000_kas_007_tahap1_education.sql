-- KAS 007: Tahap 1 blueprint KAS Education.
-- 1. Pendaftaran baru default ke Education (Business tidak lagi ditawarkan).
-- 2. Elemen Capaian Pembelajaran (CP) AKL, label elemen per soal, dan laporan capaian.
-- 3. Tingkat dan tahun ajaran kelas; pendaftaran banyak siswa sekaligus dari daftar email.

-- 1. Profil baru default Education ---------------------------------------------------
create or replace function kas_private.update_profile() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.profiles(id,display_name,edition) values (
   new.id, left(coalesce(nullif(btrim(new.raw_user_meta_data->>'display_name'),''),'KAS'),120),
   case when new.raw_user_meta_data->>'edition'='business' then 'business' else 'education' end
 );
 return new;
end $$;

-- 2. Elemen CP --------------------------------------------------------------------------
-- Sumber: CP Akuntansi fase F dan Dasar-dasar AKL fase E (Keputusan Kepala BSKAP 046/H/KR/2025).
-- Nama elemen fase E perlu dicocokkan dengan dokumen resmi; tabel dapat diperbarui lewat migrasi.
create table public.cp_elements (
  code text primary key check (code ~ '^[EF][0-9]{1,2}$'),
  phase text not null check (phase in ('E','F')),
  name text not null check (length(btrim(name)) between 1 and 200),
  sort integer not null
);
insert into public.cp_elements values
 ('E1','E','Proses bisnis dan tahapan proses akuntansi',1),
 ('E2','E','Perkembangan teknologi dan aplikasi komputer akuntansi',2),
 ('E3','E','Profil entrepreneur, peluang usaha, dan profesi bidang AKL',3),
 ('E4','E','Lingkup kerja bidang Akuntansi dan Keuangan Lembaga',4),
 ('F1','F','Ekonomi bisnis dan administrasi umum',11),
 ('F2','F','Akuntansi perusahaan jasa, dagang, dan manufaktur',12),
 ('F3','F','Akuntansi lembaga/instansi pemerintah',13),
 ('F4','F','Akuntansi keuangan',14),
 ('F5','F','Komputer akuntansi',15),
 ('F6','F','Perpajakan',16);
alter table public.cp_elements enable row level security;
revoke all on public.cp_elements from public, anon, authenticated;
grant select on public.cp_elements to authenticated;
create policy cp_read on public.cp_elements for select to authenticated using (true);

alter table public.assignment_items add column cp_element text references public.cp_elements;

create or replace function kas_private.save_assignment(target uuid, classroom uuid, assignment_title text, body text,
  due timestamptz, final_check numeric, items jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare current_status text; current_class uuid; x jsonb; n integer; kind_name text; has_case boolean := false; element text;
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
   if jsonb_typeof(x) <> 'object' or kind_name not in ('case','choice','short')
      or length(btrim(coalesce(x->>'prompt',''))) not between 1 and 2000
      or coalesce(x->>'points','') !~ '^[0-9]{1,4}([.][0-9]{1,2})?$' or (x->>'points')::numeric <= 0
      or (element is not null and not exists (select 1 from public.cp_elements where code = element)) then
     raise exception 'invalid_item' using detail = n::text;
   end if;
   if kind_name = 'case' then
     if coalesce(x->>'tx_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or not kas_private.valid_lines(x->'answer'->'lines') then raise exception 'invalid_item' using detail = n::text; end if;
     has_case := true;
     insert into public.assignment_items(assignment_id,item_no,kind,prompt,tx_date,options,points,cp_element)
     values (target, n, 'case', btrim(x->>'prompt'), (x->>'tx_date')::date, null, (x->>'points')::numeric, element);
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

-- Capaian per elemen: poin diperoleh / poin maksimum dari soal berlabel pada tugas yang sudah dikumpulkan.
-- Guru/admin sekolah melihat semua siswa kelas; siswa hanya dirinya sendiri.
create function kas_private.cp_report(classroom uuid)
returns table(student_id uuid, display_name text, cp_element text, earned numeric, possible numeric, percent numeric, items bigint)
language plpgsql stable security definer set search_path='' as $$
declare teacher boolean := kas_private.can_class(classroom, true);
begin
 if not teacher and not exists (select 1 from public.students where class_id = classroom and user_id = auth.uid()) then
   raise exception 'not_allowed';
 end if;
 return query
 select st.user_id, p.display_name, i.cp_element, sum(si.earned), sum(si.possible),
   round(sum(si.earned) * 100 / nullif(sum(si.possible), 0), 1), count(*)
 from public.students st
 join public.profiles p on p.id = st.user_id
 join public.assignments a on a.class_id = st.class_id
 join public.submissions s on s.assignment_id = a.id and s.student_id = st.user_id and s.status = 'submitted'
 join public.submission_items si on si.assignment_id = s.assignment_id and si.student_id = s.student_id
 join public.assignment_items i on i.assignment_id = si.assignment_id and i.item_no = si.item_no
 where st.class_id = classroom and i.cp_element is not null and (teacher or st.user_id = auth.uid())
 group by st.user_id, p.display_name, i.cp_element
 order by p.display_name, i.cp_element;
end $$;

-- 3. Tingkat dan tahun ajaran kelas ----------------------------------------------------------
alter table public.classes
  add column grade text check (grade in ('X','XI','XII')),
  add column academic_year text check (academic_year ~ '^[0-9]{4}/[0-9]{4}$'
    and split_part(academic_year,'/',2)::integer = split_part(academic_year,'/',1)::integer + 1);

create function kas_private.set_class_details(classroom uuid, class_grade text, year_label text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_class(classroom, true) then raise exception 'not_allowed'; end if;
 if (class_grade is not null and class_grade not in ('X','XI','XII'))
    or (year_label is not null and (year_label !~ '^[0-9]{4}/[0-9]{4}$'
        or split_part(year_label,'/',2)::integer <> split_part(year_label,'/',1)::integer + 1)) then
   raise exception 'invalid_input';
 end if;
 update public.classes set grade = class_grade, academic_year = year_label where id = classroom;
end $$;

-- Daftarkan banyak siswa terdaftar sekaligus (berdasarkan email); tiap siswa dibuatkan perusahaan latihan.
create function kas_private.enroll_many(classroom uuid, emails text[], account_template text, fiscal_year integer)
returns table(email text, status text, user_id uuid)
language plpgsql security definer set search_path='' as $$
declare address text; member uuid; person text;
begin
 if not kas_private.can_class(classroom, true) then raise exception 'not_allowed'; end if;
 if emails is null or cardinality(emails) not between 1 and 200 then raise exception 'invalid_input'; end if;
 foreach address in array emails loop
   address := lower(btrim(address));
   if address = '' then continue; end if;
   member := null; person := null;
   select u.id, p.display_name into member, person from auth.users u join public.profiles p on p.id = u.id
   where lower(u.email) = address;
   if member is null then
     email := address; status := 'not_found'; user_id := null; return next; continue;
   end if;
   if exists (select 1 from public.students s where s.class_id = classroom and s.user_id = member) then
     email := address; status := 'already'; user_id := member; return next; continue;
   end if;
   begin
     perform kas_private.enroll(classroom, member, left('Latihan ' || person, 120), account_template, fiscal_year);
     email := address; status := 'enrolled'; user_id := member; return next;
   exception when others then
     email := address; status := case when sqlerrm = 'invalid_student' then 'invalid_student' else 'error' end;
     user_id := member; return next;
   end;
 end loop;
end $$;

-- 4. RPC publik dan hak eksekusi -------------------------------------------------------------
create function public.kas_cp_report(classroom uuid)
returns table(student_id uuid, display_name text, cp_element text, earned numeric, possible numeric, percent numeric, items bigint)
language sql stable set search_path='' as $$ select * from kas_private.cp_report(classroom) $$;
create function public.kas_class_details(classroom uuid, class_grade text, year_label text)
returns void language sql set search_path='' as $$ select kas_private.set_class_details(classroom, class_grade, year_label) $$;
create function public.kas_enroll_many(classroom uuid, emails text[], account_template text, fiscal_year integer)
returns table(email text, status text, user_id uuid)
language sql set search_path='' as $$ select * from kas_private.enroll_many(classroom, emails, account_template, fiscal_year) $$;

do $$
declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_catalog.pg_proc p
   where (p.pronamespace='kas_private'::regnamespace and p.proname in ('cp_report','set_class_details','enroll_many','update_profile'))
      or (p.pronamespace='public'::regnamespace and p.proname in ('kas_cp_report','kas_class_details','kas_enroll_many'))
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
end $$;
grant execute on function kas_private.cp_report(uuid), kas_private.set_class_details(uuid,text,text),
  kas_private.enroll_many(uuid,text[],text,integer) to authenticated;
grant execute on function public.kas_cp_report(uuid), public.kas_class_details(uuid,text,text),
  public.kas_enroll_many(uuid,text[],text,integer) to authenticated;
