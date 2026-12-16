-- KAS 034: menu Ruang praktik per sekolah, kelas, mata pelajaran dan tugas.
-- Hanya menambah: kolom mata pelajaran pada tugas, akses lihat owner ke buku murid, dan dua fungsi baca.
-- Tidak ada data yang dihapus atau diubah.

-- 1. Mata pelajaran pada tugas. Kosong = "Belum ada mata pelajaran".
alter table public.assignments add column subject text
  check (subject is null or length(btrim(subject)) between 1 and 80);

-- Guru kelas (atau admin sekolahnya) memilih mata pelajaran tugas. Boleh diubah kapan saja, juga untuk tugas lama.
create function kas_private.set_assignment_subject(target uuid, subject_name text) returns void
language plpgsql security definer set search_path='' as $$
declare current_class uuid; clean text := nullif(btrim(coalesce(subject_name, '')), '');
begin
 select class_id into current_class from public.assignments where id = target for update;
 if not found or not kas_private.can_class(current_class, true) then raise exception 'not_allowed'; end if;
 if clean is not null and length(clean) > 80 then raise exception 'invalid_input'; end if;
 update public.assignments set subject = clean, updated_at = now() where id = target;
end $$;

-- 2. Owner (super admin) boleh MELIHAT semua buku latihan murid. Menulis tetap hanya untuk anggota perusahaan.
create or replace function kas_private.can_company(target uuid, capability text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (
   select 1 from public.company_members m join public.role_permissions p on p.role_id=m.role_id
   where m.company_id=target and m.user_id=(select auth.uid()) and p.permission=capability
 ) or (capability = 'read' and coalesce((select kas_private.admin_level()) = 'super_admin', false)
   and exists (select 1 from public.companies c where c.id = target and c.practice_class is not null))
$$;

-- 3. Isi menu Ruang praktik sesuai peran:
--    owner semua sekolah; admin sekolah sekolahnya sendiri; guru kelas yang diajarnya;
--    murid kelasnya sendiri, tugas yang sudah terbit, dan bukunya sendiri.
create function kas_private.practice_tree() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid := auth.uid(); everything boolean; result jsonb;
begin
 if me is null then raise exception 'not_allowed'; end if;
 everything := coalesce(kas_private.admin_level() = 'super_admin', false);
 with rooms as (
   select c.id, c.name, c.grade, c.academic_year, c.school_id, (everything or me in (c.teacher_id, o.owner_id)) as staff
   from public.classes c join public.schools s on s.id = c.school_id join public.organizations o on o.id = s.organization_id
   where everything or me in (c.teacher_id, o.owner_id)
      or exists (select 1 from public.students t where t.class_id = c.id and t.user_id = me)
 )
 select jsonb_build_object(
   'schools', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name)
      from public.schools s where s.id in (select school_id from rooms)), '[]'::jsonb),
   'classes', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'school_id', r.school_id, 'name', r.name,
      'grade', r.grade, 'academic_year', r.academic_year, 'staff', r.staff) order by r.name) from rooms r), '[]'::jsonb),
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

-- 4. Status pengumpulan satu tugas per murid (untuk owner, admin sekolah dan guru kelas itu).
create function kas_private.practice_task(target uuid)
returns table(student_id uuid, display_name text, status text, final_grade numeric, submitted_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
 if not (coalesce(kas_private.admin_level() = 'super_admin', false) or kas_private.can_assignment(target, true)) then
   raise exception 'not_allowed';
 end if;
 return query
 select st.user_id, p.display_name, coalesce(s.status, 'not_started'),
   case when s.status = 'submitted' then coalesce(s.teacher_grade,
     case when s.max_score > 0 then round(s.auto_score * 100 / s.max_score, 2) end) end,
   s.submitted_at
 from public.assignments a join public.students st on st.class_id = a.class_id
 join public.profiles p on p.id = st.user_id
 left join public.submissions s on s.assignment_id = a.id and s.student_id = st.user_id
 where a.id = target order by p.display_name;
end $$;

create function public.kas_assignment_subject(target uuid, subject_name text) returns void
language sql set search_path='' as $$ select kas_private.set_assignment_subject(target, subject_name) $$;
create function public.kas_practice_tree() returns jsonb
language sql stable set search_path='' as $$ select kas_private.practice_tree() $$;
create function public.kas_practice_task(target uuid)
returns table(student_id uuid, display_name text, status text, final_grade numeric, submitted_at timestamptz)
language sql stable set search_path='' as $$ select * from kas_private.practice_task(target) $$;

do $$
declare f regprocedure;
begin
 foreach f in array array['kas_private.set_assignment_subject(uuid,text)', 'kas_private.practice_tree()',
   'kas_private.practice_task(uuid)', 'public.kas_assignment_subject(uuid,text)', 'public.kas_practice_tree()',
   'public.kas_practice_task(uuid)']::regprocedure[]
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
   execute format('grant execute on function %s to authenticated', f);
 end loop;
end $$;
