-- KAS 013: Buat kelas dengan email guru (bukan ID akun), dan tampilkan nama/email guru di daftar kelas.
create function kas_private.create_class_by_email(school uuid, teacher_email text, class_name text)
returns uuid language plpgsql security definer set search_path='' as $$
declare teacher uuid;
begin
 if length(btrim(coalesce(class_name,''))) not between 1 and 120 then raise exception 'invalid_input'; end if;
 if coalesce(btrim(teacher_email),'') = '' then
   teacher := auth.uid();
 else
   select id into teacher from auth.users where lower(email) = lower(btrim(teacher_email));
   if teacher is null then raise exception 'user_not_found'; end if;
 end if;
 return kas_private.create_class(school, teacher, btrim(class_name));
end $$;

create function kas_private.class_teachers()
returns table(class_id uuid, teacher_name text, teacher_email text)
language sql stable security definer set search_path='' as $$
 select c.id, p.display_name, u.email::text
 from public.classes c
 join public.profiles p on p.id=c.teacher_id
 join auth.users u on u.id=c.teacher_id
 where kas_private.can_class(c.id, false)
$$;

create function public.kas_class_by_email(school uuid, teacher_email text, class_name text)
returns uuid language sql set search_path='' as $$ select kas_private.create_class_by_email(school, teacher_email, class_name) $$;
create function public.kas_class_teachers()
returns table(class_id uuid, teacher_name text, teacher_email text)
language sql stable set search_path='' as $$ select * from kas_private.class_teachers() $$;

do $$
declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_catalog.pg_proc p
   where (p.pronamespace='kas_private'::regnamespace and p.proname in ('create_class_by_email','class_teachers'))
      or (p.pronamespace='public'::regnamespace and p.proname in ('kas_class_by_email','kas_class_teachers'))
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
end $$;
grant execute on function kas_private.create_class_by_email(uuid,text,text), kas_private.class_teachers(),
  public.kas_class_by_email(uuid,text,text), public.kas_class_teachers() to authenticated;
