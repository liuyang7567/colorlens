import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import referenceAssays from '../engine/src/assays.json' with {type:'json'};
import {analyzeInstrument} from '../engine/src/instrument-input.mjs';
import {candidateList} from '../engine/src/plate-review.mjs';
import {openWorkspace,verifySnapshot} from '../shell/workspace.mjs';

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

function futureWindow(){
  const start=Date.now()+2*60*60*1000;
  return {
    start:new Date(start).toISOString(),
    end:new Date(start+45*60*1000).toISOString(),
    overlapStart:new Date(start+15*60*1000).toISOString(),
    overlapEnd:new Date(start+75*60*1000).toISOString()
  };
}

test('W03 与 P04 的输入边界按同一物理孔位和空值语义校验',()=>{
  assert.throws(()=>analyzeInstrument({
    assay_id:'il6',wavelength:450,reference_wavelength:null,subtract_blank:false,simulated:true,
    csv:'sample_id,role,well,od,reference_od,standard_concentration\nS1,sample,A1,0.5,,\nS2,sample,a1,0.6,,'
  },referenceAssays),/孔位重复/);

  const normalized=candidateList([
    {candidate_id:'c-1',well:'a1',parsed_value:' ',source_row:' '},
    {candidate_id:'c-2',well:'B2',parsed_value:0,source_row:2}
  ]);
  assert.equal(normalized[0].well,'A1');
  assert.equal(normalized[0].parsed_value,null);
  assert.equal(normalized[0].source_row,'');
  assert.equal(normalized[1].parsed_value,0);
  assert.equal(normalized[1].source_row,2);
  assert.throws(()=>candidateList([{candidate_id:'c-1',well:'A1',source_row:true}]),/来源行无效/);
});

