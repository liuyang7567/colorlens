import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {availability} from '../engine/src/equipment.mjs';
import {preparePreview} from '../shell/preview-lab.mjs';
import {openWorkspace} from '../shell/workspace.mjs';

function isolated(t){
  const profile=mkdtempSync(join(tmpdir(),'colorlens-p4-synthetic-'));
  t.after(()=>rmSync(profile,{recursive:true,force:true}));
  return profile;
}
function call(ws){
  return async(route,data,status=200)=>{
    const res=await ws.handle(new Request('colorlens://local/api/'+route,data===undefined?{}:{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}));
    const value=await res.json();
    assert.equal(res.status,status,route+' '+(value.error||''));
    return value;
  };
}

test('体验库不会接管既有目录、空白库或缺少标识的数据库',async t=>{
  const profile=isolated(t),lab=join(profile,'Lab'),db=join(lab,'workspace.sqlite');
  mkdirSync(lab);
  await assert.rejects(preparePreview(profile),/未更改/);
  writeFileSync(db,'untouched');
  await assert.rejects(preparePreview(profile),/未更改/);
  assert.equal(readFileSync(db,'utf8'),'untouched');
  assert.deepEqual(readdirSync(lab),['workspace.sqlite']);
  const blank=join(profile,'clean.sqlite'),ws=openWorkspace(blank);
  try{assert.deepEqual((await call(ws)('equipment/list',{})).devices,[]);}finally{await ws.close();}
});

test('体验库提供五台可试用设备、关联排板和预约，取消后重启不重建',async t=>{
  const profile=isolated(t),db=join(profile,'Lab','workspace.sqlite');
  assert.equal(await preparePreview(profile),true);
  let ws=openWorkspace(db);
  let deviceId,bookingId,before;
  try{
    const api=call(ws),list=(await api('equipment/list',{})).devices;
    assert.deepEqual(list.map(d=>d.code).sort(),['CM-05','IM-04','LC-01','MR-03','QP-02']);
    const maintained=list.find(d=>d.code==='CM-05');
    assert.equal(maintained.status,'maintenance');
    assert.equal(maintained.schedule.next_free,null);
    const mr=list.find(d=>d.code==='MR-03');
    assert.equal(mr.schedule.active,true);
    assert.equal(mr.schedule.in_use,false);
    assert.ok(mr.schedule.next_free>Date.now());
    assert.equal(mr.bookings,undefined);
    assert.equal(mr.schedule.purpose,undefined);
    const {entries,samples}=await api('flow/board');
    assert.equal(entries.length,32);
    assert.equal(samples.length,26);
    const link=await api('flow/links?entry='+entries[0].id);
    assert.ok(link.bookings.length>=2);
    assert.equal(link.plates.length,1);
    const plate=(await api('plate-review/detail/'+link.plates[0].id)).review;
    assert.equal(plate.candidate_wells.length,32);
    assert.equal(plate.entry_id,entries[0].id);
    assert(plate.candidate_wells.every(w=>link.samples.some(s=>s.id===w.sample_id)));
    assert.deepEqual([...new Set(plate.confirmed_wells.map(w=>w.status))].sort(),['confirmed','pending','rejected']);
    const target=(await api('equipment/detail',{id:mr.id})).bookings.find(b=>b.starts_at>Date.now());
    const reserve={id:mr.id,revision:mr.revision,start:target.start,end:target.end,purpose:'模拟预约'};
    await api('equipment/book',reserve,409);
    await api('equipment/book',{...reserve,id:maintained.id,revision:maintained.revision},409);
    const after=await api('equipment/booking-action',{id:mr.id,revision:mr.revision,booking_id:target.id,booking_revision:target.revision,action:'cancel',reason:'模拟取消'});
    assert.equal(after.bookings.find(b=>b.id===target.id).status,'cancelled');
    await api('equipment/book',reserve,409);
    const replacement=await api('equipment/book',{...reserve,revision:after.revision});
    before=replacement.bookings.length;
    deviceId=mr.id;bookingId=target.id;
  }finally{await ws.close();}
  const bytes=readFileSync(db);
  assert.equal(await preparePreview(profile),false);
  assert.deepEqual(readFileSync(db),bytes);
  ws=openWorkspace(db);
  try{
    const api=call(ws);
    assert.equal((await api('equipment/list',{})).devices.length,5);
    const device=await api('equipment/detail',{id:deviceId});
    assert.equal(device.bookings.length,before);
    assert.equal(device.bookings.find(b=>b.id===bookingId).status,'cancelled');
    assert.equal(device.bookings.filter(b=>b.purpose==='模拟预约').length,1);
  }finally{await ws.close();}
});

test('仪器卡片按半小时取整，短间隙、刚好相邻、跨日和维护状态不误报',()=>{
  const at=(h,m=0,d=1)=>+new Date(2026,11,d,h,m);
  const span=(starts_at,ends_at,started_at=null)=>({starts_at,ends_at,started_at});
  const rows=[span(at(9),at(9,14),at(9,5)),span(at(9,55),at(10,4)),span(at(11),at(11,30))];
  assert.deepEqual(availability('available',rows,at(9,7)),{active:true,in_use:true,next_free:at(10,30),next_booking:at(9,55)});
  assert.equal(availability('available',[span(at(9,30),at(10))],at(9)).next_free,at(9));
  assert.equal(availability('available',[],at(23,44)).next_free,at(0,0,2));
  assert.equal(availability('maintenance',[],at(9)).next_free,null);
  assert.equal(availability('available',[span(at(9),at(10,0,15))],at(9)).next_free,null);
});

test('P4 模式不可互换，旧目录、缺库、零字节和损坏库在打开前均须拒绝',async t=>{
  const profile=isolated(t),lab=join(profile,'Lab'),db=join(lab,'workspace.sqlite');
  assert.equal(await preparePreview(profile,false),true);
  const before=readFileSync(db);
  assert.equal(await preparePreview(profile,false),false);
  await assert.rejects(preparePreview(profile),/模式不符/);
  assert.deepEqual(readFileSync(db),before);
  writeFileSync(db,'');
  await assert.rejects(preparePreview(profile,false),/未更改/);
  assert.equal(readFileSync(db).length,0);
  writeFileSync(db,'SIM-CORRUPT');
  await assert.rejects(preparePreview(profile,false));
  assert.equal(readFileSync(db,'utf8'),'SIM-CORRUPT');
  const old=isolated(t);
  mkdirSync(join(old,'Lab'));
  writeFileSync(join(old,'Lab','workspace.sqlite'),before);
  await assert.rejects(preparePreview(old,false),/未更改/);
  assert.deepEqual(readFileSync(join(old,'Lab','workspace.sqlite')),before);
  assert.deepEqual(readdirSync(join(old,'Lab')),['workspace.sqlite']);
});
