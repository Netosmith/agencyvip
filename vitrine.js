(() => {
'use strict';
const get=id=>document.getElementById(id);
const stateLabels={GO:'Goiás',MG:'Minas Gerais',SP:'São Paulo'};
const data=[
 ['01','mulheres','GO','Rio Verde','Setor Central',27,-17.79,-50.92,'Clássico','Um perfil de exemplo com um jeito direto e acolhedor.',[100,150,200,300,500],true],
 ['02','homens','GO','Goiânia','Setor Bueno',32,-16.68,-49.26,'Editorial','Um perfil de exemplo com apresentação discreta.',[120,170,250,350,550],false],
 ['03','trans','SP','São Paulo','Bela Vista',24,-23.55,-46.63,'Contemporâneo','Um perfil de exemplo com visual contemporâneo.',[130,190,260,390,580],true],
 ['04','mulheres','SP','Campinas','Cambuí',41,-22.91,-47.06,'Elegante','Um perfil de exemplo com apresentação leve.',[110,180,240,360,530],false],
 ['05','homens','MG','Uberlândia','Santa Mônica',36,-18.92,-48.28,'Minimalista','Um perfil de exemplo com apresentação minimalista.',[100,160,220,330,510],true],
 ['06','trans','MG','Belo Horizonte','Savassi',52,-19.92,-43.94,'Expressivo','Um perfil de exemplo com identidade expressiva.',[150,210,290,430,650],false]
].map(([id,gender,state,city,district,age,lat,lon,style,blurb,rates,featured],i)=>({id,gender,state,city,district,age,lat,lon,style,blurb,rates,featured,i,name:'Modelo '+id,low:Math.min(...rates)}));
const currency=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const fmt=n=>currency.format(n);
const cityKey=p=>p.state+'|'+p.city;
const el=(tag,txt,cls)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=txt;if(cls)n.className=cls;return n;};
const f=get('av-catalog-filters'), input=name=>f.elements.namedItem(name);
const age=get('age-dialog');
const read=(where,key)=>{try{return window[where].getItem(key)}catch{return null}};
const write=(where,key,val)=>{try{window[where].setItem(key,val)}catch{}};
function theme(style){
 const val=style==='dark'?'dark':'light';
 document.documentElement.dataset.avColor=val;
 document.querySelectorAll('[data-av-theme]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.avTheme===val)));
 write('localStorage','agencyvip-vitrine-theme',val);
}
theme(read('localStorage','agencyvip-vitrine-theme'));
document.querySelectorAll('[data-av-theme]').forEach(b=>b.addEventListener('click',()=>theme(b.dataset.avTheme)));
function openSite(ok){
 get('site').hidden=!ok;get('blocked').hidden=ok;
 if(age.open)age.close();
}
age.addEventListener('cancel',e=>e.preventDefault());
get('adult').addEventListener('click',()=>{write('sessionStorage','agencyvip-vitrine-adult','yes');openSite(true);});
get('minor').addEventListener('click',()=>{write('sessionStorage','agencyvip-vitrine-adult','no');openSite(false);});
const allow=read('sessionStorage','agencyvip-vitrine-adult');
if(allow==='yes'||allow==='no')openSite(allow==='yes');else age.showModal();

function gallery(d){
 const holder=get('vt-art-'+d.i).content.firstElementChild.cloneNode(true), art=holder.querySelector('svg');
 let active=0,start=null;
 const prev=el('button','‹'),next=el('button','›'),number=el('span','1 de 5');
 prev.type=next.type='button';prev.setAttribute('aria-label','Prévia anterior de '+d.name);next.setAttribute('aria-label','Próxima prévia de '+d.name);
 number.setAttribute('aria-live','polite');
 const bar=el('div',null,'vt-deck');bar.append(prev,number,next);holder.append(bar);
 const variants=[[0,1,'#ead9dd'],[8,1.08,'#e0d2df'],[-9,1.15,'#e1e6df'],[15,1,'#f1dec9'],[-14,1.07,'#dce5ed']];
 function set(n){active=(n+5)%5;const [rot,scale,accent]=variants[active];art.style.transform='rotate('+rot+'deg) scale('+scale+')';if(active)holder.style.setProperty('--accent',accent);else holder.style.setProperty('--accent',d.i===0?'#ead9dd':get('vt-art-'+d.i).content.firstElementChild.style.getPropertyValue('--accent'));number.textContent=(active+1)+' de 5';}
 prev.addEventListener('click',()=>set(active-1));next.addEventListener('click',()=>set(active+1));
 holder.addEventListener('touchstart',e=>{start=e.changedTouches[0].clientX},{passive:true});
 holder.addEventListener('touchend',e=>{if(start==null)return;const dx=e.changedTouches[0].clientX-start;if(Math.abs(dx)>40)set(active+(dx<0?1:-1));start=null;},{passive:true});
 return holder;
}
function card(d){
 const node=get('vt-card').content.firstElementChild.cloneNode(true);
 node.querySelector('.portfolio-art').replaceWith(gallery(d));
 const copy=node.querySelector('.portfolio-copy'),name=copy.querySelector('h3'),blurb=copy.querySelector('p');
 name.textContent=d.name;blurb.textContent=d.blurb;
 name.after(el('p',d.city+' / '+d.district,'vt-location'));blurb.after(el('p','A partir de '+fmt(d.low),'vt-price'));
 const link=node.querySelector('a');link.href='./?perfil='+d.id;link.setAttribute('aria-label','Ver '+d.name+' em nova aba');
 return node;
}
function profile(id){
 document.querySelector('#vitrine').hidden=true;
 const page=get('vt-profile');page.hidden=false;
 const d=data.find(p=>p.id===id);
 const back=el('a','Voltar à vitrine','vt-return');back.href='./#vitrine';
 page.append(back);
 if(!d){page.append(el('h1','Perfil não encontrado'),el('p','Volte para a vitrine e abra um dos perfis de demonstração.'));return;}
 const header=el('header');
 header.append(el('div','Perfil de demonstração • 18+','eyebrow'),el('h1',d.name),el('p',d.blurb),el('p',d.city+' / '+d.district+' · '+d.age+' anos','vt-location'),el('p','A partir de '+fmt(d.low),'vt-price'));
 const visual=el('div',null,'portfolio-card');visual.append(gallery(d));
 const prices=el('section',null,'vt-detail'),dl=el('dl');
 ['15 minutos','1 hora','2 horas','Pernoite','Viagens'].forEach((label,i)=>dl.append(el('dt',label),el('dd',fmt(d.rates[i]))));
 prices.append(el('h2','Valores ilustrativos'),dl,el('p','Não há oferta real, contato ou pagamento nesta prévia.'));
 const info=el('section',null,'vt-detail');info.append(el('h2','Sobre o perfil'),el('p',d.style+'. Ficha ilustrativa, sem contato, agenda ou vínculo com pessoas reais.'),el('p','Mídias privadas, verificação e avaliações não fazem parte deste endereço.'));
 page.append(header,visual,prices,info);
 document.title=d.name+' | Agency VIP';
}
let locationHint=null, geoRequest=0;
function options(sel,def,list,val){
 sel.replaceChildren(new Option(def,''));
 for(const [value,label] of list)sel.append(new Option(label,value));
 sel.value=[...sel.options].some(o=>o.value===val)?val:'';
}
function updateCities(){
 const st=input('estado').value,gen=input('genero').value,sel=input('cidade'),old=sel.value;
 const matches=data.filter(p=>(!st||p.state===st)&&(!gen||p.gender===gen));
 const pairs=[...new Map(matches.map(p=>[cityKey(p),p.city])).entries()].sort((a,b)=>a[1].localeCompare(b[1],'pt-BR'));
 options(sel,'Todas',pairs,old);
}
function range(name,ageField=false){
 const raw=input(name).value.trim();
 if(!raw)return null;
 const val=Number(raw.includes(',')?raw.replace(/[.]/g,'').replace(',','.'):raw);
 return !Number.isFinite(val)||val<0||(ageField&&(val<18||val>55||!Number.isInteger(val)))?NaN:val;
}
function distance(a,b,x,y){
 const rad=Math.PI/180,deg=(d)=>d*rad;
 const s=Math.sin(deg(x-a)/2)**2+Math.cos(deg(a))*Math.cos(deg(x))*Math.sin(deg(y-b)/2)**2;
 return 6371*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,s))));
}
function render(){
 const st=input('estado').value,gen=input('genero').value,city=input('cidade').value;
 const min=range('precoMin'),max=range('precoMax'),a0=range('idadeMin',true),a1=range('idadeMax',true),length=+input('raio').value;
 const invalid=[min,max,a0,a1].some(Number.isNaN)||(min!=null&&max!=null&&min>max)||(a0!=null&&a1!=null&&a0>a1);
 const msg=get('av-filter-error');msg.hidden=!invalid;msg.textContent=invalid?'Confira os intervalos: o mínimo não deve superar o máximo. A idade vai de 18 a 55.':'';
 const list=data.filter(p=>(!st||p.state===st)&&(!gen||p.gender===gen)&&(!city||cityKey(p)===city)&&
  (invalid||((min==null||p.low>=min)&&(max==null||p.low<=max)&&(a0==null||p.age>=a0)&&(a1==null||p.age<=a1)))&&
  (!locationHint||distance(locationHint.lat,locationHint.lon,p.lat,p.lon)<=length));
 const featured=list.filter(p=>p.featured);
 get('vt-list').replaceChildren(...list.map(card));get('vt-featured').replaceChildren(...featured.map(card));
 get('av-filter-empty').hidden=list.length>0;get('vt-featured-empty').hidden=featured.length>0;
 get('av-filter-result').textContent=list.length===1?'1 perfil de exemplo':list.length+' perfis de exemplo';
}
const selected=new URLSearchParams(location.search);
if(selected.has('perfil'))profile(selected.get('perfil'));
else{
 options(input('estado'),'Todos',Object.entries(stateLabels),'');updateCities();render();
 f.addEventListener('submit',e=>e.preventDefault());
 f.addEventListener('change',e=>{if(['estado','genero'].includes(e.target.name))updateCities();render();});
 f.addEventListener('input',e=>{if(e.target.tagName==='INPUT')render();});
 const more=get('av-more-filters');
 more.addEventListener('click',()=>{
  const panel=get('av-filter-extra');panel.hidden=!panel.hidden;
  more.setAttribute('aria-expanded',String(!panel.hidden));
 });
 const geo=get('av-find-near'),geoStatus=get('av-geo-status'),say=s=>{geoStatus.hidden=!s;geoStatus.textContent=s;};
 function clearLocation(){geoRequest++;locationHint=null;geo.disabled=false;input('raio').disabled=true;geo.setAttribute('aria-pressed','false');say('');}
 geo.addEventListener('click',()=>{
  if(locationHint){clearLocation();render();return;}
  if(!navigator.geolocation){say('Localização indisponível. Use estado e cidade.');return;}
  const seq=++geoRequest;geo.disabled=true;say('Buscando sua localização…');
  navigator.geolocation.getCurrentPosition(pos=>{
   if(seq!==geoRequest)return;
   locationHint={lat:pos.coords.latitude,lon:pos.coords.longitude};
   geo.disabled=false;input('raio').disabled=false;geo.setAttribute('aria-pressed','true');
   say('Localização usada apenas neste navegador para estimar a distância.');render();
  },()=>{
   if(seq!==geoRequest)return;geo.disabled=false;say('Não foi possível obter sua localização. Use estado e cidade.');
  },{enableHighAccuracy:false,timeout:7000,maximumAge:0});
 });
 document.querySelectorAll('[data-clear-filters]').forEach(b=>b.addEventListener('click',()=>{f.reset();clearLocation();updateCities();render();}));
}
})();