import {AppError,check,first,rows,query,json,now,uid,text,sha} from './common.mjs';
import {identifier,date,current} from './lab.mjs';

// The field definitions and labels travel with every revision. No dependency on
// the mutable notebook template catalogue, and no inferred scientific values.
const templates = {
  od:    {name:'常规读数',fields:{kit:'检测项目',wave:'主波长 / nm'}},
  qpcr:  {name:'qPCR',fields:{target:'目标基因',ref:'内参基因',control:'对照组',batch:'检测批次'}},
  elisa: {name:'ELISA',fields:{kit:'试剂盒 / 指标',lot:'试剂盒批号',wave:'主波长 / nm',unit:'结果单位'}},
  image: {name:'显色分析',fields:{kit:'图像来源',control:'参照组'}},
  blot:  {name:'Western blot',fields:{target:'检测指标',ref:'归一化依据'}},
  flow:  {name:'流式检测',fields:{target:'检测指标',batch:'数据批次'}},
  other: {name:'其他检测',fields:{kit:'检测名称',batch:'数据批次'}}
};
const optionalId = value => value == null || value === '' ? null : identifier(value);
const plain = value => value && typeof value==='object' && !Array.isArray(value);
function clean(input) {
  const {method,fields={}}=input;
  check(typeof method==='string' && Object.hasOwn(templates,method),'请选择检测类型。');
  const template=templates[method];
  check(input.template_version===undefined || input.template_version===1,'检测模板已变化，请重新打开。',409);
  check(plain(fields) && Object.keys(fields).every(key=>Object.hasOwn(template.fields,key)),'存在与检测类型不符的字段。');
  const actual=text(input.actual_at??'',35,'实际检测时间');
  if(actual){
    date(actual.slice(0,10),'检测日期');
    check(/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(actual)
      && Date.parse(actual)<=Date.now(),'实际检测时间需要明确时区，且不能晚于现在。');
  }
  return {
    template_version:1,template,
    fields:Object.fromEntries(Object.entries(template.fields).map(([key,label])=>[key,text(fields[key]??'',80,label).trim()])),
    title:text(input.title??'',200,'检测标题').trim() || template.name,
    actual_at:actual ? new Date(actual).toISOString() : '',
    operator:text(input.operator??'',100,'记录人').trim(),
    notes:text(input.notes??'',4000,'检测说明')
  };
}

async function getEntry(env,user,id) {
  const row=await first(env,`SELECT id,revision,json_extract(doc,'$.data.title') title,
    json_extract(doc,'$.data.status') status,json_extract(doc,'$.data.operator') operator
    FROM entries WHERE id=? AND owner=? AND NOT coalesce(json_extract(doc,'$.deleted'),0)`,identifier(id),user.id);
  check(row,'实验已移除或无权访问。',404);
  return row;
}
function view({owner,content,...row}) {
  return {...row,...JSON.parse(content)};
}
async function getNote(env,user,entryId,id) {
  const row=await first(env,'SELECT * FROM assay_notes WHERE owner=? AND entry_id=? AND id=?',user.id,entryId,identifier(id));
  check(row,'本实验没有这条检测记录。',404);
  return view(row);
}

// A personal slot without an assigned entry is eligible, but a slot assigned
// elsewhere is never offered. Do not expose purpose, event text or actor names.
const bookingQuery=`SELECT b.id,b.device_id,b.revision,b.status,b.starts_at,b.ends_at,b.actual_start,b.actual_end,
  s.started_at,d.code,json_extract(d.metadata,'$.name') name,json_extract(d.metadata,'$.location') location
  FROM equipment_bookings b JOIN equipment_devices d ON d.id=b.device_id AND d.scope='user:'||b.owner
  LEFT JOIN local_booking_starts s ON s.booking_id=b.id AND s.owner=b.owner
  LEFT JOIN booking_entry_links l ON l.booking_id=b.id
  WHERE b.owner=? AND (l.booking_id IS NULL OR (l.owner=b.owner AND l.entry_id=?))`;
async function bookingFor(env,user,entryId,id) {
  const row=await first(env,bookingQuery+' AND b.id=?',user.id,entryId,id);
  check(row,'预约不存在、归属已变化或属于其他实验。',409);
  return row;
}
function methodOf(type,measurement) {
  if(type==='photo')return 'image';
  if(type!=='instrument')return null;
  if(measurement==null || measurement==='od')return 'od';
  return ['qpcr','elisa'].includes(measurement) ? measurement : null;
}
const snapshotQuery=`SELECT id,created_at,json_extract(data,'$.analysis_type') type,
  json_extract(data,'$.result.measurement') measurement,json_extract(data,'$.experiment.name') name,
  json_extract(data,'$.result.simulated') simulated,
  coalesce(json_extract(data,'$.experiment.booking_id'),json_extract(data,'$.experiment.bookingId'),
    json_extract(data,'$.bookingRef.id'),json_extract(data,'$.booking_id')) booking_id
  FROM analyses WHERE owner=? AND entry_id=? AND json_valid(data)`;
