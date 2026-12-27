import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openWorkspace} from '../shell/workspace.mjs';
import {localDatabase} from '../engine/scripts/local-db.mjs';
import {samplesRoute} from '../engine/src/samples.mjs';
import {create} from '../engine/src/notebook.mjs';

function fixture(t){
  const ws=openWorkspace(':memory:');
  t.after(()=>ws.close());
  async function api(path,payload,status=200){
    const route=path.includes('/')?path:'samples/'+path;
    const request=new Request('colorlens://local/api/'+route,payload===undefined?{}:{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)
    });
    const response=await ws.handle(request),result=await response.json();
    assert.equal(response.status,status,route+' '+(result.error||''));
    return result;
  }
  const note=()=>api('notebook/create',{data:{title:'虚构记录 · 同名',date:'2026-01-01'}});
  const box=name=>api('box-create',{name,freezer:'模拟库',rack:'虚构区',rows:2,columns:4});
  const preview=data=>api('create-preview',data);
  const list=async()=>(await api('list',{status:'all'})).samples;
  return {api,box,note,preview,list};
}
const tube=(code,fields={})=>({code,name:'虚构部位 '+code,kind:'其他',quantity:'1',unit:'支',...fields});
const link=entry=>({entry_id:entry.id,entry_revision:entry.revision});

test('P03 建档 · 按编号和版本区分同名实验，逐管建立流水与双向关联，保留锁定版本',async t=>{
  const {api,note,box,preview,list}=fixture(t);
  const a=await note(),b=await note(),first=await box('模拟甲'),second=await box('模拟乙');
  const target=await api('notebook/save',{id:b.id,revision:b.revision,data:{...b.data,status:'complete'}});
  const options=await api('entry-options',{});
  assert.deepEqual(options.entries.map(e=>e.id).sort(),[a.id,b.id].sort());
  assert.deepEqual(Object.keys(options.entries[0]).sort(),['date','id','revision','title']);
  const data={...link(target),samples:[
    tube('sim-01',{quantity:'0.123400',unit:'mg',kind:'组织',box_id:first.id,slot:'A1',origin:'虚构来源',batch:'SIM'}),
    tube('sim-02',{quantity:'2',unit:'份',box_id:first.id,slot:'B1'}),
    tube('sim-03',{box_id:second.id,slot:'A1'}),tube('sim-04'),tube('sim-05',{quantity:'0'})
  ]};
  const before=await api('notebook/info'),plan=await preview(data);
  assert.deepEqual(await list(),[]);
  assert.deepEqual(await api('notebook/info'),before);
  assert.equal(plan.entry.id,b.id);
  assert.equal(plan.entry.revision,target.revision);
  assert.equal(plan.samples[0].code,'SIM-01');
  assert.equal(plan.samples[0].quantity,'0.1234');
  assert.equal(plan.samples[3].box_id,null);
  assert.equal(plan.samples[4].slot,null);
  const saved=await api('create-batch',{...data,key:plan.key});
  assert.equal(saved.samples.length,5);
  assert.deepEqual(await api('notebook/entry/'+b.id),target);
  assert.deepEqual((await api('for-note',{entry_id:a.id})).samples,[]);
  const linked=(await api('for-note',{entry_id:b.id})).samples;
  assert.deepEqual(linked.map(s=>s.id).sort(),saved.samples.map(s=>s.id).sort());
  for(const [i,{id}] of saved.samples.entries()){
    const s=await api('detail',{id}),row=plan.samples[i];
    for(const k of ['code','name','kind','quantity','unit','origin','batch','box_id','slot'])assert.equal(s[k],row[k]);
    assert.equal(s.revision,1);
    assert.equal(s.events.length,1);
    const [event]=s.events;
    assert.equal(event.kind,'create');
    assert.equal(event.delta,s.quantity);
    assert.equal(event.balance,s.quantity);
    assert.ok(event.reason.includes(saved.batch));
    assert.equal(event.data.slot,row.slot);
    assert.deepEqual(s.linked_notes.map(e=>e.id),[b.id]);
  }
  assert.equal((await api('box',{id:first.id})).occupants.length,2);
  assert.equal((await api('flow/links?entry='+b.id)).samples.length,5);
});

test('P03 建档 · 逐行校验编号、位置、数量和权限，既有冲突时保留全部原记录',async t=>{
  const {api,box,list}=fixture(t);
  const {id:box_id}=await box('模拟盒');
  const sample=await api('create',tube('OCCUPIED',{box_id,slot:'A2'}));
  const before=await list();
  for(const [fields,status] of [
    [{code:'test'},409],[{code:'occupied'},409],[{name:'  '},400],[{kind:'未知'},400],
    [{quantity:'1.5'},400],[{quantity:'-1'},400],[{unit:'?'},400],[{slot:'A1'},400],
    [{box_id},400],[{box_id,slot:'C1'},400],[{box_id,slot:'A1'},409],[{box_id,slot:'A2'},409],
    [{box_id:'f'.repeat(32),slot:'A1'},404],[{collected_on:'2026-02-30'},400],
    [{team_id:'f'.repeat(32)},400],[{entry_id:'f'.repeat(32)},400]
  ]){
    const result=await api('create-preview',{samples:[tube('TEST',{box_id,slot:'A1'}),tube('T2',fields)]},status);
    assert.match(result.error,/第 2 管/);
  }
  for(const samples of [[],[null],Array.from({length:49},(_,i)=>tube('T'+i))]){
    await api('create-preview',{samples},400);
  }
  await api('create-preview',{samples:[tube('T')],team_id:'a'.repeat(32)},400);
  assert.deepEqual(await list(),before);
  assert.deepEqual(await api('detail',{id:sample.id}),sample);
});

