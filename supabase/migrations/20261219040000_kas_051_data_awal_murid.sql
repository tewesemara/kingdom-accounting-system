-- KAS 050: murid menyiapkan sendiri data awal perusahaan latihannya, lalu dinilai otomatis.
-- 1. Materi bisa ditandai "murid mengisi data awal sendiri" (class_materials.self_setup): buku murid dimulai kosong,
--    sedangkan daftar akun, saldo awal, pelanggan/pemasok, persediaan, dan aset tetap materi menjadi kunci.
-- 2. Di buku seperti itu (companies.self_setup) murid boleh menambah, mengubah, menonaktifkan, dan menghapus akun.
-- 3. Saldo awal boleh bertanggal awal bulan mana pun; akun piutang/utang usaha dikenali dari akun terhubung atau nama akun
--    (tidak lagi hanya kode 1-13xx / 2-11xx), juga di buku pembantu.
-- 4. Persediaan awal per barang bisa diisi di menu Saldo awal (barang masuk bertanda "Saldo awal").
-- 5. Jenis soal baru 'setup' "Siapkan data awal": dinilai per bagian (akun, saldo awal, pelanggan/pemasok, persediaan, aset).

alter table public.class_materials add column self_setup boolean not null default false;
alter table public.companies add column self_setup boolean not null default false;

