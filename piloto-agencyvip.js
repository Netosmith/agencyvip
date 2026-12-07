(() => {
 'use strict';
 const project='https://lnkgueghqjyvaqdyqavg.supabase.co';
 const publishable='sb_publishable_iMSxUUkh8zFS3k-7yOZw5A_s9j3F7Kr';
 const get=id=>document.getElementById(id);
 const hash=new URLSearchParams(location.hash.slice(1));
 if(location.hash||location.search)history.replaceState(null,'',location.pathname);
 let invite=hash.get('type')==='invite'&&/^[A-Za-z0-9_-]{20,220}$/.test(hash.get('token_hash')??'')?hash.get('token_hash'):null;
 // O modelo padrão do Supabase volta com sessão no fragmento, nunca na query.
 let pendingSession=hash.get('type')==='invite'&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(hash.get('access_token')??'')&&(hash.get('access_token')?.length??0)<4096?hash.get('access_token'):null;
 let token=null,busy=false;
 const say=message=>{get('status').textContent=message;};
 function show(id){for(const section of ['invite','setup','signin','signed'])get(section).hidden=section!==id;}
 async function api(path,{method='POST',data,authorized=false}={}){
  const headers={apikey:publishable};
  if(authorized){
   if(!token)throw new Error('Sessão não encontrada');
   headers.Authorization='Bearer '+token;
  }
  if(data!==undefined)headers['Content-Type']='application/json';
  const res=await fetch(project+path,{method,headers,body:data===undefined?undefined:JSON.stringify(data),cache:'no-store',referrerPolicy:'no-referrer',redirect:'error'});
  if(!res.ok)throw Error('Falha na solicitação');
  if(res.status===204)return null;
  return res.json();
 }
 function acceptSession(data){
  if(typeof data?.access_token!=='string'||!data.access_token)throw Error('Sessão inválida');
  token=data.access_token;
 }
 async function showAccess(){
  const access=await api('/rest/v1/rpc/av_session_access',{authorized:true,data:{}});
  const roles=[];
  if(access?.role==='advertiser')roles.push('Anunciante');
  if(access?.role==='subscriber')roles.push('Assinante'+(access.subscriber===true?' com acesso liberado':' sem assinatura ativa'));
  if(access?.reviewAdmin===true)roles.push('Administrador de verificação');
  get('pilot-role').textContent=roles.join(' · ')||'Conta autenticada, sem papel definido neste teste.';
  say('Sessão verificada no projeto de teste.');
  show('signed');
 }
 async function action(button,fn,errorMessage){
  if(busy)return;
  busy=true;button.disabled=true;say('Aguarde…');
  try{await fn();}catch{say(errorMessage);}
  finally{busy=false;button.disabled=false;}
 }
 get('accept').addEventListener('click',()=>action(get('accept'),async()=>{
  if(pendingSession){
   token=pendingSession;
   try{await api('/auth/v1/user',{method:'GET',authorized:true});}
   catch(error){token=null;pendingSession=null;throw error;}
   pendingSession=null;
  }else{
   if(!invite)return;
   acceptSession(await api('/auth/v1/verify',{data:{type:'invite',token_hash:invite}}));invite=null;
  }
  show('setup');say('Convite aceito. Defina uma senha só para este teste.');
 },'O convite está inválido, expirou ou já foi usado. Solicite um novo convite.'));
 get('setup-form').addEventListener('submit',e=>{
  e.preventDefault();
  if(!e.currentTarget.reportValidity())return;
  return action(e.submitter,async()=>{
   await api('/auth/v1/user',{method:'PUT',authorized:true,data:{password:get('new-password').value}});
   get('new-password').value='';
   try{await showAccess();}
   catch{show('signin');token=null;say('Senha definida. Entre de novo para confirmar a sessão.');}
  },'Não foi possível definir a senha. Tente novamente, sem reutilizar uma senha de outro serviço.');
 });
 get('signin-form').addEventListener('submit',e=>{
  e.preventDefault();
  if(!e.currentTarget.reportValidity())return;
  return action(e.submitter,async()=>{
   const email=get('email').value.trim(),password=get('password').value;
   get('password').value='';
   acceptSession(await api('/auth/v1/token?grant_type=password',{data:{email,password}}));
   try{await showAccess();}catch(err){token=null;throw err;}
  },'Não foi possível entrar. Confira os dados e se seu convite já foi aceito.');
 });
 get('logout').addEventListener('click',()=>action(get('logout'),async()=>{
  try{await api('/auth/v1/logout?scope=local',{authorized:true});}catch{}
  token=null;show('signin');say('Você saiu do ambiente de teste.');
 },'Não foi possível encerrar o acesso.'));
 if(invite||pendingSession)show('invite');
 else if(hash.has('type')||hash.has('error'))say('Convite inválido ou expirado. Solicite um novo convite.');
})();
