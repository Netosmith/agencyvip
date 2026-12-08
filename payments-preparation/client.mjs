// Intended for the existing, authenticated checkout screen. No secrets, no storage.
export function paymentClient({supabaseOrigin,getAccessToken,fetcher=fetch}) {
  const url=new URL(supabaseOrigin);
  if(url.protocol!=="https:" || !/^[a-z0-9]+\.supabase\.co$/.test(url.hostname)
     || url.username || url.password || url.port) throw new Error("invalid_endpoint");
  const root=url.origin+"/functions/v1/agencyvip-payments/";
  async function request(path,payload) {
    const token=await getAccessToken();
    if(!token) throw new Error("sign_in_required");
    const res=await fetcher(root+path,{method:payload?"POST":"GET",
      headers:{Authorization:"Bearer "+token,...(payload?{"Content-Type":"application/json"}:{})},
      body:payload?JSON.stringify(payload):undefined,credentials:"omit",cache:"no-store",
      redirect:"error",signal:AbortSignal.timeout(20000)});
    const body=await res.json();
    if(!res.ok) throw new Error(body.error??"temporarily_unavailable");
    return body;
  }
  return {
    newAttempt:()=>crypto.randomUUID(),
    create:({sku,days,expectedCents,attemptId,customer})=>
      request("order",{sku,days,expected_cents:expectedCents,request_id:attemptId,customer}),
    read:id=>request("order?id="+encodeURIComponent(id)),
    benefits:()=>request("benefits")
  };
}
