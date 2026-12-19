-- KAS 054: murid tidak lagi melihat teman sekelasnya.
-- Sebelumnya kas_class_roster mengirim nama semua murid kelas ke murid (untuk denah meja).
-- Kini murid hanya menerima dirinya sendiri; meja teman dikirim sebagai posisi terisi tanpa nama.
-- Guru kelas, pemilik sekolah, dan admin KAS tetap melihat daftar lengkap.

create or replace function kas_private.class_roster(classroom uuid) returns jsonb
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
   where st.class_id = classroom and (staff or st.user_id = auth.uid())
 ) q;
 return jsonb_build_object(
   'can_edit', staff,
   'assignments', case when staff then total end,
   'seat_rows', coalesce(layout.seat_rows, greatest(5, ceil(jsonb_array_length(result) / 6.0)::integer)),
   'seat_cols', coalesce(layout.seat_cols, 6),
   'desk_size', coalesce(layout.desk_size, 2),
   'saved', layout.seat_rows is not null,
   -- Murid: meja yang ditempati teman hanya posisinya, tanpa nama.
   'taken', case when staff then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_array(se.seat_row, se.seat_col))
      from public.class_seats se where se.class_id = classroom and se.user_id <> auth.uid()), '[]'::jsonb) end,
   'students', result);
end $$;
