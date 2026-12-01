-- KAS 004: Company Setup Assistant, industry COA templates, blueprint business roles,
-- member management by email, and Admin KAS level for the owner console.

-- 1. Business roles from the blueprint -------------------------------------------
insert into public.roles values ('manager'),('cashier'),('staff'),('auditor');
insert into public.role_permissions values
 ('manager','read'),('manager','post'),
 ('cashier','read'),('cashier','post'),
 ('staff','read'),('staff','post'),
 ('auditor','read');

create or replace function kas_private.set_member(target uuid, member uuid, member_role text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'manage')
    or member_role not in ('manager','accountant','cashier','staff','auditor','viewer')
    or member = auth.uid()
    or not exists (select 1 from public.companies c join public.organizations o on o.id=c.organization_id
      where c.id=target and o.edition='business') then raise exception 'not_allowed'; end if;
 if not exists (select 1 from public.profiles where id=member) then raise exception 'user_not_found'; end if;
 insert into public.company_members values(target,member,member_role)
 on conflict (company_id,user_id) do update set role_id=excluded.role_id
 where public.company_members.role_id in ('manager','accountant','cashier','staff','auditor','viewer');
 if found then perform kas_private.audit(target,'member_set',jsonb_build_object('user_id',member,'role',member_role)); end if;
end $$;

create function kas_private.set_member_email(target uuid, member_email text, member_role text)
returns void language plpgsql security definer set search_path='' as $$
declare member uuid;
begin
 if not kas_private.can_company(target,'manage') then raise exception 'not_allowed'; end if;
 select u.id into member from auth.users u join public.profiles p on p.id=u.id
 where lower(u.email)=lower(btrim(member_email));
 if member is null then raise exception 'user_not_found'; end if;
 perform kas_private.set_member(target,member,member_role);
end $$;

create function kas_private.remove_member(target uuid, member uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'manage') then raise exception 'not_allowed'; end if;
 delete from public.company_members where company_id=target and user_id=member
   and role_id in ('manager','accountant','cashier','staff','auditor','viewer');
 if not found then raise exception 'not_allowed'; end if;
 perform kas_private.audit(target,'member_removed',jsonb_build_object('user_id',member));
end $$;

create function kas_private.company_members(target uuid)
returns table(user_id uuid, display_name text, role_id text)
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'read') then raise exception 'not_allowed'; end if;
 return query select m.user_id, p.display_name, m.role_id
 from public.company_members m join public.profiles p on p.id=m.user_id
 where m.company_id=target order by p.display_name;
end $$;

-- 2. Industry templates -------------------------------------------------------------
alter table public.companies drop constraint companies_template_check;
alter table public.companies add constraint companies_template_check
  check (template in ('service','trading','manufacturing','hotel','restaurant','travel','general'));

alter function kas_private.seed_company(uuid,text) rename to seed_base;

create function kas_private.seed_company(target uuid, account_template text)
returns void language plpgsql set search_path='' as $$
begin
 perform kas_private.seed_base(target, case account_template
   when 'restaurant' then 'trading'
   when 'hotel' then 'service' when 'travel' then 'service' when 'general' then 'service'
   else account_template end);
 if account_template = 'general' then
   update public.chart_of_accounts set name='Pendapatan Usaha', name_en='Operating Revenue'
   where company_id=target and code='4-1000';
 elsif account_template = 'restaurant' then
   update public.chart_of_accounts set name='Penjualan Makanan dan Minuman', name_en='Food and Beverage Sales'
   where company_id=target and code='4-1000';
   update public.chart_of_accounts set name='Persediaan Bahan Makanan dan Minuman', name_en='Food and Beverage Inventory'
   where company_id=target and code='1-1700';
   update public.chart_of_accounts set name='HPP Makanan dan Minuman', name_en='Food and Beverage Cost'
   where company_id=target and code='5-1000';
 elsif account_template in ('hotel','travel') then
   update public.chart_of_accounts
   set name = case account_template when 'hotel' then 'Pendapatan Kamar' else 'Pendapatan Paket Tur' end,
       name_en = case account_template when 'hotel' then 'Room Revenue' else 'Tour Package Revenue' end
   where company_id=target and code='4-1000';
   insert into public.chart_of_accounts(company_id,code,name,name_en,kind,is_header,normal_balance)
   select target,a.code,a.id_name,a.en_name,a.kind,a.header,null from (values
     ('hotel','1-1700','Persediaan Makanan dan Minuman','Food and Beverage Inventory','asset',false),
     ('hotel','4-1100','Pendapatan Makanan dan Minuman','Food and Beverage Revenue','revenue',false),
     ('hotel','4-1200','Pendapatan Layanan Lain','Other Guest Services Revenue','revenue',false),
     ('hotel','5-0000','Harga Pokok Penjualan','Cost of Sales','cost_of_sales',true),
     ('hotel','5-1000','HPP Makanan dan Minuman','Food and Beverage Cost','cost_of_sales',false),
     ('hotel','5-2000','Biaya Langsung Kamar','Rooms Direct Cost','cost_of_sales',false),
     ('travel','4-1100','Pendapatan Tiket dan Reservasi','Ticketing and Reservation Revenue','revenue',false),
     ('travel','4-1200','Pendapatan Komisi','Commission Revenue','revenue',false),
     ('travel','5-0000','Biaya Langsung','Cost of Sales','cost_of_sales',true),
     ('travel','5-1000','Biaya Paket Tur','Tour Package Cost','cost_of_sales',false),
     ('travel','5-2000','Biaya Tiket dan Akomodasi','Ticket and Accommodation Cost','cost_of_sales',false),
     ('travel','6-1700','Beban Bahan Bakar dan Transportasi','Fuel and Transport Expense','expense',false)
   ) as a(template,code,id_name,en_name,kind,header)
   where a.template = account_template;
 end if;
