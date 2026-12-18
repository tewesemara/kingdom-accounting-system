-- KAS 045: persediaan awal (kartu persediaan) pada materi dari naskah / soal otomatis dengan saldo awal.
-- Materi bisa membawa daftar barang dengan jumlah dan harga pokok per unit saldo awal. Saat perusahaan latihan murid dibuat,
-- barang dipasang di Kartu persediaan (inventory_items) dan saldo awalnya dicatat sebagai barang masuk pada tanggal saldo awal.

alter table public.class_materials add column stock jsonb;

create function kas_private.clean_document_stock(x jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare result jsonb;
begin
 if x is null or jsonb_typeof(x) = 'null' or (jsonb_typeof(x) = 'array' and jsonb_array_length(x) = 0) then return null; end if;
 if jsonb_typeof(x) <> 'array' or jsonb_array_length(x) > 200 then raise exception 'invalid_stock'; end if;
 if exists (select 1 from jsonb_array_elements(x) s where jsonb_typeof(s) <> 'object'
     or coalesce(btrim(s->>'code'), '') !~ '^[A-Za-z0-9._-]{1,20}$'
     or length(btrim(coalesce(s->>'name', ''))) not between 1 and 120
     or length(btrim(coalesce(s->>'unit', 'unit'))) not between 1 and 20
     or coalesce(s->>'method', 'fifo') not in ('fifo','average')
     or coalesce(s->>'qty', '') !~ '^[0-9]{1,12}([.][0-9]{1,2})?$'
     or coalesce(s->>'unit_cost', '') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$') then raise exception 'invalid_stock'; end if;
 if exists (select 1 from jsonb_array_elements(x) s where (s->>'qty')::numeric <= 0) then raise exception 'invalid_stock'; end if;
 if (select count(distinct lower(btrim(s->>'code'))) from jsonb_array_elements(x) s) <> jsonb_array_length(x) then raise exception 'invalid_stock'; end if;
 select jsonb_agg(jsonb_build_object('code', btrim(s->>'code'), 'name', btrim(s->>'name'), 'unit', btrim(coalesce(s->>'unit', 'unit')),
   'method', coalesce(s->>'method', 'fifo'), 'qty', s->>'qty', 'unit_cost', s->>'unit_cost'))
   into result from jsonb_array_elements(x) s;
 return result;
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


drop function public.kas_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb,jsonb,jsonb);
drop function kas_private.add_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb,jsonb,jsonb);

create function kas_private.add_material_from_document(classroom uuid, material_title text, account_template text, fiscal_year integer,
  company_name text, add_student_name boolean, accounts jsonb, opening jsonb, contacts jsonb default null, assets jsonb default null, stock jsonb default null)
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
 insert into public.class_materials(class_id,title,account_template,fiscal_year,company_name,add_student_name,created_by,accounts,opening,contacts,assets,stock)
 values (classroom, btrim(material_title), account_template, fiscal_year, nullif(btrim(company_name), ''),
   coalesce(add_student_name, true), auth.uid(), list, booked, people, kas_private.clean_document_assets(assets, list), kas_private.clean_document_stock(stock))
 returning * into item;
 for pupil in select s.user_id, coalesce(nullif(btrim(p.display_name), ''), 'Siswa') as person
              from public.students s left join public.profiles p on p.id = s.user_id where s.class_id = classroom loop
   perform kas_private.create_practice(classroom, pupil.user_id, kas_private.material_company_name(item, pupil.person),
     item.account_template, item.fiscal_year, item.id, auth.uid());
 end loop;
 return item.id;
end $$;

create function public.kas_material_from_document(classroom uuid, material_title text, account_template text, fiscal_year integer,
  company_name text, add_student_name boolean, accounts jsonb, opening jsonb, contacts jsonb default null, assets jsonb default null, stock jsonb default null)
returns uuid language sql set search_path='' as $$
 select kas_private.add_material_from_document(classroom, material_title, account_template, fiscal_year, company_name, add_student_name,
   accounts, opening, contacts, assets, stock) $$;

revoke all on function kas_private.clean_document_stock(jsonb) from public, anon, authenticated;
revoke all on function kas_private.create_practice(uuid,uuid,text,text,integer,uuid,uuid) from public, anon, authenticated;
revoke all on function kas_private.add_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb,jsonb,jsonb,jsonb) from public, anon, authenticated;
revoke all on function public.kas_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb,jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function kas_private.add_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb,jsonb,jsonb,jsonb),
  public.kas_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb,jsonb,jsonb,jsonb) to authenticated;
