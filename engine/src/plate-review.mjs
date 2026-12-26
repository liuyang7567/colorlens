import {AppError,check,text,uid,now,query,first,rows,json} from './common.mjs';
import {identifier,current} from './lab.mjs';

const sourceKinds=new Set(['manual','existing_table','pasted_csv','instrument_import']);
const wellPattern=/^[A-P](?:[1-9]|1[0-9]|2[0-4])$/i;
const correctionFields=new Set(['well','sample_id','group','raw_value','parsed_value','role','unit']);
const reviewLimit=384;

function jsonObject(value,label,maximum=300000){
  check(value&&typeof value==='object'&&!Array.isArray(value),`${label}格式错误。`);
  const serialized=JSON.stringify(value);
  check(typeof serialized==='string'&&serialized.length<=maximum&&!serialized.includes('\0'),`${label}格式错误或超出限制。`);
  return serialized;
}

function scalar(value,label,maximum=4000){
  if(value===undefined||value===null)return '';
  if(typeof value==='number'){
    check(Number.isFinite(value),`${label}格式错误。`);
    return value;
  }
  return text(String(value),maximum,label);
}

function candidateList(value){
  check(Array.isArray(value)&&value.length>0&&value.length<=reviewLimit,'候选孔位需为 1–384 条。');
  const seen=new Set();
  return value.map((item,index)=>{
    check(item&&typeof item==='object'&&!Array.isArray(item),`候选孔位 ${index+1} 格式错误。`);
    const candidateId=text(String(item.candidate_id??`candidate-${index+1}`),80,'候选孔编号',true).trim();
    check(!seen.has(candidateId),'候选孔编号不能重复。');seen.add(candidateId);
    const well=text(String(item.well??''),20,'孔位',true).trim().toUpperCase();
    check(wellPattern.test(well),`孔位 ${well} 无效。`);
    const sampleId=text(String(item.sample_id??''),120,'sample_id').trim();
    const group=text(String(item.group??''),120,'分组').trim();
    const role=text(String(item.role??''),40,'角色').trim();
    const unit=text(String(item.unit??''),40,'单位').trim();
    const rawValue=scalar(item.raw_value??item.value??'',`孔位 ${well} 原始读数`,4000);
    const parsedRaw=item.parsed_value;
    const parsedValue=parsedRaw===null||parsedRaw===undefined||typeof parsedRaw==='string'&&!parsedRaw.trim()?null:Number(parsedRaw);
    check(parsedValue===null||Number.isFinite(parsedValue),`孔位 ${well} 读数格式错误。`);
    const sourceRowRaw=item.source_row;
    const sourceRow=sourceRowRaw===undefined||sourceRowRaw===null||typeof sourceRowRaw==='string'&&!sourceRowRaw.trim()?'':Number(sourceRowRaw);
    check(sourceRow===''||((typeof sourceRowRaw==='string'||typeof sourceRowRaw==='number')&&Number.isSafeInteger(sourceRow)&&sourceRow>=1),`孔位 ${well} 来源行无效。`);
    check(!seen.has(`well:${well}`),'同一板次的孔位不能重复。');seen.add(`well:${well}`);
    return {candidate_id:candidateId,well,sample_id:sampleId,group,role,unit,raw_value:rawValue,parsed_value:parsedValue,source_row:sourceRow};
  });
}

function confirmedList(value,candidates){
  check(Array.isArray(value)&&value.length<=reviewLimit,'逐孔确认记录过多。');
  const candidateIds=new Set(candidates.map(item=>item.candidate_id));
  const seen=new Set();
  return value.map((item,index)=>{
    check(item&&typeof item==='object'&&!Array.isArray(item),`确认孔位 ${index+1} 格式错误。`);
    const candidateId=text(String(item.candidate_id??''),80,'确认孔编号',true).trim();
    check(candidateIds.has(candidateId),'确认孔位不属于当前候选集合。');
    check(!seen.has(candidateId),'确认孔位不能重复。');seen.add(candidateId);
    const status=String(item.status??'pending');
    check(['pending','confirmed','rejected'].includes(status),'逐孔确认状态无效。');
    return {candidate_id:candidateId,status,note:text(String(item.note??''),500,'逐孔备注').trim()};
  });
}

