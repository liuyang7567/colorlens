import {AppError,check,text,uid,now,first,rows,query,json} from './common.mjs';
import {identifier,current} from './lab.mjs';

const projectStages = ['planning','active','paused','closed'];
const eventKinds = ['observation','weight','medication','imaging','epigenetic','deviation','endpoint','death','sudden_death','custom'];
const projectLimits = {title:200,objective:20000,plan:40000};

function jsonObject(value,label,maximum=20000){
  check(value && typeof value==='object' && !Array.isArray(value),`${label}格式错误。`);
  const serialized=JSON.stringify(value);
  check(typeof serialized==='string' && serialized.length<=maximum && !serialized.includes('\0'),`${label}格式错误或超出 ${maximum} 字。`);
  return serialized;
}

function tags(value){
  check(Array.isArray(value??[]),'标签格式错误。');
  check(value.length<=20,'标签最多 20 个。');
  return [...new Set(value.map(item=>text(item,40,'标签',true).trim()).filter(Boolean))];
}

function cleanProject(input={}){
  const result={
    title:text(input.title??'',projectLimits.title,'课题标题',true).trim(),
    objective:text(input.objective??'',projectLimits.objective,'课题目标'),
    plan:text(input.plan??'',projectLimits.plan,'研究方案'),
    stage:input.stage||'planning',
    tags:tags(input.tags??[])
  };
  check(projectStages.includes(result.stage),'课题阶段无效。');
  return result;
}

function optionalSample(value){
  if(value===undefined||value===null||value==='')return '';
  return text(value,100,'sample_id').trim();
}

function cleanIndividual(input={}){
  return {
    label:text(input.label??'',120,'个体标识',true).trim(),
    species:text(input.species??'',100,'物种'),
    group_name:text(input.group_name??'',120,'分组'),
    sample_id:optionalSample(input.sample_id),
    metadata:jsonObject(input.metadata??{},'个体元数据',12000)
  };
}

function eventTime(value,label){
  if(value===undefined||value===null||value==='')return '';
  const result=text(value,40,label,true).trim();
  check(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(result)&&Number.isFinite(Date.parse(result)),`${label}无效。`);
  return result;
}

function cleanEvent(input={}){
  const result={
    kind:input.kind||'observation',
    planned_at:eventTime(input.planned_at,'计划时间'),
    actual_at:eventTime(input.actual_at,'实际时间'),
    sample_id:optionalSample(input.sample_id),
    data:jsonObject(input.data??{},'事件数据',16000)
  };
  check(eventKinds.includes(result.kind),'个体事件类型无效。');
  if(['death','sudden_death'].includes(result.kind))check(result.actual_at,'死亡类事件需要实际时间。');
  return result;
}

function cleanReason(value, fallback){
  return text(value??fallback,1000,'修订原因',true).trim();
}

function projectView(row){
  return {id:row.id,title:row.title,objective:row.objective,plan:row.plan,stage:row.stage,tags:JSON.parse(row.tags),revision:row.revision,deleted:Boolean(row.deleted),created_at:row.created_at,updated_at:row.updated_at};
}
function individualView(row){
  return {id:row.id,project_id:row.project_id,label:row.label,species:row.species,group_name:row.group_name,sample_id:row.sample_id||'',metadata:JSON.parse(row.metadata),revision:row.revision,deleted:Boolean(row.deleted),created_at:row.created_at,updated_at:row.updated_at};
}
function eventView(row){
  return {id:row.id,project_id:row.project_id,individual_id:row.individual_id,sample_id:row.sample_id||'',kind:row.kind,planned_at:row.planned_at,actual_at:row.actual_at,recorded_at:row.recorded_at,data:JSON.parse(row.data),revision:row.revision,deleted:Boolean(row.deleted),created_at:row.created_at,updated_at:row.updated_at};
}

function projectSnapshot(project){
  return JSON.stringify({id:project.id,title:project.title,objective:project.objective,plan:project.plan,stage:project.stage,tags:JSON.parse(project.tags),revision:project.revision,deleted:Boolean(project.deleted),created_at:project.created_at,updated_at:project.updated_at});
}
function individualSnapshot(individual){return JSON.stringify(individualView(individual));}
function eventSnapshot(event){return JSON.stringify(eventView(event));}
function reviewSnapshot(review){return JSON.stringify({id:review.id,project_id:review.project_id,entry_id:review.entry_id,selection:JSON.parse(review.selection),preview:JSON.parse(review.preview),revision:review.revision,created_at:review.created_at,updated_at:review.updated_at});}

