import test from 'node:test';
import assert from 'node:assert/strict';
import {photoSampleSelection} from '../src/photo-samples.mjs';

const regions=['R1','R2','R3'].map((id,index)=>({id,x:index*5,y:0,w:5,h:5}));
const image={width:20,height:20};
const control={id:'S1',name:' 对照样本 ',notes:'重复视野',included:true,roi_ids:['R1','R3']};
const excluded={id:'S2',name:'待复核',notes:'遮挡',included:false,roi_ids:['R2']};

test('sample inclusion filters native measurement inputs while preserving all assignments',()=>{
  const result=photoSampleSelection([control,excluded],regions,'R3',image);
  assert.deepEqual(result.measuredRois,[regions[0],regions[2]]);
  assert.deepEqual(result.samples,[{...control,name:'对照样本'},excluded]);
  assert.equal(regions.length,3);
});

test('photo samples reject ambiguous links, excluded controls and invalid excluded geometry',()=>{
  assert.throws(()=>photoSampleSelection([control,{...excluded,roi_ids:['R2','R3']}],regions,'R1',image),/关联/);
  assert.throws(()=>photoSampleSelection([control,excluded],regions,'R2',image),/对照/);
  assert.throws(()=>photoSampleSelection([{...control,included:false},excluded],regions,'R1',image),/至少启用/);
  assert.throws(()=>photoSampleSelection([control,excluded],[regions[0],{...regions[1],x:20},regions[2]],'R1',image),/坐标/);
  assert.throws(()=>photoSampleSelection([control,excluded],regions,'R1',{}),/尺寸/);
});
