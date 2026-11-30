create schema kas_private;
revoke all on schema kas_private from public;
grant usage on schema kas_private to authenticated;

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text not null,
  edition text not null check (edition in ('business','education'))
);
create table public.roles (id text primary key);
create table public.role_permissions (
  role_id text references public.roles,
  permission text,
  primary key (role_id, permission)
);
insert into public.roles values ('super_admin'),('owner'),('accountant'),('viewer'),('school_admin'),('teacher'),('student');
insert into public.role_permissions values
 ('super_admin','admin'),('owner','manage'),('owner','post'),('owner','read'),
 ('accountant','read'),('accountant','post'),('viewer','read'),
 ('school_admin','read'),('school_admin','post'),('school_admin','manage'),
 ('teacher','read'),('teacher','post'),('student','read'),('student','post');
create table kas_private.platform_admins (user_id uuid primary key references public.profiles on delete cascade);
alter table kas_private.platform_admins enable row level security;

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  edition text not null check (edition in ('business','education')),
  owner_id uuid not null references public.profiles
);
create table public.schools (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid unique not null references public.organizations,
  name text not null
);
create table public.classes (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools,
  teacher_id uuid not null references public.profiles,
  name text not null check (length(btrim(name)) between 1 and 120),
  unique (school_id,name)
);
create table public.students (
  class_id uuid references public.classes,
  user_id uuid references public.profiles,
  primary key (class_id,user_id)
);
create table public.companies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations,
  name text not null check (length(btrim(name)) between 1 and 120),
  template text not null check (template in ('service','trading','manufacturing')),
  practice_class uuid,
  practice_student uuid,
  foreign key (practice_class, practice_student) references public.students,
  check ((practice_class is null) = (practice_student is null)),
  unique (practice_class,practice_student)
);
create table public.company_members (
  company_id uuid references public.companies,
  user_id uuid references public.profiles,
  role_id text not null references public.roles check (role_id <> 'super_admin'),
  primary key (company_id,user_id)
);
create table public.fiscal_years (
  company_id uuid references public.companies,
  year integer check (year between 1900 and 9998),
  primary key (company_id,year)
);
create table public.accounting_periods (
  company_id uuid,
  year integer,
  month integer check (month between 1 and 12),
  locked boolean not null default false,
  primary key (company_id,year,month),
  foreign key (company_id,year) references public.fiscal_years
);
create table public.chart_of_accounts (
  company_id uuid references public.companies,
  code text check (code ~ '^[0-9]{3,12}$'),
  name text not null check (length(btrim(name)) between 1 and 120),
  name_en text not null check (length(btrim(name_en)) between 1 and 120),
  kind text not null check (kind in ('asset','liability','equity','revenue','expense')),
  primary key (company_id,code)
);
create table public.journal_entries (
  company_id uuid not null,
  id uuid not null,
  entry_date date not null,
  year integer generated always as (extract(year from entry_date)::integer) stored,
  month integer generated always as (extract(month from entry_date)::integer) stored,
  memo text not null check (length(btrim(memo)) between 1 and 240),
  kind text not null check (kind in ('opening','general','reversal')),
  reverses uuid,
  created_by uuid not null references public.profiles,
  created_at timestamptz not null default now(),
  primary key (company_id,id),
  foreign key (company_id,year,month) references public.accounting_periods,
  foreign key (company_id,reverses) references public.journal_entries,
  check ((kind = 'reversal') = (reverses is not null)),
  unique (company_id,reverses)
);
create unique index journal_opening_once on public.journal_entries(company_id) where kind='opening';
create index journal_date_idx on public.journal_entries(company_id,entry_date,id);
create table public.journal_lines (
  company_id uuid,
  entry_id uuid,
  line_no integer check (line_no > 0),
  account_code text not null,
  debit numeric(20,2) not null,
  credit numeric(20,2) not null,
  primary key (company_id,entry_id,line_no),
  foreign key (company_id,entry_id) references public.journal_entries,
  foreign key (company_id,account_code) references public.chart_of_accounts,
  check (debit >= 0 and credit >= 0 and (debit = 0) <> (credit = 0)
    and debit <> 'NaN'::numeric and credit <> 'NaN'::numeric)
);
create index journal_lines_account_idx on public.journal_lines(company_id,account_code,entry_id);
create table public.opening_balances (
  company_id uuid,
  entry_id uuid,
  line_no integer,
  primary key (company_id,entry_id,line_no),
  foreign key (company_id,entry_id,line_no) references public.journal_lines
);
create table public.audit_logs (
  id bigint generated always as identity primary key,
  company_id uuid not null references public.companies,
  actor_id uuid not null references public.profiles,
  action text not null,
  details jsonb not null,
  occurred_at timestamptz not null default now()
);
create index audit_company_idx on public.audit_logs(company_id,id desc);
create index company_member_user_idx on public.company_members(user_id,company_id);
create index company_org_idx on public.companies(organization_id);
create index org_owner_idx on public.organizations(owner_id);
create index classes_teacher_idx on public.classes(teacher_id);
create index student_user_idx on public.students(user_id,class_id);

