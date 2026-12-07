import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const db = new PGlite();
const owner='00000000-0000-4000-8000-000000000001';
const reviewer='00000000-0000-4000-8000-000000000002';
const subscriber='00000000-0000-4000-8000-000000000003';
const unconfirmed='00000000-0000-4000-8000-000000000004';
await db.exec(`
create role anon; create role authenticated;
create schema auth;
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,created_at timestamptz default now());
create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
create table auth.mfa_factors(user_id uuid,factor_type text,status text);
`);
await db.exec(readFileSync(new URL('./20261207_admin_baseline.sql',import.meta.url),'utf8'));
const ids=[owner,reviewer,subscriber,unconfirmed];
const session=id=>id.replace('-4000-','-4001-');
for(const id of ids){
 await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,$3)',[id,'test'+id.at(-1)+'@example.com',id===unconfirmed?null:new Date()]);
 await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[session(id),id]);
}
await db.query("insert into av_prod.accounts(user_id,role) values($1,'owner')",[owner]);
for(const id of [owner,reviewer]) await db.query("insert into auth.mfa_factors values($1,'totp','verified')",[id]);
async function actor(id,aal='aal2',sid=session(id)){
 await db.exec('reset role; set role authenticated;');
 await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:id,aal,session_id:sid})]);
}
const access=async()=> (await db.query('select public.av_admin_access() as role')).rows[0].role;
const assign=(target,role='subscriber_free',active=true,until=null)=>db.query('select public.av_admin_set_account($1,$2,$3,$4)',[target,role,active,until]);
const forbidden={code:'42501'};
await db.exec('set role anon;');await assert.rejects(()=>db.query('select public.av_admin_access()'),forbidden);
await actor(owner,'aal1'); assert.equal(await access(),null); await assert.rejects(()=>db.query('select * from public.av_admin_accounts()'),forbidden);
await actor(owner,'aal2',session(reviewer)); assert.equal(await access(),null);
await actor(subscriber); assert.equal(await access(),null); await assert.rejects(()=>assign(subscriber),forbidden);
await actor(owner); assert.equal(await access(),'owner'); await assert.rejects(()=>db.query('select * from av_prod.audit'),forbidden);
await assert.rejects(()=>assign(owner),{code:'22023'});await assert.rejects(()=>assign(reviewer,'owner'),{code:'22023'});
await assert.rejects(()=>assign(unconfirmed),{code:'22023'});await assert.rejects(()=>assign(subscriber,'subscriber_free',true,new Date(0)),{code:'22023'});
await assign(reviewer,'reviewer');await assign(subscriber,'subscriber_free',true,new Date(Date.now()+86400000));await assign(subscriber,'subscriber_free',false);
const rows=(await db.query('select * from public.av_admin_accounts()')).rows;
assert.equal(rows.length,3);assert.equal(rows.find(x=>x.user_id===subscriber).active,false);
await actor(reviewer);assert.equal(await access(),'reviewer');await assert.rejects(()=>assign(subscriber),forbidden);
await assert.rejects(()=>db.query('select * from public.av_admin_accounts()'),forbidden);
await actor(owner);await assign(reviewer,'reviewer',false);
await actor(reviewer);assert.equal(await access(),null);
await db.exec("reset role; delete from auth.mfa_factors where user_id='"+owner+"'");
await actor(owner);assert.equal(await access(),null);
await db.exec('reset role;');
assert.equal((await db.query('select count(*)::int as n from av_prod.audit')).rows[0].n,4);
await db.close();
console.log('PASS: owner, reviewer, subscriber, anonymous, live session, MFA, expiry, pause and audit');
