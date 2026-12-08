-- Apply only after 20261207_settings.sql, in an isolated project first.
begin;
create table av_prod.payment_buyers (
  user_id uuid not null references auth.users(id) on delete cascade,
  audience text not null check (audience in ('subscriber','advertiser')),
  eligible boolean not null default false,
  primary key (user_id,audience)
);
create table av_prod.payment_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  audience text not null,
  sku text not null,
  request_id uuid not null,
  cents integer not null check (cents between 1 and 10000000),
  duration_hours integer not null check (duration_hours between 1 and 8760),
  benefit text not null check (benefit in ('subscriber','ad','highlight')),
  created_at timestamptz not null default now(),
  status text not null default 'creating' check (status in
     ('creating','review','pending','paid','expired','failed','refunded')),
  provider_id bigint unique,
  pix_copy text,
  expires_at timestamptz,
  starts_at timestamptz,
  ends_at timestamptz,
  foreign key(user_id,audience) references av_prod.payment_buyers(user_id,audience) on delete restrict,
  unique(user_id,request_id)
);
create unique index payment_one_open_per_audience
  on av_prod.payment_orders(user_id,audience) where status in ('creating','review','pending');
alter table av_prod.payment_buyers enable row level security;
alter table av_prod.payment_orders enable row level security;
revoke all on av_prod.payment_buyers,av_prod.payment_orders from public,anon,authenticated;

