const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const tx = n => Number.isSafeInteger(Number(n)) && Number(n)>0 &&
  /^\d+$/.test(String(n)) ? Number(n) : null;
const money = n => /^\d+(\.\d{1,2})?$/.test(String(n)) && Number.isFinite(Number(n))
  ? Math.round(Number(n)*100) : null;
const secretsEqual=(a,b)=>{
  if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length||b.length<20) return false;
  let mismatch=0; for(let i=0;i<b.length;i++) mismatch|=a.charCodeAt(i)^b.charCodeAt(i);
  return mismatch===0;
};
const labels = {subscriber:"Assinatura de acesso",ad:"Plano de divulgação",highlight:"Destaque do anúncio"};

export function buyerFields(data,email) {
  const str=(v,n)=> typeof v==="string" && v.trim().length>0 && v.trim().length<=n ? v.trim() : null;
  const digits=(v,re)=>typeof v==="string" && re.test(v) ? v : null;
  const name=str(data?.name,120), identity=digits(data?.cpf,/^\d{11}$/),
    phone=digits(data?.phone,/^\d{10,11}$/), zip=digits(data?.address?.zip,/^\d{8}$/);
  const address=data?.address;
  const out={ZipCode:zip,Street:str(address?.street,120),Number:str(address?.number,20),
    District:str(address?.district,80),CityName:str(address?.city,80),
    StateInitials:digits(address?.uf,/^[A-Z]{2}$/),CountryName:"Brasil"};
  if(!name||!identity||!phone||!str(email,254)||Object.values(out).some(x=>!x)) return null;
  return {Name:name,Identity:identity,Phone:phone,Email:email,Address:out};
}

