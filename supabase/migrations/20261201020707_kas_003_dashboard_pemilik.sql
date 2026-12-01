-- KAS 003: owner (Super Admin) dashboard backend — owner email bootstrap,
-- session activity log, and admin-only monitoring RPCs.
-- Applied to the hosted KAS project as version 20261201020707.
create table kas_private.platform_owner_emails (
  email text primary key check (email = lower(btrim(email)))
);
alter table kas_private.platform_owner_emails enable row level security;
revoke all on kas_private.platform_owner_emails from public, anon, authenticated;
insert into kas_private.platform_owner_emails values ('tewesemara@gmail.com');

create function kas_private.grant_owner_admin() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email_confirmed_at is not null
     and exists (select 1 from kas_private.platform_owner_emails o where o.email = lower(new.email))
     and exists (select 1 from public.profiles p where p.id = new.id) then
    insert into kas_private.platform_admins(user_id) values (new.id) on conflict do nothing;
  end if;
  return new;
end $$;
revoke execute on function kas_private.grant_owner_admin() from public, anon, authenticated;

create trigger kas_zz_owner_admin
after insert or update of email_confirmed_at on auth.users
for each row execute function kas_private.grant_owner_admin();

insert into kas_private.platform_admins(user_id)
select u.id from auth.users u
join kas_private.platform_owner_emails o on o.email = lower(u.email)
join public.profiles p on p.id = u.id
where u.email_confirmed_at is not null
on conflict do nothing;

create table public.activity_logs (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  event text not null check (event in ('login','logout','open_company','view_report')),
  company_id uuid references public.companies(id) on delete set null,
  detail jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now()
);
create index activity_logs_occurred_idx on public.activity_logs (occurred_at desc);
create index activity_logs_user_idx on public.activity_logs (user_id, occurred_at desc);
create index audit_logs_occurred_idx on public.audit_logs (occurred_at desc);
alter table public.activity_logs enable row level security;
revoke all on public.activity_logs from public, anon, authenticated;

