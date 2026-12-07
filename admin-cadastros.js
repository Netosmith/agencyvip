(() => {
'use strict';
const root=document.getElementById('admin-cadastros');
if(!root||document.querySelector('meta[name="av-audience"]')?.content!=='admin')return;
const key='agencyvip-demo-admin-cadastros-v1';
const owner={id:'owner',name:'Proprietário (exemplo)',email:'proprietario@example.com',role:'owner',enabled:true,end:''};
const roles={owner:'Proprietário',admin:'Administrador',free:'Assinante grátis'};
const fake=/^[^\s@]+@(?:example[.](?:com|net|org)|[a-z0-9.-]+[.](?:example|test))$/i;
const validDate=s=>s===''||(/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s);
const zoned=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'});
const today=()=>{const p=Object.fromEntries(zoned.formatToParts(new Date()).map(x=>[x.type,x.value]));return [p.year,p.month,p.day].join('-');};
function records(){
 try{
  const data=JSON.parse(window.localStorage.getItem(key)||'[]');
  return Array.isArray(data)?data.filter(r=>r&&typeof r.id==='string'&&r.id!=='owner'&&typeof r.name==='string'&&r.name.length<=80&&fake.test(r.email)&&(r.role==='free'||r.role==='admin')&&typeof r.enabled==='boolean'&&validDate(r.end)).slice(0,300):[];
 }catch{return []}
}
function save(a){try{localStorage.setItem(key,JSON.stringify(a));return true}catch{return false}}
root.innerHTML='<section class="av-surface av-section av-cadastro-form"><h2>Cadastros de acesso</h2><p>Crie administradores e assinantes gratuitos para testar o fluxo.</p><p class="av-cad-note"><strong>Modo demonstração:</strong> use nomes e e-mails fictícios. Nada cria login real, envia convite ou faz cobrança. As mudanças ficam neste navegador.</p><form id="av-cad-form" class="av-demo-form" autocomplete="off"><label>Nome do cadastro<input name="name" type="text" maxlength="80" required placeholder="Ex.: Ana de teste"></label><label>E-mail fictício<input name="email" type="email" maxlength="140" required placeholder="ana@example.com" aria-describedby="av-cad-email-help"></label><p id="av-cad-email-help" class="av-cad-help">Use example.com, example.org, example.net ou um domínio .test.</p><label>Tipo de acesso<select name="role"><option value="admin">Administrador</option><option value="free">Assinante grátis</option></select></label><p id="av-cad-role-help" class="av-cad-help"></p><label id="av-cad-end" hidden>Válido até (opcional)<input name="end" type="date"></label><div class="av-cad-actions"><button id="av-cad-save" class="btn primary" type="submit">Criar cadastro</button><button id="av-cad-cancel" class="btn outline" type="button" hidden>Cancelar edição</button></div></form><p id="av-cad-status" class="av-status" role="status"></p></section>'+
'<section class="av-surface av-section" id="admin-cadastros-lista"><h2>Gerenciar cadastros</h2><div class="av-admin-find-fields"><label>Buscar por nome ou e-mail<input id="av-cad-search" type="search" autocomplete="off"></label><label>Filtrar tipo<select id="av-cad-filter"><option value="">Todos</option><option value="admin">Administradores</option><option value="free">Assinantes grátis</option></select></label></div><p id="av-cad-count" class="av-cad-help" role="status"></p><div id="av-cad-list" class="av-cad-list"></div></section>';
const g=id=>document.getElementById(id);
const form=g('av-cad-form'),field=n=>form.elements.namedItem(n),role=field('role'),status=g('av-cad-status');
let editing=null;
function say(message){status.textContent=message}
function syncRole(){
 const free=role.value==='free';
 g('av-cad-end').hidden=!free;
 field('end').disabled=!free;
 g('av-cad-role-help').textContent=free?'Simula o acesso da assinatura geral sem cobrança. Deixe a data em branco para não expirar. VIP Ouro continua separado.':'Simula acesso administrativo. No ambiente real, a conta exigirá autenticação em duas etapas.';
}
function stopEdit(){
 editing=null;form.reset();syncRole();
 g('av-cad-save').textContent='Criar cadastro';g('av-cad-cancel').hidden=true;
}
function editingRow(row){
 editing=row.id;
 field('name').value=row.name;field('email').value=row.email;role.value=row.role;field('end').value=row.end;syncRole();
 g('av-cad-save').textContent='Salvar alterações';g('av-cad-cancel').hidden=false;
 say('Editando '+row.name+'.');
 field('name').focus();
}
function node(tag,text,cls){
 const n=document.createElement(tag);if(cls)n.className=cls;if(text!==null)n.textContent=text;return n;
}
function button(label,handler){
 const b=node('button',label,'btn outline');b.type='button';b.addEventListener('click',handler);return b;
}
function keyText(s){return s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();}
function setAccess(id){
 const current=records(),row=current.find(r=>r.id===id);
 if(!row)return;
 if(!save(current.map(r=>r.id===id?{...r,enabled:!r.enabled}:r))){say('Não foi possível salvar nesta janela.');return;}
 render();say(row.name+(row.enabled?' teve o acesso pausado.':' teve o acesso reativado.'));
}
function render(){
 const list=g('av-cad-list'),term=keyText(g('av-cad-search').value.trim()),kind=g('av-cad-filter').value;
 const all=[owner,...records()];
 const show=all.filter(r=>(!kind||r.role===kind||(kind==='admin'&&r.role==='owner'))&&(!term||keyText(r.name+' '+r.email).includes(term)));
 const date=today();
 g('av-cad-count').textContent=show.length+' cadastro(s) encontrado(s).';
 list.replaceChildren();
 if(!show.length){list.append(node('p','Nenhum cadastro encontrado.'));return;}
 for(const row of show){
  const card=node('article',null,'av-cad-row'),main=node('div',null,'av-cad-data');
  const expired=row.role==='free'&&row.end&&row.end<date;
  const st=!row.enabled?'Pausado':expired?'Expirado':'Ativo';
  main.append(node('h3',row.name),node('p',row.email,'av-cad-mail'),node('p',roles[row.role]+' · '+st));
  if(row.role==='free')main.append(node('p',row.end?'Validade: '+row.end.split('-').reverse().join('/'):'Sem data de vencimento','av-cad-help'));
  const action=node('div',null,'av-cad-actions');
  if(row.role==='owner'){action.append(node('span','Conta protegida','av-cad-pinned'));}
  else{
   const edit=button('Editar',()=>editingRow(row));edit.setAttribute('aria-label','Editar '+row.name);
   const toggle=button(row.enabled?'Pausar':'Reativar',()=>setAccess(row.id));toggle.setAttribute('aria-label',toggle.textContent+' '+row.name);
   action.append(edit,toggle);
  }
  card.append(main,action);list.append(card);
 }
}
role.addEventListener('change',syncRole);
g('av-cad-cancel').addEventListener('click',()=>{stopEdit();say('Edição cancelada.');});
g('av-cad-search').addEventListener('input',render);
g('av-cad-filter').addEventListener('change',render);
form.addEventListener('submit',e=>{
 e.preventDefault();if(!form.reportValidity())return;
 const name=field('name').value.trim(), email=field('email').value.trim().toLowerCase(), kind=role.value;
 const end=kind==='free'?field('end').value:'';
 if(!name||name.length>80||!fake.test(email)||!['free','admin'].includes(kind)||!validDate(end)||end&&end<today()){
  say('Use um nome fictício, um e-mail de exemplo e, se indicar validade, uma data de hoje em diante.');return;
 }
 const current=records(),id=editing;
 if([owner,...current].some(r=>r.email.toLowerCase()===email&&r.id!==id)){say('Já existe um cadastro com esse e-mail.');return;}
 if(id&&!current.some(r=>r.id===id)){stopEdit();render();say('Este cadastro não está disponível para editar.');return;}
 if(!id&&current.length>=300){say('Limite de cadastros de demonstração alcançado.');return;}
 const next=id?current.map(r=>r.id===id?{...r,name,email,role:kind,end}:r):[...current,{id:crypto.randomUUID(),name,email,role:kind,end,enabled:true}];
 if(!save(next)){say('Não foi possível salvar nesta janela.');return;}
 stopEdit();render();say(id?'Cadastro atualizado na demonstração.':'Cadastro de '+(kind==='free'?'assinante grátis':'administrador')+' criado na demonstração.');
});
window.addEventListener('storage',e=>{if(e.key===key||e.key===null)render()});
syncRole();render();
})();