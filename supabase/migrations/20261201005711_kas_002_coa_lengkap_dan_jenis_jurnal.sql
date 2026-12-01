-- KAS 002: kelompok akun lengkap (HPP, pendapatan/beban lain), format kode MYOB,
-- akun induk & nonaktif, saldo normal, jurnal penyesuaian & penutup, template COA lengkap.
-- Applied to the hosted KAS project as version 20261201005711.

-- 1. Chart of Accounts ------------------------------------------------------
alter table public.chart_of_accounts drop constraint chart_of_accounts_kind_check;
alter table public.chart_of_accounts add constraint chart_of_accounts_kind_check
  check (kind in ('asset','liability','equity','revenue','cost_of_sales','expense','other_income','other_expense'));

alter table public.chart_of_accounts drop constraint chart_of_accounts_code_check;
alter table public.chart_of_accounts add constraint chart_of_accounts_code_check
  check (code ~ '^[0-9]-?[0-9]{2,11}$');

alter table public.chart_of_accounts
  add column is_header boolean not null default false,
  add column is_active boolean not null default true,
  add column normal_balance text;

update public.chart_of_accounts set normal_balance =
  case when kind in ('asset','cost_of_sales','expense','other_expense') then 'debit' else 'credit' end;

alter table public.chart_of_accounts
  alter column normal_balance set not null,
  add constraint chart_of_accounts_normal_balance_check check (normal_balance in ('debit','credit'));

create or replace function kas_private.default_normal_balance() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.normal_balance is null then
    new.normal_balance := case when new.kind in ('asset','cost_of_sales','expense','other_expense')
                               then 'debit' else 'credit' end;
  end if;
  return new;
end $$;

create trigger chart_of_accounts_normal_balance
before insert or update on public.chart_of_accounts
for each row execute function kas_private.default_normal_balance();

-- 2. Jenis jurnal --------------------------------------------------------------
alter table public.journal_entries drop constraint journal_entries_kind_check;
alter table public.journal_entries add constraint journal_entries_kind_check
  check (kind in ('opening','general','adjusting','closing','reversal'));

-- 3. Mesin posting (perluasan dari versi sebelumnya) ---------------------------
create or replace function kas_private.post(target uuid, request_id uuid, booked_on date, description text, items jsonb, entry_kind text, original uuid)
 returns uuid language plpgsql security definer set search_path to '' as $function$
