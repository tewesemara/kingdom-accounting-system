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