function correctionsList(value,candidates){
  check(Array.isArray(value)&&value.length<=reviewLimit*4,'人工修订记录过多。');
  const candidateIds=new Set(candidates.map(item=>item.candidate_id));
  return value.map((item,index)=>{
    check(item&&typeof item==='object'&&!Array.isArray(item),`人工修订 ${index+1} 格式错误。`);
    const candidateId=text(String(item.candidate_id??''),80,'修订孔编号',true).trim();
    check(candidateIds.has(candidateId),'人工修订不属于当前候选集合。');
    const field=String(item.field??'');check(correctionFields.has(field),'人工修订字段无效。');
    return {candidate_id:candidateId,field,from:scalar(item.from,'修订前值'),to:scalar(item.to,'修订后值'),reason:text(String(item.reason??''),500,'修订原因').trim()};
  });
}

function cleanInput(input){
  const sourceKind=String(input.source_kind??'');check(sourceKinds.has(sourceKind),'排板来源类型无效。');
  const data={
    plate_label:text(String(input.plate_label??''),160,'板次',true).trim(),
    source_kind:sourceKind,
    source_label:text(String(input.source_label??''),300,'来源说明',true).trim(),
    raw_input:jsonObject(input.raw_input??{},'raw_input'),
  };
  const candidates=candidateList(input.candidate_wells);
  const confirmed=confirmedList(input.confirmed_wells??[],candidates);
  const corrections=correctionsList(input.manual_corrections??[],candidates);
  return {...data,candidate_wells:JSON.stringify(candidates),confirmed_wells:JSON.stringify(confirmed),manual_corrections:JSON.stringify(corrections),candidates,confirmed,corrections};
}

function reviewSnapshot(row){
  return JSON.stringify({
    id:row.id,owner:row.owner,entry_id:row.entry_id,entry_revision:row.entry_revision,
    plate_label:row.plate_label,source_kind:row.source_kind,source_label:row.source_label,
    raw_input:JSON.parse(row.raw_input),candidate_wells:JSON.parse(row.candidate_wells),
    confirmed_wells:JSON.parse(row.confirmed_wells),manual_corrections:JSON.parse(row.manual_corrections),
    revision:row.revision,created_at:row.created_at,updated_at:row.updated_at
  });
}

function reviewView(row){
  return {id:row.id,entry_id:row.entry_id,entry_revision:row.entry_revision,plate_label:row.plate_label,source_kind:row.source_kind,source_label:row.source_label,
    raw_input:JSON.parse(row.raw_input),candidate_wells:JSON.parse(row.candidate_wells),confirmed_wells:JSON.parse(row.confirmed_wells),manual_corrections:JSON.parse(row.manual_corrections),
    revision:row.revision,created_at:row.created_at,updated_at:row.updated_at};
}

async function entryRow(env,user,id,revision){
  const entry=await first(env,'SELECT id,revision,doc FROM entries WHERE id=? AND owner=?',identifier(id),user.id);
  check(entry,'实验记录不存在或不属于本机工作区。',404);
  if(revision!==undefined)current(entry,revision);
  let data={};try{data=JSON.parse(entry.doc);}catch{}
  check(!data.deleted,'实验记录已在回收站，不能写入排板。',409);
  return entry;
}

async function reviewRow(env,user,id){
  const row=await first(env,'SELECT * FROM plate_reviews WHERE id=? AND owner=?',identifier(id),user.id);
  check(row,'排板记录不存在或无权访问。',404);return row;
}

async function versions(env,user,id){
  return (await rows(env,'SELECT revision,snapshot,reason,created_at FROM plate_review_versions WHERE review_id=? AND owner=? ORDER BY revision DESC LIMIT 100',id,user.id)).map(row=>({...row,snapshot:JSON.parse(row.snapshot)}));
}

async function detail(env,user,id){
  const row=await reviewRow(env,user,id);return {review:reviewView(row),versions:await versions(env,user,id)};
}

