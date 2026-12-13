-- KAS 025: materi kelas.
-- Guru bisa menambah materi baru (misalnya "Perusahaan dagang") di kelas yang sama, tanpa kode kelas baru.
-- Setiap siswa di kelas langsung mendapat perusahaan latihan baru untuk materi itu, dan siswa yang bergabung
-- kemudian (lewat kode, email, atau pendaftaran tertunda) mendapat perusahaan untuk semua materi kelas.
-- Guru boleh mengisi sendiri nama perusahaannya. Perusahaan latihan lama tetap tersimpan.
-- Perusahaan dari pendaftaran awal (kode kelas / email) disebut "materi awal" (practice_material null).

create table public.class_materials (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 80),
  account_template text not null check (account_template in ('service','trading','manufacturing','government')),
  fiscal_year integer not null check (fiscal_year between 1900 and 9998),
  company_name text check (company_name is null or length(btrim(company_name)) between 1 and 100),
  add_student_name boolean not null default true,
  created_by uuid not null references public.profiles,
  created_at timestamptz not null default now()
);
create index class_materials_class_idx on public.class_materials(class_id, created_at);
alter table public.class_materials enable row level security;
revoke all on public.class_materials from public, anon, authenticated;
grant select on public.class_materials to authenticated;
-- Guru, pemilik sekolah, dan siswa kelas itu boleh melihat daftar materi.
create policy class_material_read on public.class_materials for select to authenticated using (kas_private.can_class(class_id, false));

-- Satu siswa kini boleh punya beberapa perusahaan latihan di satu kelas: satu per materi.
alter table public.companies add column practice_material uuid references public.class_materials on delete restrict;
alter table public.companies add constraint companies_practice_material_check check (practice_material is null or practice_class is not null);
alter table public.companies drop constraint companies_practice_class_practice_student_key;
create unique index companies_practice_unique on public.companies(practice_class, practice_student, practice_material) nulls not distinct
  where practice_class is not null;
create index companies_practice_material_idx on public.companies(practice_material) where practice_material is not null;

-- Tugas/ujian memposting jurnal ke perusahaan latihan materi yang dipilih guru (null = materi awal).
alter table public.assignments add column material_id uuid references public.class_materials on delete set null;

-- Nama perusahaan latihan untuk satu siswa pada satu materi.
create function kas_private.material_company_name(material public.class_materials, person text)
returns text language sql immutable set search_path='' as $$
 select left(case
   when material.company_name is null then 'Latihan ' || person || ' – ' || btrim(material.title)
   when material.add_student_name then btrim(material.company_name) || ' – ' || person
   else btrim(material.company_name) end, 120)
$$;