-- Boleh mengelola daftar akun: admin sekolah (izin manage), atau murid pemilik buku latihan "isi data awal sendiri".
create function kas_private.can_setup(target uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select kas_private.can_company(target,'manage') or exists (
   select 1 from public.companies c where c.id = target and c.self_setup and c.practice_student = (select auth.uid()))
$$;

create or replace function kas_private.add_account(target uuid, account_code text, name_id text, name_en text,
  account_kind text, header boolean default false, balance text default null)
returns void language plpgsql security definer set search_path to '' as $$
begin
 if not kas_private.can_setup(target) then raise exception 'not_allowed'; end if;
 insert into public.chart_of_accounts(company_id,code,name,name_en,kind,is_header,normal_balance)
 values(target,account_code,name_id,coalesce(nullif(btrim(name_en),''),name_id),account_kind,header,balance);
 perform kas_private.audit(target,'account_created',jsonb_build_object('code',account_code));
end $$;

create or replace function kas_private.set_account_active(target uuid, account_code text, active boolean)
returns void language plpgsql security definer set search_path to '' as $$
begin
 if not kas_private.can_setup(target) then raise exception 'not_allowed'; end if;
 update public.chart_of_accounts set is_active=active
 where company_id=target and code=account_code and not is_header;
 if not found then raise exception 'invalid_account'; end if;
 perform kas_private.audit(target, case when active then 'account_activated' else 'account_deactivated' end,
   jsonb_build_object('code',account_code));
end $$;

-- Ubah akun: nama selalu boleh; kode, jenis, saldo normal, dan induk hanya bila akun belum dipakai di jurnal/bukti/aset.
create function public.kas_account_edit(target uuid, account_code text, new_code text, name_id text, account_kind text,
  header boolean default false, balance text default null)
returns void language plpgsql security definer set search_path to '' as $$
declare old public.chart_of_accounts%rowtype;
begin
 if not kas_private.can_setup(target) then raise exception 'not_allowed'; end if;
 select * into old from public.chart_of_accounts where company_id=target and code=kas_account_edit.account_code for update;
 if not found then raise exception 'invalid_account'; end if;
 if length(btrim(coalesce(name_id,''))) not between 1 and 120 then raise exception 'invalid_input'; end if;
 begin
   update public.chart_of_accounts set code=btrim(new_code), name=btrim(name_id),
     name_en=case when old.name_en=old.name then btrim(name_id) else old.name_en end,
     kind=account_kind, is_header=coalesce(header,false),
     normal_balance=coalesce(balance, case when account_kind in ('asset','cost_of_sales','expense','other_expense') then 'debit' else 'credit' end)
   where company_id=target and code=kas_account_edit.account_code;
 exception when foreign_key_violation then raise exception 'account_in_use';
 end;
 if (btrim(new_code) <> old.code or account_kind <> old.kind or coalesce(header,false) <> old.is_header)
    and (exists (select 1 from public.journal_lines where company_id=target and journal_lines.account_code in (old.code, btrim(new_code)))
      or exists (select 1 from public.fixed_assets f where f.company_id=target and old.code in (f.asset_account,f.accum_account,f.expense_account))) then
   raise exception 'account_in_use';
 end if;
 perform kas_private.audit(target,'account_edited',jsonb_build_object('code',kas_account_edit.account_code,'new_code',btrim(new_code)));
end $$;

-- Hapus akun yang belum pernah dipakai.
create function public.kas_account_delete(target uuid, account_code text)
returns void language plpgsql security definer set search_path to '' as $$
begin
 if not kas_private.can_setup(target) then raise exception 'not_allowed'; end if;
 if exists (select 1 from public.fixed_assets f where f.company_id=target and kas_account_delete.account_code in (f.asset_account,f.accum_account,f.expense_account)) then
   raise exception 'account_in_use';
 end if;
 begin
   delete from public.chart_of_accounts where company_id=target and code=kas_account_delete.account_code;
 exception when foreign_key_violation then raise exception 'account_in_use';
 end;
 if not found then raise exception 'invalid_account'; end if;
 perform kas_private.audit(target,'account_deleted',jsonb_build_object('code',kas_account_delete.account_code));
end $$;

-- Jenis kontak untuk akun kontrol: piutang usaha = pelanggan, utang usaha = pemasok.
-- Akun dikenali dari akun terhubung, dari namanya (piutang/utang usaha atau dagang, accounts receivable/payable),
-- atau kode lama 1-13xx / 2-11xx yang bernama piutang/utang. Kode naskah yang berbeda (mis. 1-1200 Piutang Dagang) ikut dikenali.
create function kas_private.receivable_name(value text) returns boolean
language sql immutable set search_path='' as $$
 select lower(btrim(coalesce(value,''))) ~ '^(piutang (usaha|dagang)|accounts receivable|trade receivable)'
$$;
create function kas_private.payable_name(value text) returns boolean
language sql immutable set search_path='' as $$
 select lower(btrim(coalesce(value,''))) ~ '^(h?utang (usaha|dagang)|accounts payable|trade payable)'
$$;

create function kas_private.control_kind(target uuid, code text) returns text
language sql stable security definer set search_path='' as $$
 select case
   when code = kas_private.link(target,'receivable') then 'customer'
   when code = kas_private.link(target,'payable') then 'supplier'
   when a.kind = 'asset' and (kas_private.receivable_name(a.name) or (code like '1-13%' and a.name ilike '%piutang%')) then 'customer'
   when a.kind = 'liability' and (kas_private.payable_name(a.name) or (code like '2-11%' and a.name ~* '(^| )h?utang')) then 'supplier'
 end
 from (select null) z left join public.chart_of_accounts a on a.company_id = target and a.code = control_kind.code
$$;

-- Sama untuk daftar akun naskah (sebelum perusahaan dibuat). Bila tidak ada akun bernama piutang/utang usaha, kode 1-13xx / 2-11xx.
create function kas_private.doc_control_kind(list jsonb, code text) returns text
language sql immutable set search_path='' as $$
 with a as (select x->>'code' c, x->>'name' n from jsonb_array_elements(coalesce(list,'[]'::jsonb)) x)
 select case
   when exists (select 1 from a where a.c = code and kas_private.receivable_name(a.n)) then 'customer'
   when exists (select 1 from a where a.c = code and kas_private.payable_name(a.n)) then 'supplier'
   when code like '1-13%' and not exists (select 1 from a where kas_private.receivable_name(a.n)) then 'customer'
   when code like '2-11%' and not exists (select 1 from a where kas_private.payable_name(a.n)) then 'supplier'
 end
$$;

-- Saldo awal: tanggal awal bulan mana pun, kontak menurut akun kontrol.
create or replace function kas_private.save_opening(target uuid, booked_on date, description text, items jsonb)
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

 -- kas_051: saldo awal boleh bertanggal awal bulan mana pun (mis. per 1 Desember seperti naskah UKK), tidak harus 1 Januari.
 if booked_on is null or extract(day from booked_on)<>1 then raise exception 'invalid_opening'; end if;
 if description is null or length(btrim(description)) not between 1 and 240 then raise exception 'invalid_input'; end if;
 select locked into period_locked from public.accounting_periods where company_id=target
   and year=extract(year from booked_on) and month=extract(month from booked_on) for update;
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
 -- Pelanggan hanya pada akun piutang usaha, pemasok hanya pada akun utang usaha (dikenali dari akun terhubung / nama akun, kas_051).
 if exists (select 1 from jsonb_array_elements(items) x
   where nullif(x->>'contact_id','') is not null and (x->>'contact_id' !~ '^[0-9a-fA-F-]{36}$'
     or not exists (select 1 from public.contacts c where c.company_id=target and c.id=(x->>'contact_id')::uuid
       and c.kind = kas_private.control_kind(target, x->>'account_code')))) then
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

-- Buku pembantu: akun kontrol dikenali lewat control_kind (bukan hanya kode 1-13xx / 2-11xx).
create or replace function public.kas_subledger(target uuid, contact_kind text, through_date date)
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
   and kas_private.control_kind(target, l.account_code) = contact_kind
 order by c.code, j.entry_date, j.created_at, j.id, l.line_no
$$;

-- Persediaan awal per barang (barang masuk bertanda "Saldo awal").
create function public.kas_opening_stock(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'read') then raise exception 'not_allowed'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('code', i.code, 'name', i.name, 'unit', i.unit, 'method', i.method,
     'qty', coalesce(m.qty, 0)::text, 'unit_cost', coalesce(m.unit_cost, 0)::text, 'date', m.move_date) order by i.code)
   from public.inventory_items i
   left join lateral (select sum(v.qty) qty, max(v.unit_cost) unit_cost, min(v.move_date) move_date from public.inventory_moves v
     where v.company_id = target and v.item_id = i.id and v.kind = 'in' and v.memo = 'Saldo awal') m on true
   where i.company_id = target), '[]'::jsonb);
