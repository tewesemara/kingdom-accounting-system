-- KAS 020: Owner (Super Admin) dapat menghapus sekolah, guru, atau siswa beserta datanya.
-- Penghapusan permanen; wajib konfirmasi dengan mengetik nama sekolah atau email akun.
-- - Hapus sekolah: kelas, tugas, nilai, siswa terdaftar, perusahaan latihan, dan pendaftaran tertunda di sekolah itu.
--   Jika organisasinya tidak punya sekolah lain, perusahaan contoh dan organisasinya ikut dihapus. Akun pengguna tetap ada.
-- - Hapus akun guru/siswa: kelas yang diajar (beserta isinya), perusahaan latihan, jawaban, nilai, keanggotaan, bank soal,
--   lalu akun login. Jurnal/log yang dibuat akun itu di perusahaan lain yang tidak ikut terhapus dialihkan ke Owner yang menghapus.
-- - Akun pemilik sekolah harus dihapus sekolahnya dulu. Akun admin KAS dan email owner tidak dapat dihapus.

-- Hapus perusahaan beserta seluruh isi pembukuannya (urutan mengikuti foreign key).
create function kas_private.purge_companies(ids uuid[]) returns void
language plpgsql security definer set search_path='' as $$
begin
 if ids is null or cardinality(ids) = 0 then return; end if;
 delete from public.submissions where practice_company = any(ids);
 delete from public.opening_balances where company_id = any(ids);
 delete from public.fixed_asset_postings where company_id = any(ids);
 delete from public.petty_cash_vouchers where company_id = any(ids);
 delete from public.government_budgets where company_id = any(ids);
 delete from public.inventory_moves where company_id = any(ids);
 delete from public.inventory_items where company_id = any(ids);
 delete from public.fixed_assets where company_id = any(ids);
 delete from public.journal_lines where company_id = any(ids);
 delete from public.journal_entries where company_id = any(ids);
 delete from public.contacts where company_id = any(ids);
 delete from public.chart_of_accounts where company_id = any(ids);
 delete from public.accounting_periods where company_id = any(ids);
 delete from public.fiscal_years where company_id = any(ids);
 delete from public.audit_logs where company_id = any(ids);
 delete from public.company_members where company_id = any(ids);
 delete from public.companies where id = any(ids);
end $$;

-- Hapus kelas beserta tugas, jawaban, siswa terdaftar, dan perusahaan latihannya.
create function kas_private.purge_classes(ids uuid[]) returns void
language plpgsql security definer set search_path='' as $$
begin
 if ids is null or cardinality(ids) = 0 then return; end if;
 delete from public.assignments where class_id = any(ids);
 perform kas_private.purge_companies(array(select id from public.companies where practice_class = any(ids)));
 delete from public.students where class_id = any(ids);
 delete from public.pending_enrollments where class_id = any(ids);
 delete from public.classes where id = any(ids);
end $$;

create function kas_private.owner_check() returns void
language plpgsql security definer set search_path='' as $$
begin
 if kas_private.admin_level() is distinct from 'super_admin' then raise exception 'not_allowed'; end if;
end $$;