declare period_locked boolean; existing public.journal_entries%rowtype; amount_dr numeric; amount_cr numeric;
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 perform 1 from public.companies where id=target for update;
 select * into existing from public.journal_entries where company_id=target and id=request_id;
 if found then
   if existing.entry_date is distinct from booked_on or existing.memo is distinct from description
     or existing.kind is distinct from entry_kind or existing.reverses is distinct from original
     or (original is null and (
       select jsonb_agg(jsonb_build_object('account_code',account_code,'debit',debit,'credit',credit) order by line_no)
       from public.journal_lines where company_id=target and entry_id=request_id
     ) is distinct from (
       select jsonb_agg(jsonb_build_object('account_code',x.value->>'account_code',
         'debit',(x.value->>'debit')::numeric,'credit',(x.value->>'credit')::numeric) order by x.ordinality)
       from jsonb_array_elements(items) with ordinality x
     )) then raise exception 'request_conflict'; end if;
   return request_id;
 end if;
 select locked into period_locked from public.accounting_periods where company_id=target
   and year=extract(year from booked_on) and month=extract(month from booked_on) for update;
 if not found then raise exception 'missing_period'; end if;
 if period_locked then raise exception 'locked_period'; end if;
 if original is not null then
   select jsonb_agg(jsonb_build_object('account_code',l.account_code,'debit',l.credit::text,'credit',l.debit::text) order by l.line_no)
     into items from public.journal_entries j join public.journal_lines l on (j.company_id,j.id)=(l.company_id,l.entry_id)
     where j.company_id=target and j.id=original and j.kind in ('general','adjusting') and booked_on>=j.entry_date
       and not exists (select 1 from public.journal_entries r where r.company_id=target and r.reverses=original);
   if items is null then raise exception 'invalid_original'; end if;
   entry_kind := 'reversal';
 elsif entry_kind not in ('general','opening','adjusting','closing') then raise exception 'invalid_kind';
 end if;
 if items is null or jsonb_typeof(items)<>'array' or jsonb_array_length(items) not between 2 and 200 then
   raise exception 'invalid_lines';
 end if;
 if exists (select 1 from jsonb_array_elements(items) x where
   coalesce(x->>'debit','') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$'
   or coalesce(x->>'credit','') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$') then raise exception 'invalid_amount'; end if;
 if original is null and exists (select 1 from jsonb_array_elements(items) x
   left join public.chart_of_accounts a on a.company_id=target and a.code=x->>'account_code'
   where a.code is null or a.is_header or not a.is_active) then raise exception 'invalid_account'; end if;
 if entry_kind='opening' and (extract(day from booked_on)<>1 or extract(month from booked_on)<>1
   or exists (select 1 from public.journal_entries where company_id=target)
   or exists (select 1 from jsonb_array_elements(items) x join public.chart_of_accounts a
      on a.company_id=target and a.code=x->>'account_code'
      where a.kind in ('revenue','cost_of_sales','expense','other_income','other_expense'))) then
   raise exception 'invalid_opening';
 end if;
 if entry_kind='closing' and not (extract(month from booked_on)=12 and extract(day from booked_on)=31) then
   raise exception 'invalid_closing';
 end if;
 if entry_kind<>'opening' and exists (select 1 from public.journal_entries
   where company_id=target and kind='opening' and entry_date>booked_on) then raise exception 'before_opening'; end if;
 select sum((x->>'debit')::numeric),sum((x->>'credit')::numeric) into amount_dr,amount_cr
 from jsonb_array_elements(items) x;
 if amount_dr<=0 or amount_dr<>amount_cr then raise exception 'unbalanced'; end if;
 insert into public.journal_entries(company_id,id,entry_date,memo,kind,reverses,created_by)
 values(target,request_id,booked_on,description,entry_kind,original,auth.uid());
 insert into public.journal_lines
 select target,request_id,x.ordinality,(x.value->>'account_code'),(x.value->>'debit')::numeric,(x.value->>'credit')::numeric
 from jsonb_array_elements(items) with ordinality x;
 if entry_kind='opening' then
   insert into public.opening_balances select target,request_id,line_no from public.journal_lines where company_id=target and entry_id=request_id;
 end if;
 perform kas_private.audit(target,'journal_'||entry_kind,jsonb_build_object('id',request_id,'reverses',original));
 return request_id;
end $function$;

-- RPC publik baru: posting dengan jenis jurnal (general / opening / adjusting / closing)
create or replace function public.kas_post_entry(target uuid, request_id uuid, booked_on date,
  description text, items jsonb, entry_kind text default 'general')
returns uuid language sql set search_path to '' as $$
  select kas_private.post(target,request_id,booked_on,description,items,entry_kind,null)
$$;

-- 4. Pengelolaan akun -------------------------------------------------------------
drop function public.kas_account(uuid,text,text,text,text);
drop function kas_private.add_account(uuid,text,text,text,text);

create function kas_private.add_account(target uuid, account_code text, name_id text, name_en text,
  account_kind text, header boolean default false, balance text default null)
returns void language plpgsql security definer set search_path to '' as $$
begin
 if not kas_private.can_company(target,'manage') then raise exception 'not_allowed'; end if;
 insert into public.chart_of_accounts(company_id,code,name,name_en,kind,is_header,normal_balance)
 values(target,account_code,name_id,name_en,account_kind,header,balance);
 perform kas_private.audit(target,'account_created',jsonb_build_object('code',account_code));
end $$;

create function public.kas_account(target uuid, account_code text, name_id text, name_en text,
  account_kind text, header boolean default false, balance text default null)
returns void language sql set search_path to '' as $$
  select kas_private.add_account(target,account_code,name_id,name_en,account_kind,header,balance)
$$;

create function kas_private.set_account_active(target uuid, account_code text, active boolean)
returns void language plpgsql security definer set search_path to '' as $$
begin
 if not kas_private.can_company(target,'manage') then raise exception 'not_allowed'; end if;
 update public.chart_of_accounts set is_active=active
 where company_id=target and code=account_code and not is_header;
 if not found then raise exception 'invalid_account'; end if;
 perform kas_private.audit(target, case when active then 'account_activated' else 'account_deactivated' end,
   jsonb_build_object('code',account_code));
end $$;

create function public.kas_account_active(target uuid, account_code text, active boolean)
returns void language sql set search_path to '' as $$
  select kas_private.set_account_active(target,account_code,active)
$$;

-- 5. Template Chart of Accounts lengkap (format kode MYOB) -------------------------
create or replace function kas_private.seed_company(target uuid, account_template text)
returns void language sql set search_path to '' as $function$
 insert into public.chart_of_accounts(company_id,code,name,name_en,kind,is_header,normal_balance)
 select target,a.code,a.id_name,a.en_name,a.kind,a.header,a.nb from (values
  ('1-0000','Aset','Assets','asset',true,null::text,'all'),
  ('1-1100','Kas','Cash on Hand','asset',false,null,'all'),
  ('1-1200','Bank','Cash at Bank','asset',false,null,'all'),
  ('1-1300','Piutang Usaha','Accounts Receivable','asset',false,null,'all'),
  ('1-1400','Perlengkapan','Supplies','asset',false,null,'all'),
  ('1-1500','Sewa Dibayar di Muka','Prepaid Rent','asset',false,null,'all'),
  ('1-1600','Asuransi Dibayar di Muka','Prepaid Insurance','asset',false,null,'all'),
  ('1-1700','Persediaan Barang Dagang','Merchandise Inventory','asset',false,null,'trading'),
  ('1-1700','Persediaan Barang Jadi','Finished Goods Inventory','asset',false,null,'manufacturing'),
  ('1-1710','Persediaan Bahan Baku','Raw Materials Inventory','asset',false,null,'manufacturing'),
  ('1-1720','Persediaan Barang Dalam Proses','Work in Process Inventory','asset',false,null,'manufacturing'),
  ('1-2100','Peralatan','Equipment','asset',false,null,'all'),
  ('1-2110','Akumulasi Penyusutan Peralatan','Accumulated Depreciation - Equipment','asset',false,'credit','all'),
  ('1-2200','Kendaraan','Vehicles','asset',false,null,'all'),
  ('1-2210','Akumulasi Penyusutan Kendaraan','Accumulated Depreciation - Vehicles','asset',false,'credit','all'),
  ('2-0000','Kewajiban','Liabilities','liability',true,null,'all'),
  ('2-1100','Utang Usaha','Accounts Payable','liability',false,null,'all'),
  ('2-1200','Utang Gaji','Salaries Payable','liability',false,null,'all'),
  ('2-1300','Pendapatan Diterima di Muka','Unearned Revenue','liability',false,null,'all'),
  ('2-2100','Utang Bank','Bank Loan','liability',false,null,'all'),
  ('3-0000','Ekuitas','Equity','equity',true,null,'all'),
  ('3-1000','Modal Pemilik','Owner''s Capital','equity',false,null,'all'),
  ('3-2000','Prive','Owner''s Drawings','equity',false,'debit','all'),
  ('3-8000','Laba Ditahan','Retained Earnings','equity',false,null,'all'),
  ('3-9000','Ikhtisar Laba Rugi','Income Summary','equity',false,null,'all'),
  ('4-0000','Pendapatan','Income','revenue',true,null,'all'),
  ('4-1000','Pendapatan Jasa','Service Revenue','revenue',false,null,'service'),
  ('4-1000','Penjualan','Sales','revenue',false,null,'goods'),
  ('4-1100','Retur Penjualan','Sales Returns','revenue',false,'debit','goods'),
  ('4-1200','Potongan Penjualan','Sales Discounts','revenue',false,'debit','goods'),
  ('5-0000','Harga Pokok Penjualan','Cost of Sales','cost_of_sales',true,null,'goods'),
  ('5-1000','Harga Pokok Penjualan','Cost of Goods Sold','cost_of_sales',false,null,'goods'),
  ('5-2000','Biaya Tenaga Kerja Langsung','Direct Labour','cost_of_sales',false,null,'manufacturing'),
  ('5-3000','Biaya Overhead Pabrik','Factory Overhead','cost_of_sales',false,null,'manufacturing'),
  ('6-0000','Beban','Expenses','expense',true,null,'all'),
  ('6-1000','Beban Gaji','Salaries Expense','expense',false,null,'all'),
  ('6-1100','Beban Sewa','Rent Expense','expense',false,null,'all'),
  ('6-1200','Beban Listrik, Air dan Telepon','Utilities Expense','expense',false,null,'all'),
  ('6-1300','Beban Perlengkapan','Supplies Expense','expense',false,null,'all'),
  ('6-1400','Beban Penyusutan Peralatan','Depreciation Expense - Equipment','expense',false,null,'all'),
  ('6-1500','Beban Penyusutan Kendaraan','Depreciation Expense - Vehicles','expense',false,null,'all'),
  ('6-1600','Beban Asuransi','Insurance Expense','expense',false,null,'all'),
  ('6-1900','Beban Operasional Lain-lain','Other Operating Expenses','expense',false,null,'all'),
  ('8-0000','Pendapatan Lain-lain','Other Income','other_income',true,null,'all'),
  ('8-1000','Pendapatan Bunga','Interest Income','other_income',false,null,'all'),
  ('9-0000','Beban Lain-lain','Other Expenses','other_expense',true,null,'all'),
  ('9-1000','Beban Administrasi Bank','Bank Charges','other_expense',false,null,'all'),
  ('9-2000','Beban Bunga','Interest Expense','other_expense',false,null,'all')
 ) as a(code,id_name,en_name,kind,header,nb,applies)
 where a.applies in ('all',account_template)
    or (a.applies='goods' and account_template in ('trading','manufacturing'))
$function$;

-- 6. Hak eksekusi ------------------------------------------------------------------
revoke execute on function kas_private.default_normal_balance() from public, anon;
revoke execute on function kas_private.add_account(uuid,text,text,text,text,boolean,text) from public, anon;
revoke execute on function kas_private.set_account_active(uuid,text,boolean) from public, anon;
revoke execute on function public.kas_post_entry(uuid,uuid,date,text,jsonb,text) from public, anon;
revoke execute on function public.kas_account(uuid,text,text,text,text,boolean,text) from public, anon;
revoke execute on function public.kas_account_active(uuid,text,boolean) from public, anon;

grant execute on function kas_private.add_account(uuid,text,text,text,text,boolean,text) to authenticated;
grant execute on function kas_private.set_account_active(uuid,text,boolean) to authenticated;
grant execute on function public.kas_post_entry(uuid,uuid,date,text,jsonb,text) to authenticated, service_role;
grant execute on function public.kas_account(uuid,text,text,text,text,boolean,text) to authenticated, service_role;
grant execute on function public.kas_account_active(uuid,text,boolean) to authenticated, service_role;
