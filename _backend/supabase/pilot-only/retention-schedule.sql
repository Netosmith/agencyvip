-- Executar só após um teste da função retornar HTTP 200 e os originais recentes serem preservados.
begin;
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule(
 'agencyvip-teste-retencao', '17 * * * *',
 $job$select av_internal.av_retention_dispatch();$job$
);
commit;