-- Membuat satu perusahaan latihan (tanpa pemeriksaan hak akses; siswa harus sudah ada di kelas).
create function kas_private.create_practice(classroom uuid, student uuid, company_name text, account_template text,
  fiscal_year integer, material uuid, actor uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare target uuid; room record;
begin
 select c.teacher_id,s.organization_id,o.owner_id into room from public.classes c
 join public.schools s on s.id=c.school_id join public.organizations o on o.id=s.organization_id where c.id=classroom;
 if not found then raise exception 'invalid_input'; end if;
 insert into public.companies(organization_id,name,template,practice_class,practice_student,practice_material)
 values(room.organization_id,company_name,account_template,classroom,student,material) returning id into target;
 insert into public.company_members values(target,student,'student'),(target,room.teacher_id,'teacher')
 on conflict (company_id,user_id) do nothing;
 insert into public.company_members values(target,room.owner_id,'school_admin')
 on conflict (company_id,user_id) do update set role_id='school_admin';
 perform kas_private.seed_company(target,account_template);
 insert into public.fiscal_years values(target,fiscal_year);
 insert into public.accounting_periods(company_id,year,month) select target,fiscal_year,m from generate_series(1,12) m;
 return target;
end $$;

create or replace function kas_private.enroll_core(classroom uuid, student uuid, company_name text, account_template text, fiscal_year integer, actor uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare target uuid; room record; item public.class_materials; person text;
begin
 select c.teacher_id,o.owner_id into room from public.classes c
 join public.schools s on s.id=c.school_id join public.organizations o on o.id=s.organization_id where c.id=classroom;
 if not found then raise exception 'invalid_input'; end if;
 if student in (room.teacher_id,room.owner_id) then raise exception 'invalid_student'; end if;
 insert into public.students values(classroom,student);
 target := kas_private.create_practice(classroom, student, company_name, account_template, fiscal_year, null, actor);
 -- Materi yang sudah ditambahkan guru sebelum siswa ini masuk.
 select coalesce(nullif(btrim(p.display_name), ''), 'Siswa') into person from public.profiles p where p.id = student;
 for item in select * from public.class_materials m where m.class_id = classroom order by m.created_at loop
   perform kas_private.create_practice(classroom, student, kas_private.material_company_name(item, coalesce(person, 'Siswa')),
     item.account_template, item.fiscal_year, item.id, actor);
 end loop;
 insert into public.audit_logs(company_id,actor_id,action,details)
 values(target,coalesce(actor,room.teacher_id),'student_enrolled',jsonb_build_object('class_id',classroom,'user_id',student));
 return target;
end $$;

-- Guru: tambah materi baru. Semua siswa kelas langsung mendapat perusahaan latihan baru. Mengembalikan id materi.
create function kas_private.add_material(classroom uuid, material_title text, account_template text, fiscal_year integer,
  company_name text, add_student_name boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare item public.class_materials; pupil record;
begin
 if not kas_private.can_class(classroom, true) then raise exception 'not_allowed'; end if;
 if length(btrim(coalesce(material_title, ''))) not between 1 and 80
    or account_template not in ('service','trading','manufacturing','government')
    or fiscal_year is null or fiscal_year not between 1900 and 9998
    or length(btrim(coalesce(company_name, ''))) > 100 then
   raise exception 'invalid_input';
 end if;
 if (select count(*) from public.class_materials m where m.class_id = classroom) >= 20 then raise exception 'too_many_materials'; end if;
 insert into public.class_materials(class_id,title,account_template,fiscal_year,company_name,add_student_name,created_by)
 values (classroom, btrim(material_title), account_template, fiscal_year, nullif(btrim(company_name), ''),
   coalesce(add_student_name, true), auth.uid())
 returning * into item;
 for pupil in select s.user_id, coalesce(nullif(btrim(p.display_name), ''), 'Siswa') as person
              from public.students s left join public.profiles p on p.id = s.user_id where s.class_id = classroom loop
   perform kas_private.create_practice(classroom, pupil.user_id, kas_private.material_company_name(item, pupil.person),
     item.account_template, item.fiscal_year, item.id, auth.uid());
 end loop;
 return item.id;
end $$;

-- Guru: ubah judul materi dan nama perusahaannya; nama perusahaan semua siswa di materi itu ikut diganti.
create function kas_private.rename_material(material uuid, material_title text, company_name text, add_student_name boolean)
returns void language plpgsql security definer set search_path='' as $$
declare item public.class_materials;
begin
 select * into item from public.class_materials m where m.id = material for update;
 if not found or not kas_private.can_class(item.class_id, true) then raise exception 'not_allowed'; end if;
 if length(btrim(coalesce(material_title, ''))) not between 1 and 80 or length(btrim(coalesce(company_name, ''))) > 100 then
   raise exception 'invalid_input';
 end if;
 update public.class_materials m set title = btrim(material_title), company_name = nullif(btrim(rename_material.company_name), ''),
   add_student_name = coalesce(rename_material.add_student_name, true)
 where m.id = material returning * into item;
 update public.companies c set name = kas_private.material_company_name(item, coalesce(nullif(btrim(p.display_name), ''), 'Siswa'))
 from public.profiles p where c.practice_material = material and p.id = c.practice_student;
end $$;

-- Guru: ubah nama perusahaan latihan materi awal (yang dibuat saat siswa bergabung).
-- Nama kosong mengembalikan pola bawaan "Latihan <nama>".
create function kas_private.rename_base_companies(classroom uuid, company_name text, add_student_name boolean)
returns void language plpgsql security definer set search_path='' as $$
declare base text := nullif(btrim(coalesce(company_name, '')), '');
begin
 if not kas_private.can_class(classroom, true) then raise exception 'not_allowed'; end if;
 if length(coalesce(base, '')) > 100 then raise exception 'invalid_input'; end if;
 update public.companies c set name = left(case
     when base is null then 'Latihan ' || coalesce(nullif(btrim(p.display_name), ''), 'Siswa')
     when coalesce(add_student_name, true) then base || ' – ' || coalesce(nullif(btrim(p.display_name), ''), 'Siswa')
     else base end, 120)
 from public.profiles p where c.practice_class = classroom and c.practice_material is null and p.id = c.practice_student;
end $$;

-- Guru: pilih materi untuk tugas/ujian yang masih draf (null = materi awal).
create function kas_private.set_assignment_material(target uuid, material uuid) returns void
language plpgsql security definer set search_path='' as $$
declare current_class uuid; current_status text;
begin
 select class_id, status into current_class, current_status from public.assignments where id = target for update;
 if not found or not kas_private.can_class(current_class, true) then raise exception 'not_allowed'; end if;
 if current_status <> 'draft' then raise exception 'assignment_locked'; end if;
 if material is not null and not exists (select 1 from public.class_materials m where m.id = material and m.class_id = current_class) then
   raise exception 'invalid_input';
 end if;
 update public.assignments set material_id = material, updated_at = now() where id = target;
end $$;

-- Mengumpulkan: jurnal diposting ke perusahaan latihan siswa untuk materi tugas.
create or replace function kas_private.finalize(target uuid, student uuid) returns void
language plpgsql security definer set search_path='' as $$
declare item record; room uuid; title_text text; practice uuid; answer_map jsonb; ans jsonb; assignment_mode text; material uuid;
begin
 select a.class_id, a.title, a.mode, a.material_id, s.answers into room, title_text, assignment_mode, material, answer_map
 from public.assignments a join public.submissions s on s.assignment_id = a.id and s.student_id = student
 where a.id = target and s.status = 'draft' for update of s;
 if not found then raise exception 'not_submitted'; end if;
 select id into practice from public.companies
 where practice_class = room and practice_student = student and practice_material is not distinct from material;
 if practice is null then raise exception 'missing_practice'; end if;
 if assignment_mode <> 'practice' then
   for item in select item_no, tx_date, prompt, entry_kind from public.assignment_items where assignment_id = target and kind = 'case' order by item_no loop
     ans := answer_map -> item.item_no::text -> 'lines';
     if kas_private.valid_lines(ans) then
       perform kas_private.post(practice, md5(target::text || ':' || student::text || ':' || item.item_no)::uuid, item.tx_date,
         left(title_text || ' #' || item.item_no || ' — ' || item.prompt, 240), ans, item.entry_kind, null);
     end if;
   end loop;
 end if;
 update public.submissions set status = 'submitted', submitted_at = now(), practice_company = practice
 where assignment_id = target and student_id = student;
 perform kas_private.grade(target, student);
 perform kas_private.audit(practice, 'assignment_submitted',
   jsonb_build_object('assignment_id', target, 'by', case when student = auth.uid() then 'student' else 'teacher' end));
end $$;

create function public.kas_material_add(classroom uuid, material_title text, account_template text, fiscal_year integer,
  company_name text, add_student_name boolean)
returns uuid language sql set search_path='' as $$
 select kas_private.add_material(classroom, material_title, account_template, fiscal_year, company_name, add_student_name) $$;
create function public.kas_material_rename(material uuid, material_title text, company_name text, add_student_name boolean)
returns void language sql set search_path='' as $$ select kas_private.rename_material(material, material_title, company_name, add_student_name) $$;
create function public.kas_base_company_rename(classroom uuid, company_name text, add_student_name boolean)
returns void language sql set search_path='' as $$ select kas_private.rename_base_companies(classroom, company_name, add_student_name) $$;
create function public.kas_assignment_material(target uuid, material uuid)
returns void language sql set search_path='' as $$ select kas_private.set_assignment_material(target, material) $$;

revoke all on function kas_private.material_company_name(public.class_materials, text) from public, anon, authenticated;
revoke all on function kas_private.create_practice(uuid,uuid,text,text,integer,uuid,uuid) from public, anon, authenticated;
revoke all on function kas_private.enroll_core(uuid,uuid,text,text,integer,uuid) from public, anon, authenticated;
revoke all on function kas_private.add_material(uuid,text,text,integer,text,boolean) from public, anon, authenticated;
revoke all on function kas_private.rename_material(uuid,text,text,boolean) from public, anon, authenticated;
revoke all on function kas_private.rename_base_companies(uuid,text,boolean) from public, anon, authenticated;
revoke all on function kas_private.set_assignment_material(uuid,uuid) from public, anon, authenticated;
revoke all on function public.kas_material_add(uuid,text,text,integer,text,boolean) from public, anon, authenticated;
revoke all on function public.kas_material_rename(uuid,text,text,boolean) from public, anon, authenticated;
revoke all on function public.kas_base_company_rename(uuid,text,boolean) from public, anon, authenticated;
revoke all on function public.kas_assignment_material(uuid,uuid) from public, anon, authenticated;
grant execute on function kas_private.add_material(uuid,text,text,integer,text,boolean), public.kas_material_add(uuid,text,text,integer,text,boolean),
  kas_private.rename_material(uuid,text,text,boolean), public.kas_material_rename(uuid,text,text,boolean),
  kas_private.rename_base_companies(uuid,text,boolean), public.kas_base_company_rename(uuid,text,boolean),
  kas_private.set_assignment_material(uuid,uuid), public.kas_assignment_material(uuid,uuid) to authenticated;
