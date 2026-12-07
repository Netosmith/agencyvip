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
 const labels={photo:'Foto',document:'Documento',video:'Vídeo'};
 const kinds=Object.keys(labels), stages={staged:'Preparado para envio',pending:'Em análise',approved:'Aprovado',rejected:'Recusado'};
 const uuid='[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
 const validId=value=>typeof value==='string'&&new RegExp('^'+uuid+'$','i').test(value);
 let token=null,busy=false,advertiser=false,reviewer=false,actor=null,factor=null,ownsCase=false,canEnroll=false,qrUrl=null;
 const objectUrls=new Set();
 const flag=(id,msg)=>{get(id).textContent=msg;};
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
  if(!res.ok){
   const failure=new Error('Falha na solicitação');
   failure.status=res.status;
   const detail=await res.json().catch(()=>null);
   const code=detail?.error_code??res.headers.get('x-sb-error-code');
   if(typeof code==='string'&&/^[a-z0-9_]{1,64}$/.test(code))failure.code=code;
   throw failure;
  }
  if(res.status===204)return null;
  return res.json();
 }
 function acceptSession(data){
  if(typeof data?.access_token!=='string'||!data.access_token)throw Error('Sessão inválida');
  token=data.access_token;
 }
 async function showAccess(){
  const access=await api('/rest/v1/rpc/av_session_access',{authorized:true,data:{}});
  const user=await api('/auth/v1/user',{method:'GET',authorized:true});
  if(!validId(user?.id))throw Error('Conta inválida');
  actor=user.id;
  reviewer=access?.reviewAdmin===true&&access?.role!=='advertiser';
  factor=!reviewer&&access?.role!=='advertiser'&&Array.isArray(user.factors)?user.factors.find(f=>f.factor_type==='totp'&&f.status==='verified'&&validId(f.id))?.id:null;
  canEnroll=!reviewer&&!factor&&!access?.role&&user.app_metadata?.av_pilot_review_setup===true;
  clearEnrollment();
  get('mfa-pilot').hidden=!(factor||canEnroll);
  get('mfa-form').hidden=!factor;
  get('mfa-start').hidden=!canEnroll;
  flag('mfa-help',canEnroll?'Configure um aplicativo autenticador antes de acessar a fila.':'Abra seu aplicativo autenticador e digite o código da conta.');
  const roles=[];
  if(access?.role==='advertiser')roles.push('Anunciante');
  if(access?.role==='subscriber')roles.push('Assinante'+(access.subscriber===true?' com acesso liberado':' sem assinatura ativa'));
  if(reviewer)roles.push('Administrador de verificação');
  get('pilot-role').textContent=roles.join(' · ')||'Conta autenticada, sem papel definido neste teste.';
  say('Sessão verificada no projeto de teste.');
  advertiser=access?.role==='advertiser';
  get('photo-pilot').hidden=!advertiser;
  get('review-pilot').hidden=!reviewer;
  show('signed');
  if(advertiser){
   try{drawSample(get('photo-sample'),'FOTO FICTÍCIA');await refreshOwn();}
   catch{flag('photo-status','Não foi possível ler o status. Use Atualizar status para tentar de novo.');}
  }
  if(reviewer){
   try{await refreshReview();}
   catch{flag('review-status','Não foi possível carregar a fila. Tente atualizar.');}
  }
 }
 async function action(button,fn,errorMessage){
  if(busy)return;
  busy=true;button.disabled=true;say('Aguarde…');
  try{await fn();}catch{say(errorMessage);}
  finally{busy=false;button.disabled=false;}
 }


 function drawSample(canvas,title){
  const c=canvas.getContext('2d');
  if(!c)throw Error('Imagem indisponível');
  c.fillStyle='#f7f2ee';c.fillRect(0,0,640,300);
  c.fillStyle='#6d2c48';c.fillRect(24,24,592,252);
  c.fillStyle='#fff';c.textAlign='center';
  c.font='700 30px system-ui, sans-serif';c.fillText('AGENCY VIP',320,100);
  c.font='700 38px system-ui, sans-serif';c.fillText(title,320,166);
  c.font='23px system-ui, sans-serif';c.fillText('Amostra de homologação',320,218);
 }
 async function sample(kind){
  if(kind==='video'){
   const res=await fetch('./av-pilot-amostra.mp4?v=1',{cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
   if(!res.ok||res.headers.get('Content-Type')?.split(';')[0]!=='video/mp4')throw Error('Amostra indisponível');
   const body=await res.arrayBuffer();
   if(body.byteLength!==9185)throw Error('Amostra inválida');
   return new Blob([body],{type:'video/mp4'});
  }
  const canvas=document.createElement('canvas');
  canvas.width=640;canvas.height=300;
  drawSample(canvas,kind==='photo'?'FOTO FICTÍCIA':'DOCUMENTO FICTÍCIO');
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.85));
  if(!blob?.size||blob.type!=='image/jpeg'||blob.size>250000)throw Error('Amostra inválida');
  return blob;
 }
 function validKey(key,owner,kind){
  if(!validId(owner)||!kinds.includes(kind)||typeof key!=='string')return false;
  return new RegExp('^'+owner+'/'+kind+'/'+uuid+'[.]'+(kind==='video'?'(mp4|webm)':'jpg')+'$','i').test(key);
 }
 async function uploadSample(kind){
  const blob=await sample(kind);
  const key=await api('/rest/v1/rpc/av_prepare_capture',{authorized:true,data:{p_kind:kind,p_mime:blob.type}});
  if(!validKey(key,actor,kind))throw Error('Caminho inválido');
  const suffix=key.split('/').map(encodeURIComponent).join('/');
  const res=await fetch(project+'/storage/v1/object/agencyvip-verificacao/'+suffix,{
   method:'POST',headers:{apikey:publishable,Authorization:'Bearer '+token,'Content-Type':blob.type,'x-upsert':'false'},
   body:blob,cache:'no-store',referrerPolicy:'no-referrer',redirect:'error'
  });
  if(res.ok)return;
  if(res.status===400||res.status===409){
   const detail=await res.json().catch(()=>null);
   if(['Duplicate','KeyAlreadyExists','ResourceAlreadyExists'].includes(detail?.code)||['Duplicate','KeyAlreadyExists'].includes(detail?.error)||['the resource already exists','asset already exists'].includes(String(detail?.message??'').toLowerCase().trim().replace(/[.]$/,'')))return;
  }
  throw Error('Envio não confirmado');
 }
 async function refreshOwn(){
  if(!advertiser||!validId(actor))throw Error('Conta necessária');
  const filter='advertiser_id=eq.'+actor;
  const [verification,items]=await Promise.all([
   api('/rest/v1/av_verifications?select=submitted_at&'+filter,{method:'GET',authorized:true}),
   api('/rest/v1/av_verification_items?select=kind,state,reason&'+filter,{method:'GET',authorized:true})
  ]);
  if(!Array.isArray(verification)||!Array.isArray(items))throw Error('Status indisponível');
  ownsCase=!!verification[0]?.submitted_at;
  get('send-test').hidden=ownsCase;
  for(const kind of kinds){
   const item=items.find(i=>i.kind===kind);
   const state=Object.hasOwn(stages,item?.state)?stages[item.state]:'Ainda não enviado';
   flag('item-'+kind,state+(item?.state==='rejected'&&typeof item.reason==='string'?': '+item.reason.slice(0,300):''));
   get('retry-'+kind).hidden=!(ownsCase&&(item?.state==='rejected'||item?.state==='staged'));
  }
 }
 async function panelAction(button,status,fn,error){
  if(busy||!token)return;
  busy=true;button.disabled=true;get('logout').disabled=true;flag(status,'Aguarde…');
  try{await fn();}
  catch{flag(status,error);}
  finally{busy=false;button.disabled=false;get('logout').disabled=false;}
 }
 get('refresh-test').addEventListener('click',()=>panelAction(get('refresh-test'),'photo-status',async()=>{
  await refreshOwn();flag('photo-status','Status atualizado.');
 },'Não foi possível atualizar. Se a sessão expirou, entre de novo.'));
 get('send-test').addEventListener('click',()=>panelAction(get('send-test'),'photo-status',async()=>{
  if(!advertiser||ownsCase||get('send-test').hidden)return;
  for(const kind of kinds){
   flag('photo-status','Salvando amostra: '+labels[kind]+'…');
   await uploadSample(kind);
  }
  await api('/rest/v1/rpc/av_submit_captures',{authorized:true,data:{}});
  flag('photo-status','Os 3 itens fictícios foram enviados para análise. Nada foi publicado.');
  get('send-test').hidden=true;ownsCase=true;
  await refreshOwn().catch(()=>{});
 },'Não foi possível confirmar os três itens. Atualize o status antes de tentar novamente.'));
 for(const kind of kinds){
  const button=get('retry-'+kind);
  button.addEventListener('click',()=>panelAction(button,'photo-status',async()=>{
   if(!advertiser||!ownsCase||button.hidden)return;
   await uploadSample(kind);
   await api('/rest/v1/rpc/av_submit_captures',{authorized:true,data:{p_kind:kind}});
   flag('photo-status',labels[kind]+': novo envio para análise confirmado.');
   button.hidden=true;
   await refreshOwn().catch(()=>{});
  },'Não foi possível confirmar o reenvio. Atualize o status e tente de novo.'));
 }


 function clearEnrollment(){
  get('mfa-enrollment').hidden=true;
  get('mfa-qr').removeAttribute('src');get('mfa-qr').hidden=true;
  flag('mfa-secret','');
  get('mfa-code').value='';
  if(qrUrl){URL.revokeObjectURL(qrUrl);qrUrl=null;}
 }
 window.addEventListener('pagehide',clearEnrollment);
 window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
 get('mfa-start').addEventListener('click',()=>action(get('mfa-start'),async()=>{
  if(!canEnroll||!token||factor)return;
  const response=await api('/auth/v1/factors',{authorized:true,data:{factor_type:'totp',issuer:'Agency VIP Teste'}});
  if(!validId(response?.id)||!(/^[A-Z2-7]{16,128}$/.test(response?.totp?.secret??'')))throw Error('Configuração inválida');
  clearEnrollment();
  factor=response.id;
  const qr=response.totp.qr_code;
  if(typeof qr==='string'&&qr.length<250000&&qr.includes('<svg')&&qr.includes('</svg>')){
   qrUrl=URL.createObjectURL(new Blob([qr],{type:'image/svg+xml'}));
   get('mfa-qr').src=qrUrl;get('mfa-qr').hidden=false;
  }
  flag('mfa-secret',response.totp.secret);
  get('mfa-start').hidden=true;
  get('mfa-enrollment').hidden=false;
  get('mfa-form').hidden=false;
  say('Depois de cadastrar a conta no aplicativo, digite aqui o código de seis dígitos.');
 },'Não foi possível iniciar a configuração. Tente entrar novamente.'));
 get('mfa-form').addEventListener('submit',e=>{
  e.preventDefault();
  const code=get('mfa-code').value.trim();
  get('mfa-code').value='';
  if(!factor||!(/^[0-9]{6}$/.test(code)))return;
  return action(e.submitter,async()=>{
   const route='/auth/v1/factors/'+factor;
   const challenge=await api(route+'/challenge',{authorized:true,data:{}});
   if(!validId(challenge?.id))throw Error('Desafio inválido');
   acceptSession(await api(route+'/verify',{authorized:true,data:{challenge_id:challenge.id,code}}));
   clearEnrollment();
   await showAccess();
   if(!reviewer)say('Código verificado. Esta conta não tem permissão para analisar itens.');
  },'Código não confirmado. Use o código atual do aplicativo autenticador.');
 });
 function releasePreviews(){
  get('review-items').replaceChildren();
  for(const url of objectUrls)URL.revokeObjectURL(url);
  objectUrls.clear();
 }
 async function refreshReview(){
  if(!reviewer)throw Error('Acesso indisponível');
  releasePreviews();
  const list=await api('/rest/v1/av_verification_items?select=advertiser_id,kind,object_key,state&state=eq.pending&order=updated_at.asc&limit=30',{method:'GET',authorized:true});
  if(!Array.isArray(list))throw Error('Fila indisponível');
  const pending=list.filter(row=>row.state==='pending'&&row.advertiser_id!==actor&&validKey(row.object_key,row.advertiser_id,row.kind));
  for(const row of pending)showReview(row);
  flag('review-status',pending.length?(pending.length===30?'Mostrando os 30 primeiros itens.':pending.length+' item(ns) em análise.'):'Não há itens em análise.');
 }
 function showReview(row){
  const el=(tag,text)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=text;return x;};
  const box=el('article'),preview=el('div'),open=el('button','Ver amostra privada');
  const form=el('div'),approve=el('button','Aprovar item'),reject=el('button','Recusar item');
  const reason=el('textarea'),label=el('label','Motivo da recusa');
  for(const btn of [open,approve,reject])btn.type='button';
  open.className='quiet';reject.className='quiet';
  reason.rows=2;reason.maxLength=300;
  label.append(reason);form.append(approve,label,reject);form.hidden=true;
  box.append(el('h4',labels[row.kind]+' · Caso '+row.advertiser_id.slice(0,8)),open,preview,form);
  get('review-items').append(box);
  open.addEventListener('click',()=>panelAction(open,'review-status',async()=>{
   if(!reviewer)return;
   const res=await fetch(project+'/functions/v1/av-review-capture',{
    method:'POST',headers:{apikey:publishable,Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({key:row.object_key}),cache:'no-store',referrerPolicy:'no-referrer',redirect:'error'
   });
   const wanted=row.kind==='video'?(row.object_key.endsWith('.webm')?'video/webm':'video/mp4'):'image/jpeg';
   if(!res.ok||res.headers.get('Content-Type')?.split(';')[0]!==wanted)throw Error('Amostra indisponível');
   const blob=await res.blob();
   if(!blob.size||blob.size>400000||blob.type.split(';')[0]!==wanted)throw Error('Amostra inválida');
   const url=URL.createObjectURL(blob);objectUrls.add(url);
   const media=el(row.kind==='video'?'video':'img');
   if(row.kind==='video'){media.controls=true;media.playsInline=true;media.preload='metadata';}
   else media.alt='Amostra de '+labels[row.kind].toLowerCase();
   media.addEventListener(row.kind==='video'?'loadedmetadata':'load',()=>{
    if(!box.isConnected)return;
    form.hidden=false;flag('review-status','Confira a amostra antes de decidir.');
   },{once:true});
   media.addEventListener('error',()=>{
    URL.revokeObjectURL(url);objectUrls.delete(url);
    if(!box.isConnected)return;
    preview.replaceChildren();open.hidden=false;flag('review-status','Não foi possível abrir a amostra.');
   },{once:true});
   media.src=url;preview.append(media);open.hidden=true;
  },'Não foi possível abrir a amostra privada. Confira a sessão e a configuração do acesso.'));
  function decision(yes,btn){
   if(form.hidden||!reviewer)return;
   const note=reason.value.trim();
   if(!yes&&!note){flag('review-status','Escreva o motivo antes de recusar.');reason.focus();return;}
   return panelAction(btn,'review-status',async()=>{
    await api('/rest/v1/rpc/av_decide_capture',{authorized:true,data:{p_advertiser:row.advertiser_id,p_kind:row.kind,p_object_key:row.object_key,p_approve:yes,p_reason:yes?null:note}});
    releasePreviews();
    await refreshReview().catch(()=>{});
    flag('review-status',yes?'Item aprovado.':'Item recusado. O anunciante pode reenviar apenas esse item.');
   },'Não foi possível confirmar a decisão. Atualize a fila antes de tentar novamente.');
  }
  approve.addEventListener('click',()=>decision(true,approve));
  reject.addEventListener('click',()=>decision(false,reject));
 }
 get('refresh-review').addEventListener('click',()=>panelAction(get('refresh-review'),'review-status',refreshReview,'Não foi possível carregar a fila. Tente atualizar.'));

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
   try{acceptSession(await api('/auth/v1/token?grant_type=password',{data:{email,password}}));}
   catch(err){
    token=null;
    if(err.code==='invalid_credentials')say('E-mail ou senha não foram aceitos. Confira a senha desta conta e se o navegador não preencheu outra.');
    else if(err.code==='email_not_confirmed')say('O e-mail ainda não está confirmado nesta conta de teste.');
    else if(err.status===429)say('Muitas tentativas em pouco tempo. Aguarde um pouco antes de tentar novamente.');
    else say('Não foi possível verificar o login agora. Se persistir, fale com o responsável pelo piloto.');
    return;
   }
   try{await showAccess();}catch{token=null;show('signin');say('A senha foi aceita, mas não foi possível carregar as permissões do piloto.');}
  },'Não foi possível entrar no piloto agora.');
 });
 get('logout').addEventListener('click',()=>action(get('logout'),async()=>{
  try{await api('/auth/v1/logout?scope=local',{authorized:true});}catch{}
  token=null;advertiser=false;reviewer=false;actor=null;factor=null;ownsCase=false;canEnroll=false;
  clearEnrollment();
  releasePreviews();
  for(const id of ['photo-pilot','mfa-pilot','review-pilot','send-test',...kinds.map(k=>'retry-'+k)])get(id).hidden=true;
  for(const kind of kinds)flag('item-'+kind,'Carregando…');
  for(const id of ['photo-status','review-status'])flag(id,'');
  get('mfa-code').value='';
  show('signin');say('Você saiu do ambiente de teste.');
 },'Não foi possível encerrar o acesso.'));
 if(invite||pendingSession)show('invite');
 else if(hash.has('type')||hash.has('error'))say('Convite inválido ou expirado. Solicite um novo convite.');
})();
