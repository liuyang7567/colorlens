import {test} from 'node:test';
import assert from 'node:assert/strict';
import referenceAssays from '../engine/src/assays.json' with {type:'json'};
import {analyzeInstrument,parseCsv} from '../engine/src/instrument-input.mjs';
import {analyzeElisa,elisaDemo} from '../engine/src/elisa.mjs';
import {analyzeQpcr,qpcrDemo} from '../engine/src/qpcr.mjs';

test('W03 OD accepts CSV, TSV and zero readings without silently filling missing values',()=>{
  const csv='sample_id,role,well,od,reference_od,standard_concentration\nBlank,blank,A1,0,,\nS1,sample,A2,0.5,,';
  const tsv=csv.replaceAll(',', '\t');
  const comma=analyzeInstrument({assay_id:'il6',wavelength:450,reference_wavelength:null,subtract_blank:false,simulated:true,csv},referenceAssays);
  const tab=analyzeInstrument({assay_id:'il6',wavelength:450,reference_wavelength:null,subtract_blank:false,simulated:true,csv:tsv},referenceAssays);
  assert.deepEqual(tab.rows,comma.rows);
  assert.equal(tab.rows[0].od,0);
  assert.throws(()=>analyzeInstrument({assay_id:'il6',wavelength:450,reference_wavelength:null,subtract_blank:false,simulated:true,csv:'sample_id\trole\tod\nS1\tsample\t'},referenceAssays),/OD/);
});

test('W03 qPCR keeps technical repeats under one sample ID and rejects undetermined or zero Ct',()=>{
  const demo=qpcrDemo();
  const repeated={...demo,csv:'sample_id,group,target,delta_ct\nC1,对照组,IL6,6\nC1,对照组,IL6,6.2\nT1,处理组,IL6,4'};
  const result=analyzeQpcr(repeated);
  assert.equal(result.rows.find(row=>row.sample_id==='C1').technical_n,2);
  assert.throws(()=>analyzeQpcr({...demo,input_type:'ct',csv:'sample_id,group,target,ct_target,ct_reference\nC1,对照组,IL6,0,20'}),/大于 0/);
  assert.throws(()=>analyzeQpcr({...demo,csv:'sample_id,group,target,delta_ct\nC1,对照组,IL6,Undetermined'}),/有限数值/);
});

test('W03 ELISA recomputation preserves the shared input rules and leaves out-of-range results empty',()=>{
  const input=elisaDemo('il6');
  const result=analyzeElisa({...input,assumptions_confirmed:true},referenceAssays);
  const high=result.groups.find(group=>group.sample_id==='Too-high');
  assert.equal(high.concentration,null);
  assert.match(high.warnings.join('；'),/未外推/);
  assert.equal(result.unit,'pg/mL');
  assert.equal(result.wavelength,450);
});
