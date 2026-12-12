// No external assets. All project strings are inserted as text, including messages from agents.
export function mobilePage(nonce: string) {
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Harness Studio</title>
<style nonce="${nonce}">
:root{color-scheme:dark;background:#080c19;color:#eef3ff;font:16px system-ui}body{margin:auto;max-width:680px;padding:20px}b{color:#7aa2f7}h1{font-size:22px}h2{font-size:17px}section,article{margin:10px 0;padding:14px;border-radius:12px;background:#131c32;overflow-wrap:anywhere;white-space:pre-wrap}article{background:#0a0f1f;font-size:14px}button,input{box-sizing:border-box;font:inherit;padding:12px;border:1px solid #536485;border-radius:9px;margin:4px 4px 4px 0}button{background:#7aa2f7;color:#080c19;font-weight:600}input{background:#080c19;width:100%}small{color:#c2cae0}p{white-space:pre-wrap}
</style>
<h1><b>HS</b> Harness Studio</h1>
<section id="pair"><input type="password" autocomplete="off" id="key"><button id="connect"></button></section>
<p id="status" role="status"></p>
<main hidden><section><h2>Zero-Cota</h2><div id="log"></div><input maxlength="1600" id="question"><button id="ask"></button><button id="draft"></button></section>
<button id="refresh"></button><button id="end"></button><div id="feed"></div></main>
<script nonce="${nonce}">
const el=id=>document.getElementById(id), language=navigator.language.split('-')[0];
const words=({en:['Access key','Connect','Ask','Send draft','Refresh','Disconnect','Activity','Conversations','Review on desktop','Recommend approval','Decline','Unavailable or expired','Saved','Tasks'],es:['Clave','Conectar','Preguntar','Enviar borrador','Actualizar','Desconectar','Actividad','Conversaciones','Revisar en escritorio','Recomendar aprobación','Rechazar','No disponible o caducado','Guardado','Tareas']})[language]||['Chave de acesso','Conectar','Perguntar','Enviar rascunho','Atualizar','Desconectar','Atividades','Conversas','Revisar no desktop','Recomendar aprovação','Recusar','Indisponível ou expirado','Salvo','Tarefas'];
el('key').placeholder=words[0];
el('key').setAttribute('aria-label',words[0]);
el('question').placeholder=words[2]+' · Zero-Cota';
el('question').setAttribute('aria-label','Zero-Cota');
['connect','ask','draft','refresh','end'].forEach((id,i)=>el(id).textContent=words[i+1]);
let token='',previous='',timer;
function add(parent,tag,value){const node=document.createElement(tag);node.textContent=value;parent.append(node);return node}
async function api(action,body={}){
const r=await fetch('/api',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action,...body})});
if(!r.ok)throw Error();return r.json()
}
function failure(){el('status').textContent=words[11]}
async function refresh(){
const result=await api('status');
const feed=el('feed');feed.replaceChildren();
el('pair').hidden=true;document.querySelector('main').hidden=false;
el('status').textContent=result.name;
for(const card of result.cards){
const row=add(feed,'article',card.operation+' · '+card.paths.join(', ')+'\\n'+(card.detail||''));
add(row,'p',words[8]);
for(const action of ['recommend','decline'])add(row,'button',words[action==='recommend'?9:10]).onclick=()=>api(action,{id:card.id,runId:card.runId}).then(refresh).catch(failure)
}
for(const [key,title] of [['activity',6],['chats',7],['tasks',13]]){
 const box=add(feed,'section','');add(box,'h2',words[title]);
 for (const item of result[key])add(box,'article',item)
}
}
el('connect').onclick=async()=>{token=el('key').value.trim();el('key').value='';try{await refresh();clearInterval(timer);timer=setInterval(()=>refresh().catch(failure),10000)}catch{failure()}};
el('refresh').onclick=()=>refresh().catch(failure);
el('end').onclick=()=>{token='';location.reload()};
for(const action of ['ask','draft'])el(action).onclick=async()=>{
 const text=el('question').value.trim();if(!text)return;
 try{const result=await api(action,{text,previous,language});add(el('log'),'small',text);add(el('log'),'p',result.answer||words[12]);el('question').value='';if(action==='ask')previous=text}catch{failure()}
}
</script></html>`;
}
