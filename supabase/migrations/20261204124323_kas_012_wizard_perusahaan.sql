-- KAS 012: Wizard "Buat perusahaan baru" bergaya MYOB (Create New Company File).
-- 1. Informasi perusahaan: alamat, telepon, email, NPWP.
-- 2. Satu langkah membuat perusahaan (di sekolah baru atau sekolah milik sendiri), memasang daftar akun, dan membuka tahun buku.
-- 3. Ubah informasi perusahaan oleh admin sekolah, atau oleh siswa untuk perusahaan latihannya sendiri.

alter table public.companies
  add column address text not null default '' check (length(address) <= 240),
  add column phone text not null default '' check (length(phone) <= 40),
  add column email text not null default '' check (length(email) <= 120),
  add column tax_id text not null default '' check (length(tax_id) <= 40);

create function kas_private.create_company_file(company_name text, account_template text, fiscal_year integer, school_org uuid,
  school_name text, company_address text, company_phone text, company_email text, company_tax_id text)
returns uuid language plpgsql security definer set search_path='' as $$
declare org uuid := school_org; target uuid;
begin
 if auth.uid() is null then raise exception 'not_allowed'; end if;
 if length(btrim(coalesce(company_name,''))) not between 1 and 120 or account_template not in ('service','trading','manufacturing')
    or fiscal_year is null or fiscal_year not between 1900 and 9998
    or length(coalesce(company_address,'')) > 240 or length(coalesce(company_phone,'')) > 40
    or length(coalesce(company_email,'')) > 120 or length(coalesce(company_tax_id,'')) > 40
    or (org is null and length(btrim(coalesce(school_name,''))) not between 1 and 120) then
   raise exception 'invalid_input';
 end if;
 if org is null then
   insert into public.organizations(name,edition,owner_id) values(btrim(school_name),'education',auth.uid()) returning id into org;
   insert into public.schools(organization_id,name) values(org,btrim(school_name));
 end if;
 target := kas_private.create_company(btrim(company_name), account_template, 'education', org);
 update public.companies set address=btrim(coalesce(company_address,'')), phone=btrim(coalesce(company_phone,'')),
   email=btrim(coalesce(company_email,'')), tax_id=btrim(coalesce(company_tax_id,'')) where id=target;
 perform kas_private.open_year(target, fiscal_year);
 return target;
end $$;

create function kas_private.update_company_profile(target uuid, company_name text, company_address text, company_phone text,
  company_email text, company_tax_id text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not (kas_private.can_company(target,'manage') or (kas_private.can_company(target,'post')
    and exists (select 1 from public.companies where id=target and practice_student=auth.uid()))) then
   raise exception 'not_allowed';
 end if;
 if length(btrim(coalesce(company_name,''))) not between 1 and 120
    or length(coalesce(company_address,'')) > 240 or length(coalesce(company_phone,'')) > 40
    or length(coalesce(company_email,'')) > 120 or length(coalesce(company_tax_id,'')) > 40 then
   raise exception 'invalid_input';
 end if;
 update public.companies set name=btrim(company_name), address=btrim(coalesce(company_address,'')), phone=btrim(coalesce(company_phone,'')),
   email=btrim(coalesce(company_email,'')), tax_id=btrim(coalesce(company_tax_id,'')) where id=target;
 perform kas_private.audit(target,'company_updated',jsonb_build_object('name',btrim(company_name)));
end $$;

create function public.kas_company_file(company_name text, account_template text, fiscal_year integer, school_org uuid,
  school_name text, company_address text, company_phone text, company_email text, company_tax_id text)
returns uuid language sql set search_path='' as $$
 select kas_private.create_company_file(company_name, account_template, fiscal_year, school_org, school_name,
   company_address, company_phone, company_email, company_tax_id) $$;
create function public.kas_company_profile(target uuid, company_name text, company_address text, company_phone text,
  company_email text, company_tax_id text)
returns void language sql set search_path='' as $$
 select kas_private.update_company_profile(target, company_name, company_address, company_phone, company_email, company_tax_id) $$;

do $$
declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_catalog.pg_proc p
   where (p.pronamespace='kas_private'::regnamespace and p.proname in ('create_company_file','update_company_profile'))
      or (p.pronamespace='public'::regnamespace and p.proname in ('kas_company_file','kas_company_profile'))
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
end $$;
grant execute on function kas_private.create_company_file(text,text,integer,uuid,text,text,text,text,text),
  kas_private.update_company_profile(uuid,text,text,text,text,text),
  public.kas_company_file(text,text,integer,uuid,text,text,text,text,text),
  public.kas_company_profile(uuid,text,text,text,text,text) to authenticated;
