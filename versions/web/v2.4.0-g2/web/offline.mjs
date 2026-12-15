import './motion.mjs';
import {uid,sha,base64,unbase64,encoder} from '../src/common.mjs';
import {deriveKey,encryptBytes,decryptBytes} from '../src/sealed.mjs';
import {sameValue,mergeFields} from '../src/merge.mjs';
import {readVault,writeVault,deleteVault} from './vault-store.mjs';
import {request,getBytes,saveBlob} from './transport.mjs';
import {mountActionDialog} from './action-dialog.mjs';

window.COLORLENS={token:''};
const confirmAction=mountActionDialog();
const element=id=>document.getElementById(id),purpose='colorlens-offline-v1',fields=['title','date','operator','project','purpose','materials','procedure','results','discussion','body'];
let vault=null,key=null,salt=null,generation=0,selected=null,dirty=false,busy=false,serial=0,saving=Promise.resolve(),timer=null,idle=null,urls=[];
const status=message=>{element('offline-status').textContent=message;};
const note=()=>vault?.notes.find(item=>item.local_id===selected);
const guarded=operation=>Promise.resolve().then(operation).catch(error=>status(error.message));
function setBusy(value){busy=value;element('offline-workspace').inert=value;element('offline-locked').inert=value;}
function validate(value){if(value?.schema!=='colorlens-offline-data-1'||!value.account?.id||!/^[a-f0-9]{32}$/.test(value.account.id)||typeof value.origin!=='string'||!Array.isArray(value.notes)||value.notes.length>100||!value.blobs||value.notes.some(item=>!/^[a-f0-9]{32}$/.test(item.local_id)||!item.data||typeof item.data!=='object'))throw new Error('离线库数据结构无效。');return value;}
function persist(){
  const snapshot=JSON.stringify(vault),captured=serial;if(encoder.encode(snapshot).length>40*1048576)return Promise.reject(new Error('本机库最多 40 MB，请先导出并减少缓存；当前输入未清除。'));
  saving=saving.catch(()=>{}).then(async()=>{const envelope=await encryptBytes(encoder.encode(snapshot),key,salt,purpose);generation=await writeVault(envelope,generation);if(serial===captured)dirty=false;});return saving;
}
function changed(){dirty=true;serial++;clearTimeout(timer);timer=setTimeout(()=>guarded(async()=>{await persist();status('已保存到本机加密库；未同步的修改仍只在本机。');renderList();}),350);}
async function flush(){clearTimeout(timer);if(dirty)await persist();else await saving;}
function pending(item){return !item.base||!sameValue(item.data,item.base.data)||Boolean(item.pending_operation);}
function renderList(){const target=element('offline-notes');target.replaceChildren();for(const item of vault.notes){const button=document.createElement('button');button.type='button';button.textContent=item.data.title+' · '+(item.conflict?'待解决冲突':pending(item)?'待同步':'已缓存');button.dataset.localId=item.local_id;button.onclick=()=>guarded(async()=>{await flush();selected=item.local_id;renderEditor();});target.append(button);}if(!target.children.length)target.textContent='尚无缓存，联网选择记录或新建离线草稿。';}
function revokeUrls(){for(const url of urls)URL.revokeObjectURL(url);urls=[];}
function renderEditor(){
  revokeUrls();const item=note();element('offline-editor').hidden=!item;if(!item)return;
  const readOnly=Boolean(item.base&&(item.base.deleted||item.base.data.status!=='draft'));element('offline-note-state').textContent=(readOnly?'云端基准已完成/删除，仅只读。':'可离线编辑。')+(item.base?' · 基准云端版本 '+item.base.revision:' · 尚未在云端创建')+' · 正文图片标记不要随意删除。';
  for(const field of fields){element('offline-'+field).value=item.data[field]??'';element('offline-'+field).disabled=readOnly;}
  element('offline-note-form').querySelector('button').disabled=readOnly;
  const conflict=item.conflict;element('offline-conflict').hidden=!conflict;element('offline-conflict-text').textContent=conflict?conflict.conflict_fields.map(field=>field+'\n本地：'+String(item.data[field]??'')+'\n云端：'+String(conflict.remote.data[field]??'')).join('\n\n'):'';
  const attachments=element('offline-attachments');attachments.replaceChildren();for(const attachment of item.base?.attachments||item.source_attachments||[]){const row=document.createElement('article'),bytes=vault.blobs[attachment.sha256];const text=document.createElement('p');text.textContent=attachment.filename+' · '+(bytes?'已加密缓存':'未缓存原件，需联网从原实验查看');row.append(text);if(bytes){const download=document.createElement('button');download.type='button';download.textContent='下载此附件';download.onclick=()=>saveBlob(new Blob([unbase64(bytes)]),attachment.filename);row.append(download);if(/\.(png|jpe?g|webp)$/i.test(attachment.filename)){const image=document.createElement('img'),extension=attachment.filename.split('.').at(-1).toLowerCase(),url=URL.createObjectURL(new Blob([unbase64(bytes)],{type:extension==='jpg'?'image/jpeg':'image/'+extension}));urls.push(url);image.src=url;image.alt=attachment.filename;row.append(image);}}attachments.append(row);}
}
function armIdle(){clearTimeout(idle);if(vault)idle=setTimeout(()=>guarded(lock),5*60000);}
function showUnlocked(){element('offline-locked').hidden=true;element('offline-workspace').hidden=false;element('offline-account').textContent='仅同步到 '+vault.account.email+' · '+vault.origin+'；五分钟无操作自动锁定。';element('offline-auto').checked=Boolean(vault.auto_sync);element('offline-password').value='';element('offline-repeat').value='';renderList();renderEditor();armIdle();}
async function prepareOffline(){if(!('serviceWorker' in navigator))throw new Error('浏览器不支持离线页面；加密库已保留，但请勿依赖断网重开。');const registration=await navigator.serviceWorker.register('/offline-worker.js',{scope:'/'});await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(new Error('离线页面准备超时，请保持联网后重试。')),30000))]);if(registration.waiting)status('检测到离线页面更新。先保存并关闭此站所有窗口，再重新打开；不会自动刷新你的记录。');}
async function onlineIdentity(){const result=await request('/api/auth/me');if(!result.user?.email_verified)throw new Error('请先另开联网平台，用原邮箱完成登录；本机修改仍保留。');if(vault&&(result.user.id!==vault.account.id||vault.origin!==location.origin))throw new Error('当前云端账号或站点与此库不一致，拒绝上传；请登录原账号/原站点。');window.COLORLENS.token=result.csrf;return result.user;}
async function lock(){if(busy)return;await flush();vault=null;key=null;salt=null;selected=null;clearTimeout(idle);revokeUrls();for(const field of fields)element('offline-'+field).value='';element('offline-account').textContent='';element('offline-notes').replaceChildren();element('offline-cloud-notes').replaceChildren();element('offline-note-state').textContent='';element('offline-editor').hidden=true;element('offline-attachments').replaceChildren();element('offline-conflict-text').textContent='';element('offline-workspace').hidden=true;await lockedState();status('本机库已锁定。密码和明文不持久保存；请自行保管加密副本。');}
async function lockedState(){const stored=await readVault();generation=stored?.generation??0;element('offline-locked').hidden=false;element('offline-lock-heading').textContent=stored?'解锁本机库':'首次启用本机加密库（需先联网登录）';element('offline-repeat-label').hidden=Boolean(stored);element('offline-repeat').required=!stored;element('offline-consent-label').hidden=Boolean(stored);element('offline-consent').required=!stored;element('offline-unlock').textContent=stored?'解锁':'启用并缓存离线页面';}
element('offline-unlock-form').onsubmit=event=>{event.preventDefault();guarded(async()=>{setBusy(true);try{const stored=await readVault(),password=element('offline-password').value;if(stored){const opened=await decryptBytes(stored.envelope,password,purpose,40*1048576);vault=validate(JSON.parse(new TextDecoder().decode(opened.bytes)));key=opened.key;salt=opened.salt;generation=stored.generation;}else{if(password!==element('offline-repeat').value||!element('offline-consent').checked)throw new Error('请确认两次密码一致并授权本机保存。');const account=await onlineIdentity();salt=crypto.getRandomValues(new Uint8Array(16));key=await deriveKey(password,salt);vault={schema:'colorlens-offline-data-1',account,origin:location.origin,notes:[],blobs:{},auto_sync:false};generation=0;serial++;await persist();}showUnlocked();status('已解锁。离线库只在此浏览器；未缓存附件不会自动下载。');if(navigator.onLine)await prepareOffline();}finally{setBusy(false);}});};
element('offline-note-form').oninput=()=>{const item=note();if(!item||busy||item.base&&(item.base.deleted||item.base.data.status!=='draft'))return;for(const field of fields)item.data[field]=element('offline-'+field).value;changed();};
element('offline-note-form').onsubmit=event=>{event.preventDefault();guarded(async()=>{await flush();status('已保存到本机加密库；等待联网同步。');renderList();});};
element('offline-lock').onclick=()=>guarded(lock);
element('offline-new').onclick=()=>guarded(async()=>{await flush();const item={local_id:uid(),base:null,data:{title:'未命名离线实验',date:new Date(Date.now()+8*3600000).toISOString().slice(0,10),kind:'general',template:'free',status:'draft',tags:[],event_draft:'',...Object.fromEntries(fields.filter(field=>!['title','date'].includes(field)).map(field=>[field,'']))},pending_operation:null,conflict:null};if(vault.notes.length>=100)throw new Error('本机库最多 100 份记录。');vault.notes.push(item);selected=item.local_id;changed();await flush();renderList();renderEditor();status('已新建本机草稿，尚未上传。');});
element('offline-copy').onclick=()=>guarded(async()=>{await flush();const source=note();if(!source)return;if(vault.notes.length>=100)throw new Error('本机库最多 100 份记录。');const data={...structuredClone(source.data),title:source.data.title+'（离线副本）',body:(source.data.body||'').replace(/\[\[colorlens-image:[a-f0-9]{32}\]\]/g,'［图片保留在原记录/本机附件，未自动上传到此副本］'),status:'draft',template:'free',body_format:undefined,template_binding:undefined,template_values:{},template_checks:[],event_draft:''};const item={local_id:uid(),base:null,data,source_attachments:source.base?.attachments||source.source_attachments||[],pending_operation:null,conflict:null};vault.notes.push(item);selected=item.local_id;changed();await flush();renderList();renderEditor();});
element('offline-fetch-list').onclick=()=>guarded(async()=>{setBusy(true);try{await onlineIdentity();const result=await request('/api/notebook/backup-index'),select=element('offline-cloud-notes');select.replaceChildren();for(const item of result.entries.filter(entry=>!entry.deleted)){const option=document.createElement('option');option.value=item.id;option.textContent=item.data.title+' · v'+item.revision;select.append(option);}status('仅列出记录；请选择并主动缓存。');}finally{setBusy(false);}});
element('offline-pin').onclick=()=>guarded(async()=>{
  setBusy(true);try{
    await flush();await onlineIdentity();const id=element('offline-cloud-notes').value;if(!id)throw new Error('请先读取并选择云端记录。');
    const entry=await request('/api/notebook/entry/'+id),existing=vault.notes.find(item=>item.base?.id===entry.id);
    if(existing&&pending(existing))throw new Error('此记录有本地修改，不能被重新缓存覆盖；请先同步或另存副本。');if(!existing&&vault.notes.length>=100)throw new Error('本机库最多 100 份记录。');
    const downloaded={};if(element('offline-cache-files').checked){
      if(entry.attachments.reduce((sum,item)=>sum+item.size,0)>30*1048576)throw new Error('本次附件合计超过 30 MB，请减少缓存范围。');
      for(const attachment of entry.attachments){if(vault.blobs[attachment.sha256])continue;const bytes=await getBytes(attachment.id);if(bytes.length!==attachment.size||await sha(bytes)!==attachment.sha256)throw new Error('原附件校验失败，未替换缓存。');downloaded[attachment.sha256]=base64(bytes);}
    }
    const item={local_id:existing?.local_id||uid(),base:entry,data:structuredClone(entry.data),pending_operation:null,conflict:null},notes=existing?vault.notes.map(value=>value===existing?item:value):[...vault.notes,item],candidate={...vault,notes,blobs:{...vault.blobs,...downloaded}};
    if(encoder.encode(JSON.stringify(candidate)).length>40*1048576)throw new Error('本次缓存会超出本机库 40 MB，原库未改变。请减少记录或不勾选附件。');
    vault=candidate;selected=item.local_id;changed();await flush();renderList();renderEditor();status('记录已加密缓存。没有勾选的原件不会下载；现在可断网使用。');
  }finally{setBusy(false);}
});
element('offline-unpin').onclick=()=>guarded(async()=>{
  const item=note();
  if(!item||busy)return;
  const description=pending(item)?'此记录含未同步修改。移出前可导出加密副本。':'确认后，此记录将从本机加密库移出。';
  if(!await confirmAction('移出本机库',description)||busy||note()!==item)return;
  await flush();
  if(busy||note()!==item)return;
  vault.notes=vault.notes.filter(value=>value!==item);
  const used=new Set(vault.notes.flatMap(value=>(value.base?.attachments||value.source_attachments||[]).map(attachment=>attachment.sha256)));
  for(const digest of Object.keys(vault.blobs))if(!used.has(digest))delete vault.blobs[digest];
  selected=null;
  changed();
  await flush();
  renderList();renderEditor();status('记录已移出本机加密库。');
});
async function sync(){
  if(!vault||busy)return;setBusy(true);try{await flush();await onlineIdentity();let synchronized=0;for(const item of vault.notes){if(!pending(item)||item.conflict)continue;if(item.base&&(item.base.deleted||item.base.data.status!=='draft'))continue;
    if(!item.pending_operation){item.pending_operation={operation_id:item.base?uid():item.local_id,entry_id:item.base?.id??null,base_revision:item.base?.revision??0,data:structuredClone(item.data)};serial++;dirty=true;await persist();}
    const operation=item.pending_operation;let result;
    try{result=await request('/api/sync/apply',operation,{signal:AbortSignal.timeout(20000)});}catch(error){if(error.detail?.conflict_fields&&error.detail.remote){item.conflict=error.detail;serial++;dirty=true;await persist();continue;}throw error;}
    const unchanged=sameValue(item.data,operation.data);if(unchanged&&result.replayed)result.entry=await request('/api/notebook/entry/'+result.entry.id);item.base=result.entry;if(unchanged)item.data=structuredClone(result.entry.data);item.pending_operation=null;item.conflict=null;serial++;dirty=true;await persist();synchronized++;
  }renderList();renderEditor();status(`已确认同步 ${synchronized} 份；${vault.notes.filter(item=>item.conflict).length} 份待处理冲突。不会覆盖同字段冲突或绕过完成锁定。`);
  }finally{setBusy(false);}
}
element('offline-sync').onclick=()=>guarded(sync);element('offline-auto').onchange=()=>{vault.auto_sync=element('offline-auto').checked;changed();};window.addEventListener('online',()=>{if(vault?.auto_sync)guarded(sync);});
function resolveConflict(remoteChoice){const item=note();if(!item?.conflict)return;const remote=item.conflict.remote,merged=mergeFields(item.base?.data||{},item.data,remote.data,Object.keys(item.data));if(remoteChoice)for(const field of item.conflict.conflict_fields)merged.data[field]=remote.data[field];item.base=remote;item.data=merged.data;item.conflict=null;item.pending_operation=null;changed();renderList();renderEditor();status('冲突选择已保留本机，需再次同步后才写入云端。');}
element('offline-use-remote').onclick=()=>guarded(()=>resolveConflict(true));
element('offline-keep-local').onclick=()=>guarded(async()=>{
  const item=note(),conflict=item?.conflict;
  if(busy||!conflict)return;
  if(await confirmAction('保留本地文字','用刚查看的云端版本作为新基准。下次同步时会重新检查并发修改。')
    && !busy && note()===item && item.conflict===conflict)resolveConflict(false);
});
element('offline-export').onclick=()=>guarded(async()=>{const envelope=await encryptBytes(encoder.encode(JSON.stringify(vault)),key,salt,purpose);saveBlob(new Blob([JSON.stringify(envelope)],{type:'application/json'}),'ColorLens-offline-'+new Date().toISOString().slice(0,10)+'.clvault');status('已主动导出加密副本。请另行保存密码；本副本不等于全平台备份。');});
element('offline-import').onchange=()=>guarded(async()=>{if(await readVault())throw new Error('本机已有离线库。请先解锁并导出，不能直接覆盖。');const file=element('offline-import').files[0];if(!file)return;if(file.size>56*1048576)throw new Error('离线副本过大。');const envelope=JSON.parse(await file.text()),opened=await decryptBytes(envelope,element('offline-password').value,purpose,40*1048576),imported=validate(JSON.parse(new TextDecoder().decode(opened.bytes)));generation=await writeVault(envelope,0);vault=imported;key=opened.key;salt=opened.salt;showUnlocked();status('已在本机恢复加密库，未上传。只有原站点/原账号才能同步。');if(navigator.onLine)await prepareOffline();});
element('offline-delete').onclick=()=>guarded(async()=>{
  const field=element('offline-delete-confirm');
  if(field.value!=='删除本机离线库')throw new Error('请先输入“删除本机离线库”。');
  if(busy)return;
  const expectedGeneration=generation;
  if(!await confirmAction('清除本机离线库','确认后将永久清除此浏览器的加密库，包括其中未同步的修改。')||busy||generation!==expectedGeneration)return;
  if(vault)await lock();
  await deleteVault(expectedGeneration);
  field.value='';
  await lockedState();
  status('本机加密库已清除，云端资料没有删除。');
});
document.addEventListener('pointerdown',armIdle);document.addEventListener('keydown',armIdle);window.addEventListener('beforeunload',event=>{if(dirty||busy){event.preventDefault();event.returnValue='';}});guarded(lockedState);
