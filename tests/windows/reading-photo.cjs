'use strict';
// From desktop: CL_FLOW_DEV=1 for Electron, or CL_FLOW_DEV=0 and CL_EXE=<unpacked ColorLens.exe>.
// Only the new process from window.cjs is controlled. All confirmations below are HTML controls.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {start, root, exe} = require('./window.cjs');

const dev = process.env.CL_FLOW_DEV === '1';
const base = path.dirname(root);
function directory(parent, name) {
  const dir = path.join(parent, name);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir);
  assert(fs.lstatSync(dir).isDirectory() && !fs.lstatSync(dir).isSymbolicLink(), dir);
  return dir;
}
const temp = fs.mkdtempSync(path.join(directory(directory(base, 'scratch'), 'photo-qa'), 'run-'));
process.env.TMP = process.env.TEMP = temp;
const out = path.join(directory(directory(base, 'evidence'), 'photo-test'), path.basename(temp));
fs.mkdirSync(out);
const profile = path.join(temp, 'profile');
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const report = {
  ok: false, started: new Date().toISOString(), mode: dev ? 'dev' : 'packaged',
  exe, profile, script: digest(__filename), steps: [], scans: [], writes: [], failures: []
};
const save = () => fs.writeFileSync(path.join(out, 'reading-photo.json'), JSON.stringify(report, null, 2));
function step(name) { report.steps.push(name); save(); console.log('PASS', name); }
function failure(name, reason) {
  report.failures.push({name, reason: String(reason.stack || reason)});
  save(); console.error('FAIL', name, reason);
}
const print = ['0.460','0.490','0.520','0.470','0.880','0.920','0.960','0.680'];
const hand = ['24','15','28','13','7','17','29','14'];
const ids = {instrument: 'OD', elisa: 'ELISA', qpcr: 'qPCR'};
const dialog = '#reading-photo-dialog';
const cell = i => '#rp-list [data-index="' + i + '"]';
const input = (i, column) => cell(i) + ' [data-column="' + column + '"]';
const review = i => cell(i) + ' [aria-label$=" 已核对"]';
const skip = i => cell(i) + ' [aria-label$=" 跳过"]';

