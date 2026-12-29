import {test} from 'node:test';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {openWorkspace} from '../shell/workspace.mjs';
import {localDatabase} from '../engine/scripts/local-db.mjs';
import {AppError,uid} from '../engine/src/common.mjs';
import {projectWorkbenchRoute} from '../engine/src/project-workbench.mjs';

const localMoment=(year,month,day,hour=10,minute=0)=>new Date(year,month-1,day,hour,minute).toISOString();

function periodLogic(){
  const source=readFileSync(new URL('../engine/web/project-period.js',import.meta.url),'utf8');
  const context={window:{}};
  vm.runInNewContext(source,context,{filename:'project-period.js'});
  return context.window.ColorLensProjectPeriodLogic;
}

async function post(workspace,path,payload,expected=200){
  const full=path.startsWith('/')?path:'/api/project-workbench/'+path;
  const response=await workspace.handle(new Request('colorlens://local'+full,payload===undefined?{}:{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)
  }));
  const body=await response.json();
  assert.equal(response.status,expected,full+' '+JSON.stringify(body));
  return body;
}

async function fixture(t){
  const workspace=openWorkspace(':memory:');
  t.after(()=>workspace.close());
  const entry1=await post(workspace,'/api/notebook/create',{data:{title:'模拟实验甲',date:'2024-02-10',kind:'research',tags:['模拟数据'],body:'虚构正文甲'}});
  const entry2=await post(workspace,'/api/notebook/create',{data:{title:'模拟实验乙',date:'2024-02-20',kind:'research',tags:['模拟数据'],body:'虚构正文乙'}});
  const entry3=await post(workspace,'/api/notebook/create',{data:{title:'模拟实验丙',date:'2024-03-05',kind:'research',tags:['模拟数据'],body:'虚构正文丙'}});
  let project=(await post(workspace,'project/create',{title:'模拟 P02/P06 课题',stage:'active',tags:['模拟数据']})).project;
  for(const entry of [entry1,entry2,entry3]){
    project=(await post(workspace,'project/link-entry',{project_id:project.id,revision:project.revision,entry_id:entry.id,action:'link'})).project;
  }
  let detail=await post(workspace,'project/detail',{id:project.id});
  const createIndividual=async label=>{
    detail=await post(workspace,'individual/create',{project_id:project.id,project_revision:project.revision,label,species:'模拟物种',sample_id:'SIM-'+label});
    return detail.individuals.find(item=>item.label===label);
  };
  const a=await createIndividual('模拟甲'),b=await createIndividual('模拟乙');
  const scope={project_id:project.id,project_revision:project.revision};
  detail=await post(workspace,'event/create',{...scope,individual_id:a.id,kind:'weight',actual_at:localMoment(2024,2,12),sample_id:'SIM-WEIGHT',data:{value:21.5,unit:'g',ledger:'模拟台账'}});
  const weight=detail.events.find(event=>event.data.ledger==='模拟台账');
  detail=await post(workspace,'event/create',{...scope,individual_id:b.id,kind:'custom',planned_at:'2024-02-18',sample_id:'SIM-FREE',data:{record_note:'模拟旧自由事件',nested:{keep:true},free_ref:'SIM-FREE-REF'}});
  const free=detail.events.find(event=>event.data.record_note==='模拟旧自由事件');
  detail=await post(workspace,'event/create',{...scope,individual_id:a.id,kind:'medication',actual_at:localMoment(2024,2,25),sample_id:'SIM-MED',data:{medication_name:'模拟登记药名',medication_ref:'SIM-REF-01',extra_ledger:'模拟额外'}});
  const medication=detail.events.find(event=>event.data.medication_ref==='SIM-REF-01');
  const batchResult=await post(workspace,'observation/batch',{
    ...scope,entry_id:entry1.id,entry_revision:entry1.revision,batch_id:uid(),actual_at:localMoment(2024,2,15,9,30),
    items:[{individual_id:a.id,individual_revision:a.revision,status:'normal',description:'',note:'模拟批量观察'}]
  });
  const batch=batchResult.events[0];
  detail=await post(workspace,'project/detail',{id:project.id});
  return {workspace,entry1,entry2,entry3,project,a,b,weight,free,medication,batch,scope,detail,createProject:async title=>(await post(workspace,'project/create',{title,stage:'active',tags:['模拟数据']})).project};
}

