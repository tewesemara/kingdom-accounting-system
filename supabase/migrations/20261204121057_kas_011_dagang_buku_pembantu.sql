-- KAS 011: Tahap 4a blueprint KAS Education — perusahaan dagang dan buku pembantu.
-- 1. Akun tambahan: Kas Kecil (semua template); Pembelian, Retur/Potongan Pembelian, Beban Angkut Pembelian (dagang).
-- 2. Pelanggan dan pemasok per perusahaan, dicatat pada baris jurnal, untuk buku pembantu piutang dan utang.
-- 3. Jurnal khusus: penerimaan kas, pengeluaran kas, penjualan, pembelian, dan umum.
-- 4. Kartu persediaan: barang dan mutasi masuk/keluar (dihitung FIFO atau rata-rata di aplikasi).

-- 1. Akun tambahan --------------------------------------------------------------------------
create function kas_private.seed_extra(target uuid, account_template text) returns void
language sql set search_path='' as $$
 insert into public.chart_of_accounts(company_id,code,name,name_en,kind,is_header,normal_balance)
 select target,a.code,a.id_name,a.en_name,a.kind,false,a.nb from (values
   ('1-1110','Kas Kecil','Petty Cash','asset',null::text,'all'),
   ('5-1100','Pembelian','Purchases','cost_of_sales',null,'trading'),
   ('5-1200','Retur Pembelian','Purchase Returns','cost_of_sales','credit','trading'),
   ('5-1300','Potongan Pembelian','Purchase Discounts','cost_of_sales','credit','trading'),
   ('5-1400','Beban Angkut Pembelian','Freight In','cost_of_sales',null,'trading'),
   ('6-1700','Beban Angkut Penjualan','Freight Out','expense',null,'trading')
 ) as a(code,id_name,en_name,kind,nb,applies)
 where (a.applies = 'all' or a.applies = account_template)
   and not exists (select 1 from public.chart_of_accounts c where c.company_id=target and c.code=a.code)
$$;

create or replace function kas_private.seed_company(target uuid, account_template text)
returns void language plpgsql set search_path='' as $$
begin
 if account_template not in ('service','trading','manufacturing') then raise exception 'invalid_input'; end if;
 perform kas_private.seed_base(target, account_template);
 perform kas_private.seed_extra(target, account_template);
end $$;

select kas_private.seed_extra(id, template) from public.companies;

-- 2. Pelanggan dan pemasok -------------------------------------------------------------------
create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies,
  kind text not null check (kind in ('customer','supplier')),
  code text not null check (code ~ '^[A-Za-z0-9._-]{1,20}$'),
  name text not null check (length(btrim(name)) between 1 and 120),
  created_at timestamptz not null default now(),
  unique (company_id, code),
  unique (company_id, id)
);
alter table public.contacts enable row level security;
revoke all on public.contacts from public, anon, authenticated;
grant select on public.contacts to authenticated;
create policy tenant_read on public.contacts for select to authenticated using (kas_private.can_company(company_id,'read'));

alter table public.journal_lines add column contact_id uuid;
alter table public.journal_lines add constraint journal_lines_contact_fk
  foreign key (company_id, contact_id) references public.contacts(company_id, id);
create index journal_lines_contact_idx on public.journal_lines(company_id, contact_id) where contact_id is not null;

create function kas_private.save_contact(target uuid, contact uuid, contact_kind text, contact_code text, contact_name text)
returns uuid language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 if contact_kind not in ('customer','supplier') or coalesce(btrim(contact_code),'') !~ '^[A-Za-z0-9._-]{1,20}$'
    or length(btrim(coalesce(contact_name,''))) not between 1 and 120 then raise exception 'invalid_input'; end if;
 if contact is null then
   insert into public.contacts(company_id,kind,code,name) values (target,contact_kind,btrim(contact_code),btrim(contact_name)) returning id into contact;
 else
   update public.contacts set kind=contact_kind, code=btrim(contact_code), name=btrim(contact_name) where id=contact and company_id=target;
   if not found then raise exception 'invalid_contact'; end if;
 end if;
 perform kas_private.audit(target,'contact_saved',jsonb_build_object('id',contact,'code',btrim(contact_code)));
 return contact;
end $$;

