import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext, runInContext} from 'node:vm';
import {openWorkspace} from '../shell/workspace.mjs';
import {measurePhoto} from '../engine/src/photo-compute.mjs';
import {parseCsv} from '../engine/src/instrument-input.mjs';
import * as transport from '../engine/web/transport.mjs';

// Two fictional 80 x 40 grayscale PNGs. No files, profiles or network connections.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAFAAAAAoCAAAAABMCyLdAAAAJUlEQVR4nO3MMQEAAAwCIGMb3xDbCQFIn0UoFAqFQqFQKBQKbwZo8txMOgCeKwAAAABJRU5ErkJggg==', 'base64');
const annotation = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAFAAAAAoCAAAAABMCyLdAAAAJUlEQVR4nO3MMQEAAAwCIIvb3RDbCQFIn0UoFAqFQqFQKBQKbwYCJhrblA824wAAAABJRU5ErkJggg==', 'base64');
const source = name => readFileSync(new URL('../engine/web/' + name, import.meta.url), 'utf8');
const {sha} = transport;
const photo = (date = '2024-02-29', name = '模拟同名实验') => ({
  image_id: 'SIM-PHOTO', assay_id: 'generic', mode: 'research', experiment: {name, date},
  rois: [{id: 'R1', x: 0, y: 0, w: 80, h: 40, label: 'SIM', role: 'control'}], control_id: 'R1'
});

async function fixture(t) {
  const db = openWorkspace(':memory:');
  t.after(() => db.close());
  const calls = [], notes = {entry: null};
  const io = {calls, count: path => calls.filter(item => item.path === path).length};
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.match(path, /^\/api\//);
    const call = {path, body: options.body && JSON.parse(options.body)};
    calls.push(call);
    const send = () => db.handle(new Request('colorlens://local' + path, options));
    return io.intercept ? io.intercept(call, send) : send();
  });
  const window = {addEventListener() {}, ColorLensAnnotatedImage: async () => ({annotation: new Blob([annotation])})};
  const document = {addEventListener() {}, documentElement: {dataset: {workspaceView: 'analysis'}}};
  const pixels = new Uint8ClampedArray(80 * 40 * 4).fill(120);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  const simulatedAsset = {image_id: 'SIM-PHOTO', simulated: true, bytes: png, pixels,
    image: {width: 80, height: 40, filename: 'SIMULATED-photo.png', sha256: await sha(png)}};
  // Load the renderer without mounting unrelated pages. The worker fallback, transport,
  // upload tickets, review verification and notebook routes all run production code.
  const context = createContext({
    window, document, simulatedAsset, ...transport, measurePhoto, parseCsv,
    Uint8Array, Blob, crypto, TextEncoder, atob, AbortController, Event,
    mountActionDialog: () => async () => true, previewValues: null, notebookDataMatches: null, mountChartInspection: null,
    containsRegionPoint: null, insetRegion: null, maxRegionVertices: null, traceRegion: null, validRegion: null,
    fitPhotoRegistration: null, projectPhotoRegion: null, transformPoint: null,
    notes, state: {busy: false, path: 'instrument', mode: 'research', assayId: 'il6'},
    writable: () => notes.entry?.data.status === 'draft', lockEditor() {}, toast() {}, location: {hash: '#analysis'}
  });
  runInContext(source('cloud.mjs').replace(/^import .*$/gm, '') + '\nasset=simulatedAsset;', context, {filename: 'cloud.mjs'});
  const cloud = window.ColorLensCloud, api = cloud.api;
  window.COLORLENS.user = (await api('/api/workspace')).user;
  const notebook = source('notebook.js');
  const method = name => notebook.match(new RegExp('  (?:async )?function ' + name + '\\([^]*?\\n  }'))[0];
  runInContext(method('analysisLink') + '\n' + method('retainReading') +
    '\nwindow.ColorLensNotebook = {analysisLink, retainReading, getEntry: () => notes.entry};', context);
  const link = entry => {
    notes.entry = entry;
    notes.analysisOwner = entry?.id;
    context.location.hash = '#analysis/' + (entry?.id || '');
  };
  return Object.assign(io, {api, cloud, context, notes, window, link,
    create: () => api('/api/notebook/create', {data: {title: '模拟同名实验', date: '2024-02-29', tags: ['模拟数据']}}),
    get: id => api('/api/notebook/entry/' + id),
    list: async id => (await api('/api/flow/readings?entry=' + id)).items,
    save: payload => api('/api/export', {...payload, ...window.ColorLensNotebook.analysisLink()})
  });
}

