import {request,saveBlob} from './transport.mjs';
import {confirmWorkspaceAction,startListLoad,workspaceAction} from './pages.mjs';

const element=id=>document.getElementById(id);
const statusNames={pending:'待审批',approved:'已批准，待到货',partial:'分批到货中',received:'已全部到货',rejected:'已驳回',cancelled:'已取消',closed:'已关闭剩余量'};
const actionNames={create:'首次登记/申请',consume:'领用',add:'补入',correct:'盘点校正',edit:'资料修订',dispose:'报废',retire:'耗尽归档',restore:'恢复',receive:'到货入库',approve:'审批通过',reject:'驳回',cancel:'取消',close:'关闭未到货余量',comment:'追加说明'};
const expiryNames={expired:'已过登记有效期，禁止正常领用',today:'今天到期',soon:'30 天内到期',unknown:'有效期未登记',valid:'有效期未临近'};
const roleNames={owner:'本机用户',editor:'编辑者',reviewer:'评阅者（库存与采购只读）',viewer:'只读成员'};
const summaryLabels={active:'使用中',low:'低库存',soon:'30 天内到期',expired:'已过期',unknown:'有效期未登记',archived:'已归档'};
const purchaseStates={pending:'待审批',approved:'待到货',partial:'分批到货',closed:'已结束'};
const closedStates=new Set(['received','rejected','cancelled','closed']);
const dateTime=new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Shanghai'});
function node(tag,text,className){const result=document.createElement(tag);if(text!==undefined)result.textContent=text;if(className)result.className=className;return result;}
function option(value,label){const result=node('option',label);result.value=value;return result;}
function button(label,operation){const result=node('button',label,'button secondary');result.type='button';result.onclick=operation;return result;}
function metadataFields(prefix,identity=false){return `<label>品名<input id="${prefix}-name" maxlength="120" required></label>${identity?`<label>厂家<input id="${prefix}-manufacturer" maxlength="200"></label><label>货号<input id="${prefix}-catalogue" maxlength="100"></label><label>批次（未知时请明确填写待核对）<input id="${prefix}-lot" maxlength="100" required></label>`:''}<label>登记有效期（截止当日仍可用，次日过期）<input id="${prefix}-expires_on" type="date"></label><label>开封日期<input id="${prefix}-opened_on" type="date"></label><label>低库存阈值<input id="${prefix}-minimum" inputmode="decimal" maxlength="16" value="0" required></label><label>存放位置 / 条件（人工登记）<input id="${prefix}-storage" maxlength="200"></label><label>备注<textarea id="${prefix}-notes" rows="3" maxlength="4000"></textarea></label>`;}
export function mountInventory(){
  const page=node('section');page.id='inventory-page';page.className='workspace-page';page.hidden=true;page.tabIndex=-1;page.setAttribute('aria-labelledby','inventory-title');
  page.innerHTML=`<div class="dialog-header"><div><h1 id="inventory-title">库存与采购</h1><p>按批次留库存，按审批和到货留凭据。</p></div><a href="#notebook" class="button secondary">返回我的实验</a></div><p class="cloud-warning">库存和批次仅保存在本机实验库，仅当前 Windows 用户可见。</p><p id="inventory-status" class="cloud-status" role="status" aria-live="polite"></p>
    <label>库存空间<select id="inventory-workspace"><option value="private">我的私有库存</option></select></label><p id="inventory-role"></p><div class="cloud-actions"><button id="inventory-refresh" type="button" class="button secondary" data-optic="sync">刷新台账</button><button id="inventory-new" type="button" class="button primary" data-optic="create">登记试剂批次</button><button id="purchase-new" type="button" class="button secondary" hidden data-optic="create">申请采购</button></div><p id="purchase-rule">采购仅在团队中，由编辑者提交、负责人独立审批；不支持负责人自批或代申请。</p>
    <form id="inventory-create-form" hidden><h2>登记新批次</h2><p>编号、厂家、货号、批次和单位保存后固定；不同批次请新建，不用“补入”混批。</p><div class="sample-fields"><label>批次台账编号<input id="inventory-create-code" maxlength="60" required></label>${metadataFields('inventory-create',true)}<label>单位<select id="inventory-create-unit"></select></label><label>初始余量<input id="inventory-create-quantity" inputmode="decimal" maxlength="16" value="0" required></label></div><label id="inventory-consent-label" class="cloud-consent"><input id="inventory-consent" type="checkbox"> 我有权向当前团队登记以上批次资料，所有成员可见。</label><div class="cloud-actions"><button class="button primary">保存批次</button><button id="inventory-create-cancel" type="button" class="button secondary">取消</button></div></form>
    <form id="purchase-create-form" hidden><h2>提交单品采购申请</h2><p>批准数量、单位与预计总额保存后固定；填写错误可取消后重新申请，不覆盖历史。总额为人民币估计值，不是单价或实际付款。</p><div class="sample-fields"><label>品名<input id="purchase-create-name" maxlength="120" required></label><label>厂家<input id="purchase-create-manufacturer" maxlength="200"></label><label>货号<input id="purchase-create-catalogue" maxlength="100"></label><label>供应商（人工填写）<input id="purchase-create-supplier" maxlength="200"></label><label>申请数量<input id="purchase-create-quantity" inputmode="decimal" maxlength="16" required></label><label>单位<select id="purchase-create-unit"></select></label><label>预计总额 CNY（未估价可填 0）<input id="purchase-create-estimated" inputmode="decimal" maxlength="12" value="0.00" required></label><label>备注<textarea id="purchase-create-notes" maxlength="4000" rows="2"></textarea></label></div><label>申请原因<textarea id="purchase-create-reason" maxlength="2000" rows="3" required></textarea></label><label class="cloud-consent"><input id="purchase-consent" type="checkbox" required> 我有权将以上采购资料与预计总额提交给当前团队的所有成员。</label><div class="cloud-actions"><button class="button primary">提交待审批申请</button><button id="purchase-create-cancel" type="button" class="button secondary">取消</button></div></form>
    <h2>批次与提醒</h2><form id="inventory-filter-form" class="sample-filters"><label>搜索编号 / 品名 / 批次 / 货号<input id="inventory-query" type="search" maxlength="200"></label><label>状态<select id="inventory-state"><option value="active">使用中</option><option value="archived">已归档</option><option value="all">全部</option></select></label><label>提醒<select id="inventory-alert-filter"><option value="all">全部</option><option value="low">低库存</option><option value="expired">已过期</option><option value="soon">今日 / 30 天内到期</option><option value="unknown">有效期未登记</option></select></label><button class="button secondary">筛选</button></form><p id="inventory-count"></p><div id="inventory-list" class="template-catalog"></div>
    <section id="inventory-detail" hidden><div class="dialog-header"><h2 id="inventory-detail-title"></h2><div class="cloud-actions"><button id="inventory-detail-refresh" type="button" class="button secondary" data-optic="sync">刷新此批次</button><button id="inventory-export" type="button" class="button secondary" data-optic="export">导出此批次 JSON</button></div></div><p id="inventory-detail-summary"></p><dl id="inventory-metadata" class="analysis-snapshot-meta"></dl>
    <form id="inventory-action-form"><h3>记录库存变化</h3><label>操作<select id="inventory-action"><option value="consume">正常领用</option><option value="add">补入同一批次</option><option value="correct">盘点校正为指定余量</option><option value="dispose">报废 / 损耗</option><option value="edit">修订名称/阈值/日期/位置</option><option value="retire">耗尽后归档</option><option value="restore">恢复归档批次</option></select></label><label id="inventory-link-label">关联实验（选填）<select id="inventory-entry"><option value="">暂不关联</option></select></label><label id="inventory-action-quantity-label">本次变化量<input id="inventory-action-quantity" inputmode="decimal" maxlength="16"></label><div id="inventory-action-metadata" class="sample-fields">${metadataFields('inventory-edit')}</div><label>操作原因<textarea id="inventory-action-reason" maxlength="2000" rows="3" required></textarea></label><button class="button primary">保存库存流水</button></form><h3>来源到货记录</h3><div id="inventory-receipts"></div><h3>批次操作流水</h3><div id="inventory-events"></div></section>
    <h2 id="purchase-heading">团队采购</h2><p id="purchase-heading-help">此处不受上方库存筛选影响；提醒只在页面显示，不发送邮件或通知。</p><div id="purchase-list" class="template-catalog"></div><section id="purchase-detail" hidden><div class="dialog-header"><h2 id="purchase-detail-title"></h2><div class="cloud-actions"><button id="purchase-detail-refresh" type="button" class="button secondary" data-optic="sync">刷新此申请</button><button id="purchase-export" type="button" class="button secondary" data-optic="export">导出此申请 JSON</button></div></div><p id="purchase-detail-summary"></p><pre id="purchase-metadata"></pre><form id="purchase-action-form"><h3>审批 / 处理</h3><label>操作<select id="purchase-action"></select></label><label>说明<textarea id="purchase-action-reason" maxlength="2000" rows="3" required></textarea></label><button class="button primary">保存采购处理</button></form>
    <form id="inventory-receive-form"><h3>人工确认到货并入库</h3><p class="cloud-warning">到货编号在本申请内唯一。同编号同数据重试不会重复入库，改动数据则拒绝。网络异常请保留原编号重试，不要重新编一个编号。入库只记录人工声明，不等于质量检验或真实付款。</p><div class="sample-fields"><label>到货编号（如 DELIVERY-001）<input id="receive-reference" maxlength="60" required></label><label>本次到货数量<input id="receive-quantity" inputmode="decimal" maxlength="16" required></label><label>入库方式<select id="receive-mode"><option value="new">建立新批次台账</option><option value="existing">补入已有匹配批次</option></select></label></div><label id="receive-existing-label">目标批次（同单位、厂家/货号；无货号时还需同名）<select id="receive-lot"></select></label><div id="receive-new-fields" class="sample-fields"><label>新批次台账编号<input id="receive-code" maxlength="60" required></label><label>实际到货批次<input id="receive-lot-number" maxlength="100" required></label><label>有效期<input id="receive-expires" type="date"></label><label>低库存阈值<input id="receive-minimum" inputmode="decimal" maxlength="16" value="0" required></label><label>存放位置 / 条件<input id="receive-storage" maxlength="200"></label><label>本批次备注<textarea id="receive-notes" maxlength="4000" rows="2"></textarea></label></div><label>到货说明<textarea id="receive-reason" maxlength="2000" rows="3" required></textarea></label><button class="button primary">确认到货并入库</button></form><h3>分批到货</h3><div id="purchase-receipts"></div><h3>申请与审批流水</h3><div id="purchase-events"></div></section>`;
  document.querySelector('main').append(page);
  const filterForm=element('inventory-filter-form'),inventoryList=element('inventory-list');
  const overview=node('dl',undefined,'inventory-overview');
  overview.setAttribute('aria-label','当前空间库存概览');
  overview.hidden=true;
  const counters=Object.fromEntries(Object.entries(summaryLabels).map(([key,label])=>{
    const card=node('div'),value=node('dd','0');
    card.append(node('dt',label),value);overview.append(card);
    return [key,value];
  }));
  element('purchase-rule').after(overview);
  const reminders=node('details',undefined,'inventory-reminders');
  reminders.innerHTML='<summary></summary><ul></ul>';
  reminders.hidden=true;
  overview.after(reminders);
  const purchaseList=element('purchase-list'),purchaseFilters=node('div',undefined,'inventory-purchase-filters');
  purchaseFilters.setAttribute('role','group');purchaseFilters.setAttribute('aria-label','按采购状态筛选');
  purchaseList.before(purchaseFilters);
  inventoryList.className='inventory-batch-table';
  const navigation=button('库存与采购',()=>window.ColorLensNotebook.openPage('inventory').catch(error=>toast(error.message,true)));navigation.className='nav-button';navigation.id='nav-inventory';navigation.dataset.view='inventory';element('nav-archive').before(navigation);const mobile=button('库存与采购',navigation.onclick);mobile.dataset.view='inventory';document.querySelector('.mobile-nav').append(mobile);
  let workspace='private',settings=null,listing=null,selected=null,targets=[],dirty=false,viewSerial=0;
  let previousWorkspace=null,purchaseFilter='all';
  const status=value=>{element('inventory-status').textContent=value;};
  const teamInput=()=>({team_id:workspace==='private'?null:workspace});
  const canWrite=()=>listing&&['owner','editor'].includes(listing.role);
  const isCurrent=token=>token===viewSerial&&!page.hidden;
  const mayReplace=async invoker=>!page.inert&&(!dirty||await confirmWorkspaceAction(page,'放弃未提交输入',
    '库存与采购中有尚未提交的输入。确认后将放弃这些输入。',invoker))&&!page.inert;
  const run=workspaceAction(page,error=>{status(error.message);toast(error.message,true);});
  function markCurrentRecord(){
    for(const control of page.querySelectorAll('[data-inventory-record]')){
      if(control.dataset.inventoryRecord===selected?.record.id)control.setAttribute('aria-current','true');
      else control.removeAttribute('aria-current');
    }
  }
  function clearDetail(){selected=null;dirty=false;for(const id of ['inventory-detail','purchase-detail','inventory-create-form','purchase-create-form'])element(id).hidden=true;markCurrentRecord();}
  function readMetadata(prefix,identity=false){const keys=['name','expires_on','opened_on','minimum','storage','notes',...identity?['manufacturer','catalogue','lot']:[]];return Object.fromEntries(keys.map(key=>[key,element(prefix+'-'+key).value]));}
  function renderEvents(target,events,unit=null){
    const timeline=node('ol',undefined,'inventory-timeline');
    for(const event of [...events].reverse()){
      const item=node('li'),title=`修订 ${event.revision} · ${actionNames[event.kind]}`;
      const balance=unit?` · ${event.delta} ${unit} → ${event.balance} ${unit}`:'';
      const time=node('time',dateTime.format(new Date(event.created_at)));
      time.dateTime=event.created_at;
      if(event.entry_id){item.dataset.usageId=event.id;item.append(button('打开领用实验 · '+event.entry_id.slice(0,8),()=>window.ColorLensFlow.openEntry(event.entry_id)));}
      item.append(node('strong',title+balance),time,node('small',event.actor_name+' · '+event.owner.slice(0,8)),node('p',event.reason,'inventory-event-reason'));
      const details=node('details');details.append(node('summary','查看当时的台账快照'),node('pre',JSON.stringify(event.data,null,2)));
      item.append(details);timeline.append(item);
    }
    target.replaceChildren(timeline);
  }
  function renderOverview(){
    const sameWorkspace=previousWorkspace===workspace;
    for(const [key,value] of Object.entries(counters)){
      const prior=value.textContent,next=String(listing.summary[key]);
      if(!sameWorkspace||document.documentElement.dataset.motion!=='full'){
        value.textContent=next;
        continue;
      }
      if(prior===next)continue;
      const outgoing=node('span',undefined,'inventory-count-before');
      outgoing.dataset.count=prior;
      outgoing.setAttribute('aria-hidden','true');
      const incoming=node('span',next,'inventory-count-current');
      const finish=()=>{
        if(incoming.parentElement===value)value.textContent=next;
      };
      incoming.addEventListener('animationend',finish,{once:true});
      incoming.addEventListener('animationcancel',finish,{once:true});
      value.dataset.direction=Number(next)>Number(prior)?'up':'down';
      value.replaceChildren(outgoing,incoming);
    }
    overview.hidden=false;
    previousWorkspace=workspace;
    const total=listing.summary.expired+listing.summary.soon;
    reminders.querySelector('summary').textContent=total?`有效期提醒 · ${total} 个批次`:'有效期提醒 · 暂无';
    reminders.hidden=false;
    if(!sameWorkspace)reminders.open=total>0;
    const list=reminders.querySelector('ul');
    list.replaceChildren();
    for(const reminder of listing.reminders){
      const item=node('li');
      item.append(
        button(reminder.name+' · '+reminder.code,async event=>{if(await mayReplace(event.currentTarget))run(()=>loadLot(reminder.id));}),
        node('span',reminder.expires_on+' · '+(reminder.expiry==='expired'?'已过期':expiryNames[reminder.expiry]))
      );
      list.append(item);
    }
    if(!total)list.append(node('li','使用中的批次没有已过期或 30 天内到期的记录。'));
    if(total>listing.reminders.length)list.append(node('li','仅列出最早的 5 个批次。可用下方筛选查看其余记录。'));
  }
  function renderLots(previousRevisions){
    element('inventory-count').textContent=`当前筛选 ${listing.lots.length} 个批次`;
    if(!listing.lots.length){
      const empty=node('div',undefined,'empty-result');
      const filtered=Boolean(element('inventory-query').value.trim())||element('inventory-state').value!=='all'||element('inventory-alert-filter').value!=='all';
      empty.append(node('p',filtered?'没有符合筛选条件的批次。':'此空间还没有库存批次。'));
      if(filtered)empty.append(button('查看全部批次',()=>run(async()=>{
        element('inventory-query').value='';
        element('inventory-state').value='all';
        element('inventory-alert-filter').value='all';
        await refreshList();
      },element('inventory-query'))));
      inventoryList.replaceChildren(empty);
      return;
    }
    const table=node('table'),header=table.createTHead(),head=header.insertRow(),body=table.createTBody();
    table.setAttribute('aria-label','库存批次');
    table.setAttribute('role','table');header.setAttribute('role','rowgroup');head.setAttribute('role','row');body.setAttribute('role','rowgroup');
    const headings=['品名 / 编号','批次 / 货号','余量 / 阈值','登记有效期','状态','操作'];
    for(const label of headings){
      const heading=node('th',label);heading.scope='col';heading.setAttribute('role','columnheader');head.append(heading);
    }
    for(const lot of listing.lots){
      const row=body.insertRow();row.dataset.lotId=lot.id;row.setAttribute('role','row');
      const priorRevision=previousRevisions.get(lot.id);
      row.toggleAttribute('data-revision-updated',priorRevision!==undefined&&priorRevision!==lot.revision);
      const name=node('th');name.scope='row';name.setAttribute('role','rowheader');name.append(node('strong',lot.name),node('small',lot.code));row.append(name);
      const values=[
        [lot.lot,lot.catalogue],[lot.quantity+' '+lot.unit,'阈值 '+lot.minimum+' '+lot.unit],
        [lot.expires_on||'未登记',lot.expires_on?expiryNames[lot.alerts.expiry]:''],
        [lot.status==='archived'?'已归档':'使用中',lot.alerts.low_stock&&lot.status==='active'?'低库存':'']
      ];
      for(const [value,detail] of values){
        const cell=row.insertCell();cell.dataset.label=headings[cell.cellIndex];cell.setAttribute('role','cell');
        cell.append(node('span',value));
        if(detail)cell.append(node('small',detail));
      }
      const action=row.insertCell();action.setAttribute('role','cell');
      action.append(button('查看批次',async event=>{if(await mayReplace(event.currentTarget))run(()=>loadLot(lot.id),element('inventory-detail-title'));}));
      action.firstChild.dataset.inventoryRecord=lot.id;
      action.firstChild.setAttribute('aria-label','查看批次 '+lot.code);
      row.dataset.alert=lot.status==='active'?lot.alerts.expiry:'';
    }
    inventoryList.replaceChildren(table);
  }
  function renderPurchases(){
    const purchases=listing.purchases;
    const groupOf=item=>closedStates.has(item.status)?'closed':item.status;
    purchaseFilters.hidden=workspace==='private';
    purchaseFilters.replaceChildren();
    for(const [key,label] of Object.entries({all:'全部',...purchaseStates})){
      const count=key==='all'?purchases.length:purchases.filter(item=>groupOf(item)===key).length;
      const control=button(`${label} ${count}`,()=>{
        purchaseFilter=key;renderPurchases();purchaseFilters.querySelector('[aria-pressed=true]').focus();
      });
      control.setAttribute('aria-pressed',String(purchaseFilter===key));purchaseFilters.append(control);
    }
    purchaseList.replaceChildren();
    const visible=purchases.filter(item=>purchaseFilter==='all'||groupOf(item)===purchaseFilter);
    for(const item of visible){
      const article=node('article',undefined,'template-card inventory-purchase');
      article.dataset.purchaseId=item.id;article.dataset.status=item.status;
      const open=button('查看申请',async event=>{if(await mayReplace(event.currentTarget))run(()=>loadPurchase(item.id),element('purchase-detail-title'));});
      open.dataset.inventoryRecord=item.id;
      article.append(node('span',statusNames[item.status],'inventory-purchase-status'),node('h3',item.name),
        node('p',`已到货 ${item.received} / ${item.quantity} ${item.unit} · 预计总额 ¥${item.estimated_total}`),
        open);
      purchaseList.append(article);
    }
    if(!visible.length){
      const empty=node('div',undefined,'empty-result');
      empty.append(node('p',workspace==='private'?'切换到团队空间查看采购申请。':purchases.length?'该状态暂无采购申请。':'当前团队暂无采购申请。'));
      if(purchases.length)empty.append(button('查看全部申请',()=>{
        purchaseFilter='all';renderPurchases();purchaseFilters.querySelector('[aria-pressed=true]').focus();
      }));
      purchaseList.append(empty);
    }
    markCurrentRecord();
  }
  async function refreshList(signal,token=viewSerial){
    const previousRevisions=new Map(previousWorkspace===workspace?listing?.lots.map(lot=>[lot.id,lot.revision]):[]);
    const count=element('inventory-count');
    count.setAttribute('role','status');
    count.textContent='正在读取库存批次…';
    const finishLots=startListLoad(inventoryList),finishPurchases=startListLoad(purchaseList);
    try {
      const result=await request('/api/inventory/list',{...teamInput(),q:element('inventory-query').value,status:element('inventory-state').value,alert:element('inventory-alert-filter').value},{signal});
      signal?.throwIfAborted();
      if(!isCurrent(token))return false;
      listing=result;
    } catch(error) {
      if(!signal?.aborted)count.textContent='库存批次未能载入。';
      throw error;
    } finally {
      finishLots();
      finishPurchases();
    }
    const privateSpace=workspace==='private';element('purchase-heading').hidden=element('purchase-heading-help').hidden=element('purchase-rule').hidden=purchaseList.hidden=privateSpace;element('inventory-role').textContent=listing.workspace+' · '+roleNames[listing.role]+' · 业务日期 '+listing.business_date+'（Asia/Shanghai）';element('inventory-new').hidden=!canWrite();element('purchase-new').hidden=privateSpace||listing.role!=='editor';
    if(previousWorkspace!==workspace)purchaseFilter='all';
    renderOverview();renderLots(previousRevisions);renderPurchases();
    return isCurrent(token);
  }
  async function open(target,signal){
    const token=++viewSerial;

    if(target)clearDetail();
    const result=await request('/api/inventory',undefined,{signal});
    signal?.throwIfAborted();
    if(!isCurrent(token))return;
    settings=result;
    const select=element('inventory-workspace');select.replaceChildren(...settings.workspaces.map(item=>option(item.team_id??'private',item.name)));for(const id of ['inventory-create-unit','purchase-create-unit']){const input=element(id),previous=input.value;input.replaceChildren(...settings.units.map(unit=>option(unit,unit)));input.value=settings.units.includes(previous)?previous:'mL';}
    if(!settings.workspaces.some(item=>(item.team_id??'private')===workspace)){workspace='private';clearDetail();}
    if(target){
      const [kind,id]=target.split('/');
      const record=await request(kind==='purchase'?'/api/inventory/purchase':'/api/inventory/detail',{id},{signal});
      signal?.throwIfAborted();
      if(!isCurrent(token))return;
      workspace=record.team_id??'private';
      select.value=workspace;
      if(!await refreshList(signal,token))return;
      signal?.throwIfAborted();
      if(kind==='purchase')await showPurchase(record,signal,token);
      else if(isCurrent(token))showLot(record);
      return;
    }
    select.value=workspace;
    if(!dirty){
      const previous=selected;
      if(!await refreshList(signal,token))return;
      signal?.throwIfAborted();
      if(previous?.kind==='purchase')await loadPurchase(previous.record.id,signal,token);
      if(previous?.kind==='lot')await loadLot(previous.record.id,signal,token);
    }
    signal?.throwIfAborted();
    status(dirty?'未提交输入仍保留，请保存或主动取消。':'台账已读取；查看不自动下载或产生外部订单。');
  }
  function inventoryActionVisibility(){const action=element('inventory-action').value,numeric=['consume','add','correct','dispose'].includes(action);const canLink=action==='consume'&&!selected?.record.team_id;
    element('inventory-link-label').hidden=!canLink;
    if(!canLink)element('inventory-entry').value='';
    element('inventory-action-quantity-label').hidden=!numeric;element('inventory-action-quantity').disabled=!numeric;element('inventory-action-quantity').required=numeric;element('inventory-action-quantity-label').firstChild.textContent=(action==='correct'?'校正后的总余量':'本次变化量')+'（'+(selected?.record.unit??'')+'）';element('inventory-action-metadata').hidden=action!=='edit';for(const input of element('inventory-action-metadata').querySelectorAll('input,textarea'))input.disabled=action!=='edit';}
  function showLot(record){
    selected={kind:'lot',record};dirty=false;for(const id of ['purchase-detail','inventory-create-form','purchase-create-form'])element(id).hidden=true;element('inventory-detail').hidden=false;element('inventory-detail-title').textContent=record.code+' · '+record.name;element('inventory-detail-summary').textContent=`${record.workspace} · ${record.quantity} ${record.unit} · ${record.status==='active'?'使用中':'已归档'} · 修订 ${record.revision} · ${record.alerts.low_stock?'低库存 · ':''}${expiryNames[record.alerts.expiry]}`;
    element('inventory-detail-title').tabIndex=-1;
    markCurrentRecord();
    const link=element('inventory-entry');
    link.replaceChildren(new Option('暂不关联',''));
    if(!record.team_id)request('/api/flow/index').then(({entries})=>{
      if(selected?.record!==record)return;
      for(const e of entries){
        const opt=new Option(e.title+' · '+(e.date||'未填日期')+' · '+e.id.slice(0,8),e.id);
        opt.dataset.revision=String(e.revision);link.append(opt);
      }
    }).catch(()=>{if(selected?.record===record)link.options[0].textContent='未能读取实验，暂不关联';});
    const metadata=element('inventory-metadata');metadata.replaceChildren();for(const [label,value] of [['厂家',record.manufacturer],['货号',record.catalogue],['批次',record.lot],['有效期',record.expires_on],['开封日期',record.opened_on],['位置 / 条件',record.storage],['备注',record.notes]])metadata.append(node('dt',label),node('dd',value||'未填写'));
    element('inventory-action-form').hidden=!['owner','editor'].includes(record.role);element('inventory-action-form').reset();for(const key of ['name','expires_on','opened_on','minimum','storage','notes'])element('inventory-edit-'+key).value=record[key];const actions=element('inventory-action');for(const item of actions.options)item.disabled=record.status==='archived'?item.value!=='restore':item.value==='restore'||item.value==='consume'&&record.alerts.expiry==='expired';actions.value=record.status==='archived'?'restore':record.alerts.expiry==='expired'?'dispose':'consume';inventoryActionVisibility();renderEvents(element('inventory-events'),record.events,record.unit);
    const receipts=element('inventory-receipts');receipts.replaceChildren();for(const item of record.receipts){const paragraph=node('p',`${item.reference} · ${item.quantity} ${record.unit} · ${item.created_at} `);paragraph.append(button('查看采购来源',()=>window.ColorLensNotebook.openPage('inventory','purchase/'+item.purchase_id)));receipts.append(paragraph);}if(!record.receipts.length)receipts.append(node('p','暂无采购来源；手工登记/补入不等于已经审批采购。'));element('inventory-detail').scrollIntoView({block:'start'});status('批次台账已读取；身份、单位固定，修订只追加流水。');
  }
  async function loadLot(id,signal,token=viewSerial){
    const record=await request('/api/inventory/detail',{id},{signal});
    signal?.throwIfAborted();
    if(isCurrent(token))showLot(record);
  }
  function receiveVisibility(){const existing=element('receive-mode').value==='existing';element('receive-existing-label').hidden=!existing;element('receive-lot').disabled=!existing;element('receive-lot').required=existing;element('receive-new-fields').hidden=existing;for(const input of element('receive-new-fields').querySelectorAll('input,textarea'))input.disabled=existing;}
  async function showPurchase(record,signal,token=viewSerial){
    if(!isCurrent(token))return false;
    selected={kind:'purchase',record};dirty=false;for(const id of ['inventory-detail','inventory-create-form','purchase-create-form'])element(id).hidden=true;element('purchase-detail').hidden=false;element('purchase-detail-title').textContent=record.name+' · '+statusNames[record.status];element('purchase-detail-summary').textContent=`${record.workspace} · 已到 ${record.received} / 批准 ${record.quantity} ${record.unit} · 剩余 ${record.remaining} ${record.unit} · 预计总额 CNY ${record.estimated_total}（非实际付款） · 修订 ${record.revision}`;element('purchase-metadata').textContent=`厂家：${record.manufacturer||'未填写'}\n货号：${record.catalogue||'未填写'}\n供应商：${record.supplier||'未填写'}\n申请者账号：${record.creator}\n申请原因：${record.justification}\n备注：${record.notes}`;
    element('purchase-detail-title').tabIndex=-1;
    markCurrentRecord();
    const write=['owner','editor'].includes(record.role),owner=record.role==='owner',own=record.creator===settings.user_id,allowed=write?['comment']:[];if(owner&&record.status==='pending'&&!own)allowed.push('approve','reject');if(write&&(owner||own)&&['pending','approved'].includes(record.status)&&record.received==='0')allowed.push('cancel');if(owner&&record.status==='partial')allowed.push('close');element('purchase-action-form').hidden=!allowed.length;element('purchase-action-form').reset();element('purchase-action').replaceChildren(...allowed.map(action=>option(action,actionNames[action])));
    renderEvents(element('purchase-events'),record.events);const receipts=element('purchase-receipts');receipts.replaceChildren();for(const item of record.receipts){const paragraph=node('p',`${item.reference} · ${item.quantity} ${record.unit} · ${item.created_at} `);paragraph.append(button('批次 '+item.code,()=>window.ColorLensNotebook.openPage('inventory','lot/'+item.lot_id)));receipts.append(paragraph);}if(!record.receipts.length)receipts.append(node('p','尚未记录到货。'));
    const receive=write&&['approved','partial'].includes(record.status);
    const receiveForm=element('inventory-receive-form');
    receiveForm.hidden=true;
    receiveForm.reset();
    targets=[];
    if(receive){
      const all=await request('/api/inventory/list',{team_id:record.team_id,status:'active'},{signal});
      signal?.throwIfAborted();
      if(!isCurrent(token)||selected?.record!==record)return false;
      const normalize=value=>value.trim().normalize('NFC').toUpperCase();
      targets=all.lots.filter(lot=>lot.unit===record.unit&&normalize(lot.manufacturer)===normalize(record.manufacturer)&&normalize(lot.catalogue)===normalize(record.catalogue)&&(record.catalogue||normalize(lot.name)===normalize(record.name)));
    }
    element('receive-lot').replaceChildren(option('','请选择匹配批次'),...targets.map(lot=>option(lot.id,lot.code+' · '+lot.lot+' · '+lot.quantity+' '+lot.unit)));
    receiveVisibility();
    receiveForm.hidden=!receive;
    element('purchase-detail').scrollIntoView({block:'start'});
    status('采购申请已读取；审批不自动下单、付款或发邮件。');
    return true;
  }
  async function loadPurchase(id,signal,token=viewSerial){
    const record=await request('/api/inventory/purchase',{id},{signal});
    signal?.throwIfAborted();
    if(isCurrent(token))await showPurchase(record,signal,token);
  }
  async function afterMutation(kind,record,token=viewSerial){
    if(!isCurrent(token))return;
    dirty=false;
    if(!await refreshList(undefined,token)||!isCurrent(token))return;
    if(kind==='purchase')await showPurchase(record,undefined,token);else if(isCurrent(token))showLot(record);
  }
  element('inventory-workspace').onchange=async event=>{const select=event.currentTarget,next=select.value;select.value=workspace;if(!await mayReplace(select))return;run(async()=>{workspace=next;select.value=workspace;clearDetail();element('inventory-query').value='';await refreshList();status('已切换空间，原空间库存不会转移或共享。');});};
  element('inventory-refresh').onclick=async event=>{if(await mayReplace(event.currentTarget))run(async()=>{dirty=false;await open();});};filterForm.onsubmit=event=>{event.preventDefault();run(refreshList);};
  element('inventory-new').onclick=async event=>{if(!await mayReplace(event.currentTarget))return;clearDetail();element('inventory-create-form').reset();element('inventory-create-unit').value='mL';element('inventory-create-form').hidden=false;element('inventory-consent-label').hidden=workspace==='private';element('inventory-consent').required=workspace!=='private';element('inventory-create-form').scrollIntoView({block:'start'});};
  element('purchase-new').onclick=async event=>{if(!await mayReplace(event.currentTarget))return;clearDetail();element('purchase-create-form').reset();element('purchase-create-unit').value='mL';element('purchase-create-form').hidden=false;};for(const prefix of ['inventory','purchase'])element(prefix+'-create-cancel').onclick=async event=>{if(await mayReplace(event.currentTarget)){element(prefix+'-create-form').hidden=true;dirty=false;}};
  element('inventory-create-form').onsubmit=event=>run.submit(event,async()=>{const token=viewSerial;const record=await request('/api/inventory/create',{...teamInput(),code:element('inventory-create-code').value,...readMetadata('inventory-create',true),unit:element('inventory-create-unit').value,quantity:element('inventory-create-quantity').value,consent:element('inventory-consent').checked});await afterMutation('lot',record,token);if(isCurrent(token))status('批次已登记；私人实验和其他空间资料没有公开。');});
  element('inventory-action').onchange=inventoryActionVisibility;element('inventory-action-form').onsubmit=event=>run.submit(event,async()=>{const token=viewSerial,target=selected?.record;if(!target)return;const record=await request('/api/inventory/action',{id:target.id,revision:target.revision,action:element('inventory-action').value,entry_id:element('inventory-entry').value||null,entry_revision:Number(element('inventory-entry').selectedOptions[0]?.dataset.revision)||null,quantity:element('inventory-action-quantity').value,...readMetadata('inventory-edit'),reason:element('inventory-action-reason').value});if(!isCurrent(token)||selected?.record!==target)return;await afterMutation('lot',record,token);if(isCurrent(token))status('库存变化已保存为新流水。');});
  element('purchase-create-form').onsubmit=event=>run.submit(event,async()=>{const token=viewSerial;const record=await request('/api/inventory/purchase-create',{...teamInput(),name:element('purchase-create-name').value,manufacturer:element('purchase-create-manufacturer').value,catalogue:element('purchase-create-catalogue').value,supplier:element('purchase-create-supplier').value,quantity:element('purchase-create-quantity').value,unit:element('purchase-create-unit').value,estimated_total:element('purchase-create-estimated').value,reason:element('purchase-create-reason').value,notes:element('purchase-create-notes').value,consent:element('purchase-consent').checked});await afterMutation('purchase',record,token);if(isCurrent(token))status('已提交待审批申请，没有发起真实订单或付款。');});
  element('purchase-action-form').onsubmit=event=>run.submit(event,async()=>{const token=viewSerial,action=element('purchase-action').value;const purchase=selected.record,reason=element('purchase-action-reason').value;
    if(['cancel','close'].includes(action)&&!await confirmWorkspaceAction(page,action==='close'?'关闭未到货余量':'取消采购申请',
      '此操作仅更新平台采购台账。实际供应商订单需另行处理。'))return;
    if(!isCurrent(token)||selected?.record!==purchase)return;
    const record=await request('/api/inventory/purchase-action',{id:purchase.id,revision:purchase.revision,action,reason});if(!isCurrent(token)||selected?.record!==purchase)return;await afterMutation('purchase',record,token);if(isCurrent(token))status('采购处理已保存，历史申请与到货记录未覆盖。');});
  element('receive-mode').onchange=receiveVisibility;element('inventory-receive-form').onsubmit=event=>run.submit(event,async()=>{const token=viewSerial,purchase=selected?.record;if(!purchase)return;const existing=element('receive-mode').value==='existing',target=targets.find(lot=>lot.id===element('receive-lot').value),result=await request('/api/inventory/receive',{id:purchase.id,revision:purchase.revision,reference:element('receive-reference').value,quantity:element('receive-quantity').value,reason:element('receive-reason').value,...existing?{lot_id:element('receive-lot').value,lot_revision:target?.revision}:{code:element('receive-code').value,lot:element('receive-lot-number').value,expires_on:element('receive-expires').value,minimum:element('receive-minimum').value,storage:element('receive-storage').value,notes:element('receive-notes').value}});if(!isCurrent(token)||selected?.record!==purchase)return;await afterMutation('purchase',result.purchase,token);if(isCurrent(token))status(result.replayed?'此到货编号已记账，本次仅返回现状，没有重复入库。':'到货数量、库存与采购状态已在同一事务内保存。');});
  element('inventory-detail-refresh').onclick=async event=>{if(await mayReplace(event.currentTarget))run(()=>loadLot(selected.record.id));};element('purchase-detail-refresh').onclick=async event=>{if(await mayReplace(event.currentTarget))run(()=>loadPurchase(selected.record.id));};
  for(const [id,kind,route] of [['inventory-export','lot','/api/inventory/archive'],['purchase-export','purchase','/api/inventory/purchase-archive']])element(id).onclick=()=>run(async()=>{const archive=await request(route,{id:selected.record.id});saveBlob(new Blob([JSON.stringify(archive,null,2)],{type:'application/json'}),'ColorLens-'+kind+'-'+selected.record.id+'.json');status('已主动导出单份台账，不是整个空间备份或财务凭证。');});
  page.addEventListener('input',event=>{if(event.target.closest('form')&&!event.target.closest('#inventory-filter-form'))dirty=true;});window.addEventListener('beforeunload',event=>{if(dirty||page.inert){event.preventDefault();event.returnValue='';}});
  function leave(){viewSerial++;dirty=false;}
  return {open,mayReplace,leave};
}
