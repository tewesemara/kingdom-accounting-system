-- KAS 005: user management from the owner console — edit profile, block/unblock sign-in,
-- delete accounts without accounting data. Admin KAS manages regular users only;
-- only a Super Admin manages admin accounts, and nobody can act on themselves or the owner email.

alter table public.activity_logs drop constraint activity_logs_event_check;
alter table public.activity_logs add constraint activity_logs_event_check
  check (event in ('login','logout','open_company','view_report','admin_action'));

create function kas_private.admin_can_manage(target uuid) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare caller_level text := kas_private.admin_level(); target_level text;
begin
 if caller_level is null or target is null or target = auth.uid() then return false; end if;
 if exists (select 1 from auth.users u join kas_private.platform_owner_emails o on o.email = lower(u.email) where u.id = target) then
   return false;
 end if;
 select level into target_level from kas_private.platform_admins where user_id = target;
 return target_level is null or caller_level = 'super_admin';
end $$;

create function kas_private.admin_log(action text, target uuid, info jsonb) returns void
language sql security definer set search_path='' as $$
 insert into public.activity_logs(user_id, event, detail)
 values (auth.uid(), 'admin_action', jsonb_build_object('action', action, 'target', target) || coalesce(info, '{}'::jsonb))
$$;

create function kas_private.admin_update_user(target uuid, new_name text, new_edition text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.admin_can_manage(target) then raise exception 'not_allowed'; end if;
 if new_edition not in ('business','education') or length(btrim(coalesce(new_name,''))) not between 1 and 120 then
   raise exception 'invalid_input';
 end if;
 update public.profiles set display_name = btrim(new_name), edition = new_edition where id = target;
 if not found then raise exception 'user_not_found'; end if;
 perform kas_private.admin_log('user_updated', target, jsonb_build_object('edition', new_edition));
end $$;

create function kas_private.admin_block_user(target uuid, blocked boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.admin_can_manage(target) then raise exception 'not_allowed'; end if;
 update auth.users set banned_until = case when blocked then timestamptz '2999-12-31 00:00:00+00' else null end where id = target;
 if not found then raise exception 'user_not_found'; end if;
 perform kas_private.admin_log(case when blocked then 'user_blocked' else 'user_unblocked' end, target, null);
end $$;

create function kas_private.admin_delete_user(target uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.admin_can_manage(target) then raise exception 'not_allowed'; end if;
 if exists (select 1 from public.organizations where owner_id = target)
    or exists (select 1 from public.company_members where user_id = target)
    or exists (select 1 from public.journal_entries where created_by = target)
    or exists (select 1 from public.audit_logs where actor_id = target)
    or exists (select 1 from public.classes where teacher_id = target)
    or exists (select 1 from public.students where user_id = target) then
   raise exception 'user_has_data';
 end if;
 perform kas_private.admin_log('user_deleted', target,
   jsonb_build_object('email', (select email from auth.users where id = target)));
 delete from auth.users where id = target;
 if not found then raise exception 'user_not_found'; end if;
end $$;

drop function public.kas_admin_users();
drop function kas_private.admin_users();
create function kas_private.admin_users()
returns table(user_id uuid, email text, display_name text, edition text, confirmed boolean,
              created_at timestamptz, last_sign_in_at timestamptz, last_activity timestamptz,
              companies bigint, journals bigint, is_admin boolean, admin_level text, roles text[],
              blocked boolean, manageable boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not kas_private.is_admin() then raise exception 'not_allowed'; end if;
  return query
  select p.id, u.email::text, p.display_name, p.edition, u.email_confirmed_at is not null,
         u.created_at, u.last_sign_in_at,
         greatest((select max(a.occurred_at) from public.activity_logs a where a.user_id = p.id and a.event <> 'admin_action'),
                  (select max(l.occurred_at) from public.audit_logs l where l.actor_id = p.id)),
         (select count(*) from public.company_members m where m.user_id = p.id),
         (select count(*) from public.journal_entries j where j.created_by = p.id),
         pa.user_id is not null, pa.level,
         coalesce((select array_agg(distinct m.role_id order by m.role_id) from public.company_members m where m.user_id = p.id), '{}'),
         coalesce(u.banned_until > now(), false),
         kas_private.admin_can_manage(p.id)
  from public.profiles p left join auth.users u on u.id = p.id
  left join kas_private.platform_admins pa on pa.user_id = p.id
  order by u.created_at desc nulls last;
end $$;

create function public.kas_admin_users()
returns table(user_id uuid, email text, display_name text, edition text, confirmed boolean,
              created_at timestamptz, last_sign_in_at timestamptz, last_activity timestamptz,
              companies bigint, journals bigint, is_admin boolean, admin_level text, roles text[],
              blocked boolean, manageable boolean)
language sql stable set search_path = '' as $$ select * from kas_private.admin_users() $$;
create function public.kas_admin_update_user(target uuid, new_name text, new_edition text)
returns void language sql set search_path = '' as $$ select kas_private.admin_update_user(target, new_name, new_edition) $$;
create function public.kas_admin_block_user(target uuid, blocked boolean)
returns void language sql set search_path = '' as $$ select kas_private.admin_block_user(target, blocked) $$;
create function public.kas_admin_delete_user(target uuid)
returns void language sql set search_path = '' as $$ select kas_private.admin_delete_user(target) $$;

do $$
declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_catalog.pg_proc p
   where (p.pronamespace='kas_private'::regnamespace and p.proname in ('admin_can_manage','admin_log','admin_update_user',
          'admin_block_user','admin_delete_user','admin_users'))
      or (p.pronamespace='public'::regnamespace and p.proname in ('kas_admin_users','kas_admin_update_user',
          'kas_admin_block_user','kas_admin_delete_user'))
 loop
   execute format('revoke all on function %s from public, anon, authenticated', f);
 end loop;
end $$;
grant execute on function kas_private.admin_can_manage(uuid), kas_private.admin_update_user(uuid,text,text),
  kas_private.admin_block_user(uuid,boolean), kas_private.admin_delete_user(uuid), kas_private.admin_users() to authenticated;
grant execute on function public.kas_admin_users(), public.kas_admin_update_user(uuid,text,text),
  public.kas_admin_block_user(uuid,boolean), public.kas_admin_delete_user(uuid) to authenticated;
