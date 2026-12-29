import {AppError,check,text,uid,now,first,rows,query,json} from './common.mjs';
import {identifier,current} from './lab.mjs';

const projectStages = ['planning','active','paused','closed'];
const eventKinds = ['observation','weight','medication','imaging','epigenetic','deviation','endpoint','death','sudden_death','custom'];
const projectLimits = {title:200,objective:20000,plan:40000};
const observationSource='batch-observation';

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

function calendarDay(day){
  if(!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(day))return false;
  const parsed=new Date(day+'T00:00:00.000Z');
  return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===day;
}
function eventTime(value,label){
  if(value===undefined||value===null||value==='')return '';
  const result=text(value,40,label,true).trim();
  const match=/^((?!0000)\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})?)?$/.exec(result);
  check(match&&calendarDay(match[1]),`${label}无效。`);
  if(match[2]===undefined)return result;
  const hour=Number(match[2]),minute=Number(match[3]),second=Number(match[4]??0),millis=Number((match[5]??'').padEnd(3,'0')||0);
  check(hour<=23&&minute<=59&&second<=59,label+'无效。');
  const zone=match[6];
  if(zone){
    if(zone!=='Z'){
      const [offsetHour,offsetMinute]=zone.slice(1).split(':').map(Number);
      check(offsetHour<=14&&offsetMinute<=59&&(offsetHour<14||offsetMinute===0),label+'时区偏移无效。');
    }
    check(Number.isFinite(Date.parse(result)),label+'无效。');
    return result;
  }
  const [year,month,day]=match[1].split('-').map(Number);
  const local=new Date(year,month-1,day,hour,minute,second,millis);
  check(Number.isFinite(local.getTime())&&local.getFullYear()===year&&local.getMonth()===month-1&&local.getDate()===day&&
    local.getHours()===hour&&local.getMinutes()===minute&&local.getSeconds()===second&&local.getMilliseconds()===millis,label+'不是本机有效时间。');
  return result;
}

