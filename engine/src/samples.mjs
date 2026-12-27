import {AppError,check,text,uid,now,first,rows,query,json,sha} from './common.mjs';
import {maximumQuantity as maximum,identifier,quantity,amount,code,scope,storedScope,scopeGuard,current} from './lab.mjs';
import {detail} from './notebook.mjs';

const units=['µL','mL','mg','g','支','份'];
const kinds=['组织','细胞','血清/血浆','核酸','蛋白','菌株','其他'];
const guard=env=>[query(env,'INSERT INTO mutation_guard VALUES(changes())'),query(env,'DELETE FROM mutation_guard')];
function metadata(input){
  check(kinds.includes(input.kind),'样本类别无效。');const collected=text(input.collected_on??'',10,'采集日期');check(!collected||/^\d{4}-\d{2}-\d{2}$/.test(collected)&&!Number.isNaN(Date.parse(collected))&&new Date(collected).toISOString().slice(0,10)===collected,'采集日期无效。');
  return {name:text(input.name,120,'样本名称',true).trim(),kind:input.kind,origin:text(input.origin??'',200,'来源'),batch:text(input.batch??'',100,'批次'),collected_on:collected,notes:text(input.notes??'',4000,'样本备注')};
}
async function sampleRow(env,user,id,write=false){const sample=await first(env,'SELECT * FROM lab_samples WHERE id=?',identifier(id));check(sample,'样本不存在或没有权限。',404);return {sample,access:await storedScope(env,user,sample.scope,write)};}
async function placement(env,access,boxId,slot){
  if(boxId===undefined||boxId===null||boxId===''){check(slot===undefined||slot===null||slot==='','未选冻存盒时不能填写孔位。');return {box_id:null,slot:null};}
  const box=await first(env,'SELECT * FROM sample_boxes WHERE id=? AND scope=?',identifier(boxId),access.key);check(box,'冻存盒不存在或不属于当前空间。',404);
  check(typeof slot==='string'&&/^[A-P](?:[1-9]|1\d|2[0-4])$/.test(slot)&&slot.charCodeAt(0)-65<box.rows&&Number(slot.slice(1))<=box.columns,'孔位超出盒尺寸，使用 A1、B2 等坐标。');return {box_id:box.id,slot};
}
function summary(sample){return {id:sample.id,code:sample.code,name:sample.name??JSON.parse(sample.metadata).name,kind:sample.kind??JSON.parse(sample.metadata).kind,unit:sample.unit,quantity:amount(sample.quantity),parent_id:sample.parent_id,box_id:sample.box_id,slot:sample.slot,revision:sample.revision,status:sample.status};}
function eventStatement(env,user,sample,kind,delta,reason,relatedId=null,previous=null){
  const data={...summary(sample),metadata:JSON.parse(sample.metadata),related_id:relatedId,previous:previous?summary(previous):null};
  return query(env,'INSERT INTO sample_events VALUES(?,?,?,?,?,?,?,?,?,?,?)',uid(),sample.id,user.id,user.display_name||user.username,sample.revision,kind,delta,sample.quantity,JSON.stringify(data),reason,now());
}
function insertStatement(env,sample){return query(env,'INSERT INTO lab_samples VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',sample.id,sample.scope,sample.creator,sample.code,sample.unit,sample.quantity,sample.metadata,sample.parent_id,sample.box_id,sample.slot,sample.revision,sample.status,sample.created_at,sample.updated_at);}
async function registration(env,access,input){
  check(units.includes(input.unit),'样本单位无效。');
  const placed=await placement(env,access,input.box_id,input.slot);
  return {code:code(input.code),unit:input.unit,quantity:quantity(input.quantity,input.unit),
    metadata:JSON.stringify(metadata(input)),...placed};
}
function newSample(user,access,fields,created=now()){
  return {id:uid(),scope:access.key,creator:user.id,...fields,parent_id:null,revision:1,status:'active',created_at:created,updated_at:created};
}
function updateStatements(env,sample,previous){return [query(env,'UPDATE lab_samples SET quantity=?,metadata=?,box_id=?,slot=?,revision=?,status=?,updated_at=? WHERE id=? AND scope=? AND revision=?',sample.quantity,sample.metadata,sample.box_id,sample.slot,sample.revision,sample.status,sample.updated_at,sample.id,sample.scope,previous.revision),...guard(env)];}
async function view(env,user,id){
  const {sample,access}=await sampleRow(env,user,id),parent=sample.parent_id?await first(env,'SELECT id,code FROM lab_samples WHERE id=? AND scope=?',sample.parent_id,access.key):null;
  const events=await rows(env,'SELECT id,owner,actor_name,revision,kind,delta,balance,data,reason,created_at FROM sample_events WHERE sample_id=? ORDER BY revision',id);
  return {...summary(sample),...JSON.parse(sample.metadata),team_id:access.team?.id??null,workspace:access.team?.name??'我的私有样本',role:access.role,parent,created_at:sample.created_at,updated_at:sample.updated_at,
    box:sample.box_id?await first(env,'SELECT * FROM sample_boxes WHERE id=? AND scope=?',sample.box_id,access.key):null,
    children:(await rows(env,'SELECT * FROM lab_samples WHERE parent_id=? AND scope=? ORDER BY created_at',id,access.key)).map(summary),
    events:events.map(event=>({...event,delta:amount(event.delta),balance:amount(event.balance),data:JSON.parse(event.data)})),
    linked_notes:await rows(env,`SELECT entries.id,json_extract(entries.doc,'$.data.title') AS title,json_extract(entries.doc,'$.deleted') AS deleted
      FROM sample_links JOIN entries ON entries.id=entry_id WHERE sample_id=? AND sample_links.owner=? AND entries.owner=? AND active=1 ORDER BY sample_links.created_at`,id,user.id,user.id)};
}
// Revalidate the complete plan inside a serialized workspace request before changing any slot.
async function moveBatch(env,user,input,commit){
  const access=await scope(env,user,input.team_id,true);
  check(!access.team,'批量移位仅用于本机个人台账。',403);
  const reason=text(input.reason,800,'移位原因',true).trim();
  check(Array.isArray(input.moves)&&input.moves.length>=1&&input.moves.length<=48,'每批请选择 1 到 48 管。');
  const ids=new Set(),targets=new Set(),plan=[],time=now();
  for(const move of input.moves){
    const id=identifier(move?.id);
    check(!ids.has(id),'同一管不能重复选择。');ids.add(id);
    const previous=await first(env,'SELECT * FROM lab_samples WHERE id=? AND scope=?',id,access.key);
    check(previous&&previous.status==='active','所选样本不存在、已归档或不属于本机台账。',409);
    current(previous,move.revision);
    const target=await placement(env,access,identifier(move.box_id),move.slot);
    const key=target.box_id+'/'+target.slot;
    check(!targets.has(key),'多管指向同一盒位，请检查目标孔。',409);targets.add(key);
    check(previous.box_id!==target.box_id||previous.slot!==target.slot,previous.code+' 的位置没有改变。');
    plan.push({previous,sample:{...previous,...target,revision:previous.revision+1,updated_at:time}});
  }
  for(const {sample} of plan){
    const occupant=await first(env,'SELECT id FROM lab_samples WHERE box_id=? AND slot=?',sample.box_id,sample.slot);
    check(!occupant||ids.has(occupant.id),sample.slot+' 已被其他样本占用，本批未移位。',409);
  }
  const moves=plan.map(({previous,sample})=>({id:previous.id,revision:previous.revision,
    from_box:previous.box_id,from_slot:previous.slot,box_id:sample.box_id,slot:sample.slot}));
  const key=JSON.stringify({moves,reason});
  if(!commit)return json({moves,key});
  check(input.key===key,'移位清单已变化，请重新预览。',409);
  const statements=[...scopeGuard(env,user,access)];
  // Temporarily vacate only the selected slots inside the same transaction, allowing swaps.
  for(const {previous} of plan)statements.push(
    query(env,"UPDATE lab_samples SET box_id=NULL,slot=NULL WHERE id=? AND scope=? AND revision=? AND status='active'",
      previous.id,access.key,previous.revision),...guard(env));
  const batch=uid().slice(0,10);
  for(const {previous,sample} of plan)statements.push(...updateStatements(env,sample,previous),
    eventStatement(env,user,sample,'move',0,'批量移位 '+batch+' · '+reason,null,previous));
  await env.DB.batch(statements);
  return json({moves,batch});
}
const entryFields=`id,revision,json_extract(doc,'$.data.title') AS title,json_extract(doc,'$.data.date') AS date`;
const activeEntry="owner=? AND COALESCE(json_extract(doc,'$.deleted'),0)=0";
async function batchEntry(env,user,input){
  if(input.entry_id==null&&input.entry_revision==null)return null;
  const id=identifier(input.entry_id);
  const entry=await first(env,`SELECT ${entryFields} FROM entries WHERE ${activeEntry} AND id=?`,user.id,id);
  check(entry&&entry.revision===input.entry_revision,'所选实验已更新或不可用，请刷新实验列表并重新选择。',409);
  return entry;
}

