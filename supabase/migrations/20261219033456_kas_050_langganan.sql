-- KAS 050: langganan tahap 1 (keputusan Tewe, 19 Des 2026): paket, langganan guru dan sekolah, faktur, dan kode webinar.
-- Menu langganan tersembunyi dari guru dan sekolah sampai owner menampilkannya (permintaan Tewe, 19 Des 2026).
-- Belum memungut uang: pembayaran dicatat owner (Tandai lunas). Semua akun memakai uji coba awal sampai 30 Juni 2027,
-- dan batas paket baru ditampilkan, belum mengunci fitur. Hanya menambah tabel dan fungsi; data lama tidak diubah.

create table public.plans (
  id text primary key check (id in ('gratis','guru_pro','sekolah','kawasan')),
  name text not null,
  price_month bigint, price_year bigint, price_per_student bigint, min_year bigint,
  max_classes integer, max_students integer, ai_credits integer not null, sort integer not null
);
alter table public.plans enable row level security;
revoke all on public.plans from public, anon, authenticated;
grant select on public.plans to anon, authenticated;
create policy plans_read on public.plans for select to anon, authenticated using (true);
insert into public.plans values
  ('gratis','Gratis',0,0,null,null,1,36,10,1),
  ('guru_pro','Guru Pro',49000,450000,null,null,4,150,100,2),
  ('sekolah','Sekolah',null,null,25000,3000000,null,null,300,3),
  ('kawasan','Kawasan',null,null,20000,null,null,null,300,4);

-- Satu baris per guru atau per sekolah. Dibaca dan diubah hanya lewat fungsi di bawah.
create table kas_private.subscriptions (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid unique references public.profiles on delete cascade,
  school_id uuid unique references public.schools on delete cascade,
  plan_id text not null references public.plans,
  status text not null check (status in ('trial','active','pending','expired')),
  source text not null check (source in ('webinar','manual','gateway')),
  starts_on date not null default current_date,
  ends_on date not null,
  seats integer check (seats is null or seats > 0),
  note text check (note is null or length(note) <= 300),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles on delete set null,
  check ((teacher_id is null) <> (school_id is null)),
  check (ends_on >= starts_on)
);

create sequence kas_private.invoice_seq;
create table kas_private.invoices (
  id uuid primary key default gen_random_uuid(),
  number text unique not null,
  teacher_id uuid references public.profiles on delete set null,
  school_id uuid references public.schools on delete set null,
  description text not null check (length(btrim(description)) between 1 and 200),
  amount bigint not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending','paid','void')),
  issued_on date not null default current_date,
  due_on date not null,
  paid_on date,
  method text check (method is null or method in ('transfer','qris','va','ewallet','lainnya')),
  created_by uuid references public.profiles on delete set null,
  check ((teacher_id is null) <> (school_id is null) or status = 'void')
);

create table kas_private.promo_codes (
  code text primary key check (code ~ '^[A-Z0-9-]{4,40}$'),
  days integer not null check (days between 1 and 365),
  max_uses integer not null check (max_uses between 1 and 10000),
  valid_until date not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles on delete set null
);
create table kas_private.promo_redemptions (
  code text not null references kas_private.promo_codes on delete cascade,
  teacher_id uuid not null references public.profiles on delete cascade,
  redeemed_at timestamptz not null default now(),
  primary key (code, teacher_id)
);

-- Saklar tampil: menu langganan untuk guru dan admin sekolah. Bawaan tersembunyi; Admin KAS selalu melihatnya.
create table kas_private.billing_settings (
  id boolean primary key default true check (id),
  visible boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles on delete set null
);
insert into kas_private.billing_settings(id) values (true);

create function public.kas_billing_visible() returns boolean
language sql stable security definer set search_path='' as $$
 select kas_private.is_admin() or coalesce((select visible from kas_private.billing_settings where id), false)
$$;

create function public.kas_admin_billing_settings() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 return (select jsonb_build_object('visible', b.visible, 'updated_at', b.updated_at, 'updated_by_name', p.display_name)
   from kas_private.billing_settings b left join public.profiles p on p.id = b.updated_by where b.id);
