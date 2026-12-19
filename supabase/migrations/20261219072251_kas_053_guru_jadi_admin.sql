-- KAS 053: owner/admin KAS menjadikan seorang guru sebagai admin sekolah, menggantikan admin lama
-- (keputusan Tewe 19 Des 2026, pilihan 1). Admin lama kembali menjadi guru biasa di sekolah itu:
-- kelas yang ia ajar tetap miliknya, ia tidak lagi melihat buku murid kelas guru lain.
-- Hanya menambah fungsi; tidak ada tabel yang diubah.

create function kas_private.promote_teacher(school uuid, target uuid) returns text
language plpgsql security definer set search_path='' as $$
declare org uuid; old uuid; old_is_platform boolean;
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 select s.organization_id, o.owner_id into org, old from public.schools s join public.organizations o on o.id = s.organization_id where s.id = school;
 if org is null then raise exception 'not_found'; end if;
 if target = old then raise exception 'invalid_input'; end if;
 -- Calon admin harus guru yang sudah disetujui di sekolah ini, atau sudah mengajar kelas di sekolah ini.
 if not (exists (select 1 from public.school_teachers t where t.school_id = school and t.user_id = target and t.status = 'approved')
         or exists (select 1 from public.classes c where c.school_id = school and c.teacher_id = target)) then
   raise exception 'invalid_input';
 end if;
 if exists (select 1 from public.profiles p where p.id = target and p.account_role = 'student') then raise exception 'invalid_input'; end if;
 old_is_platform := exists (select 1 from kas_private.platform_admins a where a.user_id = old);

 -- Sekolah (organisasi + perusahaannya) pindah ke guru; perannya jadi admin sekolah yang disetujui.
 perform kas_private.hand_school_to(school, target, auth.uid());
 delete from public.school_teachers where school_id = school and user_id = target;

 if not old_is_platform then
   -- Admin lama menjadi guru yang disetujui di sekolah ini.
   insert into public.school_teachers(school_id, user_id, status, decided_by) values (school, old, 'approved', auth.uid())
   on conflict (school_id, user_id) do update set status = 'approved', decided_by = excluded.decided_by;
   -- Akses buku: tetap pada buku latihan kelas yang ia ajar (sebagai guru), dicabut dari kelas guru lain.
   delete from public.company_members m using public.companies c
    where c.id = m.company_id and m.user_id = old and c.organization_id = org and c.practice_class is not null
      and not exists (select 1 from public.classes k where k.id = c.practice_class and k.teacher_id = old);
   update public.company_members m set role_id = 'teacher' from public.companies c
    where c.id = m.company_id and m.user_id = old and c.organization_id = org and m.role_id = 'school_admin';
   -- Bila tidak lagi memegang sekolah lain, perannya kembali menjadi guru (tetap disetujui).
   if not exists (select 1 from public.organizations o join public.schools s on s.organization_id = o.id where o.owner_id = old) then
     update public.profiles set account_role = 'teacher' where id = old and account_role = 'school_admin';
   end if;
 end if;
 perform kas_private.admin_log('teacher_promoted', target, jsonb_build_object('school', school, 'previous_admin', old));
 return case when old_is_platform then 'assigned' else 'replaced' end;
end $$;

create function public.kas_admin_promote_teacher(school uuid, target uuid) returns text
language sql set search_path='' as $$ select kas_private.promote_teacher(school, target) $$;

revoke all on function kas_private.promote_teacher(uuid, uuid) from public, anon, authenticated;
revoke all on function public.kas_admin_promote_teacher(uuid, uuid) from public, anon, authenticated;
grant execute on function kas_private.promote_teacher(uuid, uuid), public.kas_admin_promote_teacher(uuid, uuid) to authenticated;
