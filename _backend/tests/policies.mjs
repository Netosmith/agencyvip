import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
const client = new PGlite();
const ids={
 A:"10000000-0000-4000-8000-000000000001", B:"10000000-0000-4000-8000-000000000002",
 S:"10000000-0000-4000-8000-000000000003", M:"10000000-0000-4000-8000-000000000004"};
const bucket="agencyvip-verificacao";
const sql=await readFile(new URL("../supabase/migrations/202612070001_agencyvip_pilot.sql",import.meta.url),"utf8");
try{
 await client.exec(String.raw`
  create role anon; create role authenticated;
  create schema auth; create schema storage;
  create table auth.users(id uuid primary key);
  create function auth.jwt() returns jsonb language sql stable
   as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
  create function auth.uid() returns uuid language sql stable
   as $$ select (auth.jwt()->>'sub')::uuid $$;
  create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);
  create table storage.objects(bucket_id text references storage.buckets(id),name text,primary key(bucket_id,name));
  alter table storage.objects enable row level security;
  grant usage on schema storage,auth to authenticated,anon;
  grant select,insert,update,delete on storage.objects to authenticated,anon;
  create policy unrelated_wide_read on storage.objects for select to authenticated,anon using(true);
  create policy unrelated_wide_upload on storage.objects for insert to authenticated,anon with check(true);
 `);
 await client.exec(sql);
 const q=(sql,params=[])=>client.query(sql,params).then(r=>r.rows);
 const value=(sql,params=[])=>q(sql,params).then(rows=>rows[0]?.v);
 const deny=(query,params,code)=>assert.rejects(q(query,params),e=>e.code===code);
 async function role(uid=null,aal="aal1",name=uid?"authenticated":"anon"){
  await client.exec("reset role; set role "+name);
  await q("select set_config('request.jwt.claims',$1,false)",[JSON.stringify(uid?{sub:uid,aal}:{})]);
 }
 for(const id of Object.values(ids)) await q("insert into auth.users values($1)",[id]);
 await q("insert into public.av_accounts(user_id,role) values ($1,'advertiser'),($2,'advertiser'),($3,'subscriber')",[ids.A,ids.B,ids.S]);
 await q("insert into av_internal.review_admins values($1)",[ids.M]);
 await q("insert into av_internal.subscriber_grants values($1,now()-interval '1 day')",[ids.S]);
 await role();
 await deny("select * from public.av_accounts",[],"42501");
 await deny("select public.av_prepare_capture('photo','image/jpeg')",[],"42501");
 await deny("insert into storage.objects values($1,'anonymous.jpg')",[bucket],"42501");
 await role(ids.S,"aal2");
 assert.equal(await value("select public.av_is_review_admin() as v"),false);
 assert.equal(await value("select public.av_has_subscriber_access() as v"),false);
 await deny("select public.av_prepare_capture('photo','image/jpeg')",[],"42501");
 await deny("update public.av_accounts set role='advertiser'",[],"42501");
 await role(ids.A);
 assert.deepEqual(await q("select user_id from public.av_accounts"),[{user_id:ids.A}]);
 await deny("select public.av_prepare_capture('document','application/pdf')",[],"22023");
 const paths={};
 for(const [kind,mime] of [["photo","image/jpeg"],["document","image/jpeg"],["video","video/mp4"]]){
  paths[kind]=await value("select public.av_prepare_capture($1,$2) as v",[kind,mime]);
  assert.equal(await value("select public.av_prepare_capture($1,$2) as v",[kind,mime]),paths[kind]);
 }
 await deny("insert into storage.objects values ($1,'arbitrary.jpg')",[bucket],"42501");
 await q("insert into storage.objects values ($1,$2)",[bucket,paths.photo]);
 await deny("select public.av_submit_captures()",[],"55000");
 assert.equal(await value("select state as v from public.av_verification_items where kind='photo'"),"staged");
 await role(ids.B);
 await deny("insert into storage.objects values ($1,$2)",[bucket,paths.video],"42501");
 assert.equal((await q("select * from public.av_verification_items")).length,0);
 await role(ids.A);
 for(const kind of ["document","video"])await q("insert into storage.objects values ($1,$2)",[bucket,paths[kind]]);
 await q("select public.av_submit_captures()");
 assert.equal((await q("select * from public.av_verification_items where state='pending'")).length,3);
 assert.equal((await q("select * from storage.objects")).length,0);
 await role(ids.M,"aal1");
 assert.equal((await q("select * from public.av_verification_items")).length,0);
 await deny("select public.av_decide_capture($1,'photo',$2,true)",[ids.A,paths.photo],"42501");
 await role(ids.M,"aal2");
 assert.equal((await q("select * from public.av_verification_items")).length,3);
 assert.equal((await q("select * from storage.objects")).length,0);
 assert.equal(await value("select public.av_can_read_verification_object($1) as v",[paths.photo]),true);
 await deny("select public.av_decide_capture($1,'video',$2,false,'   ')",[ids.A,paths.video],"22023");
 await q("select public.av_decide_capture($1,'video',$2,false,'Regravar enquadramento')",[ids.A,paths.video]);
 assert.equal(await value("select public.av_can_read_verification_object($1) as v",[paths.video]),false);
 for(const kind of ["photo","document"])await q("select public.av_decide_capture($1,$2,$3,true)",[ids.A,kind,paths[kind]]);
 await role(ids.A);
 const replacement=await value("select public.av_prepare_capture('video','video/webm') as v");
 assert.notEqual(replacement,paths.video);
 await q("insert into storage.objects values($1,$2)",[bucket,replacement]);
 await q("select public.av_submit_captures('video')");
 assert.equal((await q("select * from public.av_verification_items where state='approved'")).length,2);
 await role(ids.M,"aal2");
 await deny("select public.av_decide_capture($1,'video',$2,true)",[ids.A,paths.video],"55000");
 await q("select public.av_decide_capture($1,'video',$2,true)",[ids.A,replacement]);
 await role(ids.A);
 assert.equal((await value("select public.av_session_access() as v")).advertiserApproved,true);
 await client.exec("reset role");
 assert.equal((await q("select * from av_internal.verify_purge_queue")).length,4);
 await role();
 assert.equal((await q("select * from storage.objects")).length,0);
 console.log("OK: papéis, MFA, bucket, recusa, reenvio, aprovação e fila de exclusão");
}finally{await client.close();}