end $$;

create function public.kas_admin_set_billing_visible(new_visible boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 update kas_private.billing_settings set visible = coalesce(new_visible, false), updated_at = now(), updated_by = auth.uid() where id;
 perform kas_private.admin_log(case when new_visible then 'billing_shown' else 'billing_hidden' end, null, null);
end $$;

-- Uji coba awal: semua guru dan sekolah memakai fitur penuh sampai tanggal ini.
create function kas_private.early_trial_end() returns date language sql immutable as $$ select date '2027-06-30' $$;

-- Paket guru yang berlaku hari ini: langganan aktif, lalu uji coba awal, lalu Gratis.
create function kas_private.teacher_plan(person uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare s kas_private.subscriptions;
begin
 select * into s from kas_private.subscriptions
  where teacher_id = person and status in ('trial','active') and ends_on >= current_date;
 if found then
  return jsonb_build_object('plan_id', s.plan_id, 'status', s.status, 'source', s.source, 'starts_on', s.starts_on, 'ends_on', s.ends_on, 'early', false);
 end if;
 if current_date <= kas_private.early_trial_end() then
  return jsonb_build_object('plan_id', 'guru_pro', 'status', 'trial', 'source', 'early', 'starts_on', null, 'ends_on', kas_private.early_trial_end(), 'early', true);
 end if;
 return jsonb_build_object('plan_id', 'gratis', 'status', 'active', 'source', null, 'starts_on', null, 'ends_on', null, 'early', false);
end $$;

create function kas_private.school_plan(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare s kas_private.subscriptions;
begin
 select * into s from kas_private.subscriptions
  where school_id = target and status in ('trial','active','pending') and ends_on >= current_date;
 if found then
  return jsonb_build_object('plan_id', s.plan_id, 'status', s.status, 'source', s.source, 'starts_on', s.starts_on, 'ends_on', s.ends_on, 'seats', s.seats, 'early', false);
 end if;
 if current_date <= kas_private.early_trial_end() then
  return jsonb_build_object('plan_id', 'sekolah', 'status', 'trial', 'source', 'early', 'starts_on', null, 'ends_on', kas_private.early_trial_end(), 'seats', null, 'early', true);
 end if;
 return null;
end $$;

create function kas_private.invoice_json(i kas_private.invoices) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id', i.id, 'number', i.number, 'description', i.description, 'amount', i.amount, 'status', i.status,
   'issued_on', i.issued_on, 'due_on', i.due_on, 'paid_on', i.paid_on, 'method', i.method)
$$;

-- Guru: paket, pemakaian (kelas dan murid yang ia ajar), sekolah yang menanggung, riwayat faktur.
create function public.kas_my_subscription() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid := auth.uid(); cover jsonb;
begin
 if me is null then raise exception 'not_allowed'; end if;
 select jsonb_build_object('school_name', s.name, 'ends_on', sub.ends_on) into cover
  from kas_private.subscriptions sub join public.schools s on s.id = sub.school_id
  where sub.status in ('trial','active','pending') and sub.ends_on >= current_date
    and (exists (select 1 from public.school_teachers st where st.school_id = s.id and st.user_id = me and st.status = 'approved')
      or exists (select 1 from public.classes c where c.school_id = s.id and c.teacher_id = me))
  order by sub.ends_on desc limit 1;
 return jsonb_build_object(
  'plan', kas_private.teacher_plan(me),
  'school_cover', cover,
  'classes', (select count(*) from public.classes c where c.teacher_id = me),
  'students', (select count(distinct st.user_id) from public.students st join public.classes c on c.id = st.class_id where c.teacher_id = me),
  'invoices', coalesce((select jsonb_agg(kas_private.invoice_json(i) order by i.issued_on desc) from kas_private.invoices i
     where i.teacher_id = me and i.status <> 'void'), '[]'::jsonb),
  'codes', coalesce((select jsonb_agg(jsonb_build_object('code', r.code, 'redeemed_at', r.redeemed_at) order by r.redeemed_at desc)
     from kas_private.promo_redemptions r where r.teacher_id = me), '[]'::jsonb));
end $$;

-- Admin sekolah (pemilik organisasi sekolah) atau Admin KAS: langganan satu sekolah.
create function public.kas_school_subscription(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid := auth.uid(); school_name text;
begin
 select s.name into school_name from public.schools s join public.organizations o on o.id = s.organization_id
  where s.id = target and (o.owner_id = me or kas_private.is_admin());
 if school_name is null then raise exception 'not_allowed'; end if;
 return jsonb_build_object(
  'school_id', target, 'school_name', school_name,
  'plan', kas_private.school_plan(target),
  'students', (select count(distinct st.user_id) from public.students st join public.classes c on c.id = st.class_id where c.school_id = target),
  'teachers', (select count(distinct c.teacher_id) from public.classes c where c.school_id = target),
  'invoices', coalesce((select jsonb_agg(kas_private.invoice_json(i) order by i.issued_on desc) from kas_private.invoices i
     where i.school_id = target and i.status <> 'void'), '[]'::jsonb));
end $$;

-- Guru memakai kode webinar: Guru Pro selama masa kode, sekali per kode.
create function public.kas_redeem_code(input text) returns date
language plpgsql security definer set search_path='' as $$
declare me uuid := auth.uid(); c kas_private.promo_codes; used integer; base date; new_end date; cur kas_private.subscriptions;
begin
 if me is null or not exists (select 1 from public.profiles p where p.id = me and p.account_role in ('teacher','school_admin')) then
  raise exception 'not_allowed'; end if;
 select * into c from kas_private.promo_codes where code = upper(btrim(coalesce(input, ''))) for update;
 if not found or not c.active or c.valid_until < current_date then raise exception 'code_invalid'; end if;
 if exists (select 1 from kas_private.promo_redemptions r where r.code = c.code and r.teacher_id = me) then raise exception 'code_used'; end if;
 select count(*) into used from kas_private.promo_redemptions r where r.code = c.code;
 if used >= c.max_uses then raise exception 'code_full'; end if;
 select * into cur from kas_private.subscriptions where teacher_id = me;
 -- Langganan berbayar yang masih berlaku tidak diturunkan; masa kode ditambahkan di belakangnya.
 base := case when cur.id is not null and cur.status in ('trial','active') and cur.ends_on >= current_date then cur.ends_on else current_date end;
 new_end := base + c.days;
 insert into kas_private.subscriptions(teacher_id, plan_id, status, source, starts_on, ends_on, updated_by)
 values (me, 'guru_pro', 'trial', 'webinar', current_date, new_end, me)
 on conflict (teacher_id) do update set
   plan_id = case when kas_private.subscriptions.status = 'active' and kas_private.subscriptions.ends_on >= current_date
                  then kas_private.subscriptions.plan_id else 'guru_pro' end,
   status = case when kas_private.subscriptions.status = 'active' and kas_private.subscriptions.ends_on >= current_date
                 then 'active' else 'trial' end,
   source = case when kas_private.subscriptions.status = 'active' and kas_private.subscriptions.ends_on >= current_date
                 then kas_private.subscriptions.source else 'webinar' end,
   starts_on = least(kas_private.subscriptions.starts_on, current_date),
   ends_on = new_end, updated_at = now(), updated_by = me;
 insert into kas_private.promo_redemptions(code, teacher_id) values (c.code, me);
 return new_end;
end $$;

-- ===== Konsol Owner: Langganan & tagihan =====
create function public.kas_admin_subscriptions() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 return jsonb_build_object(
  'subscriptions', coalesce((select jsonb_agg(jsonb_build_object(
      'id', s.id, 'kind', case when s.teacher_id is null then 'school' else 'teacher' end,
      'target', coalesce(s.teacher_id, s.school_id), 'name', coalesce(p.display_name, sc.name),
      'plan_id', s.plan_id, 'status', s.status, 'source', s.source, 'starts_on', s.starts_on, 'ends_on', s.ends_on,
      'seats', s.seats, 'note', s.note) order by s.ends_on)
    from kas_private.subscriptions s left join public.profiles p on p.id = s.teacher_id left join public.schools sc on sc.id = s.school_id), '[]'::jsonb),
  'invoices', coalesce((select jsonb_agg(kas_private.invoice_json(i) || jsonb_build_object(
      'kind', case when i.teacher_id is null then 'school' else 'teacher' end, 'name', coalesce(p.display_name, sc.name)) order by i.issued_on desc, i.number desc)
    from kas_private.invoices i left join public.profiles p on p.id = i.teacher_id left join public.schools sc on sc.id = i.school_id), '[]'::jsonb),
  'codes', coalesce((select jsonb_agg(jsonb_build_object('code', c.code, 'days', c.days, 'max_uses', c.max_uses, 'valid_until', c.valid_until,
      'active', c.active, 'used', (select count(*) from kas_private.promo_redemptions r where r.code = c.code)) order by c.created_at desc)
    from kas_private.promo_codes c), '[]'::jsonb),
  'schools', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name) from public.schools s), '[]'::jsonb),
  'teachers', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.display_name) order by p.display_name)
    from public.profiles p where p.account_role in ('teacher','school_admin')), '[]'::jsonb),
  'early_trial_end', kas_private.early_trial_end());
