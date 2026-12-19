-- KAS 052: Owner (Super Admin) mengurus akun guru/admin sekolah yang sudah dihapus tapi masih punya riwayat.
-- Akun seperti itu (lihat kas_031 admin_remove_staff) perannya dicabut (approval 'rejected') dan loginnya diblokir,
-- sehingga emailnya tidak bisa dipakai daftar lagi. Tiga pilihan:
-- 1. Aktifkan kembali akun lama: blokir dibuka dan akun disetujui lagi; guru masuk dengan email/Google lamanya.
-- 2. Lepaskan email: akun lama diberi alamat arsip <id>@dilepas.kas.invalid dan semua cara loginnya (email, Google) dilepas,
--    sehingga email aslinya bisa dipakai daftar baru. Riwayat tetap tercatat atas nama akun lama.
-- 3. Hapus total: akun beserta perusahaan pribadinya (jurnal, log, bukti di dalamnya) dan semua log aktivitasnya dihapus permanen.
--    Tugas, materi, dan undangan yang dipakai kelas pindah ke guru kelas itu / owner, jadi murid dan nilai tetap ada.
--    Jurnal dan bukti yang ia buat di buku orang lain (buku latihan murid, perusahaan sekolah) TIDAK dihapus agar saldo
--    mereka tetap benar; pembuatnya dicatat atas nama Owner yang menghapus.
-- Hanya Super Admin. Tidak ada perubahan pada data yang sudah ada saat migrasi ini dijalankan (hanya fungsi baru).

