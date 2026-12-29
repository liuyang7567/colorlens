import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Script} from 'node:vm';
import {openWorkspace} from '../shell/workspace.mjs';
import {localDatabase} from '../engine/scripts/local-db.mjs';
import {AppError,uid} from '../engine/src/common.mjs';
import {create as createEntry,notebookRoute} from '../engine/src/notebook.mjs';
import {projectWorkbenchRoute} from '../engine/src/project-workbench.mjs';

const time='2024-02-29T10:35:00+08:00';
const instant='2024-02-29T02:35:00.000Z';
const later='2024-03-01T09:00:00+08:00';
const batchRoute='observation/batch',correctRoute='observation/correct';
const rejected=(promise,status=409)=>assert.rejects(promise,error=>error instanceof AppError&&error.status===status);

async function fixture(t){
  const DB=localDatabase(':memory:'),env={DB},db=DB.raw;
  t.after(()=>DB.close());
  const owner={id:uid()},other={id:uid()};
  for(const user of [owner,other]){
    db.prepare('INSERT INTO users(id,username,password,created_at) VALUES(?,?,?,?)').run(user.id,'虚构用户'+user.id,'',instant);
  }
  const api=async(path,input={},user=owner)=>{
    const response=await projectWorkbenchRoute(env,user,'/api/project-workbench/'+path,input);
    return response.json();
  };
  const makeEntry=(title,user=owner)=>createEntry(env,user,{title,date:'2024-02-29',kind:'research',body:'虚构正文'});
  const entry=await makeEntry('虚构实验甲');
  const {project:initial}=await api('project/create',{title:'虚构课题',stage:'active'});
  const link=(record,project,action='link')=>api('project/link-entry',{
    project_id:project.id,revision:project.revision,entry_id:record.id,action
  });
  const {project}=await link(entry,initial);
  const detail=()=>api('project/detail',{id:project.id});
  const newIndividual=async(label,subject=project)=>{
    const result=await api('individual/create',{project_id:subject.id,project_revision:subject.revision,label,sample_id:'虚构样本'+label});
    return result.individuals.find(row=>row.label===label);
  };
  const a=await newIndividual('甲'),b=await newIndividual('乙'),c=await newIndividual('丙');
  const item=(person,status='normal',note='',description='')=>({
    individual_id:person.id,individual_revision:person.revision,status,description,note
  });
  const context={project_id:project.id,project_revision:project.revision,entry_id:entry.id,entry_revision:entry.revision};
  const batch=(items=[item(a),item(b)],overrides={})=>({
    ...context,batch_id:uid(),actual_at:time,items,...overrides
  });
  const correct=(event,row,overrides={})=>({
    ...context,id:event.id,revision:event.revision,actual_at:event.actual_at,item:row,reason:'更正虚构记录',...overrides
  });
  const review={project_id:project.id,project_revision:project.revision,entry_ids:[entry.id]};
  const notebook=async(action,payload)=>{
    const path='/api/notebook/'+action;
    const response=await notebookRoute(env,owner,null,path,{id:entry.id,revision:entry.revision,...payload},new URL('colorlens://local'+path));
    return response.json();
  };
  const counts=()=>['research_events','research_event_versions','mutation_guard'].map(table=>
    db.prepare('SELECT count(*) AS n FROM '+table).get().n);
  return {DB,db,owner,other,api,entry,project,makeEntry,link,detail,newIndividual,a,b,c,item,batch,correct,review,notebook,counts};
}

