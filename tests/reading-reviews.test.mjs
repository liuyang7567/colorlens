import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runInNewContext} from 'node:vm';
import {openWorkspace} from '../shell/workspace.mjs';
import {localDatabase} from '../engine/scripts/local-db.mjs';
import {base64, now, sha, uid} from '../engine/src/common.mjs';
import {create, notebookRoute, upload} from '../engine/src/notebook.mjs';
import {analysisRecord, analysisRoute} from '../engine/src/analyses.mjs';
import {readingList} from '../engine/src/reading-reviews.mjs';
import {analyzeElisa, elisaDemo} from '../engine/src/elisa.mjs';
import {analyzeQpcr, qpcrDemo} from '../engine/src/qpcr.mjs';
import assays from '../engine/src/assays.json' with {type: 'json'};

// All bytes, identifiers, tables and snapshots in this file are deliberately fictional.
const SIM_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const SIM_FILENAME = 'SIMULATED-reading-review.png';

const approx = (actual, expected, epsilon = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);

async function responseInfo(response) {
  if (!(response instanceof Response)) return {status: 200, data: response};
  const text = await response.text();
  return {status: response.status, data: text ? JSON.parse(text) : null};
}

async function ok(response) {
  const result = await responseInfo(response);
  assert.equal(result.status, 200, result.data?.error || 'request failed');
  return result.data;
}

async function expectStatus(promise, status) {
  await assert.rejects(promise, error => {
    assert.equal(error.status, status, `${error.message} (expected ${status})`);
    return true;
  });
}

async function makeReview(entryId, csv, options = {}) {
  const rows = options.rows ?? 2;
  const cols = options.cols ?? 4;
  const width = options.width ?? 480;
  const height = options.height ?? 144;
  const skipped = new Set(options.skip ?? ['A3', 'B1', 'B2', 'B3', 'B4']);
  const items = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const well = String.fromCharCode(65 + row) + (col + 1);
      const skip = skipped.has(well);
      const candidate = options.candidates?.[well] ?? options.values?.[well] ?? '0.10';
      items.push({
        well,
        skip,
        reviewed: skip ? false : options.reviewed?.[well] ?? true,
        flag: options.flags?.[well] ?? '',
        candidate,
        value: options.values?.[well] ?? candidate,
        row: skip ? null : options.rowNumbers?.[well] ?? row * cols + col + 1,
        previous: options.previous?.[well] ?? '',
        sample: options.samples?.[well] ?? 'SIM-样本'
      });
    }
  }
  return {
    entry_id: entryId,
    method: options.method ?? 'OD',
    column: options.column ?? 'od',
    assay: options.assay ?? 'il6',
    simulated: options.simulated ?? true,
    hand: options.hand ?? false,
    width,
    height,
    points: options.points ?? [{x: 0, y: 0}, {x: width, y: 0}, {x: width, y: height}, {x: 0, y: height}],
    rotation: options.rotation ?? 0,
    rows,
    cols,
    table_sha256: await sha(csv),
    items
  };
}

async function directFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'colorlens-reading-review-'));
  const file = join(dir, 'workspace.sqlite');
  const env = {DB: localDatabase(file)};
  let open = true;
  t.after(() => {
    if (open) env.DB.close();
    rmSync(dir, {recursive: true, force: true});
  });
  const person = label => {
    const user = {id: uid(), username: `SIM-${label}-${uid().slice(0, 8)}`};
    env.DB.raw.prepare('INSERT INTO users(id,username,password,created_at) VALUES(?,?,?,?)')
      .run(user.id, user.username, '', now());
    return user;
  };
  const owner = person('owner');
  const other = person('other');
  const entry = title => create(env, owner, {title: `模拟 · ${title}`, tags: ['模拟数据']});
  const a = await entry('甲');
  const b = await entry('乙');
  return {
    env, dir, file, owner, other, a, b, entry,
    close() { if (open) { env.DB.close(); open = false; } }
  };
}

async function beginUpload(env, user, entry, bytes = SIM_PNG, filename = SIM_FILENAME) {
  const begin = await ok(await upload(env, user, '/api/files/begin', {
    id: entry.id,
    revision: entry.revision,
    filename,
    size: bytes.length,
    sha256: await sha(bytes)
  }));
  await ok(await upload(env, user, '/api/files/chunk', {
    upload_id: begin.id,
    position: 0,
    data: base64(bytes)
  }));
  return begin.id;
}

async function keepReading(env, user, entry, csv, options = {}) {
  const bytes = options.bytes ?? SIM_PNG;
  const filename = options.filename ?? SIM_FILENAME;
  const review = options.review ?? await makeReview(entry.id, csv, options);
  const fileId = await beginUpload(env, user, entry, bytes, filename);
  const saved = await ok(await upload(env, user, '/api/files/finish', {
    upload_id: fileId,
    revision: entry.revision,
    reading_review: review
  }));
  return {fileId, saved, review, bytes, filename};
}

const odCsv = 'sample_id,role,well,od,reference_od,standard_concentration\n' +
  'Blank,blank,A1,0.05,,\nSIM-1,sample,A2,0.50,,\nSIM-1,sample,A3,0.70,,\nSIM-2,sample,A4,0.30,,';