end $$;

-- Simpan persediaan awal: barang dibuat/diperbarui menurut kode; barang masuk "Saldo awal" lama diganti.
create function public.kas_opening_stock_save(target uuid, booked_on date, items jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare list jsonb;
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 if booked_on is null then raise exception 'invalid_input'; end if;
 list := kas_private.clean_document_stock(items);
 perform 1 from public.companies where id = target for update;
 delete from public.inventory_moves v using public.inventory_items i
 where v.company_id = target and i.company_id = target and i.id = v.item_id and v.kind = 'in' and v.memo = 'Saldo awal';
 if list is null then return; end if;
 insert into public.inventory_items(company_id,code,name,unit,method)
 select target, s->>'code', s->>'name', s->>'unit', s->>'method' from jsonb_array_elements(list) s
 on conflict (company_id, code) do update set name = excluded.name, unit = excluded.unit, method = excluded.method;
 insert into public.inventory_moves(company_id,item_id,move_date,kind,qty,unit_cost,memo)
 select target, i.id, booked_on, 'in', (s->>'qty')::numeric, (s->>'unit_cost')::numeric, 'Saldo awal'
 from jsonb_array_elements(list) s join public.inventory_items i on i.company_id = target and i.code = s->>'code';
 perform kas_private.audit(target,'opening_stock_saved',jsonb_build_object('items',jsonb_array_length(list)));
end $$;


create or replace function kas_private.create_practice(classroom uuid, student uuid, company_name text, account_template text,
  fiscal_year integer, material uuid, actor uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare target uuid; room record; item public.class_materials; entry uuid; opening_kind text; own boolean;
begin
 select c.teacher_id,s.organization_id,o.owner_id into room from public.classes c
 join public.schools s on s.id=c.school_id join public.organizations o on o.id=s.organization_id where c.id=classroom;
 if not found then raise exception 'invalid_input'; end if;
 if material is not null then select * into item from public.class_materials m where m.id = material; end if;
 -- kas_051: materi "murid mengisi data awal sendiri": buku murid dimulai kosong (tanpa akun, saldo awal, kontak, aset, barang);
 -- data awal materi menjadi kunci soal "Siapkan data awal".
 own := coalesce(item.self_setup, false);
 insert into public.companies(organization_id,name,template,practice_class,practice_student,practice_material,self_setup)
 values(room.organization_id,company_name,account_template,classroom,student,material,own) returning id into target;
 insert into public.company_members values(target,student,'student'),(target,room.teacher_id,'teacher')
 on conflict (company_id,user_id) do nothing;
 insert into public.company_members values(target,room.owner_id,'school_admin')
 on conflict (company_id,user_id) do update set role_id='school_admin';
 if own then
   insert into public.fiscal_years values(target,fiscal_year);
   insert into public.accounting_periods(company_id,year,month) select target,fiscal_year,m from generate_series(1,12) m;
   return target;
 end if;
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
 -- Persediaan awal: barang di kartu persediaan + barang masuk pada tanggal saldo awal.
 if item.stock is not null then
   insert into public.inventory_items(company_id,code,name,unit,method)
   select target, s->>'code', s->>'name', s->>'unit', s->>'method' from jsonb_array_elements(item.stock) s;
   insert into public.inventory_moves(company_id,item_id,move_date,kind,qty,unit_cost,memo)
   select target, i.id, coalesce((item.opening->>'date')::date, make_date(fiscal_year,1,1)), 'in', (s->>'qty')::numeric, (s->>'unit_cost')::numeric, 'Saldo awal'
   from jsonb_array_elements(item.stock) s join public.inventory_items i on i.company_id = target and i.code = s->>'code';
 end if;
 return target;
end $$;

drop function public.kas_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb,jsonb,jsonb,jsonb);
drop function kas_private.add_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb,jsonb,jsonb,jsonb);

