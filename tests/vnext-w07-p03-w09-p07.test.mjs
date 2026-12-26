import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openWorkspace} from '../shell/workspace.mjs';
import {downloadNotebook,importBackup} from '../engine/web/archives.mjs';

const request=(path,payload)=>new Request('colorlens://local'+path,payload===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});

async function call(workspace,path,payload){
  const response=await workspace.handle(request(path,payload));
  const contentType=response.headers.get('content-type')||'';
  const body=contentType.includes('json')?await response.json():new Uint8Array(await response.arrayBuffer());
  return {response,body};
}

async function api(workspace,path,payload){
  const {response,body}=await call(workspace,path,payload);
  assert.equal(response.status,200,body?.error||`请求失败：${path}`);
  return body;
}

async function expectStatus(workspace,path,payload,status){
  const {response,body}=await call(workspace,path,payload);
  assert.equal(response.status,status,body?.error||`状态码不符：${path}`);
  return body;
}

function digest(bytes){return createHash('sha256').update(bytes).digest('hex');}

async function upload(workspace,entry,filename,bytes){
  const ticket=await api(workspace,'/api/files/begin',{id:entry.id,revision:entry.revision,filename,size:bytes.length,sha256:digest(bytes)});
  const chunkSize=786432;
  for(let position=0;position<ticket.chunks;position++){
    const start=position*chunkSize;
    const end=Math.min(start+chunkSize,bytes.length);
    await api(workspace,'/api/files/chunk',{upload_id:ticket.id,position,data:Buffer.from(bytes.subarray(start,end)).toString('base64')});
  }
  return api(workspace,'/api/files/finish',{upload_id:ticket.id,revision:entry.revision});
}

function futureWindow(){
  const start=Date.now()+2*60*60*1000;
  return {start:new Date(start).toISOString(),end:new Date(start+45*60*1000).toISOString(),overlapEnd:new Date(start+75*60*1000).toISOString(),laterStart:new Date(start+2*60*60*1000).toISOString(),laterEnd:new Date(start+3*60*60*1000).toISOString()};
}