function cleanEvent(input={}){
  const batchReference=(!input.kind||input.kind==='observation')&&input.data?.batch_id!==undefined&&input.data?.entry_id!==undefined;
  check(input.data?.source!==observationSource&&!batchReference,'请在批量观察中录入或更正这条记录。',409);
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

function entryMetadata(row){
  const doc=JSON.parse(row.doc),data=doc.data??doc;
  return {entry_id:row.id,revision:row.revision,title:data.title?.trim()||'',date:data.date||'',kind:data.kind||'general',
    status:data.status||'draft',deleted:Boolean(doc.deleted),has_original_text:Boolean(data.body?.trim())};
}

function entryView(row){
  const {title,has_original_text,...metadata}=entryMetadata(row);
  return {...metadata,title:title||'未命名实验',updated_at:row.updated_at};
}

const linkedEntryQuery=`SELECT e.id,l.created_at,e.doc,e.revision,e.updated_at
  FROM research_project_entry_links l JOIN entries e ON e.id=l.entry_id AND e.owner=l.owner
  WHERE l.owner=? AND l.project_id=?`;

async function linkedEntries(env,user,projectId){
  // Keep existing links visible for unlinking, including entries moved to the trash.
  return (await rows(env,linkedEntryQuery+' ORDER BY l.created_at DESC',user.id,projectId))
    .map(row=>({...entryView(row),linked_at:row.created_at}));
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
  const entries=(await rows(env,`SELECT id,doc,revision,updated_at FROM entries
    WHERE owner=? AND COALESCE(json_extract(doc,'$.deleted'),0)=0 ORDER BY updated_at DESC LIMIT 200`,user.id)).map(entryView);
  return json({workspace:'本机隔离',owner_id:user.id,projects,entries,event_kinds:eventKinds,stages:projectStages,notice:'课题、个体和复盘记录仅保存在本机工作区。'});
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
  const action=input.action||'link';check(['link','unlink'].includes(action),'课题关联操作无效。');
  const entry=await first(env,'SELECT id,doc,revision FROM entries WHERE id=? AND owner=?',entryId,user.id);
  check(entry,'实验记录不存在或不属于本机工作区。',404);
  if(action==='link')check(!JSON.parse(entry.doc).deleted,'实验已移至回收站，请先恢复。',409);
  const existing=await first(env,'SELECT owner FROM research_project_entry_links WHERE project_id=? AND entry_id=?',project.id,entryId);
  check(!existing||existing.owner===user.id,'实验关联无效，请刷新后核对。',409);
  if(action==='link'&&existing)return json(await projectDetail(env,user,project.id));
  if(action==='unlink'&&!existing)return json(await projectDetail(env,user,project.id));
  await env.DB.batch(linkStatements(env,user,project,entry,action));return json(await projectDetail(env,user,project.id));
}
export async function newEntryLink(env,user,id,revision,entry){
  return linkStatements(env,user,await ensureProjectRevision(env,user,id,revision),entry,'link');
}
function linkStatements(env,user,project,entry,action){
  const entryId=entry.id;
  const next={...project,revision:project.revision+1,updated_at:now()};
  const statements=[query(env,'UPDATE research_projects SET revision=?,updated_at=? WHERE id=? AND owner=? AND revision=?',next.revision,next.updated_at,project.id,user.id,project.revision),...guard(env)];
  if(action==='link')statements.push(query(env,`INSERT INTO research_project_entry_links
    SELECT ?,id,owner,? FROM entries WHERE id=? AND owner=? AND revision=? AND COALESCE(json_extract(doc,'$.deleted'),0)=0`,
    project.id,next.updated_at,entryId,user.id,entry.revision),...guard(env));
  else statements.push(query(env,'DELETE FROM research_project_entry_links WHERE project_id=? AND entry_id=? AND owner=?',project.id,entryId,user.id),...guard(env));
  statements.push(query(env,'INSERT INTO research_project_versions VALUES(?,?,?,?,?,?)',project.id,user.id,next.revision,projectSnapshot(next),action==='link'?'关联现有实验记录':'解除实验记录关联',next.updated_at));
  return statements;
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
  check(input.project_id===undefined||input.project_id===previous.project_id,"当前个体不属于所选课题。",409);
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

function insertEvent(env,event,reason){
  return [
    query(env,'INSERT INTO research_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',event.id,event.owner,event.project_id,event.individual_id,event.sample_id,event.kind,event.planned_at,event.actual_at,event.recorded_at,event.data,1,0,event.created_at,event.updated_at),
    query(env,'INSERT INTO research_event_versions VALUES(?,?,?,?,?,?)',event.id,event.owner,1,eventSnapshot(event),reason,event.created_at)
  ];
}

function updateEvent(env,previous,event,reason){
  return [
    query(env,`UPDATE research_events SET sample_id=?,kind=?,planned_at=?,actual_at=?,recorded_at=?,data=?,revision=?,updated_at=?
      WHERE id=? AND owner=? AND project_id=? AND individual_id=? AND revision=? AND deleted=0`,
      event.sample_id,event.kind,event.planned_at,event.actual_at,event.recorded_at,event.data,event.revision,event.updated_at,
      previous.id,previous.owner,previous.project_id,previous.individual_id,previous.revision),
    ...guard(env),
    query(env,'INSERT INTO research_event_versions VALUES(?,?,?,?,?,?)',event.id,event.owner,event.revision,eventSnapshot(event),reason,event.updated_at)
  ];
}

async function createEvent(env,user,input){
  const project=await ensureProjectRevision(env,user,input.project_id,input.project_revision);
  const individual=await individualRow(env,user,input.individual_id);check(individual.project_id===project.id,'个体不属于当前课题。',409);check(!individual.deleted,'个体档案已归档，不能新增事件。',409);
  const data=cleanEvent(input),created=now(),event={id:uid(),owner:user.id,project_id:project.id,individual_id:individual.id,sample_id:data.sample_id,kind:data.kind,planned_at:data.planned_at,actual_at:data.actual_at,recorded_at:eventTime(input.recorded_at,'补录时间')||created,data:data.data,revision:1,deleted:0,created_at:created,updated_at:created};
  await env.DB.batch(insertEvent(env,event,'创建个体事件'));
  return json(await projectDetail(env,user,project.id));
}

async function saveEvent(env,user,input){
  const previous=await eventRow(env,user,input.id);current(previous,input.revision);check(!previous.deleted,'个体事件已归档，不能编辑。',409);
  check(JSON.parse(previous.data).source!==observationSource,'请在批量观察的历史记录中单独更正。',409);
  check((input.project_id===undefined||input.project_id===previous.project_id)&&(input.individual_id===undefined||input.individual_id===previous.individual_id),"请核对事件的课题和所属个体。",409);
  const project=await ensureProjectRevision(env,user,previous.project_id,input.project_revision);
  const individual=await individualRow(env,user,previous.individual_id);check(!individual.deleted,'个体档案已归档，不能编辑事件。',409);
  const data=cleanEvent({kind:input.kind??previous.kind,planned_at:input.planned_at??previous.planned_at,actual_at:input.actual_at??previous.actual_at,sample_id:input.sample_id??previous.sample_id,data:input.data??JSON.parse(previous.data)});
  const event={...previous,...data,recorded_at:eventTime(input.recorded_at,'补录时间')||previous.recorded_at,data:data.data,revision:previous.revision+1,updated_at:now()};
  await env.DB.batch(updateEvent(env,previous,event,cleanReason(input.reason,'保存个体事件')));
  return json({project:projectView(project),event:eventView(event),detail:await projectDetail(env,user,project.id)});
}

async function eventVersion(env,user,input){
  const event=await eventRow(env,user,input.id);
  check(event.project_id===identifier(input.project_id),'事件不属于当前课题。',409);
  await projectRow(env,user,event.project_id);
  check(Number.isSafeInteger(input.revision)&&input.revision>0,'事件版本无效。');
  const row=await first(env,`SELECT snapshot,reason,created_at FROM research_event_versions
    WHERE owner=? AND event_id=? AND revision=?`,user.id,event.id,input.revision);
  check(row,'未找到这条事件的指定版本。',404);
  const snapshot=JSON.parse(row.snapshot);
  check(snapshot&&typeof snapshot==='object'&&snapshot.id===event.id&&snapshot.revision===input.revision&&snapshot.project_id===event.project_id&&
    snapshot.individual_id===event.individual_id,'事件版本与所属档案不一致。',409);
  return json({...row,snapshot});
}

function observationTime(value){
  const stamp=eventTime(value,'实际观察时间'),day=stamp.slice(0,10);
  // Unlike planned events, a date alone is insufficient. Compare instants, including offset aliases.
  check(/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))?$/.test(stamp)
    &&new Date(day).toISOString().slice(0,10)===day,'请填写有效的实际观察日期和时间。');
  const instant=new Date(stamp);
  check(instant.getTime()<=Date.now(),'实际观察时间不能晚于现在。');
  return instant.toISOString();
}