test('P02/P06 纯逻辑：日期、范围边界、事件回退时间与筛选排序',()=>{
  const logic=periodLogic();
  const plain=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
  assert.equal(logic.validDay('2024-02-29'),true);
  for(const value of ['2023-02-29','2024-02-30','0000-01-01','2024-2-01','2024-02-01T00:00',''])
    assert.equal(logic.validDay(value),false,value);
  assert.equal(logic.rangeError('',''),'');
  assert.match(logic.rangeError('2024-02-30',''),/起始日期无效/);
  assert.match(logic.rangeError('','2024-13-01'),/结束日期无效/);
  assert.match(logic.rangeError('2024-02-21','2024-02-20'),/不能晚于/);
  assert.equal(logic.rangeError('2024-02-20','2024-02-20'),'');
  assert.equal(logic.normalizeRange('',''),null);
  assert.deepEqual(plain(logic.normalizeRange('2024-02-11','')),{start:'2024-02-11',end:''});
  assert.deepEqual(plain(logic.normalizeRange('2024-02-11','2024-02-20')),{start:'2024-02-11',end:'2024-02-20'});
  assert.equal(logic.normalizeRange('2024-02-21','2024-02-20'),undefined);
  assert.equal(logic.rangeLabel({start:'',end:'2024-02-20'}),'截至 2024-02-20（含当日）');
  assert.equal(logic.rangeLabel({start:'2024-02-11',end:''}),'自 2024-02-11 起（含当日）');
  assert.equal(logic.rangeLabel({start:'2024-02-11',end:'2024-02-11'}),'2024-02-11 当日');
  assert.equal(logic.rangeLabel({start:'2024-02-11',end:'2024-02-20'}),'2024-02-11 至 2024-02-20（含首尾）');

  const localEventTime=value=>value==='2024-02-29T23:30:00.000Z'?'2024-03-01T07:30':value.slice(0,16);
  assert.equal(logic.eventDay({actual_at:'2024-02-20'},localEventTime),'2024-02-20');
  assert.equal(logic.eventDay({planned_at:'2024-02-18'},localEventTime),'2024-02-18');
  assert.equal(logic.eventDay({recorded_at:'2024-02-29T23:30:00.000Z'},localEventTime),'2024-03-01');

  const items=[
    {id:'c',individual_id:'a',kind:'weight',actual_at:'2024-02-12',planned_at:'',recorded_at:'2024-02-01'},
    {id:'a',individual_id:'a',kind:'observation',planned_at:'2024-02-20',recorded_at:'2024-02-01'},
    {id:'b',individual_id:'b',kind:'weight',recorded_at:'2024-02-15T08:00'},
    {id:'d',individual_id:'b',kind:'medication',actual_at:'2024-02-25',recorded_at:'2024-02-01'}
  ];
  const range={start:'2024-02-11',end:'2024-02-20'};
  assert.deepEqual([...logic.filterEvents(items,{range,localEventTime})].map(item=>item.id),['a','b','c']);
  assert.deepEqual([...logic.filterEvents(items,{individualId:'a',kind:'weight',range,localEventTime})].map(item=>item.id),['c']);
  assert.deepEqual([...logic.filterEvents(items,{error:'日期错误',localEventTime})],[]);
  assert.deepEqual([...logic.reviewItems([{id:'in',date:'2024-02-20'},{id:'out',date:'2024-02-10'},{id:'none',date:''}],'entry',{range})],[{id:'in',date:'2024-02-20'}]);
  assert.deepEqual([...logic.reviewItems([items[0],items[1],items[2],items[3]],'event',{range,localEventTime})].map(item=>item.id),['c','a','b']);
  assert.deepEqual([...logic.reviewItems([{id:'a'},{id:'b'}],'individual',{range,error:'不适用'})],[{id:'a'},{id:'b'}]);
});