end $$;

create function public.kas_admin_set_subscription(kind text, target uuid, new_plan text, new_status text, new_ends date,
  new_seats integer default null, new_note text default null) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 if kind not in ('teacher','school') or target is null or new_ends is null
    or new_status not in ('trial','active','pending','expired')
    or not exists (select 1 from public.plans where id = new_plan)
    or (kind = 'teacher' and new_plan not in ('gratis','guru_pro'))
    or (kind = 'school' and new_plan not in ('sekolah','kawasan'))
    or (kind = 'teacher' and not exists (select 1 from public.profiles where id = target))
    or (kind = 'school' and not exists (select 1 from public.schools where id = target)) then
  raise exception 'invalid_input'; end if;
 if kind = 'teacher' then
  insert into kas_private.subscriptions(teacher_id, plan_id, status, source, starts_on, ends_on, seats, note, updated_by)
  values (target, new_plan, new_status, 'manual', least(current_date, new_ends), new_ends, null, nullif(btrim(new_note), ''), auth.uid())
  on conflict (teacher_id) do update set plan_id = excluded.plan_id, status = excluded.status, source = 'manual',
    starts_on = least(kas_private.subscriptions.starts_on, excluded.ends_on), ends_on = excluded.ends_on, note = excluded.note,
    updated_at = now(), updated_by = excluded.updated_by;
 else
  insert into kas_private.subscriptions(school_id, plan_id, status, source, starts_on, ends_on, seats, note, updated_by)
  values (target, new_plan, new_status, 'manual', least(current_date, new_ends), new_ends, new_seats, nullif(btrim(new_note), ''), auth.uid())
  on conflict (school_id) do update set plan_id = excluded.plan_id, status = excluded.status, source = 'manual',
    starts_on = least(kas_private.subscriptions.starts_on, excluded.ends_on), ends_on = excluded.ends_on, seats = excluded.seats,
    note = excluded.note, updated_at = now(), updated_by = excluded.updated_by;
 end if;
 perform kas_private.admin_log('subscription_set', target, jsonb_build_object('kind', kind, 'plan', new_plan, 'status', new_status,
   'ends_on', new_ends, 'seats', new_seats));
