import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext, runInContext} from 'node:vm';
import {openWorkspace} from '../shell/workspace.mjs';
import {parseCsv} from '../engine/src/instrument-input.mjs';
import * as transport from '../engine/web/transport.mjs';

const web = name => readFileSync(new URL('../engine/web/' + name, import.meta.url), 'utf8');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAFAAAAAoCAAAAABMCyLdAAAAJUlEQVR4nO3MMQEAAAwCIGMb3xDbCQFIn0UoFAqFQqFQKBQKbwZo8txMOgCeKwAAAABJRU5ErkJggg==', 'base64');
const draft = 'sample_id,role,well,od\nSIM-OLD,sample,A1,0.135';
const begin = '/api/files/begin', finish = '/api/files/finish';
const detail = path => path.startsWith('/api/flow/readings?') && path.includes('&file=');

// Only emulate the controls used by the OD dialog. Supply two synthetic candidates
// at the scanner boundary. The review plan, save, readback and retry are real.
function controls() {
  const fields = new Map();
  const get = id => {
    if (!fields.has(id)) fields.set(id, new Element(id));
    return fields.get(id);
  };
  class Element extends EventTarget {
    constructor(id) {
      super();
      Object.assign(this, {id, value: '', textContent: '', children: [], options: [], dataset: {}});
    }
    set innerHTML(markup) {
      for (const [, id] of markup.matchAll(/id="(rp-[^"]+)"/g)) fields.set(id, new Element(id));
      get('rp-map').options = [{}, {}];
      get('rp-start').value = 'A1';
      get('rp-rows').value = '1';
      get('rp-cols').value = '2';
      get('rp-style').value = 'hand';
    }
    add(option) { if (!this.options.length) this.value = option.value; this.options.push(option); }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; this.options = []; }
    setAttribute(key, value) { this[key] = value; }
    querySelector(selector) { return get(selector.slice(1)); }
    querySelectorAll(selector) {
      if (this.id === 'instrument-workspace') return selector.startsWith('select') ? [get('instrument-unit')] : [];
      return this.children.filter(n => n instanceof Element)
        .flatMap(n => n.id === selector ? [n] : n.querySelectorAll(selector));
    }
    showModal() { this.open = true; }
    close() { this.open = false; }
    remove() {}
    focus() {}
    getContext() { return {drawImage() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, arc() {}, fill() {}, stroke() {}}; }
  }
  const document = Object.assign(new EventTarget(), {
    body: new Element('body'), getElementById: get, createElement: tag => new Element(tag),
    documentElement: {dataset: {workspaceView: 'analysis'}}
  });
  get('assay-select').selectedOptions = [{textContent: '模拟方法'}];
  get('instrument-csv').value = draft;
  get('instrument-unit').value = 'OD';
  get('instrument-filename').textContent = 'SIM-OLD.csv';
  get('instrument-simulated').checked = true;
  get('instrument-simulated').disabled = false;
  get('od-save-result').hidden = false;
  return {get, document};
}