function observationRevision(value){
  check(Number.isSafeInteger(value)&&value>0,'缺少有效版本，请刷新后重试。',409);
  return value;
}

function observationItems(items){
  check(Array.isArray(items)&&items.length>0,'请至少选择一个个体。');
  const selected=new Set();
  return items.map((item,index)=>{
    const label=`第 ${index+1} 项`;
    check(item&&typeof item==='object'&&!Array.isArray(item)&&Object.keys(item).every(key=>
      ['individual_id','individual_revision','status','description','note'].includes(key)),label+'观察内容无效。');
    const individual_id=identifier(item.individual_id),individual_revision=observationRevision(item.individual_revision);
    check(!selected.has(individual_id),'同一个体不能重复选择。');
    selected.add(individual_id);
    const status=item.status;
    check(['normal','abnormal','unobserved'].includes(status),label+'请选择正常、异常或未观察。');
    const description=text(item.description??'',1000,label+'异常说明').trim();
    const note=text(item.note??'',1000,label+'备注').trim();
    if(status==='abnormal')check(/[^\s\p{Cf}]/u.test(description),label+'请填写异常说明。');
    else check(!description,label+'只有异常时才能填写异常说明，其他情况请使用备注。');
    return {individual_id,individual_revision,status,description,note};
  });
}