function snapshotView({type,measurement,...row}){
  return {...row,method:methodOf(type,measurement)};
}
async function snapshotFor(env,user,entryId,id) {
  const row=await first(env,'SELECT data,sha256 FROM analyses WHERE owner=? AND entry_id=? AND id=?',user.id,entryId,id);
  check(row,'快照不存在或不属于本实验。',409);
  check(await sha(row.data)===row.sha256,'快照完整性校验失败。',409);
  const item=await first(env,snapshotQuery+' AND id=?',user.id,entryId,id);
  check(item,'快照格式异常。',409);
  const snapshot=snapshotView(item);
  if(snapshot.booking_id)await bookingFor(env,user,entryId,identifier(snapshot.booking_id));
  return {...snapshot,sha256:row.sha256};
}
async function options(env,user,entry,previous) {
  const bookings=await rows(env,bookingQuery+` AND (b.status!='cancelled' OR b.id=?) ORDER BY b.starts_at DESC,b.id`,
    user.id,entry.id,previous?.booking_id??null);
  const eligible=new Set(bookings.map(b=>b.id));
  // A snapshot may carry its own reservation even when the author did not
  // select a separate reservation. Keep that prior reference after cancellation.
  const priorSlot=previous?.snapshot_ref?.booking_id;
  if(priorSlot && !eligible.has(priorSlot)){
    await bookingFor(env,user,entry.id,priorSlot);
  }
  const snapshots=(await rows(env,snapshotQuery+' ORDER BY created_at DESC,id',user.id,entry.id))
    .map(snapshotView).filter(s=>s.method && (!s.booking_id || eligible.has(s.booking_id) ||
      (s.id===previous?.snapshot_id && s.booking_id===priorSlot)));
  return {entry,templates,template_version:1,bookings,snapshots};
}
async function detail(env,user,entry,note) {
  const booking=note.booking_id ? await bookingFor(env,user,entry.id,note.booking_id) : null;
  const snapshot=note.snapshot_id ? await snapshotFor(env,user,entry.id,note.snapshot_id) : null;
  if(snapshot)check(snapshot.method===note.method && snapshot.sha256===note.snapshot_ref.sha256,'原快照已变化，请核对。',409);
  const versions=await rows(env,`SELECT revision,reason,created_at FROM assay_note_versions
    WHERE owner=? AND entry_id=? AND note_id=? ORDER BY revision DESC`,user.id,entry.id,note.id);
  return {entry,note,booking,snapshot,versions};
}
const summary=`SELECT n.id,n.entry_id,n.revision,n.method,n.booking_id,n.snapshot_id,n.updated_at,
  json_extract(n.content,'$.title') title,json_extract(n.content,'$.template.name') method_name,
  json_extract(n.content,'$.actual_at') actual_at,json_extract(n.content,'$.operator') operator
  FROM assay_notes n JOIN entries e ON e.id=n.entry_id AND e.owner=n.owner
  WHERE n.owner=? AND NOT coalesce(json_extract(e.doc,'$.deleted'),0)`;
const order=" ORDER BY coalesce(nullif(actual_at,''),n.created_at) DESC,n.id";
async function sources(env,user,params) {
  const booking=optionalId(params.get('booking_id')),snapshot=optionalId(params.get('snapshot_id'));
  check(Boolean(booking)!==Boolean(snapshot),'请指定一条预约或快照。');
  const filter=booking ? ' AND n.booking_id=?' : ' AND n.snapshot_id=?';
  const items=await rows(env,summary+filter+order,user.id,booking||snapshot);
  for(const entryId of new Set(items.map(item=>item.entry_id))){
    if(booking)await bookingFor(env,user,entryId,booking);
    else await snapshotFor(env,user,entryId,snapshot);
  }
  return {items};
}

function guard(env,sql,...args) {
  return [query(env,'INSERT INTO mutation_guard VALUES(EXISTS('+sql+'))',...args),
    query(env,'DELETE FROM mutation_guard')];
}