test('P02：专项字段只作台账元数据，保留自由事件、批量观察和可读版本',async t=>{
  const f=await fixture(t),{workspace,scope}=f;
  const updated=await post(workspace,'event/save',{
    ...scope,id:f.weight.id,revision:1,individual_id:f.a.id,kind:'weight',actual_at:f.weight.actual_at,
    sample_id:f.weight.sample_id,data:{value:22.5,unit:'g',ledger:'模拟台账',record_note:'模拟更新'},reason:'模拟修订体重'
  });
  assert.equal(updated.event.revision,2);
  assert.deepEqual(updated.event.data,{value:22.5,unit:'g',ledger:'模拟台账',record_note:'模拟更新'});

  const v1=await post(workspace,'event/version',{id:f.weight.id,project_id:f.project.id,revision:1});
  const v2=await post(workspace,'event/version',{id:f.weight.id,project_id:f.project.id,revision:2});
  assert.equal(v1.snapshot.revision,1);
  assert.equal(v1.snapshot.data.value,21.5);
  assert.equal(v1.reason,'创建个体事件');
  assert.equal(v2.snapshot.data.value,22.5);
  assert.equal(v2.snapshot.data.record_note,'模拟更新');
  assert.equal(v2.reason,'模拟修订体重');
  await post(workspace,'event/version',{id:f.weight.id,project_id:f.project.id,revision:'1'},400);
  await post(workspace,'event/version',{id:f.weight.id,project_id:f.project.id,revision:0},400);
  await post(workspace,'event/version',{id:f.weight.id,project_id:f.project.id,revision:99},404);
  const secondProject=await f.createProject('模拟另一课题');
  await post(workspace,'event/version',{id:f.weight.id,project_id:secondProject.id,revision:1},409);

  const freeSaved=await post(workspace,'event/save',{
    ...scope,id:f.free.id,revision:1,individual_id:f.b.id,kind:'custom',planned_at:f.free.planned_at,
    actual_at:f.free.actual_at,sample_id:f.free.sample_id,data:f.free.data,reason:'模拟保存旧自由事件'
  });
  assert.equal(freeSaved.event.revision,2);
  assert.deepEqual(freeSaved.event.data,{record_note:'模拟旧自由事件',nested:{keep:true},free_ref:'SIM-FREE-REF'});
  assert.equal((await post(workspace,'event/version',{id:f.free.id,project_id:f.project.id,revision:1})).snapshot.data.nested.keep,true);

  await post(workspace,'event/save',{...scope,id:f.batch.id,revision:1,kind:'custom',data:{}} ,409);
  const corrected=await post(workspace,'observation/correct',{
    ...scope,entry_id:f.entry1.id,entry_revision:f.entry1.revision,id:f.batch.id,revision:1,actual_at:f.batch.actual_at,
    item:{individual_id:f.a.id,individual_revision:f.a.revision,status:'abnormal',description:'模拟复核说明',note:'模拟更正备注'},reason:'模拟更正批量观察'
  });
  assert.equal(corrected.events[0].revision,2);
  assert.equal(corrected.events[0].data.source,'batch-observation');
  assert.equal((await post(workspace,'event/version',{id:f.batch.id,project_id:f.project.id,revision:1})).snapshot.data.status,'normal');
  assert.equal((await post(workspace,'event/version',{id:f.batch.id,project_id:f.project.id,revision:2})).snapshot.data.status,'abnormal');

  const current=await post(workspace,'project/detail',{id:f.project.id});
  assert.deepEqual(current.events.find(event=>event.id===f.medication.id).data,{medication_name:'模拟登记药名',medication_ref:'SIM-REF-01',extra_ledger:'模拟额外'});
  await post(workspace,'project/create',{title:'模拟团队请求',team_id:uid()},400);
  assert.equal((await post(workspace,'overview')).projects.length,2);

  const source=readFileSync(new URL('../engine/web/project-period.js',import.meta.url),'utf8');
  assert.match(source,/仅作为本机事件台账 data 的结构化元数据/);
  assert.match(source,/不会推断结论、调用外部模型或自动生成操作步骤/);
  assert.doesNotMatch(source,/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\b/);
});

