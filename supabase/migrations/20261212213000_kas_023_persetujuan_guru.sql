-- KAS 023: persetujuan akun guru dan admin sekolah.
-- - Peran akun: murid, guru, atau admin sekolah.
-- - Admin sekolah harus disetujui owner (Konsol Owner) sebelum bisa membuat sekolah.
-- - Guru meminta bergabung ke sekolah dengan kode sekolah; admin sekolah itu (atau owner) menyetujui.
-- - Hanya akun guru/admin sekolah yang disetujui (atau admin platform) yang bisa membuat sekolah baru.
-- - Guru yang disetujui di sebuah sekolah bisa membuat kelasnya sendiri di sekolah itu.

alter table public.profiles drop constraint profiles_account_role_check;
alter table public.profiles add constraint profiles_account_role_check check (account_role in ('teacher','student','school_admin'));
alter table public.profiles add column approval text check (approval in ('pending','approved','rejected'));
alter table public.profiles add column approval_at timestamptz;
alter table public.profiles add column approval_by uuid references public.profiles on delete set null;

-- Akun lama: pemilik sekolah menjadi admin sekolah yang sudah disetujui, guru kelas menjadi guru yang sudah disetujui.
update public.profiles p set account_role = 'school_admin', approval = 'approved', approval_at = now()
where exists (select 1 from public.organizations o where o.owner_id = p.id);
update public.profiles p set account_role = 'teacher', approval = 'approved', approval_at = now()
where p.account_role is distinct from 'school_admin' and exists (select 1 from public.classes c where c.teacher_id = p.id);
update public.profiles set approval = 'pending' where account_role in ('teacher','school_admin') and approval is null;

-- Kode sekolah: dibagikan admin sekolah ke guru.
alter table public.schools add column join_code text unique check (join_code ~ '^[A-HJ-NP-Z2-9]{6}$');
create function kas_private.assign_school_code(target uuid) returns text
language plpgsql security definer set search_path='' as $$
declare fresh text; tries integer := 0;
begin
 loop
   fresh := kas_private.new_class_code();
   begin
     update public.schools set join_code = fresh where id = target;
     return fresh;
   exception when unique_violation then
     tries := tries + 1;
     if tries >= 20 then raise; end if;
   end;
 end loop;
end $$;
create function kas_private.school_code_on_create() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform kas_private.assign_school_code(new.id);
 return new;
end $$;
create trigger kas_school_code after insert on public.schools
for each row execute function kas_private.school_code_on_create();
select kas_private.assign_school_code(id) from public.schools where join_code is null;

