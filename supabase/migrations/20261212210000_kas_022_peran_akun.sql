-- KAS 022: peran akun yang dipilih saat mendaftar (Guru atau Murid).
-- Pendaftaran email mengirim raw_user_meta_data.role; pendaftaran Google memilih peran setelah masuk lewat kas_account_role.
alter table public.profiles add column account_role text check (account_role in ('teacher','student'));

-- Akun lama: yang sudah mengajar/memiliki sekolah menjadi guru, yang sudah di kelas menjadi murid.
update public.profiles p set account_role = 'teacher'
where p.account_role is null and (exists (select 1 from public.classes c where c.teacher_id = p.id)
  or exists (select 1 from public.organizations o where o.owner_id = p.id));
update public.profiles p set account_role = 'student'
where p.account_role is null and exists (select 1 from public.students s where s.user_id = p.id);

create or replace function kas_private.update_profile() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.profiles(id,display_name,edition,account_role) values (
   new.id, left(coalesce(
     nullif(btrim(new.raw_user_meta_data->>'display_name'),''),
     nullif(btrim(new.raw_user_meta_data->>'full_name'),''),
     nullif(btrim(new.raw_user_meta_data->>'name'),''),
     nullif(btrim(split_part(coalesce(new.email,''),'@',1)),''),
     'KAS'),120), 'education',
   case when new.raw_user_meta_data->>'role' in ('teacher','student') then new.raw_user_meta_data->>'role' end);
 return new;
end $$;
revoke all on function kas_private.update_profile() from public, anon, authenticated;

-- Peran hanya bisa dipilih sekali oleh pemilik akun (untuk akun yang belum punya peran, mis. daftar lewat Google).
create function kas_private.set_account_role(chosen text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or chosen is null or chosen not in ('teacher','student') then raise exception 'invalid_input'; end if;
 update public.profiles set account_role = chosen where id = auth.uid() and account_role is null;
 if not found then raise exception 'invalid_input'; end if;
end $$;
create function public.kas_account_role(chosen text) returns void
language sql set search_path='' as $$ select kas_private.set_account_role(chosen) $$;
revoke all on function kas_private.set_account_role(text) from public, anon, authenticated;
revoke all on function public.kas_account_role(text) from public, anon, authenticated;
grant execute on function kas_private.set_account_role(text), public.kas_account_role(text) to authenticated;
