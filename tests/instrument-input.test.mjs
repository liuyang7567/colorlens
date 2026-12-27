import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openWorkspace} from '../shell/workspace.mjs';
import {analyzeInstrument as pinned} from '../engine/src/instrument.mjs';
import {analyzeInstrument,parseCsv,prepareElisa,prepareQpcr} from '../engine/src/instrument-input.mjs';
import assays from '../engine/src/assays.json' with {type:'json'};
import {analyzeElisa,elisaDemo} from '../engine/src/elisa.mjs';
import {analyzeQpcr,qpcrDemo} from '../engine/src/qpcr.mjs';
const csv='sample_id,role,well,od\nBlank,blank,A1,0\n"S, ""A""",sample,B1,0.5\n"S, ""A""",sample,B2,0.6';
const tsv='\ufeff sample_id \t role \t well \t od \r\nBlank\tblank\tA1\t0\r\n"S, ""A"""\tsample\tB1\t0.5\r\n"S, ""A"""\tsample\tB2\t0.6';
const input={csv,assay_id:'il6',wavelength:450,reference_wavelength:null,subtract_blank:true,simulated:true};
test('W03 · 与正式引擎全量对照，保留引号、零值和重复孔',()=>{
  const expected=pinned(input,assays);
  assert.deepEqual(analyzeInstrument(input,assays),expected);
  assert.deepEqual(analyzeInstrument({...input,csv:tsv},assays),expected);
  assert.throws(()=>parseCsv('sample_id,role,od, od \nS,sample,1,0'),/重复/);
  assert.throws(()=>parseCsv(tsv+'\r\nx\tsample\tC2'),/列数/);
  assert.throws(()=>analyzeInstrument({...input,csv:tsv.replace('B2','b1')},assays),/孔位重复/);
  const elisa={...elisaDemo('il6'),assumptions_confirmed:true}, q=qpcrDemo();
  assert.deepEqual(analyzeElisa(prepareElisa({...elisa,csv:elisa.csv.replace('sample_id',' sample_id ')}),assays),analyzeElisa(elisa,assays));
  assert.deepEqual(analyzeQpcr(prepareQpcr({...q,csv:q.csv.replace('sample_id',' sample_id ')})),analyzeQpcr(q));
});
test('W03/W05 · 拒绝重复孔后不生成空实验，重新打开快照保留原 TSV',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'cl-values-')),db=join(dir,'workspace.sqlite');
  let ws=openWorkspace(db);
  t.after(async()=>{await ws.close();rmSync(dir,{recursive:true,force:true})});
  async function request(route,data){
    const response=await ws.handle(new Request('colorlens://local/api/'+route,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{}));
    const body=await response.json();
    assert.equal(response.status,200,body.error);
    return body;
  }
  const payload={...input,csv:tsv,filename:'demo.tsv',experiment:{name:'模拟 · 导入'}};
  const initial=await request('flow/index');
  await assert.rejects(request('instrument/export',{...payload,csv:tsv.replace('B2','b1')}),/孔位重复/);
  assert.deepEqual((await request('flow/index')).entries,initial.entries);
  const result=await request('instrument/analyze',payload);
  assert.deepEqual(result,pinned(input,assays));
  const saved=await request('instrument/export',payload);
  await ws.close();ws=openWorkspace(db);
  const restored=await request('restore',{id:saved.id});
  assert.equal(restored.entry_id,saved.entry_id);
  assert.equal(restored.instrument_input.csv,tsv);
  assert.deepEqual(restored.result,result);
});