function odPayload(entry, csv, extra = {}) {
  return {
    entry_id: entry.id,
    entry_revision: entry.revision,
    assay_id: 'il6',
    wavelength: 450,
    reference_wavelength: null,
    unit: 'OD',
    subtract_blank: false,
    simulated: true,
    filename: 'SIMULATED-od-reading.csv',
    csv,
    experiment: {name: '模拟 · OD 读数复验'},
    ...extra
  };
}

async function archiveOk(env, user, payload) {
  return ok(await analysisRoute(env, user, '/api/instrument/export', payload));
}

async function archiveReject(env, user, payload, status) {
  await expectStatus(analysisRoute(env, user, '/api/instrument/export', payload), status);
}

async function detailReading(env, user, entryId, fileId) {
  return ok(await readingList(env, user, entryId, fileId));
}

async function listReadings(env, user, entryId) {
  return ok(await readingList(env, user, entryId));
}

test('保留原图与逐格核对原子入库，仅原用户与原实验列表/详情可读，下载和预览字节一致', async t => {
  const {env, owner, other, a, b} = await directFixture(t);
  const candidates = {A1: '0.05', A2: '0.50', A3: '0.70', A4: '0.30'};
  const values = {...candidates, A2: '0.500'};
  const retained = await keepReading(env, owner, a, odCsv, {
    candidates, values, previous: {A2: '0.50'}
  });
  const {fileId, saved, review, bytes} = retained;

  assert.equal(saved.id, a.id);
  assert.equal(saved.revision, a.revision + 1);
  assert.equal(saved.attachments.length, 1);
  assert.equal(saved.attachments[0].id, fileId);
  assert.equal(saved.attachments[0].sha256, await sha(bytes));
  assert.equal(env.DB.raw.prepare('SELECT reason FROM revisions WHERE entry_id=? AND revision=?').get(a.id, 2).reason,
    '保留读数原图与逐格核对');
  assert.equal(env.DB.raw.prepare('SELECT ready FROM files WHERE id=?').get(fileId).ready, 1);

  const list = await listReadings(env, owner, a.id);
  assert.equal(list.items.length, 1);
  assert.deepEqual(
    {file_id: list.items[0].file_id, method: list.items[0].method, col: list.items[0].col,
      simulated: list.items[0].simulated, cells: list.items[0].cells, damaged: list.items[0].damaged,
      shots: list.items[0].shots},
    {file_id: fileId, method: 'OD', col: 'od', simulated: true, cells: 8, damaged: false, shots: []});

  const detail = await detailReading(env, owner, a.id, fileId);
  assert.equal(detail.method, 'OD');
  assert.equal(detail.column, 'od');
  assert.equal(detail.assay, 'il6');
  assert.equal(detail.simulated, true);
  assert.equal(detail.hand, false);
  assert.equal(detail.rotation, 0);
  assert.equal(detail.table_sha256, await sha(odCsv));
  assert.equal(detail.file_sha256, await sha(bytes));
  assert.equal(detail.items.length, review.items.length);
  assert.deepEqual(detail.items.find(item => item.well === 'A2'), {
    well: 'A2', skip: false, reviewed: true, flag: '', candidate: '0.50', value: '0.500', row: 2,
    previous: '0.50', sample: 'SIM-样本'
  });
  assert.deepEqual(detail.items.find(item => item.well === 'A3'), {
    well: 'A3', skip: true, reviewed: false, flag: '', candidate: '0.70', value: '', row: null,
    previous: '', sample: 'SIM-样本'
  });

  await expectStatus(readingList(env, other, a.id), 404);
  await expectStatus(readingList(env, other, a.id, fileId), 404);
  assert.deepEqual(await listReadings(env, owner, b.id), {items: []});
  await expectStatus(readingList(env, owner, b.id, fileId), 409);

  const path = '/api/notebook/attachment/' + fileId;
  const downloaded = await notebookRoute(env, owner, new Request('colorlens://local' + path), path, undefined,
    new URL('colorlens://local' + path));
  assert.equal(downloaded.status, 200);
  assert.equal(downloaded.headers.get('content-type'), 'application/octet-stream');
  assert.match(downloaded.headers.get('content-disposition'), /SIMULATED-reading-review\.png/);
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), bytes);

  const previewPath = '/api/notebook/preview/' + fileId;
  const preview = await notebookRoute(env, owner, new Request('colorlens://local' + previewPath), previewPath, undefined,
    new URL('colorlens://local' + previewPath));
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await preview.arrayBuffer()), bytes);
  assert.equal(await sha(bytes), detail.file_sha256);
});

