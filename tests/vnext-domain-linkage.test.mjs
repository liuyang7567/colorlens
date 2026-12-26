import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openWorkspace,verifySnapshot} from '../shell/workspace.mjs';
import {downloadNotebook,importBackup} from '../engine/web/archives.mjs';

const request=(path,payload)=>new Request('colorlens://local'+path,payload===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});

async function call(workspace,path,payload){
  const response=await workspace.handle(request(path,payload));
  const type=response.headers.get('content-type')||'';
  const body=type.includes('json')?await response.json():new Uint8Array(await response.arrayBuffer());
  return {response,body};
}

async function api(workspace,path,payload){
  const {response,body}=await call(workspace,path,payload);
  assert.equal(response.status,200,`${path}: ${body?.error||'请求失败'}`);
  return body;
}

async function expectStatus(workspace,path,payload,status){
  const {response,body}=await call(workspace,path,payload);
  assert.equal(response.status,status,`${path}: ${body?.error||'状态码不符'}`);
  return body;
}

function digest(bytes){return createHash('sha256').update(bytes).digest('hex');}

async function upload(workspace,entry,filename,bytes){
  const ticket=await api(workspace,'/api/files/begin',{id:entry.id,revision:entry.revision,filename,size:bytes.length,sha256:digest(bytes)});
  const chunkSize=786432;
  for(let position=0;position<ticket.chunks;position++){
    const start=position*chunkSize,end=Math.min(start+chunkSize,bytes.length);
    await api(workspace,'/api/files/chunk',{upload_id:ticket.id,position,data:Buffer.from(bytes.subarray(start,end)).toString('base64')});
  }
  return api(workspace,'/api/files/finish',{upload_id:ticket.id,revision:entry.revision});
}

function futureWindow(){
  const start=Date.now()+2*60*60*1000;
  return {
    start:new Date(start).toISOString(),
    end:new Date(start+45*60*1000).toISOString(),
    overlapStart:new Date(start+15*60*1000).toISOString(),
    overlapEnd:new Date(start+75*60*1000).toISOString(),
    laterStart:new Date(start+2*60*60*1000).toISOString(),
    laterEnd:new Date(start+3*60*60*1000).toISOString()
  };
}

test('样本关联、分装谱系和旧请求保护在重启后保持同一对象',async()=>{
  const root=mkdtempSync(join(tmpdir(),'colorlens-domain-samples-'));
  const filename=join(root,'workspace.sqlite');
  let workspace=openWorkspace(filename);
  let sampleId,childId,noteAId,noteBId;
  try{
    const noteA=await api(workspace,'/api/notebook/create',{data:{title:'样本关联模拟甲',tags:['模拟数据'],body:'仅用于隔离回归'}});
    const noteB=await api(workspace,'/api/notebook/create',{data:{title:'样本关联模拟乙',tags:['模拟数据'],body:'对象边界'}});
    noteAId=noteA.id;noteBId=noteB.id;
    const box=await api(workspace,'/api/samples/box-create',{freezer:'模拟冰箱',rack:'R1',name:'模拟关联盒',storage_condition:'隔离模拟条件',rows:2,columns:2});
    let sample=await api(workspace,'/api/samples/create',{code:'SIM-LINK-01',unit:'µL',quantity:'8',kind:'血清/血浆',name:'模拟关联母样本',origin:'隔离模拟',batch:'SIM-LINK',box_id:box.id,slot:'A1'});
    sampleId=sample.id;

    sample=await api(workspace,'/api/samples/link',{id:sample.id,revision:sample.revision,entry_id:noteA.id,active:true});
    assert.deepEqual(sample.linked_notes.map(item=>item.id),[noteA.id]);

    const afterAdd=await api(workspace,'/api/samples/action',{id:sample.id,revision:sample.revision,action:'add',quantity:'1',reason:'模拟补入'});
    assert.equal(afterAdd.revision,2);
    await expectStatus(workspace,'/api/samples/link',{id:sample.id,revision:1,entry_id:noteB.id,active:true},409);
    sample=await api(workspace,'/api/samples/link',{id:sample.id,revision:afterAdd.revision,entry_id:noteB.id,active:true});
    assert.deepEqual(sample.linked_notes.map(item=>item.id).sort(),[noteA.id,noteB.id].sort());
    await expectStatus(workspace,'/api/samples/link',{id:sample.id,revision:1,entry_id:noteA.id,active:false},409);
    sample=await api(workspace,'/api/samples/link',{id:sample.id,revision:afterAdd.revision,entry_id:noteA.id,active:false});
    assert.deepEqual(sample.linked_notes.map(item=>item.id),[noteB.id]);

    const child=await api(workspace,'/api/samples/aliquot',{id:sample.id,revision:sample.revision,code:'SIM-LINK-01-CHILD',name:'模拟关联分装样本',quantity:'2.5',box_id:box.id,slot:'B1',reason:'模拟分装'});
    childId=child.id;
    assert.equal(child.parent_id,sample.id);
    assert.equal(child.quantity,'2.5');
    const parent=await api(workspace,'/api/samples/detail',{id:sample.id});
    assert.equal(parent.quantity,'6.5');
    assert.deepEqual(parent.children.map(item=>item.id),[child.id]);
    assert.deepEqual((await api(workspace,'/api/samples/for-note',{entry_id:noteA.id})).samples,[]);
    assert.deepEqual((await api(workspace,'/api/samples/for-note',{entry_id:noteB.id})).samples.map(item=>item.id),[sample.id]);
    await expectStatus(workspace,'/api/samples/aliquot',{id:sample.id,revision:2,code:'SIM-LINK-01-STALE',name:'不应写入',quantity:'1',reason:'旧分装请求'},409);
  }finally{
    await workspace.close();
  }

  workspace=openWorkspace(filename);
  try{
    const sample=await api(workspace,'/api/samples/detail',{id:sampleId});
    assert.equal(sample.children.length,1);
    assert.equal(sample.children[0].id,childId);
    assert.deepEqual(sample.linked_notes.map(item=>item.id),[noteBId]);
    assert.deepEqual((await api(workspace,'/api/samples/for-note',{entry_id:noteAId})).samples,[]);
    assert.deepEqual((await api(workspace,'/api/samples/for-note',{entry_id:noteBId})).samples.map(item=>item.id),[sampleId]);
  }finally{
    await workspace.close();
    rmSync(root,{recursive:true,force:true});
  }
});

