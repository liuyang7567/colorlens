import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectValues,sheetCsv} from '../engine/web/value-import.mjs';
test('Excel 纯值转表格，保留零、空白、特殊字符与原始行序',()=>{
  const data=sheetCsv([['sample_id','role','od','well'],['A,"1"','sample','0','A1'],['B','sample','0.25']]);
  const rows=inspectValues(data,'OD');
  assert.equal(rows[0].sample_id,'A,"1"');assert.equal(rows[0].od,'0');assert.equal(rows[1].well,'');
  assert.throws(()=>inspectValues(data,'ELISA'));assert.throws(()=>inspectValues(data,'qPCR'));
  assert.throws(()=>sheetCsv([['sample_id',''],['A','1']]));
  assert.throws(()=>sheetCsv([['sample_id'],['A','1']]));
});
test('表格导入按方法校验表头，拒绝重复列、错位与过量数据',()=>{
  assert.equal(inspectValues('sample_id\tgroup\tdelta_ct\nA\tG\t0','qPCR')[0].delta_ct,'0');
  assert.equal(inspectValues('sample_id,role,od,standard_concentration,dilution\nB,blank,0,,','ELISA').length,1);
  assert.throws(()=>inspectValues('sample_id,role,od,od\nA,sample,1,2','OD'));
  assert.throws(()=>inspectValues('sample_id,role,od\nA,1','OD'));
  assert.throws(()=>inspectValues('sample_id,group,delta_ct\n'+'A,G,0\n'.repeat(513),'qPCR'));
});