test('篡改核对 JSON、核对 SHA、文件 SHA 或归属后详情拒绝，列表不再按原归属返回', async t => {
  const {env, owner, other, a, b} = await directFixture(t);
  const {fileId} = await keepReading(env, owner, a, odCsv);
  const raw = env.DB.raw;
  const originalReview = raw.prepare('SELECT owner,entry_id,data,sha256 FROM reading_reviews WHERE file_id=?').get(fileId);
  const originalFile = raw.prepare('SELECT owner,entry_id,sha256 FROM files WHERE id=?').get(fileId);
  const restoreReview = () => raw.prepare('UPDATE reading_reviews SET owner=?,entry_id=?,data=?,sha256=? WHERE file_id=?')
    .run(originalReview.owner, originalReview.entry_id, originalReview.data, originalReview.sha256, fileId);
  const restoreFile = () => raw.prepare('UPDATE files SET owner=?,entry_id=?,sha256=? WHERE id=?')
    .run(originalFile.owner, originalFile.entry_id, originalFile.sha256, fileId);

  try {
    raw.prepare('UPDATE reading_reviews SET data=? WHERE file_id=?').run('{}', fileId);
    await expectStatus(readingList(env, owner, a.id, fileId), 409);
    restoreReview();

    raw.prepare('UPDATE reading_reviews SET sha256=? WHERE file_id=?').run('0'.repeat(64), fileId);
    await expectStatus(readingList(env, owner, a.id, fileId), 409);
    restoreReview();

    raw.prepare('UPDATE files SET sha256=? WHERE id=?').run('0'.repeat(64), fileId);
    await expectStatus(readingList(env, owner, a.id, fileId), 409);
    restoreFile();

    raw.prepare('UPDATE reading_reviews SET owner=? WHERE file_id=?').run(other.id, fileId);
    assert.deepEqual((await listReadings(env, owner, a.id)).items, []);
    await expectStatus(readingList(env, owner, a.id, fileId), 409);
    await expectStatus(readingList(env, other, a.id), 404);
    restoreReview();

    raw.prepare('UPDATE reading_reviews SET entry_id=? WHERE file_id=?').run(b.id, fileId);
    assert.deepEqual((await listReadings(env, owner, a.id)).items, []);
    await expectStatus(readingList(env, owner, a.id, fileId), 409);
    await expectStatus(readingList(env, owner, b.id, fileId), 409);
    restoreReview();

    raw.prepare('UPDATE files SET owner=? WHERE id=?').run(other.id, fileId);
    await expectStatus(readingList(env, owner, a.id, fileId), 409);
    restoreFile();

    raw.prepare('UPDATE files SET entry_id=? WHERE id=?').run(b.id, fileId);
    const mismatched = (await listReadings(env, owner, a.id)).items;
    assert.ok(mismatched.length === 0 || mismatched.every(item => item.damaged === true),
      `列表仍把附件归属不一致的记录显示为正常：${JSON.stringify(mismatched)}`);
    await expectStatus(readingList(env, owner, a.id, fileId), 409);
    restoreFile();

    assert.equal((await detailReading(env, owner, a.id, fileId)).file_sha256, await sha(SIM_PNG));
  } finally {
    restoreReview();
    restoreFile();
  }
});

test('篡改原图分块字节后，读数回读与下载/预览必须拒绝损坏原件', async t => {
  const {env, owner, a} = await directFixture(t);
  const {fileId} = await keepReading(env, owner, a, odCsv);
  const currentA = {id: a.id, revision: 2};
  const tampered = Buffer.from(SIM_PNG);
  tampered[1] ^= 0xff;
  env.DB.raw.prepare('UPDATE file_chunks SET data=? WHERE file_id=? AND position=0')
    .run(base64(tampered), fileId);

  await archiveReject(env, owner, odPayload(currentA, odCsv, {reading_review_id: fileId}), 409);
  assert.equal(env.DB.raw.prepare('SELECT count(*) n FROM analyses WHERE entry_id=?').get(a.id).n, 0);
  assert.equal(env.DB.raw.prepare('SELECT revision FROM entries WHERE id=?').get(a.id).revision, 2);

  let detailStatus;
  try { detailStatus = (await readingList(env, owner, a.id, fileId)).status; }
  catch (error) { detailStatus = error.status; }
  const attachment = '/api/notebook/attachment/' + fileId;
  const download = await notebookRoute(env, owner, new Request('colorlens://local' + attachment), attachment,
    undefined, new URL('colorlens://local' + attachment));
  const previewPath = '/api/notebook/preview/' + fileId;
  const preview = await notebookRoute(env, owner, new Request('colorlens://local' + previewPath), previewPath,
    undefined, new URL('colorlens://local' + previewPath));
  const served = Buffer.from(await download.arrayBuffer());
  assert.deepEqual({detailStatus, downloadStatus: download.status, previewStatus: preview.status},
    {detailStatus: 409, downloadStatus: 409, previewStatus: 409},
    `篡改文件块后仍返回了损坏原件：${served.length} 字节`);
});

