(() => {
 'use strict';
 const line=.30, maxTime=9500;
 function createRecorder(stream){
  const choices=['video/mp4','video/webm;codecs=vp8','video/webm'];
  const mime=choices.find(type=>MediaRecorder.isTypeSupported?.(type));
  const recorder=new MediaRecorder(stream,mime?{mimeType:mime,videoBitsPerSecond:1800000}:{videoBitsPerSecond:1800000});
  const parts=[];
  const done=new Promise((resolve,reject)=>{
   recorder.ondataavailable=e=>{if(e.data.size)parts.push(e.data);};
   recorder.onerror=()=>reject(Error('A gravação falhou neste navegador.'));
   recorder.onstop=()=>{
    const type=(recorder.mimeType||parts[0]?.type||'').split(';')[0];
    const blob=new Blob(parts,{type});
    if(!['video/webm','video/mp4'].includes(type)||!blob.size||blob.size>20*1024*1024){reject(Error('A câmera não gerou um vídeo válido.'));return;}
    resolve(blob);
   };
  });
  done.catch(()=>{});
  return {recorder,done};
 }
 function dimensions(width,height,max=960){
  const scale=Math.min(1,max/Math.max(width,height));
  return [Math.max(2,Math.floor(width*scale/2)*2),Math.max(2,Math.floor(height*scale/2)*2)];
 }
 function setupCrop(video){
  const canvas=document.createElement('canvas');
  if(typeof canvas.captureStream!=='function')return null;
  const top=Math.floor(video.videoHeight*line);
  const height=video.videoHeight-top;
  [canvas.width,canvas.height]=dimensions(video.videoWidth,height,720);
  const ctx=canvas.getContext('2d',{alpha:false});
  let frame=0,stream;
  if(!ctx)return null;
  function paint(){ctx.drawImage(video,0,top,video.videoWidth,height,0,0,canvas.width,canvas.height);}
  try{
   paint();
   stream=canvas.captureStream(24);
   const draw=()=>{paint();frame=requestAnimationFrame(draw);};
   frame=requestAnimationFrame(draw);
   return {stream,close(){cancelAnimationFrame(frame);stream.getTracks().forEach(track=>track.stop());}};
  }catch{cancelAnimationFrame(frame);stream?.getTracks().forEach(track=>track.stop());return null;}
 }
 let active=false;
 function open(kind,label){
  if(active)return Promise.resolve(null);
  if(!navigator.mediaDevices?.getUserMedia)return Promise.reject(Error('Câmera indisponível. Abra o link em um navegador com permissão para usar a câmera.'));
  const isVideo=kind==='video';
  if(isVideo&&typeof MediaRecorder!=='function')return Promise.reject(Error('Este navegador não grava vídeo pela câmera. Tente outro navegador. Não há envio pela galeria.'));
  const dialog=document.createElement('dialog');
  dialog.className='av-camera-dialog';
  dialog.setAttribute('aria-label',label);
  dialog.innerHTML='<header><strong>Câmera ao vivo</strong><button class="btn outline" type="button" data-cam="cancel">Fechar</button></header>'+
   '<div class="av-camera-instruction"></div><div class="av-camera-stage"><video muted playsinline autoplay></video>'+
   (isVideo?'<div class="av-camera-mask" aria-hidden="true"><span>PRIVADO</span></div><div class="av-camera-line" aria-hidden="true"></div><div class="av-camera-public-label" aria-hidden="true">RECORTE PÚBLICO</div>':'')+
   '</div><div class="av-camera-results" hidden></div><p class="av-micro" data-cam="status" role="status" aria-live="polite"></p><div class="av-camera-actions">'+
   '<button class="btn primary" type="button" data-cam="take" disabled></button><button class="btn outline" type="button" data-cam="flip" disabled>Trocar câmera</button>'+
   '<button class="btn outline" type="button" data-cam="redo" hidden>Refazer</button><button class="btn primary" type="button" data-cam="use" hidden>Usar captura</button></div>';
  const node=key=>dialog.querySelector('[data-cam="'+key+'"]');
  const video=dialog.querySelector('.av-camera-stage video'),stage=video.parentElement;
  const review=dialog.querySelector('.av-camera-results');
  dialog.querySelector('.av-camera-instruction').textContent=isVideo?'Mostre o corpo inteiro, da cabeça aos pés, com roupa. A linha separa a parte de cima, privada, da parte que poderá aparecer na prévia pública. Até 10 segundos, sem áudio.':kind==='document'?'Mostre o documento oficial inteiro e legível na câmera. Use somente um documento fictício nesta demonstração.':'Enquadre o corpo inteiro, rosto visível e papel com o nome Agency VIP e a data. Use roupa comum.';
  const take=node('take'),flip=node('flip'),redo=node('redo'),use=node('use'),status=node('status');
  const takeText=isVideo?'Começar a gravar':'Tirar foto';
  take.textContent=takeText;
  let facing=kind==='document'?'environment':'user',source=null,finished=false,opening=false,rec=null,crop=null,timer=0,result=null,renderUrls=[],approvedBox=null;
  return new Promise(resolve=>{
   const release=()=>{source?.getTracks().forEach(track=>track.stop());source=null;video.srcObject=null;};
   const clearUrls=()=>{for(const url of renderUrls)URL.revokeObjectURL(url);renderUrls=[];};
   function close(output){
    if(finished)return;
    finished=true;
    clearTimeout(timer);
    if(rec)for(const item of [rec.main,rec.publicRecorder]){if(item?.recorder.state==='recording'){try{item.recorder.stop();}catch{}}}
    crop?.close();release();clearUrls();
    document.removeEventListener('visibilitychange',onHidden);
    window.removeEventListener('pagehide',onHidden);
    dialog.close();dialog.remove();active=false;resolve(output);
   }
   function onHidden(event){if(event.type==='pagehide'||document.hidden)close(null);}
   function ready(){
    if(finished||opening||!source||!video.videoWidth||!video.videoHeight)return;
    take.disabled=flip.disabled=false;
    status.textContent='Câmera pronta.';
   }
   async function start(){
    if(finished||opening)return;
    opening=true;take.disabled=flip.disabled=true;
    release();stage.hidden=false;review.hidden=true;redo.hidden=use.hidden=true;
    take.hidden=flip.hidden=false;take.textContent=takeText;clearUrls();review.replaceChildren();result=null;approvedBox=null;
    status.textContent='Aguardando permissão da câmera…';
    try{
     const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:facing},width:{ideal:960},height:{ideal:720}},audio:false});
     if(finished){stream.getTracks().forEach(t=>t.stop());return;}
     source=stream;video.srcObject=source;
     await video.play();
    }catch(error){
     if(!finished){release();status.textContent=error?.name==='NotAllowedError'?'Permissão da câmera negada. Autorize a câmera no navegador e tente de novo.':'Não foi possível abrir a câmera. Confira se ela está conectada e disponível.';redo.hidden=false;}
    }finally{opening=false;ready();}
   }
   function showCapture(blob,publicBlob=null){
    result={blob,name:isVideo?(blob.type==='video/mp4'?'video-camera.mp4':'video-camera.webm'):'foto-camera.jpg'};
    if(publicBlob)result.publicBlob=publicBlob;
    release();stage.hidden=true;take.hidden=flip.hidden=true;redo.hidden=use.hidden=false;
    review.hidden=false;review.replaceChildren();
    function preview(caption,media){
     const section=document.createElement('section');
     const title=document.createElement('strong');title.textContent=caption;
     const item=document.createElement(isVideo?'video':'img');
     const url=URL.createObjectURL(media);renderUrls.push(url);
     item.src=url;if(isVideo){item.controls=true;item.playsInline=true;item.muted=true;}else item.alt='Prévia da foto de verificação';
     section.append(title,item);review.append(section);
    }
    preview(isVideo?'Original completo · privado':'Foto de conferência · privada',blob);
    if(publicBlob){
     preview('Prévia pública · somente abaixo da linha',publicBlob);
     const warning=document.createElement('p');warning.className='av-micro';
     warning.textContent='Assista ao recorte inteiro. Qualquer parte do rosto abaixo da linha ficará visível. Para não mostrar o rosto, mantenha-o acima da linha em toda a gravação. Deixe a opção desmarcada se quiser enviar só para verificação.';
     const confirm=document.createElement('label');confirm.className='av-camera-consent';
     approvedBox=document.createElement('input');approvedBox.type='checkbox';
     confirm.append(approvedBox,' Autorizo mostrar somente este recorte no meu perfil após a aprovação.');
     review.append(warning,confirm);
    }
    status.textContent=isVideo&&!publicBlob?'Gravação privada pronta. Neste navegador não foi possível gerar um recorte público.':'Confira a captura antes de continuar.';
   }
   async function takePhoto(){
    take.disabled=flip.disabled=true;
    try{
     const canvas=document.createElement('canvas');[canvas.width,canvas.height]=dimensions(video.videoWidth,video.videoHeight,1440);
     canvas.getContext('2d',{alpha:false}).drawImage(video,0,0,canvas.width,canvas.height);
     const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.88));
     if(finished)return;
     if(!blob)throw Error('Foto não gerada.');
     showCapture(blob);
    }catch{status.textContent='Não foi possível capturar a foto. Tente novamente.';ready();}
   }
   async function stopVideo(){
    if(!rec)return;
    const state=rec;rec=null;
    clearTimeout(timer);take.disabled=true;status.textContent='Preparando a prévia…';
    try{
     for(const item of [state.main,state.publicRecorder])if(item?.recorder.state==='recording')item.recorder.stop();
     const blob=await state.main.done;
     const publicBlob=state.publicRecorder?await state.publicRecorder.done.catch(()=>null):null;
     if(!finished)showCapture(blob,publicBlob);
    }catch{if(!finished){release();status.textContent='Não foi possível terminar a gravação. Tente outra vez.';redo.hidden=false;}}
    finally{crop?.close();crop=null;}
   }
   function beginVideo(){
    if(rec){stopVideo();return;}
    let main;
    try{
     main=createRecorder(source);
     main.recorder.start();
    }catch{status.textContent='Este navegador não conseguiu gravar da câmera.';return;}
    let publicRecorder=null;
    try{crop=setupCrop(video);if(crop){publicRecorder=createRecorder(crop.stream);publicRecorder.recorder.start();}}
    catch{crop?.close();crop=null;publicRecorder=null;}
    rec={main,publicRecorder};take.textContent='Parar gravação';flip.disabled=true;
    status.textContent='Gravando… o vídeo para sozinho antes de 10 segundos.';
    timer=setTimeout(stopVideo,maxTime);
   }
   active=true;document.body.append(dialog);
   try{dialog.showModal();}catch{dialog.remove();active=false;resolve(null);return;}
   video.addEventListener('loadedmetadata',ready);
   node('cancel').addEventListener('click',()=>close(null));
   dialog.addEventListener('cancel',e=>{e.preventDefault();close(null);});
   document.addEventListener('visibilitychange',onHidden);window.addEventListener('pagehide',onHidden);
   take.addEventListener('click',()=>{if(isVideo)beginVideo();else takePhoto();});
   flip.addEventListener('click',()=>{facing=facing==='user'?'environment':'user';start();});
   redo.addEventListener('click',start);
   use.addEventListener('click',()=>{
    if(!result)return;
    const output={blob:result.blob,name:result.name};
    if(approvedBox?.checked&&result.publicBlob)output.publicBlob=result.publicBlob;
    close(output);
   });
   start();
  });
 }
 window.AgencyVipCamera={open};
})();
