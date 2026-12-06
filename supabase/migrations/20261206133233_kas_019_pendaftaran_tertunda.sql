-- KAS 019: pendaftaran siswa tertunda.
-- Guru boleh mendaftarkan email siswa yang belum punya akun KAS. Email itu disimpan sebagai pendaftaran tertunda;
-- begitu pemilik email mendaftar DAN mengonfirmasi emailnya, ia otomatis masuk kelas dan mendapat perusahaan latihan.

create table public.pending_enrollments (
  class_id uuid not null references public.classes on delete cascade,
  email text not null check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+$' and length(email) <= 254),
  account_template text not null check (account_template in ('service','trading','manufacturing','government')),
  fiscal_year integer not null check (fiscal_year between 1900 and 9998),
  created_by uuid not null references public.profiles,
  created_at timestamptz not null default now(),
  primary key (class_id, email)
);
create index pending_enrollments_email_idx on public.pending_enrollments(email);
alter table public.pending_enrollments enable row level security;
revoke all on public.pending_enrollments from public, anon, authenticated;
grant select on public.pending_enrollments to authenticated;
create policy pending_read on public.pending_enrollments for select to authenticated using (kas_private.can_class(class_id, true));

-- Inti pendaftaran (tanpa pemeriksaan hak akses; dipanggil oleh enroll dan oleh trigger konfirmasi akun).
create function kas_private.enroll_core(classroom uuid, student uuid, company_name text, account_template text, fiscal_year integer, actor uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare target uuid; room record;
begin
 select c.teacher_id,s.organization_id,o.owner_id into room from public.classes c
 join public.schools s on s.id=c.school_id join public.organizations o on o.id=s.organization_id where c.id=classroom;
 if not found then raise exception 'invalid_input'; end if;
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
 insert into public.audit_logs(company_id,actor_id,action,details)
 values(target,coalesce(actor,room.teacher_id),'student_enrolled',jsonb_build_object('class_id',classroom,'user_id',student));
 return target;
end $$;

create or replace function kas_private.enroll(classroom uuid, student uuid, company_name text, account_template text, fiscal_year integer)
returns uuid language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_class(classroom,true) then raise exception 'not_allowed'; end if;
 return kas_private.enroll_core(classroom, student, company_name, account_template, fiscal_year, auth.uid());
end $$;

create or replace function kas_private.enroll_many(classroom uuid, emails text[], account_template text, fiscal_year integer)
returns table(email text, status text, user_id uuid)
language plpgsql security definer set search_path='' as $$
declare address text; member uuid; person text;
begin
 if not kas_private.can_class(classroom, true) then raise exception 'not_allowed'; end if;
 if emails is null or cardinality(emails) not between 1 and 200 then raise exception 'invalid_input'; end if;
 if account_template not in ('service','trading','manufacturing','government') or fiscal_year is null or fiscal_year not between 1900 and 9998 then
   raise exception 'invalid_input';
 end if;
 foreach address in array emails loop
   address := lower(btrim(address));
   if address = '' then continue; end if;
   member := null; person := null;
   select u.id, p.display_name into member, person from auth.users u join public.profiles p on p.id = u.id
   where lower(u.email) = address and u.email_confirmed_at is not null;
   if member is null then
     if address !~ '^[^@\s]+@[^@\s]+$' or length(address) > 254 then
       email := address; status := 'invalid_email'; user_id := null; return next; continue;
     end if;
     insert into public.pending_enrollments(class_id,email,account_template,fiscal_year,created_by)
     values (classroom,address,account_template,fiscal_year,auth.uid())
     on conflict on constraint pending_enrollments_pkey do update set account_template=excluded.account_template, fiscal_year=excluded.fiscal_year;
     email := address; status := 'pending'; user_id := null; return next; continue;
   end if;
   if exists (select 1 from public.students s where s.class_id = classroom and s.user_id = member) then
     email := address; status := 'already'; user_id := member; return next; continue;
   end if;
   begin
     perform kas_private.enroll(classroom, member, left('Latihan ' || person, 120), account_template, fiscal_year);
     email := address; status := 'enrolled'; user_id := member; return next;
   exception when others then
     email := address; status := case when sqlerrm = 'invalid_student' then 'invalid_student' else 'error' end;
     user_id := member; return next;
   end;
 end loop;
end $$;

create function kas_private.cancel_pending(classroom uuid, address text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_class(classroom, true) then raise exception 'not_allowed'; end if;
 delete from public.pending_enrollments where class_id=classroom and email=lower(btrim(address));
 if not found then raise exception 'invalid_input'; end if;
end $$;

-- Saat akun dibuat atau emailnya dikonfirmasi: proses pendaftaran tertunda untuk email itu.
create function kas_private.claim_pending() returns trigger
language plpgsql security definer set search_path='' as $$
declare item record; person text;
begin
 if new.email_confirmed_at is null or new.email is null then return new; end if;
 select display_name into person from public.profiles where id = new.id;
 if person is null then return new; end if;
 for item in select * from public.pending_enrollments where email = lower(new.email) order by created_at loop
   begin
     if not exists (select 1 from public.students s where s.class_id = item.class_id and s.user_id = new.id) then
       perform kas_private.enroll_core(item.class_id, new.id, left('Latihan ' || person, 120), item.account_template, item.fiscal_year, item.created_by);
     end if;
     delete from public.pending_enrollments where class_id = item.class_id and email = item.email;
   exception when others then
     -- Pendaftaran yang gagal (mis. email milik guru kelas itu) dibiarkan tertunda agar terlihat oleh guru.
     null;
   end;
 end loop;
 return new;
end $$;
create trigger kas_zz_pending_enrollment
after insert or update of email_confirmed_at on auth.users
for each row execute function kas_private.claim_pending();

create function public.kas_pending_cancel(classroom uuid, address text)
returns void language sql set search_path='' as $$ select kas_private.cancel_pending(classroom, address) $$;

revoke all on function kas_private.enroll_core(uuid,uuid,text,text,integer,uuid) from public, anon, authenticated;
revoke all on function kas_private.claim_pending() from public, anon, authenticated;
revoke all on function kas_private.cancel_pending(uuid,text) from public, anon, authenticated;
revoke all on function public.kas_pending_cancel(uuid,text) from public, anon, authenticated;
grant execute on function kas_private.cancel_pending(uuid,text), public.kas_pending_cancel(uuid,text) to authenticated;
