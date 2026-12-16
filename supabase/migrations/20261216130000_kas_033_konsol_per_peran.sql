-- KAS 033: aktifkan email langsung dari Konsol Owner, dan data untuk Konsol Guru.
-- Tidak mengubah atau menghapus data yang ada: hanya membuat fungsi.

-- Owner/admin KAS menandai email akun yang belum dikonfirmasi sebagai terkonfirmasi.
-- Trigger konfirmasi yang sudah ada (undangan admin sekolah, pendaftaran murid tertunda) ikut berjalan.
create function kas_private.admin_confirm_email(target uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.is_admin() or not kas_private.admin_can_manage(target) then raise exception 'not_allowed'; end if;
 if not exists (select 1 from auth.users where id = target) then raise exception 'user_not_found'; end if;
 update auth.users set email_confirmed_at = now() where id = target and email_confirmed_at is null;
 if not found then raise exception 'already_confirmed'; end if;
 perform kas_private.admin_log('email_confirmed', target, null);
end $$;

-- Konsol Guru: kelas yang diajar guru yang sedang masuk, beserta muridnya. Hanya kelasnya sendiri.
create function kas_private.teacher_classes() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid := auth.uid();
begin
 if me is null then raise exception 'not_allowed'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
     'class_id', c.id, 'name', c.name, 'grade', c.grade, 'academic_year', c.academic_year, 'school_name', s.name,
     'students', coalesce((select jsonb_agg(jsonb_build_object(
         'user_id', st.user_id, 'name', sp.display_name, 'nis', sp.student_number, 'email', su.email) order by sp.display_name)
       from public.students st join public.profiles sp on sp.id = st.user_id left join auth.users su on su.id = st.user_id
       where st.class_id = c.id), '[]'::jsonb))
   order by s.name, c.name)
   from public.classes c join public.schools s on s.id = c.school_id where c.teacher_id = me), '[]'::jsonb);
end $$;

create function public.kas_admin_confirm_email(target uuid) returns void
language sql set search_path='' as $$ select kas_private.admin_confirm_email(target) $$;
create function public.kas_teacher_classes() returns jsonb
language sql set search_path='' as $$ select kas_private.teacher_classes() $$;

do $$
declare f regprocedure;
begin
 foreach f in array array['kas_private.admin_confirm_email(uuid)','kas_private.teacher_classes()',
   'public.kas_admin_confirm_email(uuid)','public.kas_teacher_classes()']::regprocedure[]
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
   execute format('grant execute on function %s to authenticated', f);
 end loop;
end $$;