// The preview describes only persisted fields. Allocate IDs at commit and let
// the existing unique constraints protect retries as well as late conflicts.
async function createBatch(env,user,input,commit){
  const access=await scope(env,user,input.team_id,true);
  check(!access.team,'批量建档仅用于本机个人台账。',403);
  check(Array.isArray(input.samples)&&input.samples.length>=1&&input.samples.length<=48,'每批可登记 1 到 48 管。');
  const entry=await batchEntry(env,user,input);
  const codes=new Set(),slots=new Set(),plan=[];
  for(const [index,item] of input.samples.entries()){
    try{
      check(item&&typeof item==='object'&&!Array.isArray(item),'请填写样本资料。');
      check(item.team_id==null&&item.entry_id==null&&item.entry_revision==null,'请在本批统一选择个人实验。');
      const fields=await registration(env,access,item);
      check(!codes.has(fields.code),'本批编号 '+fields.code+' 重复。',409);
      codes.add(fields.code);
      check(!await first(env,'SELECT 1 FROM lab_samples WHERE scope=? AND code=?',access.key,fields.code),
        '编号 '+fields.code+' 已登记，请核对现有样本。',409);
      if(fields.box_id){
        const key=fields.box_id+'/'+fields.slot;
        check(!slots.has(key),'本批重复使用同一盒位 '+fields.slot+'。',409);
        slots.add(key);
        check(!await first(env,'SELECT 1 FROM lab_samples WHERE box_id=? AND slot=?',fields.box_id,fields.slot),
          '盒位 '+fields.slot+' 已被占用。',409);
      }
      plan.push(fields);
    }catch(error){
      if(error instanceof AppError)throw new AppError(error.status,`第 ${index+1} 管 · ${error.message}`);
      throw error;
    }
  }
  const key=await sha(JSON.stringify({scope:access.key,entry,plan}));
  if(!commit){
    const samples=plan.map(({metadata,quantity,...fields})=>({...fields,...JSON.parse(metadata),quantity:amount(quantity)}));
    return json({entry,samples,key});
  }
  check(input.key===key,'建档清单或关联实验已变化，请重新预览。',409);
  const statements=[...scopeGuard(env,user,access)];
  if(entry)statements.push(
    query(env,`INSERT INTO mutation_guard SELECT EXISTS(SELECT 1 FROM entries WHERE ${activeEntry} AND id=? AND revision=?)`,
      user.id,entry.id,entry.revision),query(env,'DELETE FROM mutation_guard'));
  const batch=uid().slice(0,10),created=now();
  const samples=plan.map(fields=>newSample(user,access,fields,created));
  for(const sample of samples){
    statements.push(insertStatement(env,sample),eventStatement(env,user,sample,'create',sample.quantity,'批量建档 '+batch+' · 首次登记'));
    if(entry)statements.push(query(env,'INSERT INTO sample_links VALUES(?,?,?,?,?)',sample.id,user.id,entry.id,1,created));
  }
  try{await env.DB.batch(statements);}
  catch(error){
    if(!error.message?.includes('SAMPLE_LIMIT'))throw error;
    throw new AppError(409,'样本或实验关联数量已达上限，本批未登记。');
  }
  return json({entry,batch,samples:samples.map(summary)});
}
export async function samplesRoute(env,user,path,payload){
  const input=payload??{};
  if(path==='/api/samples')return json({units,kinds,workspaces:[{team_id:null,name:'我的私有样本',role:'owner'},...(await rows(env,`SELECT teams.id AS team_id,teams.name,team_members.role FROM teams JOIN team_members ON team_id=teams.id
    JOIN users founder ON founder.id=teams.owner WHERE user_id=? AND founder.disabled=0 ORDER BY teams.created_at DESC`,user.id))]});
  if(path==='/api/samples/move-preview'||path==='/api/samples/move-batch')return moveBatch(env,user,input,path.endsWith('/move-batch'));
  if(path==='/api/samples/entry-options'){
    await scope(env,user,input.team_id);
    return json({entries:await rows(env,`SELECT ${entryFields} FROM entries WHERE ${activeEntry} ORDER BY updated_at DESC,id`,user.id)});
  }
  if(path==='/api/samples/create-preview'||path==='/api/samples/create-batch')return createBatch(env,user,input,path.endsWith('/create-batch'));
  if(path==='/api/samples/list'){
    const access=await scope(env,user,input.team_id),search=text(input.q??'',200,'搜索词').trim(),status=input.status??'active';check(['active','archived','all'].includes(status),'筛选状态无效。');
    const samples=await rows(env,`SELECT id,code,unit,quantity,parent_id,box_id,slot,revision,status,json_extract(metadata,'$.name') AS name,json_extract(metadata,'$.kind') AS kind FROM lab_samples
      WHERE scope=? AND (?='all' OR status=?) AND instr(lower(code||metadata),lower(?))>0 ORDER BY updated_at DESC`,access.key,status,status,search);
    return json({role:access.role,workspace:access.team?.name??'我的私有样本',samples:samples.map(summary),boxes:await rows(env,'SELECT * FROM sample_boxes WHERE scope=? ORDER BY created_at DESC',access.key)});
  }
  if(path==='/api/samples/box'){
    const box=await first(env,'SELECT * FROM sample_boxes WHERE id=?',identifier(input.id));check(box,'冻存盒不存在或没有权限。',404);await storedScope(env,user,box.scope);
    return json({box,occupants:(await rows(env,'SELECT * FROM lab_samples WHERE box_id=? ORDER BY slot',box.id)).map(summary)});
  }
  if(path==='/api/samples/box-create'){
    const access=await scope(env,user,input.team_id,true);check(!access.team||input.consent===true,'请确认向整个团队登记冻存位置。');
    check(Number.isSafeInteger(input.rows)&&input.rows>=1&&input.rows<=16&&Number.isSafeInteger(input.columns)&&input.columns>=1&&input.columns<=24,'盒尺寸须为 1–16 行、1–24 列。');
    const freezer=text(input.freezer,100,'冰箱/库位',true).trim().normalize('NFC'),rack=text(input.rack,60,'架/层',true).trim().normalize('NFC'),name=text(input.name,100,'盒名称',true).trim().normalize('NFC'),id=uid();
    await env.DB.batch([...scopeGuard(env,user,access),query(env,'INSERT INTO sample_boxes VALUES(?,?,?,?,?,?,?,?,?,?,?)',id,access.key,user.id,freezer,rack,name,text(input.storage_condition??'',60,'声明保存条件'),input.rows,input.columns,JSON.stringify([freezer,rack,name].map(value=>value.toUpperCase())),now())]);return json({id});
  }
  if(path==='/api/samples/create'){
    const access=await scope(env,user,input.team_id,true);check(!access.team||input.consent===true,'请确认向整个团队登记样本；私人实验不会随之公开。');
    const sample=newSample(user,access,await registration(env,access,input));
    await env.DB.batch([...scopeGuard(env,user,access),insertStatement(env,sample),eventStatement(env,user,sample,'create',sample.quantity,'首次登记；数量为用户申报值。')]);return json(await view(env,user,sample.id));
  }
  if(path==='/api/samples/detail'||path==='/api/samples/archive'){const result=await view(env,user,input.id);return json(path.endsWith('/archive')?{schema:'colorlens-sample-1',exported_at:now(),notice:'单样本现状与流水，包含当前用户自己的实验关联；不是全空间备份，不包含原实验或附件。',sample:result}:result);}
  if(path==='/api/samples/for-note'){
    await detail(env,user,input.entry_id);
    const samples=await rows(env,`SELECT lab_samples.* FROM sample_links JOIN lab_samples ON lab_samples.id=sample_id WHERE sample_links.owner=? AND entry_id=? AND active=1 AND
      (scope=? OR EXISTS(SELECT 1 FROM team_members JOIN teams ON teams.id=team_id JOIN users founder ON founder.id=teams.owner
      WHERE 'team:'||teams.id=lab_samples.scope AND user_id=? AND founder.disabled=0)) ORDER BY lab_samples.updated_at DESC`,user.id,input.entry_id,'user:'+user.id,user.id);
    return json({samples:samples.map(summary)});
  }
  if(path==='/api/samples/link'){
    const {sample,access}=await sampleRow(env,user,input.id),entry=await detail(env,user,input.entry_id);
    // Older local callers omitted the sample revision. New callers must send it
    // so a page holding an earlier sample state cannot change its associations
    // after a consume, move, correction, or aliquot has advanced the sample.
    if(input.revision!==undefined)current(sample,input.revision);
    check(typeof input.active==='boolean','请选择建立或解除自己的关联。');check(!input.active||!entry.deleted,'回收站记录不能建立新关联。',409);
    check(input.active||await first(env,'SELECT 1 FROM sample_links WHERE sample_id=? AND owner=? AND entry_id=?',sample.id,user.id,entry.id),'自己的关联不存在。',404);
    await env.DB.batch([...scopeGuard(env,user,access),...input.active?[query(env,'INSERT INTO mutation_guard SELECT CASE WHEN EXISTS(SELECT 1 FROM entries WHERE id=? AND owner=? AND revision=?) THEN 1 ELSE 0 END',entry.id,user.id,entry.revision),query(env,'DELETE FROM mutation_guard')]:[],query(env,'INSERT INTO sample_links VALUES(?,?,?,?,?) ON CONFLICT(sample_id,owner,entry_id) DO UPDATE SET active=excluded.active',sample.id,user.id,entry.id,Number(input.active),now())]);return json(await view(env,user,sample.id));
  }
  if(path==='/api/samples/action'||path==='/api/samples/aliquot'){
    const {sample:previous,access}=await sampleRow(env,user,input.id,true);current(previous,input.revision);const reason=text(input.reason,2000,'操作原因',true).trim(),sample={...previous,revision:previous.revision+1,updated_at:now()};
    if(path==='/api/samples/aliquot'){
      check(previous.status==='active','归档样本不能分装。',409);const transferred=quantity(input.quantity,previous.unit);check(transferred>0&&transferred<=previous.quantity,'分装数量须大于零，且不能超过余量。');
      const placed=await placement(env,access,input.box_id,input.slot),child={...previous,id:uid(),creator:user.id,code:code(input.code),quantity:transferred,metadata:JSON.stringify({...JSON.parse(previous.metadata),name:text(input.name,120,'分装样本名称',true).trim()}),parent_id:previous.id,...placed,revision:1,created_at:now(),updated_at:now()};sample.quantity-=transferred;
      await env.DB.batch([...scopeGuard(env,user,access),...updateStatements(env,sample,previous),eventStatement(env,user,sample,'aliquot',-transferred,reason,child.id,previous),insertStatement(env,child),eventStatement(env,user,child,'create',transferred,reason,previous.id)]);return json(await view(env,user,child.id));
    }
    const action=input.action;check(['edit','consume','add','correct','move','retire','restore'].includes(action),'样本操作无效。');check(previous.status==='active'||action==='restore','样本已归档，请先恢复。',409);
    if(action==='restore'){check(previous.status==='archived','只有归档样本可以恢复。',409);sample.status='active';}
    else if(action==='edit')sample.metadata=JSON.stringify(metadata(input));
    else if(action==='move'){Object.assign(sample,await placement(env,access,input.box_id,input.slot));check(sample.box_id!==previous.box_id||sample.slot!==previous.slot,'位置没有改变。');}
    else if(action==='retire'){check(previous.quantity===0,'请先按真实情况记录领用或盘点，将余量归零后再归档。');sample.status='archived';sample.box_id=null;sample.slot=null;}
    else{const value=quantity(input.quantity,previous.unit);check(action==='correct'||value>0,'入/出库数量须大于零。');sample.quantity=action==='correct'?value:previous.quantity+(action==='consume'?-value:value);check(sample.quantity>=0&&sample.quantity<=maximum,'领用超出余量，或入库后超过数量上限。');check(sample.quantity!==previous.quantity,'数量没有改变。');}
    await env.DB.batch([...scopeGuard(env,user,access),...updateStatements(env,sample,previous),eventStatement(env,user,sample,action,sample.quantity-previous.quantity,reason,null,previous)]);return json(await view(env,user,sample.id));
  }
  check(false,'接口不存在。',404);
}