create function kas_private.add_material_from_document(classroom uuid, material_title text, account_template text, fiscal_year integer,
  company_name text, add_student_name boolean, accounts jsonb, opening jsonb, contacts jsonb default null, assets jsonb default null, stock jsonb default null, self_setup boolean default false)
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
       and c->>'kind' = kas_private.doc_control_kind(list, l->>'account_code'))) then
   raise exception 'invalid_contacts';
 end if;
 insert into public.class_materials(class_id,title,account_template,fiscal_year,company_name,add_student_name,created_by,accounts,opening,contacts,assets,stock,self_setup)
 values (classroom, btrim(material_title), account_template, fiscal_year, nullif(btrim(company_name), ''),
   coalesce(add_student_name, true), auth.uid(), list, booked, people, kas_private.clean_document_assets(assets, list), kas_private.clean_document_stock(stock),
   coalesce(self_setup, false) and list is not null)
 returning * into item;
 for pupil in select s.user_id, coalesce(nullif(btrim(p.display_name), ''), 'Siswa') as person
              from public.students s left join public.profiles p on p.id = s.user_id where s.class_id = classroom loop
   perform kas_private.create_practice(classroom, pupil.user_id, kas_private.material_company_name(item, pupil.person),
     item.account_template, item.fiscal_year, item.id, auth.uid());
 end loop;
 return item.id;
end $$;

create function public.kas_material_from_document(classroom uuid, material_title text, account_template text, fiscal_year integer,
  company_name text, add_student_name boolean, accounts jsonb, opening jsonb, contacts jsonb default null, assets jsonb default null,
  stock jsonb default null, self_setup boolean default false)
returns uuid language sql set search_path='' as $$
 select kas_private.add_material_from_document(classroom, material_title, account_template, fiscal_year, company_name, add_student_name,
   accounts, opening, contacts, assets, stock, self_setup) $$;


-- 5. Soal "Siapkan data awal" ----------------------------------------------------------------
alter table public.assignment_items add column setup jsonb;
alter table public.assignment_items drop constraint assignment_items_kind_check;
alter table public.assignment_items add constraint assignment_items_kind_check
  check (kind in ('case','choice','short','report','setup'));
alter table public.assignment_items add constraint assignment_items_setup_check
  check ((kind = 'setup') = (setup is not null));

