-- KAS 040: pilihan penyedia AI (Gemini, ChatGPT, Claude) di Konsol Owner › Otak AI.
-- Menambah kolom penyedia (bawaan gemini, sama dengan sekarang) dan memperbarui tiga fungsi pengaturan AI.
-- Tidak mengubah atau menghapus data yang sudah ada; pilihan model dan kunci yang tersimpan tetap.

alter table kas_private.ai_settings
  add column provider text not null default 'gemini' check (provider in ('gemini','openai','claude'));

-- Dibaca fungsi AI: penyedia, tingkat otak, dan kunci Gemini.
create or replace function public.kas_ai_config() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce((select jsonb_build_object('provider', provider, 'brain', brain, 'key_tier', key_tier) from kas_private.ai_settings where id),
                 '{"provider":"gemini","brain":"standar","key_tier":"gratis"}'::jsonb)
$$;

-- Bentuk hasil berubah (ada kolom penyedia), jadi fungsi lama diganti.
drop function public.kas_admin_ai_settings();
create function public.kas_admin_ai_settings()
returns table(provider text, brain text, key_tier text, updated_at timestamptz, updated_by_name text)
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 return query select s.provider, s.brain, s.key_tier, s.updated_at, p.display_name
   from kas_private.ai_settings s left join public.profiles p on p.id = s.updated_by where s.id;
end $$;

-- Ganti otak AI: penyedia, tingkat, dan kunci Gemini. Hanya Super Admin KAS. Dicatat di Aktivitas.
drop function public.kas_admin_set_ai(text, text);
create function public.kas_admin_set_ai(new_brain text, new_key_tier text, new_provider text default 'gemini') returns void
language plpgsql security definer set search_path='' as $$
declare before_row kas_private.ai_settings;
begin
 if kas_private.admin_level() is distinct from 'super_admin' then raise exception 'not_allowed'; end if;
 if new_brain not in ('hemat','standar','pintar') or new_key_tier not in ('gratis','berbayar')
    or new_provider is null or new_provider not in ('gemini','openai','claude') then raise exception 'invalid_input'; end if;
 select * into before_row from kas_private.ai_settings where id;
 insert into kas_private.ai_settings(id, provider, brain, key_tier, updated_at, updated_by)
 values (true, new_provider, new_brain, new_key_tier, now(), auth.uid())
 on conflict (id) do update set provider = excluded.provider, brain = excluded.brain, key_tier = excluded.key_tier,
   updated_at = excluded.updated_at, updated_by = excluded.updated_by;
 perform kas_private.admin_log('ai_changed', null, jsonb_build_object('provider', new_provider, 'brain', new_brain, 'key_tier', new_key_tier,
   'from_provider', before_row.provider, 'from_brain', before_row.brain, 'from_key_tier', before_row.key_tier));
end $$;

revoke all on function public.kas_admin_ai_settings(), public.kas_admin_set_ai(text,text,text) from public, anon;
grant execute on function public.kas_admin_ai_settings(), public.kas_admin_set_ai(text,text,text) to authenticated;
