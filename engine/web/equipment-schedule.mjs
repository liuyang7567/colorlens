// Calendar dates use the workstation's local day. Durations and database overlap are elapsed time.
const minute=60000, halfHour=30*minute, day=86400000;
const pad=n=>String(n).padStart(2,'0');
export function localInput(value){
  const d=new Date(value);
  return new Date(d.getTime()-d.getTimezoneOffset()*minute).toISOString().slice(0,16);
}
export const dateKey=value=>localInput(value).slice(0,10);
export const moveDate=(date,days)=>new Date(date.getFullYear(),date.getMonth(),date.getDate()+days);
const weekday=new Intl.DateTimeFormat('zh-CN',{weekday:'short'});
const shortDate=d=>(d.getMonth()+1)+'月'+d.getDate()+'日';
const clock=t=>localInput(t).slice(11);
const intersects=(a,b,start,end)=>a<end&&b>start;
const labels={past:'已过期',busy:'已占用',mine:'我的预约',using:'使用中',maintenance:'维护中',retired:'已退役',free:'空闲',invalid:'不可用'};
const canEdit=device=>['owner','editor'].includes(device.role);
export const canReserve=device=>canEdit(device)&&device.status==='available';
export function twoWeeks(now){
  const base=new Date(now);
  return Array.from({length:14},(_,i)=>moveDate(base,i));
}

export function scheduleProblem(device,start,end,now,manual=false){
  if(!device||!canEdit(device))return '只读权限，无法预约。';
  if(device.status!=='available')return '设备'+(labels[device.status]||'不可用')+'，无法预约。';
  if(!Number.isFinite(start)||!Number.isFinite(end))return '请选择完整的起止时间。';
  if(end<=start)return '结束时间应晚于开始时间。';
  if(start<now-(manual?15*minute:0)||end<=now)return '时段已过期，请重新选择。';
  if(start>now+365*day)return '开始时间须在未来一年内。';
  if(end-start<minute||end-start>7*day)return '时长须在 1 分钟至 7 天之间。';
  if(!manual&&end>moveDate(new Date(now),14).getTime())return '超出两周范围，请缩短时长或改用自由时间。';
  const conflict=device.bookings.find(b=>b.status==='confirmed'&&intersects(b.starts_at,b.ends_at,start,end));
  if(conflict)return '与 '+shortDate(new Date(conflict.starts_at))+' '+clock(conflict.starts_at)+' 的预约冲突，请换时间。';
  return '';
}

export function slotState(device,start,now){
  if(device.status!=='available')return device.status==='maintenance'?'maintenance':'retired';
  if(!Number.isFinite(start))return 'invalid';
  // A grid cell can contain adjacent bookings of less than half an hour.
  // Prefer actual use, regardless of the order of the ledger response.
  let occupied='';
  for(const booking of device.bookings){
    if(booking.status!=='confirmed'||!intersects(booking.starts_at,booking.ends_at,start,start+halfHour))continue;
    if(booking.started_at!=null)return 'using';
    if(booking.owner===device.user_id)occupied='mine';
    else if(!occupied)occupied='busy';
  }
  if(occupied)return occupied;
  return start<now?'past':'free';
}

// A skipped local minute (e.g. a DST change) must not silently turn into a different time.
function parseLocal(value){
  const t=Date.parse(value);
  return Number.isFinite(t)&&localInput(t)===value?t:NaN;
}

