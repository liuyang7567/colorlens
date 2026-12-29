import {mountSchedule,scheduleMarkup,scheduleIcon,localInput,dateKey,moveDate} from './equipment-schedule.mjs';
import {enhanceEquipmentCard,equipmentThumbnail} from './equipment-gallery.mjs';
import {request,saveBlob} from './transport.mjs';
import {confirmWorkspaceAction,startListLoad,workspaceAction} from './pages.mjs';

const element=id=>document.getElementById(id);
const statuses={available:'可预约',maintenance:'维护中',retired:'已退役',confirmed:'已预约',cancelled:'已取消',completed:'已完成'};
const actions={create:'设备登记',edit:'资料修订',maintenance:'进入维护',available:'恢复可预约',retire:'退役',book:'预约',cancel:'取消',complete:'人工使用记录'};
function node(tag,text,className){const result=document.createElement(tag);if(text!==undefined)result.textContent=text;if(className)result.className=className;return result;}
function option(value,label){const result=node('option',label);result.value=value;return result;}
function button(label,operation){const result=node('button',label,'button secondary');result.type='button';result.onclick=operation;return result;}
function fields(prefix){return `<label>设备名称<input id="${prefix}-name" maxlength="120" required></label><label>型号<input id="${prefix}-model" maxlength="120"></label><label>序列号<input id="${prefix}-serial" maxlength="120"></label><label>位置<input id="${prefix}-location" maxlength="200"></label><label>说明<textarea id="${prefix}-notes" maxlength="2000" rows="3"></textarea></label>`;}
const displayTime=value=>new Date(value).toLocaleString('zh-CN');
const displayDay=new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',weekday:'short'});
const displayClock=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit'});
const utcInput=id=>{const value=element(id).value;if(!value||!Number.isFinite(new Date(value).getTime()))throw new Error('请填写有效的本地时间。');return new Date(value).toISOString();};
export function mountEquipment(){
  const page=node('section');page.id='equipment-page';page.className='workspace-page';page.hidden=true;page.tabIndex=-1;page.setAttribute('aria-labelledby','equipment-title');page.innerHTML=`
    <div class="dialog-header eq-head">
      <div><span class="p4-seal">${scheduleIcon('calendar')}</span><h1 id="equipment-title">设备与预约</h1>
      <p>${window.desktopLab?.demo?'模拟体验 · 选择仪器后，点选周历中的空闲时段。':'本机个人台账 · 按电脑时区选时，保存为 UTC。'}</p></div>
      <div class="cloud-actions"><a href="#notebook" class="button secondary">返回我的实验</a>
      <button id="equipment-new" type="button" class="button primary" data-optic="create">登记设备</button></div>
    </div>
    <p id="equipment-status" class="cloud-status" role="status" aria-live="polite"></p>
    <div class="eq-catalog">
      <div class="eq-space">
        <label>设备空间<select id="equipment-workspace"><option value="private">我的私有设备</option></select></label>
        <p id="equipment-role"></p>
        <button id="equipment-refresh" type="button" class="button secondary" data-optic="sync">刷新设备</button>
      </div>
    <form id="equipment-create-form" hidden><h2>登记设备</h2><div class="sample-fields"><label>唯一设备编号<input id="equipment-create-code" maxlength="60" required></label>${fields('equipment-create')}</div><label id="equipment-consent-label" class="cloud-consent"><input id="equipment-consent" type="checkbox"> 我有权向当前团队登记此设备，预约用途和使用记录对整个团队可见。</label><div class="cloud-actions"><button class="button primary">保存设备</button><button id="equipment-create-cancel" type="button" class="button secondary">取消</button></div></form><div class="flow-equipment-filter"><label>地点<select id="equipment-location-filter"><option value="">全部地点</option></select></label><label>设备或功能<input type="search" id="equipment-find" placeholder="按名称、编号、型号或设备说明查找"></label><span id="equipment-found" role="status"></span></div><div id="equipment-list" class="template-catalog"></div>
      <p id="equipment-empty" hidden>没有匹配的仪器，请更换地点或搜索词。</p>
    </div>
    <section id="equipment-detail" hidden>
      <div class="eq-detail-head">
        <button id="equipment-back" type="button" class="button secondary">${scheduleIcon('back')}换设备</button>
        <span class="eq-miniature" aria-hidden="true"></span>
        <div><h2 id="equipment-detail-title"></h2><span id="equipment-detail-summary"></span></div>
        <div class="cloud-actions">
          <button id="equipment-detail-refresh" type="button" class="button secondary" aria-label="刷新此设备" title="刷新此设备">${scheduleIcon('refresh')}</button>
          <button id="equipment-see-agenda" type="button" class="button secondary">${scheduleIcon('list')}使用与归还</button>
          <button id="equipment-see-admin" type="button" class="button secondary">${scheduleIcon('tool')}设备资料</button>
        </div>
      </div>
      ${scheduleMarkup}
      <details id="equipment-admin"><summary>设备资料与维护</summary>
      <pre id="equipment-metadata"></pre>
      <button id="equipment-export" type="button" class="button secondary" data-optic="export">导出此设备 JSON</button>
    <form id="equipment-manage-form"><h3>设备维护与修订</h3><label>操作<select id="equipment-action"><option value="edit">修订设备资料</option><option value="maintenance">进入维护</option><option value="available">恢复可预约</option><option value="retire">退役</option></select></label><div id="equipment-edit-fields" class="sample-fields">${fields('equipment-edit')}</div><label>原因<textarea id="equipment-manage-reason" rows="2" maxlength="1000" required></textarea></label><p>维护/退役前须明确取消所有未结束预约，不会静默取消已有安排。</p><button class="button secondary">保存设备变化</button></form>
    </details>
    <section class="equipment-agenda" aria-labelledby="equipment-agenda-title"><div class="equipment-agenda-heading"><h3 id="equipment-agenda-title">预约记录与实际使用</h3><button id="equipment-jump-book" type="button" class="button primary" hidden>填写预约</button></div><div class="equipment-week-controls"><label>起始日期<input id="equipment-week" type="date"></label><label>预约状态<select id="equipment-booking-state"><option value="all">全部</option><option value="confirmed">已预约</option><option value="cancelled">已取消</option><option value="completed">已完成</option></select></label><div class="equipment-week-actions"><button id="equipment-week-prev" type="button" class="button secondary">前七天</button><button id="equipment-week-today" type="button" class="button secondary">从今天起</button><button id="equipment-week-next" type="button" class="button secondary">后七天</button></div></div><p id="equipment-booking-count" class="cloud-status" role="status"></p><ol id="equipment-days" aria-label="七天预约数量"></ol><div id="equipment-bookings"></div></section>
    <form id="equipment-booking-action-form" hidden><h3 id="equipment-booking-action-title">处理预约</h3><label>操作<select id="equipment-booking-action"><option value="cancel">取消预约</option><option value="complete">填写实际使用记录</option></select></label><div id="equipment-actual-fields" class="sample-fields"><label>实际开始（人工填写）<input id="equipment-actual-start" type="datetime-local" required></label><label>实际结束（人工填写）<input id="equipment-actual-end" type="datetime-local" required></label></div><label>说明<textarea id="equipment-booking-reason" maxlength="1000" rows="2" required></textarea></label><button class="button primary">保存预约处理</button></form><details id="equipment-audit"><summary>操作记录</summary><p id="equipment-events-count"></p><div id="equipment-events"></div></details></section>`;
  document.querySelector('main').append(page);const navigation=button('设备与预约',()=>window.ColorLensNotebook.openPage('equipment').catch(error=>toast(error.message,true)));navigation.className='nav-button';navigation.id='nav-equipment';navigation.dataset.view='equipment';element('nav-archive').before(navigation);const mobile=button('设备与预约',navigation.onclick);mobile.dataset.view='equipment';document.querySelector('.mobile-nav').append(mobile);
  const agenda=page.querySelector('.equipment-agenda'),week=element('equipment-week'),bookingState=element('equipment-booking-state');
  const detail=element('equipment-detail'),catalog=page.querySelector('.eq-catalog'),admin=element('equipment-admin');
  catalog.before(detail);
  admin.before(agenda,element('equipment-booking-action-form'));
  const schedule=mountSchedule(page,{
    changed:()=>{dirty=true;},isCurrent:device=>current===device
  });
  element('equipment-back').onclick=async e=>{
    const id=current?.id;
    if(!await mayReplace(e.currentTarget)||id!==current?.id)return;
    clear();
    status('选择设备查看未来两周的预约。');
    window.scrollTo({top:0});
    const selected=catalog.querySelector('[data-device-id="'+id+'"] button');
    (selected?.closest('[hidden]')?element('equipment-find'):selected)?.focus({preventScroll:true});
  };
  element('equipment-see-admin').onclick=()=>{admin.open=true;admin.scrollIntoView({block:'start'});admin.querySelector('summary').focus({preventScroll:true});};
  // An overnight checkout must still be reachable after the date or filter changes.
  const activeUse=()=>current?.bookings.find(b=>b.status==='confirmed'&&b.started_at!=null&&b.owner===settings.user_id);
  element('equipment-see-agenda').onclick=()=>{
    const active=activeUse();
    if(active){
      if(!agenda.querySelector('[data-use="return"]')){
        week.value=dateKey(active.starts_at);
        bookingState.value='all';
        renderBookings();
      }
      const target=agenda.querySelector('[data-use="return"]');
      if(target){
        target.scrollIntoView({block:'center'});
        target.focus({preventScroll:true});
        return;
      }
    }
    agenda.scrollIntoView({block:'start'});
    week.focus({preventScroll:true});
  };
  let workspace='private',settings=null,listing=null,current=null,booking=null,dirty=false;
  const status=value=>{element('equipment-status').textContent=value;};
  const mayReplace=async invoker=>!page.inert&&(!dirty||await confirmWorkspaceAction(page,'放弃未提交输入',
    '设备与预约中有尚未提交的输入。确认后将放弃这些输入。',invoker))&&!page.inert;
  const readFields=prefix=>Object.fromEntries(['name','model','serial','location','notes'].map(key=>[key,element(prefix+'-'+key).value]));
  const run=workspaceAction(page,error=>{status(error.message);toast(error.message,true);});
  const filter=element('equipment-find'),locationFilter=element('equipment-location-filter');
  function filterDevices(){
    const q=filter.value.trim().toLocaleLowerCase();
    let found=0;
    const cards=element('equipment-list').querySelectorAll('[data-device-id]');
    for(const card of cards){
      const device=listing.devices.find(x=>x.id===card.dataset.deviceId);
      card.hidden=!device||(locationFilter.value!==''&&locationFilter.value!==device.location)||
        ![device.name,device.code,device.notes,device.model,device.location].join(' ').toLocaleLowerCase().includes(q);
      if(!card.hidden)found++;
    }
    element('equipment-found').textContent=found+' 台设备';
    element('equipment-empty').hidden=found>0||!listing?.devices.length;
  }
  filter.oninput=filterDevices;
  locationFilter.onchange=filterDevices;
  function showSlots(day){
    const target=element('equipment-slots'),form=element('equipment-book-form');
    target.replaceChildren();
    target.hidden=form.hidden;
    if(form.hidden||!day)return;
    const id=current.id,revision=current.revision;
    const start=new Date(day+'T00:00:00'),limit=moveDate(start,1).getTime();
    const caption=node('p',day+' · 每格 30 分钟，点选后可修改起止时间。已占用和过去的时段不可选。');
    target.append(caption);
    const grid=node('div',undefined,'slot-grid');
    const now=Date.now();
    let first=false;
    for(let t=start.getTime();t<limit;t+=1800000){
      const end=t+1800000;
      const conflict=current.bookings.some(b=>b.status==='confirmed'&&b.starts_at<end&&b.ends_at>t);
      const label=displayClock.format(t);
      const slot=button(label,()=>{
        if(current?.id!==id||current.revision!==revision||page.inert||form.hidden)return;
        if(!schedule.choose(t,true)){showSlots(day);return;}
        status('已填入 '+day+' '+label+' 的时段。确认预约后才会写入台账。');
      });
      slot.disabled=conflict||t<now||t>now+365*86400000;
      slot.title=label+(conflict?' · 已占用':slot.disabled?' · 不可选':' · 可选');
      slot.setAttribute('aria-label',slot.title);
      if(!first&&!slot.disabled){slot.dataset.first='true';first=true}
      grid.append(slot);
    }
    target.append(grid);
    grid.querySelector('[data-first]')?.focus({preventScroll:true});
  }
  function appointmentLabel(device,item){
    return device.code+' · '+device.name+'，'+displayTime(item.start)+' 至 '+displayTime(item.end);
  }
  async function trackUsage(device,item,invoker){
    const action=item.started_at?'return':'start',label=item.started_at?'归还设备':'开始使用';
    if(!await mayReplace(invoker)||current!==device)return;
    const question=appointmentLabel(device,item)+'。'+
      (item.started_at?'将以当前时间结束使用并释放剩余时段。':'将以当前时间登记使用。此操作只记录本机台账。');
    if(!await confirmWorkspaceAction(page,label,question,invoker)||current!==device)return;
    await run(async()=>{
      if(current!==device)return;
      const requestBody={id:device.id,revision:device.revision,booking_id:item.id,
        booking_revision:item.revision,action,reason:'人工登记 · '+label};
      await after(await request('/api/equipment/booking-action',requestBody),dateKey(item.starts_at));
      status(item.started_at?'已归还并记录实际时长。':'使用已开始，归还时将记录实际时长。');
    });
  }
  function markCurrentDevice(){
    for(const card of element('equipment-list').querySelectorAll('[data-device-id]')){
      const control=card.querySelector('button');
      if(card.dataset.deviceId===current?.id)control.setAttribute('aria-current','true');
      else control.removeAttribute('aria-current');
    }
  }
  function clear(){schedule.clear();bookingLookup++;page.dataset.detail='false';current=null;booking=null;dirty=false;element('equipment-create-form').hidden=element('equipment-detail').hidden=true;markCurrentDevice();}
  async function refreshList(signal){
    const target=element('equipment-list'),finishLoading=startListLoad(target);
    status('正在读取设备列表…');
    try {
      const result=await request('/api/equipment/list',{team_id:workspace==='private'?null:workspace},{signal});
      signal?.throwIfAborted();
      listing=result;
    } catch(error) {
      if(!signal?.aborted)status('设备列表未能载入。');
      throw error;
    } finally {
      finishLoading();
    }
    element('equipment-role').textContent=listing.workspace+' · '+(listing.role==='owner'?'本机用户，可维护与预约':listing.role==='editor'?'编辑者，可预约':'只读成员，不可维护或预约');
    element('equipment-new').hidden=listing.role!=='owner';
    target.replaceChildren();
    for(const device of listing.devices){
      const card=node('article',undefined,'template-card');
      card.dataset.deviceId=device.id;
      const view=button('查看 / 预约',async event=>{if(await mayReplace(event.currentTarget))run(()=>loadDevice(device.id),element('equipment-detail-title'));});
      card.append(node('h3',device.code+' · '+device.name),node('p',statuses[device.status]+' · '+(device.location||'未登记位置')),view);
      enhanceEquipmentCard(card,device);
      target.append(card);
    }
    const last=locationFilter.value;
    const locations=[...new Set(listing.devices.map(d=>d.location).filter(Boolean))].sort();
    locationFilter.replaceChildren(option('','全部地点'),...locations.map(x=>option(x,x)));
    if(locations.includes(last))locationFilter.value=last;
    filterDevices();
    if(!listing.devices.length)target.append(node('p','此空间还没有设备，私人设备不会自动出现在团队中。','empty-result'));
    markCurrentDevice();
  }
  async function open(id,signal){
    if(id){clear();filter.value='';locationFilter.value='';}
    const result=await request('/api/equipment',undefined,{signal});
    signal?.throwIfAborted();
    settings=result;
    const selector=element('equipment-workspace');
    selector.replaceChildren(...settings.workspaces.map(item=>option(item.team_id??'private',item.name)));
    if(!settings.workspaces.some(item=>(item.team_id??'private')===workspace)){
      workspace='private';
      clear();
    }
    if(id){
      const device=await request('/api/equipment/detail',{id},{signal});
      signal?.throwIfAborted();
      workspace=device.team_id??'private';
      selector.value=workspace;
      await refreshList(signal);
      signal?.throwIfAborted();
      showDevice(device);
      return;
    }
    selector.value=workspace;
    if(!dirty){
      const previous=current?.id;
      await refreshList(signal);
      signal?.throwIfAborted();
      if(previous)await loadDevice(previous,signal);
    }
    signal?.throwIfAborted();
    status(dirty?'未提交输入仍保留。':window.desktopLab?.demo?'模拟台账仅保存在这台电脑，不会占用真实仪器。':'设备台账已读取，不连接或控制仪器。');
  }
  function manageVisibility(){const visible=element('equipment-action').value==='edit';element('equipment-edit-fields').hidden=!visible;for(const input of element('equipment-edit-fields').querySelectorAll('input,textarea'))input.disabled=!visible;}
  function actualVisibility(){const visible=element('equipment-booking-action').value==='complete';element('equipment-actual-fields').hidden=!visible;for(const input of element('equipment-actual-fields').querySelectorAll('input'))input.disabled=!visible;}
  function renderBookings(){
    if(!current)return;
    const start=new Date((week.value||dateKey(Date.now()))+'T00:00:00');
    if(!week.value)week.value=dateKey(start);
    const end=moveDate(start,7),state=bookingState.value,target=element('equipment-bookings');
    const visible=current.bookings.filter(item=>item.starts_at<end.getTime()&&item.ends_at>start.getTime()&&(state==='all'||item.status===state))
      .sort((a,b)=>a.starts_at-b.starts_at);
    target.replaceChildren();
    element('equipment-booking-count').textContent=`${visible.length} 条预约，使用本机时区。选择日期查看 30 分钟时段。`;
    const days=element('equipment-days');days.replaceChildren();
    let slots=element('equipment-slots');
    if(!slots){slots=node('div');slots.id='equipment-slots';days.after(slots)}
    slots.replaceChildren();slots.hidden=true;
    const groups=new Map();
    for(let offset=0;offset<7;offset++){
      const day=moveDate(start,offset),next=moveDate(start,offset+1),key=dateKey(day),label=displayDay.format(day);
      const count=visible.filter(item=>item.starts_at<next.getTime()&&item.ends_at>day.getTime()).length;
      const item=node('li');item.dataset.hasBooking=String(count>0);
      if(!element('equipment-book-form').hidden){
        const choose=button(label,()=>{
          days.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b===choose)));
          showSlots(key);
        });
        choose.title='选择 '+key+' 的半小时时段';
        choose.setAttribute('aria-pressed','false');item.append(choose);
      }else item.append(node('strong',label));
      item.append(node('span',count+' 条'));days.append(item);
      groups.set(key,{label,bookings:[]});
    }
    for(const item of visible)groups.get(dateKey(Math.max(start.getTime(),item.starts_at))).bookings.push(item);
    for(const {label,bookings} of groups.values()){
      if(!bookings.length)continue;
      const group=node('section',undefined,'equipment-booking-group');group.append(node('h4',label));
      for(const item of bookings){
        const article=node('article',undefined,'template-card equipment-booking');
        article.dataset.bookingId=item.id;article.dataset.status=item.status;
        const range=dateKey(item.starts_at)===dateKey(item.ends_at)&&item.starts_at>=start.getTime()
          ?displayClock.format(item.starts_at)+' – '+displayClock.format(item.ends_at)
          :displayTime(item.start)+' – '+displayTime(item.end);
        const meta=node('div',undefined,'equipment-booking-time');
        meta.append(node('strong',range),node('span',item.status==='confirmed'&&item.started_at?'使用中':statuses[item.status],'equipment-booking-status'));
        const content=node('div');
        if(item.entry_id)content.append(button('查看实验 · '+item.entry_id.slice(0,8),()=>window.ColorLensFlow.openEntry(item.entry_id),'text-button'));
        content.append(node('p',item.purpose||'未填写用途'),node('small',item.actor_name+' · '+item.owner.slice(0,8)));
        if(item.started_at)content.append(node('small','已登记开始 · '+displayTime(item.started_at)));
        if(item.status==='confirmed'&&item.owner===settings.user_id&&!current.team_id&&current.status==='available'&&
          (item.started_at||(item.starts_at<=Date.now()&&item.ends_at>Date.now()))){
          const device=current;
          const action=button(item.started_at?'归还设备':'开始使用',e=>trackUsage(device,item,e.currentTarget));
          action.dataset.use=item.started_at?'return':'start';content.append(action);
        }
        if(item.actual_minutes!==null)content.append(node('p','人工记录使用 '+Number(item.actual_minutes.toFixed(2))+' 分钟。'));
        article.append(meta,content);
        if(['owner','editor'].includes(current.role)&&item.status==='confirmed'&&(current.role==='owner'||item.owner===settings.user_id)){
          article.append(button('处理预约',async event=>{
            if(!await mayReplace(event.currentTarget))return;
            booking=item;dirty=false;
            element('equipment-booking-action-form').reset();element('equipment-booking-action-form').hidden=false;
            element('equipment-booking-action-title').textContent='处理预约 · '+appointmentLabel(current,item);
            element('equipment-actual-start').value=localInput(item.started_at||item.starts_at);
            element('equipment-actual-end').value=localInput(Date.now());
            actualVisibility();element('equipment-booking-action-form').scrollIntoView({block:'start'});
            element('equipment-booking-action').focus({preventScroll:true});
          }));
        }
        group.append(article);
      }
      target.append(group);
    }
    if(!visible.length){
      const empty=node('div',undefined,'empty-result');
      empty.append(node('p','所选日期和状态下没有预约。'));
      if(state!=='all')empty.append(button('查看全部状态',()=>{
        bookingState.value='all';
        renderBookings();
        const trigger=bookingState.nextElementSibling?.querySelector('button[role=combobox]');
        (trigger||bookingState).focus();
      }));
      target.append(empty);
    }
  }
  let bookingLookup=0;
  function showDevice(device,bookedDate=null,{keepDraft=false,savedAt}={}){
    page.dataset.detail='true';
    if(!keepDraft){admin.open=false;element('equipment-audit').open=false;}
    const previous=element('equipment-book-entry').selectedOptions[0];
    const sameDevice=current?.id===device.id;
    current=device;booking=null;dirty=keepDraft;
    element('equipment-create-form').hidden=true;element('equipment-detail').hidden=false;
    element('equipment-detail-title').textContent=device.code+' · '+device.name;
    element('equipment-detail-title').tabIndex=-1;
    detail.querySelector('.eq-miniature').replaceChildren(equipmentThumbnail(device.name));
    markCurrentDevice();
    const availability=activeUse()?'使用中 · 待归还':device.status==='available'?'开放预约':statuses[device.status];
    element('equipment-detail-summary').textContent=[device.location||'位置未登记',availability,window.desktopLab?.demo?'模拟设备 · 本机时间':device.workspace+' · 本机时间'].join('   ·   ');
    element('equipment-metadata').textContent=`型号：${device.model||'未填写'}\n序列号：${device.serial||'未填写'}\n位置：${device.location||'未填写'}\n说明：${device.notes}`;
    element('equipment-manage-form').reset();element('equipment-manage-form').hidden=device.role!=='owner';
    for(const key of ['name','model','serial','location','notes'])element('equipment-edit-'+key).value=device[key];
    manageVisibility();
    const canBook=['owner','editor'].includes(device.role)&&device.status==='available';
    const target=element('equipment-book-entry');
    target.replaceChildren(new Option('暂不关联',''));
    const retain=keepDraft&&previous?.value;
    if(retain){
      const stale=new Option(previous.textContent+'（请重选）',previous.value,false,true);
      stale.disabled=true;stale.dataset.stale='true';
      target.append(stale);
    }
    const token=++bookingLookup;
    if(canBook&&!device.team_id)request('/api/flow/index').then(({entries})=>{
      if(token!==bookingLookup||current!==device)return;
      for(const e of entries){
        const opt=new Option(e.title+' · '+(e.date||'未填日期')+' · '+e.id.slice(0,8),e.id);
        opt.dataset.revision=String(e.revision);
        target.append(opt);
        if(retain&&e.id===retain&&previous.dataset.revision===opt.dataset.revision&&target.selectedOptions[0]?.dataset.stale){
          target.selectedOptions[0].remove();opt.selected=true;
        }
      }
      schedule.update();
    }).catch(()=>{if(token===bookingLookup)target.options[0].textContent='未能读取实验，暂不关联';});
    schedule.show(device,{keepDraft,savedAt});
    element('equipment-jump-book').hidden=!canBook;
    if(!sameDevice||!week.value||bookedDate)week.value=bookedDate||dateKey(Date.now());
    if(!sameDevice||bookedDate)bookingState.value='all';
    element('equipment-booking-action-form').hidden=true;renderBookings();
    element('equipment-events-count').textContent='显示最近 '+device.events.length+' / '+device.events_total+' 条，主动 JSON 导出包含全部记录。';
    const events=element('equipment-events');events.replaceChildren();
    for(const event of device.events){
      const article=node('article',undefined,'team-event');
      article.append(node('strong','修订 '+event.revision+' · '+(event.kind==='book'&&event.data.booking?.started_at?'开始使用':actions[event.kind])),node('small',event.actor_name+' · '+event.owner.slice(0,8)+' · '+event.created_at),node('pre',event.reason));
      const details=node('details');details.append(node('summary','查看当时设备与预约'),node('pre',JSON.stringify(event.data,null,2)));article.append(details);events.append(article);
    }
    if(!keepDraft){
      if(bookedDate&&!savedAt)agenda.scrollIntoView({block:'start'});
      else window.scrollTo({top:0,behavior:'instant'});
    }
    status('设备及预约已读取，实际使用记录均为人工申报。');
  }
  async function loadDevice(id,signal){
    const device=await request('/api/equipment/detail',{id},{signal});
    signal?.throwIfAborted();
    showDevice(device);
  }
  async function after(record,bookedDate,options){
    showDevice(record,bookedDate,options);
    await refreshList().catch(()=>toast('写入已成功，设备列表待刷新。',true));
  }
  element('equipment-workspace').onchange=async event=>{const select=event.currentTarget,next=select.value;select.value=workspace;if(!await mayReplace(select))return;run(async()=>{workspace=next;select.value=workspace;clear();await refreshList();status('已切换空间，没有转移或公开私人设备。');});};element('equipment-refresh').onclick=async event=>{if(await mayReplace(event.currentTarget))run(async()=>{dirty=false;await open();});};
  element('equipment-new').onclick=async event=>{if(!await mayReplace(event.currentTarget))return;clear();element('equipment-create-form').reset();element('equipment-create-form').hidden=false;element('equipment-consent-label').hidden=workspace==='private';element('equipment-consent').required=workspace!=='private';};element('equipment-create-cancel').onclick=async event=>{if(await mayReplace(event.currentTarget)){element('equipment-create-form').hidden=true;dirty=false;}};
  element('equipment-create-form').onsubmit=event=>run.submit(event,async()=>{await after(await request('/api/equipment/create',{team_id:workspace==='private'?null:workspace,code:element('equipment-create-code').value,...readFields('equipment-create'),consent:element('equipment-consent').checked}));});
  element('equipment-action').onchange=manageVisibility;element('equipment-manage-form').onsubmit=event=>run.submit(event,async()=>{await after(await request('/api/equipment/action',{id:current.id,revision:current.revision,action:element('equipment-action').value,...readFields('equipment-edit'),reason:element('equipment-manage-reason').value}));});
  element('equipment-book-form').onsubmit=event=>run.submit(event,async()=>{
    const device=current;
    const {start,end}=schedule.read(device);
    const selected=element('equipment-book-entry').selectedOptions[0];
    const body={id:device.id,revision:device.revision,start,end,entry_id:selected?.value||null,
      entry_revision:Number(selected?.dataset.revision)||null,purpose:element('equipment-book-purpose').value};
    let record;
    try{record=await request('/api/equipment/book',body);}
    catch(error){
      if([404,409].includes(error.status)&&current===device){
        const latest=await request('/api/equipment/detail',{id:device.id}).catch(()=>null);
        if(latest?.id===device.id&&current===device){
          showDevice(latest,null,{keepDraft:true});
          throw Error(error.message+' 已刷新周历并保留预约输入，请重新核对。');
        }
      }
      throw error;
    }
    if(current!==device||record.id!==device.id)throw Error('设备已切换，请在原仪器核对预约结果。');
    await after(record,dateKey(start),{savedAt:Date.parse(start)});
    status('预约已保存。');
  });
  element('equipment-jump-book').onclick=()=>{
    element('equipment-schedule').scrollIntoView({block:'start'});
    (element('equipment-schedule-grid').querySelector('[tabindex="0"]')||element('equipment-book-free')).focus({preventScroll:true});
  };
  for(const [id,days] of [['prev',-7],['next',7]])element('equipment-week-'+id).onclick=()=>{
    const date=new Date((week.value||dateKey(Date.now()))+'T00:00:00');
    week.value=dateKey(moveDate(date,days));renderBookings();
  };
  element('equipment-week-today').onclick=()=>{week.value=dateKey(Date.now());renderBookings();};
  week.onchange=renderBookings;bookingState.onchange=renderBookings;
  element('equipment-booking-action').onchange=actualVisibility;element('equipment-booking-action-form').onsubmit=event=>run.submit(event,async()=>{const action=element('equipment-booking-action').value;const device=current,appointment=booking,reason=element('equipment-booking-reason').value;
    if(!appointment||!device?.bookings.includes(appointment))throw Error('设备或预约已切换，请重新选择预约。');
    if(action==='cancel'){
      const warning=appointment.started_at?'已经登记开始。正常结束使用请选“归还设备”。仅在误登记时取消。':'此时段将被释放，取消原因保留在历史中。';
      if(!await confirmWorkspaceAction(page,'取消预约',appointmentLabel(device,appointment)+'。'+warning))return;
    }
    if(current!==device||booking!==appointment)return;
    await after(await request('/api/equipment/booking-action',{id:device.id,revision:device.revision,booking_id:appointment.id,booking_revision:appointment.revision,action,reason,...action==='complete'?{actual_start:utcInput('equipment-actual-start'),actual_end:utcInput('equipment-actual-end')}:{}}));status('预约处理已记录，没有覆盖原用途或时段。');});
  element('equipment-detail-refresh').onclick=async event=>{if(await mayReplace(event.currentTarget))run(()=>loadDevice(current.id));};element('equipment-export').onclick=()=>run(async()=>{const archive=await request('/api/equipment/archive',{id:current.id});saveBlob(new Blob([JSON.stringify(archive,null,2)],{type:'application/json'}),'ColorLens-equipment-'+current.id+'.json');status('已主动导出单设备 JSON；不是全空间备份或仪器原始日志。');});page.addEventListener('input',event=>{if(event.target.closest('form'))dirty=true;});window.addEventListener('beforeunload',event=>{if(dirty||page.inert){event.preventDefault();event.returnValue='';}});return {open,mayReplace};
}
