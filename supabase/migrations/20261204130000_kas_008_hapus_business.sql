-- KAS 008: Business Edition dihapus dari KAS. KAS menjadi aplikasi Education saja;
-- produk bisnis akan dibangun terpisah dengan repo dan database sendiri.
-- Mesin akuntansi (jurnal, buku besar, laporan, periode, audit) tetap dipakai Education.

-- 1. Hapus data Business ---------------------------------------------------------------
create temporary table business_companies as
 select c.id from public.companies c join public.organizations o on o.id = c.organization_id where o.edition = 'business';

delete from public.audit_logs where company_id in (select id from business_companies);
delete from public.opening_balances where company_id in (select id from business_companies);
delete from public.journal_lines where company_id in (select id from business_companies);
delete from public.journal_entries where company_id in (select id from business_companies);
delete from public.chart_of_accounts where company_id in (select id from business_companies);
delete from public.accounting_periods where company_id in (select id from business_companies);
delete from public.fiscal_years where company_id in (select id from business_companies);
delete from public.company_members where company_id in (select id from business_companies);
delete from public.company_settings where company_id in (select id from business_companies);
delete from public.companies where id in (select id from business_companies);
delete from public.organizations where edition = 'business';
update public.profiles set edition = 'education' where edition <> 'education';
drop table business_companies;

-- 2. Setup Assistant dan peran bisnis -----------------------------------------------------
drop function public.kas_setup(uuid,jsonb);
drop function public.kas_setup_complete(uuid);
drop function public.kas_member(uuid,uuid,text);
drop function public.kas_member_email(uuid,text,text);
drop function public.kas_member_remove(uuid,uuid);
drop function public.kas_members(uuid);
drop function kas_private.save_setup(uuid,jsonb);
drop function kas_private.complete_setup(uuid);
drop function kas_private.set_member_email(uuid,text,text);
drop function kas_private.set_member(uuid,uuid,text);
drop function kas_private.remove_member(uuid,uuid);
drop function kas_private.company_members(uuid);
drop trigger company_settings_row on public.companies;
drop function kas_private.company_settings_row();
drop table public.company_settings;

delete from public.company_members where role_id in ('owner','manager','accountant','cashier','staff','auditor','viewer');
delete from public.role_permissions where role_id in ('owner','manager','accountant','cashier','staff','auditor','viewer');
delete from public.roles where id in ('owner','manager','accountant','cashier','staff','auditor','viewer');

-- 3. Hanya Education dan tiga template kurikulum (jasa, dagang, manufaktur) -----------------
alter table public.profiles drop constraint profiles_edition_check;
alter table public.profiles add constraint profiles_edition_check check (edition = 'education');
alter table public.profiles alter column edition set default 'education';
alter table public.organizations drop constraint organizations_edition_check;
alter table public.organizations add constraint organizations_edition_check check (edition = 'education');
alter table public.companies drop constraint companies_template_check;
alter table public.companies add constraint companies_template_check check (template in ('service','trading','manufacturing'));

create or replace function kas_private.update_profile() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.profiles(id,display_name,edition) values (
   new.id, left(coalesce(nullif(btrim(new.raw_user_meta_data->>'display_name'),''),'KAS'),120), 'education');
 return new;
end $$;

create or replace function kas_private.seed_company(target uuid, account_template text)
returns void language plpgsql set search_path='' as $$
begin
 if account_template not in ('service','trading','manufacturing') then raise exception 'invalid_input'; end if;
 perform kas_private.seed_base(target, account_template);
end $$;

create or replace function kas_private.create_company(company_name text, account_template text, edition_name text, school_org uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare org uuid := school_org; target uuid;
begin
 if auth.uid() is null or edition_name is distinct from 'education' then raise exception 'not_allowed'; end if;
 if account_template not in ('service','trading','manufacturing') then raise exception 'invalid_input'; end if;
 if org is null then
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

create or replace function kas_private.admin_update_user(target uuid, new_name text, new_edition text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.admin_can_manage(target) then raise exception 'not_allowed'; end if;
 if coalesce(new_edition,'education') <> 'education' or length(btrim(coalesce(new_name,''))) not between 1 and 120 then
   raise exception 'invalid_input';
 end if;
 update public.profiles set display_name = btrim(new_name) where id = target;
 if not found then raise exception 'user_not_found'; end if;
 perform kas_private.admin_log('user_updated', target, '{}'::jsonb);
end $$;
