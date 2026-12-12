-- KAS 020: kode kelas (seperti Google Classroom).
-- Setiap kelas punya kode 6 karakter. Siswa yang sudah punya akun KAS bisa bergabung sendiri dengan kode itu,
-- lalu otomatis mendapat perusahaan latihan "Latihan <nama>" dengan template dan tahun buku pilihan guru.
-- Guru bisa mengganti template/tahun buku, membuat kode baru, atau menutup kode.

create table public.class_codes (
  class_id uuid primary key references public.classes on delete cascade,
  code text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  account_template text not null default 'service' check (account_template in ('service','trading','manufacturing','government')),
  fiscal_year integer not null check (fiscal_year between 1900 and 9998),
  active boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.class_codes enable row level security;
revoke all on public.class_codes from public, anon, authenticated;
grant select on public.class_codes to authenticated;
-- Hanya guru kelas dan pemilik sekolah yang melihat kode.
create policy class_code_read on public.class_codes for select to authenticated using (kas_private.can_class(class_id, true));

-- Percobaan bergabung, untuk membatasi tebak-tebakan kode.
create table kas_private.join_attempts (
  user_id uuid not null,
  at timestamptz not null default now(),
  ok boolean not null
);
create index join_attempts_user_idx on kas_private.join_attempts(user_id, at);
revoke all on kas_private.join_attempts from public, anon, authenticated;

-- 6 karakter tanpa huruf/angka yang mirip (I, O, 0, 1); 32 simbol sehingga tiap byte acak dipetakan merata.
create function kas_private.new_class_code() returns text
language plpgsql volatile set search_path='' as $$
declare alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; raw bytea := uuid_send(gen_random_uuid()); result text := ''; i integer;
begin
 for i in 0..5 loop result := result || substr(alphabet, (get_byte(raw, i) % 32) + 1, 1); end loop;
 return result;
end $$;

-- Pasang kode untuk satu kelas (dipakai trigger kelas baru dan pembuatan ulang kode).
create function kas_private.assign_class_code(classroom uuid) returns text
language plpgsql security definer set search_path='' as $$
declare fresh text; tries integer := 0;
begin
 loop
   fresh := kas_private.new_class_code();
   begin
     insert into public.class_codes(class_id, code, fiscal_year)
     values (classroom, fresh, extract(year from now())::integer)
     on conflict (class_id) do update set code = excluded.code, updated_at = now();
     return fresh;
   exception when unique_violation then
     tries := tries + 1;
     if tries >= 20 then raise; end if;
   end;
 end loop;
end $$;

create function kas_private.class_code_on_create() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform kas_private.assign_class_code(new.id);
 return new;
end $$;
create trigger kas_class_code after insert on public.classes
for each row execute function kas_private.class_code_on_create();

-- Kelas yang sudah ada juga mendapat kode.
select kas_private.assign_class_code(c.id) from public.classes c
where not exists (select 1 from public.class_codes k where k.class_id = c.id);

-- Guru: ubah pengaturan kode, buka/tutup, atau buat kode baru. Mengembalikan kode yang berlaku.
create function kas_private.set_class_code(classroom uuid, account_template text, fiscal_year integer, is_active boolean, regenerate boolean)
returns text language plpgsql security definer set search_path='' as $$
declare current_code text;
begin
 if not kas_private.can_class(classroom, true) then raise exception 'not_allowed'; end if;
 if account_template not in ('service','trading','manufacturing','government') or fiscal_year is null
    or fiscal_year not between 1900 and 9998 or is_active is null then
   raise exception 'invalid_input';
 end if;
 if coalesce(regenerate, false) or not exists (select 1 from public.class_codes where class_id = classroom) then
   perform kas_private.assign_class_code(classroom);
 end if;
 update public.class_codes k set account_template = set_class_code.account_template, fiscal_year = set_class_code.fiscal_year,
   active = is_active, updated_at = now()
 where k.class_id = classroom returning k.code into current_code;
 return current_code;
end $$;

-- Siswa: bergabung dengan kode. Tidak melempar error untuk kode salah agar percobaan tercatat (batas 10 gagal / 15 menit).
create function kas_private.join_class(join_code text)
returns table(status text, class_id uuid, class_name text, company_id uuid)
language plpgsql security definer set search_path='' as $$
declare me uuid := auth.uid(); entry record; person text; normalized text;
begin
 if me is null then raise exception 'not_allowed'; end if;
 if (select count(*) from kas_private.join_attempts a where a.user_id = me and not a.ok and a.at > now() - interval '15 minutes') >= 10 then
   status := 'too_many_attempts'; return next; return;
 end if;
 normalized := upper(regexp_replace(coalesce(join_code, ''), '[\s-]', '', 'g'));
 select k.class_id, k.account_template, k.fiscal_year, k.active, c.name into entry
 from public.class_codes k join public.classes c on c.id = k.class_id where k.code = normalized;
 if not found then
   insert into kas_private.join_attempts(user_id, ok) values (me, false);
   status := 'invalid_code'; return next; return;
 end if;
 insert into kas_private.join_attempts(user_id, ok) values (me, true);
 class_id := entry.class_id; class_name := entry.name;
 if exists (select 1 from public.students s where s.class_id = entry.class_id and s.user_id = me) then
   select p.id into company_id from public.companies p where p.practice_class = entry.class_id and p.practice_student = me limit 1;
   status := 'already'; return next; return;
 end if;
 if not entry.active then status := 'closed'; return next; return; end if;
 select coalesce(nullif(btrim(display_name), ''), 'Siswa') into person from public.profiles where id = me;
 begin
   company_id := kas_private.enroll_core(entry.class_id, me, left('Latihan ' || coalesce(person, 'Siswa'), 120),
     entry.account_template, entry.fiscal_year, me);
   -- Pendaftaran tertunda untuk email siswa di kelas ini tidak diperlukan lagi.
   delete from public.pending_enrollments e where e.class_id = entry.class_id
     and e.email = (select lower(u.email) from auth.users u where u.id = me);
   status := 'joined';
 exception when others then
   if sqlerrm = 'invalid_student' then status := 'invalid_student'; company_id := null; else raise; end if;
 end;
 return next;
end $$;

create function public.kas_class_code(classroom uuid, account_template text, fiscal_year integer, is_active boolean, regenerate boolean)
returns text language sql set search_path='' as $$ select kas_private.set_class_code(classroom, account_template, fiscal_year, is_active, regenerate) $$;
create function public.kas_join_class(join_code text)
returns table(status text, class_id uuid, class_name text, company_id uuid)
language sql set search_path='' as $$ select * from kas_private.join_class(join_code) $$;

revoke all on function kas_private.new_class_code() from public, anon, authenticated;
revoke all on function kas_private.assign_class_code(uuid) from public, anon, authenticated;
revoke all on function kas_private.class_code_on_create() from public, anon, authenticated;
revoke all on function kas_private.set_class_code(uuid,text,integer,boolean,boolean) from public, anon, authenticated;
revoke all on function kas_private.join_class(text) from public, anon, authenticated;
revoke all on function public.kas_class_code(uuid,text,integer,boolean,boolean) from public, anon, authenticated;
revoke all on function public.kas_join_class(text) from public, anon, authenticated;
grant execute on function kas_private.set_class_code(uuid,text,integer,boolean,boolean), public.kas_class_code(uuid,text,integer,boolean,boolean),
  kas_private.join_class(text), public.kas_join_class(text) to authenticated;
