-- KAS 052: admin sekolah (atau guru) yang sudah disetujui membuat sekolah langsung dengan namanya saja,
-- tanpa harus membuat perusahaan dulu (masukan Tewe, 19 Des 2026). Sama seperti sekolah yang dibuat owner
-- (kas_031): satu organisasi + satu sekolah, kode sekolah dibuat otomatis oleh trigger kas_school_code.
-- Hanya menambah fungsi; tidak ada tabel atau data yang diubah.

create function kas_private.open_school(school_name text)
returns table(school_id uuid, join_code text)
language plpgsql security definer set search_path='' as $$
declare me uuid := auth.uid(); clean text := btrim(coalesce(school_name, '')); org uuid; target uuid;
begin
 if me is null or not kas_private.can_open_school() then raise exception 'approval_required'; end if;
 if length(clean) not between 1 and 120 then raise exception 'invalid_input'; end if;
 -- Nama sekolah tidak boleh kembar di antara sekolah milik akun yang sama (mencegah klik dua kali).
 if exists (select 1 from public.schools s join public.organizations o on o.id = s.organization_id
            where o.owner_id = me and lower(s.name) = lower(clean)) then raise exception 'duplicate'; end if;
 insert into public.organizations(name, edition, owner_id) values (clean, 'education', me) returning id into org;
 insert into public.schools(organization_id, name) values (org, clean) returning id into target;
 perform kas_private.admin_log('school_opened', me, jsonb_build_object('school', target));
 return query select s.id, s.join_code from public.schools s where s.id = target;
end $$;

create function public.kas_school_open(school_name text)
returns table(school_id uuid, join_code text)
language sql set search_path='' as $$ select * from kas_private.open_school(school_name) $$;

revoke all on function kas_private.open_school(text) from public, anon, authenticated;
revoke all on function public.kas_school_open(text) from public, anon, authenticated;
grant execute on function kas_private.open_school(text), public.kas_school_open(text) to authenticated;
