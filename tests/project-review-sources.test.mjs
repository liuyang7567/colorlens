import {test} from 'node:test';
import assert from 'node:assert/strict';
import {localDatabase} from '../engine/scripts/local-db.mjs';
import {AppError,uid} from '../engine/src/common.mjs';
import {create as createEntry} from '../engine/src/notebook.mjs';
import {projectWorkbenchRoute} from '../engine/src/project-workbench.mjs';

async function fixture(t){
  const DB=localDatabase(':memory:'),db=DB.raw,env={DB},owner={id:uid()},other={id:uid()};
  t.after(()=>DB.close());
  for(const user of [owner,other]){
    db.prepare('INSERT INTO users(id,username,password,created_at) VALUES(?,?,?,?)').run(user.id,'虚构用户'+user.id,'','2024-02-01');
  }
  const api=async(path,input,user=owner)=>(await projectWorkbenchRoute(env,user,'/api/project-workbench/'+path,input)).json();
  const entry=await createEntry(env,owner,{title:'虚构实验',date:'2024-02-01',body:'虚构正文'});
  const {project:first}=await api('project/create',{title:'虚构课题'});
  const {project}=await api('project/link-entry',{project_id:first.id,revision:first.revision,entry_id:entry.id});
  const scope={project_id:project.id,project_revision:project.revision};
  const [person]=(await api('individual/create',{...scope,label:'虚构个体'})).individuals;
  const [event]=(await api('observation/batch',{...scope,entry_id:entry.id,entry_revision:entry.revision,
    batch_id:uid(),actual_at:'2024-02-15T12:00:00Z',items:[{individual_id:person.id,individual_revision:1,status:'normal'}]})).events;
  const selection={...scope,individual_ids:[person.id],event_ids:[event.id]};
  const preview=async pick=>({...pick,sources:(await api('review/preview',pick)).sources});
  // Commit the competing change after all preflight reads and before the real SQLite batch starts.
  function beforeWrite(sql,...args){
    const commit=DB.batch.bind(DB);
    DB.batch=statements=>{
      DB.batch=commit;
      assert.equal(db.prepare(sql).run(...args).changes,1);
      return commit(statements);
    };
  }
  const state=()=>({
    reviews:db.prepare('SELECT * FROM research_reviews').all(),
    versions:db.prepare('SELECT * FROM research_review_versions').all(),
    usage:db.prepare("SELECT * FROM document_usage WHERE key LIKE 'research-review:%'").all(),
    guards:db.prepare('SELECT * FROM mutation_guard').all()
  });
  return {api,other,scope,entry,person,event,selection,preview,beforeWrite,state};
}

for(const [label,sql] of [
  ['课题换版','UPDATE research_projects SET revision=revision+1'],
  ['个体换版','UPDATE research_individuals SET revision=revision+1'],
  ['事件换版','UPDATE research_events SET revision=revision+1'],
  ['批量观察隐含的实验换版',"UPDATE entries SET doc=json_set(doc,'$.revision',revision+1),revision=revision+1"],
  ['批量观察隐含的实验解除关联','DELETE FROM research_project_entry_links'],
  ['课题归档','UPDATE research_projects SET deleted=1'],
  ['个体归档','UPDATE research_individuals SET deleted=1'],
  ['事件归档','UPDATE research_events SET deleted=1']
]){
  test('复盘事务复核拦截'+label+'，新建和续写均不留下记录、历史或用量',async t=>{
    for(const updating of [false,true]){
      const f=await fixture(t);
      const pick=updating?{...f.selection,date_range:{start:'2024-02-10',end:'2024-02-20'}}:f.selection;
      const request=await f.preview(pick);
      if(updating){
        const {review}=await f.api('review/save',request);
        assert.deepEqual(review.preview.experiments,[]);
        Object.assign(request,{id:review.id,revision:review.revision});
      }
      const before=f.state();
      f.beforeWrite(sql);
      await assert.rejects(f.api('review/save',request),/value=1|mutation_guard/);
      assert.deepEqual(f.state(),before);
    }
  });
}

test('复盘按所选来源核对归属，拒绝跨课题、跨用户和团队请求，不阻断未选记录的变更',async t=>{
  const f=await fixture(t);
  const {project}=await f.api('project/create',{title:'虚构同用户另一课题'});
  const picked=await f.preview(f.selection);
  const denied=(promise,status)=>assert.rejects(promise,e=>e instanceof AppError&&e.status===status);
  await denied(f.api('review/save',picked,f.other),404);
  await denied(f.api('review/save',{...picked,team_id:uid()}),400);
  await denied(f.api('review/preview',{project_id:project.id,event_ids:[f.event.id]}),409);
  const unselected=(await f.api('individual/create',{...f.scope,label:'未选个体'})).individuals.find(i=>i.id!==f.person.id);
  f.beforeWrite('UPDATE research_individuals SET revision=revision+1 WHERE id=?',unselected.id);
  const {review}=await f.api('review/save',picked);
  assert.deepEqual(review.preview.individuals.map(i=>i.individual_id),[f.person.id]);
  const update={id:review.id,revision:review.revision};
  await denied(f.api('review/detail',update,f.other),404);
  await denied(f.api('review/save',{...await f.preview({project_id:project.id}),...update}),409);
  const before=f.state();
  f.beforeWrite('UPDATE research_events SET project_id=? WHERE id=?',project.id,f.event.id);
  await assert.rejects(f.api('review/save',{...picked,...update}),/value=1|mutation_guard/);
  assert.deepEqual(f.state(),before);
});

test('仅选个体的复盘也会在写入时复核所有者，不能用同版本的异主档案替代',async t=>{
  const f=await fixture(t);
  const picked=await f.preview({...f.scope,individual_ids:[f.person.id]});
  const before=f.state();
  f.beforeWrite('UPDATE research_individuals SET owner=? WHERE id=?',f.other.id,f.person.id);
  await assert.rejects(f.api('review/save',picked),/value=1|mutation_guard/);
  assert.deepEqual(f.state(),before);
});
