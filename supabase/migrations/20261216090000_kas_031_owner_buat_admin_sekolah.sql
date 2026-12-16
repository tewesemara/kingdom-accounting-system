-- KAS 031: owner (admin KAS) membuatkan sekolah beserta admin sekolahnya dari Konsol Owner.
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

-- Undangan yang belum diterima (sekolah masih dipegang owner).
create function kas_private.admin_school_invites()
returns table(school_id uuid, school_name text, join_code text, email text, created_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 return query select i.school_id, s.name, s.join_code, i.email, i.created_at
 from public.school_admin_invites i join public.schools s on s.id = i.school_id order by i.created_at desc;
end $$;

-- Ganti email undangan, atau batalkan (sekolah tetap ada dan dipegang owner; bisa dihapus di Sekolah dan kelas).
create function kas_private.admin_school_invite_set(school uuid, admin_email text) returns text
language plpgsql security definer set search_path='' as $$
declare address text := lower(btrim(coalesce(admin_email, ''))); person uuid;
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 if not exists (select 1 from public.school_admin_invites where school_id = school) then raise exception 'not_found'; end if;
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
 update public.school_admin_invites set email = address, created_at = now() where school_id = school;
 return 'invited';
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
   'public.kas_admin_school_create(text,text)','public.kas_admin_school_invites()','public.kas_admin_school_invite_set(uuid,text)']::regprocedure[]
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
end $$;
grant execute on function kas_private.admin_create_school(text,text), kas_private.admin_school_invites(), kas_private.admin_school_invite_set(uuid,text),
  public.kas_admin_school_create(text,text), public.kas_admin_school_invites(), public.kas_admin_school_invite_set(uuid,text) to authenticated;
