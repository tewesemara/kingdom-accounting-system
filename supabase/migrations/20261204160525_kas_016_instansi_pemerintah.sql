-- KAS 016: Tahap 5b blueprint KAS Education — akuntansi instansi pemerintah (SAP berbasis akrual, PP 71/2010).
-- 1. Template "government": bagan akun SKPD/pemda sederhana dengan akun LO (pendapatan-LO, beban) dan akun LRA
--    (pendapatan-LRA, belanja, estimasi perubahan SAL). Jenis akun baru: lra_revenue, lra_expense, lra_sal.
-- 2. Anggaran (APBD/DIPA) per akun LRA per tahun untuk Laporan Realisasi Anggaran.

alter table public.chart_of_accounts drop constraint chart_of_accounts_kind_check;
alter table public.chart_of_accounts add constraint chart_of_accounts_kind_check
  check (kind in ('asset','liability','equity','revenue','cost_of_sales','expense','other_income','other_expense',
                  'lra_revenue','lra_expense','lra_sal'));
alter table public.companies drop constraint companies_template_check;
alter table public.companies add constraint companies_template_check check (template in ('service','trading','manufacturing','government'));

create function kas_private.seed_government(target uuid) returns void
language sql set search_path='' as $$
 insert into public.chart_of_accounts(company_id,code,name,name_en,kind,is_header,normal_balance)
 select target,a.code,a.id_name,a.en_name,a.kind,a.header,a.nb from (values
  ('1-0000','Aset','Assets','asset',true,null::text),
  ('1-1100','Kas di Kas Daerah','Cash in Regional Treasury','asset',false,'debit'),
  ('1-1110','Kas di Bendahara Pengeluaran','Cash with Expenditure Treasurer','asset',false,'debit'),
  ('1-1120','Kas di Bendahara Penerimaan','Cash with Revenue Treasurer','asset',false,'debit'),
  ('1-1300','Piutang Pendapatan','Revenue Receivable','asset',false,'debit'),
  ('1-1400','Persediaan','Inventories','asset',false,'debit'),
  ('1-2100','Peralatan dan Mesin','Equipment and Machinery','asset',false,'debit'),
  ('1-2110','Akumulasi Penyusutan Peralatan dan Mesin','Accumulated Depreciation - Equipment','asset',false,'credit'),
  ('1-2200','Gedung dan Bangunan','Buildings','asset',false,'debit'),
  ('1-2210','Akumulasi Penyusutan Gedung dan Bangunan','Accumulated Depreciation - Buildings','asset',false,'credit'),
  ('2-0000','Kewajiban','Liabilities','liability',true,null),
  ('2-1100','Utang Belanja','Expenditure Payable','liability',false,'credit'),
  ('2-1200','Pendapatan Diterima di Muka','Unearned Revenue','liability',false,'credit'),
  ('2-1300','Utang Perhitungan Fihak Ketiga (PFK)','Third-Party Withholdings Payable','liability',false,'credit'),
  ('3-0000','Ekuitas','Equity','equity',true,null),
  ('3-1000','Ekuitas','Equity','equity',false,'credit'),
  ('3-2000','Surplus/Defisit-LO','Operational Surplus/Deficit','equity',false,'credit'),
  ('4-0000','Pendapatan-LO','Operational Revenue','revenue',true,null),
  ('4-1000','Pendapatan Pajak Daerah-LO','Regional Tax Revenue (LO)','revenue',false,'credit'),
  ('4-2000','Pendapatan Retribusi Daerah-LO','Regional Levy Revenue (LO)','revenue',false,'credit'),
  ('4-3000','Pendapatan Transfer-LO','Transfer Revenue (LO)','revenue',false,'credit'),
  ('6-0000','Beban','Expenses','expense',true,null),
  ('6-1000','Beban Pegawai','Employee Expense','expense',false,'debit'),
  ('6-2000','Beban Barang dan Jasa','Goods and Services Expense','expense',false,'debit'),
  ('6-3000','Beban Penyusutan','Depreciation Expense','expense',false,'debit'),
  ('6-4000','Beban Persediaan','Inventory Expense','expense',false,'debit'),
  ('7-0000','Pendapatan-LRA','Budgetary Revenue','lra_revenue',true,null),
  ('7-1000','Pendapatan Pajak Daerah-LRA','Regional Tax Revenue (LRA)','lra_revenue',false,'credit'),
  ('7-2000','Pendapatan Retribusi Daerah-LRA','Regional Levy Revenue (LRA)','lra_revenue',false,'credit'),
  ('7-3000','Pendapatan Transfer-LRA','Transfer Revenue (LRA)','lra_revenue',false,'credit'),
  ('8-0000','Belanja','Expenditure','lra_expense',true,null),
  ('8-1000','Belanja Pegawai','Employee Expenditure','lra_expense',false,'debit'),
  ('8-2000','Belanja Barang dan Jasa','Goods and Services Expenditure','lra_expense',false,'debit'),
  ('8-3000','Belanja Modal','Capital Expenditure','lra_expense',false,'debit'),
  ('9-0000','Akun Penghubung Anggaran','Budgetary Clearing','lra_sal',true,null),
  ('9-1000','Estimasi Perubahan SAL','Estimated Change in Budget Surplus','lra_sal',false,'credit')
 ) as a(code,id_name,en_name,kind,header,nb)
