-- KAS 046: Mode Transaksi tahap 1 (KAS v3.0).
-- Murid mengisi bukti (faktur, penerimaan, pembayaran, kas masuk/keluar); KAS membuat jurnalnya lewat mesin posting yang sama
-- (kas_private.post), sehingga periode terkunci, saldo seimbang, dan jejak audit tetap berlaku.
-- Hanya menambah: tabel baru, kolom baru (kosong atau berisi bawaan), fungsi baru. Tidak ada data lama yang diubah atau dihapus.
-- Data lama: materi dan perusahaan dianggap persediaan periodik, tugas dianggap Mode Jurnal.

-- 1. Kode pajak --------------------------------------------------------------------------------
create table public.tax_codes (
  code text primary key check (code ~ '^[A-Z-]{2,12}$'),
  name text not null,
  rate numeric(6,4) not null check (rate >= 0),
  dpp_num integer not null check (dpp_num >= 0),
  dpp_den integer not null check (dpp_den > 0),
  sort integer not null
);
insert into public.tax_codes values
 ('PPN','PPN 12%',0.12,1,1,1),
 ('PPN-DPP','PPN 12% DPP 11/12',0.12,11,12,2),
 ('BEBAS','Bebas PPN',0,0,1,3);
alter table public.tax_codes enable row level security;
revoke all on public.tax_codes from public, anon, authenticated;
grant select on public.tax_codes to authenticated;
create policy everyone_read on public.tax_codes for select to authenticated using (true);

-- 2. Kolom baru pada tabel yang ada ----------------------------------------------------------------
-- Sistem persediaan dipilih guru per materi; perusahaan latihan mengikuti materinya.
alter table public.class_materials
  add column inventory_system text not null default 'periodic' check (inventory_system in ('periodic','perpetual')),
  add column tax_code text not null default 'PPN' references public.tax_codes;
-- Perusahaan sendiri (bukan buku latihan) boleh memilih sistemnya; kosong = ikut materi atau periodik.
alter table public.companies
  add column inventory_system text check (inventory_system in ('periodic','perpetual')),
  add column linked_accounts jsonb not null default '{}'::jsonb check (jsonb_typeof(linked_accounts) = 'object');
alter table public.contacts
  add column address text check (length(address) <= 200),
  add column discount_pct numeric(5,2) check (discount_pct between 0 and 100),
  add column discount_days integer check (discount_days between 0 and 365),
  add column due_days integer check (due_days between 0 and 365),
  add column credit_limit numeric(20,2) check (credit_limit >= 0);
alter table public.inventory_items
  add column sell_price numeric(20,2) check (sell_price >= 0),
  add column tax_code text references public.tax_codes,
  add column sales_account text,
  add column inventory_account text,
  add column cogs_account text,
  add constraint inventory_items_sales_fk foreign key (company_id, sales_account) references public.chart_of_accounts,
  add constraint inventory_items_inventory_fk foreign key (company_id, inventory_account) references public.chart_of_accounts,
  add constraint inventory_items_cogs_fk foreign key (company_id, cogs_account) references public.chart_of_accounts;
alter table public.assignments
  add column work_mode text not null default 'journal' check (work_mode in ('journal','transaction','mixed'));

-- 3. Bukti transaksi ---------------------------------------------------------------------------
create table public.source_documents (
  company_id uuid not null references public.companies,
  id uuid not null,
  kind text not null check (kind in ('sales_invoice','purchase_invoice','customer_receipt','supplier_payment','cash_in','cash_out')),
  number text not null check (length(btrim(number)) between 1 and 40),
  doc_date date not null,
  contact_id uuid,
  is_cash boolean not null default false,
  cash_account text,
  reference text not null default '' check (length(reference) <= 120),
  memo text not null default '' check (length(memo) <= 240),
  discount_pct numeric(5,2), discount_days integer, due_days integer,
  freight numeric(20,2) not null default 0 check (freight >= 0),
  subtotal numeric(20,2) not null,
  tax numeric(20,2) not null,
  total numeric(20,2) not null,
  status text not null default 'posted' check (status in ('posted','void')),
  entry_id uuid,
  void_entry_id uuid,
  inventory_system text not null check (inventory_system in ('periodic','perpetual')),
  created_by uuid not null references public.profiles,
  created_at timestamptz not null default now(),
  primary key (company_id, id),
  unique (company_id, kind, number),
  foreign key (company_id, contact_id) references public.contacts(company_id, id),
  foreign key (company_id, cash_account) references public.chart_of_accounts,
  foreign key (company_id, entry_id) references public.journal_entries,
  foreign key (company_id, void_entry_id) references public.journal_entries
);
create index source_documents_contact_idx on public.source_documents(company_id, contact_id) where contact_id is not null;
create table public.source_document_lines (
  company_id uuid not null,
  document_id uuid not null,
  line_no integer not null check (line_no between 1 and 200),
  item_id uuid,
  account_code text,
  description text not null default '' check (length(description) <= 200),
  qty numeric(14,2) not null check (qty > 0),
  price numeric(20,2) not null check (price >= 0),
  discount_pct numeric(5,2) not null default 0 check (discount_pct between 0 and 100),
  tax_code text references public.tax_codes,
  amount numeric(20,2) not null,
  cost numeric(20,2),
  primary key (company_id, document_id, line_no),
  foreign key (company_id, document_id) references public.source_documents on delete cascade,
  foreign key (company_id, item_id) references public.inventory_items(company_id, id),
  foreign key (company_id, account_code) references public.chart_of_accounts,
  check (item_id is not null or account_code is not null)
);
-- Pelunasan: penerimaan/pembayaran (document_id) melunasi faktur (invoice_id) atau saldo awal kontak (invoice_id kosong).
create table public.document_settlements (
  company_id uuid not null,
  document_id uuid not null,
  line_no integer not null check (line_no between 1 and 200),
  invoice_id uuid,
  applied numeric(20,2) not null check (applied > 0),
  discount numeric(20,2) not null default 0 check (discount >= 0 and discount <= applied),
  primary key (company_id, document_id, line_no),
  foreign key (company_id, document_id) references public.source_documents on delete cascade,
  foreign key (company_id, invoice_id) references public.source_documents
);
create index document_settlements_invoice_idx on public.document_settlements(company_id, invoice_id);
alter table public.inventory_moves add column document_id uuid,
  add constraint inventory_moves_document_fk foreign key (company_id, document_id) references public.source_documents;