function loseResponse(io, route) {
  io.intercept = async ({path}, send) => {
    const response = await send();
    if (path === route && response.ok) {
      io.intercept = null;
      throw new TypeError('SIMULATED_LOST_RECEIPT');
    }
    return response;
  };
}

test('independent photo uses the chosen leap day, and an acknowledged retry reuses the exact snapshot', async t => {
  const f = await fixture(t);
  loseResponse(f, '/api/analysis/photo');
  await assert.rejects(f.save(photo()), /写入确认/);
  const saved = await f.save(photo());
  const entry = await f.get(saved.entry_id);
  const record = await f.api('/api/restore', {id: saved.id});
  assert.equal(entry.data.date, '2024-02-29');
  assert.equal(record.experiment.date, entry.data.date);
  assert.equal(f.count('/api/notebook/create'), 1);
  assert.equal(f.count('/api/files/begin'), 2);
  assert.deepEqual(entry.analyses.map(item => item.record_id), [saved.id]);
  assert.deepEqual(entry.attachments.map(item => item.sha256), [await sha(png), await sha(annotation)]);
  const requests = f.calls.filter(call => call.path === '/api/analysis/photo');
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].body, requests[0].body);
});

test('blank photo date uses the notebook default in both places and an impossible date writes no file', async t => {
  const f = await fixture(t);
  await assert.rejects(f.save(photo('2025-02-29')), /日期无效/);
  assert.equal(f.count('/api/files/begin'), 0);
  const saved = await f.save(photo(''));
  const entry = await f.get(saved.entry_id);
  assert.match(entry.data.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal((await f.api('/api/restore', {id: saved.id})).experiment.date, entry.data.date);
});

test('unlinked upload retry accepts its own ticket once, never another revision, date or title', async t => {
  const f = await fixture(t);
  loseResponse(f, '/api/files/finish');
  await assert.rejects(f.save(photo()), /写入确认/);
  const saved = await f.save(photo());
  assert.equal(f.count('/api/notebook/create'), 1);
  assert.equal(f.count('/api/files/begin'), 2);
  assert.equal((await f.get(saved.entry_id)).attachments.length, 2);
  loseResponse(f, '/api/files/finish');
  await assert.rejects(f.save(photo()), /写入确认/);
  const previous = await f.get(f.calls.findLast(call => call.path === '/api/files/begin').body.id);
  await f.api('/api/notebook/save', {id: previous.id, revision: previous.revision, data: {...previous.data, body: '模拟外部修改'}});
  await assert.rejects(f.save(photo()), /其他窗口/);
  loseResponse(f, '/api/files/finish');
  await assert.rejects(f.save(photo('2024-03-01')), /写入确认/);
  const next = await f.get(f.calls.findLast(call => call.path === '/api/files/begin').body.id);
  assert.notEqual(next.id, previous.id);
  assert.equal(next.data.date, '2024-03-01');
  const renamed = await f.save(photo('2024-03-01', '模拟另一个实验'));
  assert.notEqual(renamed.entry_id, next.id);
  for (const item of [previous, next]) {
    const unchanged = await f.get(item.id);
    assert.equal(unchanged.attachments.length, 1);
    assert.equal(unchanged.analyses.length, 0);
  }
});

test('same-title linked experiments never share an attachment or pending snapshot', async t => {
  const f = await fixture(t);
  const a = await f.create(), b = await f.create();
  f.link(a);
  loseResponse(f, '/api/analysis/photo');
  await assert.rejects(f.save(photo()), /写入确认/);
  f.link(b);
  const saved = await f.save(photo());
  assert.equal(saved.entry_id, b.id);
  for (const id of [a.id, b.id]) {
    const entry = await f.get(id);
    assert.equal(entry.attachments.length, 2);
    assert.ok(entry.attachments.every(item => item.entry_id === id));
    assert.equal(entry.analyses.length, 1);
  }
  f.window.ColorLensAnnotatedImage = async () => { f.link(a); return {annotation: new Blob([annotation])}; };
  await assert.rejects(f.save(photo()), /关联的实验已变化/);
  assert.equal(f.count('/api/analysis/photo'), 2);
  assert.equal(f.count('/api/files/begin'), 4);
});
