-- KAS 037: Tanya guru AI. Murid bertanya tentang satu mata pelajaran, AI menjawab hanya dari materi guru.
-- Hanya menambah tiga tabel baru dan beberapa fungsi. Tidak ada data lama yang diubah atau dihapus.
-- Pengaman: guru menyalakan per mata pelajaran, batas pertanyaan per murid per hari per mata pelajaran, guru membaca semua
-- tanya-jawab, soal tugas yang sedang berjalan tidak boleh dijawab, dan mati selama murid mengerjakan ujian.

-- 1. Pengaturan per kelas dan mata pelajaran (awalnya mati).
create table public.tutor_subjects (
  class_id uuid not null references public.classes on delete cascade,
  subject text not null check (length(btrim(subject)) between 1 and 80),
  enabled boolean not null default false,
  daily_limit integer not null default 20 check (daily_limit between 1 and 100),
  updated_at timestamptz not null default now(),
  primary key (class_id, subject)
);

-- 2. Materi ajar dari guru (teks hasil baca PDF/Word, atau teks yang ditempel), paling banyak 10 per mata pelajaran.
create table public.tutor_materials (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes on delete cascade,
  subject text not null check (length(btrim(subject)) between 1 and 80),
  title text not null check (length(btrim(title)) between 1 and 120),
  content text not null check (length(content) between 40 and 60000),
  created_by uuid references public.profiles on delete set null,
  created_at timestamptz not null default now()
);
create index tutor_materials_subject_idx on public.tutor_materials(class_id, subject, created_at);

-- 3. Catatan tanya-jawab. Murid hanya melihat miliknya; guru kelas, admin sekolah, dan owner melihat semuanya.
create table public.tutor_messages (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes on delete cascade,
  subject text not null,
  student_id uuid not null references public.profiles on delete cascade,
  question text not null check (length(btrim(question)) between 1 and 1000),
  answer text check (length(answer) <= 8000),
  status text not null default 'pending' check (status in ('pending', 'answered', 'failed')),
  created_at timestamptz not null default now()
);
create index tutor_messages_subject_idx on public.tutor_messages(class_id, subject, created_at desc);
create index tutor_messages_student_idx on public.tutor_messages(student_id, created_at desc);

alter table public.tutor_subjects enable row level security;
alter table public.tutor_materials enable row level security;
alter table public.tutor_messages enable row level security;
revoke all on public.tutor_subjects, public.tutor_materials, public.tutor_messages from public, anon, authenticated;
grant select on public.tutor_subjects, public.tutor_materials, public.tutor_messages to authenticated;

create policy tutor_subject_read on public.tutor_subjects for select to authenticated
  using (kas_private.can_class(class_id, false) or coalesce(kas_private.admin_level() = 'super_admin', false));
create policy tutor_material_read on public.tutor_materials for select to authenticated
  using (kas_private.can_class(class_id, false) or coalesce(kas_private.admin_level() = 'super_admin', false));
create policy tutor_message_read on public.tutor_messages for select to authenticated
  using (student_id = (select auth.uid()) or kas_private.can_class(class_id, true)
         or coalesce(kas_private.admin_level() = 'super_admin', false));