async function fixture(t) {
  const ws = openWorkspace(':memory:');
  t.after(() => ws.close());
  const calls = [], io = {count: path => calls.filter(p => p === path).length};
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.match(path, /^\/api\//);
    calls.push(path);
    const send = () => ws.handle(new Request('colorlens://local' + path, options));
    return io.intercept ? io.intercept(path, send) : send();
  });
  const {get, document} = controls();
  const window = new EventTarget();
  const entry = await transport.request('/api/notebook/create', {data: {
    title: '虚构实验', date: '2024-02-29', tags: ['模拟数据']
  }});
  const notes = {entry, analysisOwner: entry.id}, location = {hash: '#analysis/' + entry.id};
  const oldResult = {simulated: true, rows: [{od: 0.135}]};
  const state = {assayId: 'il6', path: 'instrument', mode: 'research', instrumentResult: oldResult, instrumentFilename: 'SIM-OLD.csv'};
  get('instrument-csv').addEventListener('input', () => {
    state.instrumentResult = null;
    get('od-save-result').hidden = true;
  });
  const ctx = createContext({
    ...transport, window, document, notes, state, location, parseCsv, Event, AbortController, TextEncoder, Uint8Array,
    writable: () => notes.entry.data.status === 'draft' && !notes.entry.deleted, lockEditor() {}, toast() {},
    previewValues: null, notebookDataMatches: null, mountChartInspection: null, mountActionDialog: () => async () => true,
    containsRegionPoint: null, insetRegion: null, maxRegionVertices: null, traceRegion: null, validRegion: null,
    fitPhotoRegistration: null, projectPhotoRegion: null, transformPoint: null,
    Option: class { constructor(label, value) { this.value = value; } },
    createImageBitmap: async () => ({width: 80, height: 40, close() {}}),
    ColorLensReadingPhotoDigits: {
      canvas: (width, height) => Object.assign(get('scratch'), {width, height}),
      projection: () => (x, y) => [x * 80, y * 40],
      scan: () => [{n: 0, v: '0.41'}, {n: 1, v: ''}]
    }
  });
  runInContext(web('cloud.mjs').replace(/^import .*$/gm, ''), ctx, {filename: 'cloud.mjs'});
  const cloud = window.ColorLensCloud, api = cloud.api;
  window.COLORLENS.user = (await api('/api/workspace')).user;
  const notebook = web('notebook.js');
  const fn = name => notebook.match(new RegExp('  (?:async )?function ' + name + '\\([^]*?\\n  }'))[0];
  runInContext([fn('analysisLink'), fn('retainReading'), 'let instrumentSimulatedLocked = false;'].join('\n'), ctx);
  window.ColorLensNotebook = {getEntry: () => notes.entry, analysisLink: ctx.analysisLink, retainReading: ctx.retainReading};
  window.ColorLensElisa = {active: () => false};
  window.ColorLensQpcr = {};
  window.ColorLensMethods = {renderPath() { get('instrument-simulated').disabled = runInContext('instrumentSimulatedLocked', ctx); }};
  for (const file of ['reading-history.js', 'reading-photo-core.js', 'reading-photo.js']) runInContext(web(file), ctx, {filename: file});

  function check(node) { assert.ok(!node.disabled); node.checked = true; node.oninput(); }
  async function prepare() {
    assert.equal(window.ColorLensReadingPhoto.open(), true);
    const file = new File([png], 'SIMULATED-reading.png', {type: 'image/png'});
    get('rp-file').onchange({target: {files: [file]}});
    await new Promise(resolve => setImmediate(resolve));
    get('rp-plain').checked = true;
    get('rp-map').value = 'new';
    get('rp-map').onchange();
    get('rp-scan').onclick();
    const inputs = get('rp-list').querySelectorAll('input');
    const cell = inputs.find(n => n.dataset.column === 'od');
    assert.ok(cell, get('rp-status').textContent);
    cell.value = '0.42';
    cell.oninput();
    for (const key of ['A1 已核对', 'A2 跳过']) check(inputs.find(n => n['aria-label'] === key));
    check(get('rp-keep'));
  }
  const apply = () => {
    check(get('rp-confirm'));
    assert.equal(get('rp-apply').disabled, false, get('rp-status').textContent);
    return get('rp-apply').onclick();
  };
  const read = () => api('/api/notebook/entry/' + entry.id);
  const payload = () => ({...window.ColorLensNotebook.analysisLink(), csv: get('instrument-csv').value,
    assay_id: 'il6', wavelength: 450, unit: 'OD', subtract_blank: false, simulated: get('instrument-simulated').checked,
    mode: 'research', filename: state.instrumentFilename, experiment: {name: entry.data.title, date: entry.data.date}});
  return Object.assign(io, {entry, window, location, notes, state, oldResult, get, api, prepare, apply, read, payload});
}

async function failFill(f) {
  const methods = f.window.ColorLensMethods, render = methods.renderPath;
  methods.renderPath = () => { methods.renderPath = render; render(); throw Error('SIMULATED_FILL_FAILURE'); };
  await f.prepare();
  await f.apply();
  assert.match(f.get('rp-status').textContent, /SIMULATED_FILL_FAILURE/);
  assert.equal(f.get('rp-confirm').checked, false);
  assert.equal(f.get('rp-apply').disabled, true);
  assert.ok(f.get('rp-list').querySelectorAll('input').every(input => input.disabled));
  assert.equal(f.get('instrument-csv').value, draft);
  assert.equal(f.get('instrument-unit').value, 'OD');
  assert.equal(f.get('instrument-simulated').disabled, false);
  assert.equal(f.state.instrumentFilename, 'SIM-OLD.csv');
  assert.equal(f.state.instrumentResult, f.oldResult);
  assert.equal(f.get('od-save-result').hidden, false);
  const kept = await f.read();
  assert.equal(kept.revision, f.entry.revision + 1);
  assert.equal(kept.attachments.length, 1);
  assert.equal(kept.analyses.length, 0);
  return kept;
}