create function kas_private.log_activity(event_name text, target uuid, info jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_allowed'; end if;
  if event_name not in ('login','logout','open_company','view_report') then raise exception 'invalid_event'; end if;
  if target is not null and not kas_private.can_company(target,'read') then target := null; end if;
  if exists (select 1 from public.activity_logs a where a.user_id = me and a.event = event_name
             and a.company_id is not distinct from target and a.occurred_at > now() - interval '1 minute') then
    return;
  end if;
  insert into public.activity_logs(user_id, event, company_id, detail)
  values (me, event_name, target, coalesce(info, '{}'::jsonb) - 'user_id');
end $$;

create function public.kas_log_activity(event_name text, target uuid default null, info jsonb default '{}'::jsonb)
returns void language sql set search_path = '' as $$
  select kas_private.log_activity(event_name, target, info)
$$;

create function public.kas_is_admin() returns boolean
language sql stable set search_path = '' as $$ select kas_private.is_admin() $$;

create function kas_private.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
  return jsonb_build_object(
    'users',            (select count(*) from public.profiles),
    'users_confirmed',  (select count(*) from auth.users u join public.profiles p on p.id = u.id where u.email_confirmed_at is not null),
    'users_business',   (select count(*) from public.profiles where edition = 'business'),
    'users_education',  (select count(*) from public.profiles where edition = 'education'),
    'signups_7d',       (select count(*) from auth.users u join public.profiles p on p.id = u.id where u.created_at > now() - interval '7 days'),
    'active_today',     (select count(distinct x.uid) from (
                            select user_id uid from public.activity_logs where occurred_at > now() - interval '1 day'
                            union all select actor_id from public.audit_logs where occurred_at > now() - interval '1 day') x),
    'active_7d',        (select count(distinct x.uid) from (
                            select user_id uid from public.activity_logs where occurred_at > now() - interval '7 days'
                            union all select actor_id from public.audit_logs where occurred_at > now() - interval '7 days') x),
    'companies',        (select count(*) from public.companies where practice_class is null),
    'practice_companies',(select count(*) from public.companies where practice_class is not null),
    'schools',          (select count(*) from public.schools),
    'classes',          (select count(*) from public.classes),
    'students',         (select count(*) from public.students),
    'journals',         (select count(*) from public.journal_entries),
    'journals_7d',      (select count(*) from public.journal_entries where created_at > now() - interval '7 days')
  );
end $$;

create function kas_private.admin_users()
returns table(user_id uuid, email text, display_name text, edition text, confirmed boolean,
              created_at timestamptz, last_sign_in_at timestamptz, last_activity timestamptz,
              companies bigint, journals bigint, is_admin boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
  return query
  select p.id, u.email::text, p.display_name, p.edition, u.email_confirmed_at is not null,
         u.created_at, u.last_sign_in_at,
         greatest((select max(a.occurred_at) from public.activity_logs a where a.user_id = p.id),
                  (select max(l.occurred_at) from public.audit_logs l where l.actor_id = p.id)),
         (select count(*) from public.company_members m where m.user_id = p.id),
         (select count(*) from public.journal_entries j where j.created_by = p.id),
         exists (select 1 from kas_private.platform_admins pa where pa.user_id = p.id)
  from public.profiles p left join auth.users u on u.id = p.id
  order by u.created_at desc nulls last;
end $$;

create function kas_private.admin_activity(max_rows integer, only_user uuid, since timestamptz)
returns table(occurred_at timestamptz, user_id uuid, email text, display_name text,
              source text, action text, company_name text, details jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
  return query
  select x.occurred_at, x.uid, u.email::text, p.display_name, x.source, x.action, c.name, x.details
  from (
    select l.occurred_at, l.actor_id uid, 'transaksi'::text source, l.action, l.company_id, l.details
    from public.audit_logs l
    where l.occurred_at >= since and (only_user is null or l.actor_id = only_user)
    union all
    select a.occurred_at, a.user_id, 'sesi'::text, a.event, a.company_id, a.detail
    from public.activity_logs a
    where a.occurred_at >= since and (only_user is null or a.user_id = only_user)
  ) x
  left join public.profiles p on p.id = x.uid
  left join auth.users u on u.id = x.uid
  left join public.companies c on c.id = x.company_id
  order by x.occurred_at desc
  limit least(greatest(coalesce(max_rows, 200), 1), 1000);
end $$;

create function kas_private.admin_daily(days integer)
returns table(day date, signups bigint, active_users bigint, journals bigint)
language plpgsql stable security definer set search_path = '' as $$
declare n integer := least(greatest(coalesce(days, 30), 1), 366);
begin
  if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
  return query
  with d as (
    select generate_series((now() at time zone 'Asia/Makassar')::date - (n - 1),
                           (now() at time zone 'Asia/Makassar')::date, interval '1 day')::date as day
  )
  select d.day,
    (select count(*) from auth.users u join public.profiles p on p.id = u.id
      where (u.created_at at time zone 'Asia/Makassar')::date = d.day),
    (select count(distinct x.uid) from (
      select a.user_id uid, a.occurred_at t from public.activity_logs a
      union all select l.actor_id, l.occurred_at from public.audit_logs l) x
      where (x.t at time zone 'Asia/Makassar')::date = d.day),
    (select count(*) from public.journal_entries j where (j.created_at at time zone 'Asia/Makassar')::date = d.day)
  from d order by d.day;
end $$;

create function public.kas_admin_overview() returns jsonb
language sql stable set search_path = '' as $$ select kas_private.admin_overview() $$;
create function public.kas_admin_users()
returns table(user_id uuid, email text, display_name text, edition text, confirmed boolean,
              created_at timestamptz, last_sign_in_at timestamptz, last_activity timestamptz,
              companies bigint, journals bigint, is_admin boolean)
language sql stable set search_path = '' as $$ select * from kas_private.admin_users() $$;
create function public.kas_admin_activity(max_rows integer default 200, only_user uuid default null,
  since timestamptz default now() - interval '30 days')
returns table(occurred_at timestamptz, user_id uuid, email text, display_name text,
              source text, action text, company_name text, details jsonb)
language sql stable set search_path = '' as $$ select * from kas_private.admin_activity(max_rows, only_user, since) $$;
create function public.kas_admin_daily(days integer default 30)
returns table(day date, signups bigint, active_users bigint, journals bigint)
language sql stable set search_path = '' as $$ select * from kas_private.admin_daily(days) $$;

revoke execute on function kas_private.log_activity(text,uuid,jsonb) from public, anon;
revoke execute on function kas_private.admin_overview() from public, anon;
revoke execute on function kas_private.admin_users() from public, anon;
revoke execute on function kas_private.admin_activity(integer,uuid,timestamptz) from public, anon;
revoke execute on function kas_private.admin_daily(integer) from public, anon;
revoke execute on function public.kas_log_activity(text,uuid,jsonb) from public, anon;
revoke execute on function public.kas_is_admin() from public, anon;
revoke execute on function public.kas_admin_overview() from public, anon;
revoke execute on function public.kas_admin_users() from public, anon;
revoke execute on function public.kas_admin_activity(integer,uuid,timestamptz) from public, anon;
revoke execute on function public.kas_admin_daily(integer) from public, anon;

grant execute on function kas_private.log_activity(text,uuid,jsonb) to authenticated;
grant execute on function kas_private.admin_overview() to authenticated;
grant execute on function kas_private.admin_users() to authenticated;
grant execute on function kas_private.admin_activity(integer,uuid,timestamptz) to authenticated;
grant execute on function kas_private.admin_daily(integer) to authenticated;
grant execute on function public.kas_log_activity(text,uuid,jsonb) to authenticated;
grant execute on function public.kas_is_admin() to authenticated;
grant execute on function public.kas_admin_overview() to authenticated;
grant execute on function public.kas_admin_users() to authenticated;
grant execute on function public.kas_admin_activity(integer,uuid,timestamptz) to authenticated;
grant execute on function public.kas_admin_daily(integer) to authenticated;