end $$;

create function public.kas_admin_create_invoice(kind text, target uuid, new_description text, new_amount bigint, new_due date) returns text
language plpgsql security definer set search_path='' as $$
declare num text;
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 if kind not in ('teacher','school') or target is null or new_amount is null or new_amount <= 0 or new_due is null
    or length(btrim(coalesce(new_description, ''))) not between 1 and 200
    or (kind = 'teacher' and not exists (select 1 from public.profiles where id = target))
    or (kind = 'school' and not exists (select 1 from public.schools where id = target)) then
  raise exception 'invalid_input'; end if;
 num := 'KAS-' || to_char(current_date, 'YYYY') || '-' || lpad(nextval('kas_private.invoice_seq')::text, 4, '0');
 insert into kas_private.invoices(number, teacher_id, school_id, description, amount, due_on, created_by)
 values (num, case when kind = 'teacher' then target end, case when kind = 'school' then target end, btrim(new_description), new_amount, new_due, auth.uid());
 perform kas_private.admin_log('invoice_created', target, jsonb_build_object('number', num, 'amount', new_amount));
 return num;
end $$;

create function public.kas_admin_set_invoice(invoice uuid, new_status text, new_method text default null) returns void
language plpgsql security definer set search_path='' as $$
declare num text;
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 if new_status not in ('pending','paid','void')
    or (new_method is not null and new_method not in ('transfer','qris','va','ewallet','lainnya')) then raise exception 'invalid_input'; end if;
 update kas_private.invoices set status = new_status,
   paid_on = case when new_status = 'paid' then coalesce(paid_on, current_date) end,
   method = case when new_status = 'paid' then coalesce(new_method, method, 'transfer') else method end
 where id = invoice returning number into num;
 if num is null then raise exception 'invalid_input'; end if;
 perform kas_private.admin_log('invoice_' || new_status, invoice, jsonb_build_object('number', num, 'method', new_method));
