-- KAS 039: otak AI yang bisa diganti dari Konsol Owner.
-- Satu baris pengaturan: model AI yang dipakai (hemat, standar, pintar) dan kunci Gemini (gratis atau berbayar).
-- Fungsi AI (kas-soal-ai, kas-faq-ai) membaca pengaturan ini; hanya Super Admin KAS yang bisa mengubahnya.
-- Hanya menambah tabel dan fungsi; tidak mengubah atau menghapus data yang sudah ada.

create table kas_private.ai_settings (
  id boolean primary key default true check (id),
  brain text not null default 'standar' check (brain in ('hemat','standar','pintar')),
  key_tier text not null default 'gratis' check (key_tier in ('gratis','berbayar')),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles on delete set null
);
insert into kas_private.ai_settings(id) values (true);

-- Dibaca fungsi AI dengan token pengguna yang memanggilnya (guru, murid, atau admin).
create function public.kas_ai_config() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce((select jsonb_build_object('brain', brain, 'key_tier', key_tier) from kas_private.ai_settings where id),
                 '{"brain":"standar","key_tier":"gratis"}'::jsonb)
$$;

-- Konsol Owner: lihat pengaturan beserta siapa yang terakhir mengubahnya.
create function public.kas_admin_ai_settings()
returns table(brain text, key_tier text, updated_at timestamptz, updated_by_name text)
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 return query select s.brain, s.key_tier, s.updated_at, p.display_name
   from kas_private.ai_settings s left join public.profiles p on p.id = s.updated_by where s.id;
end $$;

-- Konsol Owner: ganti otak AI. Hanya Super Admin KAS. Dicatat di Aktivitas.
create function public.kas_admin_set_ai(new_brain text, new_key_tier text) returns void
language plpgsql security definer set search_path='' as $$
declare before_row kas_private.ai_settings;
begin
 if kas_private.admin_level() is distinct from 'super_admin' then raise exception 'not_allowed'; end if;
 if new_brain not in ('hemat','standar','pintar') or new_key_tier not in ('gratis','berbayar') then raise exception 'invalid_input'; end if;
 select * into before_row from kas_private.ai_settings where id;
 insert into kas_private.ai_settings(id, brain, key_tier, updated_at, updated_by)
 values (true, new_brain, new_key_tier, now(), auth.uid())
 on conflict (id) do update set brain = excluded.brain, key_tier = excluded.key_tier,
   updated_at = excluded.updated_at, updated_by = excluded.updated_by;
 perform kas_private.admin_log('ai_changed', null, jsonb_build_object('brain', new_brain, 'key_tier', new_key_tier,
   'from_brain', before_row.brain, 'from_key_tier', before_row.key_tier));
end $$;

revoke all on table kas_private.ai_settings from public, anon, authenticated;
revoke all on function public.kas_ai_config(), public.kas_admin_ai_settings(), public.kas_admin_set_ai(text,text) from public, anon;
grant execute on function public.kas_ai_config(), public.kas_admin_ai_settings(), public.kas_admin_set_ai(text,text) to authenticated;
