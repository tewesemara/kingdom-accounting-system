-- KAS 031: owner (admin KAS) membuatkan sekolah beserta admin sekolahnya dari Konsol Owner, dan bisa menghapus admin sekolah/guru.
-- - Owner mengisi nama sekolah dan email calon admin. Sekolah langsung dibuat, kode sekolahnya bisa dibagikan ke guru.
-- - Bila email itu sudah punya akun terkonfirmasi: akun langsung menjadi admin sekolah (disetujui) dan pemilik sekolah.
-- - Bila belum: sekolah sementara dipegang owner dan email disimpan sebagai undangan. Begitu pemilik email mendaftar
--   (atau mengonfirmasi emailnya), ia otomatis menjadi admin sekolah yang disetujui dan sekolah dipindahkan kepadanya.

create table public.school_admin_invites (
  school_id uuid primary key references public.schools on delete cascade,
  email text not null check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+$' and length(email) <= 254),
  created_by uuid not null references public.profiles,
  created_at timestamptz not null default now()
);
create index school_admin_invites_email_idx on public.school_admin_invites(email);
alter table public.school_admin_invites enable row level security;
revoke all on public.school_admin_invites from public, anon, authenticated;

-- Jadikan akun sebagai admin sekolah yang disetujui dan pemilik sekolah (tanpa pemeriksaan hak akses).
create function kas_private.hand_school_to(school uuid, person uuid, actor uuid) returns void
language plpgsql security definer set search_path='' as $$
declare org uuid;
begin
 select organization_id into org from public.schools where id = school;
 if org is null then raise exception 'not_found'; end if;
 update public.organizations set owner_id = person where id = org;
 update public.profiles set account_role = 'school_admin', approval = 'approved', approval_at = now(), approval_by = actor where id = person;
 insert into public.company_members(company_id, user_id, role_id)
 select c.id, person, 'school_admin' from public.companies c where c.organization_id = org
 on conflict (company_id, user_id) do update set role_id = 'school_admin';
 delete from public.school_admin_invites where school_id = school;
end $$;

create function kas_private.admin_create_school(school_name text, admin_email text)
returns table(status text, school_id uuid, join_code text)
language plpgsql security definer set search_path='' as $$
declare clean text := btrim(coalesce(school_name, '')); address text := lower(btrim(coalesce(admin_email, '')));
  person uuid; org uuid; target uuid;
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 if length(clean) not between 1 and 120 or address !~ '^[^@\s]+@[^@\s]+$' or length(address) > 254 then raise exception 'invalid_input'; end if;
 select u.id into person from auth.users u join public.profiles p on p.id = u.id
 where lower(u.email) = address and u.email_confirmed_at is not null;
 insert into public.organizations(name, edition, owner_id) values (clean, 'education', auth.uid()) returning id into org;
 insert into public.schools(organization_id, name) values (org, clean) returning id into target;
 if person is not null then
   perform kas_private.hand_school_to(target, person, auth.uid());
   status := 'assigned';
 else
   insert into public.school_admin_invites(school_id, email, created_by) values (target, address, auth.uid());
   status := 'invited';
 end if;
 school_id := target;
 select s.join_code into join_code from public.schools s where s.id = target;
 perform kas_private.admin_log('school_admin_created', person, jsonb_build_object('school', target, 'name', clean, 'email', address, 'status', status));
 return next;
end $$;

