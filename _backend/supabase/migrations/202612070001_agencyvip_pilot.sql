-- Agency VIP / fase de homologação, somente material fictício.
-- Aplicar como postgres em projeto separado; não aplicar na vitrine estática.
begin;

create schema av_internal;
revoke all on schema av_internal from public, anon, authenticated;

create table public.av_accounts (
 user_id uuid primary key references auth.users(id) on delete cascade,
 role text not null check (role in ('subscriber','advertiser')),
 created_at timestamptz not null default now()
);
create table av_internal.review_admins (
 user_id uuid primary key references auth.users(id) on delete cascade
);
create table av_internal.subscriber_grants (
 user_id uuid primary key references public.av_accounts(user_id) on delete cascade,
 valid_until timestamptz not null
);
create table public.av_verifications (
 advertiser_id uuid primary key references public.av_accounts(user_id) on delete restrict,
 submitted_at timestamptz,
 created_at timestamptz not null default now()
);
create table public.av_verification_items (
 advertiser_id uuid not null references public.av_verifications(advertiser_id) on delete restrict,
 kind text not null check (kind in ('photo','document','video')),
 object_key text not null unique,
 state text not null check (state in ('staged','pending','approved','rejected')),
 reason text check (reason is null or char_length(reason) between 1 and 300),
 updated_at timestamptz not null default now(),
 primary key (advertiser_id,kind)
);
create index av_verification_queue_idx on public.av_verification_items(updated_at)
 where state='pending';
create table av_internal.review_events (
 id bigint generated always as identity primary key,
 advertiser_id uuid not null,
 reviewer_id uuid not null,
 kind text not null,
 decision text not null check (decision in ('approved','rejected')),
 decided_at timestamptz not null default now()
);
-- A retirada física usa a API de Storage, não DELETE na tabela storage.objects.
create table av_internal.verify_purge_queue (
 object_key text primary key,
 eligible_at timestamptz not null default now()
);

alter table public.av_accounts enable row level security;
alter table public.av_verifications enable row level security;
alter table public.av_verification_items enable row level security;
revoke all on public.av_accounts, public.av_verifications, public.av_verification_items from public, anon, authenticated;
grant select on public.av_accounts, public.av_verifications, public.av_verification_items to authenticated;

-- Usuários não se atribuem cargos. Admin é uma lista separada e exige sessão MFA (aal2).
create function public.av_is_review_admin() returns boolean
 language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt()->>'aal'='aal2',false)
    and exists(select 1 from av_internal.review_admins where user_id=(select auth.uid()));
$$;
create function public.av_has_subscriber_access() returns boolean
 language sql stable security definer set search_path = '' as $$
  select exists(
   select 1 from public.av_accounts a join av_internal.subscriber_grants g using(user_id)
    where a.user_id=(select auth.uid()) and a.role='subscriber' and g.valid_until>now()
  );
$$;
create policy av_account_self on public.av_accounts for select to authenticated
 using (user_id=(select auth.uid()));
create policy av_case_read on public.av_verifications for select to authenticated
 using (advertiser_id=(select auth.uid()) or (submitted_at is not null and (select public.av_is_review_admin())));
create policy av_item_read on public.av_verification_items for select to authenticated
 using (advertiser_id=(select auth.uid()) or (state<>'staged' and (select public.av_is_review_admin())));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('agencyvip-verificacao','agencyvip-verificacao',false,20971520,array['image/jpeg','video/mp4','video/webm']);

create function public.av_can_upload_verification_object(p_key text) returns boolean
 language sql stable security definer set search_path = '' as $$
 select exists (
  select 1 from public.av_verification_items i join public.av_accounts a on a.user_id=i.advertiser_id
   where i.object_key=p_key and i.state='staged' and i.advertiser_id=(select auth.uid()) and a.role='advertiser'
 );
$$;
create function public.av_can_read_verification_object(p_key text) returns boolean
 language sql stable security definer set search_path = '' as $$
 select (select public.av_is_review_admin()) and exists (
  select 1 from public.av_verification_items i where i.object_key=p_key and i.state='pending'
 );
$$;
-- As políticas restritivas evitam que políticas amplas, existentes em outros buckets,
-- abram este bucket. Nenhum cliente acessa diretamente o original, nem o admin:
-- a função de leitura roda no servidor após conferir a permissão do admin. Acesso anônimo aqui é negado até se outra política for permissiva.
create policy av_verify_upload on storage.objects for insert to authenticated
 with check (bucket_id='agencyvip-verificacao' and public.av_can_upload_verification_object(name));
create policy av_verify_upload_boundary on storage.objects as restrictive for insert to authenticated
 with check (bucket_id<>'agencyvip-verificacao' or public.av_can_upload_verification_object(name));
create policy av_verify_read_boundary on storage.objects as restrictive for select to authenticated
 using (bucket_id<>'agencyvip-verificacao');
create policy av_verify_no_update on storage.objects as restrictive for update to authenticated, anon
 using (bucket_id<>'agencyvip-verificacao') with check (bucket_id<>'agencyvip-verificacao');
create policy av_verify_no_delete on storage.objects as restrictive for delete to authenticated, anon
 using (bucket_id<>'agencyvip-verificacao');
create policy av_verify_anon_boundary on storage.objects as restrictive for all to anon
 using (bucket_id<>'agencyvip-verificacao') with check (bucket_id<>'agencyvip-verificacao');

