import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openWorkspace} from '../shell/workspace.mjs';

test('Flow · 同名实验只看显式关联，空用途、拒绝旧版本、重启与备份恢复',async t=>{
  const root=mkdtempSync(join(tmpdir(),'cl-flow-'));
  const path=join(root,'live.sqlite'), copy=join(root,'copy.sqlite');
  let ws=openWorkspace(path);
  t.after(async()=>{await ws.close();rmSync(root,{recursive:true,force:true})});
  const api=async (route,data,status=200)=>{
    const resp=await ws.handle(new Request('colorlens://local/api/'+route,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{}));
    const value=await resp.json();assert.equal(resp.status,status,route+' '+(value.error||''));return value;
  };
  const make=()=>api('notebook/create',{data:{title:'同名模拟',date:'2026-12-01',kind:'research',project:'同名旧标签'}});
  const a=await make(), b=await make();
  const {project}=await api('project-workbench/project/create',{title:'同名旧标签',stage:'active',objective:'',plan:'',tags:[]});
  await api('project-workbench/project/link-entry',{project_id:project.id,entry_id:b.id,revision:project.revision,action:'link'});
  const device=await api('equipment/create',{name:'模拟读数器',code:'SIM-01'});
  const base=Date.now(),date=m=>new Date(base+60000*m).toISOString();
  const input={id:device.id,revision:device.revision,start:date(60),end:date(105),entry_id:b.id,entry_revision:b.revision};
  await api('equipment/book',{...input,entry_revision:0},409);
  await api('equipment/book',{...input,entry_id:'0'.repeat(32)},404);
  const booked=await api('equipment/book',input);
  assert.equal(booked.bookings.length,1);
  assert.equal(booked.bookings[0].entry_id,b.id);
  assert.equal(booked.bookings[0].purpose,'');
  await api('equipment/book',{...input,revision:booked.revision,start:date(40),end:date(75),entry_id:a.id},409);
  const unlinked=await api('equipment/book',{id:device.id,revision:booked.revision,start:date(106),end:date(150)});
  assert.equal(unlinked.bookings.length,2);
  assert.equal(unlinked.bookings.filter(x=>x.entry_id).length,1);
  const lot=await api('inventory/create',{code:'SIM-LOT-01',unit:'mL',quantity:'5',minimum:'1',name:'模拟试剂',manufacturer:'模拟厂家',catalogue:'SIM-CAT',lot:'SIM-L01'});
  const use={id:lot.id,revision:1,action:'consume',quantity:'0.25',entry_id:b.id,entry_revision:b.revision,reason:'教学演练'};
  await api('inventory/action',{...use,action:'add'},400);
  await api('inventory/action',{...use,entry_revision:0},409);
  const used=await api('inventory/action',use);
  assert.equal(used.quantity,'4.75');assert.equal(used.events.at(-1).entry_id,b.id);
  await api('inventory/action',use,409);
  const check=async()=>{
    const index=await api('flow/index');
    assert.equal(index.entries.filter(e=>e.title==='同名模拟').length,2);
    assert.deepEqual(index.entries.find(e=>e.id===a.id).projects,[]);
    assert.deepEqual(index.entries.find(e=>e.id===b.id).projects,[project.id]);
    const links=id=>api('flow/links?entry='+id);
    assert.equal((await links(a.id)).bookings.length,0);
    const detail=await links(b.id);
    assert.equal(detail.entry.id,b.id);
    assert.equal(detail.usage.length,1);assert.equal(detail.usage[0].quantity,'0.25');
    assert.equal((await links(a.id)).usage.length,0);
    assert.deepEqual(detail.bookings.map(x=>x.id),[booked.bookings[0].id]);
    assert.equal(detail.bookings[0].ends_at-detail.bookings[0].starts_at,45*60000);
    assert.equal((await api('notebook/entry/'+a.id)).revision,a.revision);
    await api('flow/links?entry='+'f'.repeat(32),null,404);
  };
  await check();await ws.copyTo(copy);
  for(const db of [path,copy]){await ws.close();ws=openWorkspace(db);await check()}
});
