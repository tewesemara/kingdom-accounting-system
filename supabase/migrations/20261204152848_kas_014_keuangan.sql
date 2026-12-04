-- KAS 014: Tahap 4b blueprint KAS Education — akuntansi keuangan.
-- 1. Akun tambahan: Utang Bunga, Utang Obligasi, Diskonto dan Premium Obligasi.
-- 2. Dana kas kecil (sistem dana tetap/imprest): bukti pengeluaran dan pengisian kembali otomatis.
-- 3. Saldo akun per tanggal (untuk rekonsiliasi bank).
-- 4. Aset tetap: daftar aset, jadwal penyusutan (garis lurus, saldo menurun ganda, jumlah angka tahun), posting penyusutan.

-- 1. Akun tambahan --------------------------------------------------------------------------
create or replace function kas_private.seed_extra(target uuid, account_template text) returns void
language sql set search_path='' as $$
 insert into public.chart_of_accounts(company_id,code,name,name_en,kind,is_header,normal_balance)
 select target,a.code,a.id_name,a.en_name,a.kind,false,a.nb from (values
   ('1-1110','Kas Kecil','Petty Cash','asset',null::text,'all'),
   ('5-1100','Pembelian','Purchases','cost_of_sales',null,'trading'),
   ('5-1200','Retur Pembelian','Purchase Returns','cost_of_sales','credit','trading'),
   ('5-1300','Potongan Pembelian','Purchase Discounts','cost_of_sales','credit','trading'),
   ('5-1400','Beban Angkut Pembelian','Freight In','cost_of_sales',null,'trading'),
   ('6-1700','Beban Angkut Penjualan','Freight Out','expense',null,'trading'),
   ('2-1400','Utang Bunga','Interest Payable','liability',null,'all'),
   ('2-2200','Utang Obligasi','Bonds Payable','liability',null,'all'),
   ('2-2210','Diskonto Obligasi','Discount on Bonds Payable','liability','debit','all'),
   ('2-2220','Premium Obligasi','Premium on Bonds Payable','liability',null,'all')
 ) as a(code,id_name,en_name,kind,nb,applies)
 where (a.applies = 'all' or a.applies = account_template)
   and not exists (select 1 from public.chart_of_accounts c where c.company_id=target and c.code=a.code)
$$;
select kas_private.seed_extra(id, template) from public.companies;

-- Saldo akun (debit − kredit) sampai tanggal tertentu.
create function public.kas_account_balance(target uuid, account text, through_date date)
returns text language sql stable set search_path='' as $$
 select coalesce(sum(l.debit-l.credit),0)::numeric(20,2)::text
 from public.journal_lines l join public.journal_entries j on (j.company_id,j.id)=(l.company_id,l.entry_id)
 where l.company_id=target and l.account_code=account and j.entry_date<=through_date
$$;

-- 2. Dana kas kecil ----------------------------------------------------------------------------
create table public.petty_cash_vouchers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies,
  voucher_date date not null,
  voucher_no text not null default '' check (length(voucher_no) <= 20),
  memo text not null check (length(btrim(memo)) between 1 and 240),
  account_code text not null,
  amount numeric(20,2) not null check (amount > 0),
  replenished_entry uuid,
  created_at timestamptz not null default now(),
  foreign key (company_id, account_code) references public.chart_of_accounts(company_id, code)
);
create index petty_cash_vouchers_company_idx on public.petty_cash_vouchers(company_id, voucher_date);

create function kas_private.petty_add(target uuid, on_date date, voucher text, note text, account text, value numeric)
returns uuid language plpgsql security definer set search_path='' as $$
declare created uuid;
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 if on_date is null or value is null or value <= 0 or scale(value) > 2 or length(btrim(coalesce(note,''))) not between 1 and 240
    or length(coalesce(voucher,'')) > 20 then raise exception 'invalid_input'; end if;
 if account like '1-11%' or account like '1-12%' or not exists (select 1 from public.chart_of_accounts
    where company_id=target and code=account and not is_header and is_active) then raise exception 'invalid_account'; end if;
 insert into public.petty_cash_vouchers(company_id,voucher_date,voucher_no,memo,account_code,amount)
 values (target,on_date,btrim(coalesce(voucher,'')),btrim(note),account,value) returning id into created;
 return created;
