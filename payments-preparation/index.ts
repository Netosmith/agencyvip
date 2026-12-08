import { checkout, safe2pay } from "./core.mjs";
const env=(name:string)=>Deno.env.get(name)??"";
const url=env("SUPABASE_URL").replace(/\/$/,"");
const serviceKey=env("SUPABASE_SERVICE_ROLE_KEY");
const anonKey=env("SUPABASE_ANON_KEY");
const safeKey=env("AV_SAFE2PAY_KEY");
const secret=env("AV_SAFE2PAY_CALLBACK_SECRET");
const origin=env("AV_CHECKOUT_ORIGIN");
const webhook=new URL(url+"/functions/v1/agencyvip-payments/webhook");

const handler=checkout({
  origin, callbackSecret: safeKey && secret.length>=20?secret:"",
  canCharge: env("AV_ALLOW_LIVE_PIX")==="true" && Boolean(safeKey && serviceKey && anonKey) &&
     secret.length>=20 && origin==="https://www.agencyvip.com.br",
  provider:safe2pay({key:safeKey,callback:webhook.href}),
  async authenticate(auth:string|null){
    if(!auth?.startsWith("Bearer ")) return null;
    const r=await fetch(url+"/auth/v1/user",{headers:{apikey:anonKey,Authorization:auth},
      signal:AbortSignal.timeout(5000),redirect:"error"});
    if(r.status===401 || r.status===403) return null;
    if(!r.ok) throw new Error("supabase_unavailable");
    return r.json();
  },
  async rpc(name:string, args:unknown){
    const r=await fetch(url+"/rest/v1/rpc/av_payment_"+name,{method:"POST",headers:{
      Authorization:"Bearer "+serviceKey,apikey:serviceKey,"Content-Type":"application/json"
    },body:JSON.stringify(args),redirect:"error",signal:AbortSignal.timeout(6000)});
    const raw=await r.text();
    const data=raw?JSON.parse(raw):null;
    if(!r.ok) throw new Error(["plan_invalid","not_eligible","request_conflict","open_order","price_changed"].includes(data?.message)
      ?data.message:"database_error");
    return data;
  }
});
Deno.serve(handler);