async function saveObservations(env,user,input,correcting=false){
  const projectId=identifier(input.project_id),entryId=identifier(input.entry_id);
  const projectRevision=observationRevision(input.project_revision),entryRevision=observationRevision(input.entry_revision);
  const actual=observationTime(input.actual_at);
  const items=observationItems(correcting?[input.item]:input.items);
  let previous=null,batchId,reason;
  if(correcting){
    check(input.items===undefined&&input.batch_id===undefined,'每次只能更正原有的一条观察。');
    previous=await eventRow(env,user,input.id);
    const original=JSON.parse(previous.data);
    check(!previous.deleted&&previous.kind==='observation'&&original.source===observationSource
      &&previous.project_id===projectId&&original.entry_id===entryId&&previous.individual_id===items[0].individual_id,
      '这条观察与当前课题、实验或个体不符。',409);
    current(previous,input.revision);
    check(previous.actual_at!==actual||['status','description','note'].some(key=>items[0][key]!==original[key]),'观察内容没有变化。',409);
    batchId=original.batch_id;
    reason=cleanReason(input.reason,'更正单条观察');
  }else{
    check(input.item===undefined&&input.id===undefined,'请单独更正已保存的观察。');
    batchId=identifier(input.batch_id);
    reason='批量录入观察';
  }

  // Use the same predicates for preflight and inside the SQLite write transaction.
  const versions=JSON.stringify(Object.fromEntries(items.map(item=>[item.individual_id,item.individual_revision])));
  const scope=`SELECT i.id,i.sample_id FROM research_projects p
    JOIN research_project_entry_links l ON l.project_id=p.id AND l.owner=p.owner
    JOIN entries e ON e.id=l.entry_id AND e.owner=p.owner
    JOIN json_each(?) chosen
    JOIN research_individuals i ON i.id=chosen.key AND i.revision=chosen.value AND i.owner=p.owner AND i.project_id=p.id
    WHERE p.id=? AND p.owner=? AND p.revision=? AND p.deleted=0 AND e.id=? AND e.revision=?
      AND COALESCE(json_extract(e.doc,'$.deleted'),0)=0 AND i.deleted=0`;
  const scopeArgs=[versions,projectId,user.id,projectRevision,entryId,entryRevision];
  const individuals=await rows(env,scope,...scopeArgs);
  check(individuals.length===items.length,'课题、关联实验或个体已变更或不可用，请刷新后核对。',409);

  // A retry must not create another batch, even after correcting its original time.
  // A fresh batch token must not duplicate any selected individual's observation either.
  const duplicate=`SELECT 1 FROM research_events
    WHERE owner=? AND kind='observation' AND json_extract(data,'$.source')=?
      AND (json_extract(data,'$.batch_id')=? OR
        (project_id=? AND json_extract(data,'$.entry_id')=? AND actual_at=? AND id<>?
          AND individual_id IN (SELECT key FROM json_each(?))))`;
  const duplicateArgs=[user.id,observationSource,correcting?null:batchId,projectId,entryId,actual,previous?.id??'',versions];
  check(!await first(env,duplicate,...duplicateArgs),'这批观察已提交，或同一个体在该实验的同一时间已有观察。请查看历史记录。',409);
  const statements=[
    query(env,`INSERT INTO mutation_guard SELECT (SELECT count(*) FROM (${scope}))=? AND NOT EXISTS (${duplicate})`,
      ...scopeArgs,items.length,...duplicateArgs),
    query(env,'DELETE FROM mutation_guard')
  ];
  const samples=new Map(individuals.map(row=>[row.id,row.sample_id]));
  const timestamp=now(),events=[];
  for(const {individual_id,...fields} of items){
    const data=jsonObject({source:observationSource,batch_id:batchId,entry_id:entryId,entry_revision:entryRevision,
      project_revision:projectRevision,...fields},'观察记录',16000);
    const event=previous
      ? {...previous,actual_at:actual,data,revision:previous.revision+1,updated_at:timestamp}
      : {id:uid(),owner:user.id,project_id:projectId,individual_id,sample_id:samples.get(individual_id)||'',
        kind:'observation',planned_at:'',actual_at:actual,recorded_at:timestamp,data,revision:1,deleted:0,created_at:timestamp,updated_at:timestamp};
    statements.push(...(previous?updateEvent(env,previous,event,reason):insertEvent(env,event,reason)));
    events.push(eventView(event));
  }
  await env.DB.batch(statements);
  return json({project_id:projectId,entry_id:entryId,batch_id:batchId,events});
}

function idList(value,label,maximum=100){
  check(Array.isArray(value??[]),`${label}格式错误。`);check(value.length<=maximum,`${label}过多。`);
  return [...new Set(value.map(item=>identifier(item)))];
}

// Preview and commit must agree on owner, project, active rows and experiment links.
const reviewEntries=linkedEntryQuery+" AND COALESCE(json_extract(e.doc,'$.deleted'),0)=0";
const reviewIndividuals='SELECT * FROM research_individuals WHERE owner=? AND project_id=? AND deleted=0';
const reviewEvents='SELECT * FROM research_events WHERE owner=? AND project_id=? AND deleted=0';

