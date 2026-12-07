// Homologação. Não autorizar documentos reais enquanto retenção, monitoramento
// e controles de produção não estiverem homologados.
const url=Deno.env.get("SUPABASE_URL")?.replace(/\/$/,"");
const publicKey=Deno.env.get("SUPABASE_ANON_KEY");
const serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const origin=Deno.env.get("AV_PILOT_ORIGIN");
const bucket="agencyvip-verificacao";
const uuid="[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const keyPattern=new RegExp("^"+uuid+"/(photo|document|video)/"+uuid+"\\.(jpg|mp4|webm)$");

Deno.serve(async (req)=>{
 const headers=new Headers({
   "Cache-Control":"no-store",
   "X-Content-Type-Options":"nosniff",
   "Vary":"Origin",
 });
 const reply=(status,error)=>new Response(JSON.stringify({error}),{
   status,headers:new Headers([...headers,["Content-Type","application/json"]]),
 });
 if(!url||!publicKey||!serviceKey||!origin)return reply(503,"Serviço indisponível");
 const callerOrigin=req.headers.get("Origin");
 if(callerOrigin&&callerOrigin!==origin)return reply(403,"Origem não autorizada");
 headers.set("Access-Control-Allow-Origin",origin);
 headers.set("Access-Control-Allow-Headers","authorization, apikey, content-type, x-client-info");
 headers.set("Access-Control-Allow-Methods","POST, OPTIONS");
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return reply(405,"Método não permitido");
 const authorization=req.headers.get("Authorization")??"";
 if(!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization))return reply(401,"Sessão necessária");
 if(!req.headers.get("Content-Type")?.startsWith("application/json"))return reply(415,"Requisição inválida");
 try{
  const declared=Number(req.headers.get("Content-Length")??"0");
  if(declared>1024)return reply(413,"Requisição grande demais");
  const reader=req.body?.getReader();
  if(!reader)return reply(400,"Requisição inválida");
  const decoder=new TextDecoder();let bytes=0,body="";
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   bytes+=value.byteLength;
   if(bytes>1024){await reader.cancel();return reply(413,"Requisição grande demais");}
   body+=decoder.decode(value,{stream:true});
  }
  let key;try{key=JSON.parse(body+decoder.decode())?.key;}catch{return reply(400,"Requisição inválida");}
  const match=typeof key==="string"&&keyPattern.exec(key);
  if(!match||((match[1]==="video")===(match[2]==="jpg")))return reply(400,"Captura inválida");
  const callerHeaders={apikey:publicKey,Authorization:authorization};
  // Confirma a sessão no Auth; o RPC usa o mesmo JWT para RLS, allowlist e MFA.
  const user=await fetch(url+"/auth/v1/user",{headers:callerHeaders});
  if(!user.ok)return reply(401,"Sessão inválida");
  const access=await fetch(url+"/rest/v1/rpc/av_can_read_verification_object",{
   method:"POST",headers:{...callerHeaders,"Content-Type":"application/json"},body:JSON.stringify({p_key:key}),
  });
  if(!access.ok||await access.json()!==true)return reply(403,"Acesso negado");
  const canonical=key.split("/").map(encodeURIComponent).join("/");
  const stored=await fetch(url+"/storage/v1/object/authenticated/"+bucket+"/"+canonical,{
   headers:{apikey:serviceKey,Authorization:"Bearer "+serviceKey},
  });
  if(!stored.ok||!stored.body)return reply(404,"Captura indisponível");
  const format=match[2]==="jpg"?"image/jpeg":match[2]==="mp4"?"video/mp4":"video/webm";
  if(stored.headers.get("Content-Type")?.split(";")[0]!==format)return reply(415,"Formato de captura inválido");
  headers.set("Content-Type",format);
  headers.set("Content-Security-Policy","default-src 'none'; sandbox");
  return new Response(stored.body,{status:200,headers});
 }catch{return reply(503,"Serviço temporariamente indisponível");}
});