end $$;

-- 3. Company Setup Assistant -------------------------------------------------------
create table public.company_settings (
  company_id uuid primary key references public.companies on delete cascade,
  legal_name text check (length(legal_name) <= 160),
  address text check (length(address) <= 500),
  tax_id text check (length(tax_id) <= 40),
  phone text check (length(phone) <= 40),
  email text check (length(email) <= 160),
  currency text not null default 'IDR' check (currency ~ '^[A-Z]{3}$'),
  tax_registered boolean not null default false,
  vat_rate numeric(5,2) not null default 11 check (vat_rate between 0 and 100),
  setup_step integer not null default 1 check (setup_step between 1 and 9),
  setup_completed_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.company_settings enable row level security;
revoke all on public.company_settings from public, anon, authenticated;
grant select on public.company_settings to authenticated;
create policy tenant_read on public.company_settings for select to authenticated
  using (kas_private.can_company(company_id,'read') or (select kas_private.is_admin()));

create function kas_private.company_settings_row() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.company_settings(company_id, setup_step, setup_completed_at)
 values (new.id, case when new.practice_class is null then 1 else 9 end,
         case when new.practice_class is null then null else now() end);
 return new;
end $$;
create trigger company_settings_row after insert on public.companies
for each row execute function kas_private.company_settings_row();

insert into public.company_settings(company_id, setup_step, setup_completed_at)
select c.id, case when c.practice_class is null then 1 else 9 end,
       case when c.practice_class is null then null else now() end
from public.companies c on conflict do nothing;

create function kas_private.save_setup(target uuid, info jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'manage') then raise exception 'not_allowed'; end if;
 if info ? 'name' then
   update public.companies set name=btrim(info->>'name') where id=target;
 end if;
 update public.company_settings set
   legal_name = case when info ? 'legal_name' then nullif(btrim(info->>'legal_name'),'') else legal_name end,
   address = case when info ? 'address' then nullif(btrim(info->>'address'),'') else address end,
   tax_id = case when info ? 'tax_id' then nullif(btrim(info->>'tax_id'),'') else tax_id end,
   phone = case when info ? 'phone' then nullif(btrim(info->>'phone'),'') else phone end,
   email = case when info ? 'email' then nullif(btrim(info->>'email'),'') else email end,
   currency = case when info ? 'currency' then upper(btrim(info->>'currency')) else currency end,
   tax_registered = case when info ? 'tax_registered' then (info->>'tax_registered')::boolean else tax_registered end,
   vat_rate = case when info ? 'vat_rate' then (info->>'vat_rate')::numeric else vat_rate end,
   setup_step = case when info ? 'step' then greatest(setup_step, (info->>'step')::integer) else setup_step end,
   updated_at = now()
 where company_id=target;
 perform kas_private.audit(target,'setup_saved',info - 'address' - 'phone' - 'email' - 'tax_id');
end $$;

create function kas_private.complete_setup(target uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'manage') then raise exception 'not_allowed'; end if;
 if not exists (select 1 from public.fiscal_years where company_id=target) then raise exception 'missing_period'; end if;
 update public.company_settings set setup_completed_at=now(), setup_step=9, updated_at=now()
 where company_id=target and setup_completed_at is null;
 if found then perform kas_private.audit(target,'setup_completed','{}'::jsonb); end if;
end $$;

-- 4. Admin KAS level ---------------------------------------------------------------
alter table kas_private.platform_admins add column level text not null default 'super_admin'
  check (level in ('super_admin','admin'));

create function kas_private.admin_level() returns text
language sql stable security definer set search_path='' as $$
 select level from kas_private.platform_admins where user_id=(select auth.uid())
$$;

create function kas_private.admin_set(member_email text, member_level text)
returns void language plpgsql security definer set search_path='' as $$
declare member uuid; target_email text := lower(btrim(member_email));
begin
 if kas_private.admin_level() is distinct from 'super_admin' then raise exception 'not_allowed'; end if;
 if exists (select 1 from kas_private.platform_owner_emails where email=target_email) then raise exception 'not_allowed'; end if;
 select u.id into member from auth.users u join public.profiles p on p.id=u.id where lower(u.email)=target_email;
 if member is null then raise exception 'user_not_found'; end if;
 if member = auth.uid() then raise exception 'not_allowed'; end if;
 if member_level is null then
   delete from kas_private.platform_admins where user_id=member;
 elsif member_level in ('super_admin','admin') then
   insert into kas_private.platform_admins(user_id,level) values(member,member_level)
   on conflict (user_id) do update set level=excluded.level;
 else raise exception 'not_allowed';
 end if;
end $$;

drop function public.kas_admin_users();
drop function kas_private.admin_users();
create function kas_private.admin_users()
returns table(user_id uuid, email text, display_name text, edition text, confirmed boolean,
              created_at timestamptz, last_sign_in_at timestamptz, last_activity timestamptz,
              companies bigint, journals bigint, is_admin boolean, admin_level text, roles text[])
language plpgsql stable security definer set search_path = '' as $$
begin
  if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
  return query
  select p.id, u.email::text, p.display_name, p.edition, u.email_confirmed_at is not null,
         u.created_at, u.last_sign_in_at,
         greatest((select max(a.occurred_at) from public.activity_logs a where a.user_id = p.id),
                  (select max(l.occurred_at) from public.audit_logs l where l.actor_id = p.id)),
         (select count(*) from public.company_members m where m.user_id = p.id),
         (select count(*) from public.journal_entries j where j.created_by = p.id),
         pa.user_id is not null, pa.level,
         coalesce((select array_agg(distinct m.role_id order by m.role_id) from public.company_members m where m.user_id = p.id), '{}')
  from public.profiles p left join auth.users u on u.id = p.id
  left join kas_private.platform_admins pa on pa.user_id = p.id
  order by u.created_at desc nulls last;
end $$;

-- 5. Public RPC wrappers -----------------------------------------------------------
create function public.kas_admin_users()
returns table(user_id uuid, email text, display_name text, edition text, confirmed boolean,
              created_at timestamptz, last_sign_in_at timestamptz, last_activity timestamptz,
              companies bigint, journals bigint, is_admin boolean, admin_level text, roles text[])
language sql stable set search_path = '' as $$ select * from kas_private.admin_users() $$;
create function public.kas_admin_level() returns text
language sql stable set search_path = '' as $$ select kas_private.admin_level() $$;
create function public.kas_admin_set(member_email text, member_level text default 'admin')
returns void language sql set search_path = '' as $$ select kas_private.admin_set(member_email, member_level) $$;
create function public.kas_member_email(target uuid, member_email text, member_role text)
returns void language sql set search_path = '' as $$ select kas_private.set_member_email(target, member_email, member_role) $$;
create function public.kas_member_remove(target uuid, member uuid)
returns void language sql set search_path = '' as $$ select kas_private.remove_member(target, member) $$;
create function public.kas_members(target uuid)
returns table(user_id uuid, display_name text, role_id text)
language sql stable set search_path = '' as $$ select * from kas_private.company_members(target) $$;
create function public.kas_setup(target uuid, info jsonb)
returns void language sql set search_path = '' as $$ select kas_private.save_setup(target, info) $$;
create function public.kas_setup_complete(target uuid)
returns void language sql set search_path = '' as $$ select kas_private.complete_setup(target) $$;

-- 6. Execute privileges ------------------------------------------------------------
do $$
declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_catalog.pg_proc p
   where (p.pronamespace='kas_private'::regnamespace and p.proname in ('set_member_email','remove_member','company_members',
          'save_setup','complete_setup','admin_level','admin_set','admin_users','seed_company','seed_base','company_settings_row'))
      or (p.pronamespace='public'::regnamespace and p.proname in ('kas_admin_users','kas_admin_level','kas_admin_set',
          'kas_member_email','kas_member_remove','kas_members','kas_setup','kas_setup_complete'))
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
end $$;
grant execute on function kas_private.set_member_email(uuid,text,text), kas_private.remove_member(uuid,uuid),
  kas_private.company_members(uuid), kas_private.save_setup(uuid,jsonb), kas_private.complete_setup(uuid),
  kas_private.admin_level(), kas_private.admin_set(text,text), kas_private.admin_users() to authenticated;
grant execute on function public.kas_admin_users(), public.kas_admin_level(), public.kas_admin_set(text,text),
  public.kas_member_email(uuid,text,text), public.kas_member_remove(uuid,uuid), public.kas_members(uuid),
  public.kas_setup(uuid,jsonb), public.kas_setup_complete(uuid) to authenticated;