const paths={
  back:'M20 12H4m7-7-7 7 7 7',
  calendar:'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 14h1m3 0h1m3 0h1m-9 3h1m3 0h1',
  check:'m4 12 5 5L20 6',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  refresh:'M20 11a8 8 0 0 0-14-5L3 9m0-5v5h5M4 13a8 8 0 0 0 14 5l3-3m0 5v-5h-5',
  lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  tool:'M20 4l-5 5-2-2 4-5a6 6 0 0 0-7 7l-7 8a2.8 2.8 0 0 0 4 4l8-7a6 6 0 0 0 5-10z',
  list:'M8 6h13M8 12h13M8 18h13M3 6h1m-1 6h1m-1 6h1',
};
export const scheduleIcon=name=>`<svg class="eq-symbol" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
export const scheduleMarkup=`
  <section id="equipment-schedule" aria-labelledby="equipment-schedule-title">
    <div class="eq-week">
      <div class="eq-period">
        <h3 id="equipment-schedule-title">${scheduleIcon('calendar')}预约周历</h3>
        <span id="equipment-schedule-range"></span>
        <div class="eq-switch" role="group" aria-label="从今天起的两周">
          <button type="button" data-week="0" id="equipment-schedule-week-0">第 1 周</button>
          <button type="button" data-week="1" id="equipment-schedule-week-1">第 2 周</button>
        </div>
      </div>
      <div id="equipment-schedule-scroll">
        <table id="equipment-schedule-grid" aria-label="本机时间，每格 30 分钟，方向键移动，回车选择">
          <thead></thead><tbody></tbody>
        </table>
      </div>
      <div class="eq-legend">
        <span data-key="free">空闲</span><span data-key="past">已过</span><span data-key="selected">选中</span><span data-key="mine">我的预约</span>
        <span data-key="busy">占用</span><span data-key="using">使用中</span><span data-key="maintenance">维护</span>
        <button id="equipment-schedule-now" type="button">${scheduleIcon('clock')}此刻</button>
      </div>
    </div>
    <aside class="eq-confirm" aria-label="预约确认">
      <form id="equipment-book-form" novalidate>
        <div class="eq-confirm-head">
          <h3>确认预约</h3>
          <button type="button" id="equipment-book-free" aria-expanded="false" aria-controls="equipment-book-times">自由时间</button>
        </div>
        <div class="eq-choice">
          <strong id="equipment-book-device"></strong>
          <span id="equipment-book-date"></span>
          <b id="equipment-book-range"></b>
          <button type="button" class="button secondary" id="equipment-book-return-week" hidden>返回所选周</button>
        </div>
        <div id="equipment-book-times" hidden>
          <label>开始时间<input id="equipment-book-start" type="datetime-local" required></label>
          <label>结束时间<input id="equipment-book-end" type="datetime-local" required></label>
          <small>可补登 15 分钟内开始且尚未结束的时段。点周历将重新选择 30 分钟。</small>
        </div>
        <div id="equipment-book-presets">
          <span>使用时长 <small>分钟</small></span>
          <div id="equipment-book-duration" class="eq-switch" role="group" aria-label="使用时长（分钟）">
            ${[30,60,90,120,'custom'].map(n=>`<button type="button" data-duration="${n}">${n==='custom'?'自定义':n}</button>`).join('')}
          </div>
          <label id="equipment-custom-field" hidden>自定义分钟数<input type="number" min="1" max="10080" step="1" id="equipment-book-custom" value="150"></label>
        </div>
        <label>预约用途 <small>选填</small><textarea id="equipment-book-purpose" maxlength="500" rows="2" placeholder="填写本次使用目的"></textarea></label>
        <label id="equipment-entry-field">关联实验 <small>选填</small><select id="equipment-book-entry"><option value="">暂不关联</option></select></label>
        <div class="eq-submit">
          <p id="equipment-book-hint" role="status" aria-live="polite"></p>
          <button type="submit" class="button primary" id="equipment-book-save" disabled>${scheduleIcon('check')}确认预约</button>
        </div>
      </form>
      <div id="equipment-book-locked" hidden>
        ${scheduleIcon('lock')}<h3></h3><p></p>
        <button type="button" class="button secondary" id="equipment-locked-manage">设备维护</button>
      </div>
    </aside>
  </section>`;

const byId=id=>document.getElementById('equipment-'+id);
function part(parent,tag,text){
  const el=document.createElement(tag);
  if(text!==undefined)el.textContent=text;
  parent.append(el);
  return el;
}

export function mountSchedule(page,{changed,isCurrent}){
  const root=byId('schedule'),table=byId('schedule-grid'),scroll=byId('schedule-scroll');
  const form=byId('book-form'),start=byId('book-start'),end=byId('book-end');
  const entry=byId('book-entry'),custom=byId('book-custom'),hint=byId('book-hint');
  const weeks=root.querySelectorAll('[data-week]'),durations=root.querySelectorAll('[data-duration]');
  let device,dates,week=0,mode='30',manual=false,cells=[],ticker,receipt='';
  const live=()=>device&&isCurrent(device)&&!page.inert&&!page.hidden&&!root.closest('[hidden]');
  const duration=()=>Number(mode==='custom'?custom.value:mode);
  const validLength=()=>Number.isInteger(duration())&&duration()>0&&duration()<=10080;
  const toEnd=at=>Number.isFinite(at)&&validLength()?localInput(at+duration()*minute):'';

  // Keep a draft when browsing. A genuine cross-week reservation is visible
  // on both pages, but an end exactly at midnight does not occupy the next day.
  function outsideWeek(from,until){
    const first=dates[week*7];
    return !manual&&until>from&&!intersects(from,until,+first,+moveDate(first,7));
  }
  function problem(now){
    if(!manual&&!validLength())return '请输入 1 至 10080 之间的整数分钟数。';
    if(!start.value&&!manual)return '点选空闲格，每格 30 分钟。';
    if(!manual&&end.value!==toEnd(parseLocal(start.value)))return '请重新选择开始时段。';
    const from=parseLocal(start.value),until=parseLocal(end.value);
    const invalid=scheduleProblem(device,from,until,now,manual);
    if(invalid)return invalid;
    if(outsideWeek(from,until))return '所选时段不在当前周，请返回核对或重新选时。';
    if(entry.selectedOptions[0]?.dataset.stale)return '关联实验有变动，请重新选择或取消关联。';
    return '';
  }

  function update(now=Date.now()){
    const from=parseLocal(start.value),until=parseLocal(end.value),issue=problem(now);
    const ready=Number.isFinite(from),complete=ready&&until>from;
    const display=byId('book-range');
    const away=outsideWeek(from,until);
    const index=away?dates.findIndex(d=>dateKey(d)===dateKey(from)):-1;
    const back=byId('book-return-week');
    back.hidden=index<0;
    if(index>=0)back.textContent='返回第 '+(Math.floor(index/7)+1)+' 周核对';
    byId('book-date').textContent=ready?(away?'已选 · ':'')+dateKey(from)+'  '+weekday.format(from):'本机时间';
    display.textContent=complete?clock(from)+' – '+(dateKey(from)!==dateKey(until)?shortDate(new Date(until))+' ':'')+clock(until)
      :manual?'填写起止时间':'请选择时段';
    display.classList.toggle('eq-prompt',!complete);
    byId('book-save').disabled=!!issue;
    hint.textContent=receipt||issue||((until-from)/minute+' 分钟 · 时段可预约');
    hint.dataset.tone=receipt?'saved':issue?(ready||!validLength()?'error':'quiet'):'ok';
    byId('book-free').setAttribute('aria-expanded',String(manual));
    byId('book-free').textContent=manual?'周历选时':'自由时间';
    byId('book-times').hidden=!manual;
    byId('book-presets').hidden=manual;
    byId('custom-field').hidden=mode!=='custom';
    for(const b of durations)b.setAttribute('aria-pressed',String(b.dataset.duration===mode));
    for(const b of weeks){
      const i=Number(b.dataset.week);
      b.setAttribute('aria-pressed',String(i===week));
      b.classList.toggle('eq-has-choice',complete&&dates.slice(i*7,i*7+7).some(d=>dateKey(d)===dateKey(from)));
    }
    const previous=[];
    let firstAvailable,selectedStart,tab;
    for(const {button,t,col,row} of cells){
      const state=slotState(device,t,now);
      const on=complete&&intersects(t,t+halfHour,from,until);
      const first=on&&from>=t,last=on&&until<=t+halfHour;
      const blocked=state==='free'&&(!canEdit(device)||(!manual&&validLength()&&duration()!==30&&
        scheduleProblem(device,t,t+duration()*minute,now)));
      const label=labels[state];
      let text='';
      if(on&&!issue)text=first?clock(from):last?clock(until):'·';
      else if(on&&issue)text='冲突';
      else if(state!=='free'&&state!=='past'&&(previous[col]!==state||row%8===0))text=label;
      if(button.textContent!==text)button.textContent=text;
      previous[col]=state;
      button.dataset.state=state;
      button.disabled=state!=='free'||!!blocked;
      button.setAttribute('aria-pressed',String(on));
      button.classList.toggle('eq-first',first);
      button.classList.toggle('eq-last',last);
      button.classList.toggle('eq-invalid',on&&!!issue);
      const reason=on?(issue||'已选择'):blocked===true?'只读':blocked||(manual&&state==='free'?'切换到周历并选择 30 分钟':label);
      button.title=button.dataset.date+' '+button.dataset.time+' · '+reason;
      button.setAttribute('aria-label',button.title);
      if(!button.disabled){
        if(!firstAvailable&&row>=16)firstAvailable=button;
        if(first)selectedStart=button;
        if(button===document.activeElement)tab=button;
      }
      button.tabIndex=-1;
    }
    const focus=tab||selectedStart||firstAvailable||table.querySelector('button:enabled');
    if(focus)focus.tabIndex=0;
  }
  function scrollToRow(row){
    const tr=table.tBodies[0].rows[Math.max(0,row)];
    if(tr)scroll.scrollTop=tr.offsetTop-table.tHead.offsetHeight;
  }
  function renderWeek(position=true){
    const shown=dates.slice(week*7,week*7+7),first=shown[0],last=shown[6];
    const title=first.getFullYear()+' 年 '+shortDate(first)+' – '+(last.getFullYear()!==first.getFullYear()?last.getFullYear()+' 年 ':'')+shortDate(last);
    byId('schedule-range').textContent=title;
    root.dataset.weekIndex=String(week);
    const header=document.createElement('tr');
    part(header,'th','时间').scope='col';
    for(const d of shown){
      const th=part(header,'th');
      th.scope='col';
      th.dataset.date=dateKey(d);
      const today=+d===+dates[0];
      if(today)th.setAttribute('aria-current','date');
      part(th,'span',today?'今天':weekday.format(d));
      part(th,'b',pad(d.getMonth()+1)+'/'+pad(d.getDate()));
    }
    table.tHead.replaceChildren(header);
    const rows=document.createDocumentFragment();
    cells=[];
    for(let row=0;row<48;row++){
      const time=pad(Math.floor(row/2))+':'+(row%2?'30':'00');
      const tr=part(rows,'tr');
      part(tr,'th',time).scope='row';
      shown.forEach((d,col)=>{
        const button=part(part(tr,'td'),'button');
        button.type='button';
        button.className='equipment-slot';
        button.dataset.date=dateKey(d);
        button.dataset.time=time;
        button.dataset.slot=button.dataset.date+'T'+time;
        cells.push({button,t:parseLocal(button.dataset.slot),col,row});
      });
    }
    table.tBodies[0].replaceChildren(rows);
    update();
    if(position){
      const selected=cells.find(c=>c.button.classList.contains('eq-first'))||
        cells.find(c=>c.button.getAttribute('aria-pressed')==='true');
      scrollToRow(selected?selected.row-2:16);
    }
  }

  function edited(){
    receipt='';
    form.querySelector(':scope > .spectral-form-error')?.remove();
    changed();
  }

  function choose(at,fromAgenda=false){
    if(!live()||!canReserve(device))return false;
    // Free-time inputs have no visible preset. A new grid click selects the
    // advertised half hour rather than a preset hidden behind the form.
    if(fromAgenda||manual||!validLength())mode='30';
    const now=Date.now(),stop=at+duration()*minute;
    const index=twoWeeks(now).findIndex(d=>dateKey(d)===dateKey(at));
    const outside=fromAgenda&&index<0;
    if(slotState(device,at,now)!=='free'||scheduleProblem(device,at,stop,now,outside)){
      update(now);return false;
    }
    manual=outside;
    start.value=localInput(at);
    end.value=localInput(stop);
    edited();
    if(index>=0&&Math.floor(index/7)!==week){
      week=Math.floor(index/7);renderWeek();
    }else update(now);
    if(!fromAgenda&&matchMedia('(max-width:1070px)').matches){
      form.scrollIntoView({block:'nearest'});
    }
    if(fromAgenda){
      const row=cells.find(c=>c.t===at)?.row;
      if(row!=null)scrollToRow(row-2);
      form.scrollIntoView({block:'center'});
      byId('book-purpose').focus({preventScroll:true});
    }
    return true;
  }
  table.onclick=event=>{
    const hit=event.target.closest('[data-slot]');
    if(hit&&!hit.disabled)choose(parseLocal(hit.dataset.slot));
  };
  table.onkeydown=event=>{
    const step={ArrowUp:-7,ArrowDown:7,ArrowLeft:-1,ArrowRight:1}[event.key];
    if(!step||!live())return;
    const current=cells.findIndex(c=>c.button===event.target);
    if(current===-1)return;
    event.preventDefault();
    for(let i=current+step;cells[i];i+=step){
      if(Math.abs(step)===1&&cells[i].row!==cells[current].row)break;
      if(cells[i].button.disabled)continue;
      event.target.tabIndex=-1;
      cells[i].button.tabIndex=0;
      // The first two table rows can be behind the sticky date heading even
      // when Chromium considers them visible. Account for the heading on every move.
      const next=cells[i].button;
      next.focus({preventScroll:true});
      const bounds=scroll.getBoundingClientRect(), rect=next.getBoundingClientRect();
      const top=bounds.top+table.tHead.offsetHeight+1;
      if(rect.top<top)scroll.scrollTop-=top-rect.top;
      else if(rect.bottom>bounds.top+scroll.clientHeight)scroll.scrollTop+=rect.bottom-bounds.top-scroll.clientHeight+1;
      next.scrollIntoView?.({block:'nearest',inline:'nearest',behavior:'instant'});
      break;
    }
  };
  for(const button of weeks)button.onclick=()=>{
    if(!live())return;
    week=Number(button.dataset.week);
    dates=twoWeeks(Date.now());
    renderWeek();
  };
  byId('book-return-week').onclick=()=>{
    if(!live()||form.hidden||manual)return;
    dates=twoWeeks(Date.now());
    const from=parseLocal(start.value);
    const day=Number.isFinite(from)?dates.findIndex(d=>dateKey(d)===dateKey(from)):-1;
    if(day>=0)week=Math.floor(day/7);
    renderWeek();
    const selected=cells.find(c=>c.button.classList.contains('eq-first')&&!c.button.disabled);
    const target=selected?.button||weeks[week];
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'nearest',inline:'nearest'});
  };
  byId('schedule-now').onclick=()=>{
    if(!live())return;
    week=0;dates=twoWeeks(Date.now());renderWeek(false);
    const now=new Date();
    scrollToRow(now.getHours()*2+Math.floor(now.getMinutes()/30)-1);
  };
  for(const button of durations)button.onclick=()=>{
    if(!live()||form.hidden)return;
    mode=button.dataset.duration;
    if(start.value){end.value=toEnd(parseLocal(start.value));edited();}
    update();
    if(mode==='custom')custom.focus();
  };
  byId('book-free').onclick=()=>{
    if(!live()||form.hidden)return;
    manual=!manual;
    if(!manual&&start.value){
      const minutes=(parseLocal(end.value)-parseLocal(start.value))/minute;
      if(Number.isInteger(minutes)&&minutes>=1&&minutes<=10080){
        mode=[30,60,90,120].includes(minutes)?String(minutes):'custom';
        if(mode==='custom')custom.value=String(minutes);
      }
    }
    update();
    if(manual)start.focus();
  };
  form.addEventListener('input',event=>{
    if(!live()||form.hidden)return;
    edited();
    if(event.target===custom)end.value=toEnd(parseLocal(start.value));
    if(event.target===start||event.target===end)manual=true;
    if(event.target!==byId('book-purpose')||hint.dataset.tone==='saved')update();
  });
  entry.addEventListener('change',()=>{if(live()){edited();update();}});
  byId('locked-manage').onclick=()=>byId('see-admin').click();

  function tick(){
    if(!live()||document.hidden)return;
    if(dateKey(dates[0])!==dateKey(Date.now())){
      dates=twoWeeks(Date.now());renderWeek(false);
    }else update();
  }
  function clear(){
    clearInterval(ticker);
    device=null;
    receipt='';
    form.reset();
    table.tBodies[0].replaceChildren();
    cells=[];
  }
  function show(record,{keepDraft=false,savedAt}={}){
    const same=device?.id===record.id,keep=same&&keepDraft;
    const top=scroll.scrollTop;
    device=record;
    if(!keep){
      form.reset();
      start.value=end.value='';
      mode='30';manual=false;
    }
    receipt=savedAt?'已保存 '+dateKey(savedAt)+' '+clock(savedAt)+' 的预约。':'';
    const locked=byId('book-locked');
    form.hidden=!canReserve(device);
    locked.hidden=!form.hidden;
    if(form.hidden){
      locked.querySelector('h3').textContent=canEdit(device)?labels[device.status]:'仅可查看';
      locked.querySelector('p').textContent=canEdit(device)?'此设备暂停预约。请核对设备资料和维护记录。':'你可以查看此设备的预约安排。';
      byId('locked-manage').hidden=device.role!=='owner';
    }
    byId('entry-field').hidden=!!device.team_id;
    byId('book-device').textContent=device.code+' · '+device.name;
    byId('book-device').title=byId('book-device').textContent;
    dates=twoWeeks(Date.now());
    if(!same)week=0;
    if(savedAt){
      const i=dates.findIndex(d=>dateKey(d)===dateKey(savedAt));
      if(i>=0)week=Math.floor(i/7);
    }
    renderWeek(!same);
    if(same)scroll.scrollTop=top;
    if(savedAt){
      const row=cells.find(c=>c.t<=savedAt&&c.t+halfHour>savedAt)?.row;
      if(row!=null)scrollToRow(row-2);
    }
    clearInterval(ticker);
    ticker=setInterval(tick,30000);
  }
  function read(record){
    if(device!==record||!isCurrent(record)||form.hidden||page.hidden||root.closest('[hidden]'))
      throw new Error('设备已切换，请核对当前设备。');
    const now=Date.now();
    if(!manual&&dateKey(dates[0])!==dateKey(now)){
      dates=twoWeeks(now);
      renderWeek();
      throw new Error(problem(now)||'日期已变更，请核对更新后的周历再确认预约。');
    }
    const issue=problem(now);
    if(issue){update();throw new Error(issue);}
    return {start:new Date(parseLocal(start.value)).toISOString(),end:new Date(parseLocal(end.value)).toISOString()};
  }
  return {show,read,choose,clear,update};
}
