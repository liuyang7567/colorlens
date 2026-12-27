import {check, first, rows, json} from './common.mjs';
import {prepareTemplate,loadTemplate} from './templates.mjs';
import {prepareEntry} from './notebook.mjs';
import {newEntryLink} from './project-workbench.mjs';
import {samplesRoute} from './samples.mjs';
import {identifier,amount} from './lab.mjs';

// Only local, explicit identifiers. No matching on titles or legacy project labels.
// The desktop dispatcher serializes reads with mutations and whole-store backups.
export async function flowIndex(env,user) {
  const projects=await rows(env,'SELECT id,title,stage,revision FROM research_projects WHERE owner=? AND deleted=0 ORDER BY updated_at DESC,id',user.id);
  const entries=await rows(env,`SELECT id, revision, updated_at,
    json_extract(doc,'$.data.title') AS title,json_extract(doc,'$.data.date') AS date,
    json_extract(doc,'$.data.template_binding.definition.title') AS template,
    json_extract(doc,'$.data.status') AS status FROM entries
    WHERE owner=? AND NOT COALESCE(json_extract(doc,'$.deleted'),0) ORDER BY updated_at DESC,id`,user.id);
  const links=await rows(env,`SELECT l.entry_id,l.project_id FROM research_project_entry_links l
    JOIN entries e ON e.id=l.entry_id AND e.owner=l.owner
    JOIN research_projects p ON p.id=l.project_id AND p.owner=l.owner
    WHERE l.owner=? AND p.deleted=0 AND NOT COALESCE(json_extract(e.doc,'$.deleted'),0)`,user.id);
  const byId=new Map(entries.map(e=>[e.id,Object.assign(e,{projects:[]})]));
  for(const link of links) byId.get(link.entry_id)?.projects.push(link.project_id);
  return json({projects,entries});
}
export async function flowLinks(env,user,value) {
  const id=identifier(value),scope='user:'+user.id;
  const entry=await first(env,`SELECT id,revision,json_extract(doc,'$.data.title') AS title FROM entries
    WHERE owner=? AND id=? AND NOT COALESCE(json_extract(doc,'$.deleted'),0)`,user.id,id);
  check(entry,'找不到这条实验，请重新选择。',404);
  const samples=await rows(env,`SELECT s.id,s.code,s.slot,s.status,b.freezer,b.rack,b.name FROM sample_links l
    JOIN lab_samples s ON s.id=l.sample_id AND s.scope=? LEFT JOIN sample_boxes b ON b.id=s.box_id AND b.scope=s.scope
    WHERE l.owner=? AND l.entry_id=? AND l.active=1 ORDER BY s.code`,scope,user.id,id);
  const plates=await rows(env,`SELECT id,plate_label,revision,updated_at FROM plate_reviews
    WHERE owner=? AND entry_id=? ORDER BY updated_at DESC`,user.id,id);
  const snapshots=await rows(env,`SELECT id,created_at,json_extract(data,'$.experiment.name') AS name FROM analyses
    WHERE owner=? AND entry_id=? ORDER BY created_at DESC`,user.id,id);
  const bookings=await rows(env,`SELECT b.id,b.device_id,d.code,b.starts_at,b.ends_at,b.status,s.started_at,b.actual_start,b.actual_end
    FROM booking_entry_links l JOIN equipment_bookings b ON b.id=l.booking_id AND b.owner=l.owner
    JOIN equipment_devices d ON d.id=b.device_id AND d.scope=?
    LEFT JOIN local_booking_starts s ON s.booking_id=b.id AND s.owner=b.owner
    WHERE l.owner=? AND l.entry_id=? ORDER BY b.starts_at DESC`,scope,user.id,id);
  const observations=await rows(env,`SELECT ev.id,ev.project_id,ev.actual_at,ind.label,
    json_extract(ev.data,'$.status') AS status,json_extract(ev.data,'$.description') AS description,
    json_extract(ev.data,'$.note') AS note FROM research_events ev
    JOIN research_individuals ind ON ind.id=ev.individual_id AND ind.owner=ev.owner AND ind.project_id=ev.project_id
    WHERE ev.owner=? AND ev.deleted=0 AND json_extract(ev.data,'$.source')='batch-observation'
    AND json_extract(ev.data,'$.entry_id')=? ORDER BY ev.actual_at DESC`,user.id,id);
  const usage=await rows(env,`SELECT e.id,e.lot_id,e.created_at,e.delta,l.code,l.unit
    FROM consumption_links c JOIN inventory_events e ON e.id=c.event_id AND e.owner=c.owner
    JOIN inventory_lots l ON l.id=e.lot_id AND l.scope=?
    WHERE c.owner=? AND c.entry_id=? AND e.kind='consume' ORDER BY e.created_at DESC`,scope,user.id,id);
  return json({entry,samples,plates,snapshots,bookings,observations,usage:usage.map(({delta,...item})=>({...item,quantity:amount(-delta)}))});
}

// A single queued request produces one coherent board, including all occupied
// positions. An unrelated or archived neighbour must never appear to be vacant.
export async function flowBoard(env,user){
  const index=await (await flowIndex(env,user)).json();
  const {samples,boxes}=await (await samplesRoute(env,user,'/api/samples/list',{status:'all'})).json();
  const links=await rows(env,`SELECT l.entry_id,l.sample_id FROM sample_links l
    JOIN entries e ON e.id=l.entry_id AND e.owner=l.owner
    JOIN lab_samples s ON s.id=l.sample_id AND s.scope=?
    WHERE l.owner=? AND l.active=1 AND NOT COALESCE(json_extract(e.doc,'$.deleted'),0)`,'user:'+user.id,user.id);
  const notes=await rows(env,`SELECT n.id,n.entry_id,n.method,n.snapshot_id,json_extract(n.content,'$.title') title,n.updated_at
    FROM assay_notes n JOIN entries e ON e.id=n.entry_id AND e.owner=n.owner
    WHERE n.owner=? AND NOT COALESCE(json_extract(e.doc,'$.deleted'),0) ORDER BY n.updated_at DESC,n.id`,user.id);
  return json({...index,samples,boxes,links,notes});
}

// Resolve a checked library version on the local service. Never use submitted
// template values, completion state, raw bindings or legacy labels for ownership.
export async function flowCreate(env,user,input){
  check(input?.template_ref && typeof input.template_ref.id==='string' &&
    Number.isSafeInteger(input.template_ref.revision),'请明确选择模板和版本。');
  const record=await loadTemplate(env,user,input.template_ref.id,input.template_ref.revision);
  check(!record.archived,'模板已归档，请刷新列表。',409);
  check(!input.project_id || Number.isSafeInteger(input.project_revision),'请重新确认课题版本。',409);
  const statements=[];
  let binding={id:record.id,revision:record.revision,sha256:record.sha256,source:'library',definition:record.definition};
  if(input.copy_title!==undefined){
    const prepared=await prepareTemplate(env,user,{...record.definition,title:input.copy_title});
    binding=prepared.binding;
    statements.push(...prepared.statements);
  }
  const {entry,statement}=await prepareEntry(env,user,{title:input.title,date:input.date},binding);
  statements.push(statement);
  if(input.project_id)statements.push(...await newEntryLink(env,user,input.project_id,input.project_revision,entry));
  await env.DB.batch(statements);
  return json(entry);
}