create function public.av_payment_reserve(p_user uuid,p_sku text,p_request uuid,p_days integer,p_expected integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  conf jsonb; audience_key text; benefit_key text; price_key text; hrs integer;
  total integer; order_row av_prod.payment_orders; canonical text:=p_sku;
begin
  if p_sku='ad_flex' then
    if p_days is null or p_days not between 1 and 365 then raise exception 'plan_invalid'; end if;
    price_key:=case when p_days<3 then 'flex_1_2' when p_days<7 then 'flex_3_6'
       when p_days<15 then 'flex_7_14' when p_days<30 then 'flex_15_29' else 'flex_30' end;
    canonical:=p_sku||':'||p_days; hrs:=p_days*24;
    audience_key:='advertiser'; benefit_key:='ad';
  else
    if p_days is not null then raise exception 'plan_invalid'; end if;
    price_key:=p_sku;
    case p_sku
      when 'sub_month' then hrs:=720;
      when 'sub_15' then hrs:=360;
      when 'ad_1' then hrs:=24;
      when 'ad_3' then hrs:=72;
      when 'ad_15' then hrs:=360;
      when 'ad_30' then hrs:=720;
      when 'top_3h' then hrs:=3;
      when 'top_12h' then hrs:=12;
      else raise exception 'plan_invalid';
    end case;
    audience_key:=case when p_sku in ('sub_month','sub_15') then 'subscriber' else 'advertiser' end;
    benefit_key:=case when audience_key='subscriber' then 'subscriber'
                      when p_sku in ('top_3h','top_12h') then 'highlight' else 'ad' end;
  end if;
  perform 1 from av_prod.payment_buyers b
    where b.user_id=p_user and b.audience=audience_key and b.eligible for update;
  if not found then raise exception 'not_eligible'; end if;
  select * into order_row from av_prod.payment_orders where user_id=p_user and request_id=p_request;
  if found then
    if order_row.sku<>canonical or order_row.cents is distinct from p_expected then raise exception 'request_conflict'; end if;
    return jsonb_build_object('fresh',false,'id',order_row.id);
  end if;
  if exists(select 1 from av_prod.payment_orders where user_id=p_user and audience=audience_key
       and status in ('creating','review','pending')) then raise exception 'open_order'; end if;
  select data into strict conf from av_prod.settings where singleton;
  total:=(conf->>price_key)::integer * case when p_sku='ad_flex' then p_days else 1 end;
  if total is distinct from p_expected then raise exception 'price_changed'; end if;
  insert into av_prod.payment_orders(user_id,audience,sku,request_id,cents,duration_hours,benefit)
   values(p_user,audience_key,canonical,p_request,total,hrs,benefit_key) returning * into order_row;
  return jsonb_build_object('fresh',true,'id',order_row.id,'cents',total,'benefit',benefit_key);
end $$;

create function public.av_payment_read(p_user uuid,p_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',id,'sku',sku,'cents',cents,
    'status',status,'expires_at',expires_at,'ends_at',ends_at,
    'pix_copy',case when status='pending' and expires_at>now() then pix_copy end)
  from av_prod.payment_orders where id=p_id and user_id=p_user
$$;

create function public.av_payment_bind(p_id uuid,p_transaction bigint,p_copy text,p_expires timestamptz)
returns void language plpgsql security definer set search_path='' as $$
begin
  update av_prod.payment_orders set status='pending',provider_id=p_transaction,pix_copy=p_copy,expires_at=p_expires
   where id=p_id and status in ('creating','review') and provider_id is null
     and p_transaction>0 and length(p_copy) between 20 and 2048 and p_expires>created_at;
  if not found then raise exception 'bind_conflict'; end if;
end $$;

create function public.av_payment_review(p_id uuid) returns void
language sql security definer set search_path='' as $$
 update av_prod.payment_orders set status='review' where id=p_id and status='creating'
$$;

create function public.av_payment_known(p_transaction bigint) returns uuid
language sql stable security definer set search_path='' as $$
 select id from av_prod.payment_orders where provider_id=p_transaction
$$;

create function public.av_payment_reconcile(p_id uuid,p_transaction bigint,p_cents integer,p_state text)
returns text language plpgsql security definer set search_path='' as $$
declare o av_prod.payment_orders; start_at timestamptz;
begin
  select * into strict o from av_prod.payment_orders where id=p_id;
  perform 1 from av_prod.payment_buyers where user_id=o.user_id and audience=o.audience for update;
  select * into strict o from av_prod.payment_orders where id=p_id for update;
  if o.provider_id is distinct from p_transaction or o.cents is distinct from p_cents then
    raise exception 'reconciliation_mismatch';
  end if;
  if o.status=p_state or o.status='refunded' then return o.status; end if;
  if p_state='refunded' and o.status in ('pending','paid','expired','failed') then
    update av_prod.payment_orders set status='refunded',pix_copy=null where id=p_id;
  elsif p_state='paid' and o.status in ('pending','expired','failed') then
    -- Snapshot per order; access checks still require current account eligibility.
    select greatest(now(),coalesce(max(ends_at),now())) into start_at
      from av_prod.payment_orders where user_id=o.user_id and benefit=o.benefit and status='paid';
    update av_prod.payment_orders set status='paid',starts_at=start_at,
      ends_at=start_at+make_interval(hours=>o.duration_hours),pix_copy=null where id=p_id;
  elsif p_state in ('expired','failed') and o.status='pending' then
    update av_prod.payment_orders set status=p_state,pix_copy=null where id=p_id;
  end if;
  return (select status from av_prod.payment_orders where id=p_id);
end $$;

create function public.av_payment_benefits(p_user uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(benefit,until_time),'{}'::jsonb) from (
    select o.benefit,max(o.ends_at) as until_time
      from av_prod.payment_orders o join av_prod.payment_buyers b using(user_id,audience)
      where o.user_id=p_user and b.eligible and o.status='paid'
        and o.starts_at<=now() and o.ends_at>now()
      group by o.benefit
  ) q
$$;
create function public.av_admin_payment_orders(p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if av_prod.staff_role() is distinct from 'owner' then raise exception 'admin_required' using errcode='42501'; end if;
  select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc),'[]'::jsonb) into result
  from (select id,user_id,audience,sku,cents,status,provider_id,created_at,expires_at
        from av_prod.payment_orders order by created_at desc limit greatest(1,least(100,p_limit))) q;
  return result;
end $$;
revoke execute on function public.av_admin_payment_orders(integer) from public,anon,authenticated;
grant execute on function public.av_admin_payment_orders(integer) to authenticated;
revoke execute on function public.av_payment_reserve(uuid,text,uuid,integer,integer),public.av_payment_read(uuid,uuid),
 public.av_payment_bind(uuid,bigint,text,timestamptz),public.av_payment_review(uuid),
 public.av_payment_known(bigint),public.av_payment_reconcile(uuid,bigint,integer,text),
 public.av_payment_benefits(uuid) from public,anon,authenticated;
grant execute on function public.av_payment_reserve(uuid,text,uuid,integer,integer),public.av_payment_read(uuid,uuid),
 public.av_payment_bind(uuid,bigint,text,timestamptz),public.av_payment_review(uuid),
 public.av_payment_known(bigint),public.av_payment_reconcile(uuid,bigint,integer,text),
 public.av_payment_benefits(uuid) to service_role;
commit;
