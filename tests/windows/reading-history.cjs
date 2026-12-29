'use strict';
// Isolated window regression for development or a verified packaged build.
// From desktop:
//   $env:CL_FLOW_DEV='1'; $env:NODE_PATH='<path containing playwright>'; node tests/windows/reading-history.cjs
//   $env:CL_FLOW_DEV='0'; $env:CL_EXE='<absolute ColorLens.exe>'; node tests/windows/reading-history.cjs
// Only the Electron process spawned by window.cjs is controlled. All data is fictional.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');

const root = path.resolve(__dirname, '../..');
const dev = process.env.CL_FLOW_DEV === '1';
assert(dev || (process.env.CL_EXE && path.isAbsolute(process.env.CL_EXE)), 'Use CL_FLOW_DEV=1 or an absolute CL_EXE');
const runName = 'run-' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + process.pid;
const scoped = name => {
  const parent = path.join(root, '..', name);
  const dir = path.join(parent, 'p4-recovery');
  for (const item of [parent, dir]) {
    if (!fs.existsSync(item)) fs.mkdirSync(item);
    const stat = fs.lstatSync(item);
    assert(stat.isDirectory() && !stat.isSymbolicLink(), item);
  }
  return dir;
};
const scratch = scoped('scratch');
const temp = fs.mkdtempSync(path.join(scratch, 'colorlens-reading-history-'));
const profile = path.join(temp, 'profile');
const tempDir = path.join(temp, 'temp');
fs.mkdirSync(tempDir);
process.env.TMP = process.env.TEMP = tempDir;
const out = process.env.CL_READING_HISTORY_OUT ? path.resolve(process.env.CL_READING_HISTORY_OUT) : path.join(scoped('evidence'), runName);
assert(!fs.existsSync(out), 'Evidence output already exists: ' + out);
fs.mkdirSync(out, {recursive: true});

const {start, exe} = require('./window.cjs');
const hashFile = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const hashText = text => createHash('sha256').update(text).digest('hex');
const hashBuffer = bytes => createHash('sha256').update(bytes).digest('hex');
const artifact = rel => {
  const file = path.join(root, rel);
  return fs.existsSync(file) ? {file: rel, sha256: hashFile(file)} : {file: rel, missing: true};
};
const artifacts = [
  'bundle/reading-photo.js',
  'bundle/reading-history.js',
  'bundle/notebook.js',
  'bundle/cloud.js',
  'engine/src/reading-reviews.mjs',
  'engine/src/notebook.mjs',
  'engine/src/analyses.mjs'
].map(artifact);
if (!dev) {
  artifacts.push({file: exe, sha256: hashFile(exe)});
  artifacts.push({file: path.join(path.dirname(exe), 'resources/app.asar'), sha256: hashFile(path.join(path.dirname(exe), 'resources/app.asar'))});
}
const report = {
  ok: false,
  mode: dev ? 'dev' : 'packaged',
  developmentWindow: dev,
  packagedBuild: !dev,
  synthetic: true,
  startedAt: new Date().toISOString(),
  profile,
  evidenceDirectory: out,
  artifacts,
  steps: [],
  cases: {},
  ids: {},
  sessions: [],
  expectedConflicts: []
};
const save = () => fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
function step(name, detail) {
  report.steps.push(detail ? {name, detail} : name);
  save();
  console.log('PASS', name, detail ? JSON.stringify(detail) : '');
}

const expectedCsv = ['0.460', '0.490', '0.520', '0.470', '0.880', '0.920', '0.960', '0.680'];
const wells = ['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4'];
const dialog = '#reading-photo-dialog';
const cell = i => '#rp-list [data-index="' + i + '"]';
const input = (i, column) => cell(i) + ' [data-column="' + column + '"]';
const reviewed = i => cell(i) + ' [aria-label$=" 已核对"]';
const skipped = i => cell(i) + ' [aria-label$=" 跳过"]';