end $$;

create function public.kas_admin_create_code(new_code text, new_days integer, new_max integer, new_until date) returns void
language plpgsql security definer set search_path='' as $$
declare c text := upper(btrim(coalesce(new_code, '')));
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 if c !~ '^[A-Z0-9-]{4,40}$' or new_days not between 1 and 365 or new_max not between 1 and 10000 or new_until is null then
  raise exception 'invalid_input'; end if;
 if exists (select 1 from kas_private.promo_codes where code = c) then raise exception 'code_exists'; end if;
 insert into kas_private.promo_codes(code, days, max_uses, valid_until, created_by) values (c, new_days, new_max, new_until, auth.uid());
 perform kas_private.admin_log('code_created', null, jsonb_build_object('code', c, 'days', new_days, 'max_uses', new_max, 'valid_until', new_until));
end $$;

create function public.kas_admin_set_code_active(target text, new_active boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
 update kas_private.promo_codes set active = coalesce(new_active, false) where code = target;
 if not found then raise exception 'invalid_input'; end if;
 perform kas_private.admin_log(case when new_active then 'code_enabled' else 'code_disabled' end, null, jsonb_build_object('code', target));
end $$;

do $$
declare f regprocedure;
begin
 foreach f in array array[
   'kas_private.teacher_plan(uuid)','kas_private.school_plan(uuid)','kas_private.invoice_json(kas_private.invoices)',
   'public.kas_my_subscription()','public.kas_school_subscription(uuid)','public.kas_redeem_code(text)',
   'public.kas_billing_visible()','public.kas_admin_billing_settings()','public.kas_admin_set_billing_visible(boolean)',
   'public.kas_admin_subscriptions()','public.kas_admin_set_subscription(text,uuid,text,text,date,integer,text)',
   'public.kas_admin_create_invoice(text,uuid,text,bigint,date)','public.kas_admin_set_invoice(uuid,text,text)',
   'public.kas_admin_create_code(text,integer,integer,date)','public.kas_admin_set_code_active(text,boolean)']::regprocedure[]
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
 foreach f in array array[
   'public.kas_my_subscription()','public.kas_school_subscription(uuid)','public.kas_redeem_code(text)',
   'public.kas_billing_visible()','public.kas_admin_billing_settings()','public.kas_admin_set_billing_visible(boolean)',
   'public.kas_admin_subscriptions()','public.kas_admin_set_subscription(text,uuid,text,text,date,integer,text)',
   'public.kas_admin_create_invoice(text,uuid,text,bigint,date)','public.kas_admin_set_invoice(uuid,text,text)',
   'public.kas_admin_create_code(text,integer,integer,date)','public.kas_admin_set_code_active(text,boolean)']::regprocedure[]
 loop
   execute format('grant execute on function %s to authenticated', f);
 end loop;
end $$;
