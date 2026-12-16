-- KAS 032: Konsol Owner > Daftar sekolah. Hanya membaca (tidak mengubah data):
-- setiap sekolah beserta admin sekolahnya, guru-gurunya, jumlah kelas dan murid, dan status login tiap akun,
-- supaya owner bisa menonaktifkan atau menghapus admin sekolah/guru langsung dari daftar ini.
create function kas_private.admin_schools()
returns table(school_id uuid, school_name text, join_code text, admin_id uuid, admin_name text, admin_email text,
  admin_blocked boolean, held_by_owner boolean, invite_email text, classes integer, students integer, teachers jsonb)
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 return query
 select s.id, s.name, s.join_code, o.owner_id, p.display_name, u.email::text,
   coalesce(u.banned_until > now(), false),
   exists (select 1 from kas_private.platform_admins a where a.user_id = o.owner_id),
   i.email,
   (select count(*)::int from public.classes c where c.school_id = s.id),
   (select count(distinct st.user_id)::int from public.students st join public.classes c on c.id = st.class_id where c.school_id = s.id),
   coalesce((select jsonb_agg(jsonb_build_object(
       'user_id', g.user_id, 'name', gp.display_name, 'email', gu.email,
       'status', g.status, 'blocked', coalesce(gu.banned_until > now(), false),
       'classes', (select count(*) from public.classes c where c.school_id = s.id and c.teacher_id = g.user_id))
     order by g.status desc, gp.display_name)
     from (select t.user_id, t.status from public.school_teachers t where t.school_id = s.id
           union
           select c.teacher_id, 'approved' from public.classes c where c.school_id = s.id and c.teacher_id <> o.owner_id
             and not exists (select 1 from public.school_teachers t where t.school_id = s.id and t.user_id = c.teacher_id)) g
     join public.profiles gp on gp.id = g.user_id
     left join auth.users gu on gu.id = g.user_id
     where g.user_id <> o.owner_id), '[]'::jsonb)
 from public.schools s
 join public.organizations o on o.id = s.organization_id
 left join public.profiles p on p.id = o.owner_id
 left join auth.users u on u.id = o.owner_id
 left join public.school_admin_invites i on i.school_id = s.id
 order by s.name;
end $$;

create function public.kas_admin_schools()
returns table(school_id uuid, school_name text, join_code text, admin_id uuid, admin_name text, admin_email text,
  admin_blocked boolean, held_by_owner boolean, invite_email text, classes integer, students integer, teachers jsonb)
language sql set search_path='' as $$ select * from kas_private.admin_schools() $$;

revoke all on function kas_private.admin_schools() from public, anon, authenticated;
revoke all on function public.kas_admin_schools() from public, anon, authenticated;
grant execute on function kas_private.admin_schools(), public.kas_admin_schools() to authenticated;

-- Susunan hak akses (keputusan Tewe, 16 Des 2026):
-- 1. Owner/admin KAS: melihat semua sekolah, admin sekolah, guru, kelas, dan murid; bisa menonaktifkan dan menghapus semuanya.
-- 2. Admin sekolah: hanya sekolahnya sendiri, guru dan muridnya; bisa menonaktifkan dan menghapus guru dan murid sekolahnya.
-- 3. Guru: hanya kelas dan murid yang diajarnya; tanpa tombol nonaktifkan/hapus orang.
-- 4. Murid: hanya melihat teman sekelasnya (denah, sudah ada di kas_030).