test('同一批逐个保存三种结果、独立备注及实际时间，未选择的个体不写入',async t=>{
  const f=await fixture(t),{api,a,b,c,item,batch}=f;
  const skipped=await f.newIndividual('未勾选');
  const payload=batch([item(c,'unobserved','暂未查看'),item(a,'normal','甲的备注'),item(b,'abnormal','乙的备注','虚构异常')]);
  const result=await api(batchRoute,payload);
  assert.equal(result.batch_id,payload.batch_id);
  assert.deepEqual(result.events.map(event=>event.individual_id),[c.id,a.id,b.id]);
  assert.equal(new Set(result.events.map(event=>event.id)).size,3);
  const detail=await f.detail();
  assert.equal(detail.events.some(event=>event.individual_id===skipped.id),false);
  assert.deepEqual(f.counts(),[3,3,0]);
  for(const [index,row] of payload.items.entries()){
    const event=detail.events.find(event=>event.individual_id===row.individual_id);
    assert.deepEqual(event,result.events[index]);
    assert.equal(event.kind,'observation');
    assert.equal(event.project_id,f.project.id);
    assert.equal(event.sample_id,[c,a,b][index].sample_id);
    assert.equal(event.actual_at,instant);
    assert.equal(event.recorded_at,event.created_at);
    assert.notEqual(event.recorded_at,instant);
    assert.equal(event.revision,1);
    assert.deepEqual(event.data,{
      source:'batch-observation',batch_id:payload.batch_id,entry_id:f.entry.id,entry_revision:f.entry.revision,
      project_revision:f.project.revision,individual_revision:row.individual_revision,
      status:row.status,description:row.description,note:row.note
    });
    const snapshot=f.db.prepare('SELECT snapshot FROM research_event_versions WHERE event_id=? AND revision=1').get(event.id);
    assert.deepEqual(JSON.parse(snapshot.snapshot),event);
  }
  const selection={...f.review,event_ids:result.events.map(event=>event.id)};
  const saved=await api('review/save',{...selection,sources:(await api('review/preview',selection)).sources});
  assert.equal(saved.review.preview.events.find(event=>event.individual_id===c.id).data.safe.status,'unobserved');
  assert.doesNotMatch(JSON.stringify(saved.review.preview),/虚构异常|乙的备注|虚构正文/);
});

test('缺少实际时分、日期溢出、未来时间、未选、重选、异常缺说明及伪造结果全部拒绝',async t=>{
  const f=await fixture(t),{api,batch,item,a,b}=f;
  for(const actual_at of [undefined,'','2024-02-29','2023-02-29T10:35','2024-02-29T24:00','无效时间','2999-01-01T00:00Z']){
    await rejected(api(batchRoute,batch(undefined,{actual_at})),400);
  }
  for(const items of [[],null,{},[null],[item(a),item(a,'unobserved')],[item(a),item(b,'abnormal','备注不能代替说明',' \t\n')],
    [item(a),item(b,'abnormal')],[item(a),item(b,'abnormal','','\u200b')],[item(a),item(b,'')],[item(a),item(b,undefined,'字'.repeat(1001))],
    [item(a),item(b,'unobserved','','冲突说明')],[item(a),item(b,'unknown')],[item(a),{...item(b),entry_id:uid()}],
    [item(a),{...item(b),status:undefined}],[item(a),{...item(b),note:{}}]]){
    await rejected(api(batchRoute,batch(items)),400);
    assert.deepEqual(f.counts(),[0,0,0]);
  }
  await rejected(api(batchRoute,batch(undefined,{batch_id:undefined})),404);
  assert.deepEqual(f.counts(),[0,0,0]);
});

test('拒绝未关联实验、同名跨课题个体、越权用户及不完整或变更的版本',async t=>{
  const f=await fixture(t),{api,item,batch,a,b}=f;
  const otherEntry=await f.makeEntry(f.entry.data.title);
  const {project:other}=await f.link(otherEntry,(await api('project/create',{title:f.project.title})).project);
  const outsider=await f.newIndividual(b.label,other);
  await rejected(api(batchRoute,batch([item(a),item(outsider)])));
  await rejected(api(batchRoute,batch(undefined,{entry_id:otherEntry.id})));
  await rejected(api(batchRoute,batch(),f.other));
  for(const key of ['project_revision','entry_revision']){
    for(const value of [undefined,'1',0,99])await rejected(api(batchRoute,batch(undefined,{[key]:value})));
  }
  for(const value of [undefined,'1',0,99]){
    await rejected(api(batchRoute,batch([item(a),{...item(b),individual_revision:value}])));
  }
  const updated=await api('individual/save',{project_revision:f.project.revision,id:b.id,revision:b.revision,label:'已更名'});
  await rejected(api(batchRoute,batch()));
  assert.deepEqual(f.counts(),[0,0,0]);
  assert.equal((await api(batchRoute,batch([item(a),item(updated.individual)]))).events[1].data.individual_revision,2);
  assert.equal((await api('project/detail',{id:other.id})).events.length,0);
});

test('重复请求、换批号重试、时区等价和部分重叠均不增加事件，其他时间可正常记录',async t=>{
  const f=await fixture(t),{api,batch,item,b,c}=f;
  const payload=batch();
  await api(batchRoute,payload);
  await rejected(api(batchRoute,payload));
  await rejected(api(batchRoute,{...payload,actual_at:later,items:[item(c)]}));
  await rejected(api(batchRoute,batch([item(c),item(b,'unobserved')],{actual_at:instant})));
  assert.deepEqual(f.counts(),[2,2,0]);
  await api(batchRoute,batch([item(b)],{actual_at:later}));
  await api(batchRoute,batch([item(c)]));
  assert.deepEqual(f.counts(),[4,4,0]);
});

