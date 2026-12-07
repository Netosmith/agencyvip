-- Agency VIP: retenção do ambiente de teste. Não habilitar em produção.
begin;

alter table av_internal.verify_purge_queue
 add column cause text not null default 'decision' check (cause in ('decision','abandoned')),
 add column lease_until timestamptz,
 add column last_claimed_at timestamptz;

create index av_purge_ready_idx on av_internal.verify_purge_queue(last_claimed_at, eligible_at);

-- eligible_at já marca a data da decisão no piloto. Para abandono, marca
-- o momento em que o envio expirou. A exclusão física usa a API de Storage.
create function public.av_retention_claim(p_limit integer default 20)
 returns table (object_key text)
 language plpgsql security definer set search_path='' as $$
declare
 batch_size integer := greatest(1,least(coalesce(p_limit,20),30));
 owner_id uuid;
 expired_key text;
begin
 -- Mesmo bloqueio usado por prepare/submit: não expire um item que acabou de entrar na fila.
 for owner_id in
  select v.advertiser_id from public.av_verifications v
  where exists (select 1 from public.av_verification_items i
    where i.advertiser_id=v.advertiser_id and i.state='staged'
      and i.updated_at<=now()-interval '30 days')
  order by v.advertiser_id
  limit batch_size for update of v skip locked
 loop
  for expired_key in
   update public.av_verification_items i
      set state='rejected',reason='Envio expirado antes da análise. Envie o item novamente.', updated_at=now()
    where i.advertiser_id=owner_id and i.state='staged' and i.updated_at<=now()-interval '30 days'
    returning i.object_key
  loop
   insert into av_internal.verify_purge_queue(object_key,eligible_at,cause)
    values(expired_key,now(),'abandoned') on conflict on constraint verify_purge_queue_pkey do nothing;
  end loop;
 end loop;

 return query
 with picked as (
  select q.object_key from av_internal.verify_purge_queue q
  where (q.lease_until is null or q.lease_until<=now())
    and ((q.cause='decision' and q.eligible_at<=now()-interval '7 days')
      -- Dá tempo para um envio iniciado pouco antes da expiração terminar.
      or (q.cause='abandoned' and q.eligible_at<=now()-interval '1 hour'))
    and q.object_key ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/((photo|document)/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.]jpg|video/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.](mp4|webm))$'
    and not exists(select 1 from public.av_verification_items i
      where i.object_key=q.object_key and i.state in ('staged','pending'))
  order by q.last_claimed_at nulls first, q.eligible_at, q.object_key
  limit batch_size for update of q skip locked
 )
 update av_internal.verify_purge_queue q
    set lease_until=now()+interval '30 minutes',last_claimed_at=now()
   from picked p where q.object_key=p.object_key
  returning q.object_key;
end;
$$;

-- Só libera a entrada após a API remover o objeto; ausência é idempotente.
-- Não altera os estados, datas ou motivos do histórico de verificação.
create function public.av_retention_ack(p_keys text[]) returns int
 language plpgsql security definer set search_path='' as $$
declare n int;
begin
 if coalesce(cardinality(p_keys),0) not between 1 and 30 then return 0; end if;
 delete from av_internal.verify_purge_queue q
  where q.object_key=any(p_keys) and q.lease_until>=now()
    and ((q.cause='decision' and q.eligible_at<=now()-interval '7 days')
      or (q.cause='abandoned' and q.eligible_at<=now()-interval '1 hour'))
    and not exists(select 1 from public.av_verification_items i
      where i.object_key=q.object_key and i.state in ('staged','pending'))
    and not exists(select 1 from storage.objects o
      where o.bucket_id='agencyvip-verificacao' and o.name=q.object_key);
 get diagnostics n = row_count;
 return n;
end;
$$;

revoke execute on function public.av_retention_claim(integer),public.av_retention_ack(text[]) from public,anon,authenticated;
grant execute on function public.av_retention_claim(integer),public.av_retention_ack(text[]) to service_role;

alter table av_internal.verify_purge_queue enable row level security;
revoke all on av_internal.verify_purge_queue from public,anon,authenticated;
commit;