test('P06：日期范围严格校验、快捷范围不进日期外条目，来源版本阻止旧预览写入',async t=>{
  const f=await fixture(t),{workspace,scope,project}=f;
  const range={start:'2024-02-11',end:'2024-02-20'};
  for(const invalid of [
    null,'2024-02-11',{start:'2024-02-30',end:''},{start:'',end:'2024-13-01'},
    {start:'2024-02-21',end:'2024-02-20'},{start:'0000-01-01',end:''}
  ])await post(workspace,'review/preview',{...scope,date_range:invalid},400);

  const base={...scope,individual_ids:[f.a.id],date_range:range};
  await post(workspace,'review/preview',{...base,entry_ids:[f.entry1.id],event_ids:[f.weight.id]},409);
  await post(workspace,'review/preview',{...base,entry_ids:[f.entry2.id],event_ids:[f.medication.id]},409);

  const request={...base,entry_ids:[f.entry2.id],event_ids:[f.weight.id,f.batch.id]};
  const preview=await post(workspace,'review/preview',request);
  assert.deepEqual(preview.selection.date_range,range);
  assert.deepEqual(preview.preview.date_range,range);
  assert.deepEqual(preview.preview.experiments.map(row=>row.entry_id),[f.entry2.id]);
  assert.deepEqual(preview.preview.events.map(row=>row.event_id).sort(),[f.weight.id,f.batch.id].sort());
  assert.equal(preview.preview.mode,'offline-local');
  assert.equal(preview.preview.uploadable,false);
  assert.equal(preview.preview.model_used,null);
  assert.equal(preview.preview.claims_scientific_conclusion,false);
  assert.doesNotMatch(JSON.stringify(preview.preview),/模拟登记药名|虚构正文甲|虚构正文乙/);
  assert.equal(typeof preview.sources,'string');

  // A batch observation in range references an experiment dated outside the range.
  // The link is still version-checked, but the experiment is not silently added to preview.experiments.
  const linkedOutside=await post(workspace,'review/preview',{...scope,event_ids:[f.batch.id],date_range:range});
  assert.deepEqual(linkedOutside.preview.experiments,[]);
  assert.deepEqual(linkedOutside.preview.events.map(row=>row.event_id),[f.batch.id]);
  const linkedSaved=await post(workspace,'review/save',{...scope,event_ids:[f.batch.id],date_range:range,sources:linkedOutside.sources});
  assert.deepEqual(linkedSaved.review.preview.experiments,[]);

  const beforeMissing=(await post(workspace,'review/list?project_id='+project.id)).reviews.length;
  await post(workspace,'review/save',request,409);
  assert.equal((await post(workspace,'review/list?project_id='+project.id)).reviews.length,beforeMissing);

  const saved=await post(workspace,'review/save',{...request,sources:preview.sources});
  assert.equal(saved.review.revision,1);
  assert.deepEqual(saved.review.preview.date_range,range);

  const secondPreview=await post(workspace,'review/preview',request);
  const personSaved=await post(workspace,'individual/save',{
    project_revision:project.revision,id:f.a.id,revision:1,label:'模拟甲已修订',species:'模拟物种',group_name:'',sample_id:'SIM-模拟甲',metadata:{}}
  );
  assert.equal(personSaved.individual.revision,2);
  await post(workspace,'review/save',{...request,sources:secondPreview.sources,id:saved.review.id,revision:1},409);
  const unchanged=await post(workspace,'review/detail',{id:saved.review.id});
  assert.equal(unchanged.review.revision,1);
  assert.deepEqual(unchanged.versions.map(row=>row.revision),[1]);

  const thirdPreview=await post(workspace,'review/preview',request);
  await post(workspace,'review/save',{...request,date_range:{start:'2024-02-12',end:'2024-02-20'},sources:thirdPreview.sources,id:saved.review.id,revision:1},409);
  const updated=await post(workspace,'review/save',{...request,sources:thirdPreview.sources,id:saved.review.id,revision:1});
  assert.equal(updated.review.revision,2);
  assert.deepEqual(updated.versions.map(row=>row.revision),[2,1]);

  // Existing no-range preview/save source checks still catch entry revision changes.
  const legacyRequest={...scope,entry_ids:[f.entry2.id]};
  const legacyPreview=await post(workspace,'review/preview',legacyRequest);
  const entrySaved=await post(workspace,'/api/notebook/save',{id:f.entry2.id,revision:f.entry2.revision,data:{...f.entry2.data,body:'模拟正文修订'}});
  assert.equal(entrySaved.revision,f.entry2.revision+1);
  await post(workspace,'review/save',{...legacyRequest,sources:legacyPreview.sources},409);
});

