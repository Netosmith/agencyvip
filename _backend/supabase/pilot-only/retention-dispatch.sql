-- Se o gateway exigir JWT, cadastrar no Vault a chave legada pública do papel anon
-- como av_retention_pilot_gateway_anon_v1. Nunca usar uma chave privilegiada nesse header.
-- Exclusivo do projeto agencyvip-teste (lnkgueghqjyvaqdyqavg).
begin;
create extension if not exists supabase_vault with schema vault;
create extension if not exists pg_net with schema extensions;

-- O segredo só circula entre Vault, o agendador e a função. Não retorna ao navegador.
do $$
begin
 if not exists(select 1 from vault.secrets where name='av_retention_pilot_invocation_v1') then
  perform vault.create_secret(
    replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-',''),
    'av_retention_pilot_invocation_v1',
    'Segredo de invocação da exclusão automática, apenas no piloto'
  );
 end if;
end $$;

create function public.av_retention_authorize(p_key text) returns boolean
 language sql stable security definer set search_path='' as $$
 select coalesce(p_key ~ '^[a-f0-9]{64}$',false) and exists(
  select 1 from vault.decrypted_secrets s where s.name='av_retention_pilot_invocation_v1'
   and pg_catalog.sha256(pg_catalog.convert_to(s.decrypted_secret,'UTF8'))
       =pg_catalog.sha256(pg_catalog.convert_to(p_key,'UTF8'))
 );
$$;
revoke execute on function public.av_retention_authorize(text) from public,anon,authenticated;
grant execute on function public.av_retention_authorize(text) to service_role;

create function av_internal.av_retention_dispatch() returns bigint
 language plpgsql security invoker set search_path='' as $$
declare invocation_key text; gateway_anon text; req bigint;
begin
 select s.decrypted_secret into strict invocation_key from vault.decrypted_secrets s
  where s.name='av_retention_pilot_invocation_v1';
 if invocation_key is null or invocation_key !~ '^[a-f0-9]{64}$' then raise exception 'Configuração ausente'; end if;
 select s.decrypted_secret into gateway_anon from vault.decrypted_secrets s
  where s.name='av_retention_pilot_gateway_anon_v1';
 -- Compatibilidade com o gateway: unicidade e papel anon verificados na configuração.
 select net.http_post(
  url := 'https://lnkgueghqjyvaqdyqavg.supabase.co/functions/v1/av-retention-purge',
  body := '{}'::jsonb,
  headers := jsonb_build_object('Content-Type','application/json','x-av-retention-key',invocation_key)
    || case when gateway_anon is not null then jsonb_build_object('Authorization','Bearer '||gateway_anon) else '{}'::jsonb end,
  timeout_milliseconds := 60000
 ) into req;
 return req;
end $$;
revoke all on function av_internal.av_retention_dispatch() from public,anon,authenticated,service_role;
commit;