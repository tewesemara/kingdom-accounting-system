-- KAS 044: menu Saldo awal ala MYOB.
-- Saldo awal diisi lewat formulir (neraca saldo awal per akun, rincian piutang per pelanggan, utang per pemasok),
-- lalu KAS menyimpannya sebagai SATU jurnal jenis 'opening' bertanggal 1 Januari.
-- Berbeda dengan posting jurnal biasa, saldo awal boleh disimpan ulang (diubah) kapan saja selama:
--   * periode Januari tahun tersebut belum dikunci, dan
--   * tidak ada jurnal lain yang bertanggal sebelum tanggal saldo awal.
-- Jadi murid yang sudah terlanjur mencatat transaksi tetap bisa memasukkan atau membetulkan saldo awal.
-- Simpan dengan daftar baris kosong = hapus saldo awal.

create function kas_private.save_opening(target uuid, booked_on date, description text, items jsonb)
returns uuid language plpgsql security definer set search_path to '' as $function$
declare old public.journal_entries%rowtype; period_locked boolean; entry uuid; amount_dr numeric; amount_cr numeric;
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 perform 1 from public.companies where id=target for update;
 if items is null or jsonb_typeof(items)<>'array' or jsonb_array_length(items)>300 then raise exception 'invalid_lines'; end if;
 select * into old from public.journal_entries where company_id=target and kind='opening' order by entry_date limit 1;
 if found then
   if exists (select 1 from public.journal_entries where company_id=target and kind='opening' and id<>old.id) then
     raise exception 'invalid_opening';
   end if;
   select locked into period_locked from public.accounting_periods
     where company_id=target and year=old.year and month=old.month for update;
   if period_locked then raise exception 'locked_period'; end if;
 end if;

 if jsonb_array_length(items)=0 then
   if old.id is not null then
     delete from public.opening_balances where company_id=target and entry_id=old.id;
     delete from public.journal_lines where company_id=target and entry_id=old.id;
     delete from public.journal_entries where company_id=target and id=old.id;
     perform kas_private.audit(target,'opening_cleared',jsonb_build_object('id',old.id));
   end if;
   return null;
 end if;

 if booked_on is null or extract(day from booked_on)<>1 or extract(month from booked_on)<>1 then raise exception 'invalid_opening'; end if;
 if description is null or length(btrim(description)) not between 1 and 240 then raise exception 'invalid_input'; end if;
 select locked into period_locked from public.accounting_periods where company_id=target
   and year=extract(year from booked_on) and month=1 for update;
 if not found then raise exception 'missing_period'; end if;
 if period_locked then raise exception 'locked_period'; end if;
 if exists (select 1 from public.journal_entries where company_id=target and kind<>'opening' and entry_date<booked_on) then
   raise exception 'opening_after_entries';
 end if;
 if jsonb_array_length(items)<2 then raise exception 'invalid_lines'; end if;
 if exists (select 1 from jsonb_array_elements(items) x where
   coalesce(x->>'debit','') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$'
   or coalesce(x->>'credit','') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$'
   or ((x->>'debit')::numeric=0) = ((x->>'credit')::numeric=0)) then raise exception 'invalid_amount'; end if;
 -- Hanya akun neraca (bukan pendapatan/beban) yang aktif dan bukan akun induk.
 if exists (select 1 from jsonb_array_elements(items) x
   left join public.chart_of_accounts a on a.company_id=target and a.code=x->>'account_code'
   where a.code is null or a.is_header or not a.is_active
     or a.kind in ('revenue','cost_of_sales','expense','other_income','other_expense')) then raise exception 'invalid_opening'; end if;
 -- Pelanggan hanya pada akun piutang (1-13xx), pemasok hanya pada akun utang usaha (2-11xx).
 if exists (select 1 from jsonb_array_elements(items) x
   where nullif(x->>'contact_id','') is not null and (x->>'contact_id' !~ '^[0-9a-fA-F-]{36}$'
     or not exists (select 1 from public.contacts c where c.company_id=target and c.id=(x->>'contact_id')::uuid
       and c.kind = case when x->>'account_code' like '1-13%' then 'customer' when x->>'account_code' like '2-11%' then 'supplier' end))) then
   raise exception 'invalid_contact';
 end if;
 select sum((x->>'debit')::numeric),sum((x->>'credit')::numeric) into amount_dr,amount_cr from jsonb_array_elements(items) x;
 if amount_dr<=0 or amount_dr<>amount_cr then raise exception 'unbalanced'; end if;

 if old.id is not null then
   delete from public.opening_balances where company_id=target and entry_id=old.id;
   delete from public.journal_lines where company_id=target and entry_id=old.id;
   delete from public.journal_entries where company_id=target and id=old.id;
 end if;
 entry := gen_random_uuid();
 insert into public.journal_entries(company_id,id,entry_date,memo,kind,created_by)
 values(target,entry,booked_on,btrim(description),'opening',auth.uid());
 insert into public.journal_lines(company_id,entry_id,line_no,account_code,debit,credit,contact_id)
 select target,entry,x.ordinality,(x.value->>'account_code'),(x.value->>'debit')::numeric,(x.value->>'credit')::numeric,
   nullif(x.value->>'contact_id','')::uuid
 from jsonb_array_elements(items) with ordinality x;
 insert into public.opening_balances select target,entry,line_no from public.journal_lines where company_id=target and entry_id=entry;
 perform kas_private.audit(target,'opening_saved',jsonb_build_object('id',entry,'replaces',old.id,'total',amount_dr));
 return entry;
end $function$;

create function public.kas_opening_save(target uuid, booked_on date, description text, items jsonb)
returns uuid language sql set search_path to '' as $$
  select kas_private.save_opening(target,booked_on,description,items)
$$;

revoke execute on function kas_private.save_opening(uuid,date,text,jsonb) from public, anon;
revoke execute on function public.kas_opening_save(uuid,date,text,jsonb) from public, anon;
grant execute on function kas_private.save_opening(uuid,date,text,jsonb) to authenticated;
grant execute on function public.kas_opening_save(uuid,date,text,jsonb) to authenticated, service_role;