-- Sekolah yang masih dipegang owner/admin KAS: undangan yang belum diterima (email terisi) dan sekolah tanpa admin (email kosong).
create function kas_private.admin_school_invites()
returns table(school_id uuid, school_name text, join_code text, email text, created_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 return query select s.id, s.name, s.join_code, i.email, i.created_at
 from public.schools s join public.organizations o on o.id = s.organization_id
 left join public.school_admin_invites i on i.school_id = s.id
 where i.school_id is not null or exists (select 1 from kas_private.platform_admins a where a.user_id = o.owner_id)
 order by i.email is null, i.created_at desc, s.name;
end $$;

-- Ganti email undangan, atau batalkan (sekolah tetap ada dan dipegang owner; bisa dihapus di Sekolah dan kelas).
create function kas_private.admin_school_invite_set(school uuid, admin_email text) returns text
language plpgsql security definer set search_path='' as $$
declare address text := lower(btrim(coalesce(admin_email, ''))); person uuid;
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 if not exists (select 1 from public.school_admin_invites where school_id = school)
    and not exists (select 1 from public.schools s join public.organizations o on o.id = s.organization_id
      join kas_private.platform_admins a on a.user_id = o.owner_id where s.id = school) then raise exception 'not_found'; end if;
 if address = '' then
   delete from public.school_admin_invites where school_id = school;
   return 'cancelled';
 end if;
 if address !~ '^[^@\s]+@[^@\s]+$' or length(address) > 254 then raise exception 'invalid_input'; end if;
 select u.id into person from auth.users u join public.profiles p on p.id = u.id
 where lower(u.email) = address and u.email_confirmed_at is not null;
 if person is not null then
   perform kas_private.hand_school_to(school, person, auth.uid());
   return 'assigned';
 end if;
 insert into public.school_admin_invites(school_id, email, created_by) values (school, address, auth.uid())
 on conflict (school_id) do update set email = excluded.email, created_at = now();
 return 'invited';
end $$;

-- Owner: hapus admin sekolah atau guru. Sekolah dan kelasnya tidak ikut hilang:
-- sekolah milik akun itu dipegang owner (bisa diberi admin baru lewat undangan), kelas yang diajarnya pindah ke admin sekolahnya.
-- Akun dihapus permanen bila tak tersisa riwayat (jurnal/log audit); bila masih ada, perannya dicabut dan login dinonaktifkan.
create function kas_private.admin_remove_staff(target uuid) returns text
language plpgsql security definer set search_path='' as $$
declare me uuid := auth.uid(); orgs uuid[]; room record; head uuid;
begin
 if not kas_private.admin_can_manage(target) then raise exception 'not_allowed'; end if;
 if not exists (select 1 from public.profiles where id = target and account_role in ('teacher','school_admin')) then raise exception 'invalid_input'; end if;
 select coalesce(array_agg(id), '{}') into orgs from public.organizations where owner_id = target;
 update public.organizations set owner_id = me where id = any(orgs);
 insert into public.company_members(company_id, user_id, role_id)
 select c.id, me, 'school_admin' from public.companies c where c.organization_id = any(orgs)
 on conflict (company_id, user_id) do update set role_id = 'school_admin';
 for room in select c.id, o.owner_id from public.classes c join public.schools s on s.id = c.school_id
   join public.organizations o on o.id = s.organization_id where c.teacher_id = target loop
   head := room.owner_id;
   update public.classes set teacher_id = head where id = room.id;
   insert into public.company_members(company_id, user_id, role_id)
   select c.id, head, 'teacher' from public.companies c where c.practice_class = room.id
   on conflict (company_id, user_id) do nothing;
   delete from public.company_members m using public.companies c where c.id = m.company_id and c.practice_class = room.id and m.user_id = target;
 end loop;
 delete from public.company_members m using public.companies c where c.id = m.company_id and c.organization_id = any(orgs) and m.user_id = target;
 delete from public.school_teachers where user_id = target;
 perform kas_private.admin_log('staff_removed', target, jsonb_build_object('email', (select email from auth.users where id = target),
   'schools', cardinality(orgs)));
 if not exists (select 1 from public.company_members where user_id = target)
    and not exists (select 1 from public.journal_entries where created_by = target)
    and not exists (select 1 from public.audit_logs where actor_id = target)
    and not exists (select 1 from public.students where user_id = target) then
   begin
     delete from auth.users where id = target;
     return 'deleted';
   exception when foreign_key_violation then null;
   end;
 end if;
 update public.profiles set approval = 'rejected', approval_at = now(), approval_by = me where id = target;
 update auth.users set banned_until = timestamptz '2999-12-31 00:00:00+00' where id = target;
 return 'removed';
end $$;

-- Saat akun dibuat atau emailnya dikonfirmasi: terima undangan admin sekolah untuk email itu.
create function kas_private.claim_school_admin() returns trigger
language plpgsql security definer set search_path='' as $$
declare item record;
begin
 if new.email_confirmed_at is null or new.email is null then return new; end if;
 if not exists (select 1 from public.profiles where id = new.id) then return new; end if;
 for item in select * from public.school_admin_invites where email = lower(new.email) order by created_at loop
   perform kas_private.hand_school_to(item.school_id, new.id, item.created_by);
 end loop;
 return new;
end $$;
create trigger kas_zz_school_admin_invite
after insert or update of email_confirmed_at on auth.users
for each row execute function kas_private.claim_school_admin();

create function public.kas_admin_remove_staff(target uuid) returns text
language sql set search_path='' as $$ select kas_private.admin_remove_staff(target) $$;
create function public.kas_admin_school_create(school_name text, admin_email text)
returns table(status text, school_id uuid, join_code text)
language sql set search_path='' as $$ select * from kas_private.admin_create_school(school_name, admin_email) $$;
create function public.kas_admin_school_invites()
returns table(school_id uuid, school_name text, join_code text, email text, created_at timestamptz)
language sql set search_path='' as $$ select * from kas_private.admin_school_invites() $$;
create function public.kas_admin_school_invite_set(school uuid, admin_email text) returns text
language sql set search_path='' as $$ select kas_private.admin_school_invite_set(school, admin_email) $$;

do $$
declare f regprocedure;
begin
 foreach f in array array[
   'kas_private.hand_school_to(uuid,uuid,uuid)','kas_private.admin_create_school(text,text)','kas_private.admin_school_invites()',
   'kas_private.admin_school_invite_set(uuid,text)','kas_private.claim_school_admin()',
   'kas_private.admin_remove_staff(uuid)','public.kas_admin_remove_staff(uuid)',
   'public.kas_admin_school_create(text,text)','public.kas_admin_school_invites()','public.kas_admin_school_invite_set(uuid,text)']::regprocedure[]
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
end $$;
grant execute on function kas_private.admin_create_school(text,text), kas_private.admin_school_invites(), kas_private.admin_school_invite_set(uuid,text),
  public.kas_admin_school_create(text,text), public.kas_admin_school_invites(), public.kas_admin_school_invite_set(uuid,text),
  kas_private.admin_remove_staff(uuid), public.kas_admin_remove_staff(uuid) to authenticated;

-- Daftar persetujuan kini juga menampilkan sekolah milik admin sekolah dan status login (dinonaktifkan atau tidak).
drop function public.kas_admin_approvals();
drop function kas_private.admin_approvals();
create function kas_private.admin_approvals()
returns table(user_id uuid, display_name text, email text, account_role text, approval text, created_at timestamptz, schools text, blocked boolean)
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 return query
 select p.id, p.display_name, u.email::text, p.account_role, p.approval, u.created_at,
   nullif(concat_ws(', ',
     (select string_agg(s.name || ' (admin)', ', ' order by s.name) from public.schools s join public.organizations o on o.id = s.organization_id where o.owner_id = p.id),
     (select string_agg(s.name || case when t.status = 'pending' then ' (menunggu)' else '' end, ', ' order by s.name)
      from public.school_teachers t join public.schools s on s.id = t.school_id where t.user_id = p.id)), ''),
   coalesce(u.banned_until > now(), false)
 from public.profiles p left join auth.users u on u.id = p.id
 where p.account_role in ('teacher','school_admin')
 order by case p.approval when 'pending' then 0 when 'rejected' then 2 else 1 end, u.created_at desc nulls last;
end $$;
create function public.kas_admin_approvals()
returns table(user_id uuid, display_name text, email text, account_role text, approval text, created_at timestamptz, schools text, blocked boolean)
language sql set search_path='' as $$ select * from kas_private.admin_approvals() $$;
revoke all on function kas_private.admin_approvals() from public, anon, authenticated;
revoke all on function public.kas_admin_approvals() from public, anon, authenticated;
grant execute on function kas_private.admin_approvals(), public.kas_admin_approvals() to authenticated;
