import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {openWorkspace,verifySnapshot} from '../shell/workspace.mjs';

const root=resolve(import.meta.dirname,'..');
const request=(path,payload)=>new Request('colorlens://local'+path,payload===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});

async function call(workspace,path,payload){
  const response=await workspace.handle(request(path,payload));
  const type=response.headers.get('content-type')||'';
  const body=type.includes('json')?await response.json():await response.text();
  return {response,body};
}

async function api(workspace,path,payload){
  const {response,body}=await call(workspace,path,payload);
  assert.equal(response.status,200,`${path}: ${body?.error||body||'请求失败'}`);
  return body;
}

async function expectStatus(workspace,path,payload,status){
  const {response,body}=await call(workspace,path,payload);
  assert.equal(response.status,status,`${path}: ${body?.error||body||'状态码不符'}`);
  return body;
}

function futureWindow(){
  const start=Date.now()+2*60*60*1000;
  return {
    start:new Date(start).toISOString(),
    end:new Date(start+45*60*1000).toISOString(),
    overlapStart:new Date(start+15*60*1000).toISOString(),
    overlapEnd:new Date(start+75*60*1000).toISOString()
  };
}

test('模板、实验笔记和归档保持版本与来源对象边界',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'colorlens-vnext-templates-'));
  const filename=join(dir,'workspace.sqlite');
  const workspace=openWorkspace(filename);
  try{
    const initial=await api(workspace,'/api/templates');
    assert.ok(initial.items.some(item=>item.id==='builtin-qpcr'&&item.builtin));
    const definition={
      title:'隔离模板',description:'只用于回归',kind:'research',
      sections:{purpose:'目标',materials:'材料',procedure:'步骤',results:'结果',discussion:'讨论'},
      fields:[{key:'batch',label:'批次',type:'text',required:true,unit:'',description:''},{key:'mode',label:'模式',type:'select',required:false,unit:'',description:'',options:['A','B']}],
      steps:['已核对原始记录']
    };
    const saved=await api(workspace,'/api/templates/save',{definition});
    assert.equal(saved.revision,1);
    assert.equal(saved.definition.title,definition.title);
    const entry=await api(workspace,'/api/notebook/create',{data:{title:'模板关联实验',template_ref:{id:saved.id,revision:saved.revision},template_values:{batch:'SIM-01',mode:'A'},template_checks:[true]}});
    assert.equal(entry.data.template_binding.id,saved.id);
    assert.equal(entry.data.template_binding.revision,1);
    assert.equal(entry.data.template_values.batch,'SIM-01');

    const revised=await api(workspace,'/api/templates/save',{id:saved.id,revision:saved.revision,definition:{...definition,title:'隔离模板 v2'}});
    assert.equal(revised.revision,2);
    const existing=await api(workspace,'/api/notebook/entry/'+entry.id);
    assert.equal(existing.data.template_binding.revision,1);
    assert.equal(existing.data.template_binding.definition.title,'隔离模板');
    await expectStatus(workspace,'/api/templates/save',{id:saved.id,revision:1,definition},409);
    await api(workspace,'/api/templates/archive',{id:revised.id,revision:revised.revision});
    const listed=await api(workspace,'/api/templates');
    assert.equal(listed.items.find(item=>item.id===saved.id).archived,true);
    await expectStatus(workspace,'/api/notebook/create',{data:{template_ref:{id:saved.id,revision:2}}},409);
    const historical=await api(workspace,'/api/templates/version',{id:saved.id,revision:1});
    assert.equal(historical.definition.title,'隔离模板');
  }finally{
    await workspace.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

test('库存登记、流水、归档恢复和筛选保持同一批次对象',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'colorlens-vnext-inventory-'));
  const filename=join(dir,'workspace.sqlite');
  const workspace=openWorkspace(filename);
  try{
    let lot=await api(workspace,'/api/inventory/create',{code:'SIM-LOT-01',unit:'mL',quantity:'5',minimum:'5',name:'模拟试剂',manufacturer:'模拟厂家',catalogue:'SIM-CAT',lot:'SIM-BATCH',notes:'只用于隔离回归'});
    assert.equal(lot.quantity,'5');
    assert.equal(lot.code,'SIM-LOT-01');
    assert.equal(lot.revision,1);
    const low=await api(workspace,'/api/inventory/list',{status:'active',alert:'low'});
    assert.deepEqual(low.lots.map(item=>item.id),[lot.id]);
    lot=await api(workspace,'/api/inventory/action',{id:lot.id,revision:lot.revision,action:'add',quantity:'2',reason:'模拟补入'});
    assert.equal(lot.quantity,'7');
    await expectStatus(workspace,'/api/inventory/action',{id:lot.id,revision:1,action:'consume',quantity:'1',reason:'旧页面请求'},409);
    lot=await api(workspace,'/api/inventory/action',{id:lot.id,revision:lot.revision,action:'edit',name:'模拟试剂修订',manufacturer:'不能改厂家',catalogue:'不能改货号',lot:'不能改批次',minimum:'1',reason:'修订显示信息'});
    assert.equal(lot.name,'模拟试剂修订');
    assert.equal(lot.manufacturer,'模拟厂家');
    assert.equal(lot.catalogue,'SIM-CAT');
    assert.equal(lot.lot,'SIM-BATCH');
    lot=await api(workspace,'/api/inventory/action',{id:lot.id,revision:lot.revision,action:'consume',quantity:'7',reason:'模拟用尽'});
    assert.equal(lot.quantity,'0');
    lot=await api(workspace,'/api/inventory/action',{id:lot.id,revision:lot.revision,action:'retire',reason:'模拟归档'});
    assert.equal(lot.status,'archived');
    await expectStatus(workspace,'/api/inventory/action',{id:lot.id,revision:lot.revision,action:'consume',quantity:'1',reason:'归档后不能领用'},409);
    lot=await api(workspace,'/api/inventory/action',{id:lot.id,revision:lot.revision,action:'restore',reason:'模拟恢复'});
    assert.equal(lot.status,'active');
    const archive=await api(workspace,'/api/inventory/archive',{id:lot.id});
    assert.equal(archive.schema,'colorlens-inventory-lot-1');
    assert.equal(archive.lot.id,lot.id);
    assert.deepEqual(archive.lot.events.map(item=>item.revision),[1,2,3,4,5,6]);
  }finally{
    await workspace.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

test('设备登记、预约、冲突保护、取消和回读保持同一设备对象',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'colorlens-vnext-equipment-'));
  const filename=join(dir,'workspace.sqlite');
  const workspace=openWorkspace(filename);
  try{
    let device=await api(workspace,'/api/equipment/create',{code:'SIM-EQUIP-01',name:'模拟设备',model:'隔离模型',serial:'SIM-SERIAL',location:'模拟台位',notes:'不代表真实设备'});
    assert.equal(device.status,'available');
    assert.equal(device.revision,1);
    const window=futureWindow();
    device=await api(workspace,'/api/equipment/book',{id:device.id,revision:device.revision,start:window.start,end:window.end,purpose:'模拟预约'});
    assert.equal(device.revision,2);
    const booking=device.bookings.find(item=>item.status==='confirmed');
    assert.ok(booking);
    await expectStatus(workspace,'/api/equipment/book',{id:device.id,revision:1,start:window.start,end:window.end,purpose:'旧页面预约'},409);
    await expectStatus(workspace,'/api/equipment/book',{id:device.id,revision:device.revision,start:window.overlapStart,end:window.overlapEnd,purpose:'重叠预约'},409);
    device=await api(workspace,'/api/equipment/booking-action',{id:device.id,revision:device.revision,booking_id:booking.id,booking_revision:booking.revision,action:'cancel',reason:'模拟取消'});
    assert.equal(device.revision,3);
    assert.equal(device.bookings.find(item=>item.id===booking.id).status,'cancelled');
    await expectStatus(workspace,'/api/equipment/booking-action',{id:device.id,revision:device.revision,booking_id:booking.id,booking_revision:booking.revision,action:'cancel',reason:'重复取消'},409);
    device=await api(workspace,'/api/equipment/action',{id:device.id,revision:device.revision,action:'maintenance',reason:'模拟维护'});
    assert.equal(device.status,'maintenance');
    await expectStatus(workspace,'/api/equipment/book',{id:device.id,revision:device.revision,start:window.start,end:window.end,purpose:'维护中预约'},409);
    device=await api(workspace,'/api/equipment/action',{id:device.id,revision:device.revision,action:'available',reason:'模拟维护完成'});
    assert.equal(device.status,'available');
    const archive=await api(workspace,'/api/equipment/archive',{id:device.id});
    assert.equal(archive.schema,'colorlens-equipment-1');
    assert.equal(archive.device.id,device.id);
    assert.equal(archive.events.length,5);
  }finally{
    await workspace.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

test('整库备份、重开和桌面页面契约保持本机边界',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'colorlens-vnext-backup-'));
  const filename=join(dir,'workspace.sqlite');
  const backup=join(dir,'backup.sqlite');
  let workspace=openWorkspace(filename);
  let entryId,lotId,deviceId;
  try{
    const entry=await api(workspace,'/api/notebook/create',{data:{title:'备份回读模拟实验',tags:['模拟数据'],body:'只用于隔离回归'}});
    entryId=entry.id;
    const lot=await api(workspace,'/api/inventory/create',{code:'SIM-BACKUP-LOT',unit:'mL',quantity:'1',minimum:'0',name:'备份模拟试剂',manufacturer:'模拟厂家',catalogue:'BACKUP',lot:'B1'});
    lotId=lot.id;
    const device=await api(workspace,'/api/equipment/create',{code:'SIM-BACKUP-DEVICE',name:'备份模拟设备',model:'M1',serial:'S1',location:'隔离台位'});
    deviceId=device.id;
    const totals=await workspace.copyTo(backup);
    assert.equal(totals.entries,1);
    assert.equal(totals.attachments,0);
    assert.deepEqual(verifySnapshot(backup),totals);
    await workspace.close();
    workspace=openWorkspace(backup);
    assert.equal((await api(workspace,'/api/notebook/entry/'+entryId)).id,entryId);
    assert.equal((await api(workspace,'/api/inventory/detail',{id:lotId})).id,lotId);
    assert.equal((await api(workspace,'/api/equipment/detail',{id:deviceId})).id,deviceId);
  }finally{
    await workspace.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

test('模板、库存、设备、备份和设置入口均保留对象票据与本机提示',()=>{
  const index=readFileSync(join(root,'engine/web/index.html'),'utf8');
  const templates=readFileSync(join(root,'engine/web/templates.mjs'),'utf8');
  const inventory=readFileSync(join(root,'engine/web/inventory.mjs'),'utf8');
  const equipment=readFileSync(join(root,'engine/web/equipment.mjs'),'utf8');
  const desktop=readFileSync(join(root,'engine/web/desktop.mjs'),'utf8');
  const preferences=readFileSync(join(root,'engine/web/workbench-preferences.js'),'utf8');
  for(const text of ['href="#templates"','id="nav-backup"','id="nav-guide"'])assert.ok(index.includes(text),`主页面缺少 ${text}`);
  for(const text of ['/api/templates/save','/api/templates/archive','/api/notebook/create'])assert.ok(templates.includes(text),`模板页面缺少 ${text}`);
  for(const text of ['/api/inventory/create','/api/inventory/action','/api/inventory/archive','revision'])assert.ok(inventory.includes(text),`库存页面缺少 ${text}`);
  for(const text of ['/api/equipment/create','/api/equipment/book','/api/equipment/booking-action','revision'])assert.ok(equipment.includes(text),`设备页面缺少 ${text}`);
  for(const text of ["page.id='inventory-page'","navigation.id='nav-inventory'"])assert.ok(inventory.includes(text),`库存页面缺少 ${text}`);
  for(const text of ["page.id='equipment-page'","navigation.id='nav-equipment'"])assert.ok(equipment.includes(text),`设备页面缺少 ${text}`);
  for(const text of ['data-desktop-backup','本机实验库','window.addEventListener(\'beforeunload\''])assert.ok(desktop.includes(text),`桌面保存保护缺少 ${text}`);
  for(const text of ['templates','inventory','equipment','backup','guide','settings','recentRouteKey','preferencePrefix'])assert.ok(preferences.includes(text),`设置路由缺少 ${text}`);
});
