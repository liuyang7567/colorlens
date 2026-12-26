import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

const root=resolve(import.meta.dirname,'..');
const index=readFileSync(resolve(root,'engine/web/index.html'),'utf8');
const script=readFileSync(resolve(root,'engine/web/plate-review.js'),'utf8');
const style=readFileSync(resolve(root,'engine/web/plate-review.css'),'utf8');

test('P04 页面已接入分析入口和课题工作台入口',()=>{
  assert.match(index,/id="open-plate-review"/);
  assert.match(index,/id="pwb-open-plate-review"/);
  assert.match(index,/id="plate-review-page"/);
  assert.match(index,/src="\/plate-review\.js"/);
  assert.match(index,/href="\/plate-review\.css"/);
});

test('P04 页面契约包含候选孔位、逐孔确认和人工修订保存路径',()=>{
  for(const id of [
    'plate-review-entry-select','plate-review-record-select','plate-review-candidate-json',
    'plate-review-apply-json','plate-review-candidate-rows','plate-review-save',
    'plate-review-history','plate-review-binding'
  ]) assert.match(index,new RegExp(`id="${id}"`),`缺少 ${id}`);
  assert.match(script,/\/api\/notebook\?trash=false/);
  assert.match(script,/\/api\/plate-review\?entry_id=/);
  assert.match(script,/\/api\/plate-review\/detail\//);
  assert.match(script,/\/api\/plate-review\/revision\//);
  assert.match(script,/\/api\/plate-review\/save/);
  assert.match(script,/confirmed_wells/);
  assert.match(script,/manual_corrections/);
});

test('P04 页面保存前后校验 entry_id、entry_revision 和 revision',()=>{
  assert.match(script,/result\.entry_id !== entryId/);
  assert.match(script,/saved\.entry_id !== entryId/);
  assert.match(script,/expectedRevision/);
  assert.match(script,/currentToken\(token, entryId, reviewId\)/);
  assert.match(script,/entry_id \$\{state\.entryId\} · entry_revision \$\{state\.entryRevision\}/);
  assert.match(style,/\.plate-review-identity/);
});