test('P06：无日期范围也须带匹配的预览来源，重新预览可续写，解除关联后历史仍可读',async t=>{
  const {workspace,scope,entry1,entry2}=await fixture(t);
  const request={...scope,entry_ids:[entry1.id]};
  const {sources,preview}=await post(workspace,'review/preview',request);
  assert.equal(preview.experiments[0].has_original_text,true);
  await post(workspace,'/api/notebook/save',{id:entry1.id,revision:entry1.revision,data:{...entry1.data,body:''}});
  for(const patch of [{},{date_range:{start:'',end:''}},{sources},{sources:null},{sources:''},{sources:JSON.parse(sources)}]){
    const refusal=await post(workspace,'review/save',{...request,...patch},409);
    assert.match(refusal.error,/重新生成预览/);
  }
  assert.deepEqual((await post(workspace,'review/list',scope)).reviews,[]);

  const fresh=await post(workspace,'review/preview',request);
  const {review}=await post(workspace,'review/save',{...request,sources:fresh.sources});
  assert.equal(review.preview.experiments[0].has_original_text,false);
  const update={...request,id:review.id,revision:review.revision};
  await post(workspace,'review/save',update,409);
  await post(workspace,'review/save',{...update,sources:fresh.sources,entry_ids:[entry2.id]},409);
  const unchanged=await post(workspace,'review/detail',{id:review.id});
  assert.deepEqual(unchanged.review,review);
  assert.deepEqual(unchanged.versions.map(row=>row.revision),[1]);

  // The workbench can save another version of an unchanged preview.
  const next=await post(workspace,'review/save',{...update,sources:fresh.sources});
  assert.deepEqual(next.versions.map(row=>row.revision),[2,1]);
  await post(workspace,'project/link-entry',{project_id:scope.project_id,revision:scope.project_revision,entry_id:entry1.id,action:'unlink'});
  assert.deepEqual(await post(workspace,'review/detail',{id:review.id}),next);
});

test('事件版本与复盘保持本机所有者隔离，越权读取不泄露快照',async t=>{
  const DB=localDatabase(':memory:'),env={DB},db=DB.raw;
  t.after(()=>DB.close());
  const owner={id:uid()},other={id:uid()};
  for(const user of [owner,other])
    db.prepare('INSERT INTO users(id,username,password,created_at) VALUES(?,?,?,?)').run(user.id,'模拟用户'+user.id,'','2024-02-01T00:00:00.000Z');
  const api=async(path,input={},user=owner)=>{
    try{
      const response=await projectWorkbenchRoute(env,user,'/api/project-workbench/'+path,input);
      return {status:response.status,body:await response.json()};
    }catch(error){
      if(error instanceof AppError)return {status:error.status,body:{error:error.message}};
      throw error;
    }
  };
  const created=await api('project/create',{title:'模拟私有课题',stage:'active',tags:['模拟数据']});
  const project=created.body.project;
  const individual=await api('individual/create',{project_id:project.id,project_revision:project.revision,label:'模拟私有甲'});
  const a=individual.body.individuals[0];
  const event=await api('event/create',{project_id:project.id,project_revision:project.revision,individual_id:a.id,kind:'weight',actual_at:'2024-02-12',data:{value:20,unit:'g'}});
  const weight=event.body.events[0];
  await api('event/save',{project_id:project.id,project_revision:project.revision,id:weight.id,revision:1,individual_id:a.id,kind:'weight',actual_at:'2024-02-12',data:{value:21,unit:'g'}});
  const read=await api('event/version',{id:weight.id,project_id:project.id,revision:1},other);
  assert.equal(read.status,404);
  assert.equal(read.body.snapshot,undefined);
  const owned=await api('event/version',{id:weight.id,project_id:project.id,revision:1});
  assert.equal(owned.status,200);
  assert.equal(owned.body.snapshot.data.value,20);
  const team=await api('overview',{team_id:uid()});
  assert.equal(team.status,400);
});

