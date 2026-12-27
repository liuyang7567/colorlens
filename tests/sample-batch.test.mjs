import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openWorkspace} from '../shell/workspace.mjs';
test('P03 · 预览不落库，重复孔、占用孔和旧版本整批拒绝，交换盒位保留逐管历史',async t=>{
  const ws=openWorkspace(':memory:');t.after(()=>ws.close());
  async function api(route,data,expected=200){
    const res=await ws.handle(new Request('colorlens://local/api/samples/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}));
    const body=await res.json();assert.equal(res.status,expected,route+' '+(body.error||''));return body;
  }
  const box=await api('box-create',{freezer:'演示',rack:'模拟区',name:'SIM',rows:3,columns:4,storage_condition:'模拟'});
  const sample=(code,slot)=>api('create',{code,unit:'支',quantity:'1',name:'模拟样本',kind:'其他',box_id:box.id,slot});
  const a=await sample('A','A1'),b=await sample('B','A2');
  await sample('C','A3');
  const plan=(one,two)=>({reason:'模拟交换位置',moves:[{id:a.id,revision:1,box_id:box.id,slot:one},{id:b.id,revision:1,box_id:box.id,slot:two}]});
  const read=s=>api('detail',{id:s.id});
  await api('move-preview',plan('B1','B1'),409);
  await api('move-preview',plan('B1','A3'),409);
  await api('move-preview',plan('B1','A5'),400);
  const swap=plan('A2','A1'),prior=plan('B1','B2');
  const {key}=await api('move-preview',swap),extra=await api('move-preview',prior);
  await api('move-batch',{...prior,key},409);
  await api('move-batch',{...swap,reason:'更改原因',key},409);
  assert.deepEqual(await read(a),a);assert.deepEqual(await read(b),b);
  await api('move-batch',{...swap,key});
  const first=await read(a),second=await read(b);
  assert.equal(first.slot,'A2');assert.equal(second.slot,'A1');
  assert.equal(first.events.at(-1).data.previous.slot,'A1');
  assert.deepEqual(first.events[0],a.events[0]);assert.equal(first.quantity,a.quantity);
  assert.equal(first.events.at(-1).reason,second.events.at(-1).reason);
  await api('move-batch',{...prior,key:extra.key},409);
  assert.deepEqual(await read(a),first);assert.deepEqual(await read(b),second);
});
