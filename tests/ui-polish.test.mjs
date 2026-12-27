import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');

test('Flow 预览 3 UI 打磨：提示对比度、危险语义、暗色眼镜与读数回看响应式',()=>{
  const precision=read('engine/web/precision.css');
  assert.match(precision,/body \.toast\{color:var\(--ink\)/);
  assert.match(precision,/\.button\.danger\{background:var\(--error-solid/);
  assert.match(read('engine/web/optics.css'),/html\[data-workbench-theme=dark\] #lens/);
  assert.match(read('engine/web/studio-flow.css'),/body dialog\.st-readback \.studio-text/);
  assert.match(read('engine/web/studio-flow.css'),/@media\(max-width:900px\)\{\.st-readback section\{grid-template-columns:1fr\}/);
  assert.match(read('engine/web/plate-review.css'),/var\(--error, #963f3b\)/);
  assert.doesNotMatch(read('engine/web/sample-batch.css'),/var\(--orange\)/);
  assert.match(read('engine/web/action-dialog.mjs'),/confirm\.className = 'button ' \+ \(tone === 'danger'/);
  const html=read('engine/web/index.html');
  assert.match(html,/<section><h2>外观与布局<\/h2><label class="flow-glass-setting">/);
  assert.match(html,/<button class="button secondary" id="note-backup-export"/);
  assert.doesNotMatch(read('engine/web/samples.mjs'),/负责人 \/ 私有所有者/);
  assert.doesNotMatch(read('engine/web/inventory.mjs'),/负责人 \/ 私有所有者/);
  assert.match(read('engine/web/reading-photo.js'),/当前仍是未归档草稿/);
});

test('Flow 预览 3 全界面巡检修复契约：暗色列表、弹窗名称、可读提示与命令关闭',()=>{
  const css=read('engine/web/studio-flow.css');
  assert.match(css,/html\[data-workbench-theme\] #main-workspace \.project-workbench-list-item\{background:color-mix\(in srgb,var\(--paper\) 94%,var\(--green\) 6%\)/);
  assert.match(css,/html\[data-workbench-theme=dark\] #main-workspace \.project-workbench-list-item/);
  assert.match(css,/minmax\(24px,1fr\)|#analysis-view \.operation-status:not\(:empty\)\{color:var\(--muted\)\}/);
  const precision=read('engine/web/precision.css');
  assert.match(precision,/\.dialog-description,#export-dialog>p/);
  assert.match(precision,/data-workbench-theme=light\] body \.sidebar \.workbench-nav-group>summary/);
  const html=read('engine/web/index.html');
  assert.match(html,/<dialog id="note-history-dialog" aria-labelledby="note-history-title"/);
  assert.match(html,/<dialog id="note-attachment-dialog" aria-labelledby="note-attachment-title"/);
  assert.match(html,/<dialog id="export-dialog" aria-labelledby="export-title"/);
  assert.match(read('engine/web/research-workbench.js'),/event\.key === "Escape"\) \{ event\.preventDefault\(\); event\.stopPropagation\(\); dialog\.close\(\); \}/);
  assert.match(read('engine/web/studio-flow.js'),/minmax\(24px,1fr\)/);
  assert.match(read('engine/web/plate-review.css'),/minmax\(220px, 1\.8fr\) minmax\(180px, 1fr\)/);
});
