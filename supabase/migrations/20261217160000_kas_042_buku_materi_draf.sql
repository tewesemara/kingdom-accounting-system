-- Buku latihan untuk materi yang baru dipakai tugas berstatus draf disembunyikan dari murid.
-- Materi dari naskah (mis. paket UKK) langsung membuat buku untuk setiap murid, lengkap dengan akun dan saldo awal naskah.
-- Selama semua tugas yang memakai materi itu masih draf, murid tidak bisa melihat atau membuka bukunya.
-- Guru, admin sekolah dan owner tetap bisa. Begitu salah satu tugasnya diterbitkan, buku itu muncul untuk murid.
-- Materi yang tidak dipakai tugas apa pun tetap terlihat seperti biasa.

create function kas_private.practice_hidden(target uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (
   select 1 from public.companies c
   where c.id = target and c.practice_material is not null
     and exists (select 1 from public.assignments a where a.material_id = c.practice_material and a.status = 'draft')
     and not exists (select 1 from public.assignments a where a.material_id = c.practice_material and a.status <> 'draft'))
$$;
revoke all on function kas_private.practice_hidden(uuid) from public, anon, authenticated;

create or replace function kas_private.can_company(target uuid, capability text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists (
   select 1 from public.company_members m join public.role_permissions p on p.role_id=m.role_id
   where m.company_id=target and m.user_id=(select auth.uid()) and p.permission=capability
     and (m.role_id <> 'student' or not kas_private.practice_hidden(target))
 ) or (capability = 'read' and coalesce((select kas_private.admin_level()) = 'super_admin', false)
   and exists (select 1 from public.companies c where c.id = target and c.practice_class is not null))
$$;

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
      from public.companies co join rooms r on r.id = co.practice_class
      where r.staff or (co.practice_student = me and not kas_private.practice_hidden(co.id))), '[]'::jsonb),
   'students', coalesce((select jsonb_agg(jsonb_build_object('class_id', st.class_id, 'user_id', st.user_id, 'name', p.display_name)
      order by p.display_name)
      from public.students st join rooms r on r.id = st.class_id join public.profiles p on p.id = st.user_id
      where r.staff or st.user_id = me), '[]'::jsonb)
 ) into result;
 return result;
end $$;