test('列表明确标记损坏记录且不泄漏伪造字段，详情必须拒绝', async t => {
  const {env, owner, a} = await directFixture(t);
  const {fileId} = await keepReading(env, owner, a, odCsv);
  const stored = env.DB.raw.prepare('SELECT data FROM reading_reviews WHERE file_id=?').get(fileId);
  const forged = JSON.parse(stored.data);
  forged.method = 'qPCR';
  forged.column = 'delta_ct';
  forged.simulated = false;
  env.DB.raw.prepare('UPDATE reading_reviews SET data=? WHERE file_id=?').run(JSON.stringify(forged), fileId);

  let status = 200, items = [];
  try {
    const response = await readingList(env, owner, a.id);
    status = response.status;
    if (status === 200) items = (await response.json()).items;
  } catch (error) { status = error.status; }
  const detailStatus = await readingList(env, owner, a.id, fileId).then(() => 200, error => error.status);
  assert.equal(detailStatus, 409);
  assert.equal(status, 200);
  assert.equal(items.length, 1);
  assert.deepEqual({damaged: items[0].damaged, method: items[0].method, col: items[0].col,
    simulated: items[0].simulated, cells: items[0].cells},
    {damaged: true, method: '记录损坏', col: '—', simulated: false, cells: 0});
  assert.doesNotMatch(JSON.stringify(items), /qPCR|delta_ct/);
});

test('OD、ELISA、qPCR 三类均以精确表格摘要绑定读数证据，并保存各自正确摘要', async t => {
  const {env, owner, entry} = await directFixture(t);

  // OD: repeated-well summary, zero handled as a number, changed/skipped rows preserved in source.
  const od = await entry('OD 归档');
  const candidates = {A1: '0.05', A2: '0.50', A3: '0.70', A4: '0.30'};
  const retainedOd = await keepReading(env, owner, od, odCsv, {
    candidates, values: {...candidates, A2: '0.500'}, previous: {A2: '0.50'}
  });
  const odSaved = await archiveOk(env, owner, odPayload(
    {id: od.id, revision: retainedOd.saved.revision}, odCsv, {reading_review_id: retainedOd.fileId}));
  assert.equal(odSaved.entry_id, od.id);
  assert.equal(odSaved.simulated, true);
  const odRecord = await analysisRecord(env, owner, odSaved.id);
  assert.equal(odRecord.reading_review_id, retainedOd.fileId);
  assert.equal(odRecord.instrument_input.csv, odCsv);
  assert.equal(odRecord.instrument_input.simulated, true);
  assert.equal(odRecord.result.analysis_type, 'instrument');
  assert.deepEqual(odRecord.result.rows.map(row => [row.well, row.od]),
    [['A1', 0.05], ['A2', 0.5], ['A3', 0.7], ['A4', 0.3]]);
  const odGroups = Object.fromEntries(odRecord.result.groups.map(group => [group.sample_id, group]));
  assert.equal(odGroups['SIM-1'].n, 2);
  approx(odGroups['SIM-1'].mean_od, 0.6);
  approx(odGroups['SIM-1'].sd, Math.sqrt(0.02));
  approx(odGroups['SIM-1'].cv_percent, Math.sqrt(0.02) / 0.6 * 100);
  assert.equal(odGroups.Blank.n, 1);
  approx(odGroups.Blank.mean_od, 0.05);
  assert.deepEqual((await listReadings(env, owner, od.id)).items[0].shots, [odSaved.id]);

  // ELISA: preserve calibrators/dilution and return the expected standard-curve summary.
  const elisa = await entry('ELISA 归档');
  const demoElisa = {...elisaDemo('il6'), assumptions_confirmed: true, simulated: true};
  const expectedElisa = analyzeElisa(demoElisa, assays);
  const retainedElisa = await keepReading(env, owner, elisa, demoElisa.csv, {
    method: 'ELISA', column: 'od', assay: 'il6'
  });
  const elisaSaved = await archiveOk(env, owner, {
    ...demoElisa,
    entry_id: elisa.id,
    entry_revision: retainedElisa.saved.revision,
    reading_review_id: retainedElisa.fileId,
    experiment: {name: '模拟 · ELISA 读数复验'}
  });
  const elisaRecord = await analysisRecord(env, owner, elisaSaved.id);
  assert.equal(elisaRecord.reading_review_id, retainedElisa.fileId);
  assert.equal(elisaRecord.result.measurement, 'elisa');
  assert.equal(elisaRecord.result.algorithm, 'elisa-js-1');
  assert.equal(elisaRecord.result.model, '4pl');
  assert.equal(elisaRecord.result.curve.converged, true);
  assert.ok(elisaRecord.result.curve.r_squared > 0.99);
  const sampleA = elisaRecord.result.groups.find(group => group.sample_id === 'Sample-A');
  const tooHigh = elisaRecord.result.groups.find(group => group.sample_id === 'Too-high');
  assert.equal(sampleA.n, 2);
  approx(sampleA.mean_od, 0.70);
  assert.equal(sampleA.dilution, 4);
  assert.equal(sampleA.range_status, 'within_standard_range');
  assert.ok(Number.isFinite(sampleA.concentration) && sampleA.concentration > 0);
  approx(sampleA.concentration, sampleA.curve_concentration * 4);
  approx(sampleA.concentration, expectedElisa.groups.find(group => group.sample_id === 'Sample-A').concentration, 1e-6);
  assert.equal(tooHigh.range_status, 'above_standard_range');
  assert.equal(tooHigh.concentration, null);
  assert.deepEqual((await listReadings(env, owner, elisa.id)).items[0].shots, [elisaSaved.id]);

  // qPCR: technical rows collapse to the documented ΔΔCt group summary.
  const qpcr = await entry('qPCR 归档');
  const demoQpcr = qpcrDemo();
  const expectedQpcr = analyzeQpcr(demoQpcr);
  const retainedQpcr = await keepReading(env, owner, qpcr, demoQpcr.csv, {
    method: 'qPCR', column: 'delta_ct', assay: 'qpcr'
  });
  const qpcrSaved = await archiveOk(env, owner, {
    ...demoQpcr,
    entry_id: qpcr.id,
    entry_revision: retainedQpcr.saved.revision,
    reading_review_id: retainedQpcr.fileId,
    experiment: {name: '模拟 · qPCR 读数复验'}
  });
  const qpcrRecord = await analysisRecord(env, owner, qpcrSaved.id);
  assert.equal(qpcrRecord.reading_review_id, retainedQpcr.fileId);
  assert.equal(qpcrRecord.result.measurement, 'qpcr');
  assert.equal(qpcrRecord.result.method, 'ddct');
  assert.equal(qpcrRecord.result.rows.length, expectedQpcr.rows.length);
  const treated = qpcrRecord.result.groups.find(group => group.group === '处理组');
  const control = qpcrRecord.result.groups.find(group => group.group === '对照组');
  assert.equal(treated.n, 2);
  approx(treated.mean_delta_ct, 4);
  approx(treated.mean_fold_change, 4);
  approx(treated.geometric_fold_change, 4);
  approx(control.mean_delta_ct, 6);
  approx(control.mean_fold_change, 1);
  assert.deepEqual((await listReadings(env, owner, qpcr.id)).items[0].shots, [qpcrSaved.id]);
});

