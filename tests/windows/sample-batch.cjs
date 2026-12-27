'use strict';
// Isolated development-window regression for P03 batch sample creation.
// Run with CL_FLOW_DEV=1 and NODE_PATH pointing at Playwright 1.62.1.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');

const {start, root, exe, sleep} = require('./window.cjs');
const dev = process.env.CL_FLOW_DEV === '1';
assert(dev || (process.env.CL_EXE && path.isAbsolute(process.env.CL_EXE)), 'Use CL_FLOW_DEV=1 or an absolute CL_EXE');

const out = process.env.CL_SAMPLE_BATCH_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'colorlens-sample-batch-'));
fs.mkdirSync(out, {recursive: true});
const profile = path.join(out, 'profile');
process.env.TMP = process.env.TEMP = path.join(out, 'temp');
fs.mkdirSync(process.env.TEMP, {recursive: true});
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const report = {
  ok: false,
  synthetic: true,
  mode: dev ? 'dev' : 'packaged',
  output_directory: out,
  steps: [],
  layout: [],
  requests: {},
  expected_conflicts: [],
  artifacts: {}
};
const save = () => fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
function step(message) {
  report.steps.push(message);
  console.log(message);
  save();
}

async function main() {
  if (dev) {
    report.artifacts.cloud = hash(path.join(root, 'bundle/cloud.js'));
    report.artifacts.sample_batch_css = hash(path.join(root, 'bundle/sample-batch.css'));
  }
  const app = await start(out, profile);
  const {p, ctx} = app;
  const at = selector => p.locator(selector);
  const click = selector => at(selector).click();
  const wait = (fn, arg) => p.waitForFunction(fn, arg, {timeout: 8000});
  async function shot(name) {
    const target = path.join(out, name + '.png');
    for (let attempt = 1; ; attempt++) {
      try {
        await p.screenshot({path: target, scale: 'css', animations: 'disabled', timeout: 20000});
        return;
      } catch (error) {
        if (attempt >= 2 || !/Timeout/i.test(String(error))) throw error;
        await sleep(600);
      }
    }
  }
  const rawApi = (route, payload) => p.evaluate(async ({route, payload}) => {
    if (location.origin !== 'colorlens://local') throw Error('Unexpected origin');
    const response = await fetch('/api/' + route, payload === undefined ? {cache: 'no-store'} : {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload)
    });
    const body = await response.json();
    return {status: response.status, body};
  }, {route, payload});
  async function api(route, payload, status = 200) {
    const result = await rawApi(route, payload);
    assert.equal(result.status, status, route + ' ' + (result.body.error || ''));
    return result.body;
  }

  const createBatchResponses = [];
  const unexpectedResponses = [];
  p.on('response', response => {
    const pathname = new URL(response.url()).pathname;
    if (pathname === '/api/samples/create-batch') createBatchResponses.push(response.status());
    if (response.status() >= 400 && ![409].includes(response.status())) unexpectedResponses.push([response.status(), pathname]);
  });

  let cleanClose = false;
  try {
    await ctx.setOffline(true);
    await p.setViewportSize({width: 1440, height: 900});
    await wait(() => typeof window.ColorLensCloud?.api === 'function' && window.COLORLENS?.user &&
      document.documentElement.dataset.workspaceView === 'notebook' && typeof window.ColorLensNotebook?.openEntry === 'function');
    assert.equal(new URL(p.url()).host, 'local');

    const entrySourceV1 = await api('notebook/create', {data: {
      title: '模拟 · 同名来源实验', body: '虚构记录，仅用于 P03 隔离窗口回归。', date: '2026-12-27',
      kind: 'research', tags: ['模拟数据']
    }});
    const entrySourceV2 = await api('notebook/save', {
      id: entrySourceV1.id, revision: entrySourceV1.revision,
      data: {...entrySourceV1.data, body: '模拟修订版本 2。'}
    });
    const entryNamesake = await api('notebook/create', {data: {
      title: '模拟 · 同名来源实验', body: '同名对照，虚构记录。', date: '2026-12-27',
      kind: 'research', tags: ['模拟数据']
    }});
    const box1 = await api('samples/box-create', {
      freezer: '模拟冰箱', rack: '模拟架甲', name: '模拟盒甲', storage_condition: '模拟 -80 °C', rows: 4, columns: 6
    });
    const box2 = await api('samples/box-create', {
      freezer: '模拟冰箱', rack: '模拟架乙', name: '模拟盒乙', storage_condition: '模拟液氮气相', rows: 4, columns: 6
    });
    assert.deepEqual((await api('samples/list', {status: 'all'})).samples, []);

    // The real host entry is visible on the private writable samples page.
    await click('#nav-samples');
    await wait(() => document.documentElement.dataset.workspaceView === 'samples');
    await at('#sample-batch-new').waitFor({state: 'visible'});
    assert.equal(await at('#sample-batch-new').isEnabled(), true);
    assert.equal(await p.evaluate(() => document.getElementById('sample-batch-new').closest('.workspace-page')?.id), 'samples-page');
    await shot('01-entry');

    // Without a source context, unlinked is displayed explicitly and never guessed.
    await click('#sample-batch-new');
    const dialog = at('#sample-batch-dialog[open]');
    await dialog.waitFor();
    await wait(() => !document.querySelector('#sample-batch-entry').disabled && document.querySelectorAll('#sample-batch-entry option').length > 1);
    assert.equal(await at('#sample-batch-entry').inputValue(), '');
    assert.equal(await at('#sample-batch-source').innerText(), '本批不关联实验');
    assert.equal(await at('#sample-batch-source').getAttribute('data-state'), 'unlinked');
    const firstRow = at('#sample-batch-rows .sb-row').nth(0);
    await at('#sample-batch-rows .sb-row').nth(1).locator(':scope > button').click();
    assert.equal(await at('#sample-batch-rows .sb-row').count(), 1);
    await firstRow.locator('[name=code]').fill('SIM-KEEP');
    await firstRow.locator('[name=name]').fill('模拟 · 取消时保留输入');
    await firstRow.locator('[name=quantity]').fill('1');

    // Declining discard confirmation keeps the dialog and every typed value.
    await click('#sample-batch-cancel');
    await at('#note-action-dialog[open]').waitFor();
    assert.equal(await at('#note-action-title').innerText(), '放弃本批输入');
    await click('#note-action-cancel');
    await at('#note-action-dialog').waitFor({state: 'hidden'});
    assert.equal(await dialog.isVisible(), true);
    assert.equal(await firstRow.locator('[name=code]').inputValue(), 'SIM-KEEP');

    // Searching for an unavailable namesake clears the selection to the required
    // placeholder; preview rejects locally and keeps every typed value.
    await at('#sample-batch-query').fill('模拟 · 不存在的实验');
    assert.equal(await at('#sample-batch-entry').inputValue(), '?');
    assert.match(await at('#sample-batch-source').innerText(), /请重新选择实验/);
    await click('#sample-batch-preview');
    await wait(() => document.getElementById('sample-batch-message').textContent.includes('请核对关联实验'));
    assert.equal(await dialog.isVisible(), true);
    assert.equal(await firstRow.locator('[name=name]').inputValue(), '模拟 · 取消时保留输入');
    assert.deepEqual((await api('samples/list', {status: 'all'})).samples, []);

    // Accepting discard closes without writing.
    await click('#sample-batch-cancel');
    await at('#note-action-dialog[open]').waitFor();
    await click('#note-action-confirm');
    await at('#sample-batch-dialog').waitFor({state: 'detached'});
    assert.deepEqual((await api('samples/list', {status: 'all'})).samples, []);
    step('真实入口可见；未选实验须显式选择；取消确认拒绝/接受均保留或清空且未落库');

    // Open the real source experiment, then use its real hand-off into samples.
    assert.equal(await p.evaluate(id => window.ColorLensNotebook.openEntry(id), entrySourceV2.id), true);
    await wait(id => document.getElementById('flow-select')?.dataset.entryId === id, entrySourceV2.id);
    await click('#note-more-tools summary');
    await p.evaluate(() => document.getElementById('note-link-sample').click());
    await wait(() => document.documentElement.dataset.workspaceView === 'samples');
    await at('#sample-batch-new').waitFor({state: 'visible'});
    await wait(() => document.getElementById('sample-context').textContent.includes('模拟 · 同名来源实验'));
    await click('#sample-batch-new');
    await dialog.waitFor();
    await wait(id => !document.getElementById('sample-batch-entry').disabled &&
      document.getElementById('sample-batch-entry').value === id, entrySourceV2.id);
    assert.match(await at('#sample-batch-entry option:checked').innerText(), new RegExp(entrySourceV2.id.slice(0, 8) + '.*版本 2'));
    assert.equal(await at('#sample-batch-source').getAttribute('data-state'), 'linked');
    assert.match(await at('#sample-batch-source').innerText(), new RegExp('编号 ' + entrySourceV2.id + ' · 版本 2'));
    assert.equal(await at('#sample-batch-entry option').count(), 4); // placeholder + unlinked + two namesakes

    // Three tubes with distinct metadata and per-row locations; one stays unplaced.
    await click('#sample-batch-add');
    const rows = at('#sample-batch-rows .sb-row');
    assert.equal(await rows.count(), 3);
    assert.match(await at('#sample-batch-count').innerText(), /^3 \/ 48/);
    const values = [
      {code: 'sim-liver-01', name: '模拟肝组织', kind: '组织', quantity: '1.250000', unit: 'mg', box: box1.id, slot: 'a1'},
      {code: 'SIM-SERUM-02', name: '模拟血清', kind: '血清/血浆', quantity: '0.500000', unit: 'mL', box: box2.id, slot: 'B2'},
      {code: 'SIM-PENDING-03', name: '模拟待定位组织', kind: '核酸', quantity: '3', unit: '支', box: '', slot: ''}
    ];
    for (const [index, value] of values.entries()) {
      const row = rows.nth(index);
      await row.locator('[name=code]').fill(value.code);
      await row.locator('[name=name]').fill(value.name);
      await row.locator('[name=kind]').selectOption(value.kind);
      await row.locator('[name=quantity]').fill(value.quantity);
      await row.locator('[name=unit]').selectOption(value.unit);
      await row.locator('[name=box_id]').selectOption(value.box);
      if (value.box) {
        assert.equal(await row.locator('[name=slot]').isEnabled(), true);
        await row.locator('[name=slot]').fill(value.slot);
      } else {
        assert.equal(await row.locator('[name=slot]').isDisabled(), true);
        assert.equal(await row.locator('[name=box_id] option:checked').innerText(), '待定位');
      }
    }
    await click('#sample-batch-dialog .sb-common summary');
    await at('.sb-common [name=origin]').fill('模拟来源（虚构）');
    await at('.sb-common [name=batch]').fill('SIM-BATCH-01');
    await at('.sb-common [name=collected_on]').fill('2026-12-27');

    async function layout(label) {
      const measured = await p.evaluate(() => {
        const current = document.querySelector('#sample-batch-dialog[open]');
        const rect = current.getBoundingClientRect();
        const body = current.querySelector('.sb-body');
        const overflowing = [...current.querySelectorAll('.sb-row, .sb-link, .sb-toolbar')]
          .filter(node => node.scrollWidth > node.clientWidth + 1)
          .map(node => ({class: node.className, scroll: node.scrollWidth, client: node.clientWidth}));
        const style = getComputedStyle(current);
        return {
          viewport: [innerWidth, innerHeight],
          rect: {left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height},
          document_overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          body_overflow: body.scrollWidth - body.clientWidth,
          control_overflow: overflowing,
          display: style.display,
          color_scheme: style.colorScheme,
          background: style.backgroundColor,
          color: style.color,
          button_color: getComputedStyle(current.querySelector('#sample-batch-preview')).color,
          field_background: getComputedStyle(current.querySelector('.sb-common input')).backgroundColor,
          row_columns: getComputedStyle(current.querySelector('.sb-row')).gridTemplateColumns,
          css_loaded: !!document.querySelector('link[href="/sample-batch.css"]') &&
            [...document.styleSheets].some(sheet => sheet.href?.endsWith('/sample-batch.css') && sheet.cssRules.length > 20)
        };
      });
      report.layout.push({label, ...measured});
      assert.equal(measured.css_loaded, true, label + ' CSS');
      assert.equal(measured.display, 'flex', label + ' dialog display');
      assert(measured.rect.left >= -1 && measured.rect.top >= -1 &&
        measured.rect.right <= measured.viewport[0] + 1 && measured.rect.bottom <= measured.viewport[1] + 1, label + ' dialog bounds');
      assert(measured.document_overflow <= 1, label + ' document overflow');
      assert(measured.body_overflow <= 1, label + ' dialog body overflow');
      assert.deepEqual(measured.control_overflow, [], label + ' row/control overflow');
      return measured;
    }
    const wide = await layout('edit-1440x900');
    await shot('02-edit-1440');
    await p.setViewportSize({width: 1024, height: 680});
    await sleep(100);
    await layout('edit-1024x680');
    await shot('03-edit-1024');
    await p.setViewportSize({width: 900, height: 600});
    await sleep(100);
    await layout('edit-900x600');
    await p.setViewportSize({width: 1440, height: 900});
    await sleep(100);

    // A source edit while the dialog is open rejects preview, preserves all input,
    // and forces an explicit choice of the new revision.
    const entrySourceV3 = await api('notebook/save', {
      id: entrySourceV2.id, revision: entrySourceV2.revision,
      data: {...entrySourceV2.data, body: '模拟修订版本 3（批内冲突）。'}
    });
    await click('#sample-batch-preview');
    await wait(() => document.getElementById('sample-batch-message').dataset.error !== undefined &&
      document.getElementById('sample-batch-message').textContent.includes('所选实验已更新或不可用'));
    assert.equal(await at('#sample-batch-editor').isVisible(), true);
    assert.equal(await at('#sample-batch-review').isHidden(), true);
    for (const [index, value] of values.entries()) {
      assert.equal(await rows.nth(index).locator('[name=code]').inputValue(), value.code);
      assert.equal(await rows.nth(index).locator('[name=name]').inputValue(), value.name);
      assert.equal(await rows.nth(index).locator('[name=box_id]').inputValue(), value.box);
      if (value.slot) assert.equal(await rows.nth(index).locator('[name=slot]').inputValue(), value.slot);
    }
    await shot('04-stale-preview-preserves-input');
    assert.deepEqual((await api('samples/list', {status: 'all'})).samples, []);
    report.expected_conflicts.push('预览时来源实验由 v2 更新到 v3');

    await click('#sample-batch-reload');
    await wait(() => !document.getElementById('sample-batch-entry').disabled &&
      document.getElementById('sample-batch-entry').value === '?');
    assert.equal(await at('#sample-batch-source').getAttribute('data-state'), 'warning');
    assert.match(await at('#sample-batch-source').innerText(), /请重新选择实验/);
    assert.equal(await rows.nth(0).locator('[name=code]').inputValue(), values[0].code);
    await at('#sample-batch-entry').selectOption(entrySourceV2.id);
    assert.match(await at('#sample-batch-source').innerText(), /版本 3/);
    assert.equal(await at('#sample-batch-source').getAttribute('data-state'), 'linked');

    await click('#sample-batch-preview');
    await at('#sample-batch-review').waitFor({state: 'visible'});
    await at('#sample-batch-save:enabled').waitFor();
    assert.match(await at('#sample-batch-review .sb-target').innerText(), new RegExp('编号 ' + entrySourceV2.id + ' · 版本 3'));
    const summary = await at('#sample-batch-review .sb-summary').innerText();
    for (const expected of ['3 管', '已指定位置 2 管', '待定位 1 管', '来源 模拟来源（虚构）', '批次 SIM-BATCH-01', '采集日期 2026-12-27']) {
      assert(summary.includes(expected), 'plan summary missing ' + expected);
    }
    const reviewRows = at('#sample-batch-review tbody tr');
    assert.equal(await reviewRows.count(), 3);
    const expectedRows = [
      ['SIM-LIVER-01', '模拟肝组织', '组织', '1.25 mg', '模拟冰箱 / 模拟架甲 / 模拟盒甲 / A1'],
      ['SIM-SERUM-02', '模拟血清', '血清/血浆', '0.5 mL', '模拟冰箱 / 模拟架乙 / 模拟盒乙 / B2'],
      ['SIM-PENDING-03', '模拟待定位组织', '核酸', '3 支', '待定位']
    ];
    for (const [index, expected] of expectedRows.entries()) {
      const cells = await reviewRows.nth(index).locator('td').allInnerTexts();
      assert.deepEqual(cells, expected);
    }
    await layout('review-1440x900');
    await shot('05-preview-1440');

    // Explicitly force both theme tokens so the check does not depend on the OS theme.
    const originalTheme = await p.evaluate(() => ({
      theme: document.documentElement.dataset.workbenchTheme,
      opaque: document.documentElement.dataset.opaque
    }));
    await p.evaluate(() => {
      document.documentElement.dataset.workbenchTheme = 'light';
      document.documentElement.dataset.opaque = 'false';
    });
    await sleep(100);
    const light = await layout('review-light-1440x900');
    await shot('06a-preview-light');
    await p.evaluate(() => {
      document.documentElement.dataset.workbenchTheme = 'dark';
      document.documentElement.dataset.opaque = 'true';
    });
    await sleep(100);
    const dark = await layout('review-dark-1440x900');
    assert.equal(light.color_scheme, 'light');
    assert.equal(dark.color_scheme, 'dark');
    assert.notEqual(dark.background, light.background);
    assert.notEqual(dark.color, light.color);
    assert.notEqual(dark.field_background, light.field_background);
    await shot('06b-preview-dark');
    await p.evaluate(original => {
      if (original.theme === undefined) delete document.documentElement.dataset.workbenchTheme;
      else document.documentElement.dataset.workbenchTheme = original.theme;
      if (original.opaque === undefined) delete document.documentElement.dataset.opaque;
      else document.documentElement.dataset.opaque = original.opaque;
    }, originalTheme);

    // Another edit after preview must reject the whole commit and preserve input.
    const entrySourceV4 = await api('notebook/save', {
      id: entrySourceV3.id, revision: entrySourceV3.revision,
      data: {...entrySourceV3.data, body: '模拟修订版本 4（确认前过期）。'}
    });
    await click('#sample-batch-save');
    await wait(() => document.getElementById('sample-batch-message').dataset.error !== undefined &&
      document.getElementById('sample-batch-message').textContent.includes('所选实验已更新或不可用'));
    assert.equal(await at('#sample-batch-editor').isVisible(), true);
    assert.equal(await at('#sample-batch-review').isHidden(), true);
    assert.equal(await rows.nth(2).locator('[name=name]').inputValue(), '模拟待定位组织');
    assert.deepEqual((await api('samples/list', {status: 'all'})).samples, []);
    report.expected_conflicts.push('确认时来源实验由 v3 更新到 v4');

    await click('#sample-batch-reload');
    await wait(() => !document.getElementById('sample-batch-entry').disabled &&
      document.getElementById('sample-batch-entry').value === '?');
    await at('#sample-batch-entry').selectOption(entrySourceV2.id);
    assert.match(await at('#sample-batch-source').innerText(), /版本 4/);
    await click('#sample-batch-preview');
    await at('#sample-batch-save:enabled').waitFor();
    report.requests.first_batch_before_confirm = createBatchResponses.slice();
    await p.evaluate(() => {
      const button = document.getElementById('sample-batch-save');
      button.click();
      button.click();
    });
    await at('#sample-batch-dialog').waitFor({state: 'detached'});
    await wait(() => document.getElementById('samples-status').textContent.includes('已登记 3 管') &&
      document.getElementById('samples-status').textContent.includes('已关联实验“模拟 · 同名来源实验”'));
    assert.deepEqual(createBatchResponses, [409, 200]);

    const status = await at('#samples-status').innerText();
    assert.match(status, /已登记 3 管 · 批次 [a-f0-9]{10} · 已关联实验“模拟 · 同名来源实验”。/);
    const listText = await at('#sample-list').innerText();
    for (const code of ['SIM-LIVER-01', 'SIM-SERUM-02', 'SIM-PENDING-03']) assert(listText.includes(code), 'current list missing ' + code);
    await wait(() => ['SIM-LIVER-01', 'SIM-SERUM-02', 'SIM-PENDING-03'].every(code =>
      document.getElementById('note-sample-links').textContent.includes(code)));
    assert.equal(await at('#sample-list .template-card').count(), 3);
    const forNote = await api('samples/for-note', {entry_id: entrySourceV2.id});
    assert.deepEqual(forNote.samples.map(item => item.code).sort(), ['SIM-LIVER-01', 'SIM-PENDING-03', 'SIM-SERUM-02']);
    const savedList = (await api('samples/list', {status: 'all'})).samples;
    assert.equal(savedList.length, 3);
    const byCode = new Map(savedList.map(item => [item.code, item]));
    for (const [code, expected] of [
      ['SIM-LIVER-01', {name: '模拟肝组织', kind: '组织', quantity: '1.25', unit: 'mg', box_id: box1.id, slot: 'A1'}],
      ['SIM-SERUM-02', {name: '模拟血清', kind: '血清/血浆', quantity: '0.5', unit: 'mL', box_id: box2.id, slot: 'B2'}],
      ['SIM-PENDING-03', {name: '模拟待定位组织', kind: '核酸', quantity: '3', unit: '支', box_id: null, slot: null}]
    ]) {
      const detail = await api('samples/detail', {id: byCode.get(code).id});
      for (const [key, value] of Object.entries(expected)) assert.equal(detail[key], value, code + ' ' + key);
      assert.equal(detail.origin, '模拟来源（虚构）');
      assert.equal(detail.batch, 'SIM-BATCH-01');
      assert.equal(detail.collected_on, '2026-12-27');
      assert.equal(detail.revision, 1);
      assert.equal(detail.events.length, 1);
      assert.equal(detail.events[0].kind, 'create');
      assert.deepEqual(detail.linked_notes.map(item => item.id), [entrySourceV2.id]);
    }
    await shot('07-after-success');
    await wait(id => window.ColorLensNotebook.getEntry()?.id === id &&
      document.getElementById('note-sample-links').textContent.includes('SIM-LIVER-01'), entrySourceV2.id);
    step('来源 v2 显式带入；v3 预览过期与 v4 确认过期均整批拒绝并保留输入；重选后双击只写一批');

    // Reopening while the local context is stale must not silently relink.
    await click('#sample-batch-new');
    await dialog.waitFor();
    await wait(() => !document.getElementById('sample-batch-entry').disabled &&
      document.getElementById('sample-batch-entry').value === '?');
    assert.match(await at('#sample-batch-source').innerText(), /请重新选择实验/);
    assert.match(await at('#sample-batch-message').innerText(), /来源实验已变化/);
    await at('#sample-batch-entry').selectOption('');
    assert.equal(await at('#sample-batch-source').getAttribute('data-state'), 'unlinked');
    assert.equal(await at('#sample-batch-source').innerText(), '本批不关联实验');

    // Explicitly unlinked batch, with a late slot conflict that must roll back as one unit.
    const raceRows = at('#sample-batch-rows .sb-row');
    assert.equal(await raceRows.count(), 2);
    const raceValues = [
      {code: 'SIM-RACE-01', name: '模拟未定位对照', quantity: '2', unit: '支', box: '', slot: ''},
      {code: 'SIM-RACE-02', name: '模拟晚到冲突', quantity: '1', unit: '支', box: box1.id, slot: 'C3'}
    ];
    for (const [index, value] of raceValues.entries()) {
      const row = raceRows.nth(index);
      await row.locator('[name=code]').fill(value.code);
      await row.locator('[name=name]').fill(value.name);
      await row.locator('[name=kind]').selectOption('其他');
      await row.locator('[name=quantity]').fill(value.quantity);
      await row.locator('[name=unit]').selectOption(value.unit);
      if (value.box) {
        await row.locator('[name=box_id]').selectOption(value.box);
        await row.locator('[name=slot]').fill(value.slot);
      }
    }
    await click('#sample-batch-preview');
    await at('#sample-batch-save:enabled').waitFor();
    assert.equal(await at('#sample-batch-review .sb-target').innerText(), '本批不关联实验');
    const occupant = await api('samples/create', {
      code: 'SIM-OCCUPY', name: '模拟预先占位', kind: '其他', quantity: '1', unit: '支', box_id: box1.id, slot: 'C3'
    });
    await click('#sample-batch-save');
    await wait(() => document.getElementById('sample-batch-message').dataset.error !== undefined &&
      document.getElementById('sample-batch-message').textContent.includes('第 2 管') &&
      document.getElementById('sample-batch-message').textContent.includes('已被占用'));
    assert.equal(await at('#sample-batch-editor').isVisible(), true);
    assert.equal(await raceRows.nth(0).locator('[name=code]').inputValue(), 'SIM-RACE-01');
    assert.equal(await raceRows.nth(1).locator('[name=slot]').inputValue(), 'C3');
    assert.equal((await api('samples/list', {status: 'all'})).samples.length, 4);
    await shot('08-conflict-preserves-input');
    report.expected_conflicts.push('预览后盒位 C3 被新样本占用');

    await raceRows.nth(1).locator('[name=slot]').fill('C4');
    await click('#sample-batch-preview');
    await at('#sample-batch-save:enabled').waitFor();
    assert.equal(await at('#sample-batch-review .sb-target').innerText(), '本批不关联实验');
    await click('#sample-batch-save');
    await at('#sample-batch-dialog').waitFor({state: 'detached'});
    await wait(() => document.getElementById('samples-status').textContent.startsWith('已登记 2 管 · 批次 '));
    assert.deepEqual(createBatchResponses, [409, 200, 409, 200]);
    const finalList = (await api('samples/list', {status: 'all'})).samples;
    assert.equal(finalList.length, 6);
    const finalCodes = finalList.map(item => item.code).sort();
    assert.deepEqual(finalCodes, ['SIM-LIVER-01', 'SIM-OCCUPY', 'SIM-PENDING-03', 'SIM-RACE-01', 'SIM-RACE-02', 'SIM-SERUM-02']);
    report.requests.create_batch = createBatchResponses.slice();
    const linked = await api('samples/for-note', {entry_id: entrySourceV2.id});
    assert.deepEqual(linked.samples.map(item => item.code).sort(), ['SIM-LIVER-01', 'SIM-PENDING-03', 'SIM-SERUM-02']);
    const raceOne = await api('samples/detail', {id: finalList.find(item => item.code === 'SIM-RACE-01').id});
    const raceTwo = await api('samples/detail', {id: finalList.find(item => item.code === 'SIM-RACE-02').id});
    assert.equal(raceOne.box_id, null);
    assert.equal(raceOne.slot, null);
    assert.deepEqual(raceOne.linked_notes, []);
    assert.equal(raceTwo.box_id, box1.id);
    assert.equal(raceTwo.slot, 'C4');
    assert.deepEqual(raceTwo.linked_notes, []);
    const occupied = await api('samples/detail', {id: occupant.id});
    assert.equal(occupied.slot, 'C3');
    assert.equal((await api('samples/box', {id: box1.id})).occupants.length, 3);

    // Return to the actual notebook page and verify the source association panel.
    assert.equal(await p.evaluate(id => window.ColorLensNotebook.openEntry(id), entrySourceV2.id), true);
    await wait(() => document.documentElement.dataset.workspaceView === 'notebook');
    await wait(id => window.ColorLensNotebook.getEntry()?.id === id &&
      document.getElementById('note-sample-links').textContent.includes('SIM-SERUM-02'), entrySourceV2.id);
    const panel = await at('#note-sample-links').innerText();
    for (const code of ['SIM-LIVER-01', 'SIM-SERUM-02', 'SIM-PENDING-03']) assert(panel.includes(code));
    assert(!panel.includes('SIM-RACE-01'));
    assert(!panel.includes('SIM-RACE-02'));
    await shot('09-source-panel');

    cleanClose = true;
    step('晚到占位冲突整批拒绝且保留输入；改孔后未关联批入账；当前列表与来源实验关联面板同步');
  } catch (error) {
    await shot('failure').catch(() => {});
    report.failure = String(error.stack || error);
    report.page = await p.evaluate(() => ({
      hash: location.hash,
      text: document.body.innerText.slice(0, 1600),
      dialog: document.querySelector('dialog[open]')?.innerText
    })).catch(() => null);
    throw error;
  } finally {
    if (!cleanClose && app.cmd.exitCode === null) app.cmd.kill();
    report.closed = await app.close();
    report.request_errors = app.network.filter(([status]) => status >= 400);
    const keptErrors = [...app.errors];
    // Each deliberately provoked conflict (preview or confirm) logs one console 409.
    for (let i = 0; i < report.expected_conflicts.length; i++) {
      const index = keptErrors.findIndex(line => /^Failed to load resource: .*\b409\b/.test(line));
      if (index >= 0) keptErrors.splice(index, 1);
    }
    report.errors = keptErrors;
    report.external = app.external;
    report.unexpected_responses = unexpectedResponses;
    save();
  }
  assert(report.closed, 'Electron failed to close cleanly');
  assert.deepEqual(report.external, []);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.unexpected_responses, []);
  assert.equal(report.request_errors.length, report.expected_conflicts.length);
  assert.deepEqual(report.request_errors.map(([status]) => status), report.expected_conflicts.map(() => 409));

  // Reopen the just-closed isolated SQLite file to confirm persistence.
  const {openWorkspace} = await import('../../shell/workspace.mjs');
  const ws = openWorkspace(path.join(profile, 'Lab/workspace.sqlite'));
  try {
    const request = async (route, payload) => {
      const response = await ws.handle(new Request('colorlens://local/api/' + route, payload === undefined ? {} : {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload)
      }));
      const body = await response.json();
      assert.equal(response.status, 200, route + ' ' + (body.error || ''));
      return body;
    };
    const persisted = (await request('samples/list', {status: 'all'})).samples;
    assert.equal(persisted.length, 6);
    assert.deepEqual(persisted.map(item => item.code).sort(), ['SIM-LIVER-01', 'SIM-OCCUPY', 'SIM-PENDING-03', 'SIM-RACE-01', 'SIM-RACE-02', 'SIM-SERUM-02']);
    report.persisted = persisted.map(item => item.code).sort();
    step('关闭隔离窗口后重开 SQLite：6 管与未关联边界均保持');
  } finally {
    await ws.close();
  }
  report.ok = true;
  save();
  console.log('PASS', out);
}

main().catch(error => {
  report.ok = false;
  report.failure = String(error.stack || error);
  save();
  console.error(report.failure);
  process.exitCode = 1;
});