-- Guru kelas, admin sekolahnya, atau owner KAS.
create function kas_private.tutor_staff(classroom uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select kas_private.can_class(classroom, true) or coalesce(kas_private.admin_level() = 'super_admin', false)
$$;

-- 4. Nyalakan/matikan dan atur batas harian satu mata pelajaran.
create function kas_private.tutor_set(classroom uuid, subject_name text, turn_on boolean, per_day integer) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.tutor_staff(classroom) then raise exception 'not_allowed'; end if;
 if length(btrim(coalesce(subject_name, ''))) not between 1 and 80 or per_day is null or per_day not between 1 and 100 then
   raise exception 'invalid_input';
 end if;
 insert into public.tutor_subjects(class_id, subject, enabled, daily_limit) values (classroom, btrim(subject_name), coalesce(turn_on, false), per_day)
 on conflict (class_id, subject) do update set enabled = excluded.enabled, daily_limit = excluded.daily_limit, updated_at = now();
end $$;

-- 5. Tambah dan hapus materi ajar.
create function kas_private.tutor_material_add(classroom uuid, subject_name text, material_title text, material_text text) returns uuid
language plpgsql security definer set search_path='' as $$
declare made uuid;
begin
 if not kas_private.tutor_staff(classroom) then raise exception 'not_allowed'; end if;
 if length(btrim(coalesce(subject_name, ''))) not between 1 and 80 or length(btrim(coalesce(material_title, ''))) not between 1 and 120
    or length(btrim(coalesce(material_text, ''))) not between 40 and 60000 then
   raise exception 'invalid_input';
 end if;
 if (select count(*) from public.tutor_materials m where m.class_id = classroom and m.subject = btrim(subject_name)) >= 10 then
   raise exception 'too_many_materials';
 end if;
 insert into public.tutor_materials(class_id, subject, title, content, created_by)
 values (classroom, btrim(subject_name), btrim(material_title), btrim(material_text), auth.uid()) returning id into made;
 return made;
end $$;

create function kas_private.tutor_material_remove(material uuid) returns void
language plpgsql security definer set search_path='' as $$
declare room uuid;
begin
 select class_id into room from public.tutor_materials where id = material;
 if not found or not kas_private.tutor_staff(room) then raise exception 'not_allowed'; end if;
 delete from public.tutor_materials where id = material;
end $$;

-- 6. Dipakai hanya oleh fungsi server kas-guru-ai (service_role), setelah server memastikan siapa penanyanya.
--    Memeriksa semua pengaman, mencatat pertanyaan (ikut dihitung dalam batas harian), lalu mengirim materi,
--    soal tugas yang sedang berjalan (tanpa kunci, agar AI tidak menjawabnya), dan 4 tanya-jawab terakhir.
create function kas_private.tutor_begin(asker uuid, classroom uuid, subject_name text, question_text text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare staff boolean; setting public.tutor_subjects; used integer; made uuid; room_name text; subject_clean text := btrim(coalesce(subject_name, ''));
begin
 select c.name, (asker in (c.teacher_id, o.owner_id)
          or exists (select 1 from kas_private.platform_admins p where p.user_id = asker and p.level = 'super_admin'))
 into room_name, staff
 from public.classes c join public.schools s on s.id = c.school_id join public.organizations o on o.id = s.organization_id
 where c.id = classroom;
 if not found or asker is null then raise exception 'not_allowed'; end if;
 if not staff and not exists (select 1 from public.students t where t.class_id = classroom and t.user_id = asker) then
   raise exception 'not_allowed';
 end if;
 if length(btrim(coalesce(question_text, ''))) not between 1 and 1000 or length(subject_clean) not between 1 and 80 then
   raise exception 'invalid_input';
 end if;
 select * into setting from public.tutor_subjects ts where ts.class_id = classroom and ts.subject = subject_clean;
 -- Guru boleh mencoba sebelum menyalakannya untuk murid.
 if not staff and not coalesce(setting.enabled, false) then raise exception 'tutor_off'; end if;
 if not exists (select 1 from public.tutor_materials m where m.class_id = classroom and m.subject = subject_clean) then
   raise exception 'no_material';
 end if;
 -- Mati selama murid sedang mengerjakan ujian (sudah mulai, belum mengumpulkan, waktunya belum habis).
 if exists (select 1 from public.submissions sb join public.assignments a on a.id = sb.assignment_id
            where sb.student_id = asker and sb.status = 'draft' and sb.started_at is not null
              and a.mode = 'exam' and a.status = 'published'
              and coalesce(kas_private.answer_deadline(a.id, asker) > now(), true)) then
   raise exception 'exam_active';
 end if;
 select count(*) into used from public.tutor_messages tm
 where tm.student_id = asker and tm.class_id = classroom and tm.subject = subject_clean and tm.status <> 'failed'
   and (tm.created_at at time zone 'Asia/Makassar')::date = (now() at time zone 'Asia/Makassar')::date;
 if used >= coalesce(setting.daily_limit, 20) then raise exception 'daily_limit'; end if;
 insert into public.tutor_messages(class_id, subject, student_id, question)
 values (classroom, subject_clean, asker, btrim(question_text)) returning id into made;
 return jsonb_build_object(
   'id', made,
   'class_name', room_name,
   'subject', subject_clean,
   'remaining', coalesce(setting.daily_limit, 20) - used - 1,
   'materials', coalesce((select jsonb_agg(jsonb_build_object('title', m.title, 'content', m.content) order by m.created_at)
      from public.tutor_materials m where m.class_id = classroom and m.subject = subject_clean), '[]'::jsonb),
   'tasks', coalesce((select jsonb_agg(left(i.prompt, 400) order by a.created_at, i.item_no)
      from public.assignments a join public.assignment_items i on i.assignment_id = a.id
      where a.class_id = classroom and a.status = 'published'), '[]'::jsonb),
   'history', coalesce((select jsonb_agg(jsonb_build_object('q', h.question, 'a', h.answer) order by h.created_at)
      from (select tm.question, tm.answer, tm.created_at from public.tutor_messages tm
            where tm.student_id = asker and tm.class_id = classroom and tm.subject = subject_clean and tm.status = 'answered'
            order by tm.created_at desc limit 4) h), '[]'::jsonb)
 );
end $$;

create function kas_private.tutor_finish(message uuid, reply text, ok boolean) returns void
language sql security definer set search_path='' as $$
 update public.tutor_messages set answer = case when ok then left(reply, 8000) end,
   status = case when ok then 'answered' else 'failed' end
 where id = message and status = 'pending'
$$;

-- 7. Pintu publik.
create function public.kas_tutor_set(classroom uuid, subject_name text, turn_on boolean, per_day integer)
returns void language sql set search_path='' as $$ select kas_private.tutor_set(classroom, subject_name, turn_on, per_day) $$;
create function public.kas_tutor_material_add(classroom uuid, subject_name text, material_title text, material_text text)
returns uuid language sql set search_path='' as $$ select kas_private.tutor_material_add(classroom, subject_name, material_title, material_text) $$;
create function public.kas_tutor_material_remove(material uuid)
returns void language sql set search_path='' as $$ select kas_private.tutor_material_remove(material) $$;
create function public.kas_tutor_begin(asker uuid, classroom uuid, subject_name text, question_text text)
returns jsonb language sql set search_path='' as $$ select kas_private.tutor_begin(asker, classroom, subject_name, question_text) $$;
create function public.kas_tutor_finish(message uuid, reply text, ok boolean)
returns void language sql set search_path='' as $$ select kas_private.tutor_finish(message, reply, ok) $$;

revoke all on function kas_private.tutor_staff(uuid), kas_private.tutor_set(uuid, text, boolean, integer),
  kas_private.tutor_material_add(uuid, text, text, text), kas_private.tutor_material_remove(uuid),
  kas_private.tutor_begin(uuid, uuid, text, text), kas_private.tutor_finish(uuid, text, boolean),
  public.kas_tutor_set(uuid, text, boolean, integer), public.kas_tutor_material_add(uuid, text, text, text),
  public.kas_tutor_material_remove(uuid), public.kas_tutor_begin(uuid, uuid, text, text), public.kas_tutor_finish(uuid, text, boolean)
  from public, anon, authenticated;
grant execute on function kas_private.tutor_staff(uuid), kas_private.tutor_set(uuid, text, boolean, integer),
  kas_private.tutor_material_add(uuid, text, text, text), kas_private.tutor_material_remove(uuid),
  public.kas_tutor_set(uuid, text, boolean, integer), public.kas_tutor_material_add(uuid, text, text, text),
  public.kas_tutor_material_remove(uuid) to authenticated;
-- Hanya server (service_role) yang boleh mencatat pertanyaan dan jawaban AI, supaya murid tidak bisa memalsukan jawaban.
grant usage on schema kas_private to service_role;
grant execute on function kas_private.tutor_begin(uuid, uuid, text, text), kas_private.tutor_finish(uuid, text, boolean),
  public.kas_tutor_begin(uuid, uuid, text, text), public.kas_tutor_finish(uuid, text, boolean) to service_role;
