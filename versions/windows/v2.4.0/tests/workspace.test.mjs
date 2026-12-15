import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openWorkspace,verifySnapshot} from '../shell/workspace.mjs';
const request=(route,payload)=>new Request('colorlens://local/api/'+route,payload?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}:{});
async function api(workspace,path,payload){const res=await workspace.handle(request(path,payload));const body=await res.json();assert.equal(res.status,200,body.error);return body;}

test('笔记在退出后保留，备份可以独立重开，重复备份保留旧文件',async()=>{
  const root=mkdtempSync(join(tmpdir(),'colorlens-test-'));
  const filename=join(root,'work.sqlite'),copy=join(root,'backup.sqlite');
  const w=openWorkspace(filename);
  const entry=await api(w,'notebook/create',{data:{title:'五管演示'}});
  const written=await api(w,'notebook/save',{id:entry.id,revision:entry.revision,data:{...entry.data,body:'合成图，仅供验证'}});
  assert.equal(written.revision,2);
  assert.equal((await w.handle(request('notebook/save',{id:entry.id,revision:entry.revision,data:{...entry.data}}))).status,409);
  const summary=await w.copyTo(copy);assert.equal(summary.entries,1);
  const initial=readFileSync(copy);await assert.rejects(w.copyTo(copy));assert.deepEqual(initial,readFileSync(copy));
  await w.close();assert.equal(verifySnapshot(copy).entries,1);
  for(const file of [filename,copy]){const fresh=openWorkspace(file);const saved=await api(fresh,'notebook/entry/'+entry.id);assert.equal(saved.data.body,'合成图，仅供验证');await fresh.close();}
});
test('本机实验库相互独立，关闭后重开只读取当前实验库',async()=>{
  const left=openWorkspace(':memory:'),right=openWorkspace(':memory:');
  await api(left,'notebook/create',{data:{title:'样例 A'}});
  assert.equal((await api(left,'notebook')).total,1);assert.equal((await api(right,'notebook')).total,0);
  await left.close();await right.close();
});