-- Rincian satu sekolah: guru dan kelas beserta muridnya. Untuk owner/admin KAS dan admin (pemilik) sekolah itu saja.
create function kas_private.school_people(school uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare head uuid; result jsonb;
begin
 if auth.uid() is null or not (kas_private.is_admin() or kas_private.owns_school(school)) then raise exception 'not_allowed'; end if;
 select o.owner_id into head from public.schools s join public.organizations o on o.id = s.organization_id where s.id = school;
 if head is null then raise exception 'not_found'; end if;
 select jsonb_build_object(
   'teachers', coalesce((select jsonb_agg(jsonb_build_object(
       'user_id', g.user_id, 'name', gp.display_name, 'email', gu.email, 'status', g.status,
       'blocked', coalesce(gu.banned_until > now(), false),
       'classes', (select count(*) from public.classes c where c.school_id = school and c.teacher_id = g.user_id))
     order by g.status desc, gp.display_name)
     from (select t.user_id, t.status from public.school_teachers t where t.school_id = school
           union
           select c.teacher_id, 'approved' from public.classes c where c.school_id = school and c.teacher_id <> head
             and not exists (select 1 from public.school_teachers t where t.school_id = school and t.user_id = c.teacher_id)) g
     join public.profiles gp on gp.id = g.user_id left join auth.users gu on gu.id = g.user_id
     where g.user_id <> head), '[]'::jsonb),
   'classes', coalesce((select jsonb_agg(jsonb_build_object(
       'class_id', c.id, 'name', c.name, 'grade', c.grade, 'academic_year', c.academic_year,
       'teacher_id', c.teacher_id, 'teacher_name', tp.display_name,
       'students', coalesce((select jsonb_agg(jsonb_build_object(
           'user_id', st.user_id, 'name', sp.display_name, 'email', su.email, 'nis', sp.student_number,
           'blocked', coalesce(su.banned_until > now(), false)) order by sp.display_name)
         from public.students st join public.profiles sp on sp.id = st.user_id left join auth.users su on su.id = st.user_id
         where st.class_id = c.id), '[]'::jsonb))
     order by c.name)
     from public.classes c left join public.profiles tp on tp.id = c.teacher_id where c.school_id = school), '[]'::jsonb)
 ) into result;
 return result;
end $$;

-- Apakah pemanggil boleh menonaktifkan/menghapus akun ini?
-- Owner/admin KAS: aturan admin_can_manage. Admin sekolah: hanya guru dan murid di sekolahnya sendiri,
-- bukan admin sekolah lain, bukan admin KAS, bukan dirinya sendiri.
create function kas_private.can_manage_person(target uuid) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare me uuid := auth.uid();
begin
 if me is null or target is null or target = me then return false; end if;
 if kas_private.is_admin() then return kas_private.admin_can_manage(target); end if;
 if exists (select 1 from kas_private.platform_admins where user_id = target)
    or exists (select 1 from auth.users u join kas_private.platform_owner_emails o on o.email = lower(u.email) where u.id = target)
    or exists (select 1 from public.profiles where id = target and account_role = 'school_admin') then return false; end if;
 return exists (select 1 from public.school_teachers t where t.user_id = target and kas_private.owns_school(t.school_id))
   or exists (select 1 from public.classes c where c.teacher_id = target and kas_private.owns_school(c.school_id))
   or exists (select 1 from public.students st join public.classes c on c.id = st.class_id where st.user_id = target and kas_private.owns_school(c.school_id));
end $$;

-- Nonaktifkan / aktifkan login guru atau murid (owner, admin KAS, atau admin sekolahnya).
create function kas_private.person_block(target uuid, blocked boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_manage_person(target) then raise exception 'not_allowed'; end if;
 update auth.users set banned_until = case when blocked then timestamptz '2999-12-31 00:00:00+00' else null end where id = target;
 if not found then raise exception 'user_not_found'; end if;
 perform kas_private.admin_log(case when blocked then 'user_blocked' else 'user_unblocked' end, target, null);
end $$;

-- Keluarkan guru dari satu sekolah. Kelas yang diajarnya di sekolah itu pindah ke admin sekolah; murid, tugas, dan nilai tetap.
-- Akun guru tetap ada (bisa bergabung ke sekolah lain).
create function kas_private.school_remove_teacher(school uuid, target uuid) returns void
language plpgsql security definer set search_path='' as $$
declare head uuid; room record;
begin
 if auth.uid() is null or not (kas_private.is_admin() or kas_private.owns_school(school)) then raise exception 'not_allowed'; end if;
 select o.owner_id into head from public.schools s join public.organizations o on o.id = s.organization_id where s.id = school;
 if head is null then raise exception 'not_found'; end if;
 if target = head or not (exists (select 1 from public.school_teachers where school_id = school and user_id = target)
    or exists (select 1 from public.classes where school_id = school and teacher_id = target)) then raise exception 'invalid_input'; end if;
 for room in select c.id from public.classes c where c.school_id = school and c.teacher_id = target loop
   update public.classes set teacher_id = head where id = room.id;
   insert into public.company_members(company_id, user_id, role_id)
   select c.id, head, 'teacher' from public.companies c where c.practice_class = room.id
   on conflict (company_id, user_id) do nothing;
   delete from public.company_members m using public.companies c where c.id = m.company_id and c.practice_class = room.id and m.user_id = target;
 end loop;
 delete from public.school_teachers where school_id = school and user_id = target;
 perform kas_private.admin_log('teacher_removed', target, jsonb_build_object('school', school));
end $$;

-- Keluarkan murid dari satu kelas. Ikut terhapus: perusahaan latihan murid di kelas itu, jawaban dan nilai tugasnya
-- di kelas itu, dan kursinya di denah. Akun murid tetap ada.
create function kas_private.class_remove_student(classroom uuid, target uuid) returns void
language plpgsql security definer set search_path='' as $$
declare room record; ids uuid[];
begin
 select c.id, c.school_id into room from public.classes c where c.id = classroom;
 if auth.uid() is null or room.id is null or not (kas_private.is_admin() or kas_private.owns_school(room.school_id)) then raise exception 'not_allowed'; end if;
 if not exists (select 1 from public.students where class_id = classroom and user_id = target) then raise exception 'not_found'; end if;
 select coalesce(array_agg(c.id), '{}') into ids from public.companies c where c.practice_class = classroom and c.practice_student = target;
 delete from public.submissions s using public.assignments a where a.id = s.assignment_id and a.class_id = classroom and s.student_id = target;
 perform kas_private.purge_companies(ids);
 delete from public.students where class_id = classroom and user_id = target;
 perform kas_private.admin_log('student_removed', target, jsonb_build_object('class', classroom, 'companies', cardinality(ids)));
end $$;

create function public.kas_school_people(school uuid) returns jsonb
language sql set search_path='' as $$ select kas_private.school_people(school) $$;
create function public.kas_person_block(target uuid, blocked boolean) returns void
language sql set search_path='' as $$ select kas_private.person_block(target, blocked) $$;
create function public.kas_school_remove_teacher(school uuid, target uuid) returns void
language sql set search_path='' as $$ select kas_private.school_remove_teacher(school, target) $$;
create function public.kas_class_remove_student(classroom uuid, target uuid) returns void
language sql set search_path='' as $$ select kas_private.class_remove_student(classroom, target) $$;

do $$
declare f regprocedure;
begin
 foreach f in array array[
   'kas_private.school_people(uuid)','kas_private.can_manage_person(uuid)','kas_private.person_block(uuid,boolean)',
   'kas_private.school_remove_teacher(uuid,uuid)','kas_private.class_remove_student(uuid,uuid)',
   'public.kas_school_people(uuid)','public.kas_person_block(uuid,boolean)',
   'public.kas_school_remove_teacher(uuid,uuid)','public.kas_class_remove_student(uuid,uuid)']::regprocedure[]
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
   if f::text not like 'kas_private.can_manage_person%' then execute format('grant execute on function %s to authenticated', f); end if;
 end loop;
end $$;