test('非眼镜业务对象在旧请求拒绝、排板保存和隔离备份回读后保持归属',async()=>{
  const root=mkdtempSync(join(tmpdir(),'colorlens-next-domain-'));
  const database=join(root,'workspace.sqlite');
  const backupFile=join(root,'workspace-backup.sqlite');
  let workspace=openWorkspace(database);
  let entryA,entryB,sampleId,lotId,deviceId,bookingId,projectId,projectRevision,reviewId,analysisId;
  try{
    entryA=await api(workspace,'/api/notebook/create',{data:{title:'下一轮模拟实验甲',date:'2026-12-23',kind:'research',tags:['模拟数据'],body:'隔离回归对象甲'}});
    entryB=await api(workspace,'/api/notebook/create',{data:{title:'下一轮模拟实验乙',date:'2026-12-23',kind:'research',tags:['模拟数据'],body:'隔离回归对象乙'}});

    const box=await api(workspace,'/api/samples/box-create',{freezer:'模拟冰箱',rack:'R2',name:'下一轮模拟盒',storage_condition:'隔离模拟条件',rows:2,columns:2});
    const sample=await api(workspace,'/api/samples/create',{code:'SIM-NEXT-SAMPLE',unit:'µL',quantity:'5',kind:'血清/血浆',name:'下一轮模拟样本',origin:'隔离模拟',batch:'SIM-NEXT',box_id:box.id,slot:'A1'});
    sampleId=sample.id;
    const linked=await api(workspace,'/api/samples/link',{id:sample.id,revision:sample.revision,entry_id:entryA.id,active:true});
    assert.deepEqual(linked.linked_notes.map(item=>item.id),[entryA.id]);
    const added=await api(workspace,'/api/samples/action',{id:sample.id,revision:linked.revision,action:'add',quantity:'1',reason:'下一轮模拟补入'});
    await expectStatus(workspace,'/api/samples/action',{id:sample.id,revision:linked.revision,action:'consume',quantity:'1',reason:'旧样本页面请求'},409);
    assert.equal((await api(workspace,'/api/samples/detail',{id:sample.id})).quantity,'6');

    let lot=await api(workspace,'/api/inventory/create',{code:'SIM-NEXT-LOT',unit:'mL',quantity:'4',minimum:'1',name:'下一轮模拟试剂',lot:'SIM-NEXT-LOT',notes:'隔离模拟'});
    lotId=lot.id;
    lot=await api(workspace,'/api/inventory/action',{id:lot.id,revision:lot.revision,action:'add',quantity:'2',reason:'下一轮模拟补入'});
    await expectStatus(workspace,'/api/inventory/action',{id:lot.id,revision:1,action:'consume',quantity:'1',reason:'旧库存页面请求'},409);
    assert.equal((await api(workspace,'/api/inventory/detail',{id:lot.id})).quantity,'6');

    const equipment=await api(workspace,'/api/equipment/create',{code:'SIM-NEXT-EQUIP',name:'下一轮模拟设备',model:'隔离模型',serial:'SIM-NEXT',location:'模拟台位',notes:'不代表真实设备'});
    deviceId=equipment.id;
    const window=futureWindow();
    const booked=await api(workspace,'/api/equipment/book',{id:deviceId,revision:equipment.revision,start:window.start,end:window.end,purpose:'下一轮模拟预约'});
    bookingId=booked.bookings.find(item=>item.status==='confirmed').id;
    await expectStatus(workspace,'/api/equipment/book',{id:deviceId,revision:equipment.revision,start:window.overlapStart,end:window.overlapEnd,purpose:'旧设备页面预约'},409);
    const equipmentAfterConflict=await api(workspace,'/api/equipment/detail',{id:deviceId});
    assert.equal(equipmentAfterConflict.bookings.filter(item=>item.status==='confirmed').length,1);
    const cancelled=await api(workspace,'/api/equipment/booking-action',{id:deviceId,revision:equipmentAfterConflict.revision,booking_id:bookingId,booking_revision:1,action:'cancel',reason:'下一轮模拟取消'});
    await expectStatus(workspace,'/api/equipment/booking-action',{id:deviceId,revision:cancelled.revision,booking_id:bookingId,booking_revision:1,action:'cancel',reason:'旧预约页面重复请求'},409);

    const analysis=await api(workspace,'/api/instrument/export',{
      entry_id:entryA.id,entry_revision:entryA.revision,assay_id:'il6',wavelength:450,reference_wavelength:null,
      unit:'OD',subtract_blank:false,simulated:true,filename:'SIM-NEXT-analysis.csv',mode:'research',
      csv:'sample_id,role,well,od,reference_od,standard_concentration\nBlank,blank,A1,0,,\nSIM-NEXT,sample,A2,0.5,,' ,
      experiment:{name:'下一轮模拟实验甲'}
    });
    analysisId=analysis.id;
    entryA=await api(workspace,'/api/notebook/entry/'+entryA.id);
    assert.equal((await api(workspace,'/api/records')).find(item=>item.id===analysisId).entry_id,entryA.id);

    const plateInput={
      entry_id:entryA.id,entry_revision:entryA.revision,plate_label:'下一轮模拟板次',source_kind:'manual',source_label:'隔离测试',
      raw_input:{source:'隔离模拟'},candidate_wells:[{candidate_id:'next-candidate',well:'a1',sample_id:'SIM-NEXT',raw_value:'',parsed_value:' ',source_row:' '}],
      confirmed_wells:[{candidate_id:'next-candidate',status:'confirmed',note:'边界回归'}],manual_corrections:[],reason:'创建下一轮排板复核'
    };
    const plate=await api(workspace,'/api/plate-review/save',plateInput);
    reviewId=plate.review.id;
    assert.equal(plate.review.entry_id,entryA.id);
    assert.equal(plate.review.candidate_wells[0].well,'A1');
    assert.equal(plate.review.candidate_wells[0].source_row,'');
    await api(workspace,'/api/notebook/save',{id:entryA.id,revision:entryA.revision,data:{...entryA.data,body:'隔离回归对象甲 · 已更新'}});
    entryA=await api(workspace,'/api/notebook/entry/'+entryA.id);
    await expectStatus(workspace,'/api/plate-review/save',{...plateInput,entry_revision:plate.review.entry_revision,id:reviewId,revision:plate.review.revision},409);

    const project=await api(workspace,'/api/project-workbench/project/create',{title:'下一轮模拟课题',objective:'对象归属回归',plan:'隔离测试',stage:'active',tags:['模拟数据']});
    projectId=project.project.id;
    projectRevision=project.project.revision;
    const staleProjectRevision=projectRevision;
    const linkedProject=await api(workspace,'/api/project-workbench/project/link-entry',{project_id:projectId,revision:projectRevision,entry_id:entryA.id,action:'link'});
    projectRevision=linkedProject.project.revision;
    const individualResponse=await api(workspace,'/api/project-workbench/individual/create',{project_id:projectId,project_revision:projectRevision,label:'下一轮模拟个体',species:'模拟物种',group_name:'模拟组',sample_id:'SIM-NEXT-SAMPLE',metadata:{source:'isolated'}});
    const individualId=individualResponse.individuals.at(-1)?.id||individualResponse.detail?.individual?.id;
    assert.ok(individualId);
    const detail=await api(workspace,'/api/project-workbench/project/detail',{id:projectId});
    const eventResponse=await api(workspace,'/api/project-workbench/event/create',{project_id:projectId,project_revision:detail.project.revision,individual_id:individualId,kind:'observation',actual_at:'2026-12-23',sample_id:'SIM-NEXT-SAMPLE',data:{value:1,unit:'a.u.'}});
    const eventId=eventResponse.events.at(-1)?.id||eventResponse.detail?.events?.at(-1)?.id;
    assert.ok(eventId);
    const latest=await api(workspace,'/api/project-workbench/project/detail',{id:projectId});
    const selection={project_id:projectId,project_revision:latest.project.revision,entry_ids:[entryA.id],individual_ids:[individualId],event_ids:[eventId]};
    const {sources}=await api(workspace,'/api/project-workbench/review/preview',selection);
    const savedReview=await api(workspace,'/api/project-workbench/review/save',{...selection,sources});
    assert.equal(savedReview.review.project_id,projectId);
    await expectStatus(workspace,'/api/project-workbench/project/link-entry',{project_id:projectId,revision:staleProjectRevision,entry_id:entryB.id,action:'link'},409);

    const totals=await workspace.copyTo(backupFile);
    assert.equal(totals.entries,2);
    assert.equal(totals.analyses,1);
    assert.equal(verifySnapshot(backupFile).entries,2);
  }finally{
    await workspace.close();
  }

  workspace=openWorkspace(backupFile);
  try{
    assert.equal((await api(workspace,'/api/samples/detail',{id:sampleId})).linked_notes[0].id,entryA.id);
    assert.equal((await api(workspace,'/api/inventory/detail',{id:lotId})).quantity,'6');
    const equipment=await api(workspace,'/api/equipment/detail',{id:deviceId});
    assert.equal(equipment.bookings.find(item=>item.id===bookingId).status,'cancelled');
    assert.equal((await api(workspace,'/api/restore',{id:analysisId})).entry_id,entryA.id);
    const plate=await api(workspace,'/api/plate-review/detail/'+reviewId);
    assert.equal(plate.review.entry_id,entryA.id);
    const project=await api(workspace,'/api/project-workbench/project/detail',{id:projectId});
    assert.equal(project.entries.some(item=>item.entry_id===entryA.id),true);
    assert.equal(project.reviews.length,1);
  }finally{
    await workspace.close();
    rmSync(root,{recursive:true,force:true});
  }
});