function guard(env){return [query(env,'INSERT INTO mutation_guard SELECT changes()'),query(env,'DELETE FROM mutation_guard')];}

async function projectRow(env,user,id){
  const row=await first(env,'SELECT * FROM research_projects WHERE id=? AND owner=?',identifier(id),user.id);
  check(row,'课题不存在或无权访问。',404);return row;
}
async function individualRow(env,user,id){
  const row=await first(env,'SELECT * FROM research_individuals WHERE id=? AND owner=?',identifier(id),user.id);
  check(row,'个体不存在或无权访问。',404);return row;
}
async function eventRow(env,user,id){
  const row=await first(env,'SELECT * FROM research_events WHERE id=? AND owner=?',identifier(id),user.id);
  check(row,'个体事件不存在或无权访问。',404);return row;
}
async function reviewRow(env,user,id){
  const row=await first(env,'SELECT * FROM research_reviews WHERE id=? AND owner=?',identifier(id),user.id);
  check(row,'复盘记录不存在或无权访问。',404);return row;
}
async function ensureProjectRevision(env,user,projectId,revision){
  const project=await projectRow(env,user,projectId);
  if(revision!==undefined)current(project,revision);
  check(!project.deleted,'课题已归档，不能继续写入。',409);
  return project;
}

async function linkedEntries(env,user,projectId){
  return (await rows(env,`SELECT l.entry_id,l.created_at,e.doc,e.revision,e.updated_at
    FROM research_project_entry_links l JOIN entries e ON e.id=l.entry_id
    WHERE l.owner=? AND l.project_id=? ORDER BY l.created_at DESC`,user.id,projectId)).map(row=>{
      const data=JSON.parse(row.doc);
      return {entry_id:row.entry_id,revision:row.revision,title:data.title||'未命名实验',date:data.date||'',kind:data.kind||'general',status:data.status||'draft',deleted:Boolean(data.deleted),updated_at:row.updated_at,linked_at:row.created_at};
    });
}
async function projectVersions(env,user,projectId){
  return (await rows(env,'SELECT revision,snapshot,reason,created_at FROM research_project_versions WHERE owner=? AND project_id=? ORDER BY revision DESC LIMIT 100',user.id,projectId)).map(row=>({...row,snapshot:JSON.parse(row.snapshot)}));
}

async function projectDetail(env,user,id){
  const project=await projectRow(env,user,id);
  const individuals=(await rows(env,'SELECT * FROM research_individuals WHERE owner=? AND project_id=? ORDER BY deleted,updated_at DESC',user.id,project.id)).map(individualView);
  const events=(await rows(env,'SELECT * FROM research_events WHERE owner=? AND project_id=? ORDER BY deleted,COALESCE(actual_at,planned_at) DESC,created_at DESC',user.id,project.id)).map(eventView);
  const reviews=(await rows(env,'SELECT id,entry_id,revision,created_at,updated_at FROM research_reviews WHERE owner=? AND project_id=? ORDER BY updated_at DESC',user.id,project.id));
  return {project:projectView(project),versions:await projectVersions(env,user,project.id),entries:await linkedEntries(env,user,project.id),individuals,events,reviews};
}

async function overview(env,user){
  const projects=(await rows(env,'SELECT * FROM research_projects WHERE owner=? ORDER BY deleted,updated_at DESC',user.id)).map(projectView);
  const entries=(await rows(env,'SELECT id,doc,revision,updated_at FROM entries WHERE owner=? ORDER BY updated_at DESC LIMIT 200',user.id)).map(row=>{
    const data=JSON.parse(row.doc);
    return {entry_id:row.id,revision:row.revision,title:data.title||'未命名实验',date:data.date||'',kind:data.kind||'general',status:data.status||'draft',deleted:Boolean(data.deleted),updated_at:row.updated_at};
  });
  return json({workspace:'本机隔离',owner_id:user.id,projects,entries,event_kinds:eventKinds,stages:projectStages,notice:'P01/P02/P06 仅保存在本机工作区，不是多人共享服务。'});
}

