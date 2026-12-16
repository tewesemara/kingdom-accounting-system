-- KAS 038: materi dari naskah soal (misalnya paket UKK).
-- Guru bisa membuat materi kelas yang daftar akunnya diambil dari naskah (bukan template jasa/dagang),
-- dan neraca saldo naskah dipasang sebagai jurnal saldo awal di perusahaan latihan setiap murid.
-- Murid yang bergabung kemudian juga mendapat daftar akun dan saldo awal yang sama.
-- Hanya menambah kolom dan fungsi; tidak mengubah atau menghapus data yang sudah ada.

alter table public.class_materials add column accounts jsonb, add column opening jsonb;

-- Daftar akun naskah yang sudah dibersihkan: [{code,name,kind,normal}], atau error bila tidak sah.
create function kas_private.clean_document_accounts(x jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare result jsonb;
begin
 if x is null or jsonb_typeof(x) <> 'array' or jsonb_array_length(x) not between 2 and 300 then raise exception 'invalid_accounts'; end if;
 if exists (select 1 from jsonb_array_elements(x) a where jsonb_typeof(a) <> 'object'
     or coalesce(btrim(a->>'code'), '') !~ '^[0-9]-?[0-9]{2,11}$'
     or length(btrim(coalesce(a->>'name', ''))) not between 1 and 120
     or coalesce(a->>'kind', '') not in ('asset','liability','equity','revenue','cost_of_sales','expense','other_income','other_expense')
     or coalesce(a->>'normal', 'debit') not in ('debit','credit')) then raise exception 'invalid_accounts'; end if;
 if (select count(distinct btrim(a->>'code')) from jsonb_array_elements(x) a) <> jsonb_array_length(x) then raise exception 'duplicate_account'; end if;
 select jsonb_agg(jsonb_build_object('code', btrim(a->>'code'), 'name', btrim(a->>'name'), 'kind', a->>'kind',
   'normal', coalesce(a->>'normal', case when a->>'kind' in ('asset','cost_of_sales','expense','other_expense') then 'debit' else 'credit' end))
   order by btrim(a->>'code')) into result from jsonb_array_elements(x) a;
 return result;
end $$;

-- Saldo awal naskah yang sudah dibersihkan: {date, label, lines:[{account_code,debit,credit}]}, atau error.
-- Tanggal harus di tahun buku materi, akun harus ada di daftar akun, debit = kredit.
create function kas_private.clean_document_opening(x jsonb, accounts jsonb, fiscal_year integer) returns jsonb
language plpgsql immutable set search_path='' as $$
declare booked date; dr numeric; cr numeric;
begin
 if x is null or jsonb_typeof(x) = 'null' then return null; end if;
 if jsonb_typeof(x) <> 'object' or coalesce(x->>'date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or jsonb_typeof(x->'lines') <> 'array' or jsonb_array_length(x->'lines') not between 2 and 300 then raise exception 'invalid_opening'; end if;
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
   'lines', (select jsonb_agg(jsonb_build_object('account_code', btrim(l->>'account_code'), 'debit', l->>'debit', 'credit', l->>'credit'))
             from jsonb_array_elements(x->'lines') l));
end $$;

-- Perusahaan latihan: materi dari naskah memakai daftar akunnya sendiri dan langsung diberi jurnal saldo awal.
create or replace function kas_private.create_practice(classroom uuid, student uuid, company_name text, account_template text,
  fiscal_year integer, material uuid, actor uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare target uuid; room record; item public.class_materials; entry uuid;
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
 if item.opening is not null then
   entry := gen_random_uuid();
   insert into public.journal_entries(company_id,id,entry_date,memo,kind,created_by)
   values(target, entry, (item.opening->>'date')::date,
     left('Saldo awal dari naskah' || coalesce(nullif(' (' || (item.opening->>'label') || ')', ' ()'), ''), 240),
     'general', coalesce(actor, room.teacher_id));
   insert into public.journal_lines(company_id,entry_id,line_no,account_code,debit,credit)
   select target, entry, l.ordinality, l.value->>'account_code', (l.value->>'debit')::numeric, (l.value->>'credit')::numeric
   from jsonb_array_elements(item.opening->'lines') with ordinality l;
 end if;
 return target;
end $$;

-- Guru: tambah materi dari naskah. Semua murid kelas langsung mendapat perusahaan latihan dengan akun dan saldo awal naskah.
create function kas_private.add_material_from_document(classroom uuid, material_title text, account_template text, fiscal_year integer,
  company_name text, add_student_name boolean, accounts jsonb, opening jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare item public.class_materials; pupil record; list jsonb;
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
 insert into public.class_materials(class_id,title,account_template,fiscal_year,company_name,add_student_name,created_by,accounts,opening)
 values (classroom, btrim(material_title), account_template, fiscal_year, nullif(btrim(company_name), ''),
   coalesce(add_student_name, true), auth.uid(), list, kas_private.clean_document_opening(opening, list, fiscal_year))
 returning * into item;
 for pupil in select s.user_id, coalesce(nullif(btrim(p.display_name), ''), 'Siswa') as person
              from public.students s left join public.profiles p on p.id = s.user_id where s.class_id = classroom loop
   perform kas_private.create_practice(classroom, pupil.user_id, kas_private.material_company_name(item, pupil.person),
     item.account_template, item.fiscal_year, item.id, auth.uid());
 end loop;
 return item.id;
end $$;

create function public.kas_material_from_document(classroom uuid, material_title text, account_template text, fiscal_year integer,
  company_name text, add_student_name boolean, accounts jsonb, opening jsonb)
returns uuid language sql set search_path='' as $$
 select kas_private.add_material_from_document(classroom, material_title, account_template, fiscal_year, company_name, add_student_name, accounts, opening) $$;

revoke all on function kas_private.clean_document_accounts(jsonb) from public, anon, authenticated;
revoke all on function kas_private.clean_document_opening(jsonb,jsonb,integer) from public, anon, authenticated;
revoke all on function kas_private.create_practice(uuid,uuid,text,text,integer,uuid,uuid) from public, anon, authenticated;
revoke all on function kas_private.add_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb) from public, anon, authenticated;
revoke all on function public.kas_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb) from public, anon, authenticated;
grant execute on function kas_private.add_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb),
  public.kas_material_from_document(uuid,text,text,integer,text,boolean,jsonb,jsonb) to authenticated;
