-- KAS 021: nama profil untuk akun yang mendaftar lewat Google.
-- Google mengirim nama di raw_user_meta_data.full_name / name (bukan display_name), sehingga sebelumnya profil bernama "KAS"
-- dan perusahaan latihan menjadi "Latihan KAS". Urutan: display_name, full_name, name, bagian depan email, lalu "KAS".
create or replace function kas_private.update_profile() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.profiles(id,display_name,edition) values (
   new.id, left(coalesce(
     nullif(btrim(new.raw_user_meta_data->>'display_name'),''),
     nullif(btrim(new.raw_user_meta_data->>'full_name'),''),
     nullif(btrim(new.raw_user_meta_data->>'name'),''),
     nullif(btrim(split_part(coalesce(new.email,''),'@',1)),''),
     'KAS'),120), 'education');
 return new;
end $$;
revoke all on function kas_private.update_profile() from public, anon, authenticated;