create function kas_private.is_admin() returns boolean
language sql stable security definer set search_path='' as $$
 select exists (select 1 from kas_private.platform_admins where user_id=(select auth.uid()))
$$;
create function kas_private.can_company(target uuid, capability text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (
   select 1 from public.company_members m join public.role_permissions p on p.role_id=m.role_id
   where m.company_id=target and m.user_id=(select auth.uid()) and p.permission=capability
 )
$$;
create function kas_private.can_class(target uuid, write_access boolean) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (
   select 1 from public.classes c join public.schools s on s.id=c.school_id
   join public.organizations o on o.id=s.organization_id
   where c.id=target and ((select auth.uid()) in (c.teacher_id,o.owner_id)
      or (not write_access and exists (select 1 from public.students t where t.class_id=c.id and t.user_id=(select auth.uid()))))
 )
$$;
create function kas_private.audit(target uuid, event text, payload jsonb) returns void
language sql set search_path='' as $$
 insert into public.audit_logs(company_id,actor_id,action,details) values(target,auth.uid(),event,payload)
$$;
create function kas_private.seed_company(target uuid, account_template text) returns void
language sql set search_path='' as $$
 insert into public.chart_of_accounts
 select target,code,id_name,en_name,kind from (values
 ('1100','Kas','Cash','asset','all'),('1200','Piutang usaha','Accounts receivable','asset','all'),
 ('1500','Peralatan','Equipment','asset','all'),('2100','Utang usaha','Accounts payable','liability','all'),
 ('3100','Modal','Capital','equity','all'),('3200','Laba ditahan','Retained earnings','equity','all'),
 ('4100','Pendapatan','Revenue','revenue','all'),('6100','Beban operasional','Operating expenses','expense','all'),
 ('1300','Persediaan barang','Merchandise inventory','asset','trading'),('5100','Harga pokok penjualan','Cost of goods sold','expense','goods'),
 ('1310','Bahan baku','Raw materials','asset','manufacturing'),
 ('1320','Barang dalam proses','Work in progress','asset','manufacturing'),
 ('1330','Barang jadi','Finished goods','asset','manufacturing'),
 ('5200','Overhead pabrik','Factory overhead','expense','manufacturing')
 ) as a(code,id_name,en_name,kind,applies)
 where applies in ('all',account_template) or (applies='goods' and account_template in ('trading','manufacturing'))
$$;
create function kas_private.update_profile() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.profiles(id,display_name,edition) values (
   new.id, left(coalesce(nullif(btrim(new.raw_user_meta_data->>'display_name'),''),'KAS'),120),
   case when new.raw_user_meta_data->>'edition'='education' then 'education' else 'business' end
 );
 return new;
end $$;
create trigger kas_profile after insert on auth.users for each row execute function kas_private.update_profile();

create function kas_private.create_company(company_name text, account_template text, edition_name text, school_org uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare org uuid := school_org; target uuid;
begin
 if auth.uid() is null then raise exception 'not_allowed'; end if;
 if org is null then
   insert into public.organizations(name,edition,owner_id) values(company_name,edition_name,auth.uid()) returning id into org;
   if edition_name='education' then
     insert into public.schools(organization_id,name) values(org,company_name);
   end if;
 elsif not exists (select 1 from public.organizations where id=org and owner_id=auth.uid() and edition=edition_name) then
   raise exception 'not_allowed';
 end if;
 insert into public.companies(organization_id,name,template) values(org,company_name,account_template) returning id into target;
 insert into public.company_members values(target,auth.uid(),case edition_name when 'education' then 'school_admin' else 'owner' end);
 perform kas_private.seed_company(target,account_template);
 perform kas_private.audit(target,'company_created',jsonb_build_object('template',account_template));
 return target;
end $$;

create function kas_private.add_account(target uuid, account_code text, name_id text, name_en text, account_kind text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'manage') then raise exception 'not_allowed'; end if;
 insert into public.chart_of_accounts values(target,account_code,name_id,name_en,account_kind);
 perform kas_private.audit(target,'account_created',jsonb_build_object('code',account_code));
end $$;

create function kas_private.open_year(target uuid, fiscal_year integer) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'manage') then raise exception 'not_allowed'; end if;
 insert into public.fiscal_years values(target,fiscal_year);
 insert into public.accounting_periods(company_id,year,month) select target,fiscal_year,m from generate_series(1,12) m;
 perform kas_private.audit(target,'year_opened',jsonb_build_object('year',fiscal_year));
end $$;

create function kas_private.lock_period(target uuid, fiscal_year integer, fiscal_month integer) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'manage') then raise exception 'not_allowed'; end if;
 update public.accounting_periods set locked=true
 where company_id=target and year=fiscal_year and month=fiscal_month and not locked;
 if found then
   perform kas_private.audit(target,'period_locked',jsonb_build_object('year',fiscal_year,'month',fiscal_month));
 end if;