test('W07/P03 与 W09/P07 隔离回归覆盖样本、预约、备份与本机边界',async()=>{
  const root=mkdtempSync(join(tmpdir(),'colorlens-w07-w09-'));
  const filename=join(root,'workspace.sqlite');
  let workspace=openWorkspace(filename);
  let exportEntry;
  let deviceId;
  let sampleId;
  try{
    const noteA=await api(workspace,'/api/notebook/create',{data:{title:'模拟实验甲',tags:['模拟数据'],body:'甲实验初始记录'}});
    const noteB=await api(workspace,'/api/notebook/create',{data:{title:'模拟实验乙',tags:['模拟数据'],body:'乙实验初始记录'}});

    const box=await api(workspace,'/api/samples/box-create',{freezer:'模拟冰箱',rack:'R1',name:'模拟盒 A',storage_condition:'模拟条件，不代表实测温度',rows:2,columns:2});
    let sample=await api(workspace,'/api/samples/create',{code:'SIM-A-01',unit:'µL',quantity:'10.5',kind:'血清/血浆',name:'模拟样本甲',origin:'隔离模拟',batch:'SIM-20261223',collected_on:'2026-12-23',notes:'仅用于回归',box_id:box.id,slot:'A1'});
    sampleId=sample.id;
    assert.equal(sample.quantity,'10.5');
    assert.equal(sample.box_id,box.id);
    assert.equal(sample.slot,'A1');

    sample=await api(workspace,'/api/samples/link',{id:sample.id,entry_id:noteA.id,active:true});
    assert.deepEqual(sample.linked_notes.map(item=>item.id),[noteA.id]);
    assert.deepEqual((await api(workspace,'/api/samples/for-note',{entry_id:noteA.id})).samples.map(item=>item.id),[sample.id]);
    assert.deepEqual((await api(workspace,'/api/samples/for-note',{entry_id:noteB.id})).samples,[]);

    const afterAdd=await api(workspace,'/api/samples/action',{id:sample.id,revision:sample.revision,action:'add',quantity:'2',reason:'模拟补加'});
    assert.equal(afterAdd.quantity,'12.5');
    await expectStatus(workspace,'/api/samples/action',{id:sample.id,revision:sample.revision,action:'consume',quantity:'1',reason:'旧页面请求'},409);
    const afterStale=await api(workspace,'/api/samples/detail',{id:sample.id});
    assert.equal(afterStale.quantity,'12.5');
    assert.equal(afterStale.revision,2);
    assert.equal(afterStale.events.length,2);

    await expectStatus(workspace,'/api/samples/create',{code:'SIM-A-02',unit:'µL',quantity:'1',kind:'血清/血浆',name:'占位冲突模拟',box_id:box.id,slot:'A1'},409);
    assert.equal((await api(workspace,'/api/samples/list',{q:'SIM-A-02',status:'all'})).samples.length,0);

    const child=await api(workspace,'/api/samples/aliquot',{id:sample.id,revision:afterAdd.revision,code:'SIM-A-01-CHILD',name:'模拟分装样本',quantity:'2.5',box_id:box.id,slot:'B1',reason:'模拟分装'});
    assert.equal(child.parent_id,sample.id);
    assert.equal(child.quantity,'2.5');
    const parentAfterAliquot=await api(workspace,'/api/samples/detail',{id:sample.id});
    assert.equal(parentAfterAliquot.quantity,'10');
    assert.equal(parentAfterAliquot.children.length,1);
    assert.equal(parentAfterAliquot.children[0].id,child.id);
    assert.deepEqual((await api(workspace,'/api/samples/for-note',{entry_id:noteA.id})).samples.map(item=>item.id),[sample.id]);

    const equipment=await api(workspace,'/api/equipment/create',{code:'SIM-EQ-01',name:'模拟设备',model:'隔离回归模型',serial:'SIM-001',location:'模拟台位',notes:'不代表真实设备状态'});
    deviceId=equipment.id;
    const window=futureWindow();
    const booked=await api(workspace,'/api/equipment/book',{id:equipment.id,revision:equipment.revision,start:window.start,end:window.end,purpose:'模拟预约'});
    assert.equal(booked.revision,2);
    assert.equal(booked.bookings.length,1);
    assert.equal(booked.bookings[0].status,'confirmed');
    const bookingId=booked.bookings[0].id;
    await expectStatus(workspace,'/api/equipment/book',{id:equipment.id,revision:booked.revision,start:new Date(Date.parse(window.start)+15*60*1000).toISOString(),end:window.overlapEnd,purpose:'重叠模拟预约'},409);
    const afterConflict=await api(workspace,'/api/equipment/detail',{id:equipment.id});
    assert.equal(afterConflict.revision,2);
    assert.equal(afterConflict.bookings.length,1);
    assert.equal(afterConflict.bookings[0].id,bookingId);

    const cancelled=await api(workspace,'/api/equipment/booking-action',{id:equipment.id,revision:afterConflict.revision,booking_id:bookingId,booking_revision:afterConflict.bookings[0].revision,action:'cancel',reason:'模拟取消'});
    assert.equal(cancelled.revision,3);
    assert.equal(cancelled.bookings[0].status,'cancelled');
    await expectStatus(workspace,'/api/equipment/booking-action',{id:equipment.id,revision:cancelled.revision,booking_id:bookingId,booking_revision:1,action:'cancel',reason:'重复旧请求'},409);
    const rebooked=await api(workspace,'/api/equipment/book',{id:equipment.id,revision:cancelled.revision,start:window.laterStart,end:window.laterEnd,purpose:'取消后新模拟预约'});
    assert.equal(rebooked.revision,4);
    assert.equal(rebooked.bookings.filter(item=>item.status==='confirmed').length,1);
    assert.equal(rebooked.bookings.filter(item=>item.status==='cancelled').length,1);

    exportEntry=await api(workspace,'/api/notebook/create',{data:{title:'模拟备份交换记录',tags:['模拟数据'],body:'只用于导出、导入和对象边界回归'}});
    const attachmentBytes=Buffer.from(JSON.stringify({schema:'colorlens-simulated-export-1',source:'隔离测试'}));
    const uploaded=await upload(workspace,exportEntry,'simulated-export.json',attachmentBytes);
    exportEntry=uploaded;
    assert.equal(exportEntry.attachments.length,1);

    const previousFetch=globalThis.fetch;
    const previousDocument=globalThis.document;
    const previousCreateObjectURL=URL.createObjectURL;
    const previousRevokeObjectURL=URL.revokeObjectURL;
    let capturedBlob=null;
    try{
      globalThis.fetch=async(input,options={})=>{
        const target=new URL(typeof input==='string'?input:input.url,'colorlens://local');
        return workspace.handle(new Request(target,options));
      };
      URL.createObjectURL=blob=>{capturedBlob=blob;return 'blob:colorlens-regression';};
      URL.revokeObjectURL=()=>{};
      globalThis.document={createElement:tag=>{assert.equal(tag,'a');return {click(){},set href(value){this._href=value;},set download(value){this._download=value;}};}};
      await downloadNotebook(exportEntry.id,'simulated-export.zip');
      assert.ok(capturedBlob instanceof Blob);
      const imported=await importBackup(new Uint8Array(await capturedBlob.arrayBuffer()));
      assert.equal(imported.imported,1);
    }finally{
      globalThis.fetch=previousFetch;
      if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;
      URL.createObjectURL=previousCreateObjectURL;
      URL.revokeObjectURL=previousRevokeObjectURL;
    }

    const entries=(await api(workspace,'/api/notebook')).entries;
    const importedEntries=entries.filter(item=>item.data.title==='模拟备份交换记录');
    assert.equal(importedEntries.length,2);
    assert.notEqual(importedEntries[0].id,importedEntries[1].id);
    const original=importedEntries.find(item=>item.id===exportEntry.id);
    const importedCopy=importedEntries.find(item=>item.id!==exportEntry.id);
    assert.equal(original.data.body,'只用于导出、导入和对象边界回归');
    assert.equal(importedCopy.data.body,'只用于导出、导入和对象边界回归');
    assert.ok(importedCopy.attachments.some(item=>item.filename==='simulated-export.json'));
    assert.ok(importedCopy.attachments.some(item=>item.filename.startsWith('导入来源-')));
    assert.ok(importedCopy.attachments.every(item=>item.entry_id===importedCopy.id));
    assert.ok(original.attachments.every(item=>item.entry_id===original.id));
  }finally{
    await workspace.close();
  }

  workspace=openWorkspace(filename);
  try{
    const sample=await api(workspace,'/api/samples/detail',{id:sampleId});
    assert.equal(sample.quantity,'10');
    assert.equal(sample.children.length,1);
    assert.deepEqual((await api(workspace,'/api/samples/for-note',{entry_id:sample.linked_notes[0].id})).samples.map(item=>item.id),[sampleId]);
    const device=await api(workspace,'/api/equipment/detail',{id:deviceId});
    assert.equal(device.revision,4);
    assert.equal(device.bookings.filter(item=>item.status==='confirmed').length,1);
    assert.equal(device.bookings.filter(item=>item.status==='cancelled').length,1);
    const persisted=await api(workspace,'/api/notebook/entry/'+exportEntry.id);
    assert.equal(persisted.data.title,'模拟备份交换记录');
    assert.equal(persisted.data.body,'只用于导出、导入和对象边界回归');
  }finally{
    await workspace.close();
  }

  const other=openWorkspace(':memory:');
  try{
    assert.equal((await api(other,'/api/notebook')).total,0);
    await expectStatus(other,'/api/notebook/entry/'+exportEntry.id,undefined,404);
    await expectStatus(other,'/api/samples/detail',{id:sampleId},404);
    await expectStatus(other,'/api/equipment/detail',{id:deviceId},404);
    await expectStatus(other,'/api/samples/list',{team_id:'a'.repeat(32),status:'all'},400);
    await expectStatus(other,'/api/equipment/list',{team_id:'a'.repeat(32)},400);
    await expectStatus(other,'/api/share',undefined,404);
    await expectStatus(other,'/api/sync',undefined,404);
  }finally{
    await other.close();
    rmSync(root,{recursive:true,force:true});
  }
});