async function createProject(env,user,input){
  const data=cleanProject(input),created=now(),project={id:uid(),owner:user.id,...data,tags:JSON.stringify(data.tags),revision:1,deleted:0,created_at:created,updated_at:created};
  await env.DB.batch([
    query(env,'INSERT INTO research_projects VALUES(?,?,?,?,?,?,?,?,?,?,?)',project.id,project.owner,project.title,project.objective,project.plan,project.stage,project.tags,project.revision,project.deleted,project.created_at,project.updated_at),
    query(env,'INSERT INTO research_project_versions VALUES(?,?,?,?,?,?)',project.id,user.id,1,projectSnapshot(project),'创建本机私有课题',created)
  ]);
  return json(await projectDetail(env,user,project.id));
}

async function saveProject(env,user,input){
  const previous=await projectRow(env,user,input.id);current(previous,input.revision);check(!previous.deleted,'课题已归档，不能编辑。',409);
  const data=cleanProject({title:input.title??previous.title,objective:input.objective??previous.objective,plan:input.plan??previous.plan,stage:input.stage??previous.stage,tags:input.tags??JSON.parse(previous.tags)});
  const project={...previous,...data,tags:JSON.stringify(data.tags),revision:previous.revision+1,updated_at:now()};
  await env.DB.batch([
    query(env,'UPDATE research_projects SET title=?,objective=?,plan=?,stage=?,tags=?,revision=?,updated_at=? WHERE id=? AND owner=? AND revision=?',project.title,project.objective,project.plan,project.stage,project.tags,project.revision,project.updated_at,project.id,user.id,previous.revision),
    ...guard(env),
    query(env,'INSERT INTO research_project_versions VALUES(?,?,?,?,?,?)',project.id,user.id,project.revision,projectSnapshot(project),cleanReason(input.reason,'保存课题资料'),project.updated_at)
  ]);
  return json(await projectDetail(env,user,project.id));
}

async function linkEntry(env,user,input){
  const project=await ensureProjectRevision(env,user,input.project_id,input.revision);
  const entryId=identifier(input.entry_id);
  const entry=await first(env,'SELECT id FROM entries WHERE id=? AND owner=?',entryId,user.id);check(entry,'实验记录不存在或不属于本机工作区。',404);
  const existing=await first(env,'SELECT 1 AS present FROM research_project_entry_links WHERE project_id=? AND entry_id=?',project.id,entryId);
  const action=input.action||'link';check(['link','unlink'].includes(action),'课题关联操作无效。');
  if(action==='link'&&existing)return json(await projectDetail(env,user,project.id));
  if(action==='unlink'&&!existing)return json(await projectDetail(env,user,project.id));
  const next={...project,revision:project.revision+1,updated_at:now()};
  const statements=[query(env,'UPDATE research_projects SET revision=?,updated_at=? WHERE id=? AND owner=? AND revision=?',next.revision,next.updated_at,project.id,user.id,project.revision),...guard(env)];
  if(action==='link')statements.push(query(env,'INSERT INTO research_project_entry_links VALUES(?,?,?,?)',project.id,entryId,user.id,next.updated_at));
  else statements.push(query(env,'DELETE FROM research_project_entry_links WHERE project_id=? AND entry_id=? AND owner=?',project.id,entryId,user.id));
  statements.push(query(env,'INSERT INTO research_project_versions VALUES(?,?,?,?,?,?)',project.id,user.id,next.revision,projectSnapshot(next),action==='link'?'关联现有实验记录':'解除实验记录关联',next.updated_at));
  await env.DB.batch(statements);return json(await projectDetail(env,user,project.id));
}

async function createIndividual(env,user,input){
  const project=await ensureProjectRevision(env,user,input.project_id,input.project_revision);
  const data=cleanIndividual(input),created=now(),individual={id:uid(),owner:user.id,project_id:project.id,...data,metadata:data.metadata,revision:1,deleted:0,created_at:created,updated_at:created};
  await env.DB.batch([
    query(env,'INSERT INTO research_individuals VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',individual.id,individual.owner,individual.project_id,individual.label,individual.species,individual.group_name,individual.sample_id,individual.metadata,1,0,created,created),
    query(env,'INSERT INTO research_individual_versions VALUES(?,?,?,?,?,?)',individual.id,user.id,1,individualSnapshot(individual),'创建个体档案',created)
  ]);
  return json(await projectDetail(env,user,project.id));
}