end $$;

create function kas_private.petty_delete(target uuid, voucher uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 delete from public.petty_cash_vouchers where id=voucher and company_id=target and replenished_entry is null;
 if not found then raise exception 'invalid_input'; end if;
end $$;

-- Pengisian kembali: debit akun beban sesuai bukti, kredit Kas/Bank; saldo Kas Kecil tetap (imprest).
create function kas_private.petty_replenish(target uuid, on_date date, cash_account text)
returns uuid language plpgsql security definer set search_path='' as $$
declare entry uuid := gen_random_uuid(); items jsonb; total numeric;
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 if cash_account not in ('1-1100','1-1200') or on_date is null then raise exception 'invalid_input'; end if;
 select jsonb_agg(jsonb_build_object('account_code',account_code,'debit',amount::text,'credit','0') order by account_code), sum(amount)
   into items, total
 from (select account_code, sum(amount) amount from public.petty_cash_vouchers
       where company_id=target and replenished_entry is null and voucher_date<=on_date group by account_code) v;
 if items is null then raise exception 'nothing_to_post'; end if;
 items := items || jsonb_build_array(jsonb_build_object('account_code',cash_account,'debit','0','credit',total::text));
 perform kas_private.post(target, entry, on_date, 'Pengisian kembali dana kas kecil', items, 'general', null);
 update public.petty_cash_vouchers set replenished_entry=entry
 where company_id=target and replenished_entry is null and voucher_date<=on_date;
 return entry;
end $$;

create function public.kas_petty_status(target uuid, through_date date)
returns table(fund text, spent text, on_hand text) language sql stable set search_path='' as $$
 with f as (select public.kas_account_balance(target,'1-1110',through_date)::numeric fund),
      s as (select coalesce(sum(amount),0) spent from public.petty_cash_vouchers
            where company_id=target and replenished_entry is null and voucher_date<=through_date)
 select f.fund::numeric(20,2)::text, s.spent::numeric(20,2)::text, (f.fund-s.spent)::numeric(20,2)::text from f, s
$$;

-- 4. Aset tetap ---------------------------------------------------------------------------------
create table public.fixed_assets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies,
  code text not null check (code ~ '^[A-Za-z0-9._-]{1,20}$'),
  name text not null check (length(btrim(name)) between 1 and 120),
  acquired_on date not null,
  cost numeric(20,2) not null check (cost > 0),
  residual numeric(20,2) not null default 0 check (residual >= 0),
  life_years integer not null check (life_years between 1 and 50),
  method text not null check (method in ('straight_line','declining','sum_years')),
  asset_account text not null,
  accum_account text not null,
  expense_account text not null,
  created_at timestamptz not null default now(),
  check (residual < cost),
  unique (company_id, code),
  unique (company_id, id)
);
create table public.fixed_asset_postings (
  company_id uuid not null,
  asset_id uuid not null,
  year integer not null,
  entry_id uuid not null,
  amount numeric(20,2) not null,
  primary key (asset_id, year),
  foreign key (company_id, asset_id) references public.fixed_assets(company_id, id)
);
do $$
declare t text;
begin
 foreach t in array array['petty_cash_vouchers','fixed_assets','fixed_asset_postings'] loop
   execute format('alter table public.%I enable row level security', t);
   execute format('revoke all on public.%I from public, anon, authenticated', t);
   execute format('grant select on public.%I to authenticated', t);
   execute format('create policy tenant_read on public.%I for select to authenticated using (kas_private.can_company(company_id,''read''))', t);
 end loop;
end $$;

-- Jadwal penyusutan per tahun kalender. Tahun pertama dihitung per bulan sejak bulan perolehan;
-- tahun-aset dibagi ke tahun kalender sesuai bulan. Pembulatan ke rupiah sen, selisih masuk tahun terakhir.
create function kas_private.depreciation_schedule(cost numeric, residual numeric, life integer, method text, acquired date)
returns table(year integer, amount numeric) language plpgsql immutable set search_path='' as $$
declare base numeric := cost - residual; m integer := 13 - extract(month from acquired)::integer;
  a numeric[] := '{}'; k integer; bv numeric := cost; d numeric; total numeric := 0; j integer; value numeric; last_year integer;