async function verify(app) {
  const {p} = app;
  await app.ctx.setOffline(true);
  assert.match(p.url(), /^colorlens:\/\/local\//);
  assert(await p.evaluate(() => !!window.desktopLab));
  assert.equal(app.ctx.pages().length, 1);
  assert(fs.statSync(path.join(profile, 'Lab', 'workspace.sqlite')).isFile());
  report.pid = app.cmd.pid;
  await p.setViewportSize({width: 1440, height: 960});
  const click = s => p.locator(s).click();
  const check = s => p.locator(s).check();
  const wait = (fn, arg) => p.waitForFunction(fn, arg, {timeout: 8000});
  const val = s => p.inputValue(s);
  const text = s => p.innerText(s);
  const shot = name => p.screenshot({path: path.join(out, name + '.png'), scale: 'css'});
  const snapshot = () => p.evaluate(() => Object.fromEntries(
    ['instrument','elisa','qpcr'].map(k => [k, document.getElementById(k + '-csv').value])));
  const rows = id => p.evaluate(id => window.ColorLensCsv.parse(document.getElementById(id + '-csv').value, []), id);
  const blocked = async () => {
    assert(await p.isDisabled('#rp-confirm'), await text('#rp-status'));
    assert(await p.isDisabled('#rp-apply'));
  };
  const confirm = async () => {
    assert(await p.isEnabled('#rp-confirm'), await text('#rp-status'));
    assert(!await p.isChecked('#rp-confirm'));
    assert(await p.isDisabled('#rp-apply'));
    await check('#rp-confirm');
    assert(await p.isEnabled('#rp-apply'));
  };
  let before, prefix, owner, other, name;
  async function open(id) {
    prefix = id;
    before = await snapshot();
    await click('#reading-photo-' + id);
    await p.locator(dialog + '[open]').waitFor();
    const caption = await text('#rp-owner');
    assert(caption.includes(owner.id.slice(0,8)) && caption.includes(' / ' + ids[id] + ' / '), caption);
    assert.equal(await p.evaluate(() => window.ColorLensReadingPhoto.open()), false);
    assert.equal(await val('#rp-map'), before[id].trim() ? 'template' : 'new');
  }
  async function cancel(escape = false) {
    if (escape) await p.keyboard.press('Escape');
    else await click('#rp-cancel');
    await p.locator(dialog).waitFor({state: 'detached'});
    assert.deepEqual(await snapshot(), before);
  }
  async function demo(style = 'print') {
    await click(style === 'hand' ? '#rp-hand-demo' : '#rp-demo');
    await p.locator('#rp-scan:enabled').waitFor();
    assert.equal(await val('#rp-style'), style);
    assert.deepEqual(await Promise.all(['start','rows','cols'].map(k => val('#rp-' + k))), ['A1','2','4']);
    assert(await p.isChecked('#rp-simulated') && await p.isDisabled('#rp-simulated'));
  }
  async function draw(fromX, fromY, toX, toY) {
    const image = p.locator('#rp-image');
    await image.scrollIntoViewIfNeeded();
    const {x,y,width,height} = await image.boundingBox();
    await p.mouse.move(x + fromX, y + fromY);
    await p.mouse.down();
    try { await p.mouse.move(x + width * toX - 1, y + height * toY - 1, {steps: 4}); }
    finally { await p.mouse.up(); }
  }
  // The entire demo is 2 x 4. Crop the matching top-left submatrix before changing grid size.
  async function region(cols = 2, start = 'A1') {
    const {width:w,height:h} = await p.locator('#rp-image').boundingBox();
    await draw(w-2, 2, cols/4, 0);
    await draw(w-2, h-2, cols/4, .5);
    await draw(2, h-2, 0, .5);
    await p.fill('#rp-start', start);
    await p.fill('#rp-rows', '1');
    await p.fill('#rp-cols', String(cols));
  }
  async function scan(label, column, expected) {
    name = label;
    assert.equal(await val('#rp-column'), column);
    await click('#rp-scan');
    const raw = await p.locator('.rp-cell').evaluateAll((cells, col) => cells.map(c => ({
      mapped: c.querySelector('strong').textContent, value: c.querySelector('[data-column="' + col + '"]')?.value,
      candidate: c.querySelector('.rp-tile small').textContent, issue: c.dataset.issue === 'true'
    })), column);
    assert.equal(raw.length, expected.length, await text('#rp-status'));
    await wait(() => [...document.querySelectorAll('.rp-tile img')].every(i => i.complete && i.naturalWidth > 0));
    assert.match(await text('#rp-confirm-label'), new RegExp(column));
    assert(await p.isDisabled('#rp-apply'));
    assert.deepEqual(await snapshot(), before);
    const mismatches = raw.flatMap((r,i) => r.value !== undefined && r.value !== expected[i] ? [r.mapped] : []);
    report.scans.push({name, column, expected, raw, mismatches});
    console.log('SCAN', label, raw.map(r => r.value ?? '-').join(' '));
    if (expected.some(Boolean)) assert(raw.some(r => r.value), 'No digits recognized');
    for (const [i,r] of raw.entries()) {
      if (r.value !== undefined && r.value !== expected[i] && !r.issue)
        failure('Unflagged OCR discrepancy',label + ' ' + r.mapped + ' expected ' + expected[i] + ', got ' + r.value);
    }
    return raw;
  }
  async function edit(i, column, value) {
    if (await val(input(i, column)) !== value) await p.fill(input(i, column), value);
    await check(review(i));
  }
  async function apply(expected) {
    assert.deepEqual(await snapshot(), before);
    await confirm();
    await click('#rp-apply');
    await p.locator(dialog).waitFor({state: 'detached'});
    const after = await snapshot();
    for (const id of Object.keys(ids)) if (id !== prefix) assert.equal(after[id], before[id], id);
    const csv = '#' + prefix + '-csv';
    assert.deepEqual(await rows(prefix), expected);
    assert(await p.isChecked('#' + prefix + '-simulated') && await p.isDisabled('#' + prefix + '-simulated'));
    assert((await text('#' + prefix + '-filename')).includes('SIMULATED-photo-' + ids[prefix] + '.csv'));
    assert.equal(await p.evaluate(() => state.instrumentResult), null);
    assert.equal(await p.evaluate(() => window.ColorLensNotebook.analysisLink().entry_id), owner.id);
    if (prefix !== 'instrument') assert(!await p.isChecked('#' + prefix + '-assumptions'));
    report.writes.push({name, prefix, before: before[prefix], after: after[prefix]});
    await p.locator(csv).evaluate(node => node.scrollIntoView({block:'center',behavior:'instant'}));
    await shot(name + '-written');
  }
  async function runCase(label, fn) {
    try { await fn(); step(label); }
    catch (err) {
      failure(label, err);
      await shot('failure-' + report.failures.length).catch(() => {});
      if (await p.locator(dialog).isVisible()) await click('#rp-cancel');
    }
  }

  await wait(() => window.ColorLensReadingPhoto && document.documentElement.dataset.workspaceView === 'notebook');
  assert.equal(await p.locator('.reading-photo-open').count(), 3);
  assert.equal(await p.evaluate(() => window.ColorLensReadingPhoto.open()), false);
  [owner,other] = await p.evaluate(async () => {
    const make = async () => {
      const {id,revision} = await window.ColorLensCloud.api('/api/notebook/create', {
        data:{title:'模拟 · 读数核对',date:'2026-12-23',kind:'research',body:'隔离窗口测试',tags:['模拟']}
      });
      return {id,revision};
    };
    return [await make(), await make()];
  });
  assert(owner.id && other.id && owner.id !== other.id);
  report.entries = [owner,other];
  await click('#flow-select');
  await click('#flow-entries [data-entry-id="' + owner.id + '"]');
  await wait(id => window.ColorLensNotebook.getEntry()?.id === id, owner.id);
  const group = p.locator('details:not([open]):has(> #nav-instrument) > summary');
  if (await group.isVisible()) await group.click();
  await click('#nav-instrument');
  await p.locator('#instrument-csv').waitFor();
  assert.equal(await val('#assay-select'), 'il6');
  assert.equal(await val('#elisa-mode'), 'od');
  assert.deepEqual(await snapshot(), {instrument:'',elisa:'',qpcr:''});
  step('Offline window, two same-title mock entries, correct owner, three entry points');

  await runCase('OD print, overlay, empty cell, zero, skip, re-confirm and lock', async () => {
    await p.fill('#instrument-wavelength','462');
    await open('instrument');
    await demo();
    const raw = await scan('01-od','od',print);
    const wells = ['A1','A2','A3','A4','B1','B2','B3','B4'];
    assert.deepEqual(raw.map(r => r.mapped), wells);
    // Distinguish keyboard focus from click. Sample the orange top edge of each cell.
    const highlight = () => p.locator('#rp-image').evaluate(c => {
      const ctx = c.getContext('2d');
      return [0,1].map(col => {
        const d = ctx.getImageData(col*240 + 20, 0, 200, 6).data;
        let n = 0;
        for (let i=0;i<d.length;i+=4) if (d[i] > 190 && d[i+1] < 130 && d[i+2] < 50) n++;
        return n > 100;
      });
    });
    await click(input(0,'od'));
    assert.deepEqual(await highlight(),[true,false]);
    for (let i=0;i<6 && !await p.locator(input(1,'od')).evaluate(n => n === document.activeElement);i++)
      await p.keyboard.press('Tab');
    const focused = await p.evaluate(() => document.activeElement.getAttribute('aria-label'));
    assert.match(focused,/A2 .*OD/);
    await shot('01-od-tab');
    report.keyboard = {focused, highlightedA1A2:await highlight()};
    if (report.keyboard.highlightedA1A2[0] || !report.keyboard.highlightedA1A2[1])
      failure('Keyboard focus','Click A1 OD, Tab to A2 OD. Expected A2 highlight. ' + JSON.stringify(report.keyboard));
    else step('Keyboard focus follows A1 to A2');
    await click(input(1,'od'));
    assert.deepEqual(await highlight(),[false,true]);
    await check('#rp-plain');
    assert.deepEqual(await highlight(),[false,false]);
    await p.uncheck('#rp-plain');
    await p.fill(input(0,'od'), '');
    await check(review(0));
    await blocked();
    await shot('01-od-blocked');
    await p.fill(input(0,'od'), '0');
    assert(!await p.isChecked(review(0)));
    await blocked();
    await check(review(0));
    await check(skip(1));
    for (let i=2;i<8;i++) await edit(i,'od',print[i]);
    await confirm();
    await p.fill(input(2,'od'), '0.521');
    assert(!await p.isChecked('#rp-confirm') && !await p.isChecked(review(2)));
    await blocked();
    await check(review(2));
    await shot('01-od-reviewed');
    const values = ['0',null,'0.521',...print.slice(3)];
    await apply(values.flatMap((od,i) => od === null ? [] : [{
      sample_id:wells[i],role:'sample',well:wells[i],od,reference_od:'',standard_concentration:''
    }]));
    assert.equal(await val('#instrument-wavelength'), '462');
    await click('#instrument-analyze');
    await wait(() => !state.busy && state.instrumentResult?.simulated === true);
  });

  await runCase('Handwriting, B3 correction, reframe warning, Esc and cancel preserve table/result', async () => {
    const prior = await p.evaluate(() => state.instrumentResult);
    await open('instrument');
    await demo('hand');
    await p.selectOption('#rp-map','new');
    const raw = await scan('02-hand','od',hand);
    assert(raw.every(r => r.issue));
    await blocked();
    await click(input(6,'od'));
    await p.locator(cell(6)).scrollIntoViewIfNeeded();
    await shot('02-hand-b3');
    for (let i=0;i<8;i++) {
      await blocked();
      await edit(i, 'od', hand[i]);
    }
    await confirm();
    await click('#rp-back');
    assert.match(await text('#rp-status'), /再次/);
    assert.equal(await val(input(6,'od')), '29');
    await cancel(true);
    await open('instrument');
    await demo();
    await p.selectOption('#rp-map','new');
    await region(1);
    await scan('02-skip','od',print.slice(0,1));
    await check(skip(0));
    await blocked();
    assert.match(await text('#rp-status'), /至少/);
    await cancel();
    assert.deepEqual(await p.evaluate(() => state.instrumentResult), prior);
  });

  await runCase('OD template, unmatched well must skip, old result invalidated', async () => {
    const expected = await rows('instrument');
    assert(await p.evaluate(() => !!state.instrumentResult));
    await open('instrument');
    await demo();
    const raw = await scan('03-od-template','od',print);
    assert.match(raw[1].mapped, /无对应行/);
    for (let i=0;i<8;i++) if (i !== 1) await edit(i,'od',print[i]);
    await blocked();
    await check(skip(1));
    const wells = ['A1','A2','A3','A4','B1','B2','B3','B4'];
    expected.forEach(r => { r.od = print[wells.indexOf(r.well)]; });
    await apply(expected);
    assert.equal(await val('#instrument-wavelength'),'462');
    assert(!await p.isVisible('#od-save-result'));
  });

  await runCase('Duplicate well blocked, reordered A02/A1, reference only, sample_id keeps zeroes', async () => {
    const csv = 'sample_id,role,well,od,reference_od\nS2,sample,A02,0.22,0.01\nS1,sample,A1,0.11,0.02';
    await p.fill('#instrument-csv',csv.replace('A02','a01'));
    await open('instrument');
    await demo();
    await click('#rp-scan');
    assert.match(await text('#rp-status'),/孔位重复/);
    await blocked();
    await cancel();
    await p.fill('#instrument-csv',csv);
    const expected = await rows('instrument');
    for (const [column,value] of [['reference_od','0.045'],['sample_id','0029']]) {
      await open('instrument');
      await demo(column === 'sample_id' ? 'hand' : 'print');
      await region(2);
      await p.selectOption('#rp-column',column);
      const raw = await scan('04-' + column,column,(column === 'sample_id' ? hand : print).slice(0,2));
      assert.match(raw[0].mapped,/A1.*2 行/);
      assert.match(raw[1].mapped,/A2.*1 行/);
      await edit(0,column,value);
      await check(skip(1));
      expected[1][column] = value;
      await apply(expected);
    }
  });

  await runCase('ELISA C1/C2, unchanged standards, dilution and parameters, assumptions reset', async () => {
    await p.selectOption('#elisa-mode','curve');
    await click('#elisa-demo');
    await wait(() => !state.busy && document.querySelector('#elisa-csv').value.includes('Sample-A'));
    const expected = await rows('elisa');
    assert(expected.some(r => r.role === 'standard'));
    await p.fill('#elisa-unit','SIM-u');
    await p.fill('#elisa-wavelength','465');
    await p.fill('#elisa-reference-wavelength','635');
    await check('#elisa-subtract');
    await check('#elisa-assumptions');
    await open('elisa');
    await demo();
    await region(2,'C1');
    const raw = await scan('05-elisa','od',print.slice(0,2));
    for (let i=0;i<2;i++) {
      const well = 'C' + (i+1), row = expected.find(r => r.well === well);
      assert.equal(row.dilution,'4');
      assert(raw[i].mapped.startsWith(well + ' '));
      row.od = i ? print[1] : '0.461';
      await edit(i,'od',row.od);
    }
    await shot('05-elisa-review');
    await apply(expected);
    for (const [k,v] of [['unit','SIM-u'],['wavelength','465'],['reference-wavelength','635']])
      assert.equal(await val('#elisa-' + k),v);
    assert(await p.isChecked('#elisa-subtract'));
  });

  await runCase('ELISA new sample, dilution lower bound and override', async () => {
    await open('elisa');
    await demo();
    await p.selectOption('#rp-map','new');
    await region(1);
    await scan('06-elisa-new','od',print.slice(0,1));
    assert.equal(await val(input(0,'dilution')),'1');
    await edit(0,'od','0.55');
    await p.fill(input(0,'dilution'),'0');
    await check(review(0));
    await blocked();
    await edit(0,'dilution','3');
    await apply([{sample_id:'A1',well:'A1',role:'sample',od:'0.55',reference_od:'',standard_concentration:'',dilution:'3'}]);
  });

  await p.selectOption('#assay-select','qpcr');
  if (await p.isVisible('#note-action-confirm')) await click('#note-action-confirm');
  await p.locator('#qpcr-entrymode').waitFor();
  await click('#qpcr-demo');
  await wait(() => document.querySelector('#qpcr-csv').value.includes('delta_ct') &&
    document.querySelector('#qpcr-quick-controls').value);
  await runCase('qPCR rows 3–4, signed/zero ΔCt, quick input warning and removal', async () => {
    const expected = await rows('qpcr');
    assert.equal(expected.length,4);
    await check('#qpcr-assumptions');
    await open('qpcr');
    await demo();
    await region();
    await p.fill('#rp-offset','3');
    const raw = await scan('07-dct','delta_ct',print.slice(0,2));
    assert.match(await text('#rp-confirm-label'),/清空快捷/);
    for (let i=0;i<2;i++) {
      assert(raw[i].mapped.includes('第 ' + (i+3) + ' 行'));
      expected[i+2].delta_ct = i ? '0' : '-2.8';
      await edit(i,'delta_ct',expected[i+2].delta_ct);
    }
    await shot('07-dct-review');
    await apply(expected);
    assert.equal(await val('#qpcr-entrymode'),'batch');
    assert.equal(await val('#qpcr-input-type'),'dct');
    for (const id of ['quick-controls','quick-samples']) assert.equal(await val('#qpcr-' + id),'');
    assert.equal(await val('#qpcr-target-gene'),'IL6');
    assert.equal(await val('#qpcr-reference-gene'),'GAPDH');
  });

  // Delay actual decoded pixels in this isolated renderer. OCR and review are never stubbed.
  await runCase('Late decode after image replacement and after cancelling and reopening', async () => {
    for (const cancelFirst of [false,true]) {
      await open('qpcr');
      await p.evaluate(() => {
        const native = window.createImageBitmap;
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        window.__qaDecode = {release,native};
        window.createImageBitmap = async (...args) => {
          window.createImageBitmap = native;
          const bitmap = await native(...args);
          window.__qaDecode.ready = true;
          await gate;
          return bitmap;
        };
      });
      try {
        await click('#rp-demo');
        await wait(() => window.__qaDecode.ready);
        assert(await p.isDisabled('#rp-scan'));
        if (cancelFirst) {
          await cancel();
          await open('qpcr');
        }
        await demo('hand');
        const image = () => p.locator('#rp-image').evaluate(c => c.toDataURL());
        const latest = await image();
        await p.evaluate(async () => {
          window.__qaDecode.release();
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        assert.equal(await val('#rp-style'),'hand');
        assert((await image()) === latest, 'Late decode replaced the visible image');
        await p.selectOption('#rp-map','new');
        const raw = await scan(cancelFirst ? '08-cancel' : '08-replace','delta_ct',hand);
        assert.equal(raw[0].value,'24');
        await cancel();
      } finally {
        await p.evaluate(() => {
          const {release,native} = window.__qaDecode;
          window.createImageBitmap = native; release(); delete window.__qaDecode;
        });
      }
    }
  });

  await runCase('Synthetic blank PNG, H12, crossed corners, keyboard, rotation and dark theme', async () => {
    if (await p.getAttribute('html','data-workbench-theme') !== 'dark') await click('#flow-theme');
    await wait(() => document.documentElement.dataset.workbenchTheme === 'dark');
    await open('qpcr');
    const blank = await p.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 480; c.height = 144;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0,0,c.width,c.height);
      return c.toDataURL().split(',')[1];
    });
    await p.setInputFiles('#rp-file',{name:'sim-blank.png',mimeType:'image/png',buffer:Buffer.from(blank,'base64')});
    await p.locator('#rp-scan:enabled').waitFor();
    await p.selectOption('#rp-map','new');
    await click('#rp-rotate');
    assert.equal(await p.getAttribute('#rp-image','width'),'144');
    for (let i=0;i<3;i++) await click('#rp-rotate');
    await p.fill('#rp-start','H12');
    await p.fill('#rp-rows','1');
    await p.fill('#rp-cols','2');
    await click('#rp-scan');
    assert.match(await text('#rp-status'), /H12/);
    await blocked();
    await p.fill('#rp-cols','1');
    await draw(2,2,.85,.85);
    await click('#rp-scan');
    assert.match(await text('#rp-status'), /交叉/);
    await blocked();
    await click('#rp-reset');
    await p.focus('#rp-image');
    const canvas = () => p.locator('#rp-image').evaluate(c => c.toDataURL());
    const initial = await canvas();
    await p.keyboard.press('2');
    await p.keyboard.press('Shift+ArrowLeft');
    assert((await canvas()) !== initial);
    await click('#rp-reset');
    assert((await canvas()) === initial);
    const [raw] = await scan('09-blank','delta_ct',['']);
    assert.equal(raw.value,'');
    assert.equal(raw.mapped,'H12');
    await blocked();
    await shot('09-blank-dark');
    await cancel();
    await click('#flow-theme');
  });

  // Change one external value without a DOM event to exercise the last check before writing.
  // Restore the simulated mutation in the same task, including if the assertion fails.
  await runCase('Stale owner, revision, lock, busy, path, method, type and external edits', async () => {
    report.rejected = [];
    for (const field of ['identity','revision','status','busy','path','assay','method','type','quick','csv']) {
      await open('qpcr');
      await demo();
      await p.selectOption('#rp-map','new');
      await region(1);
      await scan('10-stale-' + field,'delta_ct',[print[0]]);
      await edit(0,'delta_ct','-2.3');
      await confirm();
      const outcome = await p.evaluate(({field,id}) => {
        const el = name => document.getElementById(name);
        const entry = window.ColorLensNotebook.getEntry();
        const [object,key,next] = {
          identity:[entry,'id',id], revision:[entry,'revision',entry.revision+1],
          status:[entry.data,'status','complete'], busy:[state,'busy',true], path:[state,'path','photo'],
          assay:[state,'assayId','il6'], method:[el('qpcr-method'),'value','dct'],
          type:[el('qpcr-input-type'),'value','ct'], quick:[el('qpcr-quick-controls'),'value','6.8'],
          csv:[el('qpcr-csv'),'value','sample_id,group,delta_ct\nSIM,MOCK,1']
        }[field];
        const prior = object[key];
        try {
          object[key] = next;
          if (prior === next || object[key] !== next) throw Error('Invalid mutation: ' + field);
          el('rp-apply').click();
          return {preserved:object[key]===next, disabled:el('rp-apply')?.disabled,
            checked:el('rp-confirm')?.checked, status:el('rp-status')?.textContent};
        } finally { object[key] = prior; }
      },{field,id:other.id});
      assert(outcome.preserved && outcome.disabled && outcome.checked === false,field + ': ' + JSON.stringify(outcome));
      assert.match(outcome.status,/失效/);
      report.rejected.push(field);
      if (field === 'revision') await shot('10-stale-revision');
      await cancel();
    }
  });

  // Pause the actual, local qPCR demo response, without changing its content. If the UI allows
  // a subsequent photo write, the older response must not revert that explicit confirmation.
  async function whileDemoPending(fn) {
    await p.evaluate(() => {
      const native = window.fetch;
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      window.__qaDemo = {release,native};
      window.fetch = async (...args) => {
        const request = native(...args);
        if (String(args[0]?.url || args[0]).endsWith('/api/instrument/demo')) {
          window.fetch = native;
          const response = await request;
          window.__qaDemo.ready = true;
          await gate;
          return response;
        }
        return request;
      };
    });
    try {
      await click('#qpcr-demo');
      await wait(() => window.__qaDemo.ready);
      if (await p.evaluate(() => state.busy)) return false;
      return await fn();
    } finally {
      await p.evaluate(async () => {
        const {release,native} = window.__qaDemo;
        window.fetch = native; release();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        delete window.__qaDemo;
      });
      await wait(() => !state.busy);
    }
  }
  await runCase('qPCR delayed demo must not overwrite a newer confirmed photo', async () => {
    const confirmed = await whileDemoPending(async () => {
      if (await p.isDisabled('#reading-photo-qpcr')) return false;
      await open('qpcr');
      await demo();
      await p.selectOption('#rp-map','new');
      await region(1);
      await scan('11-late-demo','delta_ct',[print[0]]);
      await edit(0,'delta_ct','-3.75');
      await apply([{sample_id:'A1',group:'未分组',delta_ct:'-3.75',well:'A1'}]);
      return val('#qpcr-csv');
    });
    if (confirmed === false) {
      report.lateDemo = 'blocked while loading';
      return;
    }
    const after = await val('#qpcr-csv');
    report.lateDemo = {confirmed,after};
    await shot('11-late-demo-returned');
    assert.equal(after,confirmed);
  });

  // A quoted header is one metadata column even if a component looks like a Ct field.
  await runCase('qPCR quoted metadata must not select raw Ct from a ΔCt table', async () => {
    await p.selectOption('#qpcr-entrymode','batch');
    assert.equal(await val('#qpcr-input-type'),'dct');
    await p.fill('#qpcr-csv','sample_id,group,delta_ct,"note,ct_target"\nSIM,G,2,meta');
    await open('qpcr');
    await demo();
    await region(1);
    await scan('12-quoted','delta_ct',[print[0]]);
    await edit(0,'delta_ct','-1.25');
    await apply([{sample_id:'SIM',group:'G',delta_ct:'-1.25','note,ct_target':'meta'}]);
    report.quoted = {inputType:await val('#qpcr-input-type'), csv:await val('#qpcr-csv')};
    assert.equal(report.quoted.inputType,'dct');
  });

  await runCase('qPCR new raw Ct needs reference, rejects zero, changes only selected column', async () => {
    await click('#qpcr-clear');
    await click('#note-action-confirm');
    await wait(() => !document.getElementById('qpcr-csv').value);
    await p.selectOption('#qpcr-input-type','ct');
    await open('qpcr');
    await demo('hand');
    await region(1);
    await scan('13-ct','ct_target',['24']);
    await edit(0,'ct_target','24');
    await blocked();
    await edit(0,'ct_reference','0');
    await blocked();
    await edit(0,'ct_reference','18.3');
    await edit(0,'ct_target','0');
    await blocked();
    await shot('13-ct-zero');
    await edit(0,'ct_target','24.1');
    const expected = [{sample_id:'A1',group:'未分组',ct_target:'24.1',ct_reference:'18.3',well:'A1'}];
    await apply(expected);
    for (const [column,value] of [['ct_reference','19.9'],['ct_target','21.5']]) {
      await open('qpcr');
      await demo('hand');
      await region(1);
      await p.selectOption('#rp-column',column);
      await scan('13-' + column,column,['24']);
      await edit(0,column,value);
      expected[0][column] = value;
      await apply(expected);
      assert.equal(await val('#qpcr-input-type'),'ct');
    }
  });

  await runCase('qPCR standard curve is target-only and keeps the separate standards', async () => {
    await p.selectOption('#qpcr-method','standard');
    if (await p.isVisible('#note-action-confirm')) await click('#note-action-confirm');
    await p.locator('#qpcr-standards-csv').waitFor();
    const standards = 'quantity,ct\n1,34\n10,31\n100,28';
    await p.fill('#qpcr-standards-csv',standards);
    await p.fill('#qpcr-quantity-unit','SIM');
    await p.fill('#qpcr-csv','sample_id,group,ct_target\nX,G,28');
    await open('qpcr');
    await demo('hand');
    await region(1);
    assert.deepEqual(await p.locator('#rp-column option').evaluateAll(a => a.map(n => n.value)),['ct_target','sample_id']);
    await scan('14-standard','ct_target',['24']);
    await edit(0,'ct_target','24.5');
    await apply([{sample_id:'X',group:'G',ct_target:'24.5'}]);
    assert.equal(await val('#qpcr-standards-csv'),standards);
    assert.equal(await val('#qpcr-quantity-unit'),'SIM');
    assert.equal(await val('#qpcr-method'),'standard');
  });

  await runCase('qPCR multi-reference changes ct only, including plate, well and pair checks', async () => {
    await p.selectOption('#qpcr-method','ddct');
    await click('#qpcr-multiref-demo');
    await wait(() => !state.busy && document.getElementById('qpcr-input-type').value === 'multi_ct');
    const expected = await rows('qpcr');
    const refs = await val('#qpcr-reference-genes-csv');
    assert(refs && expected.every(r => r.plate_id && r.well && r.gene && r.pair_id));
    await open('qpcr');
    await demo('hand');
    await region(2,'A2');
    const raw = await scan('15-multi','ct',hand.slice(0,2));
    assert.match(raw[0].mapped,/A2.*2 行/);
    assert.match(raw[1].mapped,/A3.*3 行/);
    await edit(0,'ct','26.3');
    await edit(1,'ct','20.2');
    expected[1].ct='26.3';
    expected[2].ct='20.2';
    await shot('15-multi-review');
    await apply(expected);
    assert.equal(await val('#qpcr-input-type'),'multi_ct');
    assert.equal(await val('#qpcr-reference-genes-csv'),refs);
  });

  await runCase('Switch to the other same-title notebook entry with a confirmed draft open', async () => {
    await open('qpcr');
    await demo('hand');
    await region(1);
    await scan('16-owner','ct',['24']);
    await edit(0,'ct','22.1');
    await confirm();
    assert(await p.evaluate(id => window.ColorLensNotebook.openEntry(id),other.id));
    await wait(id => window.ColorLensNotebook.getEntry()?.id === id,other.id);
    if (await p.isVisible(dialog)) {
      if (await p.isEnabled('#rp-apply')) await click('#rp-apply');
      await blocked();
      assert.match(await text('#rp-status'),/失效/);
      await shot('16-switched');
      await cancel();
    }
    assert.deepEqual(await snapshot(),before);
    for (const entry of [owner,other]) {
      const saved = await p.evaluate(id => window.ColorLensCloud.api('/api/notebook/entry/' + id),entry.id);
      assert.equal(saved.revision,entry.revision);
      assert.equal(saved.attachments.length,0);
    }
  });

  // The demo above is a separate asynchronous importer. Check the actual notebook selection too.
  await runCase('A pending qPCR demo cannot populate another experiment', async () => {
    async function enterQpcr(id) {
      await wait(id => document.documentElement.dataset.workspaceView === 'notebook' &&
        window.ColorLensNotebook.getEntry()?.id === id,id);
      await click('#nav-instrument');
      await wait(() => document.querySelector('#note-action-dialog[open]') ||
        document.documentElement.dataset.workspaceView === 'analysis');
      if (await p.isVisible('#note-action-confirm')) await click('#note-action-confirm');
      await wait(id => window.ColorLensNotebook.analysisLink().entry_id === id &&
        document.documentElement.dataset.workspaceView === 'analysis' && state.path === 'instrument',id);
      if (await val('#assay-select') !== 'qpcr') await p.selectOption('#assay-select','qpcr');
      await p.locator('#qpcr-entrymode').waitFor();
      await p.selectOption('#qpcr-input-type','dct');
      await p.selectOption('#qpcr-entrymode','batch');
      assert.equal(await val('#qpcr-csv'),'');
    }
    await enterQpcr(other.id);
    const baseline = await whileDemoPending(async () => {
      if (await p.isDisabled('#flow-select')) return false;
      await click('#flow-select');
      await click('#flow-entries [data-entry-id="' + owner.id + '"]');
      await enterQpcr(owner.id);
      await open('qpcr');
      await demo();
      await region(1);
      await scan('17-other-owner','delta_ct',[print[0]]);
      await edit(0,'delta_ct','-4.25');
      await apply([{sample_id:'A1',group:'未分组',delta_ct:'-4.25',well:'A1'}]);
      return snapshot();
    });
    if (baseline === false) {
      report.crossOwner = 'blocked while loading';
      return;
    }
    const after = await snapshot();
    const current = await p.evaluate(() => window.ColorLensNotebook.analysisLink().entry_id);
    report.crossOwner = {from:other.id,to:current,baseline,after};
    await shot('17-other-owner-returned');
    assert.equal(current,owner.id);
    assert.deepEqual(after,baseline);
  });

  assert.equal(app.network.filter(([,url]) => url.endsWith('/api/instrument/analyze')).length,1);
  assert(!app.network.some(([,url]) => /\/api\/(files\/|instrument\/export)/.test(url)));

  assert.deepEqual(app.external, []);
  assert.deepEqual(app.errors, []);
  assert.deepEqual(app.network.filter(([status]) => status >= 400), []);
  assert.equal(app.ctx.pages().length, 1);
}

