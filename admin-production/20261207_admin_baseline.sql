-- Agency VIP: production administration baseline. Apply only to a separately
-- verified Supabase project with public/anonymous signup disabled.
begin;
create schema if not exists av_prod;
revoke all on schema av_prod from public, anon, authenticated;
create table av_prod.accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','reviewer','subscriber_free')),
  active boolean not null default true,
  valid_until timestamptz,
  updated_at timestamptz not null default now(),
  check (role = 'subscriber_free' or valid_until is null),
  check (role <> 'owner' or active)
);
create unique index av_one_owner on av_prod.accounts (role) where role = 'owner';
create table av_prod.audit (
  id bigint generated always as identity primary key,
  recorded_at timestamptz not null default now(),
  actor uuid not null,
  target uuid not null,
  operation text not null,
  new_role text not null,
  new_active boolean not null,
  new_valid_until timestamptz
);
alter table av_prod.accounts enable row level security;
alter table av_prod.audit enable row level security;
revoke all on all tables in schema av_prod from public, anon, authenticated;

create function av_prod.staff_role() returns text
language sql stable security definer set search_path = ''
as $$
  select a.role from av_prod.accounts a
  where a.user_id = auth.uid()
    and a.active and a.role in ('owner','reviewer')
    and coalesce(auth.jwt()->>'aal','') = 'aal2'
    and exists (
      select 1 from auth.sessions s
      where s.id::text = auth.jwt()->>'session_id' and s.user_id = a.user_id
        and (s.not_after is null or s.not_after > now())
    )
    and exists (
      select 1 from auth.mfa_factors m
      where m.user_id = a.user_id and m.factor_type::text = 'totp' and m.status::text = 'verified'
    )
$$;
revoke all on function av_prod.staff_role() from public, anon, authenticated;

create function public.av_admin_access() returns text
language sql stable security definer set search_path = ''
as $$ select av_prod.staff_role() $$;
revoke all on function public.av_admin_access() from public, anon, authenticated;
grant execute on function public.av_admin_access() to authenticated;

create function public.av_admin_accounts() returns table (
  user_id uuid, email text, role text, active boolean, valid_until timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if av_prod.staff_role() is distinct from 'owner' then
    raise exception 'Acesso reservado ao proprietário com verificação em duas etapas' using errcode='42501';
  end if;
  return query
    select u.id, u.email::text, a.role, a.active, a.valid_until
    from auth.users u left join av_prod.accounts a on a.user_id = u.id
    where u.email is not null and u.email_confirmed_at is not null
    order by u.created_at desc, u.id
    limit 100;
end;
$$;
revoke all on function public.av_admin_accounts() from public, anon, authenticated;
grant execute on function public.av_admin_accounts() to authenticated;

create function public.av_admin_set_account(
  target_user uuid, target_role text, target_active boolean, expires_at timestamptz default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
begin
  if av_prod.staff_role() is distinct from 'owner' then
    raise exception 'Acesso reservado ao proprietário com verificação em duas etapas' using errcode='42501';
  end if;
  if target_user is null or target_user = actor_id
    or target_role is null or target_role not in ('reviewer','subscriber_free') or target_active is null
    or (target_role <> 'subscriber_free' and expires_at is not null)
    or (target_active and expires_at is not null and expires_at <= now())
  then raise exception 'Alteração inválida' using errcode='22023'; end if;
  if not exists (select 1 from auth.users u where u.id = target_user and u.email_confirmed_at is not null)
  then raise exception 'A conta precisa ter um e-mail confirmado' using errcode='22023'; end if;
  insert into av_prod.accounts as a (user_id,role,active,valid_until)
    values(target_user,target_role,target_active,expires_at)
    on conflict (user_id) do update
      set role=excluded.role, active=excluded.active, valid_until=excluded.valid_until, updated_at=now()
      where a.role<>'owner';
  if not found then raise exception 'A conta proprietária está protegida' using errcode='42501'; end if;
  insert into av_prod.audit(actor,target,operation,new_role,new_active,new_valid_until)
    values(actor_id,target_user,'access_changed',target_role,target_active,expires_at);
end; $$;
revoke all on function public.av_admin_set_account(uuid,text,boolean,timestamptz) from public, anon, authenticated;
grant execute on function public.av_admin_set_account(uuid,text,boolean,timestamptz) to authenticated;
notify pgrst, 'reload schema';
commit;
