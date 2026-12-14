-- KAS 026: admin sekolah (pemilik sekolah) dan owner/admin KAS bisa mengganti nama atau menghapus sekolah.
-- Hapus hanya bila sekolah belum punya kelas; perusahaan contoh milik sekolah (dan isinya) ikut terhapus.

create function kas_private.can_manage_school(school uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select kas_private.owns_school(school) or kas_private.is_admin()
$$;

create function kas_private.rename_school(school uuid, new_name text) returns void
language plpgsql security definer set search_path='' as $$
declare clean text := btrim(coalesce(new_name, '')); org uuid;
begin
 if auth.uid() is null or not kas_private.can_manage_school(school) then raise exception 'not_allowed'; end if;
 if length(clean) not between 1 and 120 then raise exception 'invalid_input'; end if;
 update public.schools set name = clean where id = school returning organization_id into org;
 if org is null then raise exception 'not_found'; end if;
 update public.organizations set name = clean where id = org;
 perform kas_private.admin_log('school_renamed', auth.uid(), jsonb_build_object('school', school, 'name', clean));
end $$;

create function kas_private.delete_school(school uuid) returns void
language plpgsql security definer set search_path='' as $$
declare
 org uuid; school_name text; ids uuid[]; tbl record; pending int; pass int := 0; failed boolean;
begin
 if auth.uid() is null or not kas_private.can_manage_school(school) then raise exception 'not_allowed'; end if;
 select s.organization_id, s.name into org, school_name from public.schools s where s.id = school;
 if org is null then raise exception 'not_found'; end if;
 if exists (select 1 from public.classes c where c.school_id = school) then raise exception 'school_has_classes'; end if;
 select coalesce(array_agg(c.id), '{}') into ids from public.companies c where c.organization_id = org;

 -- Hapus semua baris milik perusahaan sekolah di setiap tabel yang punya kolom company_id.
 -- Urutan ditemukan sendiri: tabel yang masih dirujuk tabel lain dicoba lagi pada putaran berikutnya.
 if cardinality(ids) > 0 then
   loop
     pass := pass + 1; failed := false;
     for tbl in
       select c.table_name from information_schema.columns c
       join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
       where c.table_schema = 'public' and c.column_name = 'company_id' and c.table_name not in ('companies', 'activity_logs')
     loop
       begin
         execute format('delete from public.%I where company_id = any($1)', tbl.table_name) using ids;
       exception when foreign_key_violation then failed := true;
       end;
     end loop;
     exit when not failed;
     if pass >= 12 then raise exception 'school_delete_blocked'; end if;
   end loop;
   delete from public.companies where id = any(ids);
 end if;
 delete from public.school_teachers where school_id = school;
 delete from public.schools where id = school;
 delete from public.organizations where id = org;
 perform kas_private.admin_log('school_deleted', auth.uid(), jsonb_build_object('school', school, 'name', school_name, 'companies', cardinality(ids)));
end $$;

create function public.kas_school_rename(school uuid, new_name text) returns void
language sql set search_path='' as $$ select kas_private.rename_school(school, new_name) $$;
create function public.kas_school_delete(school uuid) returns void
language sql set search_path='' as $$ select kas_private.delete_school(school) $$;

revoke all on function kas_private.can_manage_school(uuid) from public, anon, authenticated;
revoke all on function kas_private.rename_school(uuid,text) from public, anon, authenticated;
revoke all on function kas_private.delete_school(uuid) from public, anon, authenticated;
revoke all on function public.kas_school_rename(uuid,text) from public, anon, authenticated;
revoke all on function public.kas_school_delete(uuid) from public, anon, authenticated;
grant execute on function kas_private.can_manage_school(uuid), kas_private.rename_school(uuid,text), kas_private.delete_school(uuid),
  public.kas_school_rename(uuid,text), public.kas_school_delete(uuid) to authenticated;