-- Reserva um caminho por tipo de captura para o próprio anunciante.
-- Retorna o mesmo caminho enquanto o item não tiver sido enviado; não permite sobrescrever.
create function public.av_prepare_capture(p_kind text,p_mime text) returns text
 language plpgsql security definer set search_path = '' as $$
 declare
  who uuid := auth.uid();
  ext text;
  old public.av_verification_items%rowtype;
  key text;
 begin
  if not exists(select 1 from public.av_accounts where user_id=who and role='advertiser') then
   raise exception using errcode='42501',message='Conta de anunciante necessária';
  end if;
  ext:=case
   when p_kind in ('photo','document') and p_mime='image/jpeg' then 'jpg'
   when p_kind='video' and p_mime='video/mp4' then 'mp4'
   when p_kind='video' and p_mime='video/webm' then 'webm'
   else null end;
  if ext is null then raise exception using errcode='22023',message='Formato incompatível com o item'; end if;
  insert into public.av_verifications(advertiser_id) values(who) on conflict do nothing;
  perform 1 from public.av_verifications where advertiser_id=who for update;
  select * into old from public.av_verification_items where advertiser_id=who and kind=p_kind;
  if found then
   if old.state in ('pending','approved') then
    raise exception using errcode='55000',message='O item não está aberto para captura';
   end if;
   if old.state='staged' then
    if right(old.object_key,length(ext)+1)<>'.'||ext then
     raise exception using errcode='22023',message='Use o formato reservado para este item';
    end if;
    return old.object_key;
   end if;
  end if;
  key:=who::text||'/'||p_kind||'/'||gen_random_uuid()::text||'.'||ext;
  insert into public.av_verification_items(advertiser_id,kind,object_key,state)
   values(who,p_kind,key,'staged')
   on conflict(advertiser_id,kind) do update set object_key=excluded.object_key,state='staged',reason=null,updated_at=now();
  return key;
 end;
$$;

-- Primeiro envio: os três itens gravados. Reenvios: um item de cada vez.
create function public.av_submit_captures(p_kind text default null) returns void
 language plpgsql security definer set search_path = '' as $$
 declare
  who uuid := auth.uid();
  previous timestamptz;
  updated integer;
 begin
  if not exists(select 1 from public.av_accounts where user_id=who and role='advertiser') then
   raise exception using errcode='42501',message='Conta de anunciante necessária';
  end if;
  select submitted_at into previous from public.av_verifications where advertiser_id=who for update;
  if not found then raise exception using errcode='55000',message='Nenhuma captura reservada'; end if;
  if (previous is null and p_kind is not null) or
     (previous is not null and (p_kind is null or p_kind not in ('photo','document','video'))) then
   raise exception using errcode='22023',message='Use os três itens no primeiro envio e um item por reenvio';
  end if;
  update public.av_verification_items i set state='pending',updated_at=now()
   where i.advertiser_id=who and i.state='staged' and (p_kind is null or i.kind=p_kind)
    and exists(select 1 from storage.objects o where o.bucket_id='agencyvip-verificacao' and o.name=i.object_key);
  get diagnostics updated=row_count;
  if updated<>(case when previous is null then 3 else 1 end) then
   raise exception using errcode='55000',message='Finalize o envio das capturas antes de solicitar avaliação';
  end if;
  if previous is null then update public.av_verifications set submitted_at=now() where advertiser_id=who; end if;
 end;
$$;

create function public.av_decide_capture(p_advertiser uuid,p_kind text,p_object_key text,p_approve boolean,p_reason text default null)
 returns void language plpgsql security definer set search_path = '' as $$
 declare
  why text;
  decided text;
  key text;
 begin
  if not public.av_is_review_admin() then
   raise exception using errcode='42501',message='Admin de verificação com MFA necessário';
  end if;
  if p_approve is null then raise exception using errcode='22023',message='Informe a decisão'; end if;
  why:=case when p_approve then null else nullif(btrim(p_reason),'') end;
  if not p_approve and (why is null or length(why)>300) then
   raise exception using errcode='22023',message='Informe um motivo de até 300 caracteres';
  end if;
  decided:=case when p_approve then 'approved' else 'rejected' end;
  perform 1 from public.av_verifications where advertiser_id=p_advertiser for update;
  update public.av_verification_items set state=decided,reason=why,updated_at=now()
   where advertiser_id=p_advertiser and kind=p_kind and state='pending' and object_key=p_object_key returning object_key into key;
  if not found then raise exception using errcode='55000',message='O item mudou ou não está pendente'; end if;
  insert into av_internal.review_events(advertiser_id,reviewer_id,kind,decision)
   values(p_advertiser,auth.uid(),p_kind,decided);
  -- O acesso ao objeto é revogado na decisão. O job posterior apaga o objeto físico.
  insert into av_internal.verify_purge_queue(object_key) values(key) on conflict do nothing;
 end;
$$;

-- Resultado confiável para roteamento; não substitui as regras do banco.
create function public.av_session_access() returns jsonb
 language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
   'role',(select role from public.av_accounts where user_id=(select auth.uid())),
   'reviewAdmin',public.av_is_review_admin(),
   'subscriber',public.av_has_subscriber_access(),
   'advertiserApproved',(select count(*)=3 from public.av_verification_items
      where advertiser_id=(select auth.uid()) and state='approved')
  );
$$;

revoke execute on function public.av_session_access(), public.av_is_review_admin(),public.av_has_subscriber_access(),
 public.av_can_upload_verification_object(text),public.av_can_read_verification_object(text),
 public.av_prepare_capture(text,text),public.av_submit_captures(text),
 public.av_decide_capture(uuid,text,text,boolean,text) from public, anon, authenticated;
grant execute on function public.av_session_access(), public.av_is_review_admin(),public.av_has_subscriber_access(),
 public.av_can_upload_verification_object(text),public.av_can_read_verification_object(text),
 public.av_prepare_capture(text,text),public.av_submit_captures(text),
 public.av_decide_capture(uuid,text,text,boolean,text) to authenticated;

commit;
