import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openWorkspace} from '../shell/workspace.mjs';
import {localDatabase} from '../engine/scripts/local-db.mjs';
import {now,uid} from '../engine/src/common.mjs';
import {create as createEntry,save as saveEntry} from '../engine/src/notebook.mjs';
import {equipmentRoute,availability} from '../engine/src/equipment.mjs';
import {
  canReserve,dateKey,localInput,mountSchedule,moveDate,scheduleMarkup,scheduleProblem,slotState,twoWeeks
} from '../engine/web/equipment-schedule.mjs';

// 让两周的分界恰好落在元旦。只冻结本测试内的时钟，保留工作站时区。
const minute=60000,day=86400000;
const at=(offset,h=0,m=0)=>+new Date(2026,11,25+offset,h,m);
const clock=at(0,10,5);
const iso=ms=>new Date(ms).toISOString();
const interval=(start,end)=>({start:iso(start),end:iso(end)});
const device=(changes={})=>({id:'sim-a',name:'模拟仪器',code:'SIM-A',role:'owner',user_id:'me',status:'available',bookings:[],...changes});
const span=(starts_at,ends_at,changes={})=>({starts_at,ends_at,owner:'me',status:'confirmed',...changes});
const book=(d,start,end)=>({id:d.id,revision:d.revision,...interval(start,end)});
const bookingAction=(d,b,action)=>({id:d.id,revision:d.revision,booking_id:b.id,booking_revision:b.revision,action,reason:'模拟登记'});
const registration=code=>({name:'同名模拟仪器',code});

function workspace(t){
  t.mock.timers.enable({apis:['Date'],now:clock});
  const ws=openWorkspace(':memory:');
  t.after(()=>ws.close());
  async function post(route,data){
    const response=await ws.handle(new Request('colorlens://local/api/equipment/'+route,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)
    }));
    return {status:response.status,body:await response.json()};
  }
  async function api(route,data,expected=200){
    const {status,body}=await post(route,data);
    assert.equal(status,expected,route+' '+(body.error||''));
    return body;
  }
  return {post,api};
}

test('周历从本地今天零时起连续 14 天，跨年、闰日和前后七天不偏移',()=>{
  const days=twoWeeks(clock);
  assert.deepEqual(days.map(Number),Array.from({length:14},(_,i)=>at(i)));
  assert.equal(localInput(at(6,23,30)),'2026-12-31T23:30');
  assert.equal(dateKey(days[7]),'2027-01-01');
  assert.equal(+moveDate(days[7],-7),at(0));
  assert.equal(+moveDate(days[7],7),at(14));
  assert.deepEqual(twoWeeks(new Date(2028,1,28,23,59)).slice(0,3).map(dateKey),
    ['2028-02-28','2028-02-29','2028-03-01']);
});

test('周历与自由时间共用时长和一年限制，只有自由时间允许补登或超出两周',()=>{
  const d=device(),problem=(a,b,manual=false)=>scheduleProblem(d,a,b,clock,manual);
  assert.equal(problem(clock,clock+minute),'');
  assert.equal(problem(clock,clock+7*day),'');
  assert.ok(problem(clock,clock+minute-1));
  assert.ok(problem(clock,clock+7*day+1,true));
  assert.ok(problem(NaN,at(1)));
  assert.ok(problem(at(1),NaN));
  assert.ok(problem(at(1),at(1)));
  assert.ok(problem(at(1,1),at(1)));
  assert.ok(problem(clock-minute,clock+minute));
  assert.equal(problem(clock-15*minute,clock+minute,true),'');
  assert.ok(problem(clock-15*minute-1,clock+minute,true));
  assert.ok(problem(clock-minute,clock,true));
  assert.equal(problem(at(13,23,30),at(14)),'');
  assert.match(problem(at(13,23,30),at(14,0,1)),/两周/);
  assert.equal(problem(at(13,23,30),at(14,0,1),true),'');
  const last=clock+365*day;
  assert.equal(problem(last,last+minute,true),'');
  assert.ok(problem(last+1,last+minute+1,true));
});