test('P03 建档 · 清单变化、实验替换、旧版本和回收站记录均须重新选择',async t=>{
  const {api,note,preview,list}=fixture(t);
  const a=await note(),b=await note(),samples=[tube('A'),tube('B')];
  const input={samples,...link(a)},plan=await preview(input);
  await api('create-batch',input,409);
  await api('create-preview',{samples,entry_id:a.id},409);
  await api('create-preview',{samples,entry_revision:1},404);
  await api('create-preview',{samples,entry_id:a.id,entry_revision:'1'},409);
  for(const changed of [
    {samples},{...input,...link(b)},{...input,samples:[...samples].reverse()},
    {...input,samples:[samples[0],tube('B',{batch:'CHANGED'})]}
  ])await api('create-batch',{...changed,key:plan.key},409);
  const edited=await api('notebook/save',{id:a.id,revision:a.revision,data:{...a.data,body:'虚构修订'}});
  await api('create-batch',{...input,key:plan.key},409);
  await api('create-batch',{...input,...link(edited),key:plan.key},409);
  const deleted=await api('notebook/action',{id:edited.id,revision:edited.revision,action:'trash'});
  await api('create-preview',{samples,...link(deleted)},409);
  assert.deepEqual((await api('entry-options',{})).entries.map(e=>e.id),[b.id]);
  assert.deepEqual(await list(),[]);
});

test('P03 建档 · 预览后占位冲突整批拒绝，连续两次确认只登记一次，未选择时保持无关联',async t=>{
  const {api,box,list,preview}=fixture(t);
  const {id:box_id}=await box('模拟库位');
  const input={samples:[tube('A'),tube('B',{box_id,slot:'A1'})]};
  const {key}=await preview(input);
  await api('create',tube('C',{box_id,slot:'A1'}));
  await api('create-batch',{...input,key},409);
  assert.deepEqual((await list()).map(s=>s.code),['C']);
  const data={samples:[tube('A'),tube('B')]};
  const payload={...data,key:(await preview(data)).key};
  const [saved]=await Promise.all([api('create-batch',payload),api('create-batch',payload,409)]);
  assert.equal((await list()).length,3);
  for(const {id} of saved.samples){
    const sample=await api('detail',{id});
    assert.equal(sample.events.length,1);
    assert.deepEqual(sample.linked_notes,[]);
    assert.equal(sample.slot,null);
  }
});

test('P03 建档 · 中途触发原有关联上限，已插入的样本、盒位、关联、流水和用量一起回滚',async t=>{
  const {api,box,note,preview,list}=fixture(t);
  const entry=await note(),{id:box_id}=await box('模拟边界');
  for(const [prefix,n] of [['X',48],['Y',48],['Z',3]]){
    const data={...link(entry),samples:Array.from({length:n},(_,i)=>tube(prefix+i))};
    await api('create-batch',{...data,key:(await preview(data)).key});
  }
  const before=await api('notebook/info');
  const data={...link(entry),samples:[tube('T1',{box_id,slot:'A1'}),tube('T2')]};
  const {key}=await preview(data);
  const failure=await api('create-batch',{...data,key},409);
  assert.match(failure.error,/上限/);
  assert.deepEqual(await api('notebook/info'),before);
  assert.equal((await list()).length,99);
  assert.equal((await api('for-note',{entry_id:entry.id})).samples.length,99);
  assert.deepEqual((await api('box',{id:box_id})).occupants,[]);
  assert.equal((await preview(data)).key,key);
});

test('P03 建档 · 跨所有者不可见，写入事务内再次核验实验版本',async t=>{
  const DB=localDatabase(':memory:'),env={DB};
  t.after(()=>DB.close());
  const a={id:'a'.repeat(32),username:'虚构甲'},b={id:'b'.repeat(32),username:'虚构乙'};
  for(const user of [a,b])DB.raw.prepare("INSERT INTO users(id,username,password,created_at) VALUES(?,?,'','2026-01-01')").run(user.id,user.username);
  const entry=await create(env,a,{title:'虚构实验'});
  const route=async(user,path,input)=>(await samplesRoute(env,user,'/api/samples/'+path,input)).json();
  const data={...link(entry),samples:[tube('T1'),tube('T2')]};
  assert.deepEqual((await route(b,'entry-options',{})).entries,[]);
  await assert.rejects(route(b,'create-preview',data),{status:409});
  const {key}=await route(a,'create-preview',data);
  const batch=DB.batch;
  DB.batch=statements=>{
    DB.raw.prepare('UPDATE entries SET revision=revision+1 WHERE id=?').run(entry.id);
    return batch(statements);
  };
  await assert.rejects(route(a,'create-batch',{...data,key}),/value=1/);
  for(const table of ['lab_samples','sample_links','sample_events']){
    assert.equal(DB.raw.prepare('SELECT count(*) AS n FROM '+table).get().n,0);
  }
});