-- Mesin posting: baris jurnal dapat membawa contact_id (pelanggan/pemasok) milik perusahaan yang sama;
-- jurnal pembalik menyalin kontak baris aslinya.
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
   select jsonb_agg(jsonb_build_object('account_code',l.account_code,'debit',l.credit::text,'credit',l.debit::text,'contact_id',l.contact_id) order by l.line_no)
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
 if exists (select 1 from jsonb_array_elements(items) x
   where nullif(x->>'contact_id','') is not null and (x->>'contact_id' !~ '^[0-9a-fA-F-]{36}$'
     or not exists (select 1 from public.contacts c where c.company_id=target and c.id=(x->>'contact_id')::uuid))) then
   raise exception 'invalid_contact';
 end if;
 insert into public.journal_lines(company_id,entry_id,line_no,account_code,debit,credit,contact_id)
 select target,request_id,x.ordinality,(x.value->>'account_code'),(x.value->>'debit')::numeric,(x.value->>'credit')::numeric,
   nullif(x.value->>'contact_id','')::uuid
 from jsonb_array_elements(items) with ordinality x;
 if entry_kind='opening' then
   insert into public.opening_balances select target,request_id,line_no from public.journal_lines where company_id=target and entry_id=request_id;
 end if;
 perform kas_private.audit(target,'journal_'||entry_kind,jsonb_build_object('id',request_id,'reverses',original));
 return request_id;
end $function$;


-- Buku pembantu: mutasi akun kontrol per kontak (piutang 1-13xx untuk pelanggan, utang 2-11xx untuk pemasok).
create function public.kas_subledger(target uuid, contact_kind text, through_date date)
returns table(contact_id uuid, contact_code text, contact_name text, entry_id uuid, entry_date date, memo text,
  account_code text, debit text, credit text, running text)
language sql stable set search_path='' as $$
 select c.id, c.code, c.name, j.id, j.entry_date, j.memo, l.account_code, l.debit::text, l.credit::text,
   (sum(case when contact_kind='customer' then l.debit-l.credit else l.credit-l.debit end)
     over (partition by c.id order by j.entry_date, j.created_at, j.id, l.line_no))::text
 from public.contacts c
 join public.journal_lines l on l.company_id=c.company_id and l.contact_id=c.id
 join public.journal_entries j on (j.company_id,j.id)=(l.company_id,l.entry_id)
 where c.company_id=target and c.kind=contact_kind and j.entry_date<=through_date
   and ((contact_kind='customer' and l.account_code like '1-13%') or (contact_kind='supplier' and l.account_code like '2-11%'))
 order by c.code, j.entry_date, j.created_at, j.id, l.line_no
$$;

-- 3. Jurnal khusus --------------------------------------------------------------------------
-- Penggolongan setiap jurnal umum ke buku: penerimaan kas (kas/bank didebit), pengeluaran kas (kas/bank dikredit),
-- penjualan kredit (piutang didebit, penjualan dikredit), pembelian kredit (utang usaha dikredit), selain itu jurnal umum.
create function public.kas_special_journal(target uuid, from_date date, through_date date)
returns table(entry_id uuid, entry_date date, memo text, book text, lines jsonb)
language sql stable set search_path='' as $$
 select j.id, j.entry_date, j.memo,
   case
     when bool_or((l.account_code like '1-11%' or l.account_code like '1-12%') and l.debit > 0) then 'cash_receipts'
     when bool_or((l.account_code like '1-11%' or l.account_code like '1-12%') and l.credit > 0) then 'cash_payments'
     when bool_or(l.account_code like '1-13%' and l.debit > 0) and bool_or(l.account_code like '4-%' and l.credit > 0) then 'sales'
     when bool_or(l.account_code like '2-11%' and l.credit > 0) then 'purchases'
     else 'general' end,
   jsonb_agg(jsonb_build_object('account_code',l.account_code,'debit',l.debit::text,'credit',l.credit::text,
     'contact', (select c.name from public.contacts c where c.company_id=l.company_id and c.id=l.contact_id)) order by l.line_no)
 from public.journal_entries j join public.journal_lines l on (j.company_id,j.id)=(l.company_id,l.entry_id)
 where j.company_id=target and j.entry_date between from_date and through_date and j.kind in ('general','reversal')
 group by j.id, j.entry_date, j.memo, j.created_at
 order by j.entry_date, j.created_at, j.id
$$;

-- 4. Kartu persediaan -----------------------------------------------------------------------
create table public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies,
  code text not null check (code ~ '^[A-Za-z0-9._-]{1,20}$'),
  name text not null check (length(btrim(name)) between 1 and 120),
  unit text not null default 'unit' check (length(btrim(unit)) between 1 and 20),
  method text not null default 'fifo' check (method in ('fifo','average')),
  created_at timestamptz not null default now(),
  unique (company_id, code),
  unique (company_id, id)
);
create table public.inventory_moves (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  item_id uuid not null,
  move_date date not null,
  kind text not null check (kind in ('in','out')),
  qty numeric(14,2) not null check (qty > 0),
  unit_cost numeric(20,2) check (unit_cost >= 0),
  memo text not null default '' check (length(memo) <= 240),
  created_at timestamptz not null default now(),
  foreign key (company_id, item_id) references public.inventory_items(company_id, id) on delete cascade,
  check ((kind = 'in') = (unit_cost is not null))
);
create index inventory_moves_item_idx on public.inventory_moves(company_id, item_id, move_date, created_at);
do $$
declare t text;
begin
 foreach t in array array['inventory_items','inventory_moves'] loop
   execute format('alter table public.%I enable row level security', t);
   execute format('revoke all on public.%I from public, anon, authenticated', t);
   execute format('grant select on public.%I to authenticated', t);
   execute format('create policy tenant_read on public.%I for select to authenticated using (kas_private.can_company(company_id,''read''))', t);
 end loop;