begin
 for k in 1..life loop
   if method = 'straight_line' then d := base / life;
   elsif method = 'sum_years' then d := base * (life - k + 1) / (life * (life + 1) / 2.0);
   else
     d := bv * 2 / life;
     if k = life or bv - d < residual then d := greatest(bv - residual, 0); end if;
     bv := bv - d;
   end if;
   a := a || d;
 end loop;
 last_year := case when m = 12 then life - 1 else life end;
 for j in 0..last_year loop
   value := (case when j >= 1 then (12 - m) / 12.0 * a[j] else 0 end) + (case when j < life then m / 12.0 * a[j + 1] else 0 end);
   if j = last_year then value := base - total; else value := round(value, 2); end if;
   total := total + value;
   year := extract(year from acquired)::integer + j; amount := value;
   return next;
 end loop;
end $$;

create function kas_private.save_asset(target uuid, asset_code text, asset_name text, acquired date, asset_cost numeric,
  asset_residual numeric, life integer, asset_method text, asset_acct text, accum_acct text, expense_acct text)
returns uuid language plpgsql security definer set search_path='' as $$
declare created uuid;
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 if coalesce(btrim(asset_code),'') !~ '^[A-Za-z0-9._-]{1,20}$' or length(btrim(coalesce(asset_name,''))) not between 1 and 120
    or acquired is null or asset_cost is null or asset_cost <= 0 or coalesce(asset_residual,0) < 0 or coalesce(asset_residual,0) >= asset_cost
    or life is null or life not between 1 and 50 or asset_method not in ('straight_line','declining','sum_years') then
   raise exception 'invalid_input';
 end if;
 if exists (select 1 from unnest(array[asset_acct,accum_acct,expense_acct]) x(code)
    where not exists (select 1 from public.chart_of_accounts c where c.company_id=target and c.code=x.code and not c.is_header and c.is_active)) then
   raise exception 'invalid_account';
 end if;
 insert into public.fixed_assets(company_id,code,name,acquired_on,cost,residual,life_years,method,asset_account,accum_account,expense_account)
 values (target,btrim(asset_code),btrim(asset_name),acquired,asset_cost,coalesce(asset_residual,0),life,asset_method,asset_acct,accum_acct,expense_acct)
 returning id into created;
 perform kas_private.audit(target,'asset_created',jsonb_build_object('id',created,'code',btrim(asset_code)));
 return created;
end $$;