test('角色和设备状态共同决定预约权限，已取消或已完成的记录不占格',()=>{
  for(const role of ['owner','editor','viewer',undefined]){
    for(const status of ['available','maintenance','retired']){
      const d=device({role,status}),allowed=status==='available'&&['owner','editor'].includes(role);
      assert.equal(canReserve(d),allowed);
      assert.equal(scheduleProblem(d,at(1),at(1,1),clock)==='',allowed);
      if(status!=='available')assert.equal(slotState(d,at(1),clock),status);
    }
  }
  const d=device({bookings:[span(at(1),at(1,1),{status:'cancelled'}),
    span(at(1),at(1,1),{status:'completed',started_at:at(1)}),
    span(at(1,1,29),at(1,1,30),{owner:'other'})]});
  assert.equal(slotState(d,NaN,clock),'invalid');
  assert.equal(slotState(d,at(0,10),clock),'past');
  assert.equal(slotState(d,at(1),clock),'free');
  assert.equal(slotState(d,at(1,1),clock),'busy');
  assert.equal(slotState(d,at(1,1,30),clock),'free');
  assert.equal(scheduleProblem(d,at(1),at(1,1,29),clock,true),'');
  assert.match(scheduleProblem(d,at(1),at(1,1,30),clock,true),/冲突/);
});

test('设备卡片仅推荐两周内完整半小时，最后一格可恰在第 15 天零时结束',()=>{
  const last=at(13,23,30);
  const rows=[span(clock-minute,at(6,23,30)),span(at(6,23,30),last)];
  assert.deepEqual(availability('available',rows,clock),
    {active:true,in_use:false,next_free:last,next_booking:at(6,23,30)});
  rows.push(span(last+minute,last+2*minute));
  assert.equal(availability('available',rows,clock).next_free,null);
  assert.equal(availability('retired',[],clock).next_free,null);
});