async function list(env,user,entryId){
  const entry=await entryRow(env,user,entryId);
  const items=await rows(env,'SELECT id,entry_id,entry_revision,plate_label,source_kind,source_label,revision,created_at,updated_at FROM plate_reviews WHERE owner=? AND entry_id=? ORDER BY updated_at DESC,id DESC',user.id,entry.id);
  return {entry_id:entry.id,entry_revision:entry.revision,items};
}

function guard(env){return [query(env,'INSERT INTO mutation_guard SELECT changes()'),query(env,'DELETE FROM mutation_guard')];}

async function save(env,user,input){
  const entry=await entryRow(env,user,input.entry_id,input.entry_revision);
  const data=cleanInput(input);const created=now();
  if(input.id!==undefined&&input.id!==null&&input.id!==''){
    const previous=await reviewRow(env,user,input.id);
    check(previous.entry_id===entry.id,'排板记录与当前实验不一致，已拒绝写入。',409);
    current(previous,input.revision);
    const next={...previous,...data,entry_revision:entry.revision,revision:previous.revision+1,updated_at:created};
    const reason=text(String(input.reason??'保存排板新修订'),1000,'修订原因',true).trim();
    await env.DB.batch([
      query(env,'UPDATE plate_reviews SET entry_revision=?,plate_label=?,source_kind=?,source_label=?,raw_input=?,candidate_wells=?,confirmed_wells=?,manual_corrections=?,revision=?,updated_at=? WHERE id=? AND owner=? AND revision=?',next.entry_revision,next.plate_label,next.source_kind,next.source_label,next.raw_input,next.candidate_wells,next.confirmed_wells,next.manual_corrections,next.revision,next.updated_at,next.id,user.id,previous.revision),
      ...guard(env),
      query(env,'INSERT INTO plate_review_versions VALUES(?,?,?,?,?,?,?)',next.id,user.id,next.entry_id,next.revision,reviewSnapshot(next),reason,next.updated_at)
    ]);
    return json({review:reviewView(next),versions:await versions(env,user,next.id)});
  }
  const row={id:uid(),owner:user.id,entry_id:entry.id,entry_revision:entry.revision,...data,revision:1,created_at:created,updated_at:created};
  await env.DB.batch([
    query(env,'INSERT INTO plate_reviews VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',row.id,row.owner,row.entry_id,row.entry_revision,row.plate_label,row.source_kind,row.source_label,row.raw_input,row.candidate_wells,row.confirmed_wells,row.manual_corrections,row.revision,row.created_at,row.updated_at),
    query(env,'INSERT INTO plate_review_versions VALUES(?,?,?,?,?,?,?)',row.id,user.id,row.entry_id,1,reviewSnapshot(row),'创建排板复核记录',created)
  ]);
  return json({review:reviewView(row),versions:await versions(env,user,row.id)});
}

export async function plateReviewRoute(env,user,path,payload,url){
  const input=payload??{};
  if(path==='/api/plate-review'){
    const entryId=url?.searchParams.get('entry_id')||input.entry_id;
    check(entryId,'需要当前 entry_id。');
    return json(await list(env,user,entryId));
  }
  if(path.startsWith('/api/plate-review/detail/'))return json(await detail(env,user,path.split('/').at(-1)));
  if(path.startsWith('/api/plate-review/revision/')){
    const [,id,revision]=path.split('/').slice(-3);const row=await reviewRow(env,user,id);const version=await first(env,'SELECT revision,snapshot,reason,created_at FROM plate_review_versions WHERE review_id=? AND owner=? AND revision=?',id,user.id,Number(revision));
    check(version,'排板历史版本不存在。',404);return json({review_id:row.id,entry_id:row.entry_id,revision:version.revision,reason:version.reason,created_at:version.created_at,snapshot:JSON.parse(version.snapshot)});
  }
  if(path==='/api/plate-review/save')return save(env,user,input);
  throw new AppError(404,'排板复核接口不存在。');
}

export {cleanInput,candidateList,confirmedList,correctionsList,reviewView};