async function saveIndividual(env,user,input){
  const previous=await individualRow(env,user,input.id);current(previous,input.revision);check(!previous.deleted,'个体档案已归档，不能编辑。',409);
  const project=await ensureProjectRevision(env,user,previous.project_id,input.project_revision);
  const data=cleanIndividual({label:input.label??previous.label,species:input.species??previous.species,group_name:input.group_name??previous.group_name,sample_id:input.sample_id??previous.sample_id,metadata:input.metadata??JSON.parse(previous.metadata)});
  const individual={...previous,...data,metadata:data.metadata,revision:previous.revision+1,updated_at:now()};
  await env.DB.batch([
    query(env,'UPDATE research_individuals SET label=?,species=?,group_name=?,sample_id=?,metadata=?,revision=?,updated_at=? WHERE id=? AND owner=? AND revision=?',individual.label,individual.species,individual.group_name,individual.sample_id,individual.metadata,individual.revision,individual.updated_at,individual.id,user.id,previous.revision),
    ...guard(env),
    query(env,'INSERT INTO research_individual_versions VALUES(?,?,?,?,?,?)',individual.id,user.id,individual.revision,individualSnapshot(individual),cleanReason(input.reason,'保存个体档案'),individual.updated_at)
  ]);
  return json({project:projectView(project),individual:individualView(individual),detail:await projectDetail(env,user,project.id)});
}

async function createEvent(env,user,input){
  const project=await ensureProjectRevision(env,user,input.project_id,input.project_revision);
  const individual=await individualRow(env,user,input.individual_id);check(individual.project_id===project.id,'个体不属于当前课题。',409);check(!individual.deleted,'个体档案已归档，不能新增事件。',409);
  const data=cleanEvent(input),created=now(),event={id:uid(),owner:user.id,project_id:project.id,individual_id:individual.id,sample_id:data.sample_id,kind:data.kind,planned_at:data.planned_at,actual_at:data.actual_at,recorded_at:eventTime(input.recorded_at,'补录时间')||created,data:data.data,revision:1,deleted:0,created_at:created,updated_at:created};
  await env.DB.batch([
    query(env,'INSERT INTO research_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',event.id,event.owner,event.project_id,event.individual_id,event.sample_id,event.kind,event.planned_at,event.actual_at,event.recorded_at,event.data,1,0,created,created),
    query(env,'INSERT INTO research_event_versions VALUES(?,?,?,?,?,?)',event.id,user.id,1,eventSnapshot(event),'创建个体事件',created)
  ]);
  return json(await projectDetail(env,user,project.id));
}

async function saveEvent(env,user,input){
  const previous=await eventRow(env,user,input.id);current(previous,input.revision);check(!previous.deleted,'个体事件已归档，不能编辑。',409);
  const project=await ensureProjectRevision(env,user,previous.project_id,input.project_revision);
  const individual=await individualRow(env,user,previous.individual_id);check(!individual.deleted,'个体档案已归档，不能编辑事件。',409);
  const data=cleanEvent({kind:input.kind??previous.kind,planned_at:input.planned_at??previous.planned_at,actual_at:input.actual_at??previous.actual_at,sample_id:input.sample_id??previous.sample_id,data:input.data??JSON.parse(previous.data)});
  const event={...previous,...data,recorded_at:eventTime(input.recorded_at,'补录时间')||previous.recorded_at,data:data.data,revision:previous.revision+1,updated_at:now()};
  await env.DB.batch([
    query(env,'UPDATE research_events SET sample_id=?,kind=?,planned_at=?,actual_at=?,recorded_at=?,data=?,revision=?,updated_at=? WHERE id=? AND owner=? AND revision=?',event.sample_id,event.kind,event.planned_at,event.actual_at,event.recorded_at,event.data,event.revision,event.updated_at,event.id,user.id,previous.revision),
    ...guard(env),
    query(env,'INSERT INTO research_event_versions VALUES(?,?,?,?,?,?)',event.id,user.id,event.revision,eventSnapshot(event),cleanReason(input.reason,'保存个体事件'),event.updated_at)
  ]);
  return json({project:projectView(project),event:eventView(event),detail:await projectDetail(env,user,project.id)});
}

function idList(value,label,maximum=100){
  check(Array.isArray(value??[]),`${label}格式错误。`);check(value.length<=maximum,`${label}过多。`);
  return [...new Set(value.map(item=>identifier(item)))];
}