test('跨实验、非模拟快照、普通附件与陈旧版本拒绝绑定；改数后须重新核对新表', async t => {
  const {env, owner, a, b} = await directFixture(t);
  const retained = await keepReading(env, owner, a, odCsv);
  const currentA = {id: a.id, revision: retained.saved.revision};
  const raw = env.DB.raw;

  // Reading evidence from experiment A cannot be attached to experiment B.
  await archiveReject(env, owner, odPayload({id: b.id, revision: b.revision}, odCsv,
    {reading_review_id: retained.fileId}), 409);
  assert.equal(raw.prepare('SELECT count(*) n FROM analyses WHERE entry_id=?').get(b.id).n, 0);
  assert.equal(raw.prepare('SELECT revision FROM entries WHERE id=?').get(b.id).revision, b.revision);

  // A synthetic reading captured with simulated=true cannot be cited by a real-marked snapshot.
  await archiveReject(env, owner, odPayload(currentA, odCsv,
    {reading_review_id: retained.fileId, simulated: false}), 409);
  assert.equal(raw.prepare('SELECT count(*) n FROM analyses WHERE entry_id=?').get(a.id).n, 0);
  assert.equal(raw.prepare('SELECT revision FROM entries WHERE id=?').get(a.id).revision, 2);

  // Wrong assay or changed table cannot reuse the old digest.
  await archiveReject(env, owner, odPayload(currentA, odCsv,
    {reading_review_id: retained.fileId, assay_id: 'sod'}), 409);
  const changedCsv = odCsv.replace('0.70', '0.71');
  await archiveReject(env, owner, odPayload(currentA, changedCsv,
    {reading_review_id: retained.fileId}), 409);
  assert.equal(raw.prepare('SELECT count(*) n FROM analyses WHERE entry_id=?').get(a.id).n, 0);

  // Stale entry revision is rejected without advancing or writing a snapshot.
  await archiveReject(env, owner, odPayload({id: a.id, revision: 1}, odCsv,
    {reading_review_id: retained.fileId}), 409);
  assert.equal(raw.prepare('SELECT count(*) n FROM analyses WHERE entry_id=?').get(a.id).n, 0);
  assert.equal(raw.prepare('SELECT revision FROM entries WHERE id=?').get(a.id).revision, 2);

  // Ordinary attachments are not reading evidence.
  const plainEntry = {id: b.id, revision: b.revision};
  const plainId = await beginUpload(env, owner, b);
  const withPlain = await ok(await upload(env, owner, '/api/files/finish', {
    upload_id: plainId, revision: b.revision
  }));
  await archiveReject(env, owner, odPayload({id: b.id, revision: withPlain.revision}, odCsv,
    {reading_review_id: plainId}), 409);
  assert.equal(raw.prepare('SELECT count(*) n FROM analyses WHERE entry_id=?').get(b.id).n, 0);

  // Exact table works once; replaying the stale request cannot create a duplicate snapshot.
  const first = await archiveOk(env, owner, odPayload(currentA, odCsv,
    {reading_review_id: retained.fileId}));
  const afterArchiveRevision = raw.prepare('SELECT revision FROM entries WHERE id=?').get(a.id).revision;
  // entry object is refreshed below; the first archive should have advanced 2 -> 3.
  assert.equal(afterArchiveRevision, 3);
  await archiveReject(env, owner, odPayload(currentA, odCsv,
    {reading_review_id: retained.fileId}), 409);
  assert.equal(raw.prepare('SELECT count(*) n FROM analyses WHERE entry_id=?').get(a.id).n, 1);
  assert.equal(raw.prepare('SELECT revision FROM entries WHERE id=?').get(a.id).revision, 3);
  assert.deepEqual((await listReadings(env, owner, a.id)).items[0].shots, [first.id]);

  // Changing a reading requires a fresh retained review; the old citation stays with its original snapshot.
  const refreshed = await ok(new Response(JSON.stringify({id: a.id, revision: 3})));
  const freshReview = await keepReading(env, owner, refreshed, changedCsv);
  const second = await archiveOk(env, owner, odPayload(
    {id: a.id, revision: freshReview.saved.revision}, changedCsv, {reading_review_id: freshReview.fileId}));
  assert.notEqual(freshReview.fileId, retained.fileId);
  const list = (await listReadings(env, owner, a.id)).items;
  assert.deepEqual(list.find(item => item.file_id === retained.fileId).shots, [first.id]);
  assert.deepEqual(list.find(item => item.file_id === freshReview.fileId).shots, [second.id]);
  const oldRecord = await analysisRecord(env, owner, first.id);
  const newRecord = await analysisRecord(env, owner, second.id);
  assert.equal(oldRecord.instrument_input.csv, odCsv);
  assert.equal(newRecord.instrument_input.csv, changedCsv);
});