test('更正只更新指定事件并保留首次记录、版本快照、批次及其余个体',async t=>{
  const f=await fixture(t),{api,batch,item,a,correct}=f;
  const payload=batch([item(a,'abnormal','初始备注','原说明'),item(f.b)]);
  const [first,untouched]=(await api(batchRoute,payload)).events;
  const change=correct(first,item(a,'unobserved','更正后'),{actual_at:later});
  const [saved]=(await api(correctRoute,change)).events;
  assert.equal(saved.id,first.id);
  assert.equal(saved.revision,2);
  assert.equal(saved.recorded_at,first.recorded_at);
  assert.equal(saved.created_at,first.created_at);
  assert.equal(saved.data.batch_id,payload.batch_id);
  assert.equal(saved.data.status,'unobserved');
  assert.equal(saved.data.note,'更正后');
  assert.equal(saved.data.description,'');
  assert.equal(saved.actual_at,new Date(later).toISOString());
  assert.deepEqual((await f.detail()).events.find(event=>event.id===untouched.id),untouched);
  const history=f.db.prepare('SELECT snapshot,reason FROM research_event_versions WHERE event_id=? ORDER BY revision').all(first.id);
  assert.deepEqual(history.map(row=>JSON.parse(row.snapshot)),[first,saved]);
  assert.equal(history[1].reason,change.reason);
  await rejected(api(correctRoute,change));
  await rejected(api(correctRoute,{...change,revision:saved.revision}));
  await rejected(api(batchRoute,{...payload,items:[item(a)]}));
  assert.deepEqual(f.counts(),[2,3,0]);
});

test('更正不能替换课题、实验、个体、批次或覆盖既有时间，通用事件入口不能伪造和篡改',async t=>{
  const f=await fixture(t),{api,item,a,b,correct}=f;
  const {project}=await f.link(await f.makeEntry('虚构实验乙'),f.project);
  const otherEntry=(await f.detail()).entries.find(row=>row.entry_id!==f.entry.id);
  const versions={project_revision:project.revision};
  const [one]=(await api(batchRoute,f.batch([item(a)],versions))).events;
  await api(batchRoute,f.batch([item(a)],{...versions,actual_at:later}));
  const change=correct(one,item(a,'unobserved'),versions);
  for(const patch of [{project_id:uid()},{entry_id:otherEntry.entry_id},{item:item(b,'unobserved')},
    {item:{...change.item,individual_revision:2}},{entry_revision:5},{actual_at:later}]){
    await rejected(api(correctRoute,{...change,...patch}));
  }
  await rejected(api(correctRoute,{...change,batch_id:uid()}),400);
  await rejected(api(correctRoute,{...change,item:item(a,'abnormal')}),400);
  await rejected(api('event/save',{...versions,id:one.id,revision:1,kind:'custom',data:{}}));
  const generic={...versions,project_id:project.id,individual_id:a.id,kind:'observation',actual_at:time};
  await rejected(api('event/create',{...generic,data:one.data}));
  await rejected(api('event/create',{...generic,data:{...one.data,source:undefined}}));
  const regular=(await api('event/create',{...generic,data:{note:'普通观察'}})).events.find(row=>row.data.note==='普通观察');
  await rejected(api(correctRoute,{...change,id:regular.id}));
  await rejected(api('event/save',{...versions,id:regular.id,revision:1,data:one.data}));
  const edited=await api('event/save',{...versions,id:regular.id,revision:1,data:{note:'原有编辑路径'}});
  assert.equal(edited.event.revision,2);
  assert.deepEqual((await f.detail()).events.find(row=>row.id===one.id),one);
});

test('第二个版本写入出错时回滚事件、快照、用量与提交标识，修复后可重试',async t=>{
  const f=await fixture(t),{db,api,counts}=f;
  const before=db.prepare('SELECT count(*) AS n, sum(size) AS bytes FROM document_usage').get();
  db.exec(`CREATE TEMP TRIGGER fail_second BEFORE INSERT ON research_event_versions
    WHEN (SELECT count(*) FROM research_event_versions)=1
    BEGIN SELECT RAISE(ABORT,'synthetic second snapshot failure'); END`);
  const request=f.batch();
  await assert.rejects(api(batchRoute,request),/synthetic second snapshot failure/);
  assert.deepEqual(counts(),[0,0,0]);
  assert.deepEqual(db.prepare('SELECT count(*) AS n, sum(size) AS bytes FROM document_usage').get(),before);
  db.exec('DROP TRIGGER fail_second');
  await api(batchRoute,request);
  assert.deepEqual(counts(),[2,2,0]);
});