-- Daftar sekolah untuk Konsol Owner.
create function kas_private.owner_schools()
returns table(id uuid, name text, owner_id uuid, owner_name text, owner_email text, classes bigint, teachers bigint,
              students bigint, assignments bigint, last_activity timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 return query
 select s.id, s.name, o.owner_id, p.display_name, u.email::text,
   (select count(*) from public.classes c where c.school_id = s.id),
   (select count(distinct c.teacher_id) from public.classes c where c.school_id = s.id),
   (select count(*) from public.students st join public.classes c on c.id = st.class_id where c.school_id = s.id),
   (select count(*) from public.assignments a join public.classes c on c.id = a.class_id where c.school_id = s.id),
   (select max(l.occurred_at) from public.audit_logs l join public.companies co on co.id = l.company_id
     where co.organization_id = s.organization_id)
 from public.schools s
 join public.organizations o on o.id = s.organization_id
 left join public.profiles p on p.id = o.owner_id
 left join auth.users u on u.id = o.owner_id
 order by s.name;
end $$;

create function kas_private.owner_delete_school(target uuid, confirm_name text) returns void
language plpgsql security definer set search_path='' as $$
declare school record; others integer;
begin
 perform kas_private.owner_check();
 select s.id, s.name, s.organization_id into school from public.schools s where s.id = target;
 if not found then raise exception 'not_found'; end if;
 if btrim(coalesce(confirm_name, '')) <> school.name then raise exception 'confirm_mismatch'; end if;
 perform kas_private.admin_log('school_deleted', target, jsonb_build_object('school', school.name));
 perform kas_private.purge_classes(array(select id from public.classes where school_id = target));
 delete from public.schools where id = target;
 select count(*) into others from public.schools where organization_id = school.organization_id;
 if others = 0 then
   perform kas_private.purge_companies(array(select id from public.companies where organization_id = school.organization_id));
   delete from public.organizations where id = school.organization_id;
 end if;
end $$;

create function kas_private.owner_delete_account(target uuid, confirm_email text) returns void
language plpgsql security definer set search_path='' as $$
declare address text; actor uuid := auth.uid();
begin
 perform kas_private.owner_check();
 select lower(email) into address from auth.users where id = target;
 if address is null then raise exception 'user_not_found'; end if;
 if lower(btrim(coalesce(confirm_email, ''))) <> address then raise exception 'confirm_mismatch'; end if;
 if target = actor
    or exists (select 1 from kas_private.platform_admins where user_id = target)
    or exists (select 1 from kas_private.platform_owner_emails where email = address) then
   raise exception 'not_allowed';
 end if;
 if exists (select 1 from public.organizations where owner_id = target) then raise exception 'owns_school'; end if;
 perform kas_private.admin_log('account_deleted', target, jsonb_build_object('email', address));
 -- Kelas yang diajar ikut terhapus beserta isinya.
 perform kas_private.purge_classes(array(select id from public.classes where teacher_id = target));
 -- Perusahaan latihan, jawaban, dan keanggotaan kelas sebagai siswa.
 perform kas_private.purge_companies(array(select id from public.companies where practice_student = target));
 delete from public.submissions where student_id = target;
 delete from public.students where user_id = target;
 delete from public.company_members where user_id = target;
 delete from public.pending_enrollments where created_by = target;
 -- Catatan di perusahaan atau kelas lain yang tetap ada dialihkan ke Owner yang menghapus.
 update public.assignments set created_by = actor where created_by = target;
 update public.journal_entries set created_by = actor where created_by = target;
 update public.audit_logs set actor_id = actor where actor_id = target;
 delete from auth.users where id = target;
end $$;

create function public.kas_owner_schools()
returns table(id uuid, name text, owner_id uuid, owner_name text, owner_email text, classes bigint, teachers bigint,
              students bigint, assignments bigint, last_activity timestamptz)
language sql stable set search_path='' as $$ select * from kas_private.owner_schools() $$;
create function public.kas_owner_delete_school(target uuid, confirm_name text)
returns void language sql set search_path='' as $$ select kas_private.owner_delete_school(target, confirm_name) $$;
create function public.kas_owner_delete_account(target uuid, confirm_email text)
returns void language sql set search_path='' as $$ select kas_private.owner_delete_account(target, confirm_email) $$;

revoke all on function kas_private.purge_companies(uuid[]), kas_private.purge_classes(uuid[]), kas_private.owner_check(),
  kas_private.owner_schools(), kas_private.owner_delete_school(uuid,text), kas_private.owner_delete_account(uuid,text),
  public.kas_owner_schools(), public.kas_owner_delete_school(uuid,text), public.kas_owner_delete_account(uuid,text)
  from public, anon, authenticated;
grant execute on function kas_private.owner_schools(), kas_private.owner_delete_school(uuid,text),
  kas_private.owner_delete_account(uuid,text), public.kas_owner_schools(), public.kas_owner_delete_school(uuid,text),
  public.kas_owner_delete_account(uuid,text) to authenticated;
