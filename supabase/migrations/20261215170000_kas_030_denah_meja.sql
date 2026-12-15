-- KAS 030: halaman Daftar murid (pemantauan per kelas) dan denah meja.
-- Guru kelas, pemilik sekolah, dan admin KAS melihat data lengkap dan mengatur denah.
-- Murid di kelas itu hanya melihat denah (nama teman sekelas dan posisi meja), tanpa email, NIS, atau nilai.

create table public.class_seat_layouts (
  class_id uuid primary key references public.classes on delete cascade,
  seat_rows integer not null default 5 check (seat_rows between 1 and 12),
  seat_cols integer not null default 6 check (seat_cols between 1 and 12),
  desk_size integer not null default 2 check (desk_size in (1, 2, 3)),
  updated_by uuid references public.profiles,
  updated_at timestamptz not null default now()
);
create table public.class_seats (
  class_id uuid not null,
  user_id uuid not null,
  seat_row integer not null check (seat_row between 1 and 12),
  seat_col integer not null check (seat_col between 1 and 12),
  primary key (class_id, user_id),
  unique (class_id, seat_row, seat_col),
  foreign key (class_id, user_id) references public.students on delete cascade
);
alter table public.class_seat_layouts enable row level security;
alter table public.class_seats enable row level security;
-- Tanpa policy: tabel hanya dibaca/ditulis lewat fungsi di bawah.

create function kas_private.can_seat_edit(classroom uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select kas_private.can_class(classroom, true) or coalesce(kas_private.is_admin(), false)
$$;

create function kas_private.class_roster(classroom uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare staff boolean; layout record; total integer; result jsonb;
begin
 if auth.uid() is null or not exists (select 1 from public.classes where id = classroom) then raise exception 'not_allowed'; end if;
 staff := kas_private.can_seat_edit(classroom);
 if not staff and not kas_private.can_class(classroom, false) then raise exception 'not_allowed'; end if;
 select l.seat_rows, l.seat_cols, l.desk_size into layout from public.class_seat_layouts l where l.class_id = classroom;
 select count(*) into total from public.assignments a where a.class_id = classroom and a.status in ('published', 'closed');
 select coalesce(jsonb_agg(x order by x->>'name'), '[]'::jsonb) into result from (
   select jsonb_build_object(
     'user_id', st.user_id,
     'name', p.display_name,
     'me', st.user_id = auth.uid(),
     'seat_row', se.seat_row,
     'seat_col', se.seat_col,
     'nis', case when staff then p.student_number end,
     'email', case when staff then u.email::text end,
     'last_sign_in', case when staff then u.last_sign_in_at end,
     'submitted', case when staff then (select count(*) from public.submissions s join public.assignments a on a.id = s.assignment_id
        where a.class_id = classroom and a.status in ('published', 'closed') and s.student_id = st.user_id and s.status = 'submitted') end,
     'average', case when staff then (select round(avg(coalesce(s.teacher_grade, case when s.max_score > 0 then s.auto_score * 100 / s.max_score end)), 1)
        from public.submissions s join public.assignments a on a.id = s.assignment_id
        where a.class_id = classroom and a.status in ('published', 'closed') and s.student_id = st.user_id and s.status = 'submitted') end,
     'journals', case when staff then (select count(*) from public.journal_entries j join public.companies c on c.id = j.company_id
        where c.practice_class = classroom and c.practice_student = st.user_id and j.kind <> 'opening') end
   ) x
   from public.students st
   join public.profiles p on p.id = st.user_id
   left join auth.users u on u.id = st.user_id
   left join public.class_seats se on se.class_id = st.class_id and se.user_id = st.user_id
   where st.class_id = classroom
 ) q;
 return jsonb_build_object(
   'can_edit', staff,
   'assignments', case when staff then total end,
   'seat_rows', coalesce(layout.seat_rows, greatest(5, ceil(jsonb_array_length(result) / 6.0)::integer)),
   'seat_cols', coalesce(layout.seat_cols, 6),
   'desk_size', coalesce(layout.desk_size, 2),
   'saved', layout.seat_rows is not null,
   'students', result);
end $$;

-- seats: [{"user_id": "...", "seat_row": 1, "seat_col": 2}, ...]; murid yang tidak tercantum tidak punya meja.
create function kas_private.save_seats(classroom uuid, rows_count integer, cols_count integer, desk integer, seats jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not kas_private.can_seat_edit(classroom) then raise exception 'not_allowed'; end if;
 if rows_count is null or cols_count is null or rows_count not between 1 and 12 or cols_count not between 1 and 12
    or coalesce(desk, 0) not in (1, 2, 3) or jsonb_typeof(coalesce(seats, '[]'::jsonb)) <> 'array' then
   raise exception 'invalid_input';
 end if;
 if exists (
   select 1 from jsonb_array_elements(coalesce(seats, '[]'::jsonb)) e
   where jsonb_typeof(e) <> 'object'
      or (e->>'seat_row') !~ '^[0-9]{1,2}$' or (e->>'seat_col') !~ '^[0-9]{1,2}$'
      or (e->>'seat_row')::integer not between 1 and rows_count or (e->>'seat_col')::integer not between 1 and cols_count
      or (e->>'user_id') !~* '^[0-9a-f-]{36}$'
      or not exists (select 1 from public.students s where s.class_id = classroom and s.user_id = (e->>'user_id')::uuid)
 ) then raise exception 'invalid_input'; end if;
 insert into public.class_seat_layouts(class_id, seat_rows, seat_cols, desk_size, updated_by, updated_at)
 values (classroom, rows_count, cols_count, desk, auth.uid(), now())
 on conflict (class_id) do update set seat_rows = excluded.seat_rows, seat_cols = excluded.seat_cols,
   desk_size = excluded.desk_size, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
 delete from public.class_seats where class_id = classroom;
 begin
   insert into public.class_seats(class_id, user_id, seat_row, seat_col)
   select classroom, (e->>'user_id')::uuid, (e->>'seat_row')::integer, (e->>'seat_col')::integer
   from jsonb_array_elements(coalesce(seats, '[]'::jsonb)) e;
 exception when unique_violation then raise exception 'invalid_input';
 end;
end $$;

create function public.kas_class_roster(classroom uuid) returns jsonb
language sql stable set search_path='' as $$ select kas_private.class_roster(classroom) $$;
create function public.kas_seats_save(classroom uuid, rows_count integer, cols_count integer, desk integer, seats jsonb) returns void
language sql set search_path='' as $$ select kas_private.save_seats(classroom, rows_count, cols_count, desk, seats) $$;

do $$
declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_catalog.pg_proc p
   where (p.pronamespace = 'kas_private'::regnamespace and p.proname in ('can_seat_edit', 'class_roster', 'save_seats'))
      or (p.pronamespace = 'public'::regnamespace and p.proname in ('kas_class_roster', 'kas_seats_save'))
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
end $$;
grant execute on function kas_private.can_seat_edit(uuid), kas_private.class_roster(uuid),
  kas_private.save_seats(uuid, integer, integer, integer, jsonb),
  public.kas_class_roster(uuid), public.kas_seats_save(uuid, integer, integer, integer, jsonb) to authenticated;
