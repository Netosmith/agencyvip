import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
const d=new PGlite();
await d.exec(
 "create role anon;create role authenticated;create role service_role;"+
 "create schema av_internal;create schema storage;"+
 "create table av_internal.verify_purge_queue(object_key text primary key,eligible_at timestamptz not null);"+
 "create table public.av_verifications(advertiser_id uuid primary key);"+
 "create table public.av_verification_items(advertiser_id uuid references public.av_verifications,kind text,state text,reason text,object_key text unique,updated_at timestamptz);"+
 "create table storage.objects(bucket_id text,name text);");
await d.exec(await readFile(new URL("../supabase/migrations/202612070002_av_retention.sql",import.meta.url),"utf8"));
const owner="ab4b5104-7b6b-441b-9585-000000000001";
const k=(i)=>owner+"/photo/ab4b5104-7b6b-441b-9585-"+String(i).padStart(12,"0")+".jpg";
await d.query("insert into av_verifications values ($1)",[owner]);
for(const [n,state,age] of [[1,"approved",8],[2,"rejected",6],[3,"pending",45],[4,"staged",31],[5,"staged",29]]){
 await d.query("insert into av_verification_items values($1,'photo',$2,'preservado',$3,now()-make_interval(days=>$4))",[owner,state,k(n),age]);
 if(n<=3)await d.query("insert into av_internal.verify_purge_queue(object_key,eligible_at) values($1,now()-make_interval(days=>$2))",[k(n),age]);
}
await d.query("insert into storage.objects values('agencyvip-verificacao',$1)",[k(1)]);
const one=(await d.query("select * from public.av_retention_claim(20)")).rows;
assert.deepEqual(one,[{object_key:k(1)}]);
assert.equal((await d.query("select state from av_verification_items where object_key=$1",[k(4)])).rows[0].state,"rejected");
assert.equal((await d.query("select state from av_verification_items where object_key=$1",[k(5)])).rows[0].state,"staged");
assert.equal((await d.query("select av_retention_ack(array[$1]) as n",[k(1)])).rows[0].n,0);
await d.query("delete from storage.objects where name=$1",[k(1)]);
assert.equal((await d.query("select av_retention_ack(array[$1]) as n",[k(1)])).rows[0].n,1);
assert.deepEqual((await d.query("select state,reason from av_verification_items where object_key=$1",[k(1)])).rows,[{state:"approved",reason:"preservado"}]);
await d.query("update av_internal.verify_purge_queue set eligible_at=now()-interval '2 hours' where object_key=$1",[k(4)]);
assert.deepEqual((await d.query("select * from public.av_retention_claim(20)")).rows,[{object_key:k(4)}]);
assert.deepEqual((await d.query("select * from public.av_retention_claim(20)")).rows,[]);
assert.deepEqual((await d.query("select has_function_privilege('anon','public.av_retention_claim(integer)','execute') as anon,has_function_privilege('authenticated','public.av_retention_ack(text[])','execute') as auth,has_function_privilege('service_role','public.av_retention_ack(text[])','execute') as service")).rows,[{anon:false,auth:false,service:true}]);
await d.close();

let run;const env={"SUPABASE_URL":"https://lnkgueghqjyvaqdyqavg.supabase.co","SUPABASE_SERVICE_ROLE_KEY":"test-not-real"};
globalThis.Deno={env:{get:n=>env[n]},serve:f=>{run=f;}};
await import("../supabase/functions/av-retention-purge/index.ts");
const req=(key,method="POST")=>new Request("https://example.test",{method,headers:{"x-av-retention-key":key}});
const valid="a".repeat(64);
let calls=[],allow=true,storage=200,ack=1,items=[{object_key:k(1)}];
globalThis.fetch=async (url,opts)=>{
 calls.push({url,opts});
 const h=s=>Response.json(s);
 if(url.endsWith("authorize"))return h(allow);
 if(url.endsWith("claim"))return h(items);
 if(url.endsWith("ack"))return h(ack);
 if(url.includes("/storage/"))return new Response("[]",{status:storage});
 throw Error();
};
assert.equal((await run(req("invalid"))).status,401);assert.equal(calls.length,0);
assert.equal((await run(req(valid,"GET"))).status,405);
allow=false;assert.equal((await run(req(valid))).status,401);assert.equal(calls.length,1);
allow=true;calls=[];
let ok=await run(req(valid));assert.equal(ok.status,200);assert.deepEqual(await ok.json(),{ok:true,claimed:1,purged:1});
assert.deepEqual(JSON.parse(calls[2].opts.body),{prefixes:[k(1)]});
assert.equal(calls[2].opts.method,"DELETE");
storage=503;calls=[];assert.equal((await run(req(valid))).status,503);assert.ok(!calls.some(c=>c.url.endsWith("ack")));
storage=200;ack=0;assert.equal((await run(req(valid))).status,503);
items=[{object_key:"../../other.jpg"}];calls=[];assert.equal((await run(req(valid))).status,503);assert.equal(calls.length,2);
console.log("Retenção: SQL e função verificados; prazos, fila privada, histórico, falhas e repetição.");
