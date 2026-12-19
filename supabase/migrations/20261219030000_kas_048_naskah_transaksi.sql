-- kas_048: naskah UKK di Mode Transaksi (PT Mapan Jaya).
-- 1. Kode pajak PPN 10% (tarif lama yang masih dipakai banyak naskah UKK).
-- 2. Akun terhubung HPP juga dikenali dari nama "Cost of Good Sold" / "Harga pokok ..." (naskah sering salah ketik).
-- 3. Persediaan perpetual: potongan pembelian dicatat ke akun Potongan Pembelian bila perusahaan punya akun itu
--    (sesuai naskah UKK/MYOB); bila tidak ada, tetap mengurangi Persediaan seperti sebelumnya.
-- Hanya menambah satu baris kode pajak dan mengganti dua fungsi; tidak ada data yang diubah atau dihapus.

insert into public.tax_codes(code, name, rate, dpp_num, dpp_den, sort) values ('PPN-SEPULUH', 'PPN 10%', 0.10, 1, 1, 4)
on conflict (code) do nothing;

create or replace function kas_private.link_guess(target uuid, link text) returns text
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
  when 'cogs' then kinds := '{cost_of_sales,expense}'; patterns := '{harga pokok penjualan,cost of goods sold,cost of good sold,hpp,harga pokok penjualan%,cost of goods sold%,cost of good sold%,harga pokok%}'; code_default := '5-1000';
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

create or replace function kas_private.post_document(target uuid, request uuid, doc jsonb) returns uuid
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
       case when inv_system = 'perpetual' then coalesce(kas_private.link(target,'purchase_discount'), kas_private.need_link(target,'inventory')) else kas_private.need_link(target,'purchase_discount') end,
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