test('预检之后个体变更、实验入回收站或解除关联时，事务内复核阻断整批',async t=>{
  const f=await fixture(t),{DB,api}=f;
  const commit=DB.batch.bind(DB);
  for(const [sql,id] of [
    ['UPDATE research_individuals SET revision=revision+1 WHERE id=?',f.b.id],
    ["UPDATE entries SET doc=json_set(doc,'$.deleted',1,'$.revision',revision+1),revision=revision+1 WHERE id=?",f.entry.id],
    ['UPDATE research_projects SET revision=revision+1 WHERE id=?',f.project.id],
    ['DELETE FROM research_project_entry_links WHERE entry_id=?',f.entry.id]
  ]){
    DB.batch=async statements=>{
      // Execute the competing change after validation, inside the same real SQLite transaction.
      return commit([DB.prepare(sql).bind(id),...statements]);
    };
    await assert.rejects(api(batchRoute,f.batch()),/value=1|mutation_guard/);
    assert.deepEqual(f.counts(),[0,0,0]);
  }
  DB.batch=commit;
  await api(batchRoute,f.batch());
  assert.deepEqual(f.counts(),[2,2,0]);
});

test('并发提交只有一个成功，另一批的非重复行也不落库',async t=>{
  const f=await fixture(t),{api,batch,item,a,b,c}=f;
  const attempts=await Promise.allSettled([
    api(batchRoute,batch([item(a),item(b)])),api(batchRoute,batch([item(c),item(b)]))
  ]);
  assert.equal(attempts.filter(row=>row.status==='fulfilled').length,1);
  assert.match(attempts.find(row=>row.status==='rejected').reason.message,/value=1|mutation_guard|已有观察/);
  assert.deepEqual(f.counts(),[2,2,0]);
  assert.equal(new Set((await f.detail()).events.map(row=>row.data.batch_id)).size,1);
});

test('概览、关联列表和脱敏复盘读取完整实验文档中的正文层及真实版本',async t=>{
  const f=await fixture(t);
  const next=await f.notebook('save',{data:{...f.entry.data,title:'更新后的虚构实验',status:'complete'}});
  const overview=await f.api('overview'),detail=await f.detail();
  for(const [row] of [overview.entries,detail.entries]){
    assert.equal(row.entry_id,next.id);
    assert.equal(row.title,next.data.title);
    assert.equal(row.date,next.data.date);
    assert.equal(row.kind,'research');
    assert.equal(row.status,'complete');
    assert.equal(row.revision,next.revision);
    assert.equal(row.deleted,false);
    assert.equal('body' in row,false);
  }
  await rejected(f.api(batchRoute,f.batch()));
  const summary=(await f.api('review/preview',f.review)).preview.experiments[0];
  assert.deepEqual(summary,{entry_id:next.id,revision:next.revision,date:next.data.date,kind:'research',status:'complete',
    deleted:false,has_original_text:true,title_available:true,attachments_included:false,original_text_included:false});
  assert.doesNotMatch(JSON.stringify(summary),/虚构/);
  await f.api(batchRoute,f.batch(undefined,{entry_revision:next.revision}));
});

test('回收站实验不可关联、录入、更正或复盘，已有关系仍可解除',async t=>{
  const f=await fixture(t),{api,entry,project}=f;
  const [event]=(await api(batchRoute,f.batch())).events;
  const deleted=await f.notebook('action',{action:'trash'});
  assert.equal((await api('overview')).entries.length,0);
  assert.equal((await f.detail()).entries[0].deleted,true);
  await rejected(f.link(entry,project));
  const version={entry_revision:deleted.revision};
  await rejected(api(batchRoute,f.batch(undefined,{...version,actual_at:later})));
  await rejected(api(correctRoute,f.correct(event,f.item(f.a,'unobserved'),version)));
  await rejected(api('review/preview',f.review));
  await rejected(api('review/save',{...f.review,entry_ids:[],event_ids:[event.id]}));
  const unlinked=await f.link(entry,project,'unlink');
  assert.deepEqual(unlinked.entries,[]);
  await f.notebook('action',{action:'recover',revision:deleted.revision});
  await rejected(api(batchRoute,f.batch(undefined,{project_revision:unlinked.project.revision,entry_revision:deleted.revision+1,actual_at:later})));
  assert.deepEqual(f.counts(),[2,2,0]);
});