do $$
declare t text;
begin
 foreach t in array array['source_documents','source_document_lines','document_settlements'] loop
   execute format('alter table public.%I enable row level security', t);
   execute format('revoke all on public.%I from public, anon, authenticated', t);
   execute format('grant select on public.%I to authenticated', t);
   execute format('create policy tenant_read on public.%I for select to authenticated using (kas_private.can_company(company_id,''read''))', t);
 end loop;
end $$;

-- 4. Akun terhubung dan sistem persediaan -------------------------------------------------------
-- Akun yang dipakai formulir. Pilihan eksplisit di companies.linked_accounts; bila kosong, ditebak dari nama akun
-- (naskah UKK memakai kode yang berbeda-beda), lalu dari kode template KAS.
create function kas_private.link_guess(target uuid, link text) returns text
language plpgsql stable security definer set search_path='' as $$
declare kinds text[]; patterns text[]; code_default text; p text; found_code text;
begin
 case link
  when 'cash' then kinds := '{asset}'; patterns := '{kas,cash,cash on hand,kas tunai,kas di tangan,kas besar,kas %}'; code_default := '1-1100';
  when 'bank' then kinds := '{asset}'; patterns := '{bank,kas di bank,cash at bank,cash in bank,bank %,rekening %}'; code_default := '1-1200';
  when 'receivable' then kinds := '{asset}'; patterns := '{piutang usaha,piutang dagang,accounts receivable,trade receivable%,piutang usaha%,piutang dagang%,piutang}'; code_default := '1-1300';
  when 'payable' then kinds := '{liability}'; patterns := '{utang usaha,utang dagang,hutang usaha,hutang dagang,accounts payable,trade payable%,utang usaha%,hutang usaha%,utang dagang%,hutang dagang%}'; code_default := '2-1100';
  when 'sales' then kinds := '{revenue}'; patterns := '{penjualan,sales,penjualan barang%,sales of merchandise,penjualan barang dagang,pendapatan usaha,pendapatan jasa,pendapatan}'; code_default := '4-1000';
  when 'sales_discount' then kinds := '{revenue,expense}'; patterns := '{potongan penjualan,diskon penjualan,sales discount%}'; code_default := '4-1200';
  when 'output_vat' then kinds := '{liability}'; patterns := '{ppn keluaran,vat output,ppn outcome,ppn output,output vat}'; code_default := '2-1500';
  when 'input_vat' then kinds := '{asset}'; patterns := '{ppn masukan,vat input,ppn income,ppn input,input vat}'; code_default := '1-1800';
  when 'inventory' then kinds := '{asset}'; patterns := '{persediaan barang dagang,merchandise inventory,persediaan barang,persediaan,inventory%,persediaan barang dagang%}'; code_default := '1-1700';
  when 'cogs' then kinds := '{cost_of_sales,expense}'; patterns := '{harga pokok penjualan,cost of goods sold,hpp,harga pokok penjualan%}'; code_default := '5-1000';
  when 'purchases' then kinds := '{cost_of_sales,expense}'; patterns := '{pembelian,purchases,purchase,pembelian barang dagang,pembelian barang}'; code_default := '5-1100';
  when 'purchase_discount' then kinds := '{cost_of_sales,expense,revenue}'; patterns := '{potongan pembelian,diskon pembelian,purchase discount%}'; code_default := '5-1300';
  when 'freight_in' then kinds := '{cost_of_sales,expense}'; patterns := '{beban angkut pembelian,ongkos angkut pembelian,biaya angkut pembelian,freight in,freight paid,freight-in}'; code_default := '5-1400';
  else return null;
 end case;
 foreach p in array patterns loop
   select a.code into found_code from public.chart_of_accounts a
   where a.company_id = target and not a.is_header and a.is_active and a.kind = any(kinds) and btrim(a.name) ilike p
   order by a.code limit 1;
   if found_code is not null then return found_code; end if;
 end loop;
 select a.code into found_code from public.chart_of_accounts a
 where a.company_id = target and a.code = code_default and not a.is_header and a.is_active;
 return found_code;
end $$;

create function kas_private.link(target uuid, link text) returns text
language sql stable security definer set search_path='' as $$
 select coalesce(
   (select a.code from public.companies c join public.chart_of_accounts a on a.company_id = c.id and a.code = c.linked_accounts->>link
    where c.id = target and not a.is_header and a.is_active),
   kas_private.link_guess(target, link))
$$;

create function kas_private.need_link(target uuid, link text) returns text
language plpgsql stable security definer set search_path='' as $$
declare code text := kas_private.link(target, link);
begin
 if code is null then raise exception 'missing_link:%', link; end if;
 return code;
end $$;