create function kas_private.clean_setup(x jsonb) returns jsonb
language sql immutable set search_path='' as $$
 select case when jsonb_typeof(x) = 'object' and jsonb_typeof(x->'sections') = 'array'
   and jsonb_array_length(x->'sections') between 1 and 5
   and not exists (select 1 from jsonb_array_elements(x->'sections') s
     where jsonb_typeof(s) <> 'string' or s #>> '{}' not in ('accounts','opening','contacts','stock','assets'))
 then jsonb_build_object('sections', (select jsonb_agg(distinct s order by s) from jsonb_array_elements_text(x->'sections') s)) end
$$;

create function kas_private.name_key(value text) returns text
language sql immutable set search_path='' as $$
 select btrim(regexp_replace(lower(coalesce(value,'')), '[^a-z0-9]+', ' ', 'g'))
$$;

-- Nilai data awal: setiap bagian {ok, possible, wrong: [...]} dan totalnya. Bagian yang kuncinya kosong dilewati.
--   accounts : akun materi ada di buku murid dengan kode, nama, dan jenis yang sama.
--   opening  : tanggal saldo awal sama (1 poin) + saldo setiap akun di jurnal saldo awal sama; akun bersaldo yang tidak ada di kunci = salah.
--   contacts : pelanggan/pemasok materi ada (jenis + nama) dan saldo awalnya per nama sama.
--   stock    : barang materi ada (kode atau nama) dengan metode, jumlah, dan harga per unit saldo awal yang sama.
--   assets   : aset materi ada (kode atau nama) dengan tanggal beli, harga perolehan, residu, umur, dan metode yang sama.
create function kas_private.setup_score(material uuid, practice uuid, spec jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare m public.class_materials; result jsonb := '{}'::jsonb; ok_all integer := 0; possible_all integer := 0;
  ok integer; possible integer; wrong jsonb; opening_entry uuid; opening_date date; s text;
begin
 select * into m from public.class_materials where id = material;
 if not found or practice is null then
   return jsonb_build_object('ok', 0, 'possible', 1, 'sections', '{}'::jsonb, 'missing_material', true);
 end if;
 select id, entry_date into opening_entry, opening_date from public.journal_entries
 where company_id = practice and kind = 'opening' order by entry_date limit 1;
 for s in select jsonb_array_elements_text(spec->'sections') loop
   ok := 0; possible := 0; wrong := '[]'::jsonb;
   if s = 'accounts' and m.accounts is not null then
     select count(*), count(*) filter (where a.code is not null and kas_private.name_key(a.name) = kas_private.name_key(k->>'name') and a.kind = k->>'kind'),
       coalesce(jsonb_agg((k->>'code') || ' ' || (k->>'name')) filter (where not (a.code is not null and kas_private.name_key(a.name) = kas_private.name_key(k->>'name') and a.kind = k->>'kind')), '[]'::jsonb)
     into possible, ok, wrong
     from jsonb_array_elements(m.accounts) k
     left join public.chart_of_accounts a on a.company_id = practice and a.code = k->>'code' and not a.is_header;
   elsif s = 'opening' and m.opening is not null then
     with key as (
       select l->>'account_code' c, sum((l->>'debit')::numeric - (l->>'credit')::numeric) n
       from jsonb_array_elements(m.opening->'lines') l group by 1
     ), mine as (
       select account_code c, sum(debit - credit) n from public.journal_lines
       where company_id = practice and entry_id = opening_entry group by 1
     ), j as (
       select coalesce(key.c, mine.c) c, key.n kn, mine.n mn from key full join mine on mine.c = key.c
       where coalesce(key.n, 0) <> 0 or coalesce(mine.n, 0) <> 0
     )
     select count(*), count(*) filter (where kn = mn),
       coalesce(jsonb_agg(c) filter (where kn is distinct from mn), '[]'::jsonb)
     into possible, ok, wrong from j;
     possible := possible + 1;
     if opening_date = (m.opening->>'date')::date then ok := ok + 1; else wrong := wrong || to_jsonb('tanggal ' || (m.opening->>'date')); end if;
   elsif s = 'contacts' and m.contacts is not null then
     select count(*), count(*) filter (where got = (k->>'amount')::numeric),
       coalesce(jsonb_agg(k->>'name') filter (where got is distinct from (k->>'amount')::numeric), '[]'::jsonb)
     into possible, ok, wrong
     from jsonb_array_elements(m.contacts) k
     left join lateral (
       select coalesce(sum(case when c.kind = 'customer' then l.debit - l.credit else l.credit - l.debit end), 0) got
       from public.contacts c left join public.journal_lines l on l.company_id = practice and l.entry_id = opening_entry and l.contact_id = c.id
       where c.company_id = practice and c.kind = k->>'kind' and kas_private.name_key(c.name) = kas_private.name_key(k->>'name')
       group by c.id limit 1
     ) x on true;
   elsif s = 'stock' and m.stock is not null then
     select count(*), count(*) filter (where i.id is not null and i.method = coalesce(k->>'method','fifo')
         and v.qty = (k->>'qty')::numeric and v.unit_cost = (k->>'unit_cost')::numeric),
       coalesce(jsonb_agg(k->>'name') filter (where not (i.id is not null and i.method = coalesce(k->>'method','fifo')
         and v.qty is not distinct from (k->>'qty')::numeric and v.unit_cost is not distinct from (k->>'unit_cost')::numeric)), '[]'::jsonb)
     into possible, ok, wrong
     from jsonb_array_elements(m.stock) k
     left join lateral (select * from public.inventory_items i where i.company_id = practice
       and (lower(i.code) = lower(k->>'code') or kas_private.name_key(i.name) = kas_private.name_key(k->>'name'))
       order by (lower(i.code) = lower(k->>'code')) desc limit 1) i on true
     left join lateral (select sum(qty) qty, max(unit_cost) unit_cost from public.inventory_moves v
       where v.company_id = practice and v.item_id = i.id and v.kind = 'in' and v.memo = 'Saldo awal') v on true;
   elsif s = 'assets' and m.assets is not null then
     select count(*), count(*) filter (where f.id is not null and f.acquired_on = (k->>'acquired_on')::date and f.cost = (k->>'cost')::numeric
         and f.residual = coalesce((k->>'residual')::numeric, 0) and f.life_years = (k->>'life_years')::integer and f.method = k->>'method'),
       coalesce(jsonb_agg(k->>'name') filter (where not (f.id is not null and f.acquired_on = (k->>'acquired_on')::date and f.cost = (k->>'cost')::numeric
         and f.residual = coalesce((k->>'residual')::numeric, 0) and f.life_years = (k->>'life_years')::integer and f.method = k->>'method')), '[]'::jsonb)
     into possible, ok, wrong
     from jsonb_array_elements(m.assets) k
     left join lateral (select * from public.fixed_assets f where f.company_id = practice
       and (lower(f.code) = lower(k->>'code') or kas_private.name_key(f.name) = kas_private.name_key(k->>'name'))
       order by (lower(f.code) = lower(k->>'code')) desc limit 1) f on true;
   else
     continue;
   end if;
   result := result || jsonb_build_object(s, jsonb_build_object('ok', ok, 'possible', possible, 'wrong', wrong));
   ok_all := ok_all + ok; possible_all := possible_all + possible;
 end loop;
 return jsonb_build_object('ok', ok_all, 'possible', greatest(possible_all, 1), 'sections', result);
end $$;

CREATE OR REPLACE FUNCTION kas_private.save_assignment(target uuid, classroom uuid, assignment_title text, body text, due timestamp with time zone, final_check numeric, items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare current_status text; current_class uuid; x jsonb; n integer; kind_name text; has_case boolean := false; element text; posting text; picture text; spec jsonb; nota jsonb; setup_spec jsonb;
begin
 if auth.uid() is null then raise exception 'not_allowed'; end if;
 if length(btrim(coalesce(assignment_title,''))) not between 1 and 160 or length(coalesce(body,'')) > 4000
    or final_check is null or final_check < 0 or final_check > 1000 then raise exception 'invalid_input'; end if;
 if items is null or jsonb_typeof(items) <> 'array' or jsonb_array_length(items) not between 1 and 100 then
   raise exception 'invalid_item';
 end if;
 if target is null then
   if not kas_private.can_class(classroom, true) then raise exception 'not_allowed'; end if;
   insert into public.assignments(class_id,title,instructions,due_at,final_points,created_by)
   values (classroom, btrim(assignment_title), coalesce(body,''), due, final_check, auth.uid()) returning id into target;
 else
   select class_id, status into current_class, current_status from public.assignments where id = target for update;
   if not found or not kas_private.can_class(current_class, true) then raise exception 'not_allowed'; end if;
   if current_status <> 'draft' then raise exception 'assignment_locked'; end if;
   update public.assignments set title = btrim(assignment_title), instructions = coalesce(body,''), due_at = due,
     final_points = final_check, updated_at = now() where id = target;
   delete from public.assignment_items where assignment_id = target;
 end if;
 for x, n in select value, ordinality from jsonb_array_elements(items) with ordinality loop
   kind_name := x->>'kind';
   element := nullif(btrim(coalesce(x->>'cp_element','')), '');
   posting := coalesce(nullif(x->>'entry_kind',''), 'general');
   picture := nullif(btrim(coalesce(x->>'image','')), '');
   if jsonb_typeof(x) <> 'object' or kind_name not in ('case','choice','short','report','setup')
      or length(btrim(coalesce(x->>'prompt',''))) not between 1 and 2000
      or coalesce(x->>'points','') !~ '^[0-9]{1,4}([.][0-9]{1,2})?$' or (x->>'points')::numeric <= 0
      or (element is not null and not exists (select 1 from public.cp_elements where code = element))
      or posting not in ('general','adjusting')
      or (picture is not null and picture !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp)$') then
     raise exception 'invalid_item' using detail = n::text;
   end if;
   if kind_name = 'case' then
     nota := null;
     if x ? 'document' and jsonb_typeof(x->'document') <> 'null' then
       nota := kas_private.clean_document(x->'document');
       if nota is null then raise exception 'invalid_item' using detail = n::text; end if;
     end if;
     if coalesce(x->>'tx_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or not kas_private.valid_lines(x->'answer'->'lines') then raise exception 'invalid_item' using detail = n::text; end if;
     has_case := true;
     insert into public.assignment_items(assignment_id,item_no,kind,prompt,tx_date,options,points,cp_element,entry_kind,document)
     values (target, n, 'case', btrim(x->>'prompt'), (x->>'tx_date')::date, null, (x->>'points')::numeric, element, posting, nota);
     insert into public.assignment_keys values (target, n, jsonb_build_object('lines', x->'answer'->'lines'));
   elsif kind_name = 'choice' then
     if not kas_private.valid_choice(x) then raise exception 'invalid_item' using detail = n::text; end if;
     insert into public.assignment_items(assignment_id,item_no,kind,prompt,tx_date,options,points,cp_element,multi)
     values (target, n, 'choice', btrim(x->>'prompt'), null, x->'options', (x->>'points')::numeric, element, x->'answer' ? 'choices');
     insert into public.assignment_keys values (target, n, case when x->'answer' ? 'choices'
       then jsonb_build_object('choices', (select jsonb_agg(distinct (c #>> '{}')::integer order by (c #>> '{}')::integer) from jsonb_array_elements(x->'answer'->'choices') c))
       else jsonb_build_object('choice', (x->'answer'->>'choice')::integer) end);
   elsif kind_name = 'setup' then
     -- kas_051: soal "Siapkan data awal" (dinilai dari data awal di buku murid, kuncinya data materi).
     setup_spec := kas_private.clean_setup(x->'setup');
     if setup_spec is null then raise exception 'invalid_item' using detail = n::text; end if;
     insert into public.assignment_items(assignment_id,item_no,kind,prompt,tx_date,options,points,cp_element,setup)
     values (target, n, 'setup', btrim(x->>'prompt'), null, null, (x->>'points')::numeric, element, setup_spec);
     insert into public.assignment_keys values (target, n, jsonb_build_object('setup', setup_spec->'sections'));
   elsif kind_name = 'report' then
     spec := kas_private.clean_report(x->'report');
     if spec is null then raise exception 'invalid_item' using detail = n::text; end if;
     insert into public.assignment_items(assignment_id,item_no,kind,prompt,tx_date,options,points,cp_element,report)
     values (target, n, 'report', btrim(x->>'prompt'), null, null, (x->>'points')::numeric, element, spec);
     insert into public.assignment_keys values (target, n, jsonb_build_object('report', spec->>'type'));
   else
     if jsonb_typeof(x->'answer'->'accepted') <> 'array' or jsonb_array_length(x->'answer'->'accepted') not between 1 and 10
        or exists (select 1 from jsonb_array_elements(x->'answer'->'accepted') o
                   where jsonb_typeof(o) <> 'string' or length(btrim(o #>> '{}')) not between 1 and 200) then
       raise exception 'invalid_item' using detail = n::text;
     end if;
     insert into public.assignment_items(assignment_id,item_no,kind,prompt,tx_date,options,points,cp_element)
     values (target, n, 'short', btrim(x->>'prompt'), null, null, (x->>'points')::numeric, element);
     insert into public.assignment_keys values (target, n, jsonb_build_object('accepted', x->'answer'->'accepted'));
   end if;
   if picture is not null then
     update public.assignment_items set image_path = picture where assignment_id = target and item_no = n;
   end if;
 end loop;
 if final_check > 0 and not has_case then raise exception 'invalid_input'; end if;
 return target;
end $function$;

CREATE OR REPLACE FUNCTION kas_private.grade(target uuid, student uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare item record; answers jsonb; ans jsonb; earned numeric; ratio numeric; matched integer; nk integer; na integer;
  total numeric := 0; possible numeric := 0; final_pts numeric; final_ratio numeric := 1; accounts integer;
  practice uuid; assignment_mode text; extra jsonb; expected jsonb; result jsonb; material uuid;
begin
 select s.answers, a.final_points, s.practice_company, a.mode, a.material_id into answers, final_pts, practice, assignment_mode, material
 from public.submissions s join public.assignments a on a.id = s.assignment_id
 where s.assignment_id = target and s.student_id = student;
 delete from public.submission_items where assignment_id = target and student_id = student;
 for item in select i.item_no, i.kind, i.points, i.report, i.setup, k.answer as key from public.assignment_items i
   join public.assignment_keys k using (assignment_id, item_no) where i.assignment_id = target order by i.item_no loop
   ans := answers -> item.item_no::text;
   ratio := 0;
   if item.kind = 'case' then
     select count(*) into nk from kas_private.line_set(item.key->'lines');
     select count(*) into na from kas_private.line_set(ans->'lines');
     select coalesce(sum(least(k.n, a.n)), 0) into matched
     from (select account_code, side, amount, count(*) n from kas_private.line_set(item.key->'lines') group by 1,2,3) k
     join (select account_code, side, amount, count(*) n from kas_private.line_set(ans->'lines') group by 1,2,3) a
       using (account_code, side, amount);
     ratio := case when greatest(nk, na) = 0 then 0 else matched::numeric / greatest(nk, na) end;
     earned := round(item.points * ratio, 2);
     insert into public.submission_items values (target, student, item.item_no, earned, item.points, ratio = 1,
       jsonb_build_object('matched', matched, 'key_lines', nk, 'answer_lines', na));
   elsif item.kind = 'report' then
     -- Latihan mandiri tidak memposting jurnal: jawaban jurnal di tugas ini ikut dihitung ke dasar laporan.
     -- Soal bukti tidak ikut: buktinya sudah berjurnal di buku murid (kas_047).
     extra := case when assignment_mode = 'practice' then (
       select coalesce(jsonb_agg(answers -> i.item_no::text -> 'lines'), '[]'::jsonb) from public.assignment_items i
       where i.assignment_id = target and i.kind = 'case' and i.document is null and kas_private.valid_lines(answers -> i.item_no::text -> 'lines')) end;
     expected := kas_private.report_expected(item.report, practice, extra);
     result := kas_private.report_score(expected, ans->'report');
     ratio := case when (result->>'possible')::numeric > 0 then (result->>'ok')::numeric / (result->>'possible')::numeric else 0 end;
     earned := round(item.points * ratio, 2);
     insert into public.submission_items values (target, student, item.item_no, earned, item.points, ratio = 1, result);
   elsif item.kind = 'setup' then
     -- kas_051: data awal yang murid isi sendiri dibandingkan dengan data awal materi.
     result := kas_private.setup_score(material, practice, item.setup);
     ratio := case when (result->>'possible')::numeric > 0 then (result->>'ok')::numeric / (result->>'possible')::numeric else 0 end;
     earned := round(item.points * ratio, 2);
     insert into public.submission_items values (target, student, item.item_no, earned, item.points, ratio = 1, result);
   elsif item.kind = 'choice' then
     ratio := case
       when item.key ? 'choices' then case when jsonb_typeof(ans->'choices') = 'array' and
         (select coalesce(jsonb_agg(distinct v order by v), '[]'::jsonb) from jsonb_array_elements_text(ans->'choices') t(c)
            cross join lateral (select case when c ~ '^[0-9]$' then c::integer end v) z where v is not null) = item.key->'choices'
         then 1 else 0 end
       when ans ? 'choice' and (ans->>'choice') = (item.key->>'choice') then 1 else 0 end;
     earned := item.points * ratio;
     insert into public.submission_items values (target, student, item.item_no, earned, item.points, ratio = 1, '{}'::jsonb);
   else
     ratio := case when exists (select 1 from jsonb_array_elements_text(item.key->'accepted') v
                  where kas_private.normal_text(v) = kas_private.normal_text(ans->>'text')
                    and kas_private.normal_text(ans->>'text') <> '') then 1 else 0 end;
     earned := item.points * ratio;
     insert into public.submission_items values (target, student, item.item_no, earned, item.points, ratio = 1, '{}'::jsonb);
   end if;
   total := total + earned; possible := possible + item.points;
 end loop;
 if final_pts > 0 then
   with key_net as (
     select l.account_code, sum(case l.side when 'D' then l.amount else -l.amount end) net
     from public.assignment_keys k join public.assignment_items i using (assignment_id, item_no)
     cross join lateral kas_private.line_set(k.answer->'lines') l
     where k.assignment_id = target and i.kind = 'case' group by 1
   ), ans_net as (
     select l.account_code, sum(case l.side when 'D' then l.amount else -l.amount end) net
     from public.assignment_items i
     cross join lateral kas_private.line_set(answers -> i.item_no::text -> 'lines') l
     where i.assignment_id = target and i.kind = 'case' group by 1
   ), joined as (
     select coalesce(k.net, 0) kn, coalesce(a.net, 0) an
     from key_net k full join ans_net a using (account_code)
     where coalesce(k.net, 0) <> 0 or coalesce(a.net, 0) <> 0
   )
   select count(*), count(*) filter (where kn = an) into accounts, matched from joined;
   final_ratio := case when accounts = 0 then 1 else matched::numeric / accounts end;
   total := total + round(final_pts * final_ratio, 2); possible := possible + final_pts;
 end if;
 update public.submissions set auto_score = total, max_score = possible,
   final_earned = case when final_pts > 0 then round(final_pts * final_ratio, 2) end, graded_at = now()
 where assignment_id = target and student_id = student;
end $function$;

revoke all on function kas_private.can_setup(uuid), kas_private.control_kind(uuid,text), kas_private.doc_control_kind(jsonb,text),
  kas_private.clean_setup(jsonb), kas_private.setup_score(uuid,uuid,jsonb), kas_private.name_key(text),
  kas_private.receivable_name(text), kas_private.payable_name(text) from public, anon;
grant execute on function kas_private.receivable_name(text), kas_private.payable_name(text) to authenticated;
grant execute on function kas_private.can_setup(uuid), kas_private.control_kind(uuid,text) to authenticated;
revoke all on function public.kas_account_edit(uuid,text,text,text,text,boolean,text), public.kas_account_delete(uuid,text),
  public.kas_opening_stock(uuid), public.kas_opening_stock_save(uuid,date,jsonb) from public, anon;
grant execute on function public.kas_account_edit(uuid,text,text,text,text,boolean,text), public.kas_account_delete(uuid,text),
  public.kas_opening_stock(uuid), public.kas_opening_stock_save(uuid,date,jsonb) to authenticated, service_role;
revoke all on function kas_private.create_practice(uuid,uuid,text,text,integer,uuid,uuid) from public, anon, authenticated;
revoke all on function kas_private.add_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb,jsonb,jsonb,jsonb,boolean) from public, anon, authenticated;
revoke all on function public.kas_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb,jsonb,jsonb,jsonb,boolean) from public, anon, authenticated;
grant execute on function kas_private.add_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb,jsonb,jsonb,jsonb,boolean),
  public.kas_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb,jsonb,jsonb,jsonb,boolean) to authenticated;
