import {request,saveBlob} from './transport.mjs';
import {uid} from '../src/common.mjs';
import {sameValue,mergeFields} from '../src/merge.mjs';
import {confirmWorkspaceAction,startListLoad} from './pages.mjs';

const fields={title:'标题',purpose:'目的',materials:'材料',procedure:'步骤',results:'结果',discussion:'讨论',body:'正文'},element=id=>document.getElementById(id);
function node(tag,text){const item=document.createElement(tag);if(text!==undefined)item.textContent=text;return item;}
export function mountCollaboration(){
  const page=node('section');page.id='collaboration-page';page.className='workspace-page';page.hidden=true;page.tabIndex=-1;
  page.innerHTML=`<div class="dialog-header"><div><h1>实时协作文档</h1><p>与团队共同编辑文字；更新有短暂延迟，冲突时保留输入供核对。</p></div><a class="button secondary" href="#teams">团队与评阅</a></div><p class="cloud-warning">文档向所选团队开放，私人实验与原附件不会自动共享。请只填写已获授权的内容。成员昵称和正在编辑的字段对团队可见；此处不提供电子签署。</p><p id="collaboration-status" class="cloud-status" role="status" aria-live="polite"></p><label>团队<select id="collaboration-team"><option value="">选择团队</option></select></label><button id="collaboration-refresh" class="button secondary" type="button" data-optic="sync">刷新团队与文档</button><div id="collaboration-list" class="template-catalog"></div><form id="collaboration-create" hidden><h2>创建团队协作文档</h2><label>项目<select id="collaboration-project" required></select></label><label>标题<input id="collaboration-title-new" maxlength="200" required></label><label class="cloud-consent"><input id="collaboration-consent" type="checkbox" required>我确认此文档及后续文字面向整个团队，不包含未授权私人内容。</label><button class="button primary">创建空白协作文档</button></form><section id="collaboration-editor" hidden><h2 id="collaboration-heading"></h2><p id="collaboration-presence"></p><form id="collaboration-form"></form><div class="cloud-actions"><button id="collaboration-save" class="button primary" type="button" data-optic="write">立即保存</button><button id="collaboration-export" class="button secondary" type="button" data-optic="export">导出当前输入副本</button></div><section id="collaboration-conflict" hidden><h3>相同字段冲突，自动保存已暂停</h3><pre id="collaboration-conflict-text"></pre><button id="collaboration-use-remote" class="button secondary" type="button">冲突字段采用团队最新内容</button><button id="collaboration-keep-local" class="button secondary" type="button">保留我的冲突字段，重新提交</button></section><details><summary>最近 50 个版本（完整历史由服务器备份保留）</summary><label>版本<select id="collaboration-version"></select></label><button id="collaboration-version-show" type="button" class="button secondary" data-optic="history">查看此版本</button><pre id="collaboration-version-text"></pre><button id="collaboration-version-restore" type="button" class="button secondary" hidden data-optic="undo">将此版文字作为新的修改（不覆盖历史）</button></details></section>`;
  document.querySelector('main').append(page);const navigation=node('button','实时协作');navigation.className='nav-button';navigation.id='nav-collaboration';navigation.dataset.view='collaboration';navigation.onclick=()=>window.ColorLensNotebook.openPage('collaboration').catch(error=>toast(error.message,true));element('nav-archive').before(navigation);const mobile=navigation.cloneNode(true);mobile.removeAttribute('id');mobile.onclick=navigation.onclick;document.querySelector('.mobile-nav').append(mobile);
  page.querySelector('h1').id='collaboration-title-label';
  page.setAttribute('aria-labelledby','collaboration-title-label');
  const conflictBody=node('div');conflictBody.id='collaboration-conflict-text';
  element('collaboration-conflict-text').replaceWith(conflictBody);
  const conflictActions=node('div');conflictActions.className='cloud-actions';
  conflictActions.append(element('collaboration-use-remote'),element('collaboration-keep-local'));
  conflictBody.after(conflictActions);
  element('collaboration-form').before(element('collaboration-conflict'));
  const teamPicker=element('collaboration-team'),pickerLabel=teamPicker.parentElement;
  const picker=node('div');picker.className='collaboration-picker';
  pickerLabel.before(picker);picker.append(pickerLabel,element('collaboration-refresh'));
  const discard=node('button','放弃本窗口未提交输入');discard.type='button';discard.className='button secondary';element('collaboration-export').after(discard);
  discard.onclick=()=>guarded(async()=>{
    if(saving||deciding){status('正在核对保存结果，请稍候。');return;}
    const id=record?.id;
    deciding=true;
    clearTimeout(timer);
    try{
      if(!await confirmWorkspaceAction(page,'放弃本窗口输入','将舍弃本窗口尚未提交的内容。已经提交的修改仍保留在团队历史中。',discard)
        || record?.id!==id || saving)return;
      pending=null;conflict=null;dirty=false;
      if(record){base=record;setValues(record.data);}
      showConflict();
      status('已放弃本窗口尚未提交的输入。');
    }finally{
      deciding=false;
      if(record?.id===id&&dirty&&!conflict&&!pending&&!page.hidden)timer=setTimeout(()=>guarded(save),1200);
    }
  });
  for(const field of ['title','body','purpose','materials','procedure','results','discussion']){const wrapper=node('label',fields[field]),input=node(field==='title'?'input':'textarea');input.id='collaboration-'+field;input.maxLength=field==='title'?200:20000;if(field==='title')input.required=true;else input.rows=field==='body'?8:3;input.addEventListener('focus',()=>{focus=field;});wrapper.append(input);element('collaboration-form').append(wrapper);}
  const back=node('button','返回文档列表');back.id='collaboration-back';back.type='button';back.className='button secondary';back.onclick=()=>guarded(()=>window.ColorLensNotebook.openPage('collaboration'));element('collaboration-heading').before(back);element('collaboration-heading').tabIndex=-1;element('collaboration-editor').style.scrollMarginTop='140px';
  let record=null,base=null,conflict=null,pending=null,dirty=false,saving=null,polling=false,timer=null,focus='',blocked=false,historical=null;
  let viewSequence=0,listSequence=0,versionSequence=0,conflictPreview='',deciding=false;
  const status=message=>{element('collaboration-status').textContent=message;};
  const values=()=>Object.fromEntries(Object.keys(fields).map(field=>[field,element('collaboration-'+field).value]));
  const writable=()=>record&&['owner','editor'].includes(record.role)&&!blocked;
  const guarded=operation=>Promise.resolve().then(operation).catch(error=>{if([401,403,404].includes(error.status)){blocked=true;renderPermissions();}status(error.message+' 当前未提交输入仍保留，可主动导出。');});
  function renderPermissions(){discard.disabled=Boolean(saving);discard.setAttribute('aria-describedby','collaboration-status');for(const field of Object.keys(fields))element('collaboration-'+field).disabled=!writable();element('collaboration-save').disabled=!writable()||Boolean(conflict);element('collaboration-keep-local').disabled=!writable();element('collaboration-use-remote').disabled=!writable();}
  function showConflict(){
    element('collaboration-conflict').hidden=!conflict;
    const local=conflict?values():null;
    const entries=conflict?conflict.fields.map(field=>[field,local[field],conflict.remote.data[field]]):[];
    const preview=JSON.stringify(entries);
    if(conflictPreview!==preview){
      conflictPreview=preview;
      const sections=entries.map(([field,localText,remoteText])=>{
        const section=node('section');section.className='collaboration-conflict-field';
        const columns=node('div');columns.className='collaboration-conflict-columns';
        for(const [name,text] of [['我的输入',localText],['团队最新版本',remoteText]]){
          const column=node('div');
          column.append(node('h5',name),node('pre',text||'（空）'));columns.append(column);
        }
        section.append(node('h4',fields[field]),columns);
        return section;
      });
      conflictBody.replaceChildren(...sections);
    }
    renderPermissions();
  }
  function renderRecord(){element('collaboration-editor').hidden=!record;element('collaboration-list').hidden=Boolean(record);if(!record)return;element('collaboration-create').hidden=true;element('collaboration-heading').textContent=record.data.title+' · v'+record.revision;element('collaboration-presence').textContent=record.presence.map(member=>(member.display_name||member.username)+' · '+member.id.slice(0,8)+(member.field?' 正在查看/编辑 '+fields[member.field]:' 正在阅读')).join('；')||'尚无近期在线成员';const select=element('collaboration-version'),previous=select.value;select.replaceChildren();for(const version of record.versions){const option=node('option',`v${version.revision} · ${version.actor_name} · ${version.created_at}`);option.value=version.revision;select.append(option);}if(record.versions.some(item=>String(item.revision)===previous))select.value=previous;renderPermissions();}
  function setValues(data){for(const field of Object.keys(fields))if(element('collaboration-'+field).value!==data[field])element('collaboration-'+field).value=data[field];}
  async function receive(remote){
    if(!record||remote.id!==record.id||remote.revision<record.revision)return;
    if(remote.revision!==base.revision){const merged=mergeFields(base.data,values(),remote.data,Object.keys(fields));setValues(merged.data);if(merged.conflicts.length){conflict={fields:merged.conflicts,remote};status('检测到同字段冲突，暂停自动保存。请核对后选择。');}else{base=remote;conflict=null;dirty=!sameValue(merged.data,remote.data);}record=remote;}
    else record=remote;
    renderRecord();showConflict();
  }
  async function save(){
    if(deciding)throw new Error('请先完成当前协作确认。');
    clearTimeout(timer);if(saving)return saving;if(!dirty&&!pending)return;if(conflict)throw new Error('请先解决协作字段冲突，或导出输入副本。');if(!writable())throw new Error('当前角色不能保存协作文档。');
    const documentId=record.id;
    saving=(async()=>{
      try{
        while((dirty||pending)&&record?.id===documentId){
          if(conflict)throw new Error('请先解决协作字段冲突，或导出输入副本。');
          if(!writable())throw new Error('当前角色不能保存协作文档。');
          if(!pending)pending={id:documentId,base_revision:base.revision,operation_id:uid(),data:values()};
          const operation=pending;status('正在保存团队修改，请保留当前页面…');
          try{
            const result=await request('/api/collaboration/save',operation,{signal:AbortSignal.timeout(20000)});
            if(record?.id!==documentId)return;
            const local=values();pending=null;record=result;base=result;
            const merged=mergeFields(operation.data,local,result.data,Object.keys(fields));setValues(merged.data);dirty=!sameValue(merged.data,result.data);conflict=merged.conflicts.length?{fields:merged.conflicts,remote:result}:null;
            renderRecord();showConflict();status(dirty?'正在保存后续修改…':'已保存团队版本 '+result.revision+'；私人实验未改变。');
          }catch(error){
            if(error.detail?.remote){pending=null;await receive(error.detail.remote);}
            else if(error.status===409){pending=null;await receive(await request('/api/collaboration/open',{id:operation.id}));}
            throw error;
          }
        }
      }finally{saving=null;renderPermissions();}
    })();renderPermissions();return saving;
  }
  element('collaboration-form').oninput=()=>{
    if(!writable())return;
    dirty=true;clearTimeout(timer);
    if(conflict){showConflict();status('待解决字段冲突，当前输入已保留在页面。');return;}
    status('有未提交修改，等待自动保存…');timer=setTimeout(()=>guarded(save),1200);
  };
  element('collaboration-form').onsubmit=event=>{event.preventDefault();guarded(save);};
  async function listing(){
    const id=teamPicker.value,ticket=++listSequence,container=element('collaboration-list');
    container.replaceChildren();element('collaboration-create').hidden=true;
    container.removeAttribute('aria-busy');
    if(!id){container.append(node('p','选择团队后查看协作文档。'));return;}
    const finish=startListLoad(container);
    let result;
    try {
      result=await request('/api/collaboration/list',{team_id:id});
    } catch(error) {
      if(ticket!==listSequence)return;
      const message=node('div');
      message.className='template-empty';
      const details=node('p','文档列表读取失败。'+error.message);
      details.setAttribute('role','status');
      const retry=node('button','重新读取文档');
      retry.className='button secondary';
      retry.type='button';
      retry.onclick=()=>{
        if(document.activeElement===retry)element('collaboration-refresh').focus({preventScroll:true});
        return listing();
      };
      message.append(details,retry);
      container.append(message);
      return;
    } finally {
      if(ticket===listSequence)finish();
    }
    if(ticket!==listSequence)return;
    const projects=element('collaboration-project');
    projects.replaceChildren(...result.projects.map(project=>new Option(project.title,project.id)));
    element('collaboration-create').hidden=!['owner','editor'].includes(result.role)||!result.projects.length;
    for(const item of result.documents){
      const article=node('article');
      article.className='template-card';
      const button=node('button','打开协作');
      button.type='button';
      button.className='button secondary';
      button.dataset.documentId=item.id;
      button.setAttribute('aria-label','打开协作：'+item.title);
      button.onclick=()=>guarded(()=>window.ColorLensNotebook.openPage('collaboration',item.id));
      article.append(node('h3',item.title),node('p','v'+item.revision+' · '+item.updated_at),button);
      container.append(article);
    }
    if(!result.documents.length)container.append(node('p',result.projects.length?'这个团队暂无协作文档。':'这个团队暂无协作文档。请先在团队页面创建项目。'));
  }

  function clearVersion() {
    versionSequence++;
    historical=null;
    element('collaboration-version-text').textContent='';
    element('collaboration-version-restore').hidden=true;
  }

  function closeDocument() {
    record=base=conflict=pending=null;
    dirty=blocked=false;
    focus='';
    clearVersion();
    renderRecord();
    showConflict();
  }

  async function open(id) {
    const ticket=++viewSequence;
    await save();
    if(ticket!==viewSequence)return;
    listSequence++;
    closeDocument();
    element('collaboration-create').hidden=true;
    element('collaboration-list').replaceChildren();
    element('collaboration-list').removeAttribute('aria-busy');
    status(id?'正在读取协作文档…':'正在读取团队…');
    const previous=teamPicker.value;
    const [teams,opened]=await Promise.all([
      request('/api/teams'),
      id ? request('/api/collaboration/open',{id}) : null,
    ]);
    if(ticket!==viewSequence)return;
    teamPicker.replaceChildren(new Option('选择团队',''),...teams.items.map(team=>new Option(team.name,team.id)));
    if(opened) {
      record=base=opened;
      teamPicker.value=opened.team_id;
      setValues(opened.data);
      renderRecord();
      showConflict();
      element('collaboration-editor').scrollIntoView({block:'start'});
      element('collaboration-heading').focus({preventScroll:true});
    } else {
      if(teams.items.some(team=>team.id===previous))teamPicker.value=previous;
      await listing();
    }
    if(ticket===viewSequence)status('协作文字仅面向已加入团队，后台页面暂停轮询。');
  }
  teamPicker.onchange=()=>guarded(async()=>{
    const ticket=++viewSequence;
    try {await save();}
    catch(error){if(ticket===viewSequence && record)teamPicker.value=record.team_id;throw error;}
    if(ticket!==viewSequence)return;
    closeDocument();
    await listing();
    if(ticket===viewSequence)status('协作文字仅面向已加入团队，后台页面暂停轮询。');
  });
  element('collaboration-refresh').onclick=()=>guarded(()=>open(record?.id));
  element('collaboration-create').onsubmit=event=>{event.preventDefault();guarded(async()=>{await save();const created=await request('/api/collaboration/create',{team_id:element('collaboration-team').value,project_id:element('collaboration-project').value,data:{title:element('collaboration-title-new').value},consent:element('collaboration-consent').checked});element('collaboration-consent').checked=false;element('collaboration-title-new').value='';await window.ColorLensNotebook.openPage('collaboration',created.id);});};
  element('collaboration-save').onclick=()=>guarded(save);element('collaboration-export').onclick=()=>saveBlob(new Blob([JSON.stringify({notice:'当前浏览器输入副本，不是完整团队备份或可信签署。',document_id:record?.id,base_revision:base?.revision,data:values()},null,2)],{type:'application/json'}),'ColorLens-collaboration-input.json');
  function resolve(useRemote){if(!conflict)return;const local=values(),merged=mergeFields(base.data,local,conflict.remote.data,Object.keys(fields));if(useRemote)for(const field of conflict.fields)merged.data[field]=conflict.remote.data[field];record=conflict.remote;base=record;setValues(merged.data);pending=null;conflict=null;dirty=!sameValue(merged.data,record.data);showConflict();status('已选择冲突内容；保留本地时需再次保存并接受并发检查。');}
  element('collaboration-use-remote').onclick=()=>resolve(true);
  element('collaboration-keep-local').onclick=event=>guarded(async()=>{
    const expected=conflict,invoker=event.target.closest('button');
    if(!expected||!writable())return;
    if(!await confirmWorkspaceAction(page,'保留我的冲突字段','将本地文字作为新版本提交。团队旧版本会保留。',invoker)
      || conflict!==expected || !writable())return;
    resolve(false);
    await save();
  });
  const versionPicker=element('collaboration-version');
  versionPicker.onchange=clearVersion;
  element('collaboration-version-show').onclick=async()=>{
    if(!record || !versionPicker.value)return;
    clearVersion();
    const ticket=versionSequence,id=record.id,revision=Number(versionPicker.value);
    const preview=element('collaboration-version-text');
    preview.textContent='正在读取版本…';
    try {
      const version=await request('/api/collaboration/version',{id,revision});
      if(ticket!==versionSequence || record?.id!==id || version.document_id!==id || version.revision!==revision)return;
      historical=version;
      preview.textContent=JSON.stringify(historical,null,2);
      element('collaboration-version-restore').hidden=!writable();
    } catch(error) {
      if(ticket===versionSequence)preview.textContent='版本读取失败。'+error.message;
    }
  };
  element('collaboration-version-restore').onclick=event=>guarded(async()=>{
    if(!writable() || historical?.document_id!==record.id || String(historical.revision)!==versionPicker.value)return;
    const version=historical;
    const currentRevision=record.revision;
    if(!await confirmWorkspaceAction(page,'应用历史版本','将当前预览的文字作为新版本保存。已有版本均可在历史中查看。',event.target.closest('button'))
      || !writable() || historical!==version || record.revision!==currentRevision)return;
    setValues(version.data);
    dirty=true;
    await save();
  });
  setInterval(()=>{
    if(page.hidden||document.hidden||!record||saving||polling||blocked||pending||deciding)return;
    const ticket=viewSequence,id=record.id;
    polling=true;
    guarded(async()=>{
      try {
        const remote=await request('/api/collaboration/poll',{id,field:focus},{signal:AbortSignal.timeout(10000)});
        if(ticket!==viewSequence||deciding)return;
        await receive(remote);
        if(dirty&&!conflict)await save();
      } catch(error) {
        if(ticket===viewSequence)throw error;
      } finally {
        polling=false;
      }
    });
  },2500);
  window.addEventListener('beforeunload',event=>{if(dirty||pending||saving){event.preventDefault();event.returnValue='';}});
  return {open,flush:save,leave(){
    viewSequence++;
    listSequence++;
    clearVersion();
  }};
}