test('P4 保留原图会使旧复盘失效，重试填表不再改版本，手动归档仍指向同一原件', async t => {
  const f = await fixture(t);
  const project = (path, data) => f.api('/api/project-workbench/' + path, data);
  const {project: created} = await project('project/create', {title: '虚构课题'});
  const {project: linked} = await project('project/link-entry', {
    project_id: created.id, revision: created.revision, entry_id: f.entry.id
  });
  const selection = {project_id: linked.id, project_revision: linked.revision, entry_ids: [f.entry.id]};
  const preview = async () => ({...selection, sources: (await project('review/preview', selection)).sources});
  const before = await preview();
  const kept = await failFill(f);
  await assert.rejects(project('review/save', before), {status: 409});
  const fresh = await preview();
  assert.notEqual(fresh.sources, before.sources);
  const [file] = kept.attachments;
  assert.equal(file.sha256, await transport.sha(png));
  assert.deepEqual(Buffer.from(await transport.getBytes(file.id)), png);
  const review = await f.api('/api/flow/readings?entry=' + kept.id + '&file=' + file.id);
  assert.equal(review.items[0].value, '0.42');
  assert.equal(review.items[1].skip, true);
  await f.apply();
  assert.equal(await transport.sha(f.payload().csv), review.table_sha256);
  assert.equal(f.state.instrumentResult, null);
  assert.equal(f.get('instrument-simulated').disabled, true);
  assert.equal(f.count(begin), 1);
  assert.equal(f.count(finish), 1);
  assert.deepEqual(await f.read(), kept);
  const {review: saved} = await project('review/save', fresh);
  assert.equal(saved.preview.experiments[0].revision, kept.revision);
  const shot = await f.api('/api/instrument/export', f.payload());
  const restored = await f.api('/api/restore', {id: shot.id});
  assert.equal(restored.reading_review_id, file.id);
  assert.equal(restored.instrument_input.csv, f.payload().csv);
  await assert.rejects(project('review/save', {...fresh, id: saved.id, revision: saved.revision}), {status: 409});
  assert.deepEqual((await project('review/detail', {id: saved.id})).review, saved);
});

test('P4 原图落库后回执与首次回读都丢失，再确认复用上传编号，保留跳过和更正', async t => {
  const f = await fixture(t);
  await f.prepare();
  const lost = [finish, '/api/notebook/entry/' + f.entry.id];
  f.intercept = async (path, send) => {
    const response = await send();
    if (path === lost[0] && response.ok) { lost.shift(); throw new TypeError('SIMULATED_LOSS'); }
    return response;
  };
  await f.apply();
  assert.deepEqual(lost, []);
  assert.equal(f.get('instrument-csv').value, draft);
  const kept = await f.read();
  assert.equal(kept.attachments.length, 1);
  await f.apply();
  assert.equal(f.count(begin), 1);
  assert.deepEqual(await f.read(), kept);
  assert.equal(f.window.ColorLensReadingHistory.reference(f.payload()), kept.attachments[0].id);
  assert.equal(parseCsv(f.payload().csv)[0].od, '0.42');
  assert.equal(parseCsv(f.payload().csv).length, 1);
});

test('P4 原图回执丢失，首次回读前实验已经完成，保留草稿并阻止填表', async t => {
  const f = await fixture(t);
  await f.prepare();
  f.intercept = async (path, send) => {
    const response = await send();
    if (path === finish && response.ok) {
      f.intercept = null;
      const kept = await response.json();
      await f.api('/api/notebook/save', {id: kept.id, revision: kept.revision, data: {...kept.data, status: 'complete'}});
      throw new TypeError('SIMULATED_LOSS');
    }
    return response;
  };
  await f.apply();
  const current = await f.read();
  assert.equal(current.data.status, 'complete');
  assert.equal(current.attachments.length, 1);
  assert.equal(current.analyses.length, 0);
  assert.equal(f.get('instrument-csv').value, draft);
  assert.equal(f.state.instrumentResult, f.oldResult);
  assert.equal(f.window.ColorLensReadingHistory.reference(f.payload()), undefined);
});

for (const change of ['切换同名实验', '跳转页面', '完成实验', '改变核对内容']) {
  test('P4 仅重试填表期间' + change + '，不覆盖草稿、不重传、不归档', async t => {
    const f = await fixture(t);
    const kept = await failFill(f);
    let intercepted = false;
    f.intercept = async (path, send) => {
      if (!detail(path)) return send();
      intercepted = true;
      f.intercept = null;
      if (change === '切换同名实验') {
        f.notes.entry = await f.api('/api/notebook/create', {data: kept.data});
        f.notes.analysisOwner = f.notes.entry.id;
      } else if (change === '跳转页面') {
        f.location.hash = '#notebook';
        f.window.dispatchEvent(new Event('hashchange'));
      } else if (change === '完成实验') {
        await f.api('/api/notebook/save', {id: kept.id, revision: kept.revision, data: {...kept.data, status: 'complete'}});
      } else {
        const data = await (await send()).json();
        data.items[0].candidate = '0.43'; // Identical image and CSV, different correction.
        return Response.json(data);
      }
      return send();
    };
    await f.apply();
    assert.ok(intercepted);
    assert.equal(f.get('rp-confirm').disabled, true);
    assert.equal(f.get('instrument-csv').value, draft);
    assert.equal(f.state.instrumentResult, f.oldResult);
    assert.equal(f.count(begin), 1);
    assert.equal(f.count('/api/instrument/export'), 0);
    const current = await f.read();
    assert.deepEqual(current.attachments, kept.attachments);
    assert.equal(current.analyses.length, 0);
    if (change === '切换同名实验') assert.equal(f.notes.entry.attachments.length, 0);
  });
}