test('跨所有者的错误关联不暴露实验名称，也不能用于观察、复盘或更正',async t=>{
  const f=await fixture(t),{api,db}=f;
  const foreign=await f.makeEntry('他人虚构实验',f.other);
  await rejected(f.link(foreign,f.project),404);
  db.prepare('INSERT INTO research_project_entry_links VALUES(?,?,?,?)').run(f.project.id,foreign.id,f.owner.id,instant);
  for(const result of [await api('overview'),await f.detail()]){
    assert.deepEqual(result.entries.map(row=>row.entry_id),[f.entry.id]);
  }
  await rejected(api(batchRoute,f.batch(undefined,{entry_id:foreign.id})));
  await rejected(api('review/preview',{...f.review,entry_ids:[foreign.id]}));
  const [event]=(await api(batchRoute,f.batch())).events;
  await rejected(api(correctRoute,f.correct(event,f.item(f.a,'unobserved')),f.other),404);
  assert.deepEqual(f.counts(),[2,2,0]);
});

test('已归档个体、课题和事件均不能继续写入',async t=>{
  const f=await fixture(t),{db,api}=f;
  const [event]=(await api(batchRoute,f.batch())).events;
  const change=f.correct(event,f.item(f.a,'unobserved'));
  for(const [table,id] of [['research_individuals',f.a.id],['research_projects',f.project.id],['research_events',event.id]]){
    const mark=db.prepare('UPDATE '+table+' SET deleted=? WHERE id=?');
    mark.run(1,id);
    if(table!=='research_events')await rejected(api(batchRoute,f.batch(undefined,{actual_at:later})));
    await rejected(api(correctRoute,change));
    mark.run(0,id);
  }
  assert.deepEqual(f.counts(),[2,2,0]);
});

test('更换复盘实验后回读与修订快照指向同一实验，提交前失去关联则回滚',async t=>{
  const f=await fixture(t);
  const other=await f.makeEntry('另一份虚构实验');
  const {project}=await f.link(other,f.project);
  const selection={...f.review,project_revision:project.revision};
  const request={...selection,sources:(await f.api('review/preview',selection)).sources};
  const {review}=await f.api('review/save',request);
  const next={...selection,entry_ids:[other.id]};
  const change={...next,id:review.id,revision:review.revision,sources:(await f.api('review/preview',next)).sources};
  const updated=await f.api('review/save',change);
  assert.equal(updated.review.entry_id,other.id);
  assert.equal(updated.versions[0].snapshot.entry_id,other.id);
  assert.equal(updated.versions[1].snapshot.entry_id,f.entry.id);
  const commit=f.DB.batch.bind(f.DB);
  f.DB.batch=statements=>commit([f.DB.prepare('DELETE FROM research_project_entry_links WHERE entry_id=?').bind(f.entry.id),...statements]);
  await assert.rejects(f.api('review/save',{...request,id:review.id,revision:updated.review.revision}),/value=1|mutation_guard/);
  const result=await f.api('review/detail',{id:review.id});
  assert.deepEqual(result.review,updated.review);
  assert.equal(result.versions.length,2);
});

test('两个已关联实验可分别记录同一时刻，已解除关联的观察不能改挂或继续复盘',async t=>{
  const f=await fixture(t),{api,batch,item,a}=f;
  const second=await f.makeEntry(f.entry.data.title);
  const {project}=await f.link(second,f.project);
  const context={project_revision:project.revision};
  const [old]=(await api(batchRoute,batch([item(a)],context))).events;
  const [other]=(await api(batchRoute,batch([item(a,'unobserved')],{...context,entry_id:second.id}))).events;
  const unlinked=await f.link(f.entry,project,'unlink');
  const current={project_revision:unlinked.project.revision};
  const correction=f.correct(old,item(a,'abnormal','','已核对'),current);
  await rejected(api(correctRoute,correction));
  await rejected(api(correctRoute,{...correction,entry_id:second.id}));
  await rejected(api('review/preview',{...current,project_id:project.id,event_ids:[old.id]}));
  const result=await api('review/preview',{...current,project_id:project.id,event_ids:[other.id]});
  assert.equal(result.preview.events[0].data.safe.status,'unobserved');
  assert.deepEqual(result.preview.experiments,[]);
  assert.deepEqual(f.counts(),[2,2,0]);
});

