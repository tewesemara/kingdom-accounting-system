-- KAS 036: mata pelajaran diketik sendiri oleh guru untuk tiap kelas (bukan dari daftar kurikulum).
-- Hanya menambah satu kolom (awalnya kosong) dan satu fungsi, lalu menambah daftar mata pelajaran
-- ke isi menu Ruang praktik. Tidak ada data yang dihapus atau diubah.

-- 1. Daftar mata pelajaran per kelas, paling banyak 30.
alter table public.classes add column subjects text[] not null default '{}'
  check (coalesce(array_length(subjects, 1), 0) <= 30);

-- 2. Simpan daftar mata pelajaran kelas: guru kelas, admin sekolahnya, atau owner KAS.
--    Spasi di awal/akhir dibuang, baris kosong dan nama ganda diabaikan, tiap nama 1-80 huruf.
create function kas_private.set_class_subjects(classroom uuid, names text[]) returns void
language plpgsql security definer set search_path='' as $$
declare clean text[];
begin
 if not (kas_private.can_class(classroom, true) or coalesce(kas_private.admin_level() = 'super_admin', false)) then raise exception 'not_allowed'; end if;
 select coalesce(array_agg(n order by first_at), '{}') into clean from (
   select btrim(x) as n, min(i) as first_at from unnest(coalesce(names, '{}')) with ordinality as u(x, i)
   where btrim(coalesce(x, '')) <> '' group by btrim(x)) d;
 if exists (select 1 from unnest(clean) n where length(n) > 80) or coalesce(array_length(clean, 1), 0) > 30 then
   raise exception 'invalid_input';
 end if;
 update public.classes set subjects = clean where id = classroom;
end $$;

create function public.kas_class_subjects(classroom uuid, names text[])
returns void language sql set search_path='' as $$ select kas_private.set_class_subjects(classroom, names) $$;

revoke all on function kas_private.set_class_subjects(uuid, text[]) from public, anon, authenticated;
revoke all on function public.kas_class_subjects(uuid, text[]) from public, anon, authenticated;
grant execute on function kas_private.set_class_subjects(uuid, text[]) to authenticated;
grant execute on function public.kas_class_subjects(uuid, text[]) to authenticated;

-- 3. Menu Ruang praktik ikut membawa daftar mata pelajaran tiap kelas (sama seperti kas_034, ditambah 'subjects').
create or replace function kas_private.practice_tree() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid := auth.uid(); everything boolean; result jsonb;
begin
 if me is null then raise exception 'not_allowed'; end if;
 everything := coalesce(kas_private.admin_level() = 'super_admin', false);
 with rooms as (
   select c.id, c.name, c.grade, c.academic_year, c.school_id, c.subjects, (everything or me in (c.teacher_id, o.owner_id)) as staff
   from public.classes c join public.schools s on s.id = c.school_id join public.organizations o on o.id = s.organization_id
   where everything or me in (c.teacher_id, o.owner_id)
      or exists (select 1 from public.students t where t.class_id = c.id and t.user_id = me)
 )
 select jsonb_build_object(
   'schools', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name)
      from public.schools s where s.id in (select school_id from rooms)), '[]'::jsonb),
   'classes', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'school_id', r.school_id, 'name', r.name,
      'grade', r.grade, 'academic_year', r.academic_year, 'staff', r.staff, 'subjects', to_jsonb(r.subjects)) order by r.name) from rooms r), '[]'::jsonb),
   'assignments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'class_id', a.class_id, 'title', a.title,
      'mode', a.mode, 'status', a.status, 'subject', a.subject, 'material_id', a.material_id, 'due_at', a.due_at) order by a.created_at)
      from public.assignments a join rooms r on r.id = a.class_id where r.staff or a.status in ('published', 'closed')), '[]'::jsonb),
   'books', coalesce((select jsonb_agg(jsonb_build_object('id', co.id, 'name', co.name, 'organization_id', co.organization_id,
      'template', co.template, 'class_id', co.practice_class,
      'student_id', co.practice_student, 'material_id', co.practice_material) order by co.name)
      from public.companies co join rooms r on r.id = co.practice_class where r.staff or co.practice_student = me), '[]'::jsonb),
   'students', coalesce((select jsonb_agg(jsonb_build_object('class_id', st.class_id, 'user_id', st.user_id, 'name', p.display_name)
      order by p.display_name)
      from public.students st join rooms r on r.id = st.class_id join public.profiles p on p.id = st.user_id
      where r.staff or st.user_id = me), '[]'::jsonb)
 ) into result;
 return result;
end $$;
