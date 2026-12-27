import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInContext, createContext} from 'node:vm';
import {parseCsv, analyzeInstrument} from '../engine/src/instrument-input.mjs';
import {analyzeElisa, elisaDemo} from '../engine/src/elisa.mjs';
import {analyzeQpcr, qpcrDemo} from '../engine/src/qpcr.mjs';
import assays from '../engine/src/assays.json' with {type: 'json'};

const source = name => readFileSync(new URL('../engine/web/reading-photo' + name, import.meta.url), 'utf8');
const context = createContext({atob, TextEncoder});
for (const file of ['-glyphs.js', '-digits.js', '-core.js']) runInContext(source(file), context);
const {core, digits, glyphs} = runInContext(
  '({core:ColorLensReadingPhotoCore,digits:ColorLensReadingPhotoDigits,glyphs:ColorLensReadingPhotoGlyphs})', context);
const cell = (n, v, flag = '') => ({n, v, flag, raw: '模拟图', tile: ''});
const od = {method: 'OD', column: 'od'};
const template = (text, settings = od) => ({...settings, useTemplate: true, text});
const rect = (w, h) => [{x: 0, y: 0}, {x: w, y: 0}, {x: w, y: h}, {x: 0, y: h}];

test('Prism r7 scans actual RGBA handwriting and blank cells with no browser or cached results', () => {
  // Only provide the pixel buffer / tile sink. The production perspective transform, segmentation,
  // feature extraction, weights and classifier all run unmodified. No font or PNG engine is needed.
  const width = 480, height = 144;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const image = {width, height, getContext: () => ({getImageData: () => ({data})})};
  const crops = [];
  context.document = {createElement(name) {
    assert.equal(name, 'canvas');
    return {
      getContext: () => ({
        createImageData: (w, h) => ({data: new Uint8ClampedArray(w * h * 4)}),
        putImageData: crop => crops.push(crop.data)
      }),
      toDataURL: () => ''
    };
  }};
  const scan = () => digits.scan(image, rect(width, height), 1, 2, 12, true);
  assert.equal(scan()[0].v, '');
  function raster(digit, left, sample) {
    const bits = Buffer.from(glyphs.bank[digit][sample], 'base64');
    for (let y = 0; y < 80; y++) for (let x = 0; x < 80; x++) {
      const z = Math.floor(y * .4) * 32 + Math.floor(x * .4);
      if (!(bits[z >> 3] & (128 >> (z % 8)))) continue;
      const offset = 4 * ((32 + y) * width + x + left);
      data.fill(24, offset, offset + 3);
    }
  }
  raster(2, 38, 2);
  raster(4, 122, 4);
  const before = data.slice();
  const result = scan();
  assert.equal(result[0].v, '24');
  assert.equal(result[0].n, 12);
  assert.equal(result[1].n, 13);
  assert.equal(result[1].v, '');
  assert.equal(result[1].flag, '空格');
  assert.ok(crops[2].includes(24));
  assert.deepEqual(data, before);
  data.fill(255);
  raster(7, 320, 4);
  const changed = scan();
  assert.equal(changed[0].v, '');
  assert.equal(changed[1].v, '7');
});

test('grid bounds, skew correction and corner order reject invalid or crossed regions', () => {
  assert.equal(core.grid(' h12 ', 1, 1).first, 95);
  assert.equal(core.wellIndex('b01'), 12);
  for (const args of [['H12', 1, 2], ['A0', 1, 1], ['A1', 0, 1], ['A1', 1.5, 1], ['H1', 2, 1]]) {
    assert.throws(() => core.grid(...args));
  }
  const [a, b, c, d] = rect(500, 210);
  assert.throws(() => digits.projection([a, c, b, d]), /交叉/);
  const map = digits.projection([a, b, {x: 400, y: 200}, d]);
  assert.ok(Math.abs(map(1, 1)[0] - 400) < 1e-6);
});

