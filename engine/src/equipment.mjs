import {check,text,uid,now,first,rows,query,json} from './common.mjs';
import {identifier,code,scope,storedScope,scopeGuard,current,date} from './lab.mjs';

const guard=env=>[query(env,'INSERT INTO mutation_guard VALUES(changes())'),query(env,'DELETE FROM mutation_guard')];
function metadata(input){return {name:text(input.name,120,'设备名称',true).trim(),model:text(input.model??'',120,'型号'),serial:text(input.serial??'',120,'序列号'),location:text(input.location??'',200,'位置'),notes:text(input.notes??'',2000,'设备说明')};}
function timestamp(value){check(typeof value==='string'&&value.length<=35&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value)),'时间须为带明确时区的 ISO 日期时间，不能使用无时区时间。');date(value.slice(0,10),'预约日期');return Date.parse(value);}
function bookingView(booking){return {...booking,start:new Date(booking.starts_at).toISOString(),end:new Date(booking.ends_at).toISOString(),actual_start:booking.actual_start===null?null:new Date(booking.actual_start).toISOString(),actual_end:booking.actual_end===null?null:new Date(booking.actual_end).toISOString(),actual_minutes:booking.actual_start===null?null:(booking.actual_end-booking.actual_start)/60000};}
function summary(device){return {id:device.id,code:device.code,...JSON.parse(device.metadata),status:device.status,revision:device.revision,created_at:device.created_at,updated_at:device.updated_at};}
async function deviceRow(env,user,id,write=false){const device=await first(env,'SELECT * FROM equipment_devices WHERE id=?',identifier(id));check(device,'设备不存在或没有权限。',404);return {device,access:await storedScope(env,user,device.scope,write)};}
function updateDevice(env,device,previous){return [query(env,'UPDATE equipment_devices SET metadata=?,status=?,revision=?,updated_at=? WHERE id=? AND scope=? AND revision=?',device.metadata,device.status,device.revision,device.updated_at,device.id,device.scope,previous.revision),...guard(env)];}
function eventStatement(env,user,device,kind,reason,booking=null){return query(env,'INSERT INTO equipment_events VALUES(?,?,?,?,?,?,?,?,?)',uid(),device.id,user.id,user.display_name||user.username,device.revision,kind,JSON.stringify({device:summary(device),booking:booking?bookingView(booking):null}),reason,now());}
async function view(env,user,id){const {device,access}=await deviceRow(env,user,id);return {...summary(device),team_id:access.team?.id??null,workspace:access.team?.name??'我的私有设备',role:access.role,user_id:user.id,bookings:(await rows(env,'SELECT b.*,s.started_at,l.entry_id FROM equipment_bookings b LEFT JOIN local_booking_starts s ON s.booking_id=b.id AND s.owner=b.owner LEFT JOIN booking_entry_links l ON l.booking_id=b.id AND l.owner=b.owner AND l.owner=? WHERE b.device_id=? ORDER BY b.starts_at DESC',user.id,id)).map(bookingView),events:(await rows(env,'SELECT * FROM equipment_events WHERE device_id=? ORDER BY revision DESC LIMIT 50',id)).map(event=>({...event,data:JSON.parse(event.data)})),events_total:(await first(env,'SELECT COUNT(*) AS count FROM equipment_events WHERE device_id=?',id)).count};}
// Only expose availability within the already authorised workspace. No booking
// contents, experiment identifiers or operator names belong on a device card.
const halfHour=30*60000;
const gridStart=ms=>ms+((halfHour-(ms-new Date(ms).getTimezoneOffset()*60000)%halfHour)%halfHour);
export function availability(status,spans,clock=Date.now()){
  const horizon=new Date(clock);
  horizon.setHours(0,0,0,0);
  horizon.setDate(horizon.getDate()+14);
  const active=spans.some(b=>b.starts_at<=clock&&clock<b.ends_at);
  const in_use=spans.some(b=>b.started_at!=null);
  let candidate=gridStart(clock),next_booking=null;
  // Chronological, half-open spans. A slot can start exactly at a previous end.
  for(const b of spans){
    if(b.starts_at>clock&&next_booking===null)next_booking=b.starts_at;
    if(b.starts_at>=candidate+halfHour)break;
    if(b.ends_at>candidate)candidate=gridStart(b.ends_at);
  }
  return {active,in_use,next_free:status==='available'&&candidate+halfHour<=+horizon?candidate:null,next_booking};
}
async function listDevices(env,access){
  const devices=await rows(env,'SELECT * FROM equipment_devices WHERE scope=? ORDER BY updated_at DESC,code',access.key);
  const clock=Date.now();
  const slots=await rows(env,`SELECT b.device_id,b.starts_at,b.ends_at,s.started_at
    FROM equipment_bookings b JOIN equipment_devices d ON d.id=b.device_id
    LEFT JOIN local_booking_starts s ON s.booking_id=b.id AND s.owner=b.owner
    WHERE d.scope=? AND b.status='confirmed' AND (b.ends_at>? OR s.started_at IS NOT NULL)
    ORDER BY b.starts_at`,access.key,clock);
  const byDevice=new Map();
  for(const row of slots){
    if(!byDevice.has(row.device_id))byDevice.set(row.device_id,[]);
    byDevice.get(row.device_id).push(row);
  }
  return devices.map(device=>({...summary(device),schedule:availability(device.status,byDevice.get(device.id)||[],clock)}));
}
export async function equipmentRoute(env,user,path,payload){
  const input=payload??{};
  if(path==='/api/equipment')return json({user_id:user.id,workspaces:[{team_id:null,name:'我的私有设备',role:'owner'},...await rows(env,`SELECT teams.id AS team_id,teams.name,team_members.role FROM teams JOIN team_members ON team_id=teams.id JOIN users founder ON founder.id=teams.owner WHERE user_id=? AND founder.disabled=0 ORDER BY teams.created_at DESC`,user.id)]});
  if(path==='/api/equipment/list'){const access=await scope(env,user,input.team_id);return json({workspace:access.team?.name??'我的私有设备',role:access.role,devices:await listDevices(env,access)});}
  if(path==='/api/equipment/create'){
    const access=await scope(env,user,input.team_id,true);check(access.role==='owner','团队设备由负责人登记和维护，编辑者可预约。',403);check(!access.team||input.consent===true,'请确认向整个团队登记设备及预约用途。');const created=now(),device={id:uid(),scope:access.key,creator:user.id,code:code(input.code),metadata:JSON.stringify(metadata(input)),status:'available',revision:1,created_at:created,updated_at:created};
    await env.DB.batch([...scopeGuard(env,user,access),query(env,'INSERT INTO equipment_devices VALUES(?,?,?,?,?,?,?,?,?)',device.id,device.scope,user.id,device.code,device.metadata,device.status,1,created,created),eventStatement(env,user,device,'create','首次登记；非硬件状态采集。')]);return json(await view(env,user,device.id));
  }
  if(path==='/api/equipment/detail')return json(await view(env,user,input.id));
  if(path==='/api/equipment/archive'){const device=await view(env,user,input.id),events=await rows(env,'SELECT * FROM equipment_events WHERE device_id=? ORDER BY revision',device.id);return json({schema:'colorlens-equipment-1',exported_at:now(),notice:'单设备预约与人工使用台账；非仪器日志、计费或电子签署。',device,events:events.map(event=>({...event,data:JSON.parse(event.data)}))});}
  const {device:previous,access}=await deviceRow(env,user,input.id,true);current(previous,input.revision);const device={...previous,revision:previous.revision+1,updated_at:now()};
  if(path==='/api/equipment/action'){
    check(access.role==='owner','仅私有所有者或团队负责人可维护设备。',403);const action=input.action,reason=text(input.reason,1000,'维护/修订原因',true).trim();check(['edit','maintenance','available','retire'].includes(action),'设备操作无效。');
    if(action==='edit')device.metadata=JSON.stringify(metadata(input));else{if(action!=='available')check(!await first(env,"SELECT 1 FROM equipment_bookings WHERE device_id=? AND status='confirmed' AND (ends_at>? OR id IN (SELECT booking_id FROM local_booking_starts)) LIMIT 1",device.id,Date.now()),'尚有未结束预约，请先明确取消后再停用设备。',409);device.status=action==='retire'?'retired':action;}
    await env.DB.batch([...scopeGuard(env,user,access),...updateDevice(env,device,previous),eventStatement(env,user,device,action,reason)]);return json(await view(env,user,device.id));
  }
  if(path==='/api/equipment/book'){
    check(previous.status==='available','设备维护或退役中，不能预约。',409);const start=timestamp(input.start),end=timestamp(input.end),clock=Date.now();check(end>clock,'预约时段已结束，请重新选择。',409);check(start>=clock-15*60000&&start<=clock+365*86400000&&end-start>=60000&&end-start<=7*86400000,'预约需在未来一年内（允许补登刚开始的 15 分钟），时长 1 分钟至 7 天。');const created=now(),booking={id:uid(),device_id:device.id,owner:user.id,actor_name:user.display_name||user.username,starts_at:start,ends_at:end,purpose:text(input.purpose??'',500,'预约用途').trim(),status:'confirmed',revision:1,actual_start:null,actual_end:null,created_at:created,updated_at:created};
    const links=[];
    if(input.entry_id!=null&&input.entry_id!==''){
      check(!access.team,'实验关联仅适用于本机私人设备。',403);
      const entry=await first(env,'SELECT id,doc,revision FROM entries WHERE owner=? AND id=?',user.id,identifier(input.entry_id));
      check(entry&&!JSON.parse(entry.doc).deleted,'实验已移除或无权关联。',404);
      check(entry.revision===input.entry_revision,'实验已更新，请重新选择后预约。',409);
      booking.entry_id=entry.id;
      links.push(query(env,'INSERT INTO booking_entry_links SELECT ?,owner,id,revision FROM entries WHERE owner=? AND id=? AND revision=?',booking.id,user.id,entry.id,entry.revision),...guard(env));
    }
    await env.DB.batch([...scopeGuard(env,user,access),...updateDevice(env,device,previous),query(env,'INSERT INTO equipment_bookings VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',booking.id,device.id,user.id,booking.actor_name,start,end,booking.purpose,'confirmed',1,null,null,created,created),...links,eventStatement(env,user,device,'book',booking.purpose,booking)]);return json(await view(env,user,device.id));
  }
  if(path==='/api/equipment/booking-action'){
    const booking=await first(env,'SELECT * FROM equipment_bookings WHERE id=? AND device_id=?',identifier(input.booking_id),device.id);check(booking,'预约不存在或没有权限。',404);current(booking,input.booking_revision);check(booking.owner===user.id||access.role==='owner','只能处理自己的预约，或由负责人处理。',403);check(booking.status==='confirmed','预约已取消或完成，不覆盖历史。',409);const action=input.action,reason=text(input.reason,1000,'使用/取消说明',true).trim();
    if(action==='start'||action==='return'){
      check(!access.team&&booking.owner===user.id,'仅可登记本人本机预约的使用时间。',403);
      const clock=Date.now();
      const active=await first(env,`SELECT s.started_at,s.booking_id FROM local_booking_starts s
        JOIN equipment_bookings b ON b.id=s.booking_id AND b.owner=s.owner
        WHERE b.device_id=? AND b.status='confirmed'`,device.id);
      const rev=booking.revision+1;
      if(action==='start'){
        check(previous.status==='available'&&!active,'设备已开始使用或不可用，请先核对台账。',409);
        check(clock>=booking.starts_at&&clock<booking.ends_at,'请在预约时段内登记开始使用。',409);
        check(device.revision<1200,'设备历史已达上限，请先导出台账。',409);
        const updated={...booking,revision:rev,started_at:clock,updated_at:now()};
        await env.DB.batch([...scopeGuard(env,user,access),...updateDevice(env,device,previous),
          query(env,"UPDATE equipment_bookings SET revision=?,updated_at=? WHERE id=? AND owner=? AND revision=? AND status='confirmed'",
            rev,updated.updated_at,booking.id,user.id,booking.revision),...guard(env),
          query(env,'INSERT INTO local_booking_starts VALUES(?,?,?)',booking.id,user.id,clock),
          eventStatement(env,user,device,'book',reason,updated)]);
      }else{
        check(active?.booking_id===booking.id&&clock>active.started_at,'尚未登记开始，或本机时间早于开始时间。',409);
        check(clock-active.started_at<=7*86400000,'超过 7 天，请通过处理预约核实实际使用时间。');
        const updated={...booking,revision:rev,status:'completed',updated_at:now(),started_at:active.started_at,
          actual_start:active.started_at,actual_end:clock};
        await env.DB.batch([...scopeGuard(env,user,access),...updateDevice(env,device,previous),
          query(env,"UPDATE equipment_bookings SET status='completed',revision=?,actual_start=?,actual_end=?,updated_at=? WHERE id=? AND owner=? AND revision=? AND status='confirmed'",
            rev,active.started_at,clock,updated.updated_at,booking.id,user.id,booking.revision),...guard(env),
          eventStatement(env,user,device,'complete',reason,updated)]);
      }
      return json(await view(env,user,device.id));
    }
    check(['cancel','complete'].includes(action),'预约操作无效。');
    const changed={...booking,revision:booking.revision+1,updated_at:now(),status:action==='cancel'?'cancelled':'completed'};if(action==='complete'){const start=timestamp(input.actual_start),end=timestamp(input.actual_end);check(Date.now()>=booking.starts_at&&start<=Date.now()&&end<=Date.now()+60000&&end>start&&end-start<=7*86400000,'实际使用时间须已发生，结束晚于开始，且不超过 7 天；不是自动仪器测量。');changed.actual_start=start;changed.actual_end=end;}
    await env.DB.batch([...scopeGuard(env,user,access),...updateDevice(env,device,previous),query(env,'UPDATE equipment_bookings SET status=?,revision=?,actual_start=?,actual_end=?,updated_at=? WHERE id=? AND revision=?',changed.status,changed.revision,changed.actual_start,changed.actual_end,changed.updated_at,booking.id,booking.revision),...guard(env),eventStatement(env,user,device,action,reason,changed)]);return json(await view(env,user,device.id));
  }
  check(false,'接口不存在。',404);
}