// 只模拟周历读写的控件和表格。时间、禁用、切周、对象校验均调用实际模块。
function calendar(t,record,initial=clock){
  t.mock.timers.enable({apis:['Date','setInterval'],now:initial});
  function control(dataset={}){
    const flags=new Set();
    return {dataset,value:'',children:[],selectedOptions:[],hidden:false,
      classList:{toggle:(name,on)=>on?flags.add(name):flags.delete(name),contains:name=>flags.has(name)},
      setAttribute(name,value){this[name]=value;},
      getAttribute(name){return this[name]??null;},
      append(child){this.children.push(child);},
      replaceChildren(...children){this.children=children;},
      addEventListener(name,fn){this['on'+name]=fn;},
      closest(selector){return selector==='[data-slot]'&&this.dataset.slot?this:null;},
      querySelector(){return null;},focus(){},scrollIntoView(){}};
  }
  const fields=new Map(Array.from(scheduleMarkup.matchAll(/id="equipment-([^"]+)"/g),m=>[m[1],control()]));
  const get=name=>fields.get(name),form=get('book-form'),grid=get('schedule-grid');
  const weeks=['0','1'].map(week=>Object.assign(get('schedule-week-'+week),{dataset:{week}}));
  const durations=Array.from(scheduleMarkup.matchAll(/data-duration="([^"]+)"/g),m=>control({duration:m[1]}));
  get('schedule').querySelectorAll=selector=>selector==='[data-week]'?weeks:durations;
  get('book-locked').querySelector=()=>control();
  form.reset=()=>{for(const key of ['start','end','purpose'])get('book-'+key).value='';};
  grid.tHead=control();
  grid.tBodies=[{rows:[],replaceChildren(fragment){this.rows=fragment?.children??[];}}];
  const cells=()=>grid.tBodies[0].rows.flatMap(row=>row.children.slice(1).map(td=>td.children[0]));
  grid.querySelector=selector=>selector==='button:enabled'?cells().find(c=>!c.disabled):null;
  const saved={document:globalThis.document,matchMedia:globalThis.matchMedia};
  globalThis.document={getElementById:id=>fields.get(id.slice('equipment-'.length)),createElement:()=>control(),createDocumentFragment:()=>control()};
  globalThis.matchMedia=()=>({matches:false});
  t.after(()=>{
    for(const [key,value] of Object.entries(saved)){
      if(value===undefined)delete globalThis[key];
      else globalThis[key]=value;
    }
  });
  let current;
  const page={hidden:false,inert:false};
  const schedule=mountSchedule(page,{changed(){},isCurrent:item=>item===current});
  t.after(()=>schedule.clear());
  function show(device,options){current=device;schedule.show(device,options);}
  show(record);
  const cell=at=>cells().find(c=>c.dataset.slot===localInput(at));
  const duration=n=>durations.find(b=>b.dataset.duration===String(n)).onclick();
  return {get,grid,show,schedule,cell,cells,duration,page};
}

test('跨周 90 分钟草稿切周不丢失，保存后两侧只占相交三格，相邻格可选',t=>{
  const d=device(),{get,schedule,cell,cells,show,duration}=calendar(t,d);
  const from=at(6,23,30),to=at(7,1),selected=()=>cells().filter(b=>b['aria-pressed']==='true').map(b=>b.dataset.slot);
  assert.equal(cells().length,7*48);
  assert.equal(schedule.choose(from),true);
  duration(90);
  assert.deepEqual(selected(),['2026-12-31T23:30']);
  get('schedule-week-1').onclick();
  assert.equal(cells().length,7*48);
  assert.deepEqual(selected(),['2027-01-01T00:00','2027-01-01T00:30']);
  assert.deepEqual(schedule.read(d),interval(from,to));
  const saved={...d,bookings:[span(from,to)]};
  show(saved,{savedAt:from});
  assert.equal(get('schedule').dataset.weekIndex,'0');
  assert.equal(cell(from).disabled,true);
  assert.equal(cell(at(6,23)).disabled,false);
  assert.equal(get('book-save').disabled,true);
  get('schedule-week-1').onclick();
  assert.deepEqual(cells().filter(b=>b.disabled).map(b=>b.dataset.slot),['2027-01-01T00:00','2027-01-01T00:30']);
  assert.equal(cell(to).disabled,false);
  assert.equal(schedule.choose(at(13,23,30)),true);
  duration(60);
  assert.throws(()=>schedule.read(saved),/两周/);
  assert.equal(schedule.choose(at(15,9),true),true);
  assert.deepEqual(schedule.read(saved),interval(at(15,9),at(15,9,30)));
});

test('切周和此刻不能提交当前周看不到的时段，原时段、用途与实验均可找回',t=>{
  const d=device(),{get,schedule,cell}=calendar(t,d);
  const save=get('book-save'),back=get('book-return-week'),purpose=get('book-purpose'),entry=get('book-entry');
  for(const [offset,other] of [[1,1],[9,0]]){
    const from=at(offset,9);
    assert.equal(schedule.choose(from),true);
    purpose.value='模拟用途';
    entry.value='sim-entry';
    get(other?'schedule-week-1':'schedule-now').onclick();
    assert.equal(save.disabled,true);
    assert.throws(()=>schedule.read(d),/不在当前周/);
    assert.equal(back.hidden,false);
    assert.ok(get('book-date').textContent.includes(dateKey(from)));
    back.onclick();
    assert.equal(back.hidden,true);
    assert.equal(cell(from)['aria-pressed'],'true');
    assert.equal(purpose.value,'模拟用途');
    assert.equal(entry.value,'sim-entry');
    assert.deepEqual(schedule.read(d),interval(from,from+30*minute));
  }
  get('schedule-week-0').onclick();
  assert.equal(save.disabled,true);
  assert.equal(schedule.choose(at(1,14)),true);
  assert.deepEqual(schedule.read(d),interval(at(1,14),at(1,14,30)));
  // A booking ending exactly at the boundary occupies no part of the second week.
  assert.equal(schedule.choose(at(6,23,30)),true);
  get('schedule-week-1').onclick();
  assert.throws(()=>schedule.read(d),/不在当前周/);
  get('book-free').onclick();
  assert.equal(back.hidden,true);
  assert.deepEqual(schedule.read(d),interval(at(6,23,30),at(7)));
  get('book-free').onclick();
  assert.equal(save.disabled,true);
});

test('周历计时器还未刷新时跨日提交，先核对更新的日期范围',t=>{
  const d=device(),from=at(2,10);
  const {schedule}=calendar(t,d,at(1)-5000);
  assert.equal(schedule.choose(from),true);
  t.mock.timers.setTime(at(1)+1000);
  assert.throws(()=>schedule.read(d),/日期已变更/);
  assert.deepEqual(schedule.read(d),interval(from,from+30*minute));
});

test('跨零时后原第 2 周首日进入第 1 周，草稿保留，提交时再次校时',t=>{
  const d=device(),from=at(7,9),to=at(7,9,30);
  const {get,schedule,cell}=calendar(t,d,at(1)-15000);
  assert.equal(schedule.choose(from,true),true);
  assert.equal(get('schedule').dataset.weekIndex,'1');
  t.mock.timers.tick(30000);
  assert.equal(cell(from),undefined);
  assert.equal(get('book-save').disabled,true);
  assert.throws(()=>schedule.read(d),/不在当前周/);
  assert.ok(cell(at(14,9)));
  get('schedule-week-0').onclick();
  assert.equal(cell(at(0)),undefined);
  assert.equal(cell(from)['aria-pressed'],'true');
  assert.deepEqual(schedule.read(d),interval(from,to));
  t.mock.timers.setTime(from+1);
  assert.throws(()=>schedule.read(d),/过期/);
  assert.equal(get('book-save').disabled,true);
});

test('同设备刷新保留草稿并复核冲突及实验，旧对象、换设备和隐藏页均不能提交旧时间',t=>{
  const d=device(),{schedule,get,show,page}=calendar(t,d);
  const start=at(1,9),end=at(1,9,30);
  assert.equal(schedule.choose(start),true);
  get('book-purpose').value='模拟用途';
  const latest={...d,bookings:[span(end-minute,end)]};
  show(latest,{keepDraft:true});
  assert.equal(get('book-purpose').value,'模拟用途');
  assert.equal(get('book-start').value,localInput(start));
  assert.equal(get('book-save').disabled,true);
  assert.throws(()=>schedule.read(d));
  assert.throws(()=>schedule.read(latest),/冲突/);
  assert.equal(schedule.choose(end),true);
  assert.throws(()=>schedule.read({...latest}));
  get('book-entry').selectedOptions=[{dataset:{stale:'true'}}];
  assert.throws(()=>schedule.read(latest),/关联实验/);
  get('book-entry').selectedOptions=[];
  page.hidden=true;
  assert.throws(()=>schedule.read(latest));
  page.hidden=false;
  const other=device({id:'sim-b'});
  show(other,{keepDraft:true});
  assert.equal(get('book-start').value,'');
  assert.equal(get('book-purpose').value,'');
  assert.throws(()=>schedule.read(other));
  for(const locked of [device({role:'viewer'}),device({status:'maintenance'}),device({status:'retired'})]){
    show(locked);
    assert.equal(get('book-form').hidden,true);
    assert.equal(schedule.choose(start),false);
    assert.throws(()=>schedule.read(locked));
  }
});

test('自由时间中点击可选格，不得因隐藏的旧时长冲突而仍可提交原时段',t=>{
  const d=device({bookings:[span(at(1,10),at(1,11))]});
  const {schedule,get,cell,grid,duration}=calendar(t,d);
  assert.equal(schedule.choose(at(1,8)),true);
  duration(90);
  const at930=at(1,9,30);
  assert.equal(cell(at930).disabled,true);
  assert.deepEqual(schedule.read(d),interval(at(1,8),at930));
  get('book-free').onclick();
  const target=cell(at930);
  // 可以禁用不适合当前时长的格子，或允许点击后重新选时/提示冲突。
  if(!target.disabled){
    grid.onclick({target});
    if(!get('book-save').disabled)assert.equal(schedule.read(d).start,iso(at930));
  }
});

test('自由时间补登仅限尚未结束的时段，拒绝过期写入且不增加版本或历史',async t=>{
  const {api,post}=workspace(t),d=await api('create',registration('SIM-TIME'));
  for(const end of [clock-5*minute,clock]){
    const start=clock-10*minute;
    assert.ok(scheduleProblem(d,start,end,clock,true));
    const result=await post('book',book(d,start,end));
    assert.ok([400,409].includes(result.status),'已结束的时段返回 '+result.status);
    assert.deepEqual(await api('detail',{id:d.id}),d);
  }
  const saved=await api('book',book(d,clock-15*minute,clock+minute));
  assert.equal(saved.bookings.length,1);
});

test('本机拒绝团队预约和无效时间，接受周历之外的精确边界',async t=>{
  const {api}=workspace(t),d=await api('create',registration('SIM-ISO'));
  const input=book(d,at(1,9),at(1,10));
  await api('book',{...input,team_id:uid()},400);
  for(const change of [
    {start:localInput(at(1,9))},{start:'2027-02-29T09:00:00Z',end:'2027-03-01T10:00:00Z'},
    interval(clock-15*minute-1,clock+minute),interval(clock,clock+minute-1),
    interval(clock,clock+7*day+1),interval(clock+365*day+1,clock+365*day+minute+1)
  ])await api('book',{...input,...change},400);
  assert.deepEqual(await api('detail',{id:d.id}),d);
  const latest=clock+365*day;
  const saved=await api('book',book(d,latest,latest+7*day));
  assert.equal(saved.bookings[0].starts_at,latest);
  assert.equal(saved.bookings[0].ends_at,latest+7*day);
});

test('跨周冲突按实际起止时间检查，取消仅释放原预约，不误释放相邻预约共用的格子',async t=>{
  const {api}=workspace(t),d=await api('create',registration('SIM-WEEK'));
  const start=at(6,23,30),end=at(7,0,45);
  const first=await api('book',book(d,start,end)),b=first.bookings[0];
  assert.equal(b.device_id,d.id);
  assert.equal(b.start,iso(start));
  assert.equal(b.end,iso(end));
  for(const [left,right] of [[start-minute,start+minute],[start,end],[start-minute,end+minute],
    [at(7),at(7,0,1)],[end-minute,end+minute]]){
    assert.match(scheduleProblem(first,left,right,clock,true),/冲突/);
    await api('book',book(first,left,right),409);
  }
  assert.deepEqual(await api('detail',{id:d.id}),first);
  const before=await api('book',book(first,start-30*minute,start));
  const after=await api('book',book(before,end,at(7,1,15)));
  const cancelled=await api('booking-action',bookingAction(after,b,'cancel'));
  assert.equal(slotState(cancelled,start,clock),'free');
  assert.equal(slotState(cancelled,at(7),clock),'free');
  assert.equal(slotState(cancelled,at(7,0,30),clock),'mine');
  assert.equal(slotState(cancelled,at(7,1,30),clock),'free');
  const replacement=await api('book',book(cancelled,start,end));
  assert.equal(replacement.bookings.find(x=>x.id===b.id).status,'cancelled');
  assert.equal(replacement.bookings.filter(x=>x.status==='confirmed').length,3);
  assert.equal(replacement.events_total,6);
});

test('同一半小时含两条相邻预约时，正在使用优先，不依赖详情返回顺序',async t=>{
  const {api}=workspace(t),d=await api('create',registration('SIM-USE'));
  const first=await api('book',book(d,at(0,10),at(0,10,15)));
  const second=await api('book',book(first,at(0,10,15),at(0,10,30)));
  const started=await api('booking-action',bookingAction(second,first.bookings[0],'start'));
  const [card]=(await api('list',{})).devices;
  assert.equal(card.schedule.in_use,true);
  assert.equal(card.schedule.next_free,at(0,10,30));
  for(const bookings of [started.bookings,[...started.bookings].reverse()]){
    assert.equal(slotState({...started,bookings},at(0,10),clock),'using');
  }
});

test('同名设备可同时预约，处理时必须匹配设备、预约和各自版本，未归还时不能再次开始',async t=>{
  const {api}=workspace(t);
  const reserve=async code=>api('book',book(await api('create',registration(code)),at(0,10),at(0,10,15)));
  const a=await reserve('SIM-A'),b=await reserve('SIM-B');
  const original=a.bookings[0];
  await api('booking-action',bookingAction(b,original,'cancel'),404);
  assert.deepEqual(await api('detail',{id:b.id}),b);
  const live=await api('booking-action',bookingAction(a,original,'start'));
  const running=live.bookings[0];
  await api('booking-action',bookingAction(live,original,'cancel'),409);
  await api('booking-action',bookingAction(a,running,'return'),409);
  const next=await api('book',book(live,at(0,10,15),at(0,11)));
  t.mock.timers.tick(11*minute);
  const pending=next.bookings.find(x=>x.id!==original.id);
  await api('booking-action',bookingAction(next,pending,'start'),409);
  const returned=await api('booking-action',bookingAction(next,running,'return'));
  assert.equal(returned.bookings.find(x=>x.id===original.id).status,'completed');
  const again=await api('booking-action',bookingAction(returned,pending,'start'));
  assert.equal(again.bookings.find(x=>x.id===pending.id).started_at,Date.now());
  assert.deepEqual(await api('detail',{id:b.id}),b);
});

for(const same of [true,false]){
  test('同一版本并发提交'+(same?'相同':'不重叠')+'时段，只允许一次写入，刷新后重新判断冲突',async t=>{
    const {api,post}=workspace(t),d=await api('create',registration('SIM-RACE'));
    const inputs=[1,same?1:2].map((offset,i)=>({...book(d,at(offset,9),at(offset,10)),purpose:'模拟用途'+i}));
    const results=await Promise.all(inputs.map(input=>post('book',input)));
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    const won=results.findIndex(r=>r.status===200);
    const latest=await api('detail',{id:d.id});
    assert.equal(latest.revision,2);
    assert.equal(latest.events_total,2);
    assert.equal(latest.bookings.length,1);
    assert.equal(latest.bookings[0].purpose,inputs[won].purpose);
    assert.deepEqual(latest,results[won].body);
    await api('book',{...inputs[1-won],revision:latest.revision},same?409:200);
    assert.equal((await api('detail',{id:d.id})).bookings.length,same?1:2);
  });
}

test('停用与预约互斥，维护、退役和过期的恢复请求不产生预约或额外历史',async t=>{
  const {api}=workspace(t),d=await api('create',registration('SIM-LOCK'));
  const change=(record,action,expected)=>api('action',{id:record.id,revision:record.revision,action,reason:'模拟维护'},expected);
  const booked=await api('book',book(d,at(1),at(1,1)));
  await change(booked,'maintenance',409);
  await change(booked,'retire',409);
  const cancelled=await api('booking-action',bookingAction(booked,booked.bookings[0],'cancel'));
  const maintenance=await change(cancelled,'maintenance');
  await api('book',book(maintenance,at(1),at(1,1)),409);
  await change(cancelled,'available',409);
  const ready=await change(maintenance,'available');
  const retired=await change(ready,'retire');
  await api('book',book(retired,at(1),at(1,1)),409);
  assert.deepEqual(await api('detail',{id:d.id}),retired);
  assert.equal(retired.events_total,6);
  assert.equal(retired.bookings.length,1);
});

function ledger(t){
  t.mock.timers.enable({apis:['Date'],now:clock});
  const DB=localDatabase(':memory:'),env={DB};
  t.after(()=>DB.close());
  const user=()=>({id:uid(),username:'SIM-'+uid().slice(0,8)});
  const owner=user(),other=user();
  for(const who of [owner,other]){
    DB.raw.prepare('INSERT INTO users(id,username,password,created_at) VALUES(?,?,?,?)').run(who.id,who.username,'',now());
  }
  const api=async(route,data,who=owner)=>(await equipmentRoute(env,who,'/api/equipment/'+route,data)).json();
  return {DB,env,owner,other,api};
}

test('私有设备按用户隔离，同名实验只按所属对象关联，卡片不带预约明细',async t=>{
  const {env,owner,other,api}=ledger(t);
  const d=await api('create',registration('SIM-PRIVATE'));
  const title='同名模拟实验';
  const mine=await createEntry(env,owner,{title}),theirs=await createEntry(env,other,{title});
  const input=book(d,at(2,9),at(2,10));
  assert.deepEqual((await api('list',{},other)).devices,[]);
  for(const route of ['detail','archive','book'])await assert.rejects(api(route,input,other),{status:404});
  await assert.rejects(api('book',{...input,entry_id:theirs.id,entry_revision:theirs.revision}),{status:404});
  await assert.rejects(api('create',{...registration('SIM-TEAM'),team_id:uid(),consent:true}),{status:400});
  assert.deepEqual(await api('detail',{id:d.id}),d);
  const saved=await api('book',{...input,entry_id:mine.id,entry_revision:mine.revision,purpose:'模拟关联'});
  assert.equal(saved.bookings[0].entry_id,mine.id);
  await assert.rejects(api('booking-action',bookingAction(saved,saved.bookings[0],'cancel'),other),{status:404});
  const [card]=(await api('list',{})).devices;
  for(const key of ['entry_id','purpose','actor_name','owner','bookings']){
    assert.equal(card[key],undefined);
    assert.equal(card.schedule[key],undefined);
  }
  assert.equal(card.schedule.next_booking,at(2,9));
  assert.deepEqual(await api('detail',{id:d.id}),saved);
});

test('预约和维护同时通过预读时，设备版本保护使二者只能提交一项',async t=>{
  const {api}=ledger(t),d=await api('create',registration('SIM-PARALLEL'));
  // 直接进入引擎，避免桌面工作区的单请求队列掩盖事务间的竞争。
  const results=await Promise.allSettled([
    api('book',book(d,at(1),at(1,1))),
    api('action',{id:d.id,revision:d.revision,action:'maintenance',reason:'模拟维护'})
  ]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  const {reason}=results.find(r=>r.status==='rejected');
  assert.ok(reason.status===409||/mutation_guard|value=1/.test(reason.message),reason.message);
  const latest=await api('detail',{id:d.id});
  assert.equal(latest.revision,2);
  assert.equal(latest.events_total,2);
  if(results[0].status==='fulfilled'){
    assert.equal(latest.status,'available');
    assert.equal(latest.bookings.length,1);
  }else{
    assert.equal(latest.status,'maintenance');
    assert.deepEqual(latest.bookings,[]);
  }
});

test('关联实验在预约校验后换版，整笔写入回滚，重选最新版本可正常预约',async t=>{
  const {DB,env,owner,api}=ledger(t);
  const d=await api('create',registration('SIM-LINK'));
  const entry=await createEntry(env,owner,{title:'模拟关联实验'});
  const input={...book(d,at(1),at(1,1)),entry_id:entry.id,entry_revision:entry.revision};
  // 让另一笔合法修订准确落在预读与预约事务之间，不依赖计时或随机调度。
  const commit=DB.batch.bind(DB);
  DB.batch=async statements=>{
    DB.batch=commit;
    entry.data.title='模拟修订';
    await saveEntry(env,owner,entry,'模拟修订',entry.revision);
    return commit(statements);
  };
  await assert.rejects(api('book',input),e=>e.status===409||/mutation_guard|value=1/.test(e.message));
  assert.equal(entry.revision,2);
  assert.deepEqual(await api('detail',{id:d.id}),d);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM booking_entry_links').get().n,0);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM mutation_guard').get().n,0);
  await assert.rejects(api('book',input),{status:409});
  const saved=await api('book',{...input,entry_revision:entry.revision});
  assert.equal(saved.bookings[0].entry_id,entry.id);
  assert.equal(saved.events_total,2);
});
