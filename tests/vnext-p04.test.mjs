import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cleanInput,candidateList,confirmedList,correctionsList,reviewView} from '../engine/src/plate-review.mjs';

const candidateInput=[
  {candidate_id:'candidate-a',well:'a1',sample_id:'S-01',group:'对照',role:'sample',unit:'AU',raw_value:'0.42',parsed_value:0.42,source_row:2},
  {candidate_id:'candidate-b',well:'B2',sample_id:'S-02',group:'处理',role:'sample',unit:'AU',raw_value:'0.84',parsed_value:0.84,source_row:3}
];

function makeInput(overrides={}){
  return {
    entry_id:'entry-a',
    entry_revision:7,
    plate_label:'隔离板次 A',
    source_kind:'manual',
    source_label:'隔离测试输入',
    raw_input:{import_id:'raw-001',rows:[{well:'a1',signal:'0.42'}]},
    candidate_wells:candidateInput,
    confirmed_wells:[{candidate_id:'candidate-a',status:'confirmed',note:'人工确认'}],
    manual_corrections:[{candidate_id:'candidate-a',field:'sample_id',from:'S-old',to:'S-01',reason:'样本编号校正'}],
    ...overrides
  };
}

test('P04 candidate wells normalize valid well formats and reject duplicate IDs or wells',()=>{
  const normalized=candidateList([
    {candidate_id:'c-1',well:'a1',sample_id:'S1'},
    {candidate_id:'c-2',well:'p24',sample_id:'S2'}
  ]);
  assert.deepEqual(normalized.map(item=>item.well),['A1','P24']);
  assert.equal(normalized[0].candidate_id,'c-1');

  assert.throws(
    ()=>candidateList([{candidate_id:'same',well:'A1'},{candidate_id:'same',well:'B1'}]),
    /候选孔编号不能重复/
  );
  assert.throws(
    ()=>candidateList([{candidate_id:'c-1',well:'A1'},{candidate_id:'c-2',well:'a1'}]),
    /同一板次的孔位不能重复/
  );
  assert.throws(()=>candidateList([{candidate_id:'c-1',well:'Q1'}]),/孔位 Q1 无效/);
  assert.throws(()=>candidateList([{candidate_id:'c-1',well:'A25'}]),/孔位 A25 无效/);
  assert.throws(()=>candidateList([{candidate_id:'c-1',well:'A1',parsed_value:'not-a-number'}]),/读数格式错误/);
});

test('P04 confirmed wells can reference only the current candidate set',()=>{
  const candidates=candidateList(candidateInput);
  const confirmed=confirmedList([
    {candidate_id:'candidate-a',status:'confirmed',note:'保留'},
    {candidate_id:'candidate-b',status:'rejected',note:'排除'}
  ],candidates);
  assert.deepEqual(confirmed.map(item=>item.candidate_id),['candidate-a','candidate-b']);
  assert.deepEqual(confirmed.map(item=>item.status),['confirmed','rejected']);
  assert.throws(
    ()=>confirmedList([{candidate_id:'candidate-other',status:'confirmed'}],candidates),
    /确认孔位不属于当前候选集合/
  );
  assert.throws(
    ()=>confirmedList([{candidate_id:'candidate-a'},{candidate_id:'candidate-a'}],candidates),
    /确认孔位不能重复/
  );
});

test('P04 manual corrections accept only the bounded correction fields and candidate IDs',()=>{
  const candidates=candidateList(candidateInput);
  const allowedFields=['well','sample_id','group','raw_value','parsed_value','role','unit'];
  const corrections=correctionsList(
    allowedFields.map((field,index)=>({
      candidate_id:'candidate-a',
      field,
      from:String(index),
      to:String(index+1),
      reason:`修订 ${field}`
    })),
    candidates
  );
  assert.deepEqual(corrections.map(item=>item.field),allowedFields);
  assert.equal(corrections[0].candidate_id,'candidate-a');

  assert.throws(
    ()=>correctionsList([{candidate_id:'candidate-a',field:'plate_label',from:'旧',to:'新'}],candidates),
    /人工修订字段无效/
  );
  assert.throws(
    ()=>correctionsList([{candidate_id:'candidate-other',field:'sample_id',from:'旧',to:'新'}],candidates),
    /人工修订不属于当前候选集合/
  );
});

test('P04 keeps raw input, candidates, confirmations and corrections in separate layers',()=>{
  const rawInput={
    import_id:'raw-002',
    rows:[{well:'a1',signal:'0.42'}],
    source_payload:{candidate_id:'raw-value-only'}
  };
  const cleaned=cleanInput(makeInput({raw_input:rawInput}));

  assert.deepEqual(JSON.parse(cleaned.raw_input),rawInput);
  assert.deepEqual(JSON.parse(cleaned.candidate_wells),cleaned.candidates);
  assert.deepEqual(JSON.parse(cleaned.confirmed_wells),cleaned.confirmed);
  assert.deepEqual(JSON.parse(cleaned.manual_corrections),cleaned.corrections);
  assert.equal(JSON.parse(cleaned.raw_input).rows[0].well,'a1');
  assert.equal(JSON.parse(cleaned.candidate_wells)[0].well,'A1');
  assert.equal(JSON.parse(cleaned.confirmed_wells)[0].status,'confirmed');
  assert.equal(JSON.parse(cleaned.manual_corrections)[0].field,'sample_id');
});

test('P04 restricts source_kind and preserves entry object boundaries',()=>{
  for (const source_kind of ['manual','existing_table','pasted_csv','instrument_import']) {
    assert.doesNotThrow(()=>cleanInput(makeInput({source_kind})));
  }
  assert.throws(()=>cleanInput(makeInput({source_kind:'file_upload'})),/排板来源类型无效/);

  const cleaned=cleanInput(makeInput({
    raw_input:{entry_id:'raw-entry',entry_revision:999,rows:[]}
  }));
  assert.equal('entry_id' in cleaned,false);
  assert.equal('entry_revision' in cleaned,false);

  const view=reviewView({
    id:'review-a',
    entry_id:'entry-a',
    entry_revision:7,
    plate_label:cleaned.plate_label,
    source_kind:cleaned.source_kind,
    source_label:cleaned.source_label,
    raw_input:cleaned.raw_input,
    candidate_wells:cleaned.candidate_wells,
    confirmed_wells:cleaned.confirmed_wells,
    manual_corrections:cleaned.manual_corrections,
    revision:1,
    created_at:'2026-12-23T00:00:00.000Z',
    updated_at:'2026-12-23T00:00:00.000Z'
  });
  assert.equal(view.entry_id,'entry-a');
  assert.equal(view.entry_revision,7);
  assert.equal(view.raw_input.entry_id,'raw-entry');
  assert.equal(view.raw_input.entry_revision,999);
  assert.equal(view.candidate_wells[0].candidate_id,'candidate-a');
});