$$;

create or replace function kas_private.seed_company(target uuid, account_template text)
returns void language plpgsql set search_path='' as $$
begin
 if account_template not in ('service','trading','manufacturing','government') then raise exception 'invalid_input'; end if;
 if account_template = 'government' then
   perform kas_private.seed_government(target);
 else
   perform kas_private.seed_base(target, account_template);
   perform kas_private.seed_extra(target, account_template);
 end if;
end $$;

create or replace function kas_private.create_company(company_name text, account_template text, edition_name text, school_org uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare org uuid := school_org; target uuid;
begin
 if auth.uid() is null or edition_name is distinct from 'education' then raise exception 'not_allowed'; end if;
 if account_template not in ('service','trading','manufacturing','government') then raise exception 'invalid_input'; end if;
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
   insert into public.organizations(name,edition,owner_id) values(btrim(school_name),'education',auth.uid()) returning id into org;
   insert into public.schools(organization_id,name) values(org,btrim(school_name));
 end if;
 target := kas_private.create_company(btrim(company_name), account_template, 'education', org);
 update public.companies set address=btrim(coalesce(company_address,'')), phone=btrim(coalesce(company_phone,'')),
   email=btrim(coalesce(company_email,'')), tax_id=btrim(coalesce(company_tax_id,'')) where id=target;
 perform kas_private.open_year(target, fiscal_year);
 return target;
end $$;

-- 2. Anggaran -----------------------------------------------------------------------------------
create table public.government_budgets (
  company_id uuid not null,
  year integer not null check (year between 1900 and 9998),
  account_code text not null,
  amount numeric(20,2) not null check (amount > 0),
  primary key (company_id, year, account_code),
  foreign key (company_id, account_code) references public.chart_of_accounts(company_id, code)
);
alter table public.government_budgets enable row level security;
revoke all on public.government_budgets from public, anon, authenticated;
grant select on public.government_budgets to authenticated;
create policy tenant_read on public.government_budgets for select to authenticated using (kas_private.can_company(company_id,'read'));

create function kas_private.set_budget(target uuid, budget_year integer, account text, value numeric) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 if budget_year is null or budget_year not between 1900 and 9998 or value is null or value < 0 or scale(value) > 2 then raise exception 'invalid_input'; end if;
 if not exists (select 1 from public.chart_of_accounts where company_id=target and code=account and not is_header
    and kind in ('lra_revenue','lra_expense')) then raise exception 'invalid_account'; end if;
 if value = 0 then
   delete from public.government_budgets where company_id=target and year=budget_year and account_code=account;
 else
   insert into public.government_budgets values (target, budget_year, account, value)
   on conflict (company_id, year, account_code) do update set amount=excluded.amount;
 end if;
 perform kas_private.audit(target,'budget_set',jsonb_build_object('year',budget_year,'account',account,'amount',value));
end $$;

create function public.kas_budget_set(target uuid, budget_year integer, account text, value numeric)
returns void language sql set search_path='' as $$ select kas_private.set_budget(target, budget_year, account, value) $$;

revoke all on function kas_private.seed_government(uuid) from public, anon, authenticated;
revoke all on function kas_private.set_budget(uuid,integer,text,numeric) from public, anon, authenticated;
revoke all on function public.kas_budget_set(uuid,integer,text,numeric) from public, anon, authenticated;
grant execute on function kas_private.set_budget(uuid,integer,text,numeric), public.kas_budget_set(uuid,integer,text,numeric) to authenticated;