test('更正写入失败不能改动原记录，也不能留下半条历史',async t=>{
  const f=await fixture(t);
  const [event]=(await f.api(batchRoute,f.batch())).events;
  const request=f.correct(event,f.item(f.a,'abnormal','修订备注','说明'));
  f.db.exec(`CREATE TEMP TRIGGER fail_correction BEFORE INSERT ON research_event_versions
    WHEN NEW.revision=2 BEGIN SELECT RAISE(ABORT,'synthetic correction failure'); END`);
  await assert.rejects(f.api(correctRoute,request),/synthetic correction failure/);
  assert.deepEqual((await f.detail()).events.find(row=>row.id===event.id),event);
  assert.deepEqual(f.counts(),[2,2,0]);
});

test('本机工作区单次请求写入多条事件，重复提交返回冲突，刷新后可单独更正',async t=>{
  const workspace=openWorkspace(':memory:');
  t.after(()=>workspace.close());
  async function post(route,body,expected=200){
    const path=route.startsWith('/')?route:'/api/project-workbench/'+route;
    const request=new Request('colorlens://local'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const response=await workspace.handle(request);
    const result=await response.json();
    assert.equal(response.status,expected,path+' '+JSON.stringify(result));
    return result;
  }
  const entry=await post('/api/notebook/create',{data:{title:'桌面虚构实验',date:'2024-02-29'}});
  const created=await post('project/create',{title:'桌面虚构课题'});
  const {project}=await post('project/link-entry',{entry_id:entry.id,project_id:created.project.id,revision:created.project.revision});
  const scope={project_id:project.id,project_revision:project.revision};
  await post('individual/create',{...scope,label:'虚构个体甲'});
  const detail=await post('individual/create',{...scope,label:'虚构个体乙'});
  const context={...scope,entry_id:detail.entries[0].entry_id,entry_revision:detail.entries[0].revision,actual_at:instant};
  const items=detail.individuals.map((person,index)=>({
    individual_id:person.id,individual_revision:person.revision,status:index?'normal':'unobserved',note:person.label
  }));
  const payload={...context,items,batch_id:uid()};
  const result=await post(batchRoute,payload);
  assert.equal(result.events.length,2);
  const conflict=await post(batchRoute,payload,409);
  assert.match(conflict.error,/已提交/);
  const {events}=await post('project/detail',{id:project.id});
  assert.equal(events.length,2);
  const original=events.find(row=>row.individual_id===items[0].individual_id);
  const change={...context,id:original.id,revision:original.revision,item:{...items[0],status:'abnormal',description:'已补充虚构说明'}};
  const picked={...scope,entry_ids:[entry.id],individual_ids:[original.individual_id],event_ids:[original.id]};
  const {sources}=await post('review/preview',picked);
  assert.ok(sources);
  await post(correctRoute,change);
  await post('review/save',{...picked,sources},409);
  const next=await post('review/preview',picked);
  const {review}=await post('review/save',{...picked,sources:next.sources});
  assert.equal(review.preview.events[0].revision,2);
  assert.equal(review.preview.events[0].data.safe.status,'abnormal');
  await post(correctRoute,change,409);
  const latest=await post('project/detail',{id:project.id});
  assert.equal(latest.events.length,2);
  assert.equal(latest.events.find(row=>row.id===original.id).revision,2);
  assert.equal(latest.events.find(row=>row.id!==original.id).revision,1);
});

test('静态检查弹窗脚本语法、入口和样式作用域，不启动界面',()=>{
  const source=readFileSync(new URL('../engine/web/observations.js',import.meta.url),'utf8');
  const styles=readFileSync(new URL('../engine/web/observations.css',import.meta.url),'utf8');
  assert.doesNotThrow(()=>new Script(source,{filename:'observations.js'}));
  assert.match(source,/window\.ColorLensObservations\s*=\s*\{open\}/);
  assert.doesNotMatch(source,/\b[PW]\d{2}\b/);
  assert.match(styles,/dialog\.cl-observations\[open\]/);
  for(const selector of styles.matchAll(/(?:^|[{}])\s*([^{}]+?)\s*\{/g)){
    if(!selector[1].startsWith('@media'))assert.match(selector[1],/^(?:dialog)?\.cl-observations\b/);
  }
});
