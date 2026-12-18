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

-- ---------------------------------------------------------------------------------------------
-- Materi dari naskah / soal otomatis dengan saldo awal lengkap ala MYOB:
-- selain daftar akun dan neraca saldo, materi bisa membawa daftar pelanggan/pemasok (dengan saldo
-- piutang/utang per nama) dan daftar aset tetap. Semuanya dipasang di perusahaan latihan setiap murid.
-- Neraca saldo bertanggal 1 Januari kini dipasang sebagai jurnal jenis 'opening' (terbaca di menu Saldo awal);
-- tanggal lain (misalnya per 1 Desember) tetap jurnal umum seperti sebelumnya.

alter table public.class_materials add column contacts jsonb, add column assets jsonb;

create function kas_private.clean_document_contacts(x jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare result jsonb;
begin
 if x is null or jsonb_typeof(x) = 'null' or (jsonb_typeof(x) = 'array' and jsonb_array_length(x) = 0) then return null; end if;
 if jsonb_typeof(x) <> 'array' or jsonb_array_length(x) > 200 then raise exception 'invalid_contacts'; end if;
 if exists (select 1 from jsonb_array_elements(x) c where jsonb_typeof(c) <> 'object'
     or coalesce(c->>'kind', '') not in ('customer','supplier')
     or coalesce(btrim(c->>'code'), '') !~ '^[A-Za-z0-9._-]{1,20}$'
     or length(btrim(coalesce(c->>'name', ''))) not between 1 and 120
     or coalesce(c->>'amount', '0') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$') then raise exception 'invalid_contacts'; end if;
 if (select count(distinct lower(btrim(c->>'code'))) from jsonb_array_elements(x) c) <> jsonb_array_length(x) then raise exception 'invalid_contacts'; end if;
 select jsonb_agg(jsonb_build_object('kind', c->>'kind', 'code', btrim(c->>'code'), 'name', btrim(c->>'name'), 'amount', coalesce(c->>'amount', '0')))
   into result from jsonb_array_elements(x) c;
 return result;
end $$;

create function kas_private.clean_document_assets(x jsonb, accounts jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare result jsonb;
begin
 if x is null or jsonb_typeof(x) = 'null' or (jsonb_typeof(x) = 'array' and jsonb_array_length(x) = 0) then return null; end if;
 if jsonb_typeof(x) <> 'array' or jsonb_array_length(x) > 100 then raise exception 'invalid_assets'; end if;
 if exists (select 1 from jsonb_array_elements(x) a where jsonb_typeof(a) <> 'object'
     or coalesce(btrim(a->>'code'), '') !~ '^[A-Za-z0-9._-]{1,20}$'
     or length(btrim(coalesce(a->>'name', ''))) not between 1 and 120
     or coalesce(a->>'acquired_on', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     or coalesce(a->>'cost', '') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$'
     or coalesce(a->>'residual', '0') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$'
     or coalesce(a->>'life_years', '') !~ '^[0-9]{1,2}$'
     or coalesce(a->>'method', '') not in ('straight_line','declining','sum_years')) then raise exception 'invalid_assets'; end if;
 if exists (select 1 from jsonb_array_elements(x) a where (a->>'cost')::numeric <= 0
     or coalesce(a->>'residual', '0')::numeric >= (a->>'cost')::numeric
     or (a->>'life_years')::integer not between 1 and 50
     or (a->>'acquired_on')::date is null
     or exists (select 1 from unnest(array[a->>'asset_account', a->>'accum_account', a->>'expense_account']) code
                where not exists (select 1 from jsonb_array_elements(accounts) c where c->>'code' = btrim(coalesce(code, '')))))
   then raise exception 'invalid_assets'; end if;
 if (select count(distinct lower(btrim(a->>'code'))) from jsonb_array_elements(x) a) <> jsonb_array_length(x) then raise exception 'invalid_assets'; end if;
 select jsonb_agg(jsonb_build_object('code', btrim(a->>'code'), 'name', btrim(a->>'name'), 'acquired_on', a->>'acquired_on',
   'cost', a->>'cost', 'residual', coalesce(a->>'residual', '0'), 'life_years', (a->>'life_years')::integer, 'method', a->>'method',
   'asset_account', btrim(a->>'asset_account'), 'accum_account', btrim(a->>'accum_account'), 'expense_account', btrim(a->>'expense_account')))
   into result from jsonb_array_elements(x) a;
 return result;
end $$;

-- Baris saldo awal boleh membawa kode kontak ("contact") untuk rincian piutang/utang.
create or replace function kas_private.clean_document_opening(x jsonb, accounts jsonb, fiscal_year integer) returns jsonb
language plpgsql immutable set search_path='' as $$
declare booked date; dr numeric; cr numeric;
begin
 if x is null or jsonb_typeof(x) = 'null' then return null; end if;
 if jsonb_typeof(x) <> 'object' or coalesce(x->>'date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or jsonb_typeof(x->'lines') <> 'array' or jsonb_array_length(x->'lines') not between 2 and 400 then raise exception 'invalid_opening'; end if;
 booked := (x->>'date')::date;
 if extract(year from booked) <> fiscal_year then raise exception 'invalid_opening'; end if;
 if exists (select 1 from jsonb_array_elements(x->'lines') l where
     coalesce(l->>'debit', '') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$' or coalesce(l->>'credit', '') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$'
     or ((l->>'debit')::numeric = 0) = ((l->>'credit')::numeric = 0)
     or not exists (select 1 from jsonb_array_elements(accounts) a where a->>'code' = btrim(l->>'account_code'))) then
   raise exception 'invalid_opening';
 end if;
 select sum((l->>'debit')::numeric), sum((l->>'credit')::numeric) into dr, cr from jsonb_array_elements(x->'lines') l;
 if dr <= 0 or dr <> cr then raise exception 'unbalanced'; end if;
 return jsonb_build_object('date', booked::text, 'label', left(btrim(coalesce(x->>'label', '')), 120),
   'lines', (select jsonb_agg(jsonb_build_object('account_code', btrim(l->>'account_code'), 'debit', l->>'debit', 'credit', l->>'credit')
               || case when nullif(btrim(coalesce(l->>'contact', '')), '') is not null then jsonb_build_object('contact', btrim(l->>'contact')) else '{}'::jsonb end)
             from jsonb_array_elements(x->'lines') l));
end $$;

create or replace function kas_private.create_practice(classroom uuid, student uuid, company_name text, account_template text,
  fiscal_year integer, material uuid, actor uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare target uuid; room record; item public.class_materials; entry uuid; opening_kind text;
begin
 select c.teacher_id,s.organization_id,o.owner_id into room from public.classes c
 join public.schools s on s.id=c.school_id join public.organizations o on o.id=s.organization_id where c.id=classroom;
 if not found then raise exception 'invalid_input'; end if;
 if material is not null then select * into item from public.class_materials m where m.id = material; end if;
 insert into public.companies(organization_id,name,template,practice_class,practice_student,practice_material)
 values(room.organization_id,company_name,account_template,classroom,student,material) returning id into target;
 insert into public.company_members values(target,student,'student'),(target,room.teacher_id,'teacher')
 on conflict (company_id,user_id) do nothing;
 insert into public.company_members values(target,room.owner_id,'school_admin')
 on conflict (company_id,user_id) do update set role_id='school_admin';
 if item.accounts is not null then
   insert into public.chart_of_accounts(company_id,code,name,name_en,kind,normal_balance)
   select target, a->>'code', a->>'name', a->>'name', a->>'kind', a->>'normal' from jsonb_array_elements(item.accounts) a;
 else
   perform kas_private.seed_company(target,account_template);
 end if;
 insert into public.fiscal_years values(target,fiscal_year);
 insert into public.accounting_periods(company_id,year,month) select target,fiscal_year,m from generate_series(1,12) m;
 if item.contacts is not null then
   insert into public.contacts(company_id,kind,code,name)
   select target, c->>'kind', c->>'code', c->>'name' from jsonb_array_elements(item.contacts) c;
 end if;
 if item.opening is not null then
   entry := gen_random_uuid();
   opening_kind := case when to_char((item.opening->>'date')::date, 'MM-DD') = '01-01' then 'opening' else 'general' end;
   insert into public.journal_entries(company_id,id,entry_date,memo,kind,created_by)
   values(target, entry, (item.opening->>'date')::date,
     left('Saldo awal dari naskah' || coalesce(nullif(' (' || (item.opening->>'label') || ')', ' ()'), ''), 240),
     opening_kind, coalesce(actor, room.teacher_id));
   insert into public.journal_lines(company_id,entry_id,line_no,account_code,debit,credit,contact_id)
   select target, entry, l.ordinality, l.value->>'account_code', (l.value->>'debit')::numeric, (l.value->>'credit')::numeric,
     (select c.id from public.contacts c where c.company_id = target and c.code = l.value->>'contact')
   from jsonb_array_elements(item.opening->'lines') with ordinality l;
   if opening_kind = 'opening' then
     insert into public.opening_balances select target, entry, line_no from public.journal_lines where company_id = target and entry_id = entry;
   end if;
 end if;
 if item.assets is not null then
   insert into public.fixed_assets(company_id,code,name,acquired_on,cost,residual,life_years,method,asset_account,accum_account,expense_account)
   select target, a->>'code', a->>'name', (a->>'acquired_on')::date, (a->>'cost')::numeric, (a->>'residual')::numeric,
     (a->>'life_years')::integer, a->>'method', a->>'asset_account', a->>'accum_account', a->>'expense_account'
   from jsonb_array_elements(item.assets) a;
 end if;
 return target;
end $$;

drop function public.kas_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb);
drop function kas_private.add_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb);

create function kas_private.add_material_from_document(classroom uuid, material_title text, account_template text, fiscal_year integer,
  company_name text, add_student_name boolean, accounts jsonb, opening jsonb, contacts jsonb default null, assets jsonb default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare item public.class_materials; pupil record; list jsonb; people jsonb; booked jsonb;
begin
 if not kas_private.can_class(classroom, true) then raise exception 'not_allowed'; end if;
 if length(btrim(coalesce(material_title, ''))) not between 1 and 80
    or account_template not in ('service','trading','manufacturing')
    or fiscal_year is null or fiscal_year not between 1900 and 9998
    or length(btrim(coalesce(company_name, ''))) > 100 then
   raise exception 'invalid_input';
 end if;
 if (select count(*) from public.class_materials m where m.class_id = classroom) >= 20 then raise exception 'too_many_materials'; end if;
 list := kas_private.clean_document_accounts(accounts);
 people := kas_private.clean_document_contacts(contacts);
 booked := kas_private.clean_document_opening(opening, list, fiscal_year);
 -- Kode kontak di saldo awal harus ada di daftar kontak, dan jenisnya cocok dengan akun kontrol (1-13xx pelanggan, 2-11xx pemasok).
 if exists (select 1 from jsonb_array_elements(coalesce(booked->'lines', '[]'::jsonb)) l where l ? 'contact'
     and not exists (select 1 from jsonb_array_elements(coalesce(people, '[]'::jsonb)) c where c->>'code' = l->>'contact'
       and c->>'kind' = case when l->>'account_code' like '1-13%' then 'customer' when l->>'account_code' like '2-11%' then 'supplier' end)) then
   raise exception 'invalid_contacts';
 end if;
 insert into public.class_materials(class_id,title,account_template,fiscal_year,company_name,add_student_name,created_by,accounts,opening,contacts,assets)
 values (classroom, btrim(material_title), account_template, fiscal_year, nullif(btrim(company_name), ''),
   coalesce(add_student_name, true), auth.uid(), list, booked, people, kas_private.clean_document_assets(assets, list))
 returning * into item;
 for pupil in select s.user_id, coalesce(nullif(btrim(p.display_name), ''), 'Siswa') as person
              from public.students s left join public.profiles p on p.id = s.user_id where s.class_id = classroom loop
   perform kas_private.create_practice(classroom, pupil.user_id, kas_private.material_company_name(item, pupil.person),
     item.account_template, item.fiscal_year, item.id, auth.uid());
 end loop;
 return item.id;
end $$;

create function public.kas_material_from_document(classroom uuid, material_title text, account_template text, fiscal_year integer,
  company_name text, add_student_name boolean, accounts jsonb, opening jsonb, contacts jsonb default null, assets jsonb default null)
returns uuid language sql set search_path='' as $$
 select kas_private.add_material_from_document(classroom, material_title, account_template, fiscal_year, company_name, add_student_name,
   accounts, opening, contacts, assets) $$;

revoke all on function kas_private.clean_document_contacts(jsonb) from public, anon, authenticated;
revoke all on function kas_private.clean_document_assets(jsonb,jsonb) from public, anon, authenticated;
revoke all on function kas_private.clean_document_opening(jsonb,jsonb,integer) from public, anon, authenticated;
revoke all on function kas_private.create_practice(uuid,uuid,text,text,integer,uuid,uuid) from public, anon, authenticated;
revoke all on function kas_private.add_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb,jsonb,jsonb) from public, anon, authenticated;
revoke all on function public.kas_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function kas_private.add_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb,jsonb,jsonb),
  public.kas_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb,jsonb,jsonb) to authenticated;