test('OD requires confirmation and preserves zero separately from skipped blanks and corrections', () => {
  const r = core.plan([cell(0, '0'), cell(1, '', '空格'), cell(2, '25', '核对小数点')], od);
  assert.throws(() => core.compose(r, false), /人工确认/);
  assert.throws(() => core.compose(r, true), /空值/);
  r.entries[1].skip = true;
  r.entries[2].value = '0.29';
  assert.throws(() => core.compose(r, true), /勾选/);
  r.entries[2].reviewed = true;
  const {csv, count} = core.compose(r, true);
  assert.equal(count, 2);
  const input = {csv, assay_id: 'il6', wavelength: 450, subtract_blank: false, simulated: true};
  const result = analyzeInstrument(input, assays);
  assert.deepEqual(result.rows.map(x => [x.well, x.od]), [['A1', 0], ['A3', .29]]);
  for (const entry of r.entries) entry.skip = true;
  assert.throws(() => core.compose(r, true), /至少/);
});

test('rejects non-numeric OCR edits even after checking, and requires review of hand digits', () => {
  for (const text of ['5,2', '  ', 'NaN', 'Infinity', '=1', '0x10', '1e999', '1200000', '−']) {
    const r = core.plan([cell(1, text)], od);
    r.entries[0].reviewed = true;
    assert.throws(() => core.compose(r, true));
  }
  const r = core.plan([cell(0, '29')], {...od, hand: true});
  assert.throws(() => core.compose(r, true), /勾选/);
  r.entries[0].reviewed = true;
  assert.equal(parseCsv(core.compose(r, true).csv)[0].od, '29');
});

test('OD template maps reordered wells, keeps quoted metadata and preserves skipped rows and source', () => {
  const raw = '\uFEFFsample_id,role,well,od,reference_od,note\n"S,2",sample,A02,0.3,0.1,"A""B"\nS1,sample,a1,0.2,0.03,"c\nd"';
  const r = core.plan([cell(0, '0'), cell(1, ''), cell(2, '1.23')], template(raw), parseCsv);
  assert.equal(r.byWell, true);
  assert.equal(r.entries[0].original, '0.2');
  r.entries[1].skip = true;
  assert.throws(() => core.compose(r, true), /未匹配/);
  r.entries[2].skip = true;
  const result = parseCsv(core.compose(r, true).csv);
  const expected = parseCsv(raw);
  expected[1].od = '0';
  assert.deepEqual(result, expected);
  assert.equal(r.rows[1].od, '0.2');
  assert.equal(r.options.text, raw);
});

test('duplicate, partially populated and invalid wells never fall back to row order', () => {
  const text = 'sample_id,role,well,od\nS1,sample,A1,0\nS2,sample,';
  for (const well of ['a01', 'I1', 'B19']) {
    assert.throws(() => core.plan([cell(0, '0.2')], template(text + well + ',0'), parseCsv));
  }
  const r = core.plan([cell(1, '0.8')], template(text + ',0'), parseCsv);
  assert.throws(() => core.compose(r, true), /未匹配/);
});

test('TSV by data row supports reference OD and sample IDs without converting leading zeroes', () => {
  const raw = 'sample_id\trole\tod\nBlank\tblank\t0.04\nS1\tsample\t0.39';
  const fill = column => core.plan([cell(12, column === 'sample_id' ? '0029' : '0.09')],
    template(raw, {...od, column, offset: 2}), parseCsv);
  const rows = parseCsv(core.compose(fill('reference_od'), true).csv);
  assert.deepEqual(rows.map(x => x.reference_od), ['', '0.09']);
  assert.equal(parseCsv(core.compose(fill('sample_id'), true).csv)[1].sample_id, '0029');
});