test('库存、设备预约、分析快照和 SQLite 备份保持对象归属',async()=>{
  const root=mkdtempSync(join(tmpdir(),'colorlens-domain-workspace-'));
  const filename=join(root,'workspace.sqlite');
  const backupFile=join(root,'backup.sqlite');
  let workspace=openWorkspace(filename);
  let lotId,deviceId,bookingId,entryId,analysisId;
  try{
    let lot=await api(workspace,'/api/inventory/create',{code:'SIM-REAGENT-01',unit:'mL',quantity:'5',minimum:'1',name:'模拟试剂',manufacturer:'模拟厂家',catalogue:'SIM-CAT',lot:'SIM-LOT',notes:'隔离回归'});
    lotId=lot.id;
    lot=await api(workspace,'/api/inventory/action',{id:lot.id,revision:lot.revision,action:'add',quantity:'2',reason:'模拟补入'});
    assert.equal(lot.quantity,'7');
    await expectStatus(workspace,'/api/inventory/action',{id:lot.id,revision:1,action:'consume',quantity:'1',reason:'旧库存页面请求'},409);
    lot=await api(workspace,'/api/inventory/action',{id:lot.id,revision:lot.revision,action:'consume',quantity:'1',reason:'模拟领用'});
    assert.equal(lot.quantity,'6');

    const device=await api(workspace,'/api/equipment/create',{code:'SIM-EQUIP-01',name:'模拟设备',model:'隔离模型',serial:'SIM-SERIAL',location:'模拟台位',notes:'不代表真实设备'});
    deviceId=device.id;
    const window=futureWindow();
    let booked=await api(workspace,'/api/equipment/book',{id:device.id,revision:device.revision,start:window.start,end:window.end,purpose:'模拟预约'});
    bookingId=booked.bookings.find(item=>item.status==='confirmed').id;
    assert.equal(booked.revision,2);
    await expectStatus(workspace,'/api/equipment/book',{id:device.id,revision:1,start:window.laterStart,end:window.laterEnd,purpose:'旧设备页面请求'},409);
    await expectStatus(workspace,'/api/equipment/book',{id:device.id,revision:booked.revision,start:window.overlapStart,end:window.overlapEnd,purpose:'重叠预约'},409);
    const unchanged=await api(workspace,'/api/equipment/detail',{id:device.id});
    assert.equal(unchanged.revision,2);
    assert.equal(unchanged.bookings.filter(item=>item.status==='confirmed').length,1);
    booked=await api(workspace,'/api/equipment/booking-action',{id:device.id,revision:unchanged.revision,booking_id:bookingId,booking_revision:1,action:'cancel',reason:'模拟取消'});
    assert.equal(booked.revision,3);
    await expectStatus(workspace,'/api/equipment/booking-action',{id:device.id,revision:booked.revision,booking_id:bookingId,booking_revision:1,action:'cancel',reason:'旧预约请求'},409);

    const entry=await api(workspace,'/api/notebook/create',{data:{title:'分析与备份模拟记录',tags:['模拟数据'],body:'只用于隔离对象归属'}});
    entryId=entry.id;
    const analysis=await api(workspace,'/api/instrument/export',{entry_id:entry.id,entry_revision:entry.revision,assay_id:'il6',wavelength:450,reference_wavelength:null,unit:'OD',subtract_blank:false,simulated:true,filename:'simulated-domain.csv',csv:'sample_id,role,well,od,reference_od,standard_concentration\nBlank,blank,A1,0,,\nSIM-1,sample,A2,0.5,,',mode:'research',experiment:{name:'分析与备份模拟记录'}});
    analysisId=analysis.id;
    assert.equal(analysis.entry_id,entry.id);
    assert.equal((await api(workspace,'/api/records')).find(item=>item.id===analysis.id).entry_id,entry.id);
    const restored=await api(workspace,'/api/restore',{id:analysis.id});
    assert.equal(restored.entry_id,entry.id);
    assert.equal(restored.result.simulated,true);

    const attachment=Buffer.from(JSON.stringify({schema:'colorlens-domain-simulated-1',source:'隔离测试'}));
    const currentEntry=await api(workspace,'/api/notebook/entry/'+entry.id);
    const uploaded=await upload(workspace,currentEntry,'domain-simulated.json',attachment);
    assert.equal(uploaded.attachments.length,1);
    const previousFetch=globalThis.fetch,previousDocument=globalThis.document,previousCreateObjectURL=URL.createObjectURL,previousRevokeObjectURL=URL.revokeObjectURL;
    let capturedBlob=null;
    try{
      globalThis.fetch=async(input,options={})=>workspace.handle(new Request(new URL(typeof input==='string'?input:input.url,'colorlens://local'),options));
      URL.createObjectURL=blob=>{capturedBlob=blob;return 'blob:domain-regression';};
      URL.revokeObjectURL=()=>{};
      globalThis.document={createElement:tag=>{assert.equal(tag,'a');return {click(){},set href(value){this._href=value;},set download(value){this._download=value;}};}};
      await downloadNotebook(entry.id,'domain-simulated.zip');
      assert.ok(capturedBlob instanceof Blob);
      assert.equal((await importBackup(new Uint8Array(await capturedBlob.arrayBuffer()))).imported,1);
    }finally{
      globalThis.fetch=previousFetch;
      if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;
      URL.createObjectURL=previousCreateObjectURL;
      URL.revokeObjectURL=previousRevokeObjectURL;
    }

    const totals=await workspace.copyTo(backupFile);
    assert.equal(totals.analyses,1);
    assert.deepEqual(verifySnapshot(backupFile),totals);
  }finally{
    await workspace.close();
  }

  workspace=openWorkspace(backupFile);
  try{
    const lot=await api(workspace,'/api/inventory/detail',{id:lotId});
    assert.equal(lot.quantity,'6');
    assert.deepEqual(lot.events.map(item=>item.revision),[1,2,3]);
    const device=await api(workspace,'/api/equipment/detail',{id:deviceId});
    assert.equal(device.revision,3);
    assert.equal(device.bookings.find(item=>item.id===bookingId).status,'cancelled');
    assert.equal((await api(workspace,'/api/restore',{id:analysisId})).entry_id,entryId);
    const entries=(await api(workspace,'/api/notebook')).entries.filter(item=>item.data.title==='分析与备份模拟记录');
    assert.equal(entries.length,2);
    assert.equal(entries.every(item=>item.attachments.every(file=>file.entry_id===item.id)),true);
  }finally{
    await workspace.close();
    rmSync(root,{recursive:true,force:true});
  }
});
