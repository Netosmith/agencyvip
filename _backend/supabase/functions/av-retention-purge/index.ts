// Homologação: apaga exclusivamente itens elegíveis da fila privada.
const supabase = Deno.env.get("SUPABASE_URL")?.replace(/\/$/,"");
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const ownerProject = "lnkgueghqjyvaqdyqavg";
const bucket = "agencyvip-verificacao";
const id = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const keyType = new RegExp("^"+id+"/(?:(?:photo|document)/"+id+"[.]jpg|video/"+id+"[.](?:mp4|webm))$");
const response = (code:number, obj:object) => new Response(JSON.stringify(obj),{
 status:code,headers:{"Content-Type":"application/json","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}
});

Deno.serve(async (request) => {
 if(request.method!=="POST")return response(405,{ok:false});
 if(!supabase||!service||new URL(supabase).hostname!==ownerProject+".supabase.co")
  return response(503,{ok:false});
 const key = request.headers.get("x-av-retention-key")??"";
 if(!/^[a-f0-9]{64}$/.test(key))return response(401,{ok:false});
 const headers={apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"};
 const rpc=(name:string,body:object)=>fetch(supabase+"/rest/v1/rpc/"+name,{
  method:"POST",headers,body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(12000),
 });
 try{
  const allow=await rpc("av_retention_authorize",{p_key:key});
  if(!allow.ok||await allow.json()!==true)return response(401,{ok:false});
  const claim=await rpc("av_retention_claim",{p_limit:20});
  if(!claim.ok)return response(503,{ok:false,stage:"claim"});
  const rows=await claim.json();
  if(!Array.isArray(rows)||rows.length>20||!rows.every(row=>typeof row?.object_key==="string"&&keyType.test(row.object_key)))
   return response(503,{ok:false,stage:"claim"});
  const keys=[...new Set(rows.map(row=>row.object_key as string))];
  if(keys.length===0)return response(200,{ok:true,claimed:0,purged:0});
  const remove=await fetch(supabase+"/storage/v1/object/"+bucket,{
   method:"DELETE",headers,body:JSON.stringify({prefixes:keys}),redirect:"error",signal:AbortSignal.timeout(15000)
  });
  if(!remove.ok)return response(503,{ok:false,stage:"storage",claimed:keys.length});
  const ack=await rpc("av_retention_ack",{p_keys:keys});
  if(!ack.ok)return response(503,{ok:false,stage:"ack",claimed:keys.length});
  const count=await ack.json();
  if(typeof count!=="number"||!Number.isInteger(count)||count<0||count>keys.length)
   return response(503,{ok:false,stage:"ack",claimed:keys.length});
  return response(count===keys.length?200:503,{ok:count===keys.length,claimed:keys.length,purged:count});
 }catch{return response(503,{ok:false});}
});