async function session(round, test) {
  const app = await start(out, profile);
  const {p, ctx} = app;
  const sessionReport = {round, artifactHashes: report.artifacts, writes: [], expected: []};
  report.sessions.push(sessionReport);
  const conflicts = [];
  p.on('response', response => {
    if (response.request().method() === 'POST') {
      sessionReport.writes.push({route: new URL(response.url()).pathname, status: response.status()});
    }
  });
  const at = selector => p.locator(selector);
  const click = selector => at(selector).click();
  const check = selector => at(selector).check();
  const text = selector => p.innerText(selector);
  const val = selector => p.inputValue(selector);
  const wait = (fn, arg) => p.waitForFunction(fn, arg, {timeout: 10000});
  const shot = name => p.screenshot({path: path.join(out, name + '.png'), scale: 'css', animations: 'disabled'});
  const api = (route, payload) => p.evaluate(async ({route, payload}) => {
    if (location.origin !== 'colorlens://local') throw Error('Unexpected origin');
    return window.ColorLensCloud.api('/api/' + route, payload);
  }, {route, payload});
  const entry = id => api('notebook/entry/' + id);
  const readings = id => api('flow/readings?entry=' + id);
  const readingDetail = (id, fileId) => api('flow/readings?entry=' + id + '&file=' + fileId);
  const restore = id => api('restore', {id});
  const choose = async id => {
    await click('#flow-select');
    await click('#flow-projects [data-project-id="*"]');
    await click('#flow-entries [data-entry-id="' + id + '"]');
    await wait(id => document.documentElement.dataset.workspaceView === 'notebook' &&
      window.ColorLensNotebook.getEntry()?.id === id && !document.querySelector('#studio-notes')?.hidden, id);
  };
  const openPhoto = async () => {
    await click('#studio-photo');
    await wait(() => Boolean(document.querySelector('#reading-photo-dialog')?.open ||
      document.querySelector('#note-action-dialog')?.open));
    if (await at('#note-action-dialog[open]').count()) {
      assert.match(await text('#note-action-title'), /清空输入并切换/);
      await click('#note-action-confirm');
      await at('#note-action-dialog[open]').waitFor({state: 'detached'});
    }
    await at(dialog + '[open]').waitFor();
  };
  const reopenPhoto = async () => {
    await click('#reading-photo-instrument');
    await at(dialog + '[open]').waitFor();
  };
  const scanDemo = async (options = {}) => {
    await click('#rp-demo');
    await at('#rp-scan:enabled').waitFor();
    assert.match(await text('#rp-source-name'), /模拟图片/);
    await click('#rp-scan');
    await wait(() => document.querySelectorAll('.rp-cell').length === 8 &&
      [...document.querySelectorAll('.rp-tile img')].every(img => img.complete && img.naturalWidth > 0));
    const skippedIndexes = new Set(options.skip || []);
    const values = {...Object.fromEntries(expectedCsv.map((value, index) => [index, value])), ...(options.values || {})};
    for (let i = 0; i < 8; i++) {
      if (skippedIndexes.has(i)) {
        await check(skipped(i));
      } else {
        if (await val(input(i, 'od')) !== values[i]) await p.fill(input(i, 'od'), values[i]);
        await check(reviewed(i));
      }
    }
    assert.equal(await p.isDisabled('#rp-confirm'), false);
    assert.equal(await p.isDisabled('#rp-apply'), true);
  };
  const armApply = async keep => {
    if (keep) await check('#rp-keep');
    assert.equal(await p.isChecked('#rp-confirm'), false);
    await check('#rp-confirm');
    await at('#rp-apply:enabled').waitFor();
  };
  const closeArchive = async () => {
    await at('#export-dialog[open]').waitFor();
    assert.match(await text('#export-note'), /模拟数据/);
    await click('#export-dialog .close-dialog');
    await at('#export-dialog').waitFor({state: 'hidden'});
  };
  const backToEntry = async id => {
    await click('#analysis-back-note');
    await wait(id => document.documentElement.dataset.workspaceView === 'notebook' &&
      window.ColorLensNotebook.getEntry()?.id === id && !document.querySelector('#studio-notes')?.hidden, id);
  };
  const readHistoryDialog = async () => {
    const panel = at('dialog.st-readback[open]');
    await panel.waitFor();
    await wait(() => {
      const node = document.querySelector('dialog.st-readback[open]');
      return node && /表内第|已跳过/.test(node.innerText) &&
        [...node.querySelectorAll('canvas')].some(canvas => canvas.width > 0 && canvas.height > 0);
    });
    return panel;
  };
  let clean = false;
  let failure = null;
  try {
    await ctx.setOffline(true);
    await p.setViewportSize({width: 1440, height: 960});
    assert.equal(new URL(p.url()).host, 'local');
    await wait(() => typeof window.ColorLensBridge?.sync === 'function' &&
      typeof window.ColorLensNotebook?.getEntry === 'function' &&
      typeof window.ColorLensReadingHistory?.mount === 'function');
    await test({p, at, click, check, text, val, wait, shot, api, entry, readings, readingDetail, restore,
      choose, openPhoto, reopenPhoto, scanDemo, armApply, closeArchive, backToEntry, readHistoryDialog, conflicts});
    clean = true;
  } catch (error) {
    failure = error;
    await shot('failure-round-' + round).catch(() => {});
    sessionReport.context = await p.evaluate(() => ({
      hash: location.hash,
      view: document.documentElement.dataset.workspaceView,
      text: document.body.innerText.slice(0, 1800),
      modal: document.querySelector('dialog[open]')?.innerText?.slice(0, 900) || null,
      readingStatus: document.querySelector('#rp-status')?.textContent || null
    })).catch(() => null);
  } finally {
    if (!clean && app.cmd.exitCode === null) app.cmd.kill();
    sessionReport.closed = await app.close();
    let errors = [...app.errors];
    const unsuccessful = app.network.filter(([status]) => status >= 400);
    const expectedNetwork = conflicts.map(conflict => [conflict.status, 'colorlens://local' + conflict.route]);
    report.expectedConflicts.push(...conflicts.map(conflict => ({round, ...conflict})));
    for (const conflict of conflicts) {
      const index = errors.findIndex(line => /^Failed to load resource: .*\b409\b/.test(line));
      if (index >= 0) errors.splice(index, 1);
    }
    sessionReport.external = app.external;
    sessionReport.unsuccessful = unsuccessful;
    sessionReport.errors = errors;
    save();
    if (!failure) {
      assert.equal(sessionReport.closed, true, 'Electron did not close cleanly');
      assert.deepEqual(app.external, [], 'Unexpected external network request');
      assert.deepEqual(errors, [], 'Unexpected renderer errors');
      assert.deepEqual(unsuccessful, expectedNetwork, 'Unexpected unsuccessful API response');
    }
  }
  if (failure) throw failure;
}

(async () => {
  try {
    await session(1, async ctx => {
      const {p, at, click, check, text, val, wait, shot, api, entry, readings, readingDetail, restore,
        choose, openPhoto, reopenPhoto, scanDemo, armApply, closeArchive, backToEntry, readHistoryDialog,
        conflicts} = ctx;
      const ids = await p.evaluate(async () => {
        const make = title => window.ColorLensCloud.api('/api/notebook/create', {
          data: {title, date: '2026-12-23', kind: 'research', body: '虚构隔离窗口复验', tags: ['模拟数据', '虚构复验']}
        });
        return {
          noKeep: (await make('模拟 · 默认未保留原图')).id,
          main: (await make('模拟 · 保留更正跳过归档')).id,
          stale: (await make('模拟 · 陈旧版本')).id,
          fillFail: (await make('模拟 · 填表故障')).id,
          retryStale: (await make('模拟 · 填表故障')).id,
          uploadRotate: (await make('模拟 · 上传文件旋转保留')).id
        };
      });
      Object.assign(report.ids, ids);
      save();

      // 1. Default unchecked must write only the table, with no attachment or reading record.
      await choose(ids.noKeep);
      const beforeNoKeep = await entry(ids.noKeep);
      assert.equal(beforeNoKeep.revision, 1);
      assert.equal(beforeNoKeep.attachments.length, 0);
      await openPhoto();
      assert.equal(await at('#rp-keep').isVisible(), true);
      assert.equal(await at('#rp-keep').isChecked(), false, '保留原图应默认未勾选');
      await scanDemo();
      await armApply(false);
      await click('#rp-apply');
      await at(dialog).waitFor({state: 'detached'});
      const noKeepCsv = await val('#instrument-csv');
      const noKeepRows = await p.evaluate(() => window.ColorLensCsv.parse(document.querySelector('#instrument-csv').value, []));
      assert.deepEqual(noKeepRows.map(row => row.od), expectedCsv);
      const afterNoKeep = await entry(ids.noKeep);
      assert.equal(afterNoKeep.revision, 1);
      assert.equal(afterNoKeep.attachments.length, 0);
      assert.deepEqual((await readings(ids.noKeep)).items, []);
      report.cases.unchecked = {
        defaultUnchecked: true,
        revision: afterNoKeep.revision,
        attachments: afterNoKeep.attachments.length,
        readingRecords: 0,
        rowsWritten: noKeepRows.length,
        simulatedLocked: await p.isChecked('#instrument-simulated')
      };
      await shot('01-default-unchecked-no-attachment');
      step('默认未勾选：只写模拟表，不产生附件或读数记录', report.cases.unchecked);

      // 2. Cancellation after review must discard the pending upload, then retained demo flow.
      await choose(ids.main);
      await openPhoto();
      await scanDemo();
      await check('#rp-keep');
      await click('#rp-cancel');
      await at(dialog).waitFor({state: 'detached'});
      assert.equal(await val('#instrument-csv'), '');
      const afterCancel = await entry(ids.main);
      assert.equal(afterCancel.revision, 1);
      assert.equal(afterCancel.attachments.length, 0);
      assert.deepEqual((await readings(ids.main)).items, []);
      report.cases.cancel = {revision: afterCancel.revision, attachments: afterCancel.attachments.length, inputUnchanged: true};
      step('取消：已核对但未确认时不保留原图、不改表格', report.cases.cancel);

      await reopenPhoto();
      await scanDemo({skip: [1], values: {2: '0.525'}});
      await armApply(true);
      await click('#rp-apply');
      await at(dialog).waitFor({state: 'detached'});
      const csv = await val('#instrument-csv');
      const retainedRows = await p.evaluate(() => window.ColorLensCsv.parse(document.querySelector('#instrument-csv').value, []));
      assert.equal(retainedRows.length, 7);
      assert.deepEqual(retainedRows.map(row => row.well), ['A1', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4']);
      assert.equal(retainedRows.find(row => row.well === 'A3').od, '0.525');
      assert.equal(await p.isChecked('#instrument-simulated'), true);
      const afterKeep = await entry(ids.main);
      assert.equal(afterKeep.revision, 2);
      assert.equal(afterKeep.attachments.length, 1);
      const fileId = afterKeep.attachments[0].id;
      report.ids.mainFile = fileId;
      const detail = await readingDetail(ids.main, fileId);
      assert.equal(detail.method, 'OD');
      assert.equal(detail.column, 'od');
      assert.equal(detail.simulated, true);
      assert.equal(detail.rotation, 0);
      assert.equal(detail.width, 960);
      assert.equal(detail.height, 288);
      assert.equal(detail.table_sha256, hashText(csv));
      assert.equal(detail.items.length, 8);
      assert.equal(detail.items[1].well, 'A2');
      assert.equal(detail.items[1].skip, true);
      assert.equal(detail.items[1].value, '');
      assert.equal(detail.items[2].well, 'A3');
      assert.equal(detail.items[2].value, '0.525');
      assert.equal(detail.items[2].reviewed, true);
      const fetchedOriginal = await p.evaluate(async id => {
        const response = await fetch('/api/notebook/attachment/' + id);
        const bytes = new Uint8Array(await response.arrayBuffer());
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        return {status: response.status, type: response.headers.get('content-type'),
          sha256: Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join(''), size: bytes.length};
      }, fileId);
      assert.equal(fetchedOriginal.status, 200);
      assert.equal(fetchedOriginal.type, 'application/octet-stream');
      assert.equal(fetchedOriginal.sha256, detail.file_sha256);
      assert.equal(detail.file_sha256, afterKeep.attachments[0].sha256);
      report.cases.retained = {
        revision: afterKeep.revision, attachments: afterKeep.attachments.length, fileId,
        width: detail.width, height: detail.height, rotation: detail.rotation,
        originalBytes: fetchedOriginal.size, originalSha256: fetchedOriginal.sha256,
        corrected: {well: 'A3', value: detail.items[2].value},
        skipped: {well: 'A2', value: detail.items[1].value},
        rowsWritten: retainedRows.length
      };
      await shot('02-demo-retained-corrected-skipped');
      step('保留 demo 原图：人工更正、跳过与原图 SHA 一致', report.cases.retained);

      // 3. Archive the retained table; open the history list/detail and snapshot in the UI.
      await click('#instrument-analyze');
      await wait(() => !state.busy && state.instrumentResult?.simulated === true);
      const beforeArchive = await entry(ids.main);
      await click('#od-save-result');
      await closeArchive();
      const afterArchive = await entry(ids.main);
      assert.equal(afterArchive.revision, beforeArchive.revision + 1);
      assert.equal(afterArchive.attachments.length, 1);
      assert.equal(afterArchive.analyses.length, 1);
      const shotId = afterArchive.analyses[0].record_id;
      report.ids.mainShot = shotId;
      const restored = await restore(shotId);
      assert.equal(restored.reading_review_id, fileId);
      assert.equal(restored.instrument_input.csv, csv);
      assert.equal(restored.result.simulated, true);
      assert.deepEqual((await readings(ids.main)).items[0].shots, [shotId]);

      await backToEntry(ids.main);
      const historyButton = at('#studio-readings [data-file-id="' + fileId + '"]');
      await historyButton.waitFor({state: 'visible'});
      const historyLabel = await historyButton.innerText();
      assert.match(historyLabel, /OD/);
      assert.match(historyLabel, /模拟/);
      assert.match(historyLabel, /已关联快照/);
      await historyButton.click();
      const readback = await readHistoryDialog();
      assert.match(await readback.innerText(), /OD · od · 数字表 · 模拟/);
      assert.equal(await readback.locator('tbody tr').count(), 8);
      const rowTexts = await readback.locator('tbody tr').allInnerTexts();
      assert(rowTexts.some(line => /A2/.test(line) && /已跳过/.test(line)), 'A2 未显示跳过');
      assert(rowTexts.some(line => /A3/.test(line) && /已更正/.test(line)), 'A3 未显示更正');
      assert.equal(await readback.locator('a[download]').getAttribute('href'), '/api/notebook/attachment/' + fileId);
      assert.equal(await readback.locator('canvas').evaluate(canvas => canvas.width + 'x' + canvas.height), '960x288');
      await shot('03-history-detail-demo');
      const snapshotButton = readback.getByRole('button', {name: /打开快照/});
      assert.equal(await snapshotButton.count(), 1);
      await snapshotButton.click();
      await wait(() => location.hash.startsWith('#snapshot/') &&
        !document.querySelector('#analysis-record-view')?.hidden);
      const snapshotText = await text('#analysis-view-content');
      assert.match(snapshotText, /模拟数据/);
      assert.match(snapshotText, /已保存的重复孔统计/);
      assert.match(snapshotText, /0\.525/);
      await shot('04-archived-snapshot-readback');
      report.cases.retained.archive = {revision: afterArchive.revision, shotId, readbackTableRows: 8};
      step('归档后即时回读：列表、详情、原图与快照相互一致', report.cases.retained.archive);

      // 4. Changing a reading in the table must not inherit the old volatile reference.
      await choose(ids.main);
      await click('#note-open-analysis');
      await at('#instrument-workspace').waitFor({state: 'visible'});
      if (await at('#path-instrument').isVisible()) await click('#path-instrument');
      const changedCsv = csv.replace('0.525', '0.526');
      assert.notEqual(changedCsv, csv);
      await p.fill('#instrument-csv', changedCsv);
      await click('#instrument-analyze');
      await wait(() => !state.busy && state.instrumentResult?.simulated === true);
      const beforeChangedArchive = await entry(ids.main);
      await click('#od-save-result');
      await closeArchive();
      const afterChangedArchive = await entry(ids.main);
      assert.equal(afterChangedArchive.revision, beforeChangedArchive.revision + 1);
      assert.equal(afterChangedArchive.analyses.length, 2);
      const changedShot = afterChangedArchive.analyses.find(item => item.record_id !== shotId).record_id;
      report.ids.changedShot = changedShot;
      const changedRecord = await restore(changedShot);
      assert.equal(changedRecord.instrument_input.csv, changedCsv);
      assert.equal(Object.hasOwn(changedRecord, 'reading_review_id'), false);
      assert.deepEqual((await readings(ids.main)).items[0].shots, [shotId]);
      report.cases.retained.changedReading = {
        changedShot, inheritedReadingReview: false,
        linkedShotsForOriginalReview: (await readings(ids.main)).items[0].shots
      };
      step('修改读数后重新归档：不沿用旧核对引用', report.cases.retained.changedReading);

      // 5. Stale renderer revision: upload begin fails before any file/review is written.
      await choose(ids.stale);
      await openPhoto();
      await scanDemo();
      await armApply(true);
      const staleBefore = await entry(ids.stale);
      const externalUpdate = await api('notebook/save', {
        id: ids.stale,
        revision: staleBefore.revision,
        data: {...staleBefore.data, title: staleBefore.data.title + '（模拟外部版本）'}
      });
      assert.equal(externalUpdate.revision, 2);
      conflicts.push({route: '/api/files/begin', status: 409});
      await click('#rp-apply');
      await wait(() => document.querySelector('#rp-status')?.dataset.error === 'true');
      const staleStatus = await text('#rp-status');
      assert.match(staleStatus, /其他窗口|更新|核对/);
      assert.equal(await at(dialog).isVisible(), true);
      const staleAfter = await entry(ids.stale);
      assert.equal(staleAfter.revision, 2);
      assert.equal(staleAfter.attachments.length, 0);
      assert.deepEqual((await readings(ids.stale)).items, []);
      assert.equal(await val('#instrument-csv'), '');
      await shot('05-stale-revision-refused');
      await click('#rp-cancel');
      await at(dialog).waitFor({state: 'detached'});
      report.cases.stale = {status: staleStatus, revision: staleAfter.revision, attachments: 0, inputUnchanged: true};
      step('陈旧实验版本：拒绝保留原图，表格与数据库不变', report.cases.stale);

      // 6. A failed render must leave an existing analyzed input entirely usable.
      const instrumentState = () => p.evaluate(() => {
        const get = id => document.getElementById(id);
        return {
          csv: get('instrument-csv').value, unit: get('instrument-unit').value,
          filename: state.instrumentFilename, label: get('instrument-filename').textContent,
          badge: get('instrument-source-badge').textContent, simulated: get('instrument-simulated').checked,
          disabled: get('instrument-simulated').disabled, locked: instrumentSimulatedLocked,
          result: state.instrumentResult, resultText: get('instrument-result').textContent,
          status: get('od-status').textContent, saveHidden: get('od-save-result').hidden
        };
      });
      const uploadCount = () => report.sessions.at(-1).writes.filter(item => item.route === '/api/files/begin').length;
      async function failFill() {
        await armApply(true);
        await p.evaluate(() => {
          const methods = window.ColorLensMethods;
          const render = methods.renderPath;
          methods.renderPath = () => {
            methods.renderPath = render;
            throw new Error('SIMULATED_FILL_FAILURE');
          };
        });
        await click('#rp-apply');
        await wait(() => document.querySelector('#rp-status')?.dataset.error === 'true' &&
          /SIMULATED_FILL_FAILURE/.test(document.querySelector('#rp-status')?.textContent || ''));
        assert.match(await text('#rp-status'), /原图与核对记录已保存.*原输入已保留/);
        assert.equal(await text('#rp-apply'), '仅重试填表');
        assert.equal(await p.isChecked('#rp-confirm'), false);
        assert.equal(await p.isChecked('#rp-keep'), true);
        for (const selector of ['#rp-apply', '#rp-keep', '#rp-back', '#rp-simulated', input(0, 'od'), skipped(0)])
          assert.equal(await p.isDisabled(selector), true, selector);
      }
      await choose(ids.fillFail);
      await openPhoto();
      await click('#rp-cancel');
      await at(dialog).waitFor({state: 'detached'});
      await p.fill('#instrument-csv', 'sample_id,role,well,od\nSIM-OLD,sample,A1,0.135');
      await p.fill('#instrument-unit', 'SIM-unit');
      await check('#instrument-simulated');
      await click('#instrument-analyze');
      await wait(() => !state.busy && state.instrumentResult?.simulated === true);
      const previous = await instrumentState();
      assert.equal(previous.saveHidden, false);
      assert.match(previous.csv, /SIM-OLD/);
      const uploads = uploadCount();
      await reopenPhoto();
      await p.selectOption('#rp-map', 'new');
      await scanDemo({skip: [1], values: {2: '0.535'}});
      await failFill();
      const fillFailureStatus = await text('#rp-status');
      const afterFillFailure = await entry(ids.fillFail);
      const readingsAfterFillFailure = await readings(ids.fillFail);
      assert.deepEqual(await instrumentState(), previous);
      assert.equal(afterFillFailure.revision, 2);
      assert.equal(afterFillFailure.attachments.length, 1);
      assert.equal(afterFillFailure.analyses.length, 0);
      assert.equal(readingsAfterFillFailure.items.length, 1);
      assert.deepEqual(readingsAfterFillFailure.items[0].shots, []);
      const fillFileId = afterFillFailure.attachments[0].id;
      const storedReview = await readingDetail(ids.fillFail, fillFileId);
      assert.equal(storedReview.file_sha256, afterFillFailure.attachments[0].sha256);
      assert.equal(storedReview.items[1].skip, true);
      assert.equal(storedReview.items[2].value, '0.535');
      assert.equal(uploadCount(), uploads + 1);
      await shot('06-retained-but-fill-failed');
      await check('#rp-confirm');
      await click('#rp-apply');
      await at(dialog).waitFor({state: 'detached'});
      const recovered = await instrumentState();
      assert.equal(hashText(recovered.csv), storedReview.table_sha256);
      assert.match(recovered.csv, /0\.535/);
      assert.doesNotMatch(recovered.csv, /SIM-OLD/);
      assert.equal(recovered.unit, previous.unit);
      assert.equal(recovered.simulated && recovered.locked && recovered.disabled, true);
      assert.equal(recovered.result, null);
      assert.equal(recovered.saveHidden, true);
      assert.equal(uploadCount(), uploads + 1);
      assert.deepEqual(await entry(ids.fillFail), afterFillFailure);
      assert.deepEqual(await readingDetail(ids.fillFail, fillFileId), storedReview);
      assert.deepEqual(await readings(ids.fillFail), readingsAfterFillFailure);
      const references = await p.evaluate(ids => ids.map(entry_id =>
        window.ColorLensReadingHistory.reference({...instrumentPayload(), entry_id}) || null), [ids.fillFail, ids.retryStale]);
      assert.deepEqual(references, [fillFileId, null]);
      await shot('06-retry-filled-once');
      report.cases.fillFailure = {
        status: fillFailureStatus, revision: afterFillFailure.revision,
        attachments: afterFillFailure.attachments.length, analyses: 0,
        readingRecords: readingsAfterFillFailure.items.length, linkedShots: 0,
        restoredPreviousResult: true, retryUploads: uploadCount() - uploads - 1,
        tableSha256: storedReview.table_sha256, fileId: fillFileId, otherExperimentLinked: false
      };
      step('填表故障后恢复原表和结果，重新确认只填一次，核对记录仅关联原实验', report.cases.fillFailure);

      // 7. Original + table succeeded, then archive fails due to external revision change.
      await click('#instrument-analyze');
      await wait(() => !state.busy && state.instrumentResult?.simulated === true);
      const beforeFailureArchive = await entry(ids.fillFail);
      const bumped = await api('notebook/save', {
        id: ids.fillFail,
        revision: beforeFailureArchive.revision,
        data: {...beforeFailureArchive.data, title: beforeFailureArchive.data.title + '（模拟归档前外部更新）'}
      });
      assert.equal(bumped.revision, 3);
      conflicts.push({route: '/api/instrument/export', status: 409});
      const responsePromise = p.waitForResponse(response =>
        new URL(response.url()).pathname === '/api/instrument/export' && response.status() === 409);
      await click('#od-save-result');
      await responsePromise;
      await wait(() => !state.busy);
      const afterFailureArchive = await entry(ids.fillFail);
      assert.equal(afterFailureArchive.revision, 3);
      assert.equal(afterFailureArchive.attachments.length, 1);
      assert.equal(afterFailureArchive.analyses.length, 0);
      assert.deepEqual((await readings(ids.fillFail)).items[0].shots, []);
      assert.equal((await readingDetail(ids.fillFail, fillFileId)).file_sha256, afterFailureArchive.attachments[0].sha256);
      report.cases.archiveFailure = {
        revision: afterFailureArchive.revision, attachments: 1, analyses: 0,
        readingRecordStillReadable: true, linkedShots: 0
      };
      step('归档失败：版本仅来自外部更新，不产生错误快照或错误关联', report.cases.archiveFailure);

      // A same-title experiment has a distinct ticket. An intervening edit must block the retry.
      await choose(ids.retryStale);
      await openPhoto();
      await scanDemo();
      const empty = await instrumentState();
      await failFill();
      assert.deepEqual(await instrumentState(), empty);
      const kept = await entry(ids.retryStale);
      assert.equal(kept.attachments.length, 1);
      assert.notEqual(kept.attachments[0].id, fillFileId);
      const updated = await api('notebook/save', {id: kept.id, revision: kept.revision,
        data: {...kept.data, body: '模拟重试前外部更新'}});
      const beforeRetry = uploadCount();
      await check('#rp-confirm');
      await click('#rp-apply');
      await wait(() => document.querySelector('#rp-confirm').disabled &&
        /重试已失效/.test(document.querySelector('#rp-status').textContent));
      assert.equal(await p.isDisabled('#rp-apply'), true);
      assert.deepEqual(await instrumentState(), empty);
      assert.equal(uploadCount(), beforeRetry);
      assert.deepEqual(await entry(kept.id), updated);
      assert.deepEqual(await entry(ids.fillFail), afterFailureArchive);
      assert.deepEqual((await readings(kept.id)).items.map(item => item.file_id), [kept.attachments[0].id]);
      await shot('06-retry-stale-version');
      await click('#rp-cancel');
      await at(dialog).waitFor({state: 'detached'});
      report.cases.retryStale = {revision: updated.revision, retryUploads: 0, inputUnchanged: true};
      step('同名实验独立留痕，版本变化后拒绝重试，原表和附件不变', report.cases.retryStale);
      save();
    });

    await session(2, async ctx => {
      const {p, at, click, check, text, val, wait, shot, api, entry, readings, readingDetail, restore,
        choose, openPhoto, backToEntry, readHistoryDialog} = ctx;
      const {main, mainFile, mainShot, uploadRotate} = report.ids;
      assert.ok(main && mainFile && mainShot && uploadRotate);
      const persisted = await entry(main);
      assert.equal(persisted.revision, 4);
      assert.equal(persisted.attachments.length, 1);
      assert.equal(persisted.analyses.length, 2);
      assert.deepEqual((await readings(main)).items[0].shots, [mainShot]);

      // Restart readback of retained demo: list, detail table, original image and archived snapshot.
      await choose(main);
      const button = at('#studio-readings [data-file-id="' + mainFile + '"]');
      await button.waitFor({state: 'visible'});
      assert.match(await button.innerText(), /已关联快照/);
      await button.click();
      const readback = await readHistoryDialog();
      assert.match(await readback.innerText(), /OD · od · 数字表 · 模拟/);
      assert.equal(await readback.locator('tbody tr').count(), 8);
      const rows = await readback.locator('tbody tr').allInnerTexts();
      assert(rows.some(line => /A2/.test(line) && /已跳过/.test(line)));
      assert(rows.some(line => /A3/.test(line) && /已更正/.test(line)));
      assert.equal(await readback.locator('canvas').evaluate(canvas => canvas.width + 'x' + canvas.height), '960x288');
      await shot('07-restart-demo-history');
      const snapshotButton = readback.getByRole('button', {name: /打开快照/});
      assert.equal(await snapshotButton.count(), 1);
      await snapshotButton.click();
      await wait(() => location.hash.startsWith('#snapshot/') &&
        !document.querySelector('#analysis-record-view')?.hidden);
      assert.match(await text('#analysis-view-content'), /已保存的重复孔统计/);
      assert.match(await text('#analysis-view-content'), /0\.525/);
      const restoredAfterRestart = await restore(mainShot);
      assert.equal(restoredAfterRestart.reading_review_id, mainFile);
      report.cases.restart = {
        revision: persisted.revision, attachments: persisted.attachments.length, analyses: persisted.analyses.length,
        historyRows: 8, linkedShots: (await readings(main)).items[0].shots
      };
      step('重启后回读：保留原图、更正/跳过详情与原归档引用仍在', report.cases.restart);

      // 8. A real input-file path (synthetic PNG bytes) retained after 90-degree rotation.
      await choose(uploadRotate);
      const beforeUploaded = await entry(uploadRotate);
      assert.equal(beforeUploaded.revision, 1);
      const dataUrl = await p.evaluate(() => ColorLensReadingPhotoDigits.demo(false));
      const uploadedPng = Buffer.from(dataUrl.split(',')[1], 'base64');
      const uploadedHash = hashBuffer(uploadedPng);
      await openPhoto();
      assert.equal(await at('#rp-keep').isVisible(), true);
      assert.equal(await at('#rp-keep').isChecked(), false);
      await p.setInputFiles('#rp-file', {
        name: 'SIMULATED-fictional-reading.png',
        mimeType: 'image/png',
        buffer: uploadedPng
      });
      await at('#rp-scan:enabled').waitFor();
      assert.match(await text('#rp-source-name'), /SIMULATED-fictional-reading\.png/);
      await click('#rp-rotate');
      await wait(() => document.querySelector('#rp-image')?.width === 288 &&
        document.querySelector('#rp-image')?.height === 960);
      await p.fill('#rp-rows', '4');
      await p.fill('#rp-cols', '2');
      await click('#rp-scan');
      await wait(() => document.querySelectorAll('.rp-cell').length === 8 &&
        [...document.querySelectorAll('.rp-tile img')].every(img => img.complete && img.naturalWidth > 0));
      await p.fill(input(0, 'od'), '0.46');
      await check(reviewed(0));
      for (let i = 1; i < 8; i++) await check(skipped(i));
      await check('#rp-keep');
      await check('#rp-confirm');
      await at('#rp-apply:enabled').waitFor();
      await click('#rp-apply');
      await at(dialog).waitFor({state: 'detached'});
      const rotatedCsv = await val('#instrument-csv');
      const rotatedRows = await p.evaluate(() => window.ColorLensCsv.parse(document.querySelector('#instrument-csv').value, []));
      assert.equal(rotatedRows.length, 1);
      assert.equal(rotatedRows[0].od, '0.46');
      const afterUploaded = await entry(uploadRotate);
      assert.equal(afterUploaded.revision, 2);
      assert.equal(afterUploaded.attachments.length, 1);
      const rotatedFileId = afterUploaded.attachments[0].id;
      report.ids.uploadFile = rotatedFileId;
      assert.equal(afterUploaded.attachments[0].filename, 'SIMULATED-fictional-reading.png');
      assert.equal(afterUploaded.attachments[0].sha256, uploadedHash);
      const rotatedDetail = await readingDetail(uploadRotate, rotatedFileId);
      assert.equal(rotatedDetail.rotation, 1);
      assert.equal(rotatedDetail.width, 288);
      assert.equal(rotatedDetail.height, 960);
      assert.deepEqual(rotatedDetail.points,
        [{x: 0, y: 0}, {x: 288, y: 0}, {x: 288, y: 960}, {x: 0, y: 960}]);
      assert.equal(rotatedDetail.file_sha256, uploadedHash);
      assert.equal(rotatedDetail.table_sha256, hashText(rotatedCsv));
      assert.equal(rotatedDetail.items.length, 8);
      assert.equal(rotatedDetail.items[0].well, 'A1');
      assert.equal(rotatedDetail.items[0].value, '0.46');
      assert.equal(rotatedDetail.items[0].reviewed, true);
      assert.equal(rotatedDetail.items.filter(item => item.skip).length, 7);

      await backToEntry(uploadRotate);
      const rotatedButton = at('#studio-readings [data-file-id="' + rotatedFileId + '"]');
      await rotatedButton.waitFor({state: 'visible'});
      await rotatedButton.click();
      const rotatedReadback = await readHistoryDialog();
      assert.match(await rotatedReadback.innerText(), /OD · od · 数字表 · 模拟/);
      assert.equal(await rotatedReadback.locator('canvas').evaluate(canvas => canvas.width + 'x' + canvas.height), '288x960');
      assert.equal(await rotatedReadback.locator('a[download]').getAttribute('href'),
        '/api/notebook/attachment/' + rotatedFileId);
      const previewFetched = await p.evaluate(async id => {
        const response = await fetch('/api/notebook/preview/' + id);
        const bytes = new Uint8Array(await response.arrayBuffer());
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        return {status: response.status, type: response.headers.get('content-type'), size: bytes.length,
          sha256: Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')};
      }, rotatedFileId);
      assert.equal(previewFetched.status, 200);
      assert.equal(previewFetched.type, 'image/png');
      assert.equal(previewFetched.sha256, uploadedHash);
      assert.equal(previewFetched.size, uploadedPng.length);
      await shot('08-uploaded-file-rotated-history');
      await rotatedReadback.getByRole('button', {name: '关闭', exact: true}).click();
      await at('dialog.st-readback').waitFor({state: 'detached'});

      // Archived rotated reading still binds to the exact written table.
      await click('#note-open-analysis');
      await at('#instrument-workspace').waitFor({state: 'visible'});
      if (await at('#path-instrument').isVisible()) await click('#path-instrument');
      await click('#instrument-analyze');
      await wait(() => !state.busy && state.instrumentResult?.simulated === true);
      await click('#od-save-result');
      await at('#export-dialog[open]').waitFor();
      await click('#export-dialog .close-dialog');
      await at('#export-dialog').waitFor({state: 'hidden'});
      const archivedRotated = await entry(uploadRotate);
      assert.equal(archivedRotated.revision, 3);
      assert.equal(archivedRotated.analyses.length, 1);
      const rotatedShot = archivedRotated.analyses[0].record_id;
      report.ids.uploadShot = rotatedShot;
      const restoredRotated = await restore(rotatedShot);
      assert.equal(restoredRotated.reading_review_id, rotatedFileId);
      assert.equal(restoredRotated.instrument_input.csv, rotatedCsv);
      assert.equal(restoredRotated.result.simulated, true);
      approxRow(restoredRotated.result.groups.find(group => group.sample_id === 'A1').mean_od, 0.46);
      assert.deepEqual((await readings(uploadRotate)).items[0].shots, [rotatedShot]);
      report.cases.uploadedRotation = {
        fileId: rotatedFileId, revision: afterUploaded.revision, rotation: 1, storedWidth: 288, storedHeight: 960,
        originalSize: uploadedPng.length, originalSha256: uploadedHash,
        readbackCanvas: '288x960', previewType: previewFetched.type, archivedShot: rotatedShot,
        skippedCells: 7, correctedFromOcr: true
      };
      step('上传虚构 PNG 并旋转：保留未旋转原件、记录旋转坐标并归档', report.cases.uploadedRotation);
      save();
    });

    report.ok = true;
    report.finishedAt = new Date().toISOString();
    save();
    console.log('PASS all isolated ' + (dev ? 'development' : 'packaged') + ' reading-history checks');
  } catch (error) {
    report.error = String(error.stack || error);
    report.finishedAt = new Date().toISOString();
    save();
    console.error(error);
    process.exitCode = 1;
  } finally {
    const resolvedTemp = path.resolve(temp);
    if (report.ok && path.dirname(resolvedTemp) === scratch && !fs.lstatSync(resolvedTemp).isSymbolicLink() &&
        path.basename(resolvedTemp).startsWith('colorlens-reading-history-')) {
      fs.rmSync(resolvedTemp, {recursive: true, force: true});
    }
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

function approxRow(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, actual + ' != ' + expected);
}
