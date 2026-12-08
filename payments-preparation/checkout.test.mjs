import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
import {checkout,safe2pay} from "./core.mjs";

test("HTTP checkout + PostgreSQL; only provider-confirmed Pix creates benefits",async()=>{
  const db=new PGlite();
  await db.exec(`create schema av_prod; create schema auth;
    create role anon; create role authenticated; create role service_role;
    create table auth.users(id uuid primary key);
    create function av_prod.staff_role() returns text language sql as $$select null::text$$;
    create table av_prod.settings(singleton boolean primary key,data jsonb);
    insert into av_prod.settings values(true,
      '{"sub_month":1990,"sub_15":1000,"ad_1":1290,"flex_3_6":990,"top_3h":990}');
  `);
  await db.exec(await readFile(new URL("./20261208_payments.sql",import.meta.url),"utf8"));
  const A=crypto.randomUUID(), B=crypto.randomUUID(), secret="mock-callback-secret-fixtures-only";
  for(const id of [A,B]) await db.query("insert into auth.users values ($1)",[id]);
  await db.query("insert into av_prod.payment_buyers values ($1,'subscriber',true),($2,'advertiser',false)",[A,B]);
  const names={reserve:["p_user","p_sku","p_request","p_days","p_expected"],read:["p_user","p_id"],known:["p_transaction"],
    bind:["p_id","p_transaction","p_copy","p_expires"],review:["p_id"],
    reconcile:["p_id","p_transaction","p_cents","p_state"],benefits:["p_user"]};
  const rpc=async(name,args)=> (await db.query(
     "select public.av_payment_"+name+"("+names[name].map((_,i)=>"$"+(i+1)).join(",")+") v",
      names[name].map(k=>args[k]))).rows[0].v;
  const origin="https://www.agencyvip.com.br", upstream=new Map();
  let created=0, checkCount=0, creationUnavailable=false;
  const provider=safe2pay({callback:"https://example.invalid/webhook",key:"fake-key",fetcher:async(url,options)=>{
    assert.equal(options.headers["X-API-KEY"],"fake-key");
    if(options.method==="POST") {
      assert.equal(url,"https://payment.safe2pay.com.br/v2/payment");
      const d=JSON.parse(options.body);
      assert.equal(d.PaymentMethod,"6");
      assert.equal(d.PaymentObject.Expiration,900);
      assert.equal(d.Customer.Email,"test@example.invalid");
      assert.equal(d.IsSandbox,false);
      const id=100+(++created);
      upstream.set(id,{IdTransaction:id,Reference:d.Reference,Amount:d.Products[0].UnitPrice,
        PaymentMethod:"6",Status:"1",Message:"Pendente"});
      if(creationUnavailable) throw new Error("network_timeout");
      return Response.json({HasError:false,ResponseDetail:{IdTransaction:id,Key:"SIMULATION-ONLY-NEVER-PAY-THIS"}});
    }
    assert.equal(new URL(url).hostname,"api.safe2pay.com.br");
    checkCount++;
    return Response.json({HasError:false,ResponseDetail:upstream.get(Number(new URL(url).searchParams.get("id")))});
  }});
  const authenticate=async a=>a==="Bearer A"||a==="Bearer B"?{
    id:a.endsWith("A")?A:B,email_confirmed_at:"ok",email:"test@example.invalid"
  }:null;
  const disabled=checkout({origin,authenticate,rpc,provider,callbackSecret:secret});
  const handler=checkout({origin,authenticate,rpc,provider,callbackSecret:secret,canCharge:true});
  const call=async(path,{payload,as="A", fn=handler,host=origin}={})=>{
    const r=await fn(new Request("https://example.invalid/functions/v1/agencyvip-payments/"+path,{
      method:payload?"POST":"GET",body:payload?JSON.stringify(payload):undefined,
      headers:{Origin:host,Authorization:"Bearer "+as}
    })); return [r.status,await r.json()];
  };
  const buyer={name:"Conta de teste",cpf:"00000000000",phone:"11111111111",
    address:{zip:"00000000",street:"Teste",number:"1",district:"Teste",city:"Teste",uf:"GO"}};
  const order=(sku,extras={})=>({sku,customer:buyer,request_id:crypto.randomUUID(),cents:1,expected_cents:{sub_month:1990,sub_15:1000,ad_flex:2970,ad_1:1290,top_3h:990}[sku],...extras});
  const post=(payload,options={})=>call("order",{payload,...options});
  const notice=(id,key=secret)=>call("webhook",{payload:{IdTransaction:id,SecretKey:key,TransactionStatus:{Code:"3"},Amount:1}});
  assert.equal((await post(order("sub_month"),{fn:disabled}))[0],503);
  assert.equal((await post(order("sub_month"),{as:"none"}))[0],401);
  assert.equal((await post(order("sub_month"),{host:"https://example.invalid"}))[0],403);
  assert.equal((await post(order("ad_1"),{as:"B"}))[0],403);
  assert.equal((await post(order("sub_month",{expected_cents:1})))[0],409);
  assert.equal(created,0);
  const request=order("sub_month");
  const [status,first]=await post(request);
  assert.equal(status,201);
  assert.equal(first.status,"pending");
  assert.equal(first.cents,1990);
  assert.equal(created,1);
  assert.equal((await post(request))[1].id,first.id);
  assert.equal((await post({...request,sku:"sub_15"}))[0],409);
  assert.equal((await post(order("sub_month")))[0],409);
  assert.equal(created,1);
  assert.equal((await call("order?id="+first.id,{as:"B"}))[0],404);
  assert.deepEqual((await call("benefits"))[1],{});
  assert.equal((await notice(101,"bad"))[0],404);
  assert.equal(checkCount,0);
  assert.equal((await notice(101))[0],200);
  assert.deepEqual((await call("benefits"))[1],{});
  Object.assign(upstream.get(101),{Status:"3",Message:"Autorizado",Amount:1});
  assert.equal((await notice(101))[0],503);
  assert.deepEqual((await call("benefits"))[1],{});
  Object.assign(upstream.get(101),{Amount:19.9,Reference:crypto.randomUUID()});
  assert.equal((await notice(101))[0],503);
  Object.assign(upstream.get(101),{Reference:first.id});
  assert.equal((await notice(101))[0],200);
  const end=(await call("benefits"))[1].subscriber;
  assert.ok(end);
  assert.equal((await notice(101))[0],200);
  assert.equal((await call("benefits"))[1].subscriber,end);
  assert.equal((await call("order?id="+first.id))[1].pix_copy,null);
  Object.assign(upstream.get(101),{Status:"6",Message:"Estornado"});
  assert.equal((await notice(101))[0],200);
  assert.deepEqual((await call("benefits"))[1],{});
  Object.assign(upstream.get(101),{Status:"3",Message:"Autorizado"});
  assert.equal((await notice(101))[0],200);
  assert.deepEqual((await call("benefits"))[1],{});
  await db.query("update av_prod.payment_buyers set eligible=true where user_id=$1",[B]);
  const [adStatus,ad]=await post(order("ad_flex",{days:3}),{as:"B"});
  assert.equal(adStatus,201);
  assert.equal(ad.cents,2970);
  Object.assign(upstream.get(102),{Status:"5",Message:"Expirado"});
  assert.equal((await notice(102))[0],200);
  assert.equal((await call("order?id="+ad.id,{as:"B"}))[1].status,"expired");
  const [deniedStatus, denied]=await post(order("ad_1"),{as:"B"});
  assert.equal(deniedStatus,201);
  Object.assign(upstream.get(103),{Status:"8",Message:"Recusado"});
  assert.equal((await notice(103))[0],200);
  assert.equal((await call("order?id="+denied.id,{as:"B"}))[1].status,"failed");
  creationUnavailable=true;
  const request2=order("top_3h");
  const [reviewStatus,review]=await post(request2,{as:"B"});
  assert.equal(reviewStatus,202);
  assert.equal(review.status,"review");
  assert.equal((await post(request2,{as:"B"}))[1].id,review.id);
  assert.equal((await post(order("top_3h"),{as:"B"}))[0],409);
  assert.equal(created,4);
  await db.exec("set role authenticated");
  await assert.rejects(db.query("select public.av_payment_known(101)"),/permission denied/);
  await assert.rejects(db.query("select public.av_admin_payment_orders()"),/admin_required/);
  await db.close();
});