test('ELISA template preserves all calibrators and dilution while feeding the existing engine', () => {
  const demo = elisaDemo('il6');
  const r = core.plan([cell(24, '0.74')], template(demo.csv, {method: 'ELISA', column: 'od'}), parseCsv);
  const {csv} = core.compose(r, true);
  const expected = parseCsv(demo.csv);
  expected.find(row => row.well === 'C1').od = '0.74';
  assert.deepEqual(parseCsv(csv), expected);
  const output = analyzeElisa({...demo, csv, assumptions_confirmed: true}, assays);
  assert.equal(output.groups.find(group => group.sample_id === 'Sample-A').dilution, 4);
  const blank = core.plan([cell(0, '0')], {method: 'ELISA', column: 'od'});
  blank.entries[0].fields.dilution = '0';
  assert.throws(() => core.compose(blank, true), /稀释/);
});

test('qPCR maps signed ΔCt, raw Ct pairs, standard curve targets and multiple references', () => {
  const demo = qpcrDemo();
  const dct = {method: 'qPCR', type: 'dct', column: 'delta_ct'};
  const r = core.plan([cell(12, '-2.8')], template(demo.csv, {...dct, offset: 3}), parseCsv);
  const {csv} = core.compose(r, true);
  assert.equal(analyzeQpcr({...demo, csv}).rows.find(row => row.sample_id === 'T1').delta_ct, -2.8);
  const paired = {method: 'qPCR', type: 'ct', column: 'ct_target'};
  const pair = core.plan([cell(1, '22.5')], paired);
  assert.throws(() => core.compose(pair, true), /内参/);
  pair.entries[0].fields.ct_reference = '20.4';
  assert.equal(parseCsv(core.compose(pair, true).csv, [])[0].ct_reference, '20.4');
  const standard = core.plan([cell(1, '22.5')], {...paired, standard: true});
  assert.doesNotMatch(core.compose(standard, true).csv, /ct_reference/);
  assert.throws(() => core.plan([cell(0, '1')], template(demo.csv, paired), parseCsv), /类型/);
  const multiple = qpcrDemo('multi_ct');
  const long = core.plan([cell(2, '20.1')], template(multiple.csv,
    {method: 'qPCR', type: 'multi_ct', column: 'ct'}), parseCsv);
  const updated = core.compose(long, true).csv;
  const expected = parseCsv(multiple.csv, []);
  expected[2].ct = '20.1';
  assert.deepEqual(parseCsv(updated, []), expected);
  assert.ok(analyzeQpcr({...multiple, csv: updated}).rows.length);
});

test('qPCR zero Ct is invalid, zero ΔCt is legal, and target columns cannot cross input modes', () => {
  const options = {method: 'qPCR', type: 'ct', column: 'ct_target', standard: true};
  assert.throws(() => core.compose(core.plan([cell(0, '0')], options), true), /大于 0/);
  assert.throws(() => core.plan([cell(0, '1')], {...options, column: 'delta_ct'}));
  assert.doesNotThrow(() => core.compose(core.plan([cell(0, '0')],
    {method: 'qPCR', type: 'dct', column: 'delta_ct'}), true));
});

test('cancel, superseded decodes, identity switches, changed settings and drafts expire earlier work', () => {
  const next = core.requests();
  const first = next(), second = next();
  assert.equal(first(), false);
  assert.equal(second(), true);
  next(); // close invalidates the last in-flight decode
  assert.equal(second(), false);
  const a = {entry: {id: 'mock'}, route: '#analysis/mock', assay: 'il6', method: 'OD',
    field: {}, text: 'before', signature: 'v1'};
  assert.equal(core.sameTarget(a, {...a}), true);
  assert.equal(core.sameTarget(a, null), false);
  for (const change of [{entry: {...a.entry}}, {route: '#analysis'}, {assay: 'sod'}, {field: {}},
    {method: 'ELISA'}, {text: 'edited'}, {signature: 'v2'}]) {
    assert.equal(core.sameTarget(a, {...a, ...change}), false);
  }
});