async function main() {
  console.log(out);
  save();
  assert(path.isAbsolute(exe) && fs.statSync(exe).isFile(), 'Use the absolute path of the unpacked executable');
  assert(!fs.existsSync(profile));
  const files = dev ? ['reading-photo.js','reading-photo-core.js','reading-photo-digits.js','reading-photo-glyphs.js','cloud.js','methods.js'].map(f => path.join(root,'bundle',f))
    : [path.join(path.dirname(exe), 'resources', 'app.asar')];
  const fingerprints = () => Object.fromEntries(files.map(file => [path.basename(file), digest(file)]));
  report.inputs = fingerprints();
  const app = await start(out,profile);
  try {
    await verify(app);
  } catch (err) {
    failure('Window',err);
    await app.p.screenshot({path:path.join(out,'failure.png')}).catch(() => {});
  } finally {
    report.external = app.external;
    report.errors = app.errors;
    report.api = app.network;
    report.closed = await app.close();
    if (!report.closed) failure('Exit','Electron did not close cleanly');
    report.inputsAfter = fingerprints();
    if (JSON.stringify(report.inputs) !== JSON.stringify(report.inputsAfter))
      failure('Build changed','Rerun against the updated bundle');
  }
}
main().catch(err => failure('Startup or shutdown',err)).finally(() => {
  report.finished = new Date().toISOString();
  report.ok = !report.failures.length && report.closed === true;
  save();
  console.log(report.ok ? 'PASS' : 'FAIL', report.steps.length, 'passed,', report.failures.length, 'failed');
  if (!report.ok) process.exitCode = 1;
});
