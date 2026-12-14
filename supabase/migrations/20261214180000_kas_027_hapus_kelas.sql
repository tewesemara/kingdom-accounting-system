-- KAS 027: guru kelas, admin sekolah (pemilik sekolah), dan owner/admin KAS bisa menghapus kelas.
-- Ikut terhapus: tugas dan nilai kelas, keanggotaan murid, kode kelas, materi, dan perusahaan latihan murid kelas itu.
-- Akun murid tidak dihapus.

-- Hapus perusahaan beserta seluruh isinya (dipakai hapus sekolah dan hapus kelas).
create function kas_private.purge_companies(ids uuid[]) returns void
language plpgsql security definer set search_path='' as $$
declare tbl record; pass int := 0; failed boolean;
begin
 if coalesce(cardinality(ids), 0) = 0 then return; end if;
 -- Urutan ditemukan sendiri: tabel yang masih dirujuk tabel lain dicoba lagi pada putaran berikutnya.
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
   if pass >= 12 then raise exception 'delete_blocked'; end if;
 end loop;
 delete from public.submissions where practice_company = any(ids);
 delete from public.companies where id = any(ids);
end $$;

create or replace function kas_private.delete_school(school uuid) returns void
language plpgsql security definer set search_path='' as $$
declare org uuid; school_name text; ids uuid[];
begin
 if auth.uid() is null or not kas_private.can_manage_school(school) then raise exception 'not_allowed'; end if;
 select s.organization_id, s.name into org, school_name from public.schools s where s.id = school;
 if org is null then raise exception 'not_found'; end if;
 if exists (select 1 from public.classes c where c.school_id = school) then raise exception 'school_has_classes'; end if;
 select coalesce(array_agg(c.id), '{}') into ids from public.companies c where c.organization_id = org;
 perform kas_private.purge_companies(ids);
 delete from public.school_teachers where school_id = school;
 delete from public.schools where id = school;
 delete from public.organizations where id = org;
 perform kas_private.admin_log('school_deleted', auth.uid(), jsonb_build_object('school', school, 'name', school_name, 'companies', cardinality(ids)));
end $$;

create function kas_private.delete_class(classroom uuid) returns void
language plpgsql security definer set search_path='' as $$
declare room record; ids uuid[];
begin
 select c.id, c.name, c.school_id, c.teacher_id into room from public.classes c where c.id = classroom;
 if auth.uid() is null or room.id is null
    or not (room.teacher_id = auth.uid() or kas_private.owns_school(room.school_id) or kas_private.is_admin()) then
   raise exception 'not_allowed';
 end if;
 select coalesce(array_agg(c.id), '{}') into ids from public.companies c where c.practice_class = classroom;
 delete from public.assignments where class_id = classroom;
 perform kas_private.purge_companies(ids);
 delete from public.students where class_id = classroom;
 delete from public.classes where id = classroom;
 perform kas_private.admin_log('class_deleted', auth.uid(), jsonb_build_object('class', classroom, 'name', room.name, 'companies', cardinality(ids)));
end $$;

create function public.kas_class_delete(classroom uuid) returns void
language sql set search_path='' as $$ select kas_private.delete_class(classroom) $$;

revoke all on function kas_private.purge_companies(uuid[]) from public, anon, authenticated;
revoke all on function kas_private.delete_class(uuid) from public, anon, authenticated;
revoke all on function public.kas_class_delete(uuid) from public, anon, authenticated;
grant execute on function kas_private.delete_class(uuid), public.kas_class_delete(uuid) to authenticated;