end $$;

create function kas_private.save_item(target uuid, item uuid, item_code text, item_name text, item_unit text, item_method text)
returns uuid language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 if coalesce(btrim(item_code),'') !~ '^[A-Za-z0-9._-]{1,20}$' or length(btrim(coalesce(item_name,''))) not between 1 and 120
    or length(btrim(coalesce(item_unit,''))) not between 1 and 20 or item_method not in ('fifo','average') then raise exception 'invalid_input'; end if;
 if item is null then
   insert into public.inventory_items(company_id,code,name,unit,method)
   values (target,btrim(item_code),btrim(item_name),btrim(item_unit),item_method) returning id into item;
 else
   update public.inventory_items set code=btrim(item_code), name=btrim(item_name), unit=btrim(item_unit), method=item_method
   where id=item and company_id=target;
   if not found then raise exception 'invalid_input'; end if;
 end if;
 return item;
end $$;

create function kas_private.add_move(target uuid, item uuid, on_date date, move_kind text, quantity numeric, cost numeric, note text)
returns uuid language plpgsql security definer set search_path='' as $$
declare created uuid; stock numeric;
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 if move_kind not in ('in','out') or quantity is null or quantity <= 0 or on_date is null
    or (move_kind = 'in' and (cost is null or cost < 0)) or length(coalesce(note,'')) > 240
    or not exists (select 1 from public.inventory_items where id=item and company_id=target) then raise exception 'invalid_input'; end if;
 if move_kind = 'out' then
   select coalesce(sum(case when kind='in' then qty else -qty end),0) into stock
   from public.inventory_moves where company_id=target and item_id=item and move_date<=on_date;
   if stock < quantity then raise exception 'insufficient_stock'; end if;
 end if;
 insert into public.inventory_moves(company_id,item_id,move_date,kind,qty,unit_cost,memo)
 values (target,item,on_date,move_kind,quantity,case when move_kind='in' then cost end,coalesce(note,'')) returning id into created;
 return created;
end $$;

create function kas_private.delete_move(target uuid, move uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 delete from public.inventory_moves where id=move and company_id=target;
 if not found then raise exception 'invalid_input'; end if;
end $$;

-- 5. RPC publik dan hak eksekusi ----------------------------------------------------------------
create function public.kas_contact_save(target uuid, contact uuid, contact_kind text, contact_code text, contact_name text)
returns uuid language sql set search_path='' as $$ select kas_private.save_contact(target, contact, contact_kind, contact_code, contact_name) $$;
create function public.kas_item_save(target uuid, item uuid, item_code text, item_name text, item_unit text, item_method text)
returns uuid language sql set search_path='' as $$ select kas_private.save_item(target, item, item_code, item_name, item_unit, item_method) $$;
create function public.kas_move_add(target uuid, item uuid, on_date date, move_kind text, quantity numeric, cost numeric, note text)
returns uuid language sql set search_path='' as $$ select kas_private.add_move(target, item, on_date, move_kind, quantity, cost, note) $$;
create function public.kas_move_delete(target uuid, move uuid)
returns void language sql set search_path='' as $$ select kas_private.delete_move(target, move) $$;

do $$
declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_catalog.pg_proc p
   where (p.pronamespace='kas_private'::regnamespace and p.proname in ('seed_extra','save_contact','save_item','add_move','delete_move'))
      or (p.pronamespace='public'::regnamespace and p.proname in ('kas_subledger','kas_special_journal','kas_contact_save',
          'kas_item_save','kas_move_add','kas_move_delete'))
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
end $$;
grant execute on function kas_private.save_contact(uuid,uuid,text,text,text), kas_private.save_item(uuid,uuid,text,text,text,text),
  kas_private.add_move(uuid,uuid,date,text,numeric,numeric,text), kas_private.delete_move(uuid,uuid) to authenticated;
grant execute on function public.kas_subledger(uuid,text,date), public.kas_special_journal(uuid,date,date),
  public.kas_contact_save(uuid,uuid,text,text,text), public.kas_item_save(uuid,uuid,text,text,text,text),
  public.kas_move_add(uuid,uuid,date,text,numeric,numeric,text), public.kas_move_delete(uuid,uuid) to authenticated;