test('入库与归档事务失败均回滚，不留下半成品附件、错误版本或错误快照', async t => {
  const {env, owner, a, entry} = await directFixture(t);

  // Fail the reading_reviews insert during attachment finish: files must remain unready and entry unchanged.
  const failing = await entry('入库故障');
  const uploadId = await beginUpload(env, owner, failing);
  const review = await makeReview(failing.id, odCsv);
  env.DB.raw.exec(`CREATE TEMP TRIGGER deny_reading_review BEFORE INSERT ON reading_reviews
    WHEN NEW.entry_id='${failing.id}' BEGIN SELECT RAISE(ABORT,'SIMULATED_REVIEW_FAILURE'); END`);
  try {
    await assert.rejects(upload(env, owner, '/api/files/finish', {
      upload_id: uploadId, revision: failing.revision, reading_review: review
    }), /SIMULATED_REVIEW_FAILURE/);
  } finally {
    env.DB.raw.exec('DROP TRIGGER deny_reading_review');
  }
  assert.equal(env.DB.raw.prepare('SELECT ready FROM files WHERE id=?').get(uploadId).ready, 0);
  assert.equal(env.DB.raw.prepare('SELECT count(*) n FROM reading_reviews WHERE file_id=?').get(uploadId).n, 0);
  assert.equal(env.DB.raw.prepare('SELECT count(*) n FROM revisions WHERE entry_id=?').get(failing.id).n, 1);
  assert.equal(env.DB.raw.prepare('SELECT revision FROM entries WHERE id=?').get(failing.id).revision, 1);
  const failedEntry = env.DB.raw.prepare('SELECT doc FROM entries WHERE id=?').get(failing.id);
  assert.deepEqual(JSON.parse(failedEntry.doc).attachments, []);

  // Fail the analyses insert after a valid reading reference passes: archive must roll back completely.
  const retained = await keepReading(env, owner, a, odCsv);
  const current = {id: a.id, revision: retained.saved.revision};
  env.DB.raw.exec(`CREATE TEMP TRIGGER deny_analysis BEFORE INSERT ON analyses
    WHEN NEW.entry_id='${a.id}' BEGIN SELECT RAISE(ABORT,'SIMULATED_ARCHIVE_FAILURE'); END`);
  try {
    await assert.rejects(analysisRoute(env, owner, '/api/instrument/export', odPayload(current, odCsv,
      {reading_review_id: retained.fileId})), /SIMULATED_ARCHIVE_FAILURE/);
  } finally {
    env.DB.raw.exec('DROP TRIGGER deny_analysis');
  }
  assert.equal(env.DB.raw.prepare('SELECT count(*) n FROM analyses WHERE entry_id=?').get(a.id).n, 0);
  assert.equal(env.DB.raw.prepare('SELECT revision FROM entries WHERE id=?').get(a.id).revision, 2);
  assert.deepEqual((await listReadings(env, owner, a.id)).items[0].shots, []);
  assert.equal((await detailReading(env, owner, a.id, retained.fileId)).file_sha256, await sha(SIM_PNG));

  // After clearing the fault the same retained evidence archives normally.
  const saved = await archiveOk(env, owner, odPayload(current, odCsv, {reading_review_id: retained.fileId}));
  assert.deepEqual((await listReadings(env, owner, a.id)).items[0].shots, [saved.id]);
  assert.equal(env.DB.raw.prepare('PRAGMA foreign_key_check').all().length, 0);
});

