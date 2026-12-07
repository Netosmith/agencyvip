begin;
create table av_prod.settings (
 singleton boolean primary key default true check (singleton),
 revision integer not null default 1 check (revision>0),
 data jsonb not null check(jsonb_typeof(data)='object'),
 updated_at timestamptz not null default now(),
 updated_by uuid
);
alter table av_prod.settings enable row level security;
revoke all on av_prod.settings from public,anon,authenticated;
insert into av_prod.settings(data) values (
 '{"sub_month":1990,"sub_15":1000,"ad_1":1290,"ad_3":2990,"ad_15":8990,"ad_30":14990,"flex_1_2":1290,"flex_3_6":990,"flex_7_14":790,"flex_15_29":599,"flex_30":499,"top_3h":990,"top_12h":2490,"rate_15m":10000,"rate_1h":15000,"rate_2h":20000,"rate_night":30000,"rate_travel":50000,"vip_site":500,"vip_creator":1000,"vip_photos":true,"vip_reviews":true}'::jsonb
);
create function public.av_admin_settings_read() returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare output jsonb;
begin
 if av_prod.staff_role() is distinct from 'owner' then
  raise exception 'Acesso reservado ao proprietário' using errcode='42501';
 end if;
 select jsonb_build_object('revision',s.revision,'data',s.data,'updated_at',s.updated_at)
 into strict output from av_prod.settings s where s.singleton;
 return output;
end;
$$;
create function public.av_admin_settings_save(expected_revision integer, changes jsonb) returns jsonb
language plpgsql security definer set search_path=''
as $$
declare k text; v jsonb; output jsonb;
begin
 if av_prod.staff_role() is distinct from 'owner' then
  raise exception 'Acesso reservado ao proprietário' using errcode='42501';
 end if;
 if expected_revision is null or expected_revision<1 or changes is null or jsonb_typeof(changes)<>'object' or changes='{}'::jsonb or pg_column_size(changes)>4096 then
  raise exception 'Alterações inválidas' using errcode='22023';
 end if;
 for k,v in select key,value from jsonb_each(changes) loop
  if k in ('vip_photos','vip_reviews') then
   if jsonb_typeof(v)<>'boolean' then raise exception 'Opção inválida' using errcode='22023'; end if;
  elsif k in ('sub_month','sub_15','ad_1','ad_3','ad_15','ad_30','flex_1_2','flex_3_6','flex_7_14','flex_15_29','flex_30','top_3h','top_12h','rate_15m','rate_1h','rate_2h','rate_night','rate_travel','vip_site','vip_creator') then
   if jsonb_typeof(v)<>'number' or v::text !~ '^[0-9]{1,8}$' then raise exception 'Valor inválido' using errcode='22023'; end if;
  else
   raise exception 'Campo desconhecido' using errcode='22023';
  end if;
 end loop;
 update av_prod.settings s
 set data=s.data||changes, revision=s.revision+1, updated_by=auth.uid(), updated_at=now()
 where s.singleton and s.revision=expected_revision
 returning jsonb_build_object('revision',s.revision,'data',s.data,'updated_at',s.updated_at) into output;
 if not found then raise exception 'Configuração alterada; atualize antes de salvar' using errcode='40001'; end if;
 return output;
end;
$$;
revoke all on function public.av_admin_settings_read() from public,anon,authenticated;
revoke all on function public.av_admin_settings_save(integer,jsonb) from public,anon,authenticated;
grant execute on function public.av_admin_settings_read(),public.av_admin_settings_save(integer,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
