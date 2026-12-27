import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext, runInContext} from 'node:vm';
import {parseCsv} from '../engine/src/instrument-input.mjs';

// No browser: a small DOM contract for the classic script. A white synthetic bitmap
// must actually scan empty; only explicit manual correction can make it writable.
function fixture(method) {
  const controls = new Map(), mounted = new Map(), listeners = new Map(), calls = [];
  const pending = [];
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.dataset = {};
      this.options = [];
      this.value = '';
      this.textContent = '';
    }
    set innerHTML(value) {
      for (const [, id] of value.matchAll(/id="([^"]+)"/g)) controls.set(id, new Element(id));
      controls.get('rp-map').options = [{}, {}];
      controls.get('rp-start').value = 'A1';
      controls.get('rp-rows').value = controls.get('rp-cols').value = '1';
      controls.get('rp-style').value = 'hand';
      controls.get('rp-simulated').checked = true;
    }
    append(...nodes) { this.children.push(...nodes); }
    before(node) { mounted.set(node.id, node); }
    after(node) { this.before(node); }
    querySelector(selector) {
      const el = controls.get(selector.slice(1));
      assert.ok(el, selector);
      return el;
    }
    querySelectorAll() { return [get('qpcr-input-type'), get('qpcr-method')]; }
    add(option) { if (!this.options.length) this.value = option.value; this.options.push(option); }
    setAttribute(name, value) { this[name] = value; }
    replaceChildren() { this.options = []; this.children = []; }
    showModal() { this.open = true; }
    close() { this.open = false; }
    remove() {}
    focus() {}
    dispatchEvent() { calls.push('input'); }
    getContext() {
      return {
        drawImage() {}, fillRect() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
        arc() {}, fill() {}, stroke() {}, putImageData() {},
        createImageData: (w, h) => ({data: new Uint8ClampedArray(w * h * 4)}),
        getImageData: (x, y, w, h) => ({data: new Uint8ClampedArray(w * h * 4).fill(255)})
      };
    }
    toDataURL() { return ''; }
  }
  function get(id) {
    if (mounted.has(id)) return mounted.get(id);
    if (!controls.has(id)) controls.set(id, new Element(id));
    return controls.get(id);
  }
  for (const id of ['instrument-import', 'elisa-import', 'qpcr-demo']) get(id);
  get('assay-select').selectedOptions = [{textContent: '模拟方法'}];
  get('qpcr-input-type').value = 'dct';
  get('qpcr-method').value = 'ddct';
  get('elisa-unit').value = '模拟单位';
  const entry = {id: 'test-entry', revision: 5, data: {title: '模拟实验', status: 'draft'}};
  const state = {busy: false, path: 'instrument', assayId: method === 'qPCR' ? 'qpcr' : 'il6'};
  const events = {addEventListener: (name, fn) => listeners.set(name, fn)};
  const document = {
    ...events, readyState: 'loading', documentElement: {dataset: {workspaceView: 'analysis'}},
    body: new Element('body'), createElement: tag => new Element(tag),
    getElementById: id => id.startsWith('reading-photo-') ? mounted.get(id) : get(id)
  };
  const context = createContext({
    TextEncoder, atob, AbortController, Event, state, document, location: {hash: '#analysis/test-entry'},
    toast() {}, Option: class { constructor(text, value) { this.value = value; } },
    createImageBitmap: () => new Promise(resolve => pending.push(() => resolve({width: 120, height: 80, close() {}}))),
    window: {
      ...events, ColorLensCsv: {parse: parseCsv},
      ColorLensNotebook: {getEntry: () => entry, analysisLink: () => ({entry_id: entry.id, entry_revision: entry.revision})},
      ColorLensElisa: {active: () => method === 'ELISA', loadCsv(...args) { get('elisa-unit').value = ''; calls.push(['ELISA', ...args]); }},
      ColorLensQpcr: {loadCsv: (...args) => calls.push(['qPCR', ...args])},
      ColorLensMethods: {renderPath: () => calls.push('render')}
    }
  });
  runInContext('let instrumentSimulatedLocked = false;', context);
  for (const file of ['-glyphs', '-digits', '-core', '']) {
    const code = readFileSync(new URL('../engine/web/reading-photo' + file + '.js', import.meta.url), 'utf8');
    runInContext(code, context);
  }
  listeners.get('DOMContentLoaded')();
  const open = context.window.ColorLensReadingPhoto.open;
  function choose(name) {
    get('rp-file').onchange({target: {files: [{name, size: 200, type: 'image/png'}]}});
  }
  async function prepare() {
    assert.equal(open(), true);
    assert.equal(open(), false);
    choose('模拟.png');
    pending.shift()();
    await new Promise(resolve => setImmediate(resolve));
    get('rp-scan').onclick();
    assert.equal(get('rp-confirm').disabled, true);
    const row = get('rp-list').children[0];
    const inputs = [];
    function visit(node) {
      if (node.tag === 'input') inputs.push(node);
      for (const child of node.children || []) visit(child);
    }
    visit(row);
    const reading = inputs[0];
    assert.equal(reading.value, '');
    reading.value = '0.42';
    reading.oninput();
    const check = inputs.find(node => node['aria-label'] === 'A1 已核对');
    check.checked = true;
    check.oninput();
    const confirm = get('rp-confirm');
    assert.equal(confirm.disabled, false);
    confirm.checked = true;
    confirm.oninput();
    assert.equal(get('rp-apply').disabled, false);
    return reading;
  }
  return {mounted, get, calls, context, open, prepare, entry, choose, pending};
}

