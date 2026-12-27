import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildPreview} from '../engine/src/project-workbench.mjs';

const root=dirname(dirname(fileURLToPath(import.meta.url)));

test('P01/P02/P06 checklist uses the object IDs for each selection type',async()=>{
  const source=await readFile(join(root,'engine','web','research-workbench.js'),'utf8');
  assert.match(source,/const checklistId = \{\s*entry: item => item\.entry_id,\s*individual: item => item\.id,\s*event: item => item\.id\s*\};/s);
  assert.match(source,/checklist\("pwb-review-entries",\(state\.detail\?\.entries\|\|\[\]\)\.filter\(item=>!item\.deleted\),"entry",state\.reviewSelection\.entry_ids/);
  assert.match(source,/checklist\("pwb-review-individuals"[\s\S]*?"individual",/);
  assert.match(source,/checklist\("pwb-review-events"[\s\S]*?"event",/);
});

test('P01/P02/P06 preview keeps selected entry, individual, and event boundaries aligned',()=>{
  const project={id:'project-1',revision:3,stage:'active',title:'隔离课题',objective:'目标',plan:'方案',tags:JSON.stringify(['demo'])};
  const selected={
    entries:[{id:'entry-1',doc:JSON.stringify({title:'实验甲',date:'2026-12-23',kind:'general',status:'draft'}),revision:2}],
    individuals:[{id:'individual-1',revision:4,sample_id:'sample-1'}],
    events:[
      {id:'event-1',revision:2,individual_id:'individual-1',kind:'observation',planned_at:'',actual_at:'2026-12-23',recorded_at:'2026-12-23',sample_id:'sample-1',data:JSON.stringify({value:1})},
      {id:'event-2',revision:2,individual_id:'other-individual',kind:'observation',planned_at:'',actual_at:'2026-12-23',recorded_at:'2026-12-23',sample_id:'',data:JSON.stringify({value:2})}
    ]
  };
  const preview=buildPreview(project,selected,'2026-12-23T00:00:00.000Z');
  assert.equal(preview.experiments[0].entry_id,'entry-1');
  assert.equal(preview.individuals[0].individual_id,'individual-1');
  assert.equal(preview.individuals[0].event_count,1);
  assert.equal(preview.events[0].event_id,'event-1');
  assert.equal(preview.events[1].event_id,'event-2');
});
