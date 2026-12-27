import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openWorkspace} from '../shell/workspace.mjs';
import {readFileSync} from 'node:fs';

function setup(t){
  const ws=openWorkspace(':memory:');
  t.after(()=>ws.close());
  return async(route,body,status=200)=>{
    const r=await ws.handle(new Request('colorlens://local/api/'+route,body?{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
    }:{}));
    const data=await r.json();
    assert.equal(r.status,status,route+' '+(data.error||''));
    return data;
  };
}
test('工作台 · 同名课题只按所选编号关联，另存个人模板只保留框架',async t=>{
  const api=setup(t);
  const {project}=await api('project-workbench/project/create',{title:'模拟课题'});
  await api('project-workbench/project/create',{title:project.title});
  const input={template_ref:{id:'builtin-blot',revision:1},project_id:project.id,project_revision:1,
    title:'模拟记录',date:'2026-12-04',copy_title:'个人框架',template_values:{target:'故意混入的旧值'},body:'旧笔记'};
  const entry=await api('flow/create',input);
  assert.equal(entry.data.template_binding.definition.title,input.copy_title);
  assert.equal(entry.data.template_values.target,'');
  assert.equal(entry.data.body,'');
  assert.ok(entry.data.template_checks.every(v=>!v));
  const board=await api('flow/board');
  assert.deepEqual(board.entries[0].projects,[project.id]);
  assert.equal(board.entries[0].template,input.copy_title);
  assert.equal(board.projects.find(p=>p.id===project.id).revision,2);
  const templates=await api('templates');
  assert.equal(templates.items.filter(x=>x.builtin).length,8);
  assert.equal(templates.items.find(x=>!x.builtin).sha256,entry.data.template_binding.sha256);
  await api('flow/create',input,409);
  await api('flow/create',{...input,project_revision:undefined},409);
  await api('flow/create',{...input,project_revision:2,date:'2026-02-30'},400);
  await api('flow/create',{...input,template_ref:{id:'builtin-blot',revision:2}},404);
  assert.equal((await api('flow/board')).entries.length,1);
  assert.equal((await api('templates')).items.length,templates.items.length);
  const ref={id:entry.data.template_binding.id,revision:1};
  await api('templates/archive',ref);
  await api('flow/create',{template_ref:ref},409);
  assert.equal((await api('notebook/entry/'+entry.id)).data.template_binding.sha256,entry.data.template_binding.sha256);
});
test('工作台 · 冻存位置、补记与实验使用同一组编号，解除关联后不留旧入口',async t=>{
  const api=setup(t);
  const draft={title:'同名记录',template_ref:{id:'builtin-od',revision:1}};
  const a=await api('flow/create',draft),b=await api('flow/create',draft);
  const box=await api('samples/box-create',{freezer:'模拟',rack:'R1',name:'A',rows:8,columns:8});
  let item=await api('samples/create',{code:'SIM-07',unit:'份',quantity:'1',kind:'其他',name:'模拟',box_id:box.id,slot:'D6'});
  item=await api('samples/link',{id:item.id,revision:item.revision,entry_id:b.id,active:true});
  await api('assay-notes/save',{entry_id:a.id,entry_revision:a.revision,method:'flow'});
  const board=await api('flow/board');
  assert.deepEqual(board.links,[{entry_id:b.id,sample_id:item.id}]);
  assert.equal(board.notes[0].entry_id,a.id);
  assert.equal(board.samples[0].slot,'D6');
  assert.equal(board.boxes[0].id,board.samples[0].box_id);
  await api('samples/link',{id:item.id,revision:item.revision,entry_id:b.id,active:false});
  assert.deepEqual((await api('flow/board')).links,[]);
});

test('工作台 · 未关联样本的实验不会默认落到空盒',()=>{
  const source=readFileSync(new URL('../engine/web/studio-flow.js',import.meta.url),'utf8');
  assert.match(source,/boxes\.find\(b=>b\.id===selectedBox\)\|\|boxes\.find\(b=>b\.id===focus\?\.box_id\)\|\|\s*boxes\.find\(b=>samples\.some\(item=>item\.box_id===b\.id\)\)\|\|boxes\[0\]/);
});