test('本机协议完整读写后备份并重新打开备份，读数记录、原件与归档引用持久化', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'colorlens-reading-backup-'));
  const db = join(dir, 'workspace.sqlite');
  const backupFile = join(dir, 'backup.sqlite');
  let ws = openWorkspace(db);
  t.after(async () => {
    await ws?.close();
    rmSync(dir, {recursive: true, force: true});
  });
  async function api(route, payload, status = 200) {
    const response = await ws.handle(new Request('colorlens://local/api/' + route, payload === undefined ? {} : {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload)
    }));
    const value = await response.json();
    assert.equal(response.status, status, value.error || route);
    return value;
  }
  const created = await api('notebook/create', {data: {title: '模拟 · 备份读数复验', tags: ['模拟数据']}});
  const review = await makeReview(created.id, odCsv);
  const begin = await api('files/begin', {
    id: created.id, revision: created.revision, filename: SIM_FILENAME,
    size: SIM_PNG.length, sha256: await sha(SIM_PNG)
  });
  await api('files/chunk', {upload_id: begin.id, position: 0, data: base64(SIM_PNG)});
  const kept = await api('files/finish', {upload_id: begin.id, revision: created.revision, reading_review: review});
  assert.equal(kept.revision, 2);
  const saved = await api('instrument/export', odPayload({id: kept.id, revision: kept.revision}, odCsv,
    {reading_review_id: begin.id}));
  assert.equal(saved.entry_id, kept.id);

  const totals = await ws.copyTo(backupFile);
  assert.equal(totals.entries, 1);
  assert.equal(totals.analyses, 1);
  assert.equal(totals.attachments, 1);
  await ws.close();
  ws = openWorkspace(backupFile);

  const entry = await api('notebook/entry/' + kept.id);
  assert.equal(entry.revision, 3);
  assert.equal(entry.attachments[0].id, begin.id);
  assert.equal(entry.analyses[0].record_id, saved.id);
  const list = await api('flow/readings?entry=' + kept.id);
  assert.equal(list.items.length, 1);
  assert.deepEqual(list.items[0].shots, [saved.id]);
  const detail = await api('flow/readings?entry=' + kept.id + '&file=' + begin.id);
  assert.equal(detail.method, 'OD');
  assert.equal(detail.table_sha256, await sha(odCsv));
  assert.equal(detail.file_sha256, await sha(SIM_PNG));
  assert.equal(detail.items.find(item => item.well === 'A3').skip, true);

  const restored = await api('restore', {id: saved.id});
  assert.equal(restored.entry_id, kept.id);
  assert.equal(restored.reading_review_id, begin.id);
  assert.equal(restored.instrument_input.csv, odCsv);
  approx(restored.result.groups.find(group => group.sample_id === 'SIM-1').mean_od, 0.6);

  const response = await ws.handle(new Request('colorlens://local/api/notebook/attachment/' + begin.id));
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), SIM_PNG);
});

test('阅读历史内存引用仅在实验、方法、模拟标识和整表完全一致时返回', () => {
  const window = {
    addEventListener() {},
    ColorLensCloud: {api() { throw new Error('not called'); }}
  };
  const context = {window, document: {}};
  runInNewContext(readFileSync(new URL('../engine/web/reading-history.js', import.meta.url), 'utf8'), context);
  const history = window.ColorLensReadingHistory;
  const fileId = 'a'.repeat(32);
  const owner = {entry: {id: '1'.repeat(32)}, assay: 'il6', method: 'OD'};
  history.record(owner, odCsv, true, fileId);
  const exact = {entry_id: owner.entry.id, assay_id: 'il6', csv: odCsv, simulated: true};
  assert.equal(history.reference(exact), fileId);
  assert.equal(history.reference({...exact, csv: odCsv.replace('0.70', '0.71')}), undefined);
  assert.equal(history.reference({...exact, simulated: false}), undefined);
  assert.equal(history.reference({...exact, entry_id: '2'.repeat(32)}), undefined);
  assert.equal(history.reference({...exact, assay_id: 'sod'}), undefined);
  history.record(owner, odCsv, true, undefined);
  assert.equal(history.reference(exact), undefined, '未保留原图的填表不应继承先前引用');

  history.record({entry: {id: owner.entry.id}, assay: 'il6', method: 'ELISA'}, 'elisa-simulated', true, fileId);
  assert.equal(history.reference({entry_id: owner.entry.id, assay_id: 'il6', quantification: 'elisa',
    csv: 'elisa-simulated', simulated: true}), fileId);
  assert.equal(history.reference({entry_id: owner.entry.id, assay_id: 'il6',
    csv: 'elisa-simulated', simulated: true}), undefined);

  history.record({entry: {id: owner.entry.id}, assay: 'qpcr', method: 'qPCR'}, 'qpcr-simulated', true, fileId);
  assert.equal(history.reference({entry_id: owner.entry.id, assay_id: 'qpcr',
    csv: 'qpcr-simulated', simulated: true}), fileId);
});