async function selectedRows(env,user,project,selection){
  const entryIds=idList(selection.entry_ids,'实验记录',100),individualIds=idList(selection.individual_ids,'个体',100),eventIds=idList(selection.event_ids,'个体事件',300);
  const individuals=individualIds.length?await rows(env,`${reviewIndividuals} AND id IN (${individualIds.map(()=>'?').join(',')})`,user.id,project.id,...individualIds):[];
  check(individuals.length===individualIds.length,'所选个体不属于当前课题。',409);
  const events=eventIds.length?await rows(env,`${reviewEvents} AND id IN (${eventIds.map(()=>'?').join(',')})`,user.id,project.id,...eventIds):[];
  check(events.length===eventIds.length,'所选事件不属于当前课题。',409);
  // Validate observation references without adding unselected experiments to the preview.
  const required=new Set(entryIds);
  for(const event of events){
    const data=JSON.parse(event.data);
    if(data.source===observationSource)required.add(data.entry_id);
  }
  const linked=required.size?await rows(env,`${reviewEntries}
    AND e.id IN (SELECT value FROM json_each(?))`,user.id,project.id,JSON.stringify([...required])):[];
  check(linked.length===required.size,'只能复盘当前课题已关联且未移至回收站的实验。',409);
  const byId=new Map(linked.map(row=>[row.id,row]));
  return {entryIds,individualIds,eventIds,entries:entryIds.map(id=>byId.get(id)),individuals,events,linked};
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
  const {title,...metadata}=entryMetadata(row);
  return {...metadata,title_available:Boolean(title),attachments_included:false,original_text_included:false};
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
function reviewRange(value){
  if(value===undefined)return null;
  check(value&&typeof value==='object'&&!Array.isArray(value),'复盘日期范围格式错误。');
  const day=key=>{
    const date=value[key]===undefined?'':value[key];
    if(date==='')return '';
    check(typeof date==='string'&&/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&
      new Date(date).toISOString().slice(0,10)===date,'复盘日期无效。');
    return date;
  };
  const start=day('start'),end=day('end');
  check(!start||!end||start<=end,'复盘起始日期不能晚于结束日期。');
  return start||end?{start,end}:null;
}

// Match the desktop's local calendar, retaining date-only and local wall-clock records.
function eventDay(event){
  const stamp=event.actual_at||event.planned_at||event.recorded_at;
  if(!stamp)return '';
  if(!/(?:Z|[+-]\d\d:\d\d)$/.test(stamp))return stamp.slice(0,10);
  const date=new Date(stamp);
  return Number.isFinite(+date)?new Date(+date-date.getTimezoneOffset()*60000).toISOString().slice(0,10):'';
}

async function reviewPreview(env,user,input){
  const project=await ensureProjectRevision(env,user,input.project_id,input.project_revision);
  const selection={entry_ids:idList(input.entry_ids??[],'实验记录',100),individual_ids:idList(input.individual_ids??[],'个体',100),event_ids:idList(input.event_ids??[],'个体事件',300)};
  const range=reviewRange(input.date_range);
  const selected=await selectedRows(env,user,project,selection);
  if(range){
    const includes=day=>day&&(!range.start||day>=range.start)&&(!range.end||day<=range.end);
    // A batch's linked entry is verified for access/version, but is not added to preview.experiments here.
    check(selected.entries.every(entry=>includes(entryMetadata(entry).date))&&selected.events.every(event=>includes(eventDay(event))),
      '所选实验或事件不在复盘日期范围内，请重新筛选。',409);
    selection.date_range=range;
  }
  const preview=buildPreview(project,selected,now());
  if(range)preview.date_range=range;
  // Use the same server-side version lists for the preview token and the write transaction.
  const versions=items=>items.map(row=>[row.id,row.revision]).sort(([a],[b])=>a.localeCompare(b));
  const linked=versions(selected.linked),individuals=versions(selected.individuals),events=versions(selected.events);
  const sources=JSON.stringify([project.id,project.revision,selection,linked,individuals,events]);
  return {project,selection,preview,sources,linked,individuals,events};
}

function reviewGuards(env,user,{project,linked,individuals,events}){
  const statements=[query(env,`INSERT INTO mutation_guard SELECT EXISTS(
    SELECT 1 FROM research_projects WHERE id=? AND owner=? AND revision=? AND deleted=0)`,
    project.id,user.id,project.revision)];
  for(const [sql,versions] of [[reviewEntries,linked],[reviewIndividuals,individuals],[reviewEvents,events]]){
    if(!versions.length)continue;
    // Drive the lookup from the selected IDs, including implicit batch-observation links.
    statements.push(query(env,`INSERT INTO mutation_guard SELECT count(*)=? FROM json_each(?) expected
      CROSS JOIN (${sql}) actual WHERE actual.id=expected.key AND actual.revision=expected.value`,
      versions.length,JSON.stringify(Object.fromEntries(versions)),user.id,project.id));
  }
  statements.push(query(env,'DELETE FROM mutation_guard'));
  return statements;
}

async function saveReview(env,user,input){
  const prepared=await reviewPreview(env,user,input),created=now();
  check(input.sources===prepared.sources,'复盘来源缺失或已变化，请重新生成预览。',409);
  const verifySources=reviewGuards(env,user,prepared);
  if(input.id){
    const previous=await reviewRow(env,user,input.id);current(previous,input.revision);check(previous.project_id===prepared.project.id,'复盘记录不属于当前课题。',409);
    const review={...previous,entry_id:prepared.selection.entry_ids[0]||null,selection:JSON.stringify(prepared.selection),preview:JSON.stringify(prepared.preview),revision:previous.revision+1,updated_at:created};
    await env.DB.batch([
      ...verifySources,
      query(env,'UPDATE research_reviews SET entry_id=?,selection=?,preview=?,revision=?,updated_at=? WHERE id=? AND owner=? AND project_id=? AND revision=?',review.entry_id,review.selection,review.preview,review.revision,review.updated_at,review.id,user.id,review.project_id,previous.revision),
      ...guard(env),
      query(env,'INSERT INTO research_review_versions VALUES(?,?,?,?,?)',review.id,user.id,review.revision,reviewSnapshot(review),review.updated_at)
    ]);
    return json({review:{id:review.id,project_id:review.project_id,entry_id:review.entry_id,selection:prepared.selection,preview:prepared.preview,revision:review.revision,created_at:review.created_at,updated_at:review.updated_at},versions:await reviewVersions(env,user,review.id)});
  }
  const review={id:uid(),owner:user.id,project_id:prepared.project.id,entry_id:prepared.selection.entry_ids[0]||null,selection:JSON.stringify(prepared.selection),preview:JSON.stringify(prepared.preview),revision:1,created_at:created,updated_at:created};
  await env.DB.batch([
    ...verifySources,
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
  check(input.team_id===undefined||input.team_id===null,'仅支持本机个人台账。');
  if(path==='/api/project-workbench'||path==='/api/project-workbench/overview')return overview(env,user);
  if(path==='/api/project-workbench/project/detail')return json(await projectDetail(env,user,input.id));
  if(path==='/api/project-workbench/project/create')return createProject(env,user,input);
  if(path==='/api/project-workbench/project/save')return saveProject(env,user,input);
  if(path==='/api/project-workbench/project/link-entry')return linkEntry(env,user,input);
  if(path==='/api/project-workbench/individual/create')return createIndividual(env,user,input);
  if(path==='/api/project-workbench/individual/save')return saveIndividual(env,user,input);
  if(path==='/api/project-workbench/event/create')return createEvent(env,user,input);
  if(path==='/api/project-workbench/event/save')return saveEvent(env,user,input);
  if(path==='/api/project-workbench/event/version')return eventVersion(env,user,input);
  if(path==='/api/project-workbench/observation/batch')return saveObservations(env,user,input);
  if(path==='/api/project-workbench/observation/correct')return saveObservations(env,user,input,true);
  if(path==='/api/project-workbench/review/preview'){
    const {project,selection,preview,sources}=await reviewPreview(env,user,input);
    return json({project:{id:project.id,revision:project.revision},selection,preview,sources});
  }
  if(path==='/api/project-workbench/review/save')return saveReview(env,user,input);
  if(path==='/api/project-workbench/review/detail')return json(await reviewDetail(env,user,input.id));
  if(path==='/api/project-workbench/review/list'){
    const projectId=identifier(url.searchParams.get('project_id')||input.project_id);await projectRow(env,user,projectId);
    return json({reviews:await rows(env,'SELECT id,entry_id,revision,created_at,updated_at FROM research_reviews WHERE owner=? AND project_id=? ORDER BY updated_at DESC',user.id,projectId)});
  }
  throw new AppError(404,'课题工作台接口不存在。');
}

export {cleanProject,cleanIndividual,cleanEvent,buildPreview,safeEventData};