end $$;

create function kas_private.post(target uuid, request_id uuid, booked_on date, description text,
  items jsonb, entry_kind text, original uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare period_locked boolean; existing public.journal_entries%rowtype; amount_dr numeric; amount_cr numeric;
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 -- Serialize posting across periods for each company, including opening balances and retries.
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
     where j.company_id=target and j.id=original and j.kind='general' and booked_on>=j.entry_date;
   if items is null then raise exception 'invalid_original'; end if;
   entry_kind := 'reversal';
 elsif entry_kind not in ('general','opening') then raise exception 'invalid_kind';
 end if;
 if items is null or jsonb_typeof(items)<>'array' or jsonb_array_length(items) not between 2 and 200 then
   raise exception 'invalid_lines';
 end if;
 if exists (select 1 from jsonb_array_elements(items) x where
   coalesce(x->>'debit','') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$'
   or coalesce(x->>'credit','') !~ '^[0-9]{1,18}([.][0-9]{1,2})?$') then raise exception 'invalid_amount'; end if;
 if entry_kind='opening' and (extract(day from booked_on)<>1 or extract(month from booked_on)<>1
   or exists (select 1 from public.journal_entries where company_id=target)
   or exists (select 1 from jsonb_array_elements(items) x join public.chart_of_accounts a
      on a.company_id=target and a.code=x->>'account_code' where a.kind in ('revenue','expense'))) then
   raise exception 'invalid_opening';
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
end $$;

create function kas_private.set_member(target uuid, member uuid, member_role text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'manage') or member_role not in ('accountant','viewer')
    or not exists (select 1 from public.companies c join public.organizations o on o.id=c.organization_id
      where c.id=target and o.edition='business') then raise exception 'not_allowed'; end if;
 insert into public.company_members values(target,member,member_role)
 on conflict (company_id,user_id) do update set role_id=excluded.role_id
 where public.company_members.role_id in ('accountant','viewer');
 if found then perform kas_private.audit(target,'member_set',jsonb_build_object('user_id',member,'role',member_role)); end if;
end $$;
create function kas_private.create_class(school uuid, teacher uuid, class_name text)
returns uuid language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
 if not exists (select 1 from public.schools s join public.organizations o on o.id=s.organization_id
   where s.id=school and o.owner_id=auth.uid()) then raise exception 'not_allowed'; end if;
 insert into public.classes(school_id,teacher_id,name) values(school,teacher,class_name) returning id into target;
 return target;
end $$;
create function kas_private.enroll(classroom uuid, student uuid, company_name text, account_template text, fiscal_year integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare target uuid; room record;
begin
 if not kas_private.can_class(classroom,true) then raise exception 'not_allowed'; end if;
 select c.teacher_id,s.organization_id,o.owner_id into room from public.classes c
 join public.schools s on s.id=c.school_id join public.organizations o on o.id=s.organization_id where c.id=classroom;
 if student in (room.teacher_id,room.owner_id) then raise exception 'invalid_student'; end if;
 insert into public.students values(classroom,student);
 insert into public.companies(organization_id,name,template,practice_class,practice_student)
 values(room.organization_id,company_name,account_template,classroom,student) returning id into target;
 insert into public.company_members values(target,student,'student'),(target,room.teacher_id,'teacher');
 insert into public.company_members values(target,room.owner_id,'school_admin')
 on conflict (company_id,user_id) do update set role_id='school_admin';
 perform kas_private.seed_company(target,account_template);
 insert into public.fiscal_years values(target,fiscal_year);
 insert into public.accounting_periods(company_id,year,month) select target,fiscal_year,m from generate_series(1,12) m;
 perform kas_private.audit(target,'student_enrolled',jsonb_build_object('class_id',classroom,'user_id',student));
 return target;
end $$;

create function public.kas_company(company_name text,account_template text,edition_name text,school_org uuid default null)
returns uuid language sql set search_path='' as $$ select kas_private.create_company(company_name,account_template,edition_name,school_org) $$;
create function public.kas_account(target uuid,account_code text,name_id text,name_en text,account_kind text)
returns void language sql set search_path='' as $$ select kas_private.add_account(target,account_code,name_id,name_en,account_kind) $$;
create function public.kas_year(target uuid,fiscal_year integer)
returns void language sql set search_path='' as $$ select kas_private.open_year(target,fiscal_year) $$;
create function public.kas_lock(target uuid,fiscal_year integer,fiscal_month integer)
returns void language sql set search_path='' as $$ select kas_private.lock_period(target,fiscal_year,fiscal_month) $$;
create function public.kas_post(target uuid,request_id uuid,booked_on date,description text,items jsonb,opening boolean default false)
returns uuid language sql set search_path='' as $$
 select kas_private.post(target,request_id,booked_on,description,items,case when opening then 'opening' else 'general' end,null)
$$;
create function public.kas_reverse(target uuid,request_id uuid,booked_on date,description text,original uuid)
returns uuid language sql set search_path='' as $$
 select kas_private.post(target,request_id,booked_on,description,null,'reversal',original)
$$;
create function public.kas_member(target uuid,member uuid,member_role text)
returns void language sql set search_path='' as $$ select kas_private.set_member(target,member,member_role) $$;
create function public.kas_class(school uuid,teacher uuid,class_name text)
returns uuid language sql set search_path='' as $$ select kas_private.create_class(school,teacher,class_name) $$;
create function public.kas_enroll(classroom uuid,student uuid,company_name text,account_template text,fiscal_year integer)
returns uuid language sql set search_path='' as $$ select kas_private.enroll(classroom,student,company_name,account_template,fiscal_year) $$;
create function public.kas_admin() returns table(companies bigint,schools bigint,profiles bigint)
language sql set search_path='' as $$
 select (select count(*) from public.companies),(select count(*) from public.schools),(select count(*) from public.profiles)
 where kas_private.is_admin()
$$;

create function public.kas_trial(target uuid, through_date date, from_date date default null)
returns table(code text,name text,name_en text,kind text,debit text,credit text,net text)
language sql stable set search_path='' as $$
 with totals as (
   select l.account_code,sum(l.debit) d,sum(l.credit) c
   from public.journal_entries j join public.journal_lines l on (j.company_id,j.id)=(l.company_id,l.entry_id)
   where j.company_id=target and j.entry_date<=through_date and (from_date is null or j.entry_date>=from_date)
   group by l.account_code
 )
 select a.code,a.name,a.name_en,a.kind,greatest(coalesce(t.d-t.c,0),0)::text,
   greatest(coalesce(t.c-t.d,0),0)::text,coalesce(t.d-t.c,0)::text
 from public.chart_of_accounts a left join totals t on t.account_code=a.code
 where a.company_id=target order by a.code
$$;

create function public.kas_ledger(target uuid, account text, through_date date, start_date date)
returns table(entry_id uuid, entry_date date, memo text, line_no integer, debit text, credit text, running text)
language sql stable set search_path='' as $$
 select s.entry_id,s.entry_date,s.memo,s.line_no,s.debit::text,s.credit::text,s.balance::text from (
   select j.id as entry_id,j.entry_date,j.memo,l.line_no,l.debit,l.credit,
    sum(l.debit-l.credit) over (order by j.entry_date,j.created_at,j.id,l.line_no) balance,j.created_at
   from public.journal_entries j join public.journal_lines l on (j.company_id,j.id)=(l.company_id,l.entry_id)
   where j.company_id=target and j.entry_date<=through_date and l.account_code=account
 ) s where s.entry_date>=start_date order by s.entry_date,s.created_at,s.entry_id,s.line_no
$$;

do $$
declare t text;
begin
 foreach t in array array['profiles','roles','role_permissions','organizations','schools','classes','students','companies',
   'company_members','fiscal_years','accounting_periods','chart_of_accounts','journal_entries','journal_lines','opening_balances','audit_logs']
 loop
   execute format('alter table public.%I enable row level security',t);
   execute format('revoke all on public.%I from public, anon, authenticated',t);
   execute format('grant select on public.%I to authenticated',t);
 end loop;
 foreach t in array array['companies','company_members','fiscal_years','accounting_periods','chart_of_accounts','journal_entries','journal_lines','opening_balances','audit_logs']
 loop
   execute format('create policy tenant_read on public.%I for select to authenticated using (kas_private.can_company(%I,''read'')%s)',
     t, case when t='companies' then 'id' else 'company_id' end,
     case when t='companies' then ' or (select kas_private.is_admin())' else '' end);
 end loop;
end $$;
create policy profile_read on public.profiles for select to authenticated using (id=(select auth.uid()) or (select kas_private.is_admin()));
create policy role_read on public.roles for select to authenticated using (true);
create policy permission_read on public.role_permissions for select to authenticated using (true);
create policy org_read on public.organizations for select to authenticated using (owner_id=(select auth.uid()));
create policy school_read on public.schools for select to authenticated using (
 (select kas_private.is_admin()) or exists (select 1 from public.organizations where id=organization_id)
);
create policy class_read on public.classes for select to authenticated using (kas_private.can_class(id,false));
create policy student_read on public.students for select to authenticated using (
 user_id=(select auth.uid()) or kas_private.can_class(class_id,true)
);

revoke execute on all functions in schema kas_private from public,anon,authenticated;
grant execute on function kas_private.is_admin(),kas_private.can_class(uuid,boolean),kas_private.can_company(uuid,text),
 kas_private.create_company(text,text,text,uuid),kas_private.add_account(uuid,text,text,text,text),
 kas_private.open_year(uuid,integer),kas_private.lock_period(uuid,integer,integer),
 kas_private.post(uuid,uuid,date,text,jsonb,text,uuid),kas_private.set_member(uuid,uuid,text),
 kas_private.create_class(uuid,uuid,text),kas_private.enroll(uuid,uuid,text,text,integer) to authenticated;

do $$
declare f regprocedure;
begin
 for f in select oid::regprocedure from pg_catalog.pg_proc where pronamespace='public'::regnamespace and proname like 'kas\_%' escape '\'
 loop
   execute format('revoke all on function %s from public,anon,authenticated',f);
   execute format('grant execute on function %s to authenticated',f);
 end loop;
end $$;