-- Akun guru/admin sekolah yang sudah dihapus (peran dicabut dan login diblokir).
create function kas_private.removed_staff(target uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (select 1 from public.profiles p join auth.users u on u.id = p.id
   where p.id = target and p.account_role in ('teacher','school_admin') and p.approval = 'rejected'
     and u.banned_until is not null and u.banned_until > now())
$$;

-- Perusahaan yang riwayatnya hanya milik akun itu: bukan buku latihan kelas, bukan di sekolah yang punya kelas atau guru lain,
-- semua jurnal/log/bukti di dalamnya dibuat akun itu, dan anggotanya hanya akun itu atau admin KAS.
create function kas_private.private_companies(target uuid) returns uuid[]
language sql stable security definer set search_path='' as $$
 with touched as (
   select company_id as id from public.journal_entries where created_by = target
   union select company_id from public.audit_logs where actor_id = target
   union select company_id from public.source_documents where created_by = target
   union select company_id from public.company_members where user_id = target
 )
 select coalesce(array_agg(c.id), '{}') from public.companies c join touched t on t.id = c.id
 where c.practice_class is null and c.practice_student is null
   and not exists (select 1 from public.schools s join public.classes k on k.school_id = s.id where s.organization_id = c.organization_id)
   and not exists (select 1 from public.schools s join public.school_teachers st on st.school_id = s.id
     where s.organization_id = c.organization_id and st.user_id <> target)
   and not exists (select 1 from public.journal_entries j where j.company_id = c.id and j.created_by <> target)
   and not exists (select 1 from public.audit_logs l where l.company_id = c.id and l.actor_id <> target)
   and not exists (select 1 from public.source_documents d where d.company_id = c.id and d.created_by <> target)
   and not exists (select 1 from public.company_members m where m.company_id = c.id and m.user_id <> target
     and not exists (select 1 from kas_private.platform_admins pa where pa.user_id = m.user_id))
$$;

create function kas_private.admin_removed_staff()
returns table(user_id uuid, display_name text, email text, account_role text, removed_at timestamptz,
              journals bigint, logs bigint, companies bigint, private_companies integer, shared_journals bigint,
              email_released boolean)
language plpgsql stable security definer set search_path='' as $$
begin
 if kas_private.admin_level() is distinct from 'super_admin' then raise exception 'not_allowed'; end if;
 return query
 select p.id, p.display_name, u.email::text, p.account_role, p.approval_at,
   (select count(*) from public.journal_entries j where j.created_by = p.id),
   (select count(*) from public.audit_logs l where l.actor_id = p.id),
   (select count(distinct x.cid) from (
      select j.company_id as cid from public.journal_entries j where j.created_by = p.id
      union select l.company_id from public.audit_logs l where l.actor_id = p.id
      union select m.company_id from public.company_members m where m.user_id = p.id) x),
   cardinality(kas_private.private_companies(p.id)),
   (select count(*) from public.journal_entries j where j.created_by = p.id
      and not (j.company_id = any(kas_private.private_companies(p.id))))
   + (select count(*) from public.source_documents d where d.created_by = p.id
      and not (d.company_id = any(kas_private.private_companies(p.id)))),
   coalesce(u.email like '%@dilepas.kas.invalid', false)
 from public.profiles p join auth.users u on u.id = p.id
 where kas_private.removed_staff(p.id) and kas_private.admin_can_manage(p.id)
 order by p.approval_at desc nulls last;
end $$;

-- 1. Aktifkan kembali akun lama.
create function kas_private.admin_restore_staff(target uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if kas_private.admin_level() is distinct from 'super_admin' or not kas_private.admin_can_manage(target) then raise exception 'not_allowed'; end if;
 if not kas_private.removed_staff(target) then raise exception 'not_removed'; end if;
 if exists (select 1 from auth.users where id = target and email like '%@dilepas.kas.invalid') then raise exception 'email_released'; end if;
 update auth.users set banned_until = null where id = target;
 update public.profiles set approval = 'approved', approval_at = now(), approval_by = auth.uid() where id = target;
 perform kas_private.admin_log('staff_restored', target, jsonb_build_object('email', (select email from auth.users where id = target)));
end $$;

-- 2. Lepaskan email: alamat arsip, semua cara login dilepas, sesi diakhiri. Akun tetap diblokir.
create function kas_private.admin_release_email(target uuid) returns void
language plpgsql security definer set search_path='' as $$
declare old_email text;
begin
 if kas_private.admin_level() is distinct from 'super_admin' or not kas_private.admin_can_manage(target) then raise exception 'not_allowed'; end if;
 if not kas_private.removed_staff(target) then raise exception 'not_removed'; end if;
 select email into old_email from auth.users where id = target;
 if old_email like '%@dilepas.kas.invalid' then raise exception 'email_released'; end if;
 update auth.users set email = target::text || '@dilepas.kas.invalid', email_change = '',
   raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) - 'email' - 'email_verified'
 where id = target;
 delete from auth.identities where user_id = target;
 delete from auth.sessions where user_id = target;
 delete from auth.refresh_tokens where user_id = target::text;
 perform kas_private.admin_log('email_released', target, jsonb_build_object('email', old_email));
end $$;

-- 3. Hapus total. confirm_email harus sama dengan email akun (atau alamat arsipnya bila email sudah dilepas).
create function kas_private.admin_purge_staff(target uuid, confirm_email text) returns integer
language plpgsql security definer set search_path='' as $$
declare me uuid := auth.uid(); old_email text; ids uuid[]; orgs uuid[]; moved integer := 0;
begin
 if kas_private.admin_level() is distinct from 'super_admin' or not kas_private.admin_can_manage(target) then raise exception 'not_allowed'; end if;
 if not kas_private.removed_staff(target) then raise exception 'not_removed'; end if;
 select email into old_email from auth.users where id = target;
 if lower(btrim(coalesce(confirm_email, ''))) is distinct from lower(old_email) then raise exception 'confirm_mismatch'; end if;
 if exists (select 1 from public.classes where teacher_id = target)
    or exists (select 1 from public.organizations o where o.owner_id = target)
    or exists (select 1 from public.students where user_id = target)
    or exists (select 1 from public.submissions where student_id = target) then raise exception 'still_in_use'; end if;
 ids := kas_private.private_companies(target);
 -- Yang dipakai kelas pindah ke guru kelasnya; undangan admin sekolah ke owner.
 update public.assignments a set created_by = c.teacher_id from public.classes c where c.id = a.class_id and a.created_by = target;
 update public.class_materials m set created_by = c.teacher_id from public.classes c where c.id = m.class_id and m.created_by = target;
 update public.pending_enrollments e set created_by = c.teacher_id from public.classes c where c.id = e.class_id and e.created_by = target;
 update public.school_admin_invites set created_by = me where created_by = target;
 update public.class_seat_layouts set updated_by = null where updated_by = target;
 -- Perusahaan pribadi akun itu dihapus bersama organisasinya bila organisasi itu jadi kosong.
 select coalesce(array_agg(distinct organization_id), '{}') into orgs from public.companies where id = any(ids);
 perform kas_private.purge_companies(ids);
 -- Saat membuat perusahaan sendiri, KAS juga membuat "sekolah" atas nama perusahaan itu; ikut dihapus bila kosong.
 delete from public.schools s where s.organization_id = any(orgs)
   and not exists (select 1 from public.companies c where c.organization_id = s.organization_id)
   and not exists (select 1 from public.classes k where k.school_id = s.id)
   and not exists (select 1 from public.school_teachers st where st.school_id = s.id and st.user_id <> target);
 delete from public.organizations o where o.id = any(orgs)
   and not exists (select 1 from public.companies c where c.organization_id = o.id)
   and not exists (select 1 from public.schools s where s.organization_id = o.id);
 -- Di buku orang lain: jurnal dan bukti tetap (saldo tidak berubah), pembuatnya dicatat atas nama Owner; log aktivitasnya dihapus.
 update public.journal_entries set created_by = me where created_by = target;
 get diagnostics moved = row_count;
 update public.source_documents set created_by = me where created_by = target;
 delete from public.audit_logs where actor_id = target;
 delete from public.company_members where user_id = target;
 perform kas_private.admin_log('staff_purged', target, jsonb_build_object('email', old_email, 'companies', cardinality(ids), 'journals_moved', moved));
 delete from auth.users where id = target;
 return cardinality(ids);
end $$;

create function public.kas_admin_removed_staff()
returns table(user_id uuid, display_name text, email text, account_role text, removed_at timestamptz,
              journals bigint, logs bigint, companies bigint, private_companies integer, shared_journals bigint,
              email_released boolean)
language sql stable set search_path='' as $$ select * from kas_private.admin_removed_staff() $$;
create function public.kas_admin_restore_staff(target uuid) returns void
language sql set search_path='' as $$ select kas_private.admin_restore_staff(target) $$;
create function public.kas_admin_release_email(target uuid) returns void
language sql set search_path='' as $$ select kas_private.admin_release_email(target) $$;
create function public.kas_admin_purge_staff(target uuid, confirm_email text) returns integer
language sql set search_path='' as $$ select kas_private.admin_purge_staff(target, confirm_email) $$;

do $$
declare f regprocedure;
begin
 foreach f in array array[
   'kas_private.removed_staff(uuid)','kas_private.private_companies(uuid)','kas_private.admin_removed_staff()',
   'kas_private.admin_restore_staff(uuid)','kas_private.admin_release_email(uuid)','kas_private.admin_purge_staff(uuid,text)',
   'public.kas_admin_removed_staff()','public.kas_admin_restore_staff(uuid)','public.kas_admin_release_email(uuid)',
   'public.kas_admin_purge_staff(uuid,text)']::regprocedure[]
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
   if f::text not in ('kas_private.removed_staff(uuid)', 'kas_private.private_companies(uuid)') then
     execute format('grant execute on function %s to authenticated', f);
   end if;
 end loop;
end $$;