-- Guru di sekolah (permintaan dan yang sudah disetujui).
create table public.school_teachers (
  school_id uuid not null references public.schools on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  status text not null default 'pending' check (status in ('pending','approved')),
  created_at timestamptz not null default now(),
  decided_by uuid references public.profiles on delete set null,
  primary key (school_id, user_id)
);
alter table public.school_teachers enable row level security;
revoke all on public.school_teachers from public, anon, authenticated;
grant select on public.school_teachers to authenticated;
-- Fungsi pembantu (security definer) agar kebijakan schools dan school_teachers tidak saling memanggil berulang.
create function kas_private.owns_school(school uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (select 1 from public.schools s join public.organizations o on o.id = s.organization_id
   where s.id = school and o.owner_id = (select auth.uid()))
$$;
create function kas_private.teaches_at(school uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (select 1 from public.school_teachers t where t.school_id = school and t.user_id = (select auth.uid()) and t.status = 'approved')
$$;
create policy school_teacher_read on public.school_teachers for select to authenticated using (
  user_id = (select auth.uid()) or (select kas_private.is_admin()) or kas_private.owns_school(school_id));
-- Guru yang sudah disetujui juga melihat sekolahnya.
create policy school_teacher_school_read on public.schools for select to authenticated using (kas_private.teaches_at(id));

-- Akun baru: peran dari metadata; guru/admin sekolah mulai berstatus menunggu.
create or replace function kas_private.update_profile() returns trigger
language plpgsql security definer set search_path='' as $$
declare chosen text := case when new.raw_user_meta_data->>'role' in ('teacher','student','school_admin') then new.raw_user_meta_data->>'role' end;
begin
 insert into public.profiles(id,display_name,edition,account_role,approval) values (
   new.id, left(coalesce(
     nullif(btrim(new.raw_user_meta_data->>'display_name'),''),
     nullif(btrim(new.raw_user_meta_data->>'full_name'),''),
     nullif(btrim(new.raw_user_meta_data->>'name'),''),
     nullif(btrim(split_part(coalesce(new.email,''),'@',1)),''),
     'KAS'),120), 'education', chosen,
   case when chosen in ('teacher','school_admin') then 'pending' end);
 return new;
end $$;
revoke all on function kas_private.update_profile() from public, anon, authenticated;

create or replace function kas_private.set_account_role(chosen text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or chosen is null or chosen not in ('teacher','student','school_admin') then raise exception 'invalid_input'; end if;
 update public.profiles set account_role = chosen, approval = case when chosen in ('teacher','school_admin') then 'pending' end
 where id = auth.uid() and account_role is null;
 if not found then raise exception 'invalid_input'; end if;
end $$;

-- Boleh membuat sekolah baru?
create function kas_private.can_open_school() returns boolean
language sql stable security definer set search_path='' as $$
 select kas_private.is_admin() or exists (select 1 from public.profiles p where p.id = (select auth.uid())
   and p.account_role in ('teacher','school_admin') and p.approval = 'approved')
$$;

create or replace function kas_private.create_company(company_name text, account_template text, edition_name text, school_org uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare org uuid := school_org; target uuid;
begin
 if auth.uid() is null or edition_name is distinct from 'education' then raise exception 'not_allowed'; end if;
 if account_template not in ('service','trading','manufacturing','government') then raise exception 'invalid_input'; end if;
 if org is null then
   if not kas_private.can_open_school() then raise exception 'approval_required'; end if;
   insert into public.organizations(name,edition,owner_id) values(company_name,'education',auth.uid()) returning id into org;
   insert into public.schools(organization_id,name) values(org,company_name);
 elsif not exists (select 1 from public.organizations where id=org and owner_id=auth.uid()) then
   raise exception 'not_allowed';
 end if;
 insert into public.companies(organization_id,name,template) values(org,company_name,account_template) returning id into target;
 insert into public.company_members values(target,auth.uid(),'school_admin');
 perform kas_private.seed_company(target,account_template);
 perform kas_private.audit(target,'company_created',jsonb_build_object('template',account_template));
 return target;
end $$;

create or replace function kas_private.create_company_file(company_name text, account_template text, fiscal_year integer, school_org uuid,
  school_name text, company_address text, company_phone text, company_email text, company_tax_id text)
returns uuid language plpgsql security definer set search_path='' as $$
declare org uuid := school_org; target uuid;
begin
 if auth.uid() is null then raise exception 'not_allowed'; end if;
 if length(btrim(coalesce(company_name,''))) not between 1 and 120 or account_template not in ('service','trading','manufacturing','government')
    or fiscal_year is null or fiscal_year not between 1900 and 9998
    or length(coalesce(company_address,'')) > 240 or length(coalesce(company_phone,'')) > 40
    or length(coalesce(company_email,'')) > 120 or length(coalesce(company_tax_id,'')) > 40
    or (org is null and length(btrim(coalesce(school_name,''))) not between 1 and 120) then
   raise exception 'invalid_input';
 end if;
 if org is null then
   if not kas_private.can_open_school() then raise exception 'approval_required'; end if;
   insert into public.organizations(name,edition,owner_id) values(btrim(school_name),'education',auth.uid()) returning id into org;
   insert into public.schools(organization_id,name) values(org,btrim(school_name));
 end if;
 target := kas_private.create_company(btrim(company_name), account_template, 'education', org);
 update public.companies set address=btrim(coalesce(company_address,'')), phone=btrim(coalesce(company_phone,'')),
   email=btrim(coalesce(company_email,'')), tax_id=btrim(coalesce(company_tax_id,'')) where id=target;
 perform kas_private.open_year(target, fiscal_year);
 return target;
end $$;

-- Kelas: pemilik sekolah untuk guru mana pun, atau guru yang disetujui di sekolah itu untuk dirinya sendiri.
create or replace function kas_private.create_class(school uuid, teacher uuid, class_name text)
returns uuid language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
 if not exists (select 1 from public.schools s join public.organizations o on o.id=s.organization_id
   where s.id=school and o.owner_id=auth.uid())
   and not (teacher = auth.uid() and exists (select 1 from public.school_teachers t
     where t.school_id = school and t.user_id = auth.uid() and t.status = 'approved')) then
   raise exception 'not_allowed';
 end if;
 insert into public.classes(school_id,teacher_id,name) values(school,teacher,class_name) returning id into target;
 return target;
end $$;

-- Guru: minta bergabung ke sekolah dengan kode sekolah (dibatasi seperti kode kelas).
create function kas_private.request_school(school_code text)
returns table(status text, school_name text)
language plpgsql security definer set search_path='' as $$
declare me uuid := auth.uid(); found_school record;
begin
 if me is null or not exists (select 1 from public.profiles where id = me and account_role = 'teacher') then raise exception 'not_allowed'; end if;
 if (select count(*) from kas_private.join_attempts a where a.user_id = me and not a.ok and a.at > now() - interval '15 minutes') >= 10 then
   status := 'too_many_attempts'; return next; return;
 end if;
 select s.id, s.name into found_school from public.schools s where s.join_code = upper(regexp_replace(coalesce(school_code,''), '[\s-]', '', 'g'));
 if not found then
   insert into kas_private.join_attempts(user_id, ok) values (me, false);
   status := 'invalid_code'; return next; return;
 end if;
 insert into kas_private.join_attempts(user_id, ok) values (me, true);
 school_name := found_school.name;
 if exists (select 1 from public.school_teachers t where t.school_id = found_school.id and t.user_id = me) then
   select t.status into status from public.school_teachers t where t.school_id = found_school.id and t.user_id = me;
   status := case when status = 'approved' then 'already' else 'pending' end; return next; return;
 end if;
 insert into public.school_teachers(school_id, user_id) values (found_school.id, me);
 status := 'requested'; return next;
end $$;

-- Admin sekolah: daftar guru (permintaan dan yang sudah disetujui) di sekolahnya.
create function kas_private.school_teacher_list()
returns table(school_id uuid, user_id uuid, display_name text, email text, status text, created_at timestamptz)
language sql stable security definer set search_path='' as $$
 select t.school_id, t.user_id, p.display_name, u.email::text, t.status, t.created_at
 from public.school_teachers t join public.schools s on s.id = t.school_id join public.organizations o on o.id = s.organization_id
 join public.profiles p on p.id = t.user_id left join auth.users u on u.id = t.user_id
 where o.owner_id = (select auth.uid()) or (select kas_private.is_admin())
 order by t.status, t.created_at
$$;

-- Admin sekolah (atau owner): setujui atau tolak guru di sekolahnya.
create function kas_private.review_teacher(school uuid, teacher uuid, approve boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if approve is null then raise exception 'invalid_input'; end if;
 if not kas_private.is_admin() and not exists (select 1 from public.schools s join public.organizations o on o.id = s.organization_id
     where s.id = school and o.owner_id = auth.uid()) then raise exception 'not_allowed'; end if;
 if not exists (select 1 from public.school_teachers where school_id = school and user_id = teacher) then raise exception 'invalid_input'; end if;
 if approve then
   update public.school_teachers set status = 'approved', decided_by = auth.uid() where school_id = school and user_id = teacher;
   update public.profiles set approval = 'approved', approval_at = now(), approval_by = auth.uid()
   where id = teacher and account_role = 'teacher' and approval is distinct from 'approved';
 else
   delete from public.school_teachers where school_id = school and user_id = teacher;
 end if;
end $$;

-- Owner/admin platform: daftar akun guru dan admin sekolah, lalu setujui atau tolak.
create function kas_private.admin_approvals()
returns table(user_id uuid, display_name text, email text, account_role text, approval text, created_at timestamptz, schools text)
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 return query
 select p.id, p.display_name, u.email::text, p.account_role, p.approval, u.created_at,
   (select string_agg(s.name || case when t.status = 'pending' then ' (menunggu)' else '' end, ', ' order by s.name)
    from public.school_teachers t join public.schools s on s.id = t.school_id where t.user_id = p.id)
 from public.profiles p left join auth.users u on u.id = p.id
 where p.account_role in ('teacher','school_admin')
 order by case p.approval when 'pending' then 0 when 'rejected' then 2 else 1 end, u.created_at desc nulls last;
end $$;

create function kas_private.admin_review_account(target uuid, approve boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 if approve is null then raise exception 'invalid_input'; end if;
 update public.profiles set approval = case when approve then 'approved' else 'rejected' end, approval_at = now(), approval_by = auth.uid()
 where id = target and account_role in ('teacher','school_admin');
 if not found then raise exception 'invalid_input'; end if;
 if approve then
   update public.school_teachers set status = 'approved', decided_by = auth.uid() where user_id = target;
 end if;
 perform kas_private.admin_log(case when approve then 'approve_account' else 'reject_account' end, target, '{}'::jsonb);
end $$;

create function public.kas_school_request(school_code text) returns table(status text, school_name text)
language sql set search_path='' as $$ select * from kas_private.request_school(school_code) $$;
create function public.kas_school_teachers()
returns table(school_id uuid, user_id uuid, display_name text, email text, status text, created_at timestamptz)
language sql set search_path='' as $$ select * from kas_private.school_teacher_list() $$;
create function public.kas_teacher_review(school uuid, teacher uuid, approve boolean) returns void
language sql set search_path='' as $$ select kas_private.review_teacher(school, teacher, approve) $$;
create function public.kas_admin_approvals()
returns table(user_id uuid, display_name text, email text, account_role text, approval text, created_at timestamptz, schools text)
language sql set search_path='' as $$ select * from kas_private.admin_approvals() $$;
create function public.kas_admin_review(target uuid, approve boolean) returns void
language sql set search_path='' as $$ select kas_private.admin_review_account(target, approve) $$;

do $$
declare f regprocedure;
begin
 foreach f in array array[
   'kas_private.assign_school_code(uuid)','kas_private.owns_school(uuid)','kas_private.teaches_at(uuid)','kas_private.school_code_on_create()','kas_private.can_open_school()',
   'kas_private.request_school(text)','kas_private.school_teacher_list()','kas_private.review_teacher(uuid,uuid,boolean)',
   'kas_private.admin_approvals()','kas_private.admin_review_account(uuid,boolean)',
   'public.kas_school_request(text)','public.kas_school_teachers()','public.kas_teacher_review(uuid,uuid,boolean)',
   'public.kas_admin_approvals()','public.kas_admin_review(uuid,boolean)']::regprocedure[]
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
end $$;
grant execute on function kas_private.can_open_school(), kas_private.owns_school(uuid), kas_private.teaches_at(uuid), kas_private.request_school(text), kas_private.school_teacher_list(),
  kas_private.review_teacher(uuid,uuid,boolean), kas_private.admin_approvals(), kas_private.admin_review_account(uuid,boolean),
  public.kas_school_request(text), public.kas_school_teachers(), public.kas_teacher_review(uuid,uuid,boolean),
  public.kas_admin_approvals(), public.kas_admin_review(uuid,boolean) to authenticated;
