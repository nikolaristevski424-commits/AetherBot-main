/* Aether officer MDT — guild-scoped CAD API, role-checked server-side. */
import { getPlayerSnapshot, matchesPlayer } from './mapModel.js';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let guildId=null, permissions=null, selectedRecord=null, queryTimer=null, loading=false;
let cached=null, epoch=0, refreshAgain=false, latestState=null;
const base=()=>`/cad/api/guilds/${encodeURIComponent(guildId)}/mdt`;
async function send(url,options={}){
  const response=await fetch(url,{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(12000),...options,headers:{'Content-Type':'application/json',...(options.headers||{})}});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw Error(result.error||`Request rejected (${response.status})`);
  return result;
}
function notice(message,error=false){const target=$('mdtNotice');if(!target)return;target.textContent=message;target.dataset.error=String(error);target.hidden=!message;}
function fmtTime(n){return n?new Date(n).toLocaleString():'—';}
function tag(kind){return kind==='vehicle'?'VEHICLE':'PERSON';}
function age(ts){if(!ts)return '—';return Math.max(0,Math.round((Date.now()-ts)/60000))+' min ago';}
function card(label,meta,body,actions='',style=''){
  const css=['bolo-urgent','bolo-normal'].includes(style) ? ' '+style : '';
  return `<article class="mdt-result${css}"><div class="mdt-result-head"><div><strong>${esc(label)}</strong><span>${esc(meta)}</span></div>${actions}</div><p>${esc(body||'No details available.')}</p></article>`;
}
function render(){
  if(!cached)return;
  const {records=[],bolos=[],assignedCalls=[]}=cached;
  const players=getPlayerSnapshot(latestState).players.filter(p=>matchesPlayer(p,$('mdtSearch').value));
  $('mdtRecordCount').textContent=records.length;
  $('mdtBoloCount').textContent=bolos.length;
  $('mdtPlayerCount').textContent=players.length;
  $('mdtAssignmentCount').textContent=assignedCalls.length;
  const alertBox=$('mdtActiveAlerts');
  const matchingBolos=bolos.filter(b=>records.some(r=>{
    const subject=String(r.subject||'').trim().toLowerCase();
    const plate=String(r.plate||'').trim().toLowerCase();
    const target=String(b.subject||'').trim().toLowerCase();
    return target && (subject===target || (plate && plate===target));
  })).slice(0,5);
  alertBox.hidden=!matchingBolos.length;
  alertBox.innerHTML=matchingBolos.map(b=>`<article class="mdt-match-alert">
    <strong>⚠ ACTIVE BOLO MATCH — ${esc(b.subject)}</strong>
    <p>${esc(b.details)}</p>
    <small>${esc(b.location||'Location unknown')} • ${esc(b.priority||'normal').toUpperCase()} priority</small>
  </article>`).join('');
  const recordList=$('mdtRecordList');
  recordList.innerHTML=records.length?records.map(r=>card(r.subject,`${tag(r.kind)} • ${r.id.slice(0,8).toUpperCase()}${r.plate?' • '+r.plate:''}`,
    [r.description,r.robloxUsername&&'Roblox: '+r.robloxUsername,r.notes].filter(Boolean).join(' · '),`<button class="mdt-mini-button" data-record="${esc(r.id)}">View / edit</button>`)).join(''):
    '<p class="mdt-empty">No matching fictional records. Create one for your roleplay community.</p>';
  const boloList=$('mdtBoloList');
  boloList.innerHTML=bolos.length?bolos.map(b=>card(b.subject,`${b.priority.toUpperCase()} ${tag(b.kind)} • ${b.id.slice(0,8).toUpperCase()} • Expires ${fmtTime(b.expiresAt)}`,
    `${b.details}${b.location?' · Last known: '+b.location:''}`, `<button class="mdt-mini-button mdt-clear" data-bolo="${esc(b.id)}">Clear</button>`,b.priority==='urgent'?'bolo-urgent':'bolo-normal')).join(''):
    '<p class="mdt-empty">No active BOLOs.</p>';
  $('mdtPlayerList').innerHTML=players.length?players.map(p=>card(p.player||'Player',
    `${p.team||'Unknown team'} • ${p.callsign||'No callsign'} • ${age(p.lastSeenAt)}`,
    `${p.location||'Location not available'}${p.robloxId?' · Roblox ID: '+p.robloxId:''}`)).join(''):
    '<p class="mdt-empty">No matching players in a fresh ER:LC snapshot.</p>';
  $('mdtAssignedList').innerHTML=assignedCalls.length?assignedCalls.map(c=>card(c.title||'Call',`${c.id.slice(0,8).toUpperCase()} • ${c.priority} • ${c.status}`,
    `${c.location||'Unknown location'}${c.details?' · '+c.details:''}`)).join(''):
    '<p class="mdt-empty">No calls assigned to your unit right now.</p>';
  $('mdtSearchCount').textContent=`${records.length} records • ${bolos.length} BOLOs • ${players.length} players`;
  const baseStatus=cached.base||{};
  const voice=baseStatus.voice?.connected ? 'Voice: connected' : 'Voice: not connected';
  const text=baseStatus.textChannelId ? 'Text: configured' : 'Text: set /cad dispatch-channel first';
  $('mdtBaseStatus').textContent=`${voice} • ${text}`;
  $('mdtBaseSend').disabled=!baseStatus.textChannelId;
  const history=cached.bulletins||[];
  $('mdtBaseHistory').innerHTML=history.length?history.slice(0,12).map(b=>card(
    b.actorName||'Dispatcher',new Date(b.at).toLocaleString(),b.message)).join('')
    :'<p class="mdt-empty">No transmissions yet. Bulletins are visible only to authorized dispatch staff.</p>';
}
export function clearMdt(){
  ++epoch;
  clearTimeout(queryTimer);
  guildId=permissions=cached=latestState=null;
  loading=refreshAgain=false;
  startNew();
  $('mdtBoloForm').reset();
  $('mdtBaseForm').reset();
  $('mdtBaseSend').disabled=true;
  for(const id of ['mdtRefreshButton','mdtArchiveRecord','mdtRecordSubmit','mdtBoloSubmit']) $(id).disabled=false;
  $('mdtSearch').value='';
  $('mdtActiveAlerts').hidden=true;
  for(const id of ['mdtActiveAlerts','mdtSearchCount','mdtUnitLabel','mdtRecordList','mdtPlayerList','mdtBoloList','mdtAssignedList','mdtBaseHistory','mdtBaseStatus']) $(id).replaceChildren();
  for(const id of ['mdtRecordCount','mdtBoloCount','mdtPlayerCount','mdtAssignmentCount']) $(id).textContent='—';
  notice('');
}
export async function refreshMdt(){
  if(!guildId)return;
  if(loading){refreshAgain=true;return;}
  loading=true;
  const requestedEpoch=epoch;
  const requestedSearch = $('mdtSearch').value.trim();
  $('mdtRefreshButton').disabled=true;
  try{
    const result=await send(base()+'?q='+encodeURIComponent(requestedSearch));
    if(requestedEpoch!==epoch || requestedSearch !== $('mdtSearch').value.trim()) return;
    cached=result;render();notice('');
  }catch(e){if(requestedEpoch===epoch)notice(e.message,true);}
  finally{
    if(requestedEpoch===epoch){
      loading=false;$('mdtRefreshButton').disabled=false;
      if(refreshAgain || requestedSearch!==$('mdtSearch').value.trim()) queueMicrotask(refreshMdt);
      refreshAgain=false;
    }
  }
}
export function renderMdt(data){
  const currentId=data?.guild?.id;
  if(!currentId)return;
  if(currentId!==guildId)clearMdt();
  latestState=data.state;
  permissions=data.permissions;
  $('mdtCreateBolo').hidden=!permissions?.dispatch;
  $('mdtRecordEditor').hidden=!permissions?.dispatch;
  if(currentId!==guildId){
    guildId=currentId;cached=null;selectedRecord=null;$('mdtSearch').value='';
    for (const id of ['mdtRecordList','mdtPlayerList','mdtBoloList','mdtAssignedList','mdtBaseHistory']) {
      $(id).replaceChildren();
      const p=document.createElement('p');p.className='mdt-empty';p.textContent='Loading this server’s CAD records...';$(id).append(p);
    }
    for (const id of ['mdtRecordCount','mdtBoloCount','mdtPlayerCount','mdtAssignmentCount']) $(id).textContent='—';
    $('mdtBaseStatus').textContent='Checking Base Dispatch for selected server...';
    void refreshMdt();
  }
  $('mdtUnitLabel').textContent=(data.state.units||[]).find(u=>u.userId===data.currentUserId)?.callsign||'Your officer workspace';
  if (cached && data.currentUserId) {
    cached.assignedCalls = (data.state.calls || []).filter(c => c.status !== 'closed' && (c.assignedUnitIds || []).includes(data.currentUserId)).slice(-20);
    render();
  }
}
function startNew(){selectedRecord=null;$('mdtRecordForm').reset();$('mdtRecordFormHeading').textContent='Create a roleplay record';$('mdtRecordSubmit').textContent='Save record';$('mdtArchiveRecord').hidden=true;}
function editRecord(record){selectedRecord=record;$('mdtRecordFormHeading').textContent=`Edit ${record.kind} record`;
  for(const key of ['kind','subject','description','robloxUsername','plate','notes']){const field=$('mdt_'+key);if(field)field.value=record[key]||'';}
  $('mdtRecordSubmit').textContent='Save changes';$('mdtArchiveRecord').hidden=!permissions?.manager;
  $('mdtRecordEditor').scrollIntoView({behavior:'smooth',block:'start'});
}
function bind(){
  if(!$('mdtSearch'))return;
  $('mdtSearch').addEventListener('input',()=>{clearTimeout(queryTimer);queryTimer=setTimeout(refreshMdt,240);});
  $('mdtRefreshButton').addEventListener('click',refreshMdt);
  $('mdtNewRecord').addEventListener('click',startNew);
  $('mdtRecordList').addEventListener('click',e=>{const b=e.target.closest('[data-record]');if(!b)return;const record=cached?.records?.find(x=>x.id===b.dataset.record);if(record)editRecord(record);});
  async function submit(button,url,method,input,onSuccess){
    if(!guildId||button.disabled)return;
    const requestEpoch=epoch;
    button.disabled=true;
    try{
      const result=await send(url,{method,body:JSON.stringify(input)});
      if(epoch!==requestEpoch)return;
      const message=onSuccess(result);
      await refreshMdt();
      if(epoch===requestEpoch)notice(message);
    }catch(error){
      if(epoch===requestEpoch)notice(error.message,true);
    }finally{
      if(epoch===requestEpoch)button.disabled=button.id==='mdtBaseSend'&&!cached?.base?.textChannelId;
    }
  }
  $('mdtRecordForm').addEventListener('submit',e=>{
    e.preventDefault();
    const input={};for(const key of ['kind','subject','description','robloxUsername','plate','notes'])input[key]=$('mdt_'+key).value;
    const record=selectedRecord;
    void submit($('mdtRecordSubmit'),base()+'/records'+(record?'/'+encodeURIComponent(record.id):''),record?'PATCH':'POST',input,()=>{
      if(selectedRecord===record)startNew();
      return 'Roleplay record saved.';
    });
  });
  $('mdtArchiveRecord').addEventListener('click',()=>{
    if(!selectedRecord||!permissions?.manager||!window.confirm('Archive this fictional roleplay record?'))return;
    const record=selectedRecord;
    void submit($('mdtArchiveRecord'),base()+'/records/'+encodeURIComponent(record.id),'DELETE',{},()=>{
      if(selectedRecord===record)startNew();
      return 'Record archived.';
    });
  });
  $('mdtBaseForm').addEventListener('submit',e=>{
    e.preventDefault();
    const message=$('mdtBaseMessage').value.trim();
    void submit($('mdtBaseSend'),base()+'/base/bulletin','POST',{message},result=>{
      if($('mdtBaseMessage').value.trim()===message)$('mdtBaseMessage').value='';
      return result.voiceAlert?'Bulletin transmitted with a voice radio alert.':'Bulletin transmitted to Discord text dispatch.';
    });
  });
  $('mdtBoloForm').addEventListener('submit',e=>{
    e.preventDefault();
    const input={};for(const key of ['kind','subject','details','location','priority','expiresInHours'])input[key]=$('mdt_bolo_'+key).value;
    input.expiresInHours=Number(input.expiresInHours);
    void submit($('mdtBoloSubmit'),base()+'/bolos','POST',input,()=>{e.target.reset();return 'Roleplay BOLO issued.';});
  });
  $('mdtBoloList').addEventListener('click',e=>{
    const b=e.target.closest('[data-bolo]');if(!b||!window.confirm('Clear this BOLO?'))return;
    void submit(b,base()+'/bolos/'+encodeURIComponent(b.dataset.bolo)+'/clear','PATCH',{},()=> 'BOLO cleared.');
  });
  startNew();
}
bind();