test('classic scripts mount once at three anchors and discard stale/cancelled image decodes', async () => {
  const f = fixture('OD');
  assert.deepEqual([...f.mounted.keys()], ['reading-photo-instrument', 'reading-photo-elisa', 'reading-photo-qpcr']);
  assert.equal(f.open(), true);
  f.choose('先选.png');
  f.choose('后选.png');
  f.pending[1]();
  await new Promise(resolve => setImmediate(resolve));
  f.pending[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.get('rp-source-name').textContent, '后选.png');
  f.choose('已取消.png');
  f.get('rp-cancel').onclick();
  f.open();
  f.pending[2]();
  await new Promise(resolve => setImmediate(resolve));
  assert.notEqual(f.get('rp-source-name').textContent, '已取消.png');
  assert.deepEqual(f.calls, []);
});

for (const method of ['OD', 'ELISA', 'qPCR']) test(method + ' routes only confirmed manual corrections to its own input', async () => {
  const f = fixture(method);
  await f.prepare();
  assert.deepEqual(f.calls, []);
  f.get('rp-apply').onclick();
  if (method === 'OD') {
    assert.deepEqual(f.calls, ['input', 'render']);
    assert.equal(parseCsv(f.get('instrument-csv').value)[0].od, '0.42');
    assert.equal(runInContext('instrumentSimulatedLocked', f.context), true);
  } else {
    const [[route, csv, filename, simulated]] = f.calls;
    assert.equal(route, method);
    assert.equal(simulated, true);
    assert.match(filename, /^SIMULATED-/);
    assert.equal(parseCsv(csv, [])[0][method === 'ELISA' ? 'od' : 'delta_ct'], '0.42');
    assert.equal(f.get('elisa-unit').value, '模拟单位');
    assert.equal(f.get('instrument-csv').value, '');
  }
});

test('editing revokes confirmation, and a later entry revision or input type rejects the write', async () => {
  const f = fixture('OD');
  const input = await f.prepare();
  input.value = '0.43';
  input.oninput();
  assert.equal(f.get('rp-confirm').checked, false);
  f.get('rp-apply').onclick();
  assert.deepEqual(f.calls, []);
  for (const field of ['revision', 'type', 'text']) {
    const g = fixture('qPCR');
    await g.prepare();
    if (field === 'revision') g.entry.revision++;
    if (field === 'type') g.get('qpcr-input-type').value = 'ct';
    if (field === 'text') g.get('qpcr-csv').value = '外部输入';
    g.get('rp-apply').onclick();
    assert.match(g.get('rp-status').textContent, /失效/);
    assert.deepEqual(g.calls, []);
  }
});
