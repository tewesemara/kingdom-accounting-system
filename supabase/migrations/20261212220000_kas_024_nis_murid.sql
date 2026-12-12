-- KAS 024: NIS (Nomor Induk Siswa) murid, diisi saat mendaftar.
-- Daftar lewat email mengirim raw_user_meta_data.nis; daftar lewat Google mengirim NIS setelah masuk lewat kas_profile_nis.
alter table public.profiles add column student_number text check (student_number ~ '^[0-9A-Za-z./-]{1,30}$');

create or replace function kas_private.update_profile() returns trigger
language plpgsql security definer set search_path='' as $$
declare chosen text := case when new.raw_user_meta_data->>'role' in ('teacher','student','school_admin') then new.raw_user_meta_data->>'role' end;
        nis text := btrim(coalesce(new.raw_user_meta_data->>'nis',''));
begin
 insert into public.profiles(id,display_name,edition,account_role,approval,student_number) values (
   new.id, left(coalesce(
     nullif(btrim(new.raw_user_meta_data->>'display_name'),''),
     nullif(btrim(new.raw_user_meta_data->>'full_name'),''),
     nullif(btrim(new.raw_user_meta_data->>'name'),''),
     nullif(btrim(split_part(coalesce(new.email,''),'@',1)),''),
     'KAS'),120), 'education', chosen,
   case when chosen in ('teacher','school_admin') then 'pending' end,
   case when nis ~ '^[0-9A-Za-z./-]{1,30}$' then nis end);
 return new;
end $$;
revoke all on function kas_private.update_profile() from public, anon, authenticated;

-- Murid mengisi NIS sendiri sekali (untuk akun Google atau akun lama tanpa NIS).
create function kas_private.set_student_number(nis text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or btrim(coalesce(nis,'')) !~ '^[0-9A-Za-z./-]{1,30}$' then raise exception 'invalid_input'; end if;
 update public.profiles set student_number = btrim(nis) where id = auth.uid() and student_number is null;
 if not found then raise exception 'invalid_input'; end if;
end $$;
create function public.kas_profile_nis(nis text) returns void
language sql set search_path='' as $$ select kas_private.set_student_number(nis) $$;
revoke all on function kas_private.set_student_number(text) from public, anon, authenticated;
revoke all on function public.kas_profile_nis(text) from public, anon, authenticated;
grant execute on function kas_private.set_student_number(text), public.kas_profile_nis(text) to authenticated;