async function selectedRows(env,user,project,selection){
  const entryIds=idList(selection.entry_ids,'实验记录',100),individualIds=idList(selection.individual_ids,'个体',100),eventIds=idList(selection.event_ids,'个体事件',300);
  if(entryIds.length){
    const placeholders=entryIds.map(()=>'?').join(',');
    const linked=await rows(env,`SELECT entry_id FROM research_project_entry_links WHERE owner=? AND project_id=? AND entry_id IN (${placeholders})`,user.id,project.id,...entryIds);
    check(linked.length===entryIds.length,'只能选择已显式关联到当前课题的实验记录。',409);
  }
  const individuals=individualIds.length?await rows(env,`SELECT * FROM research_individuals WHERE owner=? AND project_id=? AND id IN (${individualIds.map(()=>'?').join(',')})`,user.id,project.id,...individualIds):[];
  check(individuals.length===individualIds.length,'所选个体不属于当前课题。',409);
  const events=eventIds.length?await rows(env,`SELECT * FROM research_events WHERE owner=? AND project_id=? AND id IN (${eventIds.map(()=>'?').join(',')})`,user.id,project.id,...eventIds):[];
  check(events.length===eventIds.length,'所选事件不属于当前课题。',409);
  const entryRows=entryIds.length?await rows(env,`SELECT id,doc,revision,updated_at FROM entries WHERE owner=? AND id IN (${entryIds.map(()=>'?').join(',')})`,user.id,...entryIds):[];
  check(entryRows.length===entryIds.length,'所选实验记录不存在。',404);
  return {entryIds,individualIds,eventIds,entries:entryRows,individuals,events};
}

function safeScalar(value){
  if(typeof value==='number'&&Number.isFinite(value))return value;
  if(typeof value==='boolean')return value;
  if(typeof value==='string'&&/^[A-Za-z0-9_%./+\-μµ°]{1,24}$/.test(value))return value;
  return undefined;
}
function safeEventData(kind,value){
  let data;try{data=JSON.parse(value);}catch{return {redacted:true,fields:[]};}
  const allowed=kind==='weight'?['value','unit','timepoint']:kind==='deviation'?['severity','direction']:kind==='endpoint'?['status','value','unit']:['value','unit','timepoint','severity','status'];
  const safe={};for(const key of allowed){const item=safeScalar(data[key]);if(item!==undefined)safe[key]=item;}
  return {redacted:true,fields:Object.keys(data),safe};
}
function entrySummary(row){
  const data=JSON.parse(row.doc);
  return {entry_id:row.id,revision:row.revision,date:data.date||'',kind:data.kind||'general',status:data.status||'draft',deleted:Boolean(data.deleted),has_original_text:Boolean((data.body||'').trim()),attachments_included:false,original_text_included:false};
}
function buildPreview(project,selected,generated){
  return {
    schema:'colorlens-project-review-1',mode:'offline-local',generated_at:generated,uploadable:false,model_used:null,claims_scientific_conclusion:false,
    project:{project_id:project.id,revision:project.revision,stage:project.stage,title_available:Boolean(project.title),objective_available:Boolean(project.objective),plan_available:Boolean(project.plan),tag_count:JSON.parse(project.tags).length},
    experiments:selected.entries.map(entrySummary),
    individuals:selected.individuals.map(item=>({individual_id:item.id,revision:item.revision,event_count:selected.events.filter(event=>event.individual_id===item.id).length,sample_linked:Boolean(item.sample_id),identity_included:false})),
    events:selected.events.map(event=>({event_id:event.id,revision:event.revision,individual_id:event.individual_id,kind:event.kind,planned_at:event.planned_at,actual_at:event.actual_at,recorded_at:event.recorded_at,sample_linked:Boolean(event.sample_id),data:safeEventData(event.kind,event.data)})),
    omissions:['图片','原始正文','姓名','批号','自定义组名','密钥','外部模型调用'],
    notice:'这是本机离线整理的结构化预览，不是 AI 结论，也没有上传或调用真实外部模型。'
  };
}
async function reviewPreview(env,user,input,save=false){
  const project=await ensureProjectRevision(env,user,input.project_id,input.project_revision);
  const selection={entry_ids:idList(input.entry_ids??[],'实验记录',100),individual_ids:idList(input.individual_ids??[],'个体',100),event_ids:idList(input.event_ids??[],'个体事件',300)};
  const selected=await selectedRows(env,user,project,selection),preview=buildPreview(project,selected,now());
  return {project,selection,preview};
}
async function saveReview(env,user,input){
  const prepared=await reviewPreview(env,user,input,true),created=now();
  if(input.id){
    const previous=await reviewRow(env,user,input.id);current(previous,input.revision);check(previous.project_id===prepared.project.id,'复盘记录不属于当前课题。',409);
    const review={...previous,selection:JSON.stringify(prepared.selection),preview:JSON.stringify(prepared.preview),revision:previous.revision+1,updated_at:created};
    await env.DB.batch([
      query(env,'UPDATE research_reviews SET entry_id=?,selection=?,preview=?,revision=?,updated_at=? WHERE id=? AND owner=? AND revision=?',prepared.selection.entry_ids[0]||null,review.selection,review.preview,review.revision,review.updated_at,review.id,user.id,previous.revision),
      ...guard(env),
      query(env,'INSERT INTO research_review_versions VALUES(?,?,?,?,?)',review.id,user.id,review.revision,reviewSnapshot(review),review.updated_at)
    ]);
    return json({review:{id:review.id,project_id:review.project_id,entry_id:review.entry_id,selection:prepared.selection,preview:prepared.preview,revision:review.revision,created_at:review.created_at,updated_at:review.updated_at},versions:await reviewVersions(env,user,review.id)});
  }
  const review={id:uid(),owner:user.id,project_id:prepared.project.id,entry_id:prepared.selection.entry_ids[0]||null,selection:JSON.stringify(prepared.selection),preview:JSON.stringify(prepared.preview),revision:1,created_at:created,updated_at:created};
  await env.DB.batch([
    query(env,'INSERT INTO research_reviews VALUES(?,?,?,?,?,?,?,?,?)',review.id,review.owner,review.project_id,review.entry_id,review.selection,review.preview,1,created,created),
    query(env,'INSERT INTO research_review_versions VALUES(?,?,?,?,?)',review.id,user.id,1,reviewSnapshot(review),created)
  ]);
  return json({review:{id:review.id,project_id:review.project_id,entry_id:review.entry_id,selection:prepared.selection,preview:prepared.preview,revision:1,created_at:created,updated_at:created},versions:await reviewVersions(env,user,review.id)});
}
async function reviewVersions(env,user,id){
  return (await rows(env,'SELECT revision,snapshot,created_at FROM research_review_versions WHERE owner=? AND review_id=? ORDER BY revision DESC LIMIT 100',user.id,id)).map(row=>({...row,snapshot:JSON.parse(row.snapshot)}));
}
async function reviewDetail(env,user,id){
  const review=await reviewRow(env,user,id);return {review:{id:review.id,project_id:review.project_id,entry_id:review.entry_id,selection:JSON.parse(review.selection),preview:JSON.parse(review.preview),revision:review.revision,created_at:review.created_at,updated_at:review.updated_at},versions:await reviewVersions(env,user,id)};
}