async function save(env,user,input,bind) {
  const entry=await getEntry(env,user,input.entry_id);
  check(entry.status==='draft','实验已锁定，请先打开修订。',409);
  current(entry,input.entry_revision);
  check(!input.id || !input.note_id || input.id===input.note_id,'检测记录编号不一致。',409);
  const id=optionalId(input.note_id??input.id);
  check(!bind || id,'请选择要绑定的检测记录。');
  const previous=id ? await getNote(env,user,entry.id,id) : null;
  if(previous)current(previous,input.revision);
  else check(input.revision===undefined || input.revision===0,'创建检测记录时版本无效。',409);
  if(bind){
    check(!previous.snapshot_id,'此记录已关联快照，不能重复绑定。',409);
    check(input.method===undefined || input.method===previous.method,'导入方法与记录不符。',409);
    check(input.snapshot_id && input.booking_id===undefined,'绑定需要快照，且不能同时更换预约。');
  }
  const method=bind ? previous.method : input.method;
  const data=clean(bind ? {...previous,method} : input);
  const bookingId=input.booking_id===undefined ? previous?.booking_id??null : optionalId(input.booking_id);
  const snapshotId=input.snapshot_id===undefined ? previous?.snapshot_id??null : optionalId(input.snapshot_id);
  const booking=bookingId ? await bookingFor(env,user,entry.id,bookingId) : null;
  if(booking){
    check(booking.status!=='cancelled' || booking.id===previous?.booking_id,'此预约已取消，不能新关联。',409);
    if(!bind)current(booking,input.booking_revision);
  }
  const snapshot=snapshotId ? await snapshotFor(env,user,entry.id,snapshotId) : null;
  if(snapshot){
    check(snapshot.method===method,'快照检测类型不符，请核对方法。',409);
    check(!booking || !snapshot.booking_id || snapshot.booking_id===booking.id,'快照与预约时段不一致。',409);
    if(previous?.snapshot_id===snapshot.id)
      check(previous.snapshot_ref.sha256===snapshot.sha256,'已引用的快照发生变化。',409);
  }
  const time=now(),noteId=id||uid(),revision=(previous?.revision??0)+1;
  const content={...data,booking_ref:bind ? previous.booking_ref : booking,snapshot_ref:snapshot};
  const note={id:noteId,entry_id:entry.id,entry_revision:entry.revision,revision,method,booking_id:bookingId,
    snapshot_id:snapshotId,...content,created_at:previous?.created_at??time,updated_at:time};
  const reason=bind ? '绑定导入快照' : previous ? text(input.reason??'修订检测记录',500,'修订说明',true).trim() : '补记检测';
  // Repeat mutable checks inside the same SQLite transaction as the revision.
  const statements=guard(env,`SELECT 1 FROM entries e JOIN users u ON u.id=e.owner
    WHERE e.id=? AND e.owner=? AND u.disabled=0 AND e.revision=?
      AND NOT coalesce(json_extract(e.doc,'$.deleted'),0) AND json_extract(e.doc,'$.data.status')='draft'`,
    entry.id,user.id,entry.revision);
  if(booking)statements.push(...guard(env,bookingQuery+' AND b.id=? AND b.revision=? AND b.status=?',
    user.id,entry.id,booking.id,booking.revision,booking.status));
  if(snapshot)statements.push(...guard(env,'SELECT 1 FROM analyses WHERE owner=? AND entry_id=? AND id=? AND sha256=?',
    user.id,entry.id,snapshot.id,snapshot.sha256));
  const values=[entry.revision,revision,method,bookingId,snapshotId,JSON.stringify(content)];
  if(previous){
    statements.push(query(env,`UPDATE assay_notes SET entry_revision=?,revision=?,method=?,booking_id=?,snapshot_id=?,content=?,updated_at=?
      WHERE id=? AND owner=? AND entry_id=? AND revision=?`,...values,time,noteId,user.id,entry.id,previous.revision),
      query(env,'INSERT INTO mutation_guard VALUES(changes())'),query(env,'DELETE FROM mutation_guard'));
  }else{
    statements.push(query(env,`INSERT INTO assay_notes(id,owner,entry_id,entry_revision,revision,method,booking_id,snapshot_id,content,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`,noteId,user.id,entry.id,...values,time,time));
  }
  statements.push(query(env,'INSERT INTO assay_note_versions VALUES(?,?,?,?,?,?,?)',
    noteId,user.id,entry.id,revision,JSON.stringify(note),reason,time));
  await env.DB.batch(statements);
  return {entry,note};
}

export async function assayNotesRoute(env,user,path,payload,url) {
  const base='/api/assay-notes/',params=url?.searchParams??new URLSearchParams();
  check(path.startsWith(base),'检测接口不存在。',404);
  const route=path.slice(base.length);
  check(!params.has('team_id') && !payload?.team_id,'仅支持本机个人检测记录。',403);
  if(route==='save'||route==='bind'){
    check(plain(payload),'请使用 POST 保存。',405);
    return json(await save(env,user,payload,route==='bind'));
  }
  check(payload===undefined,'请使用 GET 查询。',405);
  if(route==='sources')return json(await sources(env,user,params));
  const match=/^(detail|revision)\/([a-f0-9]{32})(?:\/([1-9]\d*))?$/.exec(route);
  check(route==='list'||route==='options'||match,'检测接口不存在。',404);
  const entry=await getEntry(env,user,params.get('entry'));
  if(route==='list')return json({entry,items:await rows(env,summary+' AND n.entry_id=?'+order,user.id,entry.id)});
  if(route==='options'){
    const id=params.get('note');
    return json(await options(env,user,entry,id ? await getNote(env,user,entry.id,id) : null));
  }
  const note=await getNote(env,user,entry.id,match[2]);
  if(match[1]==='detail'&&!match[3])return json(await detail(env,user,entry,note));
  if(match[1]==='revision'&&match[3]){
    const row=await first(env,`SELECT reason,snapshot FROM assay_note_versions
      WHERE owner=? AND entry_id=? AND note_id=? AND revision=?`,user.id,entry.id,note.id,Number(match[3]));
    check(row,'没有此版本。',404);
    return json({entry,note:JSON.parse(row.snapshot),reason:row.reason});
  }
  throw new AppError(404,'检测接口不存在。');
}