test('P02/P06 编辑旧日期事件不丢失原日期精度',()=>{
  const source=readFileSync(new URL('../engine/web/research-workbench.js',import.meta.url),'utf8');
  const edit=source.match(/function editEvent\(item\) \{([^\n]+)\}/)?.[1]||'';
  assert.match(edit,/byId\("pwb-event-planned"\)\.value=eventInputTime\(item\.planned_at\)/);
  assert.match(edit,/byId\("pwb-event-actual"\)\.value=eventInputTime\(item\.actual_at\)/);
  assert.match(source,/if\(existing&&value===eventInputTime\(existing\)\)return existing;/);
});

test('通用事件拒绝不存在日期与越界时刻，DST 缺失本地时刻不被静默顺延', async t => {
  const f = await fixture(t);
  await post(f.workspace, 'event/create', {...f.scope, individual_id: f.a.id, kind: 'custom', planned_at: '2024-02-30'}, 400);
  await post(f.workspace, 'event/create', {...f.scope, individual_id: f.a.id, kind: 'custom', planned_at: '2024-02-29T25:00'}, 400);
  await post(f.workspace, 'event/create', {...f.scope, individual_id: f.a.id, kind: 'custom', planned_at: '2024-02-29T23:59'}, 200);
  const workspaceUrl = new URL('../shell/workspace.mjs', import.meta.url).href;
  const commonUrl = new URL('../engine/src/common.mjs', import.meta.url).href;
  const code = `
    import {openWorkspace} from ${JSON.stringify(workspaceUrl)};
    import {uid} from ${JSON.stringify(commonUrl)};
    const ws=openWorkspace(':memory:');
    const call=async(path,payload)=>{const response=await ws.handle(new Request('colorlens://local/api/'+path,payload===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}));return {status:response.status,body:await response.json()};};
    try{
      const entry=(await call('notebook/create',{data:{title:'模拟 DST 实验',date:'2024-03-10',tags:['模拟数据'],body:'虚构'}})).body;
      let project=(await call('project-workbench/project/create',{title:'模拟 DST 课题'})).body.project;
      project=(await call('project-workbench/project/link-entry',{project_id:project.id,revision:project.revision,entry_id:entry.id,action:'link'})).body.project;
      const detail=(await call('project-workbench/individual/create',{project_id:project.id,project_revision:project.revision,label:'模拟甲',species:'模拟物种'})).body;
      const individual=detail.individuals[0];
      const result=await call('project-workbench/observation/batch',{project_id:project.id,project_revision:detail.project.revision,entry_id:entry.id,entry_revision:entry.revision,batch_id:uid(),actual_at:'2024-03-10T02:30',items:[{individual_id:individual.id,individual_revision:individual.revision,status:'normal',description:'',note:''}]});
      console.log(JSON.stringify({status:result.status,error:result.body?.error||''}));
    }finally{await ws.close();}
  `;
  const stdout = execFileSync(process.execPath, ['--input-type=module', '--eval', code], {env: {...process.env, TZ: 'America/Los_Angeles'}, encoding: 'utf8'});
  const result = JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(result.status, 400);
  assert.match(result.error, /实际观察时间/);
});
