-- KAS 035: nama kelas bisa diubah oleh yang boleh mengelola kelas (owner, admin sekolah, guru kelas itu),
-- sama seperti tingkat dan tahun ajaran (kas_class_details); owner KAS juga boleh.
create function kas_private.rename_class(classroom uuid, class_name text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not (kas_private.can_class(classroom, true) or coalesce(kas_private.admin_level() = 'super_admin', false)) then raise exception 'not_allowed'; end if;
 if class_name is null or length(btrim(class_name)) not between 1 and 120 then raise exception 'invalid_input'; end if;
 update public.classes set name = btrim(class_name) where id = classroom;
end $$;

create function public.kas_class_rename(classroom uuid, class_name text)
returns void language sql set search_path='' as $$ select kas_private.rename_class(classroom, class_name) $$;

revoke all on function kas_private.rename_class(uuid, text) from public, anon, authenticated;
revoke all on function public.kas_class_rename(uuid, text) from public, anon, authenticated;
grant execute on function kas_private.rename_class(uuid, text) to authenticated;
grant execute on function public.kas_class_rename(uuid, text) to authenticated;
