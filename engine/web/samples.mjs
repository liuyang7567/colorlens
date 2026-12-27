import {request,saveBlob} from './transport.mjs';
import {confirmWorkspaceAction,startListLoad,workspaceAction} from './pages.mjs';
import {openSampleBatch} from './sample-batch.mjs';

const validId=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value);

function requireLinkedNote(sample,entryId) {
  const note=sample.linked_notes?.find(item=>item.id===entryId);
  if(!validId(entryId)||!note||note.deleted)throw new Error('这个实验已移入回收站或关联已解除，请刷新后核对。');
}

export function checkedSample(sample,id,entryId) {
  if(!validId(id)||sample?.id!==id)throw new Error('样本与所选记录不符，已停止打开。');
  if(entryId!==undefined)requireLinkedNote(sample,entryId);
  return sample;
}

export function storageLocation(sample) {
  if(!sample.box_id&&!sample.slot)return sample.status==='archived'?'已归档，未占用盒位':'未指定冻存盒位';
  const {box,slot}=sample;
  if(!box||box.id!==sample.box_id||!slot||!/^[A-P](?:[1-9]|1\d|2[0-4])$/.test(slot)||
     slot.charCodeAt(0)-65>=box.rows||Number(slot.slice(1))>box.columns)return '盒位资料不一致，请刷新样本后核对。';
  return [box.freezer,box.rack,box.name,slot].join(' / ');
}

// The ordinary notebook router owns page changes. Hand off a one-use origin only
// to the matching detail request, without copying a draft into a URL or storage.
export function createSampleTrace(read,notebook) {
  let pending=null,serial=0;

  async function verify(target) {
    const {sampleId,entryId}=target;
    if(!validId(sampleId)||!validId(entryId))throw new Error('样本或实验链接无效。');
    let sample;
    try { sample=await read('/api/samples/detail',{id:sampleId}); }
    catch(error) {
      if(error.status===403||error.status===404)throw new Error('样本不存在或已无权访问，请重新选择。');
      throw error;
    }
    return checkedSample(sample,sampleId,entryId);
  }

  async function follow(target,destination) {
    const ticket=++serial;
    const current=()=>ticket===serial&&target.current();
    if(!current())return false;
    try {
      await verify(target);
    } catch(error) {
      if(!current())return false;
      throw error;
    }
    if(!current())return false;
    if(destination==='note'){
      target.beforeOpen?.();
      return await notebook.openEntry(target.entryId) !== false;
    }
    pending=target;
    try {
      await notebook.openPage('samples',target.sampleId);
      return pending!==target&&ticket===serial;
    } finally {
      if(pending===target)pending=null;
    }
  }

  function consume(id) {
    if(!pending||pending.sampleId!==id)return null;
    const target=pending;
    pending=null;
    return target;
  }
  return {follow,consume};
}