create function kas_private.inventory_system(target uuid) returns text
language sql stable security definer set search_path='' as $$
 select coalesce(c.inventory_system, m.inventory_system, 'periodic')
 from public.companies c left join public.class_materials m on m.id = c.practice_material where c.id = target
$$;

create function public.kas_links(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare k text; result jsonb := '{}'::jsonb; code text;
begin
 if not kas_private.can_company(target,'read') then raise exception 'not_allowed'; end if;
 foreach k in array array['cash','bank','receivable','payable','sales','sales_discount','output_vat','input_vat',
                          'inventory','cogs','purchases','purchase_discount','freight_in'] loop
   code := kas_private.link(target, k);
   result := result || jsonb_build_object(k, jsonb_build_object('code', code,
     'chosen', exists (select 1 from public.companies c where c.id = target and c.linked_accounts ? k)));
 end loop;
 return jsonb_build_object('links', result, 'inventory_system', kas_private.inventory_system(target),
   'tax_code', coalesce((select m.tax_code from public.companies c join public.class_materials m on m.id = c.practice_material where c.id = target), 'PPN'),
   'follows_material', exists (select 1 from public.companies c where c.id = target and c.practice_material is not null));
end $$;

-- Ubah akun terhubung (kosong = kembali ke tebakan otomatis).
create function public.kas_links_set(target uuid, links jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare k text; v text; merged jsonb;
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 if jsonb_typeof(links) <> 'object' then raise exception 'invalid_input'; end if;
 select linked_accounts into merged from public.companies where id = target for update;
 for k, v in select key, value #>> '{}' from jsonb_each(links) loop
   if k not in ('cash','bank','receivable','payable','sales','sales_discount','output_vat','input_vat',
                'inventory','cogs','purchases','purchase_discount','freight_in') then raise exception 'invalid_input'; end if;
   if nullif(v, '') is null then merged := merged - k;
   elsif not exists (select 1 from public.chart_of_accounts a where a.company_id = target and a.code = v and not a.is_header and a.is_active)
     then raise exception 'invalid_account';
   else merged := merged || jsonb_build_object(k, v);
   end if;
 end loop;
 update public.companies set linked_accounts = merged where id = target;
 perform kas_private.audit(target, 'links_changed', links);
end $$;

-- Perusahaan sendiri memilih sistem persediaan; buku latihan mengikuti materi guru.
create function public.kas_company_inventory_system(target uuid, system text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 if system not in ('periodic','perpetual') then raise exception 'invalid_input'; end if;
 if exists (select 1 from public.companies where id = target and (practice_material is not null or practice_student is not null)) then raise exception 'follows_material'; end if;
 update public.companies set inventory_system = system where id = target;
 perform kas_private.audit(target, 'inventory_system', jsonb_build_object('system', system));
end $$;

-- Guru: sistem persediaan dan kode pajak bawaan per materi.
create function public.kas_material_settings(material uuid, system text, tax text) returns void
language plpgsql security definer set search_path='' as $$
declare cls uuid;
begin
 select class_id into cls from public.class_materials where id = material for update;
 if not found or not kas_private.can_class(cls, true) then raise exception 'not_allowed'; end if;
 if system not in ('periodic','perpetual') or not exists (select 1 from public.tax_codes where code = tax) then raise exception 'invalid_input'; end if;
 update public.class_materials set inventory_system = system, tax_code = tax where id = material;
end $$;

-- Guru: mode tugas (selama masih draf).
create function public.kas_assignment_work_mode(target uuid, new_mode text) returns void
language plpgsql security definer set search_path='' as $$
declare cls uuid; st text;
begin
 select class_id, status into cls, st from public.assignments where id = target for update;
 if not found or not kas_private.can_class(cls, true) then raise exception 'not_allowed'; end if;
 if st <> 'draft' then raise exception 'assignment_locked'; end if;
 if new_mode not in ('journal','transaction','mixed') then raise exception 'invalid_input'; end if;
 update public.assignments set work_mode = new_mode, updated_at = now() where id = target;
end $$;

-- 5. Kartu lengkap --------------------------------------------------------------------------------
create function public.kas_contact_details(target uuid, contact uuid, details jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 if jsonb_typeof(details) <> 'object'
   or coalesce(details->>'discount_pct','0') !~ '^[0-9]{1,3}([.][0-9]{1,2})?$'
   or coalesce(details->>'discount_days','0') !~ '^[0-9]{1,3}$' or coalesce(details->>'due_days','0') !~ '^[0-9]{1,3}$'
   or coalesce(details->>'credit_limit','0') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$'
   or length(coalesce(details->>'address','')) > 200 then raise exception 'invalid_input'; end if;
 update public.contacts set address = nullif(btrim(details->>'address'),''),
   discount_pct = nullif(details->>'discount_pct','')::numeric, discount_days = nullif(details->>'discount_days','')::integer,
   due_days = nullif(details->>'due_days','')::integer, credit_limit = nullif(details->>'credit_limit','')::numeric
 where id = contact and company_id = target;
 if not found then raise exception 'invalid_contact'; end if;
 perform kas_private.audit(target, 'contact_details', jsonb_build_object('id', contact));
end $$;

create function public.kas_item_details(target uuid, item uuid, details jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare a text;
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 if jsonb_typeof(details) <> 'object' or coalesce(details->>'sell_price','0') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$'
   or (nullif(details->>'tax_code','') is not null and not exists (select 1 from public.tax_codes where code = details->>'tax_code'))
   then raise exception 'invalid_input'; end if;
 foreach a in array array[details->>'sales_account', details->>'inventory_account', details->>'cogs_account'] loop
   if nullif(a,'') is not null and not exists (select 1 from public.chart_of_accounts c
      where c.company_id = target and c.code = a and not c.is_header and c.is_active) then raise exception 'invalid_account'; end if;
 end loop;
 update public.inventory_items set sell_price = nullif(details->>'sell_price','')::numeric, tax_code = nullif(details->>'tax_code',''),
   sales_account = nullif(details->>'sales_account',''), inventory_account = nullif(details->>'inventory_account',''),
   cogs_account = nullif(details->>'cogs_account','')
 where id = item and company_id = target;
 if not found then raise exception 'invalid_input'; end if;
end $$;

-- 6. Harga pokok barang keluar (FIFO atau rata-rata bergerak), sama dengan kartu persediaan di aplikasi.
create function kas_private.issue_cost(target uuid, item uuid, on_date date, quantity numeric) returns numeric
language plpgsql stable security definer set search_path='' as $$
declare m record; method text; lq numeric[] := '{}'; lc numeric[] := '{}'; tq numeric; tv numeric;
  remaining numeric; take numeric; total numeric := 0; i integer;
begin
 select i2.method into method from public.inventory_items i2 where i2.company_id = target and i2.id = item;
 if not found then raise exception 'invalid_item'; end if;
 for m in select kind, qty, unit_cost from public.inventory_moves
   where company_id = target and item_id = item and move_date <= on_date order by move_date, created_at, id loop
   if m.kind = 'in' then
     if method = 'fifo' then lq := lq || m.qty; lc := lc || m.unit_cost;
     else
       tq := coalesce((select sum(x) from unnest(lq) x), 0) + m.qty;
       tv := coalesce((select sum(round(a * b, 2)) from unnest(lq, lc) as u(a, b)), 0) + round(m.qty * m.unit_cost, 2);
       if tq > 0 then lq := array[tq]; lc := array[round(tv / tq, 2)]; else lq := '{}'; lc := '{}'; end if;
     end if;
   else
     remaining := m.qty;
     while remaining > 0 and coalesce(array_length(lq, 1), 0) > 0 loop
       take := least(lq[1], remaining); remaining := remaining - take;
       if lq[1] - take > 0 then lq[1] := lq[1] - take; else lq := lq[2:]; lc := lc[2:]; end if;
     end loop;
   end if;
 end loop;
 remaining := quantity;
 while remaining > 0 and coalesce(array_length(lq, 1), 0) > 0 loop
   take := least(lq[1], remaining); remaining := remaining - take;
   total := total + round(take * lc[1], 2);
   if lq[1] - take > 0 then lq[1] := lq[1] - take; else lq := lq[2:]; lc := lc[2:]; end if;
 end loop;
 if remaining > 0 then raise exception 'insufficient_stock'; end if;
 return total;
end $$;

create function public.kas_issue_cost(target uuid, item uuid, on_date date, quantity numeric) returns numeric
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'read') then raise exception 'not_allowed'; end if;
 return kas_private.issue_cost(target, item, on_date, quantity);
end $$;

-- 7. Sisa tagihan per faktur dan saldo awal per kontak --------------------------------------------
create function kas_private.open_items(target uuid, contact uuid) returns table(invoice_id uuid, number text, doc_date date, total numeric, outstanding numeric)
language sql stable security definer set search_path='' as $$
 select null::uuid, 'Saldo awal', min(j.entry_date),
   abs(sum(l.debit - l.credit)),
   abs(sum(l.debit - l.credit)) - coalesce((select sum(s.applied) from public.document_settlements s
      join public.source_documents d on (d.company_id, d.id) = (s.company_id, s.document_id)
      where s.company_id = target and s.invoice_id is null and d.contact_id = contact and d.status = 'posted'), 0)
 from public.journal_lines l join public.journal_entries j on (j.company_id, j.id) = (l.company_id, l.entry_id)
 where l.company_id = target and l.contact_id = contact and j.kind = 'opening'
 having sum(l.debit - l.credit) <> 0
 union all
 select d.id, d.number, d.doc_date, d.total,
   d.total - coalesce((select sum(s.applied) from public.document_settlements s join public.source_documents p
      on (p.company_id, p.id) = (s.company_id, s.document_id) where s.company_id = target and s.invoice_id = d.id and p.status = 'posted'), 0)
 from public.source_documents d
 where d.company_id = target and d.contact_id = contact and d.status = 'posted' and not d.is_cash
   and d.kind in ('sales_invoice','purchase_invoice')
$$;

create function public.kas_open_items(target uuid, contact uuid) returns table(invoice_id uuid, number text, doc_date date, total numeric, outstanding numeric)
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'read') then raise exception 'not_allowed'; end if;
 return query select o.* from kas_private.open_items(target, contact) o where o.outstanding <> 0 order by o.doc_date, o.number;
end $$;

-- Daftar bukti beserta sisa tagihan.
create function public.kas_documents(target uuid) returns table(id uuid, kind text, number text, doc_date date, contact_id uuid,
  contact_code text, contact_name text, is_cash boolean, total numeric, outstanding numeric, status text, entry_id uuid, void_entry_id uuid, reference text, memo text)
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'read') then raise exception 'not_allowed'; end if;
 return query select d.id, d.kind, d.number, d.doc_date, d.contact_id, c.code, c.name, d.is_cash, d.total,
   case when d.kind in ('sales_invoice','purchase_invoice') and not d.is_cash and d.status = 'posted'
     then d.total - coalesce((select sum(s.applied) from public.document_settlements s join public.source_documents p
       on (p.company_id, p.id) = (s.company_id, s.document_id) where s.company_id = target and s.invoice_id = d.id and p.status = 'posted'), 0) end,
   d.status, d.entry_id, d.void_entry_id, d.reference, d.memo
 from public.source_documents d left join public.contacts c on (c.company_id, c.id) = (d.company_id, d.contact_id)
 where d.company_id = target order by d.doc_date desc, d.created_at desc;
end $$;

-- 8. Posting bukti --------------------------------------------------------------------------------
-- doc: {kind, number?, date, contact_id?, is_cash?, cash_account?, reference?, memo?, freight?,
--       lines:[{item_id|account_code, description?, qty, price, discount_pct?, tax_code?}]   (faktur penjualan/pembelian)
--       lines:[{account_code, description?, amount}]                                        (kas masuk/keluar)
--       settlements:[{invoice_id|null, applied, discount?}]}                                (penerimaan/pembayaran; null = saldo awal)
-- Urutan: kepala bukti, baris, kartu persediaan (per baris, agar FIFO benar), lalu jurnal lewat kas_private.post.
create function kas_private.post_document(target uuid, request uuid, doc jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
 k text := doc->>'kind'; on_date date; num text; who uuid; who_kind text; is_cash boolean := coalesce((doc->>'is_cash')::boolean, false);
 cash_acc text; inv_system text; items jsonb := '[]'::jsonb; l record; s record; amt numeric; acct text; it public.inventory_items%rowtype;
 v_subtotal numeric := 0; v_tax numeric := 0; v_total numeric := 0; v_freight numeric := 0; v_cost numeric;
 prefix text; title text; who_row public.contacts%rowtype; applied_sum numeric := 0; disc_sum numeric := 0; open_amt numeric;
 recv text; pay text;
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 perform 1 from public.companies where id = target for update;
 if exists (select 1 from public.source_documents where company_id = target and id = request) then return request; end if;
 if jsonb_typeof(doc) <> 'object' or k is null
   or k not in ('sales_invoice','purchase_invoice','customer_receipt','supplier_payment','cash_in','cash_out') then raise exception 'invalid_kind'; end if;
 begin on_date := (doc->>'date')::date; exception when others then raise exception 'invalid_date'; end;
 if on_date is null then raise exception 'invalid_date'; end if;
 if coalesce(nullif(doc->>'freight',''),'0') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$' then raise exception 'invalid_amount'; end if;
 v_freight := coalesce(nullif(doc->>'freight',''),'0')::numeric;
 if v_freight > 0 and k <> 'purchase_invoice' then raise exception 'invalid_amount'; end if;
 if length(coalesce(doc->>'memo','')) > 240 or length(coalesce(doc->>'reference','')) > 120 then raise exception 'invalid_input'; end if;
 inv_system := kas_private.inventory_system(target);

 -- Kontak
 if nullif(doc->>'contact_id','') is not null then
   if doc->>'contact_id' !~ '^[0-9a-fA-F-]{36}$' then raise exception 'invalid_contact'; end if;
   who := (doc->>'contact_id')::uuid;
 end if;
 who_kind := case when k in ('sales_invoice','customer_receipt') then 'customer' when k in ('purchase_invoice','supplier_payment') then 'supplier' end;
 if who is not null then
   select * into who_row from public.contacts where company_id = target and id = who;
   if not found or (who_kind is not null and who_row.kind <> who_kind) then raise exception 'invalid_contact'; end if;
 end if;
 if k in ('customer_receipt','supplier_payment','cash_in','cash_out') then is_cash := true; end if;
 if who is null and (k in ('customer_receipt','supplier_payment') or not is_cash) then raise exception 'missing_contact'; end if;

 -- Akun kas/bank
 if is_cash then
   cash_acc := coalesce(nullif(doc->>'cash_account',''), kas_private.need_link(target,'cash'));
   if not exists (select 1 from public.chart_of_accounts where company_id = target and code = cash_acc and not is_header and is_active and kind = 'asset')
     then raise exception 'invalid_account'; end if;
 end if;

 -- Nomor bukti (otomatis bila kosong)
 prefix := case k when 'sales_invoice' then 'FJ' when 'purchase_invoice' then 'FB' when 'customer_receipt' then 'BKM'
   when 'cash_in' then 'KM' when 'supplier_payment' then 'BKK' else 'KK' end;
 num := nullif(btrim(coalesce(doc->>'number','')), '');
 if num is null then
   select count(*) + 1 into amt from public.source_documents where company_id = target and kind = k;
   num := prefix || '-' || lpad(amt::text, 4, '0');
   while exists (select 1 from public.source_documents where company_id = target and kind = k and number = num) loop
     amt := amt + 1; num := prefix || '-' || lpad(amt::text, 4, '0');
   end loop;
 elsif length(num) > 40 then raise exception 'invalid_input';
 elsif exists (select 1 from public.source_documents where company_id = target and kind = k and number = num) then raise exception 'duplicate_number';
 end if;

 -- Kepala bukti (angka diisi setelah baris dihitung)
 insert into public.source_documents(company_id,id,kind,number,doc_date,contact_id,is_cash,cash_account,reference,memo,
   discount_pct,discount_days,due_days,freight,subtotal,tax,total,entry_id,inventory_system,created_by)
 values (target, request, k, num, on_date, who, is_cash, cash_acc, coalesce(doc->>'reference',''), coalesce(doc->>'memo',''),
   case when not is_cash then who_row.discount_pct end, case when not is_cash then who_row.discount_days end,
   case when not is_cash then who_row.due_days end, v_freight, 0, 0, 0, null, inv_system, auth.uid());

 if k in ('sales_invoice','purchase_invoice') then
   if jsonb_typeof(doc->'lines') is distinct from 'array' or jsonb_array_length(doc->'lines') not between 1 and 100 then raise exception 'invalid_lines'; end if;
   for l in select x.value v, x.ordinality n from jsonb_array_elements(doc->'lines') with ordinality x loop
     if jsonb_typeof(l.v) <> 'object'
       or coalesce(l.v->>'qty','') !~ '^[0-9]{1,12}([.][0-9]{1,2})?$' or (l.v->>'qty')::numeric <= 0
       or coalesce(l.v->>'price','') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$'
       or coalesce(nullif(l.v->>'discount_pct',''),'0') !~ '^[0-9]{1,3}([.][0-9]{1,2})?$' or coalesce(nullif(l.v->>'discount_pct',''),'0')::numeric > 100
       or (nullif(l.v->>'tax_code','') is not null and not exists (select 1 from public.tax_codes where code = l.v->>'tax_code'))
       or length(coalesce(l.v->>'description','')) > 200 then raise exception 'invalid_lines'; end if;
     it := null; acct := null;
     if nullif(l.v->>'item_id','') is not null then
       if l.v->>'item_id' !~ '^[0-9a-fA-F-]{36}$' then raise exception 'invalid_item'; end if;
       select * into it from public.inventory_items where company_id = target and id = (l.v->>'item_id')::uuid;
       if not found then raise exception 'invalid_item'; end if;
     else
       acct := l.v->>'account_code';
       if not exists (select 1 from public.chart_of_accounts where company_id = target and code = acct and not is_header and is_active) then raise exception 'invalid_account'; end if;
     end if;
     amt := round((l.v->>'qty')::numeric * (l.v->>'price')::numeric * (1 - coalesce(nullif(l.v->>'discount_pct',''),'0')::numeric / 100), 2);
     v_cost := null;
     if it.id is not null then
       if k = 'sales_invoice' and inv_system = 'perpetual' then
         v_cost := kas_private.issue_cost(target, it.id, on_date, (l.v->>'qty')::numeric);
       end if;
       insert into public.inventory_moves(company_id,item_id,move_date,kind,qty,unit_cost,memo,document_id,created_at)
       values (target, it.id, on_date, case when k = 'sales_invoice' then 'out' else 'in' end, (l.v->>'qty')::numeric,
         case when k = 'purchase_invoice' then round((l.v->>'price')::numeric * (1 - coalesce(nullif(l.v->>'discount_pct',''),'0')::numeric / 100), 2) end,
         left(num || coalesce(' ' || who_row.name, ''), 240), request, clock_timestamp());
     end if;
     insert into public.source_document_lines(company_id,document_id,line_no,item_id,account_code,description,qty,price,discount_pct,tax_code,amount,cost)
     values (target, request, l.n, it.id, acct, coalesce(l.v->>'description',''), (l.v->>'qty')::numeric, (l.v->>'price')::numeric,
       coalesce(nullif(l.v->>'discount_pct',''),'0')::numeric, nullif(l.v->>'tax_code',''), amt, v_cost);
   end loop;
   select coalesce(sum(d.amount),0) into v_subtotal from public.source_document_lines d where d.company_id = target and d.document_id = request;
   -- PPN dihitung per kode pajak untuk seluruh bukti: DPP = dasar x pembilang/penyebut, PPN dibulatkan ke rupiah.
   select coalesce(sum(round(round(g.base * g.dpp_num / g.dpp_den, 2) * g.rate, 0)), 0) into v_tax
   from (select t.rate, t.dpp_num, t.dpp_den, sum(d.amount) base from public.source_document_lines d join public.tax_codes t on t.code = d.tax_code
         where d.company_id = target and d.document_id = request group by t.code, t.rate, t.dpp_num, t.dpp_den) g;
   v_total := v_subtotal + v_tax + v_freight;
   if v_total <= 0 then raise exception 'invalid_amount'; end if;

   if k = 'sales_invoice' then
     title := 'Penjualan ' || num || coalesce(' ' || who_row.name, ' tunai');
     items := jsonb_build_array(jsonb_build_object('account_code', case when is_cash then cash_acc else kas_private.need_link(target,'receivable') end,
       'debit', v_total::text, 'credit', '0', 'contact_id', case when is_cash then null else who end));
     for l in select coalesce(d.account_code, i.sales_account, kas_private.need_link(target,'sales')) a, sum(d.amount) t
       from public.source_document_lines d left join public.inventory_items i on i.company_id = d.company_id and i.id = d.item_id
       where d.company_id = target and d.document_id = request group by 1 order by 1 loop
       if l.t > 0 then items := items || jsonb_build_array(jsonb_build_object('account_code', l.a, 'debit', '0', 'credit', l.t::text)); end if;
     end loop;
     if v_tax > 0 then items := items || jsonb_build_array(jsonb_build_object('account_code', kas_private.need_link(target,'output_vat'), 'debit','0','credit', v_tax::text)); end if;
     if inv_system = 'perpetual' then
       for l in select coalesce(i.cogs_account, kas_private.need_link(target,'cogs')) dr, coalesce(i.inventory_account, kas_private.need_link(target,'inventory')) cr, sum(d.cost) c
         from public.source_document_lines d join public.inventory_items i on i.company_id = d.company_id and i.id = d.item_id
         where d.company_id = target and d.document_id = request group by 1, 2 order by 1, 2 loop
         if l.c > 0 then
           items := items || jsonb_build_array(jsonb_build_object('account_code', l.dr, 'debit', l.c::text, 'credit', '0'),
                                               jsonb_build_object('account_code', l.cr, 'debit', '0', 'credit', l.c::text));
         end if;
       end loop;
     end if;
   else
     title := 'Pembelian ' || num || coalesce(' ' || who_row.name, ' tunai');
     for l in select coalesce(d.account_code, case when inv_system = 'perpetual' then coalesce(i.inventory_account, kas_private.need_link(target,'inventory'))
         else kas_private.need_link(target,'purchases') end) a, sum(d.amount) t
       from public.source_document_lines d left join public.inventory_items i on i.company_id = d.company_id and i.id = d.item_id
       where d.company_id = target and d.document_id = request group by 1 order by 1 loop
       if l.t > 0 then items := items || jsonb_build_array(jsonb_build_object('account_code', l.a, 'debit', l.t::text, 'credit', '0')); end if;
     end loop;
     if v_freight > 0 then items := items || jsonb_build_array(jsonb_build_object('account_code', kas_private.need_link(target,'freight_in'), 'debit', v_freight::text, 'credit','0')); end if;
     if v_tax > 0 then items := items || jsonb_build_array(jsonb_build_object('account_code', kas_private.need_link(target,'input_vat'), 'debit', v_tax::text, 'credit','0')); end if;
     items := items || jsonb_build_array(jsonb_build_object('account_code', case when is_cash then cash_acc else kas_private.need_link(target,'payable') end,
       'debit', '0', 'credit', v_total::text, 'contact_id', case when is_cash then null else who end));
   end if;

 elsif k in ('customer_receipt','supplier_payment') then
   if jsonb_typeof(doc->'settlements') is distinct from 'array' or jsonb_array_length(doc->'settlements') not between 1 and 100 then raise exception 'invalid_lines'; end if;
   if (select count(*) from jsonb_array_elements(doc->'settlements') x)
      <> (select count(distinct coalesce(nullif(x->>'invoice_id',''),'saldo-awal')) from jsonb_array_elements(doc->'settlements') x) then raise exception 'invalid_lines'; end if;
   for s in select x.value v, x.ordinality n from jsonb_array_elements(doc->'settlements') with ordinality x loop
     if jsonb_typeof(s.v) <> 'object'
       or coalesce(s.v->>'applied','') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$' or (s.v->>'applied')::numeric <= 0
       or coalesce(nullif(s.v->>'discount',''),'0') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$'
       or coalesce(nullif(s.v->>'discount',''),'0')::numeric > (s.v->>'applied')::numeric
       or (nullif(s.v->>'invoice_id','') is not null and s.v->>'invoice_id' !~ '^[0-9a-fA-F-]{36}$') then raise exception 'invalid_lines'; end if;
     open_amt := null;
     select o.outstanding into open_amt from kas_private.open_items(target, who) o
       where o.invoice_id is not distinct from nullif(s.v->>'invoice_id','')::uuid;
     if open_amt is null then raise exception 'invalid_invoice'; end if;
     if (s.v->>'applied')::numeric > open_amt then raise exception 'over_settled'; end if;
     insert into public.document_settlements(company_id,document_id,line_no,invoice_id,applied,discount)
     values (target, request, s.n, nullif(s.v->>'invoice_id','')::uuid, (s.v->>'applied')::numeric, coalesce(nullif(s.v->>'discount',''),'0')::numeric);
     applied_sum := applied_sum + (s.v->>'applied')::numeric;
     disc_sum := disc_sum + coalesce(nullif(s.v->>'discount',''),'0')::numeric;
   end loop;
   v_subtotal := applied_sum; v_total := applied_sum - disc_sum;
   if v_total <= 0 then raise exception 'invalid_amount'; end if;
   if k = 'customer_receipt' then
     title := 'Penerimaan ' || num || ' dari ' || who_row.name;
     items := jsonb_build_array(jsonb_build_object('account_code', cash_acc, 'debit', v_total::text, 'credit', '0'));
     if disc_sum > 0 then items := items || jsonb_build_array(jsonb_build_object('account_code', kas_private.need_link(target,'sales_discount'), 'debit', disc_sum::text, 'credit','0')); end if;
     items := items || jsonb_build_array(jsonb_build_object('account_code', kas_private.need_link(target,'receivable'), 'debit','0', 'credit', applied_sum::text, 'contact_id', who));
   else
     title := 'Pembayaran ' || num || ' kepada ' || who_row.name;
     items := jsonb_build_array(jsonb_build_object('account_code', kas_private.need_link(target,'payable'), 'debit', applied_sum::text, 'credit','0', 'contact_id', who),
                                jsonb_build_object('account_code', cash_acc, 'debit','0', 'credit', v_total::text));
     if disc_sum > 0 then items := items || jsonb_build_array(jsonb_build_object('account_code',
       case when inv_system = 'perpetual' then kas_private.need_link(target,'inventory') else kas_private.need_link(target,'purchase_discount') end,
       'debit','0', 'credit', disc_sum::text)); end if;
   end if;

 else -- kas masuk / kas keluar
   if jsonb_typeof(doc->'lines') is distinct from 'array' or jsonb_array_length(doc->'lines') not between 1 and 100 then raise exception 'invalid_lines'; end if;
   recv := kas_private.link(target,'receivable'); pay := kas_private.link(target,'payable');
   for l in select x.value v, x.ordinality n from jsonb_array_elements(doc->'lines') with ordinality x loop
     if jsonb_typeof(l.v) <> 'object' or coalesce(l.v->>'amount','') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$' or (l.v->>'amount')::numeric <= 0
       or length(coalesce(l.v->>'description','')) > 200 or l.v->>'account_code' = cash_acc then raise exception 'invalid_lines'; end if;
     if not exists (select 1 from public.chart_of_accounts where company_id = target and code = l.v->>'account_code' and not is_header and is_active)
       then raise exception 'invalid_account'; end if;
     insert into public.source_document_lines(company_id,document_id,line_no,account_code,description,qty,price,amount)
     values (target, request, l.n, l.v->>'account_code', coalesce(l.v->>'description',''), 1, (l.v->>'amount')::numeric, (l.v->>'amount')::numeric);
   end loop;
   select sum(d.amount) into v_subtotal from public.source_document_lines d where d.company_id = target and d.document_id = request;
   v_total := v_subtotal;
   title := case when k = 'cash_in' then 'Kas masuk ' else 'Kas keluar ' end || num || coalesce(' ' || nullif(btrim(doc->>'reference'),''), '');
   if k = 'cash_in' then items := jsonb_build_array(jsonb_build_object('account_code', cash_acc, 'debit', v_total::text, 'credit','0')); end if;
   for l in select d.account_code a, sum(d.amount) t from public.source_document_lines d
     where d.company_id = target and d.document_id = request group by 1 order by min(d.line_no) loop
     items := items || jsonb_build_array(jsonb_build_object('account_code', l.a,
       'debit', case when k = 'cash_out' then l.t::text else '0' end, 'credit', case when k = 'cash_in' then l.t::text else '0' end,
       'contact_id', case when who is not null and l.a in (recv, pay) then who end));
   end loop;
   if k = 'cash_out' then items := items || jsonb_build_array(jsonb_build_object('account_code', cash_acc, 'debit','0', 'credit', v_total::text)); end if;
 end if;

 perform kas_private.post(target, request, on_date, left(title, 240), items, 'general', null);
 update public.source_documents set subtotal = v_subtotal, tax = v_tax, total = v_total, entry_id = request
 where company_id = target and id = request;
 perform kas_private.audit(target, 'document_posted', jsonb_build_object('id', request, 'kind', k, 'number', num, 'total', v_total));
 return request;
end $$;

create function public.kas_document_post(target uuid, request uuid, doc jsonb) returns uuid
language sql set search_path='' as $$ select kas_private.post_document(target, request, doc) $$;

-- Batalkan bukti: jurnal pembalik, barang di kartu persediaan dikembalikan; bukti asli tetap tersimpan dengan status batal.
create function kas_private.void_document(target uuid, document uuid, request uuid, on_date date) returns uuid
language plpgsql security definer set search_path='' as $$
declare d public.source_documents%rowtype;
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 perform 1 from public.companies where id = target for update;
 select * into d from public.source_documents where company_id = target and id = document for update;
 if not found then raise exception 'invalid_document'; end if;
 if d.status = 'void' then return d.void_entry_id; end if;
 if exists (select 1 from public.document_settlements s join public.source_documents p on (p.company_id, p.id) = (s.company_id, s.document_id)
   where s.company_id = target and s.invoice_id = document and p.status = 'posted') then raise exception 'document_settled'; end if;
 if d.kind = 'purchase_invoice' and exists (select 1 from public.inventory_moves m
     join public.inventory_moves o on o.company_id = m.company_id and o.item_id = m.item_id and o.kind = 'out'
       and (o.move_date, o.created_at) > (m.move_date, m.created_at)
     where m.company_id = target and m.document_id = document) then raise exception 'stock_used'; end if;
 perform kas_private.post(target, request, coalesce(on_date, d.doc_date), left('Batal ' || d.number, 240), null, 'general', d.entry_id);
 delete from public.inventory_moves where company_id = target and document_id = document;
 update public.source_documents set status = 'void', void_entry_id = request where company_id = target and id = document;
 perform kas_private.audit(target, 'document_void', jsonb_build_object('id', document, 'number', d.number));
 return request;
end $$;

create function public.kas_document_void(target uuid, document uuid, request uuid, on_date date) returns uuid
language sql set search_path='' as $$ select kas_private.void_document(target, document, request, on_date) $$;

-- 9. Hak eksekusi ---------------------------------------------------------------------------------
do $$
declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_catalog.pg_proc p
   where (p.pronamespace='kas_private'::regnamespace and p.proname in ('link_guess','link','need_link','inventory_system','issue_cost','open_items','post_document','void_document'))
      or (p.pronamespace='public'::regnamespace and p.proname in ('kas_links','kas_links_set','kas_company_inventory_system','kas_material_settings',
          'kas_assignment_work_mode','kas_contact_details','kas_item_details','kas_issue_cost','kas_open_items','kas_documents',
          'kas_document_post','kas_document_void'))
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
end $$;
grant execute on function kas_private.post_document(uuid,uuid,jsonb), kas_private.void_document(uuid,uuid,uuid,date) to authenticated;
grant execute on function public.kas_links(uuid), public.kas_links_set(uuid,jsonb), public.kas_company_inventory_system(uuid,text),
  public.kas_material_settings(uuid,text,text), public.kas_assignment_work_mode(uuid,text), public.kas_contact_details(uuid,uuid,jsonb),
  public.kas_item_details(uuid,uuid,jsonb), public.kas_issue_cost(uuid,uuid,date,numeric), public.kas_open_items(uuid,uuid),
  public.kas_documents(uuid), public.kas_document_post(uuid,uuid,jsonb), public.kas_document_void(uuid,uuid,uuid,date) to authenticated;