test('复核网格必须连续行主序且四角严格同向凸，合法偏移子矩形仍可入库', async t => {
  const {env, owner, a} = await directFixture(t);
  const reject = async (review, message) => {
    await expectStatus(keepReading(env, owner, a, odCsv, {review}), 400);
    assert.equal(env.DB.raw.prepare('SELECT count(*) count FROM reading_reviews').get().count, 0, message);
    assert.equal(env.DB.raw.prepare('SELECT revision FROM entries WHERE id=?').get(a.id).revision, 1, message);
  };
  const nonContiguous = await makeReview(a.id, odCsv, {rows: 1, cols: 2});
  nonContiguous.items[1].well = 'A9';
  await reject(nonContiguous, '跨列不连续孔位');
  const mixedRows = await makeReview(a.id, odCsv, {rows: 2, cols: 2});
  mixedRows.items[3].well = 'B7';
  await reject(mixedRows, '非矩形孔位');
  const crossedRow = await makeReview(a.id, odCsv, {rows: 1, cols: 2});
  crossedRow.items[0].well = 'A12';
  crossedRow.items[1].well = 'B1';
  await reject(crossedRow, '换行越过 H12');
  const degenerate = await makeReview(a.id, odCsv, {points: [{x: 0, y: 0}, {x: 0, y: 0}, {x: 0, y: 0}, {x: 0, y: 0}]});
  await reject(degenerate, '退化四角');
  const crossed = await makeReview(a.id, odCsv, {points: [{x: 0, y: 0}, {x: 480, y: 144}, {x: 480, y: 0}, {x: 0, y: 144}]});
  await reject(crossed, '交叉四角');
  assert.equal(env.DB.raw.prepare('SELECT count(*) count FROM files WHERE ready=1').get().count, 0);

  const review = await makeReview(a.id, odCsv, {rows: 2, cols: 3});
  const wells = ['C4', 'C5', 'C6', 'D4', 'D5', 'D6'];
  review.items = review.items.map((item, index) => ({...item, well: wells[index]}));
  review.points = [{x: 30, y: 20}, {x: 450, y: 35}, {x: 440, y: 130}, {x: 20, y: 120}];
  const kept = await keepReading(env, owner, a, odCsv, {review});
  const detail = await detailReading(env, owner, a.id, kept.fileId);
  assert.deepEqual(detail.items.map(item => item.well), wells);
});

test('模拟分析或读数归档在满额用户标签下仍保留“模拟数据”来源标签', async t => {
  const {env, owner} = await directFixture(t);
  const twelve = Array.from({length: 12}, (_, i) => '模拟标签' + (i + 1));
  const analysisEntry = await create(env, owner, {title: '模拟 · 满额标签分析', tags: twelve});
  await archiveOk(env, owner, odPayload(analysisEntry, odCsv, {simulated: true}));
  const analysisDoc = JSON.parse(env.DB.raw.prepare('SELECT doc FROM entries WHERE id=?').get(analysisEntry.id).doc);
  assert.equal(analysisDoc.data.tags.filter(tag => tag !== '模拟数据').length, 12);
  assert.ok(analysisDoc.data.tags.includes('模拟数据'));

  const readingEntry = await create(env, owner, {title: '模拟 · 满额标签读数', tags: twelve});
  await keepReading(env, owner, readingEntry, odCsv, {simulated: true});
  const readingDoc = JSON.parse(env.DB.raw.prepare('SELECT doc FROM entries WHERE id=?').get(readingEntry.id).doc);
  assert.equal(readingDoc.data.tags.filter(tag => tag !== '模拟数据').length, 12);
  assert.ok(readingDoc.data.tags.includes('模拟数据'));
  await ok(await notebookRoute(env, owner, new Request('colorlens://local/api/notebook/entry/' + readingEntry.id),
    '/api/notebook/entry/' + readingEntry.id, undefined, new URL('colorlens://local/api/notebook/entry/' + readingEntry.id)));
});

test('分析实验保留传入日期，缺失时使用本机日历日而非 UTC 前一日', async t => {
  const {env, owner} = await directFixture(t);
  const base = odPayload({id: '0'.repeat(32), revision: 1}, odCsv);
  delete base.entry_id;
  delete base.entry_revision;
  const explicit = await archiveOk(env, owner, {...base, experiment: {name: '模拟 · 闰日实验', date: '2024-02-29'}});
  const explicitDoc = JSON.parse(env.DB.raw.prepare('SELECT doc FROM entries WHERE id=?').get(explicit.entry_id).doc);
  assert.equal(explicitDoc.data.date, '2024-02-29');
  const fallback = await archiveOk(env, owner, {...base, experiment: {name: '模拟 · 本地日期兜底'}});
  const fallbackDoc = JSON.parse(env.DB.raw.prepare('SELECT doc FROM entries WHERE id=?').get(fallback.entry_id).doc);
  const now = new Date();
  const localDay = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  assert.equal(fallbackDoc.data.date, localDay);
});

test('损坏分块或非法 Base64 使读数列表标记损坏，下载返回受控 409', async t => {
  const {env, owner, a} = await directFixture(t);
  const kept = await keepReading(env, owner, a, odCsv);
  env.DB.raw.prepare('UPDATE file_chunks SET data=? WHERE file_id=? AND position=0').run('!!!!', kept.fileId);
  const list = await listReadings(env, owner, a.id);
  assert.equal(list.items[0].damaged, true);
  assert.equal(list.items[0].method, '记录损坏');
  const path = '/api/notebook/attachment/' + kept.fileId;
  const response = await notebookRoute(env, owner, new Request('colorlens://local' + path), path, undefined, new URL('colorlens://local' + path));
  assert.equal(response.status, 409);
});