const element=id=>document.getElementById(id);
const roleNames={owner:'本机用户',editor:'编辑者',reviewer:'评阅者（样本只读）',viewer:'只读成员'};
const actionNames={create:'登记',edit:'资料修订',consume:'领用',add:'补入',correct:'盘点校正',move:'移库',aliquot:'分装转出',retire:'耗尽归档',restore:'恢复'};
function node(tag,text,className){const result=document.createElement(tag);if(text!==undefined)result.textContent=text;if(className)result.className=className;return result;}
function option(value,label){const result=node('option',label);result.value=value;return result;}
function button(label,action){const result=node('button',label,'button secondary');result.type='button';result.onclick=action;return result;}
function metadataFields(prefix){return `<label>样本名称<input id="${prefix}-name" maxlength="120" required></label><label>类别<select id="${prefix}-kind"></select></label><label>来源（勿填写身份信息）<input id="${prefix}-origin" maxlength="200"></label><label>批次<input id="${prefix}-batch" maxlength="100"></label><label>采集日期<input id="${prefix}-collected_on" type="date"></label><label>备注<textarea id="${prefix}-notes" rows="3" maxlength="4000"></textarea></label>`;}
function locationFields(prefix){return `<label>冻存盒<select id="${prefix}-box"></select></label><label>孔位（如 A1，无盒时留空）<input id="${prefix}-slot" maxlength="3" pattern="[A-P]([1-9]|1[0-9]|2[0-4])" placeholder="A1"></label>`;}
export function mountSamples(){
  const page=node('section');page.id='samples-page';page.className='workspace-page';page.hidden=true;page.tabIndex=-1;page.setAttribute('aria-labelledby','samples-title');
  page.innerHTML=`<div class="dialog-header"><div><h1 id="samples-title">样本与冻存</h1><p>从样本编号到分装与领用，每次变化有据可查。</p></div><a href="#notebook" class="button secondary">返回我的实验</a></div>
    <p class="cloud-warning">此台账仅在本机记录样本与冻存位置。不会连接设备或共享私人笔记。</p>
    <p id="samples-status" class="cloud-status" role="status" aria-live="polite"></p><label>样本空间<select id="sample-workspace"><option value="private">我的私有样本</option></select></label><p id="sample-scope-label"></p><p id="sample-context" hidden></p>
    <div class="cloud-actions"><button id="sample-refresh" type="button" class="button secondary" data-optic="sync">刷新样本</button><button id="sample-new" type="button" class="button primary" data-optic="create">登记样本</button><button id="sample-box-new" type="button" class="button secondary" data-optic="create">新增冻存盒</button></div>
    <form id="sample-box-form" hidden><h2>新增冻存盒</h2><p>路径为“冰箱/库位 → 架/层 → 盒”，创建后路径与尺寸固定，避免旧孔位被重新解释。</p><div class="sample-fields"><label>冰箱 / 库位<input id="sample-box-freezer" maxlength="100" required></label><label>架 / 层<input id="sample-box-rack" maxlength="60" required></label><label>盒名称<input id="sample-box-name" maxlength="100" required></label><label>声明保存条件（非实测）<input id="sample-box-condition" maxlength="60" placeholder="如 -80 °C"></label><label>行数（A–P）<input id="sample-box-rows" type="number" min="1" max="16" value="9" required></label><label>列数（1–24）<input id="sample-box-columns" type="number" min="1" max="24" value="9" required></label></div><label id="sample-box-consent-label" class="cloud-consent"><input id="sample-box-consent" type="checkbox"> 我有权将这个位置登记到当前团队，所有团队成员可见。</label><div class="cloud-actions"><button class="button primary">保存冻存盒</button><button id="sample-box-cancel" type="button" class="button secondary">取消</button></div></form>
    <form id="sample-create-form" hidden><h2>登记新样本</h2><div class="sample-fields"><label>编号（空间内唯一，保存后固定）<input id="sample-create-code" maxlength="60" required></label>${metadataFields('sample-create')}<label>数量单位（保存后固定）<select id="sample-create-unit"></select></label><label>初始余量（最多 6 位小数）<input id="sample-create-quantity" type="text" inputmode="decimal" maxlength="16" value="0" required></label>${locationFields('sample-create')}</div><label id="sample-create-consent-label" class="cloud-consent"><input id="sample-create-consent" type="checkbox"> 我有权将以上样本资料登记到当前团队，所有团队成员可见。</label><div class="cloud-actions"><button class="button primary">保存样本</button><button id="sample-create-cancel" type="button" class="button secondary">取消</button></div></form>
    <section class="freezer-workspace" aria-labelledby="sample-map-heading"><div class="freezer-heading"><h2 id="sample-map-heading">冻存盒位图</h2><label>冻存盒<select id="sample-map-box"><option value="">请选择盒</option></select></label></div><p id="sample-map-description" class="cloud-status" role="status"></p><div class="sample-map-scroll" tabindex="0" aria-label="冻存盒位图，可横向滚动" hidden><div id="sample-map" class="sample-map"></div></div></section>
    <form id="sample-filter-form" class="sample-filters"><label>搜索编号 / 名称 / 批次 / 备注<input id="sample-query" maxlength="200" type="search"></label><label>状态<select id="sample-status-filter"><option value="active">使用中</option><option value="archived">已归档</option><option value="all">全部</option></select></label><button class="button secondary">筛选</button></form><p id="sample-count"></p><div id="sample-list" class="template-catalog"></div>
    <section id="sample-detail" hidden><div class="dialog-header"><h2 id="sample-detail-title"></h2><div class="cloud-actions"><button id="sample-detail-refresh" type="button" class="button secondary" data-optic="sync">刷新此样本</button><button id="sample-export" type="button" class="button secondary" data-optic="export">导出此样本 JSON</button></div></div><div class="cloud-actions" id="sample-detail-trace"></div><p id="sample-detail-summary"></p><dl id="sample-metadata" class="analysis-snapshot-meta"></dl><div id="sample-lineage"></div>
    <form id="sample-action-form"><h3>记录一次变化</h3><label>操作<select id="sample-action"><option value="consume">领用 / 消耗</option><option value="add">补入同一样本</option><option value="correct">盘点校正为指定余量</option><option value="move">移动 / 移出冻存盒</option><option value="edit">修订名称等资料</option><option value="retire">耗尽后归档（释放孔位）</option><option value="restore">恢复已归档样本</option></select></label><label id="sample-action-quantity-label">本次数量<input id="sample-action-quantity" type="text" inputmode="decimal" maxlength="16"></label><div id="sample-action-location" class="sample-fields">${locationFields('sample-action')}</div><div id="sample-action-metadata" class="sample-fields">${metadataFields('sample-edit')}</div><label>原因 / 用途（必填）<textarea id="sample-action-reason" rows="3" maxlength="2000" required></textarea></label><button class="button primary">保存流水</button></form>
    <details id="sample-aliquot-section"><summary>分装为新样本</summary><form id="sample-aliquot-form"><p>从当前余量扣除，再建立同单位的子样本。失败时两者一起回滚；不自动换算单位。母管即使余量为零也不会自动释放孔位。</p><div class="sample-fields"><label>子样本编号<input id="sample-aliquot-code" maxlength="60" required></label><label>子样本名称<input id="sample-aliquot-name" maxlength="120" required></label><label>转入子样本的数量<input id="sample-aliquot-quantity" type="text" inputmode="decimal" maxlength="16" required></label>${locationFields('sample-aliquot')}</div><label>分装原因<textarea id="sample-aliquot-reason" maxlength="2000" rows="2" required></textarea></label><button class="button primary">确认分装</button></form></details>
    <section id="sample-linked-experiments"><h3>关联实验</h3><p>只关联自己有权打开的私人实验，不向团队公开实验标题、编号、原文或附件。关联不修改实验完成锁定或样本余量。</p><div id="sample-note-links"></div><form id="sample-link-form"><label>搜索自己的已保存实验<input id="sample-note-query" maxlength="200" type="search"></label><button id="sample-find-notes" type="button" class="button secondary" data-optic="find">搜索实验</button><label>选择实验（最多前 40 条）<select id="sample-note-select" required></select></label><button class="button secondary">关联到此样本</button></form></section>
    <h3>不可覆盖的操作流水</h3><div id="sample-events"></div></section>`;
  document.querySelector('main').append(page);
  const navigation=button('样本与冻存',()=>window.ColorLensNotebook.openPage('samples').catch(error=>toast(error.message,true)));navigation.className='nav-button';navigation.id='nav-samples';navigation.dataset.view='samples';element('nav-archive').before(navigation);
  const mobile=button('样本与冻存',navigation.onclick);mobile.dataset.view='samples';document.querySelector('.mobile-nav').append(mobile);
  let workspace='private',settings=null,listing=null,current=null,context=null,dirty=false,noteSerial=0,viewSerial=0;
  let mapSerial=0,findSerial=0,origin=null,parked=false,sourceSerial=0;
  const notebook=window.ColorLensNotebook;
  const trace=createSampleTrace(request,notebook);
  const openFromPlate=target=>trace.follow(target,'samples');
  function openFromNote({entryId,sampleId}) {
    const token=viewSerial,serial=noteSerial;
    const stillHere=()=>{
      const note=notebook.getEntry();
      return token===viewSerial&&serial===noteSerial&&document.documentElement.dataset.workspaceView==='notebook'&&
        note?.id===entryId&&!note.deleted;
    };
    const previous=origin?.entryId===entryId&&origin.sampleId===sampleId&&origin.canReturn?.()?origin:null;
    return trace.follow({...previous,entryId,sampleId,current:stillHere},'samples');
  }
  const showError=error=>{status(error.message);toast(error.message,true);};
  const bar=node('div',undefined,'sample-trace-bar');
  bar.hidden=true;

  function returnButton(target) {
    return button(`返回排板 · 检测孔 ${target.well}`,async()=>{
      if(page.inert||target!==origin)return;
      if(!target.canReturn()){status('原板次已更改，请从排板复核重新选择。');return;}
      ++sourceSerial;
      parked=dirty;
      try {await target.back();}
      catch(error){showError(error);}
      finally {if(!page.hidden)parked=false;}
    });
  }

  function setOrigin(target) {
    origin=target;
    element('samples-status').before(bar);
    bar.replaceChildren();
    bar.hidden=!target?.back;
    if(target?.back)bar.append(returnButton(target),node('span','返回时保留原排板的输入和筛选。'));
  }

  async function openSource(value,note) {
    const token=viewSerial,ticket=++sourceSerial;
    const valid=()=>isCurrent(token)&&current===value&&ticket===sourceSerial&&!page.inert;
    if(!valid())return;
    try {
      requireLinkedNote(value,note.id);
      await trace.follow({sampleId:value.id,entryId:note.id,current:valid,beforeOpen:()=>{parked=dirty;}},'note');
    } catch(error) {
      if(valid())showError(error);
    } finally {
      if(!page.hidden&&ticket===sourceSerial)parked=false;
    }
  }

  function showLinks(value) {
    const links=element('sample-note-links');
    links.replaceChildren();
    for(const note of value.linked_notes){
      const paragraph=node('p');
      const label=note.title||'未命名实验';
      if(note.deleted||!validId(note.id))paragraph.append(node('span',`${label}（${note.deleted?'已移入回收站':'关联已失效'}）`));
      else {
        const action=button(`${origin?.entryId===note.id?'打开来源实验':'打开实验笔记'} · ${label}`,()=>openSource(value,note));
        action.dataset.entryId=note.id;
        paragraph.append(action);
      }
      if(validId(note.id))paragraph.append(button('解除我的关联',async event=>{
        if(current!==value||!await mayReplace(event.currentTarget)||current!==value)return;
        run(async()=>{
          const token=viewSerial;
          await request('/api/samples/link',{id:value.id,revision:value.revision,entry_id:note.id,active:false});
          if(!isCurrent(token)||current!==value)return;
          if(origin?.entryId===note.id&&!origin.back)setOrigin(null);
          await loadSample(value.id);
          refreshNotePanel();
        });
      }));
      links.append(paragraph);
    }
    if(!value.linked_notes.length)links.append(node('p','还没有关联实验。可在下方搜索并选择自己的实验。'));
  }

  function showLocation(value) {
    const target=element('sample-metadata');
    target.replaceChildren();
    for(const [label,text] of [['冻存位置',storageLocation(value)],['类别',value.kind],['来源说明',value.origin],['批次',value.batch],['采集日期',value.collected_on],['备注',value.notes]]){
      target.append(node('dt',label),node('dd',text||'未填写'));
    }
    const actions=element('sample-detail-trace');
    actions.replaceChildren();
    if(origin?.back&&origin.sampleId===value.id)actions.append(bar);
    if(value.box&&value.box.id===value.box_id&&listing.boxes.some(box=>box.id===value.box_id)){
      actions.append(button('在冻存盒中定位',()=>run(async()=>{
        const token=viewSerial;
        if(current!==value)return;
        element('sample-map-box').value=value.box_id;
        const loaded=await renderMap(undefined,token);
        if(!isCurrent(token)||current!==value)return;
        const cell=element('sample-map').querySelector('[aria-current="true"]');
        if(!loaded||cell?.dataset.slot!==value.slot){
          status('当前盒位与详情不符，请刷新样本。');
          return;
        }
        cell.scrollIntoView({block:'center',inline:'center'});
      })));
    }
  }

  const status=value=>{element('samples-status').textContent=value;};
  const teamInput=()=>({team_id:workspace==='private'?null:workspace});
  const canWrite=()=>listing&&['owner','editor'].includes(listing.role);
  const isCurrent=token=>token===viewSerial&&!page.hidden;
  const mayReplace=async invoker=>!page.inert&&(!dirty||await confirmWorkspaceAction(page,'放弃未提交输入',
    '样本与冻存中有尚未提交的输入。确认后将放弃这些输入。',invoker))&&!page.inert;
  const run=workspaceAction(page,showError);
  const bulk=button('批量移位',batchDialog);
  bulk.id='sample-batch';bulk.hidden=true;element('sample-box-new').after(bulk);
  const bulkCreate=button('批量建档',batchCreateDialog);
  bulkCreate.id='sample-batch-new';bulkCreate.hidden=true;element('sample-box-new').after(bulkCreate);
  let moving=false,creating=false;
  async function batchCreateDialog(event){
    if(moving||creating||page.inert||page.hidden||workspace!=='private'||!canWrite()||!listing||!settings)return;
    if(!await mayReplace(event.currentTarget)||page.hidden||page.inert)return;
    if(dirty)resetDetails();
    const token=viewSerial,selected=listing;
    const source=context&&context.revision&&notebook.getEntry()?.id===context.id?context:undefined;
    creating=true;
    let saved;
    try {
      saved=await openSampleBatch({settings,boxes:selected.boxes,source,
        isCurrent:()=>isCurrent(token)&&selected===listing,
        confirm:(title,description,invoker)=>confirmWorkspaceAction(page,title,description,invoker)});
    } catch(error) {showError(error);}
    finally {creating=false;}
    if(!saved||!isCurrent(token)||selected!==listing)return;
    dirty=false;
    await run(async()=>{
      if(!await refreshList(undefined,token))return;
      refreshNotePanel();
      status(`已登记 ${saved.samples.length} 管 · 批次 ${saved.batch}`+(saved.entry?' · 已关联实验“'+saved.entry.title+'”。':'。'));
    });
  }
  function batchDialog(){
    if(moving||page.inert||page.hidden||workspace!=='private'||!canWrite())return;
    if(dirty){showError(Error('请先保存当前样本的修改，再安排批量移位。'));return;}
    const samples=listing.samples.filter(row=>row.status==='active');
    if(!listing.boxes.length||!samples.length){showError(Error('请先登记冻存盒，并查找使用中的样本。'));return;}
    const token=viewSerial,selectedListing=listing;
    const dlg=node('dialog',undefined,'batch-move');
    dlg.setAttribute('aria-labelledby','batch-heading');
    dlg.innerHTML=`<h2 id="batch-heading">批量移位</h2>
      <p>选择同一批移动的样本和目标盒位。支持互换位置，冲突时整批保留原位。</p>
      <label>移位原因<input id="batch-reason" maxlength="800" placeholder="填写本批的移位原因"></label>
      <div class="move-list"></div><div class="move-plan" role="status"></div>
      <footer><button class="button secondary" id="batch-cancel">取消</button>
      <button class="button secondary" id="batch-preview">预览移位</button>
      <button class="button primary" id="batch-save" disabled>确认移位</button></footer>`;
    const get=s=>dlg.querySelector(s),list=get('.move-list'),plan=get('.move-plan');
    const save=get('#batch-save'),preview=get('#batch-preview'),cancel=get('#batch-cancel');
    let key='',busy=false;
    const label=box=>box?[box.freezer,box.rack,box.name].join(' / '):'待定位';
    const boxes=new Map(listing.boxes.map(box=>[box.id,box]));
    const where=(id,slot)=>[label(boxes.get(id)),slot].filter(Boolean).join(' / ');
    const fields=samples.map(s=>{
      const row=node('div',undefined,'move-item'),check=node('input'),dest=node('select'),slot=node('input');
      check.type='checkbox';check.value=s.id;
      const title=node('label');title.append(check,node('strong',s.code+' · '+s.name),node('small',where(s.box_id,s.slot)));
      dest.append(option('','选择目标盒'));
      for(const [id,box] of boxes)dest.append(option(id,label(box)));
      dest.value=s.box_id||'';
      dest.setAttribute('aria-label',s.code+' 目标盒');
      slot.setAttribute('aria-label',s.code+' 目标孔');slot.placeholder='如 A1';slot.maxLength=3;
      slot.disabled=dest.disabled=true;
      check.onchange=()=>{slot.disabled=dest.disabled=!check.checked};
      row.append(title,dest,slot);list.append(row);
      return {s,check,dest,slot};
    });
    function clear(){key='';save.disabled=true;plan.replaceChildren();plan.removeAttribute('data-error')}
    dlg.oninput=dlg.onchange=clear;
    async function send(commit){
      if(busy||commit&&!key)return;
      if(!isCurrent(token)||selectedListing!==listing){plan.textContent='样本页已更新，请重新打开。';return;}
      const moves=fields.filter(f=>f.check.checked).map(({s,dest,slot})=>({id:s.id,revision:s.revision,box_id:dest.value,slot:slot.value.trim().toUpperCase()}));
      const reason=get('#batch-reason').value.trim();
      if(!moves.length||!reason||moves.some(m=>!m.box_id||!m.slot)){
        plan.textContent='请勾选样本，填好目标盒、目标孔和移位原因。';return;
      }
      busy=true;dlg.inert=true;
      try{
        const data=await request('/api/samples/'+(commit?'move-batch':'move-preview'),{moves,reason,key});
        if(!isCurrent(token)||selectedListing!==listing)return;
        if(commit){
          dlg.close();moving=false;
          await run(async()=>{
            const id=current?.id;
            if(!await refreshList(undefined,token))return;
            if(id)await loadSample(id,undefined,token);
            refreshNotePanel();status('已移动 '+data.moves.length+' 管 · 批次 '+data.batch+'。');
          });
          return;
        }
        clear();
        plan.append(node('strong','逐项核对 · '+data.moves.length+' 管'));
        for(const m of data.moves){
          const sample=samples.find(s=>s.id===m.id);
          plan.append(node('p',sample.code+' · '+where(m.from_box,m.from_slot)+' → '+where(m.box_id,m.slot)));
        }
        key=data.key;save.disabled=false;
        plan.scrollIntoView({block:'nearest'});
      }catch(e){clear();plan.textContent=e.message;plan.dataset.error='true'}
      finally{busy=dlg.inert=false}
    }
    cancel.onclick=()=>dlg.close();
    preview.onclick=()=>send(false);save.onclick=()=>send(true);
    dlg.oncancel=event=>{if(busy)event.preventDefault()};
    dlg.onclose=()=>{moving=false;dlg.remove()};
    document.body.append(dlg);moving=true;dlg.showModal();
  }
  element('sample-lineage').before(element('sample-linked-experiments'));
  function readMetadata(prefix){return Object.fromEntries(['name','kind','origin','batch','collected_on','notes'].map(key=>[key,element(prefix+'-'+key).value]));}
  function readLocation(prefix){return {box_id:element(prefix+'-box').value||null,slot:element(prefix+'-slot').value.trim().toUpperCase()};}
  function fillLocations(){for(const prefix of ['sample-create','sample-action','sample-aliquot']){const select=element(prefix+'-box'),value=select.value;select.replaceChildren(option('','不放入冻存盒'));for(const box of listing.boxes)select.append(option(box.id,`${box.freezer} / ${box.rack} / ${box.name}`));if([...select.options].some(item=>item.value===value))select.value=value;}}
  function markCurrentSample(){
    for(const control of page.querySelectorAll('[data-current-sample]')){
      if(control.dataset.currentSample===current?.id)control.setAttribute('aria-current','true');
      else control.removeAttribute('aria-current');
    }
  }
  function resetDetails(){current=null;dirty=false;for(const id of ['sample-detail','sample-create-form','sample-box-form'])element(id).hidden=true;element('sample-events').replaceChildren();element('sample-note-links').replaceChildren();markCurrentSample();}
  async function refreshList(signal,token=viewSerial){
    const target=element('sample-list'), count=element('sample-count');
    const query=element('sample-query').value.trim(), filter=element('sample-status-filter').value;
    count.setAttribute('role','status');
    count.textContent='正在读取样本…';
    target.querySelector(':scope > .empty-result')?.remove();
    const finishLoading=startListLoad(target);
    try {
      const result=await request('/api/samples/list',{...teamInput(),q:query,status:filter},{signal});
      signal?.throwIfAborted();
      if(!isCurrent(token))return false;
      listing=result;
    } catch(error) {
      if(isCurrent(token)&&!signal?.aborted)count.textContent='样本列表未能载入。';
      throw error;
    } finally {
      finishLoading();
    }
    bulk.hidden=bulkCreate.hidden=workspace!=='private'||!canWrite();
    element('sample-scope-label').textContent=listing.workspace+' · '+roleNames[listing.role]+(workspace==='private'?' · 只有自己可见':' · 此空间的样本/盒位对整个团队可见');element('sample-new').hidden=element('sample-box-new').hidden=!canWrite();
    target.replaceChildren();
    for(const sample of listing.samples){
      const article=node('article',undefined,'template-card');
      article.dataset.sampleId=sample.id;
      const open=button('查看 / 记录变化',async event=>{if(await mayReplace(event.currentTarget))run(()=>loadSample(sample.id),element('sample-detail-title'));});
      open.dataset.currentSample=sample.id;
      article.append(node('h3',sample.code+' · '+sample.name),node('p',`${sample.kind} · ${sample.quantity} ${sample.unit} · ${sample.status==='active'?'使用中':'已归档'}${sample.box_id?' · '+sample.slot:' · 未指定盒位'}`),open);
      target.append(article);
    }
    count.textContent='当前筛选 '+listing.samples.length+' 个样本；不同单位不相加。';
    if(!listing.samples.length){
      const empty=node('div',undefined,'empty-result');
      const filtered=Boolean(query)||filter!=='all';
      empty.append(node('p',filtered?'没有符合条件的样本。':'此空间还没有样本。'));
      if(filtered)empty.append(button('查看全部样本',()=>run(async()=>{
        element('sample-query').value='';
        element('sample-status-filter').value='all';
        await refreshList();
      },element('sample-query'))));
      target.append(empty);
    }
    markCurrentSample();
    fillLocations();
    const select=element('sample-map-box'),selected=select.value;
    select.replaceChildren(option('','请选择盒'));
    for(const box of listing.boxes)select.append(option(box.id,`${box.freezer} / ${box.rack} / ${box.name} · ${box.rows}×${box.columns}`));
    if(listing.boxes.some(box=>box.id===selected))select.value=selected;
    else if(listing.boxes.length===1)select.value=listing.boxes[0].id;
    await renderMap(signal,token);
    return isCurrent(token);
  }
  async function renderMap(signal,token=viewSerial){
    const ticket=++mapSerial,target=element('sample-map'),description=element('sample-map-description');
    const id=element('sample-map-box').value;
    target.parentElement.hidden=true;target.replaceChildren();target.removeAttribute('aria-busy');
    if(!isCurrent(token))return false;
    if(!id){
      description.textContent=listing.boxes.length?'选择冻存盒查看孔位。':canWrite()?'新增冻存盒后，可在位图中直接选择空位登记样本。':'此空间暂无冻存盒。';
      return;
    }
    description.textContent='正在读取冻存盒位…';
    target.setAttribute('aria-busy','true');
    let data;
    try {data=await request('/api/samples/box',{id},{signal});signal?.throwIfAborted();}
    catch(error){if(ticket===mapSerial&&isCurrent(token)&&!signal?.aborted)description.textContent='读取盒位失败。'+error.message;return;}
    finally {if(ticket===mapSerial)target.removeAttribute('aria-busy');}
    if(ticket!==mapSerial || !isCurrent(token) || element('sample-map-box').value!==id)return false;
    if(data?.box?.id!==id||!Array.isArray(data.occupants)||data.occupants.some(item=>item.box_id!==id)){
      description.textContent='冻存盒与所选记录不符，请重新选择。';
      return false;
    }
    const {box,occupants}=data,bySlot=new Map(occupants.map(sample=>[sample.slot,sample]));
    const free=box.rows*box.columns-occupants.length,writable=canWrite(),cells=[];
    target.style.gridTemplateColumns=`repeat(${box.columns},minmax(76px,1fr))`;
    description.textContent=`${occupants.length} 个已占用，${free} 个空位。登记的保存条件为${box.storage_condition||'未填写'}。`+
      (free&&writable?'选择空位可直接登记。':'');
    for(let row=0;row<box.rows;row++){
      for(let column=1;column<=box.columns;column++){
        const slot=String.fromCharCode(65+row)+column,sample=bySlot.get(slot);
        const cell=button('',async event=>{
          if(!await mayReplace(event.currentTarget))return;
          if(sample)run(()=>loadSample(sample.id),element('sample-detail-title'));else beginCreate(box.id,slot);
        });
        cell.className='sample-cell'+(sample?' occupied':'');cell.dataset.slot=slot;
        if(sample)cell.dataset.currentSample=sample.id;
        cell.disabled=!sample&&!writable;
        cell.setAttribute('aria-label',slot+'，'+(sample?sample.code+'，'+sample.quantity+' '+sample.unit:writable?'空位，登记样本':'空位'));
        cell.append(node('strong',slot),node('span',sample?.code??'空位'));
        if(sample)cell.append(node('small',sample.quantity+' '+sample.unit));
        cells.push(cell);
      }
    }
    target.replaceChildren(...cells);target.parentElement.hidden=false;
    markCurrentSample();
    return true;
  }
  element('sample-map').addEventListener('keydown',event=>{
    const start=event.target.closest('button[data-slot]');
    const direction={ArrowLeft:[0,-1],ArrowRight:[0,1],ArrowUp:[-1,0],ArrowDown:[1,0]}[event.key];
    if(!start||!direction||event.altKey||event.ctrlKey||event.metaKey)return;
    event.preventDefault();
    const box=listing?.boxes.find(item=>item.id===element('sample-map-box').value);
    if(!box)return;
    const [rowStep,columnStep]=direction;
    let row=start.dataset.slot.charCodeAt(0)-65+rowStep;
    let column=Number(start.dataset.slot.slice(1))+columnStep;
    while(row>=0&&row<box.rows&&column>=1&&column<=box.columns){
      const next=element('sample-map').querySelector(`[data-slot="${String.fromCharCode(65+row)}${column}"]:enabled`);
      if(next){next.focus();return;}
      row+=rowStep;
      column+=columnStep;
    }
  });
  async function open(id,signal){
    const token=++viewSerial;
    const source=trace.consume(id)??(!signal&&!id&&origin?.back&&origin.sampleId===current?.id?origin:null);
    sourceSerial++;
    if(parked&&dirty){
      parked=false;
      if(!id||current?.id===id){
        if(source){
          try {checkedSample(current,id,source.entryId);}
          catch {status('样本关联已变化，保留了原有输入。请先保存或取消，再重新打开样本。');return;}
        }
        setOrigin(source);
        if(current){showLocation(current);showLinks(current);}
        status('已保留上次未提交的样本输入和筛选。');
        return;
      }
      if(!await mayReplace()||!isCurrent(token)){
        if(isCurrent(token))status('已保留原样本和未提交的输入。');
        return;
      }
    }
    parked=false;
    setOrigin(source);
    if(id){
      resetDetails();
      if(source?.canReturn&&!source.canReturn()){
        setOrigin(null);
        throw new Error('原检测孔已变更，请回到排板重新选择。');
      }
      if(!validId(id))throw new Error('样本链接无效，请重新选择。');
      context=null;
      element('sample-context').hidden=true;
    }
    const result=await request('/api/samples',undefined,{signal});
    signal?.throwIfAborted();
    if(!isCurrent(token))return;
    settings=result;
    const select=element('sample-workspace');select.replaceChildren();for(const item of settings.workspaces)select.append(option(item.team_id??'private',item.name));
    for(const prefix of ['sample-create','sample-edit']){const target=element(prefix+'-kind'),value=target.value;target.replaceChildren(...settings.kinds.map(kind=>option(kind,kind)));if(settings.kinds.includes(value))target.value=value;}
    const units=element('sample-create-unit'),unit=units.value;units.replaceChildren(...settings.units.map(value=>option(value,value)));units.value=settings.units.includes(unit)?unit:'µL';
    if(!settings.workspaces.some(item=>(item.team_id??'private')===workspace)){workspace='private';resetDetails();}
    if(id){
      const sample=await request('/api/samples/detail',{id},{signal});
      signal?.throwIfAborted();
      if(!isCurrent(token))return;
      checkedSample(sample,id,source?.entryId);
      const scope=sample.team_id??'private';
      if(!settings.workspaces.some(item=>(item.team_id??'private')===scope))throw new Error('无权访问该样本空间。');
      workspace=scope;
      select.value=workspace;
      if(!await refreshList(signal,token))return;
      signal?.throwIfAborted();
      if(!isCurrent(token)||dirty)return;
      if(await showSample(sample,signal,token))element('sample-detail-title').focus({preventScroll:true});
      return;
    }
    select.value=workspace;
    if(!dirty){
      const previous=current?.id;
      if(!await refreshList(signal,token))return;
      signal?.throwIfAborted();
      if(previous)await loadSample(previous,signal,token);
    }
    signal?.throwIfAborted();
    if(!isCurrent(token))return;
    status(dirty?'尚有未提交的输入，请保存或主动取消。':'样本台账已读取；不会自动下载原件或导出文件。');
  }
  function beginCreate(boxId=null,slot=''){
    ++viewSerial;
    dirty=false;element('sample-create-form').reset();element('sample-create-unit').value='µL';fillLocations();element('sample-create-box').value=boxId??'';element('sample-create-slot').value=slot;element('sample-create-form').hidden=false;element('sample-box-form').hidden=true;element('sample-create-consent-label').hidden=workspace==='private';element('sample-create-consent').required=workspace!=='private';element('sample-create-form').scrollIntoView({block:'start'});
    element('sample-create-code').focus({preventScroll:true});
  }
  async function loadSample(id,signal,token=++viewSerial){
    if(!validId(id))throw new Error('样本链接无效。');
    const value=await request('/api/samples/detail',{id},{signal});
    signal?.throwIfAborted();
    if(!isCurrent(token))return;
    checkedSample(value,id);
    if((value.team_id??'private')!==workspace)throw new Error('样本不属于当前空间。');
    await showSample(value,signal,token);
  }
  function actionVisibility(){const action=element('sample-action').value;for(const [id,visible] of [['sample-action-quantity-label',['consume','add','correct'].includes(action)],['sample-action-location',action==='move'],['sample-action-metadata',action==='edit']]){element(id).hidden=!visible;for(const input of element(id).querySelectorAll('input,select,textarea'))input.disabled=!visible;}element('sample-action-quantity').required=['consume','add','correct'].includes(action);element('sample-action-quantity-label').firstChild.textContent=(action==='correct'?'校正后的总余量':'本次变化量')+'（'+(current?.unit??'')+'）';}
  async function showSample(value,signal,token=viewSerial){
    if(!isCurrent(token))return false;
    if(origin&&origin.sampleId!==value.id)setOrigin(null);
    parked=false;
    ++sourceSerial;
    current=value;dirty=false;element('sample-create-form').hidden=element('sample-box-form').hidden=true;element('sample-detail').hidden=false;element('sample-detail-title').textContent=value.code+' · '+value.name;element('sample-detail-summary').textContent=`${value.workspace} · ${value.quantity} ${value.unit} · ${value.status==='active'?'使用中':'已归档'} · 修订 ${value.revision} · 编号与单位固定`;
    element('sample-detail-title').tabIndex=-1;
    markCurrentSample();
    showLocation(value);
    const lineage=element('sample-lineage');lineage.replaceChildren(node('h3','分装谱系'));if(value.parent)lineage.append(button('母样本：'+value.parent.code,async event=>{if(await mayReplace(event.currentTarget))run(()=>loadSample(value.parent.id));}));for(const child of value.children)lineage.append(button('子样本：'+child.code+' · '+child.quantity+' '+child.unit,async event=>{if(await mayReplace(event.currentTarget))run(()=>loadSample(child.id));}));if(!value.parent&&!value.children.length)lineage.append(node('p','尚无分装关系。'));
    const write=['owner','editor'].includes(value.role);element('sample-action-form').hidden=!write;element('sample-aliquot-section').hidden=!write||value.status!=='active';element('sample-aliquot-section').open=false;element('sample-action-form').reset();element('sample-aliquot-form').reset();
    for(const key of ['name','kind','origin','batch','collected_on','notes'])element('sample-edit-'+key).value=value[key];fillLocations();element('sample-action-box').value=value.box_id??'';element('sample-action-slot').value=value.slot??'';
    const action=element('sample-action');for(const item of action.options)item.disabled=value.status==='archived'?item.value!=='restore':item.value==='restore';action.value=value.status==='archived'?'restore':'consume';actionVisibility();
    showLinks(value);
    const events=element('sample-events');
    events.replaceChildren();
    for(const event of value.events){
      const article=node('article',undefined,'team-event');
      article.append(node('strong',`修订 ${event.revision} · ${actionNames[event.kind]} · ${event.delta} ${value.unit} → ${event.balance} ${value.unit}`),
        node('small',`${event.actor_name} · ${event.created_at}`),node('pre',event.reason));
      const details=node('details'),data=event.data;
      const box=listing.boxes.find(item=>item.id===data.box_id);
      const location=data.box_id&&!box?'原冻存盒不可用':storageLocation({...data,box});
      details.append(node('summary','查看当时的资料与位置'),node('pre',[
        `${data.code} · ${data.name}`,data.kind,location,data.metadata?.origin,data.metadata?.batch,data.metadata?.collected_on,data.metadata?.notes
      ].filter(Boolean).join('\n')));
      article.append(details);
      events.append(article);
    }
    let searchFailed=false;
    try {await findNotes(signal,token);}
    catch(error) {
      if(signal?.aborted)throw error;
      if(!isCurrent(token)||current!==value)return false;
      searchFailed=true;
      element('sample-note-select').replaceChildren(option('','请重新搜索实验'));
    }
    signal?.throwIfAborted();
    if(!isCurrent(token)||current!==value)return false;
    element('sample-detail').scrollIntoView({block:'start'});
    status(searchFailed?'样本已读取，实验列表暂时无法读取。可稍后重新搜索。':'已读取样本与流水。只有你能查看自己关联的实验。');
    return true;
  }
  async function findNotes(signal,token=viewSerial){
    const ticket=++findSerial,query=element('sample-note-query').value;
    const result=await request('/api/notebook?'+new URLSearchParams({q:query,offset:'0'}),undefined,{signal});
    signal?.throwIfAborted();
    if(ticket!==findSerial||!isCurrent(token)||query!==element('sample-note-query').value)return;
    if(context&&(notebook.getEntry()?.id!==context.id||notebook.getEntry()?.deleted)){
      context=null;
      element('sample-context').hidden=true;
    }
    const select=element('sample-note-select');select.replaceChildren(option('','请选择自己的实验'));for(const entry of result.entries)if(!entry.deleted&&validId(entry.id))select.append(option(entry.id,entry.data.title));if(context){if(![...select.options].some(item=>item.value===context.id))select.append(option(context.id,context.title));select.value=context.id;}
  }
  async function afterMutation(sample,token=viewSerial){
    if(!isCurrent(token))return;
    dirty=false;
    if(!await refreshList(undefined,token)||!isCurrent(token))return;
    await showSample(sample,undefined,token);
    if(isCurrent(token))refreshNotePanel();
  }
  element('sample-workspace').onchange=async event=>{const select=event.currentTarget,selected=select.value;select.value=workspace;if(!await mayReplace(select))return;run(async()=>{++viewSerial;workspace=selected;select.value=workspace;setOrigin(null);resetDetails();element('sample-map-box').value='';element('sample-query').value='';await refreshList();status('已切换空间，不会转移或共享原空间样本。');});};
  element('sample-refresh').onclick=async event=>{if(await mayReplace(event.currentTarget))run(async()=>{dirty=false;await open();});};element('sample-new').onclick=async event=>{if(await mayReplace(event.currentTarget))beginCreate();};
  element('sample-box-new').onclick=async event=>{if(!await mayReplace(event.currentTarget))return;++viewSerial;dirty=false;element('sample-box-form').reset();element('sample-box-form').hidden=false;element('sample-create-form').hidden=true;element('sample-box-consent-label').hidden=workspace==='private';element('sample-box-consent').required=workspace!=='private';};
  for(const prefix of ['sample-box','sample-create'])element(prefix+'-cancel').onclick=async event=>{if(await mayReplace(event.currentTarget)){element(prefix+'-form').hidden=true;dirty=false;}};
  element('sample-map-box').onchange=()=>run(()=>renderMap());element('sample-filter-form').onsubmit=event=>{event.preventDefault();run(()=>refreshList());};
  element('sample-box-form').onsubmit=event=>run.submit(event,async()=>{const token=viewSerial;const result=await request('/api/samples/box-create',{...teamInput(),freezer:element('sample-box-freezer').value,rack:element('sample-box-rack').value,name:element('sample-box-name').value,storage_condition:element('sample-box-condition').value,rows:Number(element('sample-box-rows').value),columns:Number(element('sample-box-columns').value),consent:element('sample-box-consent').checked});if(!isCurrent(token))return;dirty=false;element('sample-box-form').hidden=true;if(!await refreshList(undefined,token)||!isCurrent(token))return;element('sample-map-box').value=result.id;await renderMap(undefined,token);if(isCurrent(token))status('冻存盒已登记；保存条件是人工声明，不是实测温度。');});
  element('sample-create-form').onsubmit=event=>run.submit(event,async()=>{const token=viewSerial;const result=await request('/api/samples/create',{...teamInput(),code:element('sample-create-code').value,...readMetadata('sample-create'),unit:element('sample-create-unit').value,quantity:element('sample-create-quantity').value,...readLocation('sample-create'),consent:element('sample-create-consent').checked});await afterMutation(result,token);if(isCurrent(token))status('样本已登记；私人实验和原件没有被公开。');});
  element('sample-action').onchange=actionVisibility;element('sample-action-form').onsubmit=event=>run.submit(event,async()=>{const token=viewSerial,target=current;if(!target)return;const result=await request('/api/samples/action',{id:target.id,revision:target.revision,action:element('sample-action').value,quantity:element('sample-action-quantity').value,...readMetadata('sample-edit'),...readLocation('sample-action'),reason:element('sample-action-reason').value});if(!isCurrent(token)||current!==target)return;await afterMutation(result,token);if(isCurrent(token))status('流水已保存，原流水没有被覆盖。');});
  element('sample-aliquot-form').onsubmit=event=>run.submit(event,async()=>{const token=viewSerial,target=current;if(!target)return;const result=await request('/api/samples/aliquot',{id:target.id,revision:target.revision,code:element('sample-aliquot-code').value,name:element('sample-aliquot-name').value,quantity:element('sample-aliquot-quantity').value,...readLocation('sample-aliquot'),reason:element('sample-aliquot-reason').value});if(!isCurrent(token)||current!==target)return;await afterMutation(result,token);if(isCurrent(token))status('已原子分装：母样本扣量与子样本登记同时完成。');});
  element('sample-detail-refresh').onclick=async event=>{if(await mayReplace(event.currentTarget))run(()=>loadSample(current.id));};element('sample-export').onclick=()=>run(async()=>{const archive=await request('/api/samples/archive',{id:current.id});saveBlob(new Blob([JSON.stringify(archive,null,2)],{type:'application/json'}),'ColorLens-sample-'+current.id+'.json');status('已主动导出此样本 JSON；不是整个空间备份。');});
  element('sample-find-notes').onclick=()=>run(findNotes);element('sample-link-form').onsubmit=event=>run.submit(event,async()=>{const token=viewSerial,target=current;if(!target)return;const result=await request('/api/samples/link',{id:target.id,revision:target.revision,entry_id:element('sample-note-select').value,active:true});if(!isCurrent(token)||current!==target)return;checkedSample(result,target.id,element('sample-note-select').value);await showSample(result,undefined,token);if(isCurrent(token)){refreshNotePanel();status('已建立仅自己可见的实验关联；未改变实验内容或样本余量。');}});
  page.addEventListener('input',event=>{if(event.target.closest('form')&&!event.target.closest('#sample-filter-form')&&event.target.id!=='sample-note-query')dirty=true;});window.addEventListener('beforeunload',event=>{if(dirty||page.inert||moving){event.preventDefault();event.returnValue='';}});
  const notePanel=node('section');notePanel.id='note-sample-links';element('note-template-binding').after(notePanel);
  async function renderNote(entry){
    const serial=++noteSerial;
    const currentEntry=()=>serial===noteSerial&&notebook.getEntry()?.id===entry.id;
    notePanel.replaceChildren(node('h3','关联样本（不会分享此实验）'));
    if(entry.deleted||!validId(entry.id)){
      notePanel.append(node('p','恢复实验后可查看关联样本。'));
      return;
    }
    try {
      const result=await request('/api/samples/for-note',{entry_id:entry.id});
      if(!currentEntry())return;
      for(const sample of result.samples){
        if(!validId(sample.id))continue;
        notePanel.append(button(`${sample.code} · ${sample.name}`,async()=>{
          if(!currentEntry())return;
          try {await openFromNote({entryId:entry.id,sampleId:sample.id});}
          catch(error){if(currentEntry())toast(error.message,true);}
        }));
      }
      if(!result.samples.length)notePanel.append(node('p','尚未关联样本。'));
    } catch(error){if(currentEntry())notePanel.append(node('p',error.message));}
  }
  function refreshNotePanel(){const entry=notebook.getEntry();if(entry)renderNote(entry);}
  const shortcut=button('关联样本',async()=>{
    const id=notebook.getEntry()?.id,token=viewSerial;
    try {
      await notebook.flush();
      const entry=notebook.getEntry();
      if(viewSerial!==token||!id||entry?.id!==id||entry.deleted)return;
      context={id:entry.id,title:entry.data.title,revision:entry.revision};
      element('sample-context').hidden=false;
      element('sample-context').textContent=`正在关联实验“${context.title}”。选择样本后，在“关联实验”中确认。`;
      await notebook.openPage('samples');
    } catch(error){toast(error.message,true);}
  });
  shortcut.id='note-link-sample';
  element('note-tool-list').append(shortcut);
  function leave(){
    viewSerial++;
    mapSerial++;
    findSerial++;
    sourceSerial++;
    if(!parked){
      dirty=false;
      if(!page.hidden){
        context=null;
        element('sample-context').hidden=true;
      }
    }
  }
  return {open,openFromPlate,openFromNote,mayReplace,mayLeave:()=>!moving&&!page.inert&&(parked||mayReplace()),leave,renderNote};
}
