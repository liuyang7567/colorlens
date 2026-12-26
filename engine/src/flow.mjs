import {check, first, rows, json} from './common.mjs';
import {identifier} from './lab.mjs';

// Only local, explicit identifiers. No matching on titles or legacy project labels.
// The desktop dispatcher serializes reads with mutations and whole-store backups.
export async function flowIndex(env,user) {
  const projects=await rows(env,'SELECT id,title,stage,revision FROM research_projects WHERE owner=? AND deleted=0 ORDER BY updated_at DESC,id',user.id);
  const entries=await rows(env,`SELECT id, revision, updated_at,
    json_extract(doc,'$.data.title') AS title,json_extract(doc,'$.data.date') AS date,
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
  const bookings=await rows(env,`SELECT b.id,b.device_id,d.code,b.starts_at,b.ends_at,b.status,b.actual_start,b.actual_end
    FROM booking_entry_links l JOIN equipment_bookings b ON b.id=l.booking_id AND b.owner=l.owner
    JOIN equipment_devices d ON d.id=b.device_id AND d.scope=?
    WHERE l.owner=? AND l.entry_id=? ORDER BY b.starts_at DESC`,scope,user.id,id);
  return json({entry,samples,plates,snapshots,bookings});
}