create function kas_private.delete_asset(target uuid, asset uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 if exists (select 1 from public.fixed_asset_postings where asset_id=asset) then raise exception 'already_posted'; end if;
 delete from public.fixed_assets where id=asset and company_id=target;
 if not found then raise exception 'invalid_input'; end if;
end $$;

create function public.kas_asset_schedule(target uuid, asset uuid)
returns table(year integer, amount text, accumulated text, book_value text, entry_id uuid)
language sql stable set search_path='' as $$
 select s.year, s.amount::numeric(20,2)::text,
   (sum(s.amount) over (order by s.year))::numeric(20,2)::text,
   (a.cost - sum(s.amount) over (order by s.year))::numeric(20,2)::text,
   p.entry_id
 from public.fixed_assets a
 cross join lateral kas_private.depreciation_schedule(a.cost, a.residual, a.life_years, a.method, a.acquired_on) s
 left join public.fixed_asset_postings p on p.asset_id=a.id and p.year=s.year
 where a.id=asset and a.company_id=target
 order by s.year
$$;

-- Posting penyusutan satu tahun: jurnal penyesuaian 31 Desember, Beban Penyusutan (D) / Akumulasi Penyusutan (K).
create function kas_private.depreciate(target uuid, asset uuid, fiscal_year integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare a public.fixed_assets%rowtype; value numeric; entry uuid := gen_random_uuid();
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 select * into a from public.fixed_assets where id=asset and company_id=target;
 if not found then raise exception 'invalid_input'; end if;
 if exists (select 1 from public.fixed_asset_postings where asset_id=asset and year=fiscal_year) then raise exception 'already_posted'; end if;
 select s.amount into value from kas_private.depreciation_schedule(a.cost,a.residual,a.life_years,a.method,a.acquired_on) s where s.year=fiscal_year;
 if coalesce(value,0) <= 0 then raise exception 'nothing_to_post'; end if;
 perform kas_private.post(target, entry, make_date(fiscal_year,12,31), 'Penyusutan ' || a.name || ' tahun ' || fiscal_year,
   jsonb_build_array(jsonb_build_object('account_code',a.expense_account,'debit',round(value,2)::text,'credit','0'),
                     jsonb_build_object('account_code',a.accum_account,'debit','0','credit',round(value,2)::text)), 'adjusting', null);
 insert into public.fixed_asset_postings values (target, asset, fiscal_year, entry, round(value,2));
 return entry;
end $$;

-- 5. RPC publik dan hak eksekusi ----------------------------------------------------------------
create function public.kas_petty_add(target uuid, on_date date, voucher text, note text, account text, value numeric)
returns uuid language sql set search_path='' as $$ select kas_private.petty_add(target,on_date,voucher,note,account,value) $$;
create function public.kas_petty_delete(target uuid, voucher uuid)
returns void language sql set search_path='' as $$ select kas_private.petty_delete(target,voucher) $$;
create function public.kas_petty_replenish(target uuid, on_date date, cash_account text)
returns uuid language sql set search_path='' as $$ select kas_private.petty_replenish(target,on_date,cash_account) $$;
create function public.kas_asset_save(target uuid, asset_code text, asset_name text, acquired date, asset_cost numeric,
  asset_residual numeric, life integer, asset_method text, asset_acct text, accum_acct text, expense_acct text)
returns uuid language sql set search_path='' as $$
 select kas_private.save_asset(target,asset_code,asset_name,acquired,asset_cost,asset_residual,life,asset_method,asset_acct,accum_acct,expense_acct) $$;
create function public.kas_asset_delete(target uuid, asset uuid)
returns void language sql set search_path='' as $$ select kas_private.delete_asset(target,asset) $$;
create function public.kas_asset_depreciate(target uuid, asset uuid, fiscal_year integer)
returns uuid language sql set search_path='' as $$ select kas_private.depreciate(target,asset,fiscal_year) $$;

do $$
declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_catalog.pg_proc p
   where (p.pronamespace='kas_private'::regnamespace and p.proname in ('petty_add','petty_delete','petty_replenish','depreciation_schedule',
          'save_asset','delete_asset','depreciate'))
      or (p.pronamespace='public'::regnamespace and p.proname in ('kas_account_balance','kas_petty_status','kas_petty_add','kas_petty_delete',
          'kas_petty_replenish','kas_asset_schedule','kas_asset_save','kas_asset_delete','kas_asset_depreciate'))
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
end $$;
grant execute on function kas_private.petty_add(uuid,date,text,text,text,numeric), kas_private.petty_delete(uuid,uuid),
  kas_private.petty_replenish(uuid,date,text), kas_private.depreciation_schedule(numeric,numeric,integer,text,date),
  kas_private.save_asset(uuid,text,text,date,numeric,numeric,integer,text,text,text,text), kas_private.delete_asset(uuid,uuid),
  kas_private.depreciate(uuid,uuid,integer) to authenticated;
grant execute on function public.kas_account_balance(uuid,text,date), public.kas_petty_status(uuid,date),
  public.kas_petty_add(uuid,date,text,text,text,numeric), public.kas_petty_delete(uuid,uuid), public.kas_petty_replenish(uuid,date,text),
  public.kas_asset_schedule(uuid,uuid), public.kas_asset_save(uuid,text,text,date,numeric,numeric,integer,text,text,text,text),
  public.kas_asset_delete(uuid,uuid), public.kas_asset_depreciate(uuid,uuid,integer) to authenticated;
