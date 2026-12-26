import {request,saveBlob} from './transport.mjs';
import {confirmWorkspaceAction,startListLoad,workspaceAction} from './pages.mjs';

const element=id=>document.getElementById(id);
const roleNames={owner:'负责人 / 私有所有者',editor:'编辑者',reviewer:'评阅者（样本只读）',viewer:'只读成员'};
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
    <section id="sample-detail" hidden><div class="dialog-header"><h2 id="sample-detail-title"></h2><div class="cloud-actions"><button id="sample-detail-refresh" type="button" class="button secondary" data-optic="sync">刷新此样本</button><button id="sample-export" type="button" class="button secondary" data-optic="export">导出此样本 JSON</button></div></div><p id="sample-detail-summary"></p><dl id="sample-metadata" class="analysis-snapshot-meta"></dl><div id="sample-lineage"></div>
    <form id="sample-action-form"><h3>记录一次变化</h3><label>操作<select id="sample-action"><option value="consume">领用 / 消耗</option><option value="add">补入同一样本</option><option value="correct">盘点校正为指定余量</option><option value="move">移动 / 移出冻存盒</option><option value="edit">修订名称等资料</option><option value="retire">耗尽后归档（释放孔位）</option><option value="restore">恢复已归档样本</option></select></label><label id="sample-action-quantity-label">本次数量<input id="sample-action-quantity" type="text" inputmode="decimal" maxlength="16"></label><div id="sample-action-location" class="sample-fields">${locationFields('sample-action')}</div><div id="sample-action-metadata" class="sample-fields">${metadataFields('sample-edit')}</div><label>原因 / 用途（必填）<textarea id="sample-action-reason" rows="3" maxlength="2000" required></textarea></label><button class="button primary">保存流水</button></form>
    <details id="sample-aliquot-section"><summary>分装为新样本</summary><form id="sample-aliquot-form"><p>从当前余量扣除，再建立同单位的子样本。失败时两者一起回滚；不自动换算单位。母管即使余量为零也不会自动释放孔位。</p><div class="sample-fields"><label>子样本编号<input id="sample-aliquot-code" maxlength="60" required></label><label>子样本名称<input id="sample-aliquot-name" maxlength="120" required></label><label>转入子样本的数量<input id="sample-aliquot-quantity" type="text" inputmode="decimal" maxlength="16" required></label>${locationFields('sample-aliquot')}</div><label>分装原因<textarea id="sample-aliquot-reason" maxlength="2000" rows="2" required></textarea></label><button class="button primary">确认分装</button></form></details>
    <section><h3>仅我可见的实验关联</h3><p>只关联自己有权打开的私人实验，不向团队公开实验标题、编号、原文或附件。关联不修改实验完成锁定或样本余量。</p><div id="sample-note-links"></div><form id="sample-link-form"><label>搜索自己的已保存实验<input id="sample-note-query" maxlength="200" type="search"></label><button id="sample-find-notes" type="button" class="button secondary" data-optic="find">搜索实验</button><label>选择实验（最多前 40 条）<select id="sample-note-select" required></select></label><button class="button secondary">关联到此样本</button></form></section>
    <h3>不可覆盖的操作流水</h3><div id="sample-events"></div></section>`;
  document.querySelector('main').append(page);
  const navigation=button('样本与冻存',()=>window.ColorLensNotebook.openPage('samples').catch(error=>toast(error.message,true)));navigation.className='nav-button';navigation.id='nav-samples';navigation.dataset.view='samples';element('nav-archive').before(navigation);
  const mobile=button('样本与冻存',navigation.onclick);mobile.dataset.view='samples';document.querySelector('.mobile-nav').append(mobile);
  let workspace='private',settings=null,listing=null,current=null,context=null,dirty=false,noteSerial=0,viewSerial=0;
  let mapSerial=0;
  const status=value=>{element('samples-status').textContent=value;};
  const teamInput=()=>({team_id:workspace==='private'?null:workspace});
  const canWrite=()=>listing&&['owner','editor'].includes(listing.role);
  const isCurrent=token=>token===viewSerial&&!page.hidden;
  const mayReplace=async invoker=>!page.inert&&(!dirty||await confirmWorkspaceAction(page,'放弃未提交输入',
    '样本与冻存中有尚未提交的输入。确认后将放弃这些输入。',invoker))&&!page.inert;
  const run=workspaceAction(page,error=>{status(error.message);toast(error.message,true);});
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
      if(!signal?.aborted)count.textContent='样本列表未能载入。';
      throw error;
    } finally {
      finishLoading();
    }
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
    catch(error){if(ticket===mapSerial&&!signal?.aborted)description.textContent='读取盒位失败。'+error.message;return;}
    finally {if(ticket===mapSerial)target.removeAttribute('aria-busy');}
    if(ticket!==mapSerial || !isCurrent(token) || element('sample-map-box').value!==id)return false;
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

    if(id)resetDetails();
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
      workspace=sample.team_id??'private';
      select.value=workspace;
      if(!await refreshList(signal,token))return;
      signal?.throwIfAborted();
      await showSample(sample,signal,token);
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
    status(dirty?'尚有未提交的输入，请保存或主动取消。':'样本台账已读取；不会自动下载原件或导出文件。');
  }
  function beginCreate(boxId=null,slot=''){
    dirty=false;element('sample-create-form').reset();element('sample-create-unit').value='µL';fillLocations();element('sample-create-box').value=boxId??'';element('sample-create-slot').value=slot;element('sample-create-form').hidden=false;element('sample-box-form').hidden=true;element('sample-create-consent-label').hidden=workspace==='private';element('sample-create-consent').required=workspace!=='private';element('sample-create-form').scrollIntoView({block:'start'});
    element('sample-create-code').focus({preventScroll:true});
  }
  async function loadSample(id,signal,token=viewSerial){
    const value=await request('/api/samples/detail',{id},{signal});
    signal?.throwIfAborted();
    if(!isCurrent(token))return;
    await showSample(value,signal,token);
  }
  function actionVisibility(){const action=element('sample-action').value;for(const [id,visible] of [['sample-action-quantity-label',['consume','add','correct'].includes(action)],['sample-action-location',action==='move'],['sample-action-metadata',action==='edit']]){element(id).hidden=!visible;for(const input of element(id).querySelectorAll('input,select,textarea'))input.disabled=!visible;}element('sample-action-quantity').required=['consume','add','correct'].includes(action);element('sample-action-quantity-label').firstChild.textContent=(action==='correct'?'校正后的总余量':'本次变化量')+'（'+(current?.unit??'')+'）';}
  async function showSample(value,signal,token=viewSerial){
    if(!isCurrent(token))return false;
    current=value;dirty=false;element('sample-create-form').hidden=element('sample-box-form').hidden=true;element('sample-detail').hidden=false;element('sample-detail-title').textContent=value.code+' · '+value.name;element('sample-detail-summary').textContent=`${value.workspace} · ${value.quantity} ${value.unit} · ${value.status==='active'?'使用中':'已归档'} · 修订 ${value.revision} · 编号与单位固定`;
    element('sample-detail-title').tabIndex=-1;
    markCurrentSample();
    const target=element('sample-metadata');target.replaceChildren();for(const [label,text] of [['类别',value.kind],['来源',value.origin],['批次',value.batch],['采集日期',value.collected_on],['备注',value.notes],['位置',value.box?`${value.box.freezer} / ${value.box.rack} / ${value.box.name} / ${value.slot}`:'未指定盒位']]){target.append(node('dt',label),node('dd',text||'未填写'));}
    const lineage=element('sample-lineage');lineage.replaceChildren(node('h3','分装谱系'));if(value.parent)lineage.append(button('母样本：'+value.parent.code,async event=>{if(await mayReplace(event.currentTarget))run(()=>loadSample(value.parent.id));}));for(const child of value.children)lineage.append(button('子样本：'+child.code+' · '+child.quantity+' '+child.unit,async event=>{if(await mayReplace(event.currentTarget))run(()=>loadSample(child.id));}));if(!value.parent&&!value.children.length)lineage.append(node('p','尚无分装关系。'));
    const write=['owner','editor'].includes(value.role);element('sample-action-form').hidden=!write;element('sample-aliquot-section').hidden=!write||value.status!=='active';element('sample-aliquot-section').open=false;element('sample-action-form').reset();element('sample-aliquot-form').reset();
    for(const key of ['name','kind','origin','batch','collected_on','notes'])element('sample-edit-'+key).value=value[key];fillLocations();element('sample-action-box').value=value.box_id??'';element('sample-action-slot').value=value.slot??'';
    const action=element('sample-action');for(const item of action.options)item.disabled=value.status==='archived'?item.value!=='restore':item.value==='restore';action.value=value.status==='archived'?'restore':'consume';actionVisibility();
    const links=element('sample-note-links');links.replaceChildren();for(const note of value.linked_notes){const paragraph=node('p'),link=node('a',note.title+(note.deleted?'（回收站）':''));link.href='#entry/'+note.id;paragraph.append(link,button('解除我的关联',()=>run(async()=>{await request('/api/samples/link',{id:current.id,revision:current.revision,entry_id:note.id,active:false});await loadSample(current.id);refreshNotePanel();})));links.append(paragraph);}if(!value.linked_notes.length)links.append(node('p','本机尚未关联实验。无法读取其他人的实验关联。'));
    const events=element('sample-events');events.replaceChildren();for(const event of value.events){const article=node('article',undefined,'team-event');article.append(node('strong',`修订 ${event.revision} · ${actionNames[event.kind]} · ${event.delta} ${value.unit} → ${event.balance} ${value.unit}`),node('small',event.actor_name+' · '+event.owner.slice(0,8)+' · '+event.created_at),node('pre',event.reason));const details=node('details'),summary=node('summary','查看当时的资料与位置');details.append(summary,node('pre',JSON.stringify(event.data,null,2)));article.append(details);events.append(article);}
    await findNotes(signal);
    signal?.throwIfAborted();
    if(!isCurrent(token))return false;
    element('sample-detail').scrollIntoView({block:'start'});
    status('样本与流水已读取；自己的实验关联不会向团队公开。');
    return true;
  }
  async function findNotes(signal){
    const result=await request('/api/notebook?'+new URLSearchParams({q:element('sample-note-query').value,offset:'0'}),undefined,{signal});
    signal?.throwIfAborted();
    const select=element('sample-note-select');select.replaceChildren(option('','请选择自己的实验'));for(const entry of result.entries)select.append(option(entry.id,entry.data.title));if(context){if(![...select.options].some(item=>item.value===context.id))select.append(option(context.id,context.title));select.value=context.id;}
  }
  async function afterMutation(sample,token=viewSerial){
    if(!isCurrent(token))return;
    dirty=false;
    if(!await refreshList(undefined,token)||!isCurrent(token))return;
    await showSample(sample,undefined,token);
    if(isCurrent(token))refreshNotePanel();
  }
  element('sample-workspace').onchange=async event=>{const select=event.currentTarget,selected=select.value;select.value=workspace;if(!await mayReplace(select))return;run(async()=>{workspace=selected;select.value=workspace;resetDetails();element('sample-map-box').value='';element('sample-query').value='';await refreshList();status('已切换空间，不会转移或共享原空间样本。');});};
  element('sample-refresh').onclick=async event=>{if(await mayReplace(event.currentTarget))run(async()=>{dirty=false;await open();});};element('sample-new').onclick=async event=>{if(await mayReplace(event.currentTarget))beginCreate();};
  element('sample-box-new').onclick=async event=>{if(!await mayReplace(event.currentTarget))return;dirty=false;element('sample-box-form').reset();element('sample-box-form').hidden=false;element('sample-create-form').hidden=true;element('sample-box-consent-label').hidden=workspace==='private';element('sample-box-consent').required=workspace!=='private';};
  for(const prefix of ['sample-box','sample-create'])element(prefix+'-cancel').onclick=async event=>{if(await mayReplace(event.currentTarget)){element(prefix+'-form').hidden=true;dirty=false;}};
  element('sample-map-box').onchange=()=>run(()=>renderMap());element('sample-filter-form').onsubmit=event=>{event.preventDefault();run(()=>refreshList());};
  element('sample-box-form').onsubmit=event=>run.submit(event,async()=>{const token=viewSerial;const result=await request('/api/samples/box-create',{...teamInput(),freezer:element('sample-box-freezer').value,rack:element('sample-box-rack').value,name:element('sample-box-name').value,storage_condition:element('sample-box-condition').value,rows:Number(element('sample-box-rows').value),columns:Number(element('sample-box-columns').value),consent:element('sample-box-consent').checked});if(!isCurrent(token))return;dirty=false;element('sample-box-form').hidden=true;if(!await refreshList(undefined,token)||!isCurrent(token))return;element('sample-map-box').value=result.id;await renderMap(undefined,token);if(isCurrent(token))status('冻存盒已登记；保存条件是人工声明，不是实测温度。');});
  element('sample-create-form').onsubmit=event=>run.submit(event,async()=>{const token=viewSerial;const result=await request('/api/samples/create',{...teamInput(),code:element('sample-create-code').value,...readMetadata('sample-create'),unit:element('sample-create-unit').value,quantity:element('sample-create-quantity').value,...readLocation('sample-create'),consent:element('sample-create-consent').checked});await afterMutation(result,token);if(isCurrent(token))status('样本已登记；私人实验和原件没有被公开。');});
  element('sample-action').onchange=actionVisibility;element('sample-action-form').onsubmit=event=>run.submit(event,async()=>{const token=viewSerial,target=current;if(!target)return;const result=await request('/api/samples/action',{id:target.id,revision:target.revision,action:element('sample-action').value,quantity:element('sample-action-quantity').value,...readMetadata('sample-edit'),...readLocation('sample-action'),reason:element('sample-action-reason').value});if(!isCurrent(token)||current!==target)return;await afterMutation(result,token);if(isCurrent(token))status('流水已保存，原流水没有被覆盖。');});
  element('sample-aliquot-form').onsubmit=event=>run.submit(event,async()=>{const token=viewSerial,target=current;if(!target)return;const result=await request('/api/samples/aliquot',{id:target.id,revision:target.revision,code:element('sample-aliquot-code').value,name:element('sample-aliquot-name').value,quantity:element('sample-aliquot-quantity').value,...readLocation('sample-aliquot'),reason:element('sample-aliquot-reason').value});if(!isCurrent(token)||current!==target)return;await afterMutation(result,token);if(isCurrent(token))status('已原子分装：母样本扣量与子样本登记同时完成。');});
  element('sample-detail-refresh').onclick=async event=>{if(await mayReplace(event.currentTarget))run(()=>loadSample(current.id));};element('sample-export').onclick=()=>run(async()=>{const archive=await request('/api/samples/archive',{id:current.id});saveBlob(new Blob([JSON.stringify(archive,null,2)],{type:'application/json'}),'ColorLens-sample-'+current.id+'.json');status('已主动导出此样本 JSON；不是整个空间备份。');});
  element('sample-find-notes').onclick=()=>run(findNotes);element('sample-link-form').onsubmit=event=>run.submit(event,async()=>{const token=viewSerial,target=current;if(!target)return;const result=await request('/api/samples/link',{id:target.id,revision:target.revision,entry_id:element('sample-note-select').value,active:true});if(!isCurrent(token)||current!==target)return;await showSample(result,undefined,token);if(isCurrent(token)){refreshNotePanel();status('已建立仅自己可见的实验关联；未改变实验内容或样本余量。');}});
  page.addEventListener('input',event=>{if(event.target.closest('form')&&!event.target.closest('#sample-filter-form')&&event.target.id!=='sample-note-query')dirty=true;});window.addEventListener('beforeunload',event=>{if(dirty||page.inert){event.preventDefault();event.returnValue='';}});
  const notePanel=node('section');notePanel.id='note-sample-links';element('note-template-binding').after(notePanel);
  async function renderNote(entry){const serial=++noteSerial;notePanel.replaceChildren(node('h3','关联样本（不会分享此实验）'));try{const result=await request('/api/samples/for-note',{entry_id:entry.id});if(serial!==noteSerial)return;for(const sample of result.samples)notePanel.append(button(sample.code+' · '+sample.name,()=>window.ColorLensNotebook.openPage('samples',sample.id).catch(error=>toast(error.message,true))));if(!result.samples.length)notePanel.append(node('p','尚未关联样本。'));}catch(error){if(serial===noteSerial)notePanel.append(node('p',error.message));}}
  function refreshNotePanel(){const entry=window.ColorLensNotebook.getEntry();if(entry)renderNote(entry);}
  const shortcut=button('关联样本',()=>run(async()=>{await window.ColorLensNotebook.flush();const entry=window.ColorLensNotebook.getEntry();context={id:entry.id,title:entry.data.title};element('sample-context').hidden=false;element('sample-context').textContent='正在关联自己的实验：'+context.title+'。选择样本后，在“仅我可见的实验关联”确认。';await window.ColorLensNotebook.openPage('samples');}));shortcut.id='note-link-sample';document.getElementById('note-tool-list').append(shortcut);
  function leave(){viewSerial++;dirty=false;}
  return {open,mayReplace,leave,renderNote};
}