export async function projectWorkbenchRoute(env,user,path,payload,url){
  const input=payload??{};
  if(path==='/api/project-workbench'||path==='/api/project-workbench/overview')return overview(env,user);
  if(path==='/api/project-workbench/project/detail')return json(await projectDetail(env,user,input.id));
  if(path==='/api/project-workbench/project/create')return createProject(env,user,input);
  if(path==='/api/project-workbench/project/save')return saveProject(env,user,input);
  if(path==='/api/project-workbench/project/link-entry')return linkEntry(env,user,input);
  if(path==='/api/project-workbench/individual/create')return createIndividual(env,user,input);
  if(path==='/api/project-workbench/individual/save')return saveIndividual(env,user,input);
  if(path==='/api/project-workbench/event/create')return createEvent(env,user,input);
  if(path==='/api/project-workbench/event/save')return saveEvent(env,user,input);
  if(path==='/api/project-workbench/review/preview')return json(await reviewPreview(env,user,input));
  if(path==='/api/project-workbench/review/save')return saveReview(env,user,input);
  if(path==='/api/project-workbench/review/detail')return json(await reviewDetail(env,user,input.id));
  if(path==='/api/project-workbench/review/list'){
    const projectId=identifier(url.searchParams.get('project_id')||input.project_id);await projectRow(env,user,projectId);
    return json({reviews:await rows(env,'SELECT id,entry_id,revision,created_at,updated_at FROM research_reviews WHERE owner=? AND project_id=? ORDER BY updated_at DESC',user.id,projectId)});
  }
  throw new AppError(404,'课题工作台接口不存在。');
}

export {cleanProject,cleanIndividual,cleanEvent,buildPreview,safeEventData};
