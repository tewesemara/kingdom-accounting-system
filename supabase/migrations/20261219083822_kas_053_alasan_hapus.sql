-- KAS 053: alasan akun belum bisa dihapus, untuk pemberitahuan yang jelas di Konsol Owner > Pengguna aplikasi.
-- Hanya membaca (fungsi baru, tidak mengubah data). Hanya admin KAS yang boleh mengelola akun itu.
-- Mengembalikan semua hal yang menahan kas_admin_delete_user: sekolah yang dipegang, kelas yang diajar,
-- kelas tempat ia terdaftar sebagai murid, keanggotaan perusahaan, jurnal, log, tugas, dan materi yang ia buat.
create function kas_private.admin_delete_blockers(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.is_admin() or not kas_private.admin_can_manage(target) then raise exception 'not_allowed'; end if;
 return jsonb_build_object(
   'role', (select account_role from public.profiles where id = target),
   'schools', coalesce((select jsonb_agg(jsonb_build_object('name', s.name,
        'classes', (select count(*) from public.classes k where k.school_id = s.id),
        'teachers', (select count(*) from public.school_teachers st where st.school_id = s.id and st.user_id <> target),
        'companies', (select count(*) from public.companies c where c.organization_id = o.id)) order by s.name)
      from public.organizations o join public.schools s on s.organization_id = o.id where o.owner_id = target), '[]'::jsonb),
   'other_orgs', (select count(*) from public.organizations o where o.owner_id = target
      and not exists (select 1 from public.schools s where s.organization_id = o.id)),
   'classes', coalesce((select jsonb_agg(jsonb_build_object('name', k.name, 'school', s.name,
        'students', (select count(*) from public.students st where st.class_id = k.id)) order by s.name, k.name)
      from public.classes k join public.schools s on s.id = k.school_id where k.teacher_id = target), '[]'::jsonb),
   'student_in', coalesce((select jsonb_agg(jsonb_build_object('name', k.name, 'school', s.name) order by s.name, k.name)
      from public.students st join public.classes k on k.id = st.class_id join public.schools s on s.id = k.school_id
      where st.user_id = target), '[]'::jsonb),
   'companies', (select count(*) from public.company_members m where m.user_id = target),
   'journals', (select count(*) from public.journal_entries j where j.created_by = target),
   'logs', (select count(*) from public.audit_logs l where l.actor_id = target),
   'assignments', (select count(*) from public.assignments a where a.created_by = target),
   'materials', (select count(*) from public.class_materials m where m.created_by = target),
   'submissions', (select count(*) from public.submissions s where s.student_id = target)
 );
end $$;

create function public.kas_admin_delete_blockers(target uuid) returns jsonb
language sql stable set search_path='' as $$ select kas_private.admin_delete_blockers(target) $$;

revoke all on function kas_private.admin_delete_blockers(uuid) from public, anon, authenticated;
revoke all on function public.kas_admin_delete_blockers(uuid) from public, anon, authenticated;
grant execute on function kas_private.admin_delete_blockers(uuid), public.kas_admin_delete_blockers(uuid) to authenticated;