export function authenticatedState(body, id) {
  const o=body?.ResponseDetail;
  if(body?.HasError!==false || !o || tx(o.IdTransaction)!==id ||
     !uuid.test(o.Reference??"") || String(o.PaymentMethod?.Code??o.PaymentMethod)!=="6") return null;
  const cents=money(o.Amount);
  if(!cents) return null;
  const code=String(o.Status?.Code??o.Status??o.TransactionStatus?.Code??"");
  const label=String(o.Message??o.TransactionStatus?.Name??"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
  // Only authorization releases access. Unknown responses are never treated as paid.
  const state = (["expirado","expirada"].includes(label)) ? "expired"
    : (code==="6" && ["estornado","estornada","devolvido","devolvida"].includes(label)) ? "refunded"
    : (["recusado","recusada","cancelado","cancelada"].includes(label)) ? "failed"
    : code==="3" && ["autorizado","pagamento autorizado"].includes(label) ? "paid"
    : ["1","2","19"].includes(code) ? "pending" : null;
  return state ? {p_id:o.Reference,p_transaction:id,p_cents:cents,p_state:state} : null;
}

export function safe2pay({fetcher=fetch,key,callback}) {
  async function request(url,options) {
    const r=await fetcher(url,{...options,redirect:"error",signal:AbortSignal.timeout(9000),
      headers:{"X-API-KEY":key, "Content-Type":"application/json"}});
    if(!r.ok) throw new Error("provider_unavailable");
    return await r.json();
  }
  return {
    async create(order,customer) {
      const body=await request("https://payment.safe2pay.com.br/v2/payment",{method:"POST",body:JSON.stringify({
        IsSandbox:false,PaymentMethod:"6",Application:"Agency VIP",CallbackUrl:callback,
        Reference:order.id,Customer:customer,PaymentObject:{Expiration:900},
        Products:[{Code:order.benefit,Description:labels[order.benefit],UnitPrice:order.cents/100,Quantity:1}]
      })});
      const d=body?.ResponseDetail, id=tx(d?.IdTransaction), copy=d?.Key??d?.PaymentObject?.Key;
      if(body?.HasError!==false||!id||typeof copy!=="string"||!/^[!-~]{20,2048}$/.test(copy)) {
        throw new Error("needs_reconciliation");
      }
      return {id,copy};
    },
    async check(id) {
      return authenticatedState(await request("https://api.safe2pay.com.br/v2/transaction/get?id="+id,{method:"GET"}),id);
    }
  };
}

export function checkout({origin,canCharge=false,callbackSecret="",authenticate,rpc,provider}) {
  const cors={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization,apikey,content-type",
    "Access-Control-Allow-Methods":"GET,POST,OPTIONS","Vary":"Origin","Cache-Control":"no-store"};
  const json=(body,status=200)=>Response.json(body,{status,headers:cors});
  const error=(code,status)=>json({error:code},status);
  async function body(req,limit) {
    if(!req.body) throw new Error("invalid_body");
    const reader=req.body.getReader();
    const decoder=new TextDecoder("utf-8",{fatal:true});
    let total=0, value="";
    try {
      for (;;) {
        const {done,value:chunk}=await reader.read();
        if(done) break;
        total+=chunk.length;
        if(total>limit) { await reader.cancel(); throw new Error("invalid_body"); }
        value+=decoder.decode(chunk,{stream:true});
      }
      return JSON.parse(value+decoder.decode());
    } catch (_) { throw new Error("invalid_body"); }
  }
  return async req=>{
    const url=new URL(req.url);
    const action=url.pathname.split("/").filter(Boolean).at(-1);
    try {
      if(action==="webhook") {
        if(req.method!=="POST") return error("not_found",404);
        if(!callbackSecret) return error("not_found",404);
        const incoming=await body(req,32768);
        if(!secretsEqual(incoming?.SecretKey,callbackSecret)) return error("not_found",404);
        const id=tx(incoming?.IdTransaction);
        if(!id) return error("invalid_event",400);
        const known=await rpc("known",{p_transaction:id});
        if(!known) return error("retry_notification",503);
        const confirmed=await provider.check(id);
        if(!confirmed || confirmed.p_id!==known) return error("review_required",503);
        await rpc("reconcile",confirmed);
        return json({ok:true});
      }
      if(req.headers.has("Origin") && req.headers.get("Origin")!==origin) return error("origin_denied",403);
      if(req.method==="OPTIONS") return new Response(null,{status:204,headers:cors});
      const user=await authenticate(req.headers.get("Authorization"));
      if(!user?.id || !uuid.test(user.id) || !user.email_confirmed_at) return error("sign_in_required",401);
      if(action==="order" && req.method==="GET") {
        const id=url.searchParams.get("id");
        if(!uuid.test(id??"")) return error("invalid_order",400);
        const found=await rpc("read",{p_user:user.id,p_id:id});
        return found ? json(found) : error("not_found",404);
      }
      if(action==="benefits" && req.method==="GET") return json(await rpc("benefits",{p_user:user.id}));
      if(action!=="order" || req.method!=="POST") return error("not_found",404);
      if(!canCharge) return error("payments_disabled",503);
      const data=await body(req,4096);
      if(typeof data?.sku!=="string" || !/^(sub_month|sub_15|ad_(1|3|15|30|flex)|top_(3h|12h))$/.test(data.sku) ||
          !uuid.test(data.request_id??"") || !Number.isSafeInteger(data.expected_cents) ||
          data.expected_cents<1 || data.expected_cents>10000000 ||
          (data.sku==="ad_flex" ? !Number.isInteger(data.days)||data.days<1||data.days>365 : data.days!=null)) {
        return error("plan_invalid",400);
      }
      const customer=buyerFields(data.customer,user.email);
      if(!customer) return error("billing_details_required",400);
      const reserve=await rpc("reserve",{p_user:user.id,p_sku:data.sku,p_request:data.request_id,p_days:data.days??null,p_expected:data.expected_cents});
      if(reserve.fresh) {
        try {
          const t0=Date.now();
          const p=await provider.create(reserve,customer);
          await rpc("bind",{p_id:reserve.id,p_transaction:p.id,p_copy:p.copy,p_expires:new Date(t0+900000).toISOString()});
        } catch (_) {
          // An indeterminate response might have generated a Pix. Never retry the POST automatically.
          await rpc("review",{p_id:reserve.id});
          const current=await rpc("read",{p_user:user.id,p_id:reserve.id});
          return json(current,202);
        }
      }
      return json(await rpc("read",{p_user:user.id,p_id:reserve.id}),reserve.fresh?201:200);
    } catch (e) {
      return ({invalid_body:()=>error("invalid_body",400),plan_invalid:()=>error("plan_invalid",400),
        not_eligible:()=>error("not_eligible",403),request_conflict:()=>error("request_conflict",409),
        open_order:()=>error("open_order",409),price_changed:()=>error("price_changed",409)})[e?.message]?.()??error("temporarily_unavailable",503);
    }
  };
}
