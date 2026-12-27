'use strict';

/*
 * Isolated Windows UI acceptance for the rebuilt Flow-P2 research workbench.
 *
 * Run from the Flow-P2 desktop directory:
 *   node tests/windows/workbench-ui-acceptance.cjs
 *
 * Safety / scope:
 * - CL_FLOW_DEV=1, so only this isolated development copy is launched.
 * - A fresh empty temporary profile is created outside the repository.
 * - flow-fixture.cjs creates the whole fictional 32 / 3 / 26 board first.
 * - Two clearly labelled synthetic extensions are then made through the
 *   isolated workspace API: one empty BX-02 box (to exercise box switching),
 *   and one extra same-day link reusing an existing sample (to exercise daily
 *   deduplication without changing the 32 / 3 / 26 totals).
 * - All product interactions are real Playwright input/click/select actions.
 * - Only this script's spawned Electron child is controlled.
 * - Deliverables: this script, plus evidence/workbench-test/<run>/report.json
 *   and screenshots. Successful runs remove their temporary profile.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const Module = require('node:module');
const { setTimeout: sleep } = require('node:timers/promises');
const { DatabaseSync } = require('node:sqlite');

const desktop = path.resolve(__dirname, '../..');

function resolveNodeModules() {
  const before = String(process.env.NODE_PATH || '');
  const stated = path.join(os.homedir(), '.codex-runtimes', 'codex-runtime', 'dependencies', 'node', 'node_modules');
  const actual = path.join(os.homedir(), '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'node', 'node_modules');
  const candidates = [
    ...before.split(path.delimiter).filter(Boolean),
    stated,
    actual,
    path.join(os.homedir(), '.codex-runtimes', 'codex-primary-runtime', 'dependencies', 'node', 'node_modules'),
  ];
  const seen = new Set();
  for (const directory of candidates) {
    if (!directory || seen.has(directory)) continue;
    seen.add(directory);
    if (fs.existsSync(path.join(directory, 'playwright'))) {
      return { before, stated, statedExists: fs.existsSync(stated), resolved: directory, candidates: [...seen] };
    }
  }
  throw new Error('Playwright node_modules not found. Checked: ' + [...seen].join('; '));
}

const nodeModules = resolveNodeModules();
process.env.NODE_PATH = nodeModules.resolved;
Module._initPaths();
const packaged = process.env.CL_WORKBENCH_PACKAGED === '1';
if (packaged) {
  if (!process.env.CL_EXE || !path.isAbsolute(process.env.CL_EXE)) throw new Error('Packaged mode requires absolute CL_EXE');
  process.env.CL_FLOW_DEV = '0';
} else {
  process.env.CL_FLOW_DEV = '1';
}

const { start, root, exe } = require('./window.cjs');
const fixture = require('./flow-fixture.cjs');

const runId = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z') + '-' + process.pid + '-' + crypto.randomBytes(3).toString('hex');
const evidenceDir = path.join(desktop, 'evidence', 'workbench-test', runId);
fs.mkdirSync(evidenceDir, { recursive: true });
const reportFile = path.join(evidenceDir, 'report.json');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'colorlens-workbench-'));
const appCwd = path.join(tmpRoot, 'app-cwd');
const profile = path.join(tmpRoot, 'profile');
const dbFile = path.join(profile, 'Lab', 'workspace.sqlite');
fs.mkdirSync(appCwd, { recursive: true });
fs.mkdirSync(path.dirname(dbFile), { recursive: true });

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

const report = {
  schema: 'colorlens-flow-p2-workbench-ui-acceptance-v1',
  ok: false,
  runId,
  startedAt: new Date().toISOString(),
  finishedAt: null,
  mode: packaged ? 'synthetic / offline / isolated Flow-P2 packaged Electron' : 'synthetic / offline / isolated Flow-P2 development Electron',
  environment: {
    cwd: process.cwd(),
    desktop,
    node: process.version,
    platform: process.platform + ' ' + process.release.name,
    dev: !packaged,
    packagedBuild: packaged,
    CL_FLOW_DEV: process.env.CL_FLOW_DEV,
    electron: packaged ? exe : require('electron'),
    electronSha256: fs.existsSync(exe) ? sha256(exe) : null,
    asarSha256: packaged ? sha256(path.join(path.dirname(exe), 'resources/app.asar')) : null,
    nodePath: nodeModules,
    bundleDigests: Object.fromEntries(
      ['studio-flow.js', 'studio-flow.css', 'research-workbench.js', 'cloud.js', 'index.html'].map((name) => [name, sha256(path.join(desktop, 'bundle', name))])
    ),
  },
  fixture: {
    kind: 'fictional synthetic data only',
    generator: 'tests/windows/flow-fixture.cjs',
    database: dbFile,
    extensions: [],
    baseline: null,
    dedupCase: null,
  },
  phases: [],
  checks: [],
  failures: [],
  observations: {},
  layout: [],
  screenshots: [],
  metrics: {
    network: null,
    close: null,
    temporary: null,
  },
};

function saveReport() {
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
}
saveReport();

function check(name, condition, detail) {
  if (condition) {
    report.checks.push({ name, ok: true });
    return;
  }
  const error = new Error(name + (detail === undefined ? '' : ' | ' + JSON.stringify(detail)));
  error.checkName = name;
  error.detail = detail;
  report.checks.push({ name, ok: false, detail: detail === undefined ? null : detail });
  throw error;
}

function equalCheck(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  check(name, ok, ok ? undefined : { actual, expected });
}

let currentPhase = 'startup';
async function phase(name, fn) {
  currentPhase = name;
  const item = { name, ok: false, startedAt: new Date().toISOString() };
  report.phases.push(item);
  console.log('[workbench] phase: ' + name);
  try {
    const detail = await fn();
    item.ok = true;
    item.finishedAt = new Date().toISOString();
    if (detail !== undefined) item.detail = detail;
    saveReport();
    return detail;
  } catch (error) {
    item.finishedAt = new Date().toISOString();
    item.error = error.message;
    saveReport();
    throw error;
  }
}

async function shot(page, name, extra = {}) {
  const file = path.join(evidenceDir, name + '.png');
  for (let attempt = 1; ; attempt++) {
    try {
      await page.screenshot({ path: file, scale: 'css', animations: 'disabled', timeout: 20000 });
      break;
    } catch (error) {
      if (attempt >= 2 || !/Timeout/i.test(String(error))) throw error;
      await sleep(600);
    }
  }
  const dims = pngDimensions(file);
  const item = { name, file: path.basename(file), ...dims, ...extra };
  report.screenshots.push(item);
  saveReport();
  return item;
}

function pngDimensions(file) {
  const bytes = fs.readFileSync(file);
  if (bytes.length < 24 || bytes.toString('ascii', 1, 4) !== 'PNG') throw new Error('Not a PNG: ' + file);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function localDate(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function sampleAmount(value) {
  const absolute = Math.abs(value), fraction = String(absolute % 1000000).padStart(6, '0').replace(/0+$/, '');
  return (value < 0 ? '-' : '') + Math.floor(absolute / 1000000) + (fraction ? '.' + fraction : '');
}

function attachModel(model) {
  model.projectsById = new Map(model.projects.map((project) => [project.id, project]));
  model.entriesById = new Map(model.entries.map((entry) => [entry.id, entry]));
  model.samplesById = new Map(model.samples.map((sample) => [sample.id, sample]));
  model.boxesById = new Map(model.boxes.map((box) => [box.id, box]));
  model.sampleIdsByEntry = new Map();
  model.linkedEntryIdsBySample = new Map();
  for (const link of model.sampleLinks) {
    if (!model.sampleIdsByEntry.has(link.entry_id)) model.sampleIdsByEntry.set(link.entry_id, []);
    model.sampleIdsByEntry.get(link.entry_id).push(link.sample_id);
    if (!model.linkedEntryIdsBySample.has(link.sample_id)) model.linkedEntryIdsBySample.set(link.sample_id, []);
    model.linkedEntryIdsBySample.get(link.sample_id).push(link.entry_id);
  }
  model.noteCountByEntry = new Map();
  for (const note of model.notes) model.noteCountByEntry.set(note.entry_id, (model.noteCountByEntry.get(note.entry_id) || 0) + 1);
  return model;
}

function readModel(file) {
  const sqlite = new DatabaseSync(file, { readOnly: true });
  try {
    const projects = sqlite.prepare('SELECT id,title,stage,revision FROM research_projects WHERE deleted=0 ORDER BY updated_at DESC,id').all()
      .map((row) => ({ id: row.id, title: row.title, stage: row.stage, revision: row.revision }));
    const projectsById = new Map(projects.map((project) => [project.id, project]));
    const entries = [];
    for (const row of sqlite.prepare('SELECT id,revision,updated_at,doc FROM entries').all()) {
      const doc = JSON.parse(row.doc);
      if (doc.deleted) continue;
      const data = doc.data || {};
      entries.push({
        id: row.id,
        revision: row.revision,
        updated_at: row.updated_at,
        doc,
        title: data.title,
        date: data.date,
        status: data.status,
        templateTitle: data.template_binding?.definition?.title || null,
        binding: data.template_binding || null,
        projects: [],
      });
    }
    const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
    for (const link of sqlite.prepare('SELECT entry_id,project_id FROM research_project_entry_links').all()) {
      if (entriesById.has(link.entry_id) && projectsById.has(link.project_id)) entriesById.get(link.entry_id).projects.push(link.project_id);
    }
    entries.sort((a, b) => b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id));
    const samples = sqlite.prepare(`SELECT s.id,s.code,s.unit,s.quantity,s.box_id,s.slot,s.revision,s.status,s.metadata,s.updated_at,
        b.name AS box_name,b.freezer,b.rack,b.rows AS box_rows,b.columns AS box_columns
      FROM lab_samples s LEFT JOIN sample_boxes b ON b.id=s.box_id`).all().map((row) => {
      const meta = JSON.parse(row.metadata);
      return {
        id: row.id, code: row.code, unit: row.unit, quantity: sampleAmount(row.quantity), rawQuantity: row.quantity, box_id: row.box_id, slot: row.slot,
        revision: row.revision, status: row.status, updated_at: row.updated_at,
        name: meta.name, kind: meta.kind, origin: meta.origin, batch: meta.batch, collected_on: meta.collected_on, notes: meta.notes,
        box_name: row.box_name, freezer: row.freezer, rack: row.rack, box_rows: row.box_rows, box_columns: row.box_columns,
      };
    });
    const boxes = sqlite.prepare('SELECT * FROM sample_boxes ORDER BY created_at DESC').all()
      .map((row) => ({ id: row.id, name: row.name, freezer: row.freezer, rack: row.rack, rows: row.rows, columns: row.columns, storage_condition: row.storage_condition, created_at: row.created_at }));
    const sampleLinks = sqlite.prepare(`SELECT l.entry_id,l.sample_id FROM sample_links l
      JOIN entries e ON e.id=l.entry_id JOIN lab_samples s ON s.id=l.sample_id
      WHERE l.active=1 AND NOT COALESCE(json_extract(e.doc,'$.deleted'),0)`).all()
      .map((row) => ({ entry_id: row.entry_id, sample_id: row.sample_id }));
    const notes = sqlite.prepare(`SELECT n.entry_id,n.method,n.snapshot_id FROM assay_notes n
      JOIN entries e ON e.id=n.entry_id AND e.owner=n.owner
      WHERE NOT COALESCE(json_extract(e.doc,'$.deleted'),0) ORDER BY n.updated_at DESC,n.id`).all()
      .map((row) => ({ entry_id: row.entry_id, method: row.method, snapshot_id: row.snapshot_id }));
    const personalTemplates = sqlite.prepare('SELECT id,owner,revision,archived,updated_at FROM experiment_templates ORDER BY updated_at DESC').all().map((row) => ({ ...row }));
    const templateVersions = sqlite.prepare('SELECT template_id,revision,data,sha256,created_at FROM template_versions ORDER BY template_id,revision').all().map((row) => ({ ...row }));
    return attachModel({ projects, entries, samples, boxes, sampleLinks, notes, personalTemplates, templateVersions });
  } finally {
    sqlite.close();
  }
}

function rowsForScope(model, scope) {
  if (scope === '-') return model.entries.filter((entry) => entry.projects.length === 0);
  if (scope) return model.entries.filter((entry) => entry.projects.includes(scope));
  return model.entries.slice();
}

function expectedActive(rows, recents = []) {
  return recents.map((id) => rows.find((row) => row.id === id && row.status === 'draft')).find(Boolean) || rows.find((row) => row.status === 'draft');
}

function recordChip(model, row) {
  const sampleCount = (model.sampleIdsByEntry.get(row.id) || []).length;
  const assayCount = model.noteCountByEntry.get(row.id) || 0;
  if (sampleCount) return sampleCount + ' 份样本';
  if (assayCount) return assayCount + ' 条检测';
  return row.status === 'complete' ? '已完成' : '进行中';
}

function expectedChart(model, rows, days) {
  const dates = Array.from({ length: days }, (_, i) => localDate(i + 1 - days));
  const points = dates.map((date) => {
    const dayRows = rows.filter((row) => row.date === date);
    const uniqueSamples = new Set(dayRows.flatMap((row) => model.sampleIdsByEntry.get(row.id) || []));
    return { date, count: dayRows.length, samples: uniqueSamples.size };
  });
  const first = dates[0], last = dates.at(-1);
  const totalExperiments = points.reduce((sum, point) => sum + point.count, 0);
  const totalSamples = new Set(rows.filter((row) => row.date >= first && row.date <= last).flatMap((row) => model.sampleIdsByEntry.get(row.id) || [])).size;
  return { dates, points, totalExperiments, totalSamples };
}

function readCounts(file) {
  const sqlite = new DatabaseSync(file, { readOnly: true });
  try {
    return {
      entries: sqlite.prepare('SELECT COUNT(*) AS n FROM entries').get().n,
      projects: sqlite.prepare('SELECT COUNT(*) AS n FROM research_projects WHERE deleted=0').get().n,
      samples: sqlite.prepare('SELECT COUNT(*) AS n FROM lab_samples').get().n,
      boxes: sqlite.prepare('SELECT COUNT(*) AS n FROM sample_boxes').get().n,
      sampleLinks: sqlite.prepare('SELECT COUNT(*) AS n FROM sample_links WHERE active=1').get().n,
      personalTemplates: sqlite.prepare('SELECT COUNT(*) AS n FROM experiment_templates').get().n,
      templateVersions: sqlite.prepare('SELECT COUNT(*) AS n FROM template_versions').get().n,
    };
  } finally {
    sqlite.close();
  }
}

function readEntryRecord(file, id) {
  const sqlite = new DatabaseSync(file, { readOnly: true });
  try {
    const row = sqlite.prepare('SELECT id,owner,revision,updated_at,doc,reason FROM entries WHERE id=?').get(id);
    if (!row) return null;
    return { id: row.id, owner: row.owner, revision: row.revision, updated_at: row.updated_at, doc: JSON.parse(row.doc) };
  } finally {
    sqlite.close();
  }
}

function readProjectLinks(file, entryId) {
  const sqlite = new DatabaseSync(file, { readOnly: true });
  try {
    return sqlite.prepare('SELECT project_id FROM research_project_entry_links WHERE entry_id=? ORDER BY project_id').all(entryId).map((row) => row.project_id);
  } finally {
    sqlite.close();
  }
}

function readTemplateBundle(file, id) {
  const sqlite = new DatabaseSync(file, { readOnly: true });
  try {
    const row = sqlite.prepare('SELECT id,owner,revision,archived,updated_at FROM experiment_templates WHERE id=?').get(id);
    const versions = sqlite.prepare('SELECT template_id,revision,data,sha256,created_at FROM template_versions WHERE template_id=? ORDER BY revision').all(id)
      .map((version) => ({ ...version, definition: JSON.parse(version.data) }));
    return { row: row ? { ...row } : null, versions };
  } finally {
    sqlite.close();
  }
}

function sqliteQuickCheck(file) {
  const sqlite = new DatabaseSync(file, { readOnly: true });
  try {
    return sqlite.prepare('PRAGMA quick_check').get().quick_check;
  } finally {
    sqlite.close();
  }
}

const layoutSelectors = [
  '#flow-select', '#flow-status', '#flow-theme', '#workbench-nav-toggle',
  '#notebook-dashboard .notebook-heading h1', '#st-scope', '[data-select-for="st-scope"] .spectral-select-trigger', '#notebook-dashboard .notebook-heading p > span:not(.spectral-select-mount)',
  '#studio-home .st-feature h3', '#studio-home .st-summary p', '#st-continue', '#studio-home .st-quick button',
  '#studio-home .st-record', '#studio-home .st-record strong', '#studio-home .st-record .st-chip', '#studio-home .st-record time',
  '#studio-home .st-range button', '#studio-home .st-chart svg', '#studio-home .st-legend .st-dot',
  '#studio-home .st-freezer .st-head h2', '#studio-home .st-freezer .st-head button', '#studio-home .st-box-pick select', '#studio-home .st-box-pick .spectral-select-trigger',
  '#studio-home .st-info h3', '#studio-home .st-info .st-chip', '#studio-home .st-info > p', '#studio-home .st-info .st-source',
  '#st-detail', '#studio-home .st-ops .st-soft', '#studio-home .st-key small',
];

const layoutTextSelectors = [
  '#notebook-dashboard .notebook-heading h1', '#notebook-dashboard .notebook-heading p > span:not(.spectral-select-mount)',
  '#studio-home .st-feature h3', '#studio-home .st-summary p', '#st-continue', '#studio-home .st-quick button',
  '#studio-home .st-record strong', '#studio-home .st-record .st-chip', '#studio-home .st-record time',
  '#studio-home .st-range button', '#studio-home .st-legend .st-dot',
  '#studio-home .st-freezer .st-head h2', '#studio-home .st-freezer .st-head button',
  '#studio-home .st-info h3', '#studio-home .st-info .st-chip', '#studio-home .st-info > p', '#studio-home .st-info .st-source',
  '#st-detail', '#studio-home .st-ops .st-soft', '#studio-home .st-key small',
];

async function auditAtCurrentScroll(page) {
  return page.evaluate(({ selectors, textSelectors }) => {
    const vw = innerWidth, vh = innerHeight;
    const textSet = new Set(textSelectors);
    const issues = { offViewport: [], clippedByAncestor: [], textClipped: [], occluded: [], overlappingControls: [] };
    const nodes = [];
    const label = (el) => (el.id ? '#' + el.id : el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''));
    const compactRect = (rect) => ({ left: +rect.left.toFixed(1), top: +rect.top.toFixed(1), right: +rect.right.toFixed(1), bottom: +rect.bottom.toFixed(1), width: +rect.width.toFixed(1), height: +rect.height.toFixed(1) });
    for (const selector of selectors) {
      for (const el of document.querySelectorAll(selector)) {
        if (el.closest('[hidden]')) continue;
        const style = getComputedStyle(el);
        if (el.matches('select[data-spectral-source]') && (el.getAttribute('aria-hidden') === 'true' || style.opacity === '0' || style.pointerEvents === 'none')) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1 || style.display === 'none' || style.visibility === 'hidden') continue;
        nodes.push({ selector, el, style, rect });
      }
    }
    let hitTested = 0;
    for (const { selector, el, style, rect } of nodes) {
      const text = (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 100);
      const base = { selector, label: label(el), text, rect: compactRect(rect) };
      if (rect.left < -1 || rect.right > vw + 1) issues.offViewport.push(base);
      let ancestor = el.parentElement;
      while (ancestor && ancestor !== document.documentElement) {
        const ast = getComputedStyle(ancestor);
        if (/(hidden|auto|scroll|clip)/.test(ast.overflowX)) {
          const ar = ancestor.getBoundingClientRect();
          if (rect.left < ar.left - 1 || rect.right > ar.right + 1) {
            issues.clippedByAncestor.push({ ...base, ancestor: label(ancestor), ancestorRect: compactRect(ar) });
            break;
          }
        }
        ancestor = ancestor.parentElement;
      }
      if (textSet.has(selector) && el.namespaceURI === 'http://www.w3.org/1999/xhtml' && style.display !== 'inline') {
        if (el.scrollWidth > el.clientWidth + 2 || el.scrollHeight > el.clientHeight + 2) {
          issues.textClipped.push({ ...base, clientWidth: el.clientWidth, scrollWidth: el.scrollWidth, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight });
        }
      }
      if (rect.top >= 0 && rect.bottom <= vh && rect.left >= 0 && rect.right <= vw) {
        hitTested++;
        const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        if (!top || !(top === el || el.contains(top) || top.contains(el))) {
          issues.occluded.push({ ...base, topElement: top ? label(top) : null });
        }
      }
    }
    const controls = [...document.querySelectorAll('.topbar button, .topbar select, #notebook-dashboard button:not(.st-bead), #notebook-dashboard select, #notebook-dashboard input')]
      .filter((el) => {
        if (el.closest('[hidden]')) return false;
        const style = getComputedStyle(el), rect = el.getBoundingClientRect();
        if (el.matches('select[data-spectral-source]') && (el.getAttribute('aria-hidden') === 'true' || style.opacity === '0' || style.pointerEvents === 'none')) return false;
        return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 1 && rect.height > 1 && rect.top >= 0 && rect.bottom <= vh && rect.left >= 0 && rect.right <= vw;
      });
    for (let i = 0; i < controls.length; i++) {
      for (let j = i + 1; j < controls.length; j++) {
        const a = controls[i], b = controls[j], ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
        if (a.contains(b) || b.contains(a)) continue;
        const width = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const height = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (width > 1.5 && height > 1.5) {
          issues.overlappingControls.push({
            a: { label: label(a), text: (a.innerText || a.getAttribute('aria-label') || '').trim().slice(0, 70), rect: compactRect(ra) },
            b: { label: label(b), text: (b.innerText || b.getAttribute('aria-label') || '').trim().slice(0, 70), rect: compactRect(rb) },
            overlap: { width: +width.toFixed(1), height: +height.toFixed(1) },
          });
        }
      }
    }
    return {
      viewport: { width: vw, height: vh },
      scrollY: +scrollY.toFixed(1),
      rootOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      bodyOverflow: document.body.scrollWidth - document.body.clientWidth,
      pageHeight: document.documentElement.scrollHeight,
      elementsChecked: nodes.length,
      hitTested,
      issues,
    };
  }, { selectors: layoutSelectors, textSelectors: layoutTextSelectors });
}

async function auditWorkbenchLayout(page) {
  const positions = [
    ['top', null],
    ['chart', '#studio-home .st-part.st-chart'],
    ['freezer', '#studio-home .st-part.st-freezer'],
  ];
  const merged = {
    viewport: null, rootOverflow: 0, bodyOverflow: 0, pageHeight: 0, elementsChecked: 0,
    hitTests: [],
    issues: { offViewport: [], clippedByAncestor: [], textClipped: [], occluded: [], overlappingControls: [] },
  };
  const dedupe = Object.fromEntries(Object.keys(merged.issues).map((key) => [key, new Set()]));
  for (const [position, selector] of positions) {
    if (selector) {
      await page.locator(selector).first().scrollIntoViewIfNeeded();
    } else {
      await page.evaluate(() => window.scrollTo(0, 0));
    }
    await sleep(100);
    const result = await auditAtCurrentScroll(page);
    merged.viewport = result.viewport;
    merged.rootOverflow = Math.max(merged.rootOverflow, result.rootOverflow);
    merged.bodyOverflow = Math.max(merged.bodyOverflow, result.bodyOverflow);
    merged.pageHeight = result.pageHeight;
    merged.elementsChecked = Math.max(merged.elementsChecked, result.elementsChecked);
    merged.hitTests.push({ position, scrollY: result.scrollY, hitTested: result.hitTested });
    for (const [kind, list] of Object.entries(result.issues)) {
      for (const item of list) {
        const key = JSON.stringify(item);
        if (!dedupe[kind].has(key)) {
          dedupe[kind].add(key);
          merged.issues[kind].push({ ...item, position });
        }
      }
    }
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(80);
  return merged;
}

async function main() {
  let app = null;
  let page = null;
  let requestFailures = [];
  let fatal = null;
  let model = null;
  let closeResult = null;
  const edited = { entryId: null, title: null };
  const templateResults = { independent: null, withProject: null, personalCopy: null };

  const wait = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 9000 });
  const attr = (selector, name) => page.locator(selector).first().getAttribute(name);
  const inner = (selector) => page.locator(selector).first().innerText();
  async function click(selector) {
    const locator = page.locator(selector).first();
    await locator.scrollIntoViewIfNeeded();
    await locator.click();
  }
  async function setViewport(width, height) {
    await page.setViewportSize({ width, height });
    await wait(({ width, height }) => innerWidth === width && innerHeight === height, { width, height });
    await sleep(180);
  }
  async function ensureTheme(theme) {
    await wait(() => Boolean(document.documentElement.dataset.workbenchTheme));
    const current = await page.locator('html').getAttribute('data-workbench-theme');
    if (current !== theme) {
      await click('#flow-theme');
      await wait((wanted) => document.documentElement.dataset.workbenchTheme === wanted, theme);
    }
    await sleep(320);
  }
  async function waitHome(title, scopeValue) {
    await wait(({ title, scopeValue }) => {
      const root = document.documentElement;
      const dashboard = document.getElementById('notebook-dashboard');
      const picker = document.getElementById('st-scope');
      return root.dataset.workspaceView === 'notebook' && dashboard && !dashboard.hidden &&
        document.getElementById('studio-home')?.dataset.ready === 'true' && picker && picker.value === scopeValue &&
        dashboard.querySelector('.notebook-heading h1')?.textContent === title;
    }, { title, scopeValue });
    await sleep(100);
  }
  async function waitEditor(id, title) {
    await wait(({ id, title }) => {
      const root = document.documentElement;
      const editor = document.getElementById('notebook-editor');
      const input = document.getElementById('note-title');
      return root.dataset.workspaceView === 'notebook' && editor && !editor.hidden &&
        document.getElementById('flow-select')?.dataset.entryId === id && input && input.value === title &&
        document.getElementById('note-save-state')?.dataset.phase === 'saved';
    }, { id, title });
    await sleep(100);
  }
  async function clickRange(days) {
    const button = page.locator('#studio-home .st-range button').filter({ hasText: `${days} 天` }).first();
    await button.click();
    await wait((wanted) => {
      const chart = document.querySelector('#studio-home .st-chart');
      if (!chart) return false;
      const pressed = [...chart.querySelectorAll('.st-range button')].filter((node) => node.getAttribute('aria-pressed') === 'true').map((node) => node.textContent.trim());
      return pressed.length === 1 && pressed[0] === wanted + ' 天' &&
        chart.querySelectorAll('.st-series.count circle').length === wanted && chart.querySelectorAll('.st-series.samples circle').length === wanted;
    }, days);
  }
  function snapshotNetwork() {
    if (!app) return { consoleErrors: [], externalRequests: [], apiResponses: [], apiErrors: [], badResponses: [], requestFailures: [] };
    const apiResponses = app.network.filter(([, url]) => url.includes('api/')).map(([status, url]) => ({ status, url }));
    return {
      consoleErrors: [...app.errors],
      externalRequests: [...app.external],
      apiResponses,
      apiErrors: apiResponses.filter((item) => item.status < 200 || item.status >= 400),
      badResponses: app.network.filter(([status]) => status < 200 || status >= 400).map(([status, url]) => ({ status, url })),
      requestFailures: [...requestFailures],
    };
  }

  try {
    // ---------------------------------------------------------------------
    // Synthetic fixture and independent raw-SQLite baseline.
    // ---------------------------------------------------------------------
    await phase('synthetic-fixture-and-independent-baseline', async () => {
      await fixture(dbFile);
      report.fixture.extensions.push('Extra synthetic empty BX-02 box via isolated samples/box-create; totals remain 32 entries / 3 projects / 26 samples.');
      report.fixture.extensions.push('Extra synthetic active sample_links row reusing an existing same-day sample on a second same-day entry; totals remain 32 / 3 / 26 and daily unique samples remain unchanged.');
      const { openWorkspace } = await import('../../shell/workspace.mjs');
      const ws = openWorkspace(dbFile);
      const api = async (route, payload) => {
        const response = await ws.handle(new Request('colorlens://local/api/' + route, payload === undefined ? {} : {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
        }));
        const body = await response.json();
        if (response.status !== 200) throw new Error(route + ' -> ' + response.status + ' ' + (body.error || ''));
        return body;
      };
      try {
        await api('samples/box-create', { freezer: 'F-01 冰箱', rack: '第 3 层', name: 'BX-02', rows: 8, columns: 8, storage_condition: '仅模拟（空盒切换用）' });
        const firstBoard = await api('flow/board');
        check('baseline board has 26 active links before extension', firstBoard.links.length === 26, { links: firstBoard.links.length });
        const byDate = new Map();
        for (const entry of firstBoard.entries) {
          if (!byDate.has(entry.date)) byDate.set(entry.date, []);
          byDate.get(entry.date).push(entry);
        }
        let chosen = null;
        for (const date of [...byDate.keys()].sort()) {
          const dayEntries = byDate.get(date);
          if (dayEntries.length < 2) continue;
          for (const pair of firstBoard.links.filter((link) => dayEntries.some((entry) => entry.id === link.entry_id))) {
            const sourceEntry = dayEntries.find((entry) => entry.id === pair.entry_id);
            const candidates = dayEntries.filter((entry) => entry.id !== pair.entry_id && !firstBoard.links.some((link) => link.entry_id === entry.id && link.sample_id === pair.sample_id));
            const targetEntry = candidates.find((entry) => entry.projects.some((projectId) => sourceEntry.projects.includes(projectId))) || candidates[0];
            if (targetEntry) { chosen = { date, pair, sourceEntry, targetEntry }; break; }
          }
          if (chosen) break;
        }
        check('found a same-day second entry for simulated dedup link', Boolean(chosen));
        const sharedSample = firstBoard.samples.find((sample) => sample.id === chosen.pair.sample_id);
        await api('samples/link', { id: sharedSample.id, revision: sharedSample.revision, entry_id: chosen.targetEntry.id, active: true });
        const secondBoard = await api('flow/board');
        check('simulated extra link is active in board', secondBoard.links.length === 27 && secondBoard.links.some((link) => link.entry_id === chosen.sourceEntry.id && link.sample_id === sharedSample.id) && secondBoard.links.some((link) => link.entry_id === chosen.targetEntry.id && link.sample_id === sharedSample.id), { links: secondBoard.links.length });
        check('extension keeps 32 entries / 3 projects / 26 samples', secondBoard.entries.length === 32 && secondBoard.projects.length === 3 && secondBoard.samples.length === 26 && secondBoard.boxes.length === 2, { entries: secondBoard.entries.length, projects: secondBoard.projects.length, samples: secondBoard.samples.length, boxes: secondBoard.boxes.length });
        report.fixture.dedupCase = {
          date: chosen.date,
          sampleCode: sharedSample.code,
          sampleId: sharedSample.id,
          sharedEntryIds: [chosen.sourceEntry.id, chosen.targetEntry.id],
          sharedEntryTitles: [chosen.sourceEntry.title, chosen.targetEntry.title],
        };
      } finally {
        await ws.close();
      }
      model = readModel(dbFile);
      const dayIds = new Set(model.entries.filter((entry) => entry.date === report.fixture.dedupCase.date).map((entry) => entry.id));
      const rawDayLinks = model.sampleLinks.filter((link) => dayIds.has(link.entry_id));
      const uniqueDaySamples = new Set(rawDayLinks.map((link) => link.sample_id)).size;
      check('same-day sample-link dedup is genuinely exercised', rawDayLinks.length === uniqueDaySamples + 1, { rawDayLinks: rawDayLinks.length, uniqueDaySamples });
      report.fixture.dedupCase.rawLinkRowsForDate = rawDayLinks.length;
      report.fixture.dedupCase.uniqueSamplesForDate = uniqueDaySamples;
      check('raw independent baseline is 32 entries / 3 projects / 26 samples / 2 boxes', model.entries.length === 32 && model.projects.length === 3 && model.samples.length === 26 && model.boxes.length === 2, { entries: model.entries.length, projects: model.projects.length, samples: model.samples.length, boxes: model.boxes.length });
      const baselineCounts = readCounts(dbFile);
      check('baseline has no personal templates or extra versions', baselineCounts.personalTemplates === 0 && baselineCounts.templateVersions === 0, baselineCounts);
      report.fixture.baseline = {
        ...baselineCounts,
        projectTitles: model.projects.map((project) => project.title),
        entryTitlesById: Object.fromEntries(model.entries.map((entry) => [entry.id, entry.title])),
        boxes: model.boxes.map((box) => ({ id: box.id, name: box.name, freezer: box.freezer, rack: box.rack, rows: box.rows, columns: box.columns, placed: model.samples.filter((sample) => sample.box_id === box.id).length })),
        activeSampleLinks: model.sampleLinks.length,
      };
      return report.fixture.baseline;
    });

    console.log('[workbench] starting isolated ' + (packaged ? 'packaged' : 'dev') + ' Electron: ' + exe);
    app = await start(appCwd, profile);
    page = app.p;
    page.setDefaultTimeout(8000);
    app.ctx.on('requestfailed', (request) => {
      requestFailures.push({ url: request.url().slice(0, 240), error: request.failure()?.errorText || 'unknown' });
    });
    await app.ctx.setOffline(true);
    await setViewport(1440, 900);
    await ensureTheme('light');

    // ---------------------------------------------------------------------
    // 1. First screen real board counts.
    // ---------------------------------------------------------------------
    await phase('first-screen-real-board-counts', async () => {
      await waitHome('科研工作台', '');
      const heading = (await inner('#notebook-dashboard .notebook-heading h1')).trim();
      const scopeOptions = await page.locator('#st-scope option').evaluateAll((options) => options.map((option) => ({ value: option.value, text: option.textContent })));
      const projectOptions = scopeOptions.filter((option) => option.value && option.value !== '-');
      const metaSpans = await page.locator('#notebook-dashboard .notebook-heading p > span:not(.spectral-select-mount)').allInnerTexts();
      const expectedRows = rowsForScope(model, '');
      const expectedMeta = [expectedRows.length + ' 条实验', expectedRows.filter((row) => row.status === 'draft').length + ' 进行中', expectedRows.filter((row) => row.status !== 'draft').length + ' 已完成'];
      const selectedBox = await page.locator('#studio-home .st-box-pick select').inputValue();
      const selectedBoxText = await page.locator('#studio-home .st-box-pick select option:checked').textContent();
      const usedKey = (await inner('#studio-home .st-key small')).trim();
      const beads = await page.locator('#studio-home .st-bead[data-sample-id]').count();
      check('heading is 科研工作台', heading === '科研工作台', { heading });
      equalCheck('scope filter contains exactly 3 real project options plus all/independent', scopeOptions.slice(1, -1), model.projects.map((project) => ({ value: project.id, text: project.title + ' · ' + project.id.slice(0, 8) })));
      check('first screen shows 32 experiments from board', expectedRows.length === 32 && metaSpans.includes('32 条实验'), { metaSpans, expectedRows: expectedRows.length });
      check('first screen has 3 real projects', projectOptions.length === 3 && model.projects.length === 3, { optionCount: projectOptions.length });
      equalCheck('first screen heading counts match raw board', metaSpans.map((text) => text.trim()), expectedMeta);
      check('first screen displays 26 real samples in its 64-slot box', beads === 26 && usedKey === '26 / 64 已用' && model.samples.length === 26, { beads, usedKey, selectedBox, selectedBoxText });
      check('initial active experiment selects its linked BX-01 box', selectedBoxText.includes('BX-01') && selectedBox === model.boxes.find((box) => box.name === 'BX-01').id, { selectedBox, selectedBoxText });
      report.observations.firstScreen = { heading, metaSpans, scopeOptions, selectedBox, selectedBoxText, usedKey, beads };
      return report.observations.firstScreen;
    });

    // ---------------------------------------------------------------------
    // 2. Scope switching + every 7/14/30 day chart against raw SQLite.
    // ---------------------------------------------------------------------
    await phase('scope-switch-and-chart-matrix', async () => {
      const scopes = [
        { key: 'all', value: '', title: '科研工作台' },
        ...model.projects.map((project, index) => ({ key: 'project-' + (index + 1), value: project.id, title: project.title })),
        { key: 'independent', value: '-', title: '独立实验' },
      ];
      const matrix = [];
      for (const scope of scopes) {
        await page.selectOption('#st-scope', scope.value);
        await waitHome(scope.title, scope.value);
        const expectedRows = rowsForScope(model, scope.value);
        const expectedIds = new Set(expectedRows.map((row) => row.id));
        const expectedMeta = [expectedRows.length + ' 条实验', expectedRows.filter((row) => row.status === 'draft').length + ' 进行中', expectedRows.filter((row) => row.status !== 'draft').length + ' 已完成'];
        const heading = (await inner('#notebook-dashboard .notebook-heading h1')).trim();
        const metaSpans = (await page.locator('#notebook-dashboard .notebook-heading p > span:not(.spectral-select-mount)').allInnerTexts()).map((text) => text.trim());
        check(scope.key + ': heading follows scope', heading === scope.title, { heading, expected: scope.title });
        equalCheck(scope.key + ': measured experiment/status counts match raw board', metaSpans, expectedMeta);
        const active = expectedActive(expectedRows, []);
        if (active) {
          const continueId = await attr('#st-continue', 'data-entry-id');
          const heroTitle = (await inner('#studio-home .st-feature h3')).trim();
          check(scope.key + ': continue experiment is the scoped active draft', continueId === active.id && expectedIds.has(continueId) && heroTitle === active.title, { continueId, activeId: active.id, heroTitle, activeTitle: active.title });
        } else {
          check(scope.key + ': empty scope has no continue button', await page.locator('#st-continue').count() === 0);
          const heroTitle = (await inner('#studio-home .st-feature h3')).trim();
          const expectedHero = expectedRows.length ? '当前实验都已完成' : '从第一条实验开始';
          check(scope.key + ': empty scope shows explicit empty hero', heroTitle === expectedHero, { heroTitle, expectedHero });
        }
        const expectedRecords = expectedRows.filter((row) => row !== active).slice(0, 4);
        const actualRecords = await page.locator('#studio-home .st-left .st-record').evaluateAll((buttons) => buttons.map((button) => ({
          id: button.dataset.entryId, title: button.querySelector('strong')?.textContent || '', chip: button.querySelector('.st-chip')?.textContent || '',
        })));
        equalCheck(scope.key + ': recent records follow scope, real IDs, order, titles and measured chip', actualRecords, expectedRecords.map((row) => ({ id: row.id, title: row.title, chip: recordChip(model, row) })));
        const leftIds = await page.locator('#studio-home .st-left [data-entry-id]').evaluateAll((nodes) => nodes.map((node) => node.dataset.entryId));
        const outOfScope = leftIds.filter((id) => !expectedIds.has(id));
        check(scope.key + ': no out-of-scope entry object appears in scoped workbench column', outOfScope.length === 0, { outOfScope, leftIds });
        report.observations.scopeRows = report.observations.scopeRows || {};
        report.observations.scopeRows[scope.key] = { scopeId: scope.value, heading, metaSpans, activeId: active?.id || null, recentIds: actualRecords.map((row) => row.id), expectedIds: [...expectedIds] };
        for (const days of [7, 14, 30]) {
          await clickRange(days);
          const expected = expectedChart(model, expectedRows, days);
          const legendExperiments = Number((await page.locator('#studio-home .st-chart .st-legend .st-dot.count b').innerText()).trim());
          const legendSamples = Number((await page.locator('#studio-home .st-chart .st-legend .st-dot.samples b').innerText()).trim());
          const countTitles = await page.locator('#studio-home .st-series.count circle').evaluateAll((circles) => circles.map((circle) => circle.querySelector('title')?.textContent || ''));
          const sampleTitles = await page.locator('#studio-home .st-series.samples circle').evaluateAll((circles) => circles.map((circle) => circle.querySelector('title')?.textContent || ''));
          const expectedCountTitles = expected.points.map((point) => `${point.date} · 实验记录 ${point.count}`);
          const expectedSampleTitles = expected.points.map((point) => `${point.date} · 关联样本 ${point.samples}`);
          check(`${scope.key}/${days}d: experiment legend matches independent raw calculation`, legendExperiments === expected.totalExperiments, { actual: legendExperiments, expected: expected.totalExperiments });
          check(`${scope.key}/${days}d: unique-sample legend matches independent raw calculation`, legendSamples === expected.totalSamples, { actual: legendSamples, expected: expected.totalSamples });
          equalCheck(`${scope.key}/${days}d: every experiment sequence point and date matches`, countTitles, expectedCountTitles);
          equalCheck(`${scope.key}/${days}d: every deduplicated-sample sequence point and date matches`, sampleTitles, expectedSampleTitles);
          matrix.push({
            scope: scope.key, scopeId: scope.value, title: scope.title, days,
            legend: { experiments: legendExperiments, samples: legendSamples },
            expected: { experiments: expected.totalExperiments, samples: expected.totalSamples },
            dates: expected.dates,
            experimentSequence: expected.points.map((point) => point.count),
            sampleSequence: expected.points.map((point) => point.samples),
          });
        }
        await clickRange(14);
        await page.evaluate(() => window.scrollTo(0, 0));
        await sleep(160);
        await shot(page, 'scope-' + scope.key + '-14d', { viewport: '1440x900', theme: 'light' });
      }
      report.observations.chartMatrix = matrix;
      await page.selectOption('#st-scope', '');
      await waitHome('科研工作台', '');
      await clickRange(14);
      return { states: matrix.length, scopes: scopes.length, ranges: [7, 14, 30] };
    });

    // ---------------------------------------------------------------------
    // 3. Required 1440x900 / 1280x760 light+dark screenshots and layout audit.
    // ---------------------------------------------------------------------
    await phase('screenshots-and-layout-audit', async () => {
      await waitHome('科研工作台', '');
      const states = [];
      for (const [width, height] of [[1440, 900], [1280, 760]]) {
        await setViewport(width, height);
        for (const theme of ['light', 'dark']) {
          await ensureTheme(theme);
          await page.evaluate(() => window.scrollTo(0, 0));
          await sleep(360);
          const image = await shot(page, `workbench-${width}x${height}-${theme}`, { viewport: `${width}x${height}`, theme });
          check(`screenshot ${width}x${height} ${theme} has exact CSS dimensions`, image.width === width && image.height === height, image);
          const audit = await auditWorkbenchLayout(page);
          const issueCount = Object.values(audit.issues).reduce((sum, list) => sum + list.length, 0);
          const state = { width, height, theme, screenshot: image.file, rootOverflow: audit.rootOverflow, bodyOverflow: audit.bodyOverflow, pageHeight: audit.pageHeight, elementsChecked: audit.elementsChecked, hitTests: audit.hitTests, issueCount, issues: audit.issues };
          report.layout.push(state);
          states.push({ width, height, theme, rootOverflow: audit.rootOverflow, pageHeight: audit.pageHeight, issueCount });
          check(`${width}x${height} ${theme}: no document horizontal overflow`, audit.rootOverflow <= 1 && audit.bodyOverflow <= 1, { rootOverflow: audit.rootOverflow, bodyOverflow: audit.bodyOverflow });
          check(`${width}x${height} ${theme}: major text/buttons not overflowing, clipped, occluded or overlapping`, issueCount === 0, audit.issues);
          check(`${width}x${height} ${theme}: layout hit-test actually inspected elements`, audit.hitTests.some((item) => item.hitTested > 0), audit.hitTests);
        }
      }
      await ensureTheme('light');
      await setViewport(1440, 900);
      await waitHome('科研工作台', '');
      return states;
    });

    // ---------------------------------------------------------------------
    // 4. Recent / continue open real IDs; edit, save and read back.
    // ---------------------------------------------------------------------
    await phase('recent-and-continue-entry-roundtrip', async () => {
      await waitHome('科研工作台', '');
      const allRows = rowsForScope(model, '');
      const initialActive = expectedActive(allRows, []);
      const initialContinueId = await attr('#st-continue', 'data-entry-id');
      check('initial continue uses a real 32-hex entry ID from board', /^[a-f0-9]{32}$/.test(initialContinueId) && initialContinueId === initialActive.id, { initialContinueId, expected: initialActive.id });
      await click('#st-continue');
      await waitEditor(initialActive.id, initialActive.title);
      const initialEditor = { id: await attr('#flow-select', 'data-entry-id'), title: await page.inputValue('#note-title'), heading: (await inner('#note-editor-heading')).trim(), savePhase: await attr('#note-save-state', 'data-phase'), saveText: (await inner('#note-save-state')).trim(), flowPhase: await attr('#flow-status', 'data-phase') };
      check('initial continue opens the exact entry with saved title and version', initialEditor.id === initialActive.id && initialEditor.title === initialActive.title && initialEditor.heading === initialActive.title && initialEditor.savePhase === 'saved' && initialEditor.saveText.includes('版本 1') && initialEditor.flowPhase === 'saved', initialEditor);
      await shot(page, 'entry-initial-continue', { viewport: '1440x900', theme: 'light' });
      await click('#note-back');
      await waitHome('科研工作台', '');
      await wait((id) => document.getElementById('st-continue')?.dataset.entryId === id, initialActive.id);
      const recentExpected = allRows.filter((row) => row.id !== initialActive.id).slice(0, 4);
      const recentTarget = recentExpected[0];
      const recentButtons = await page.locator('#studio-home .st-left .st-record').evaluateAll((buttons) => buttons.map((button) => ({ id: button.dataset.entryId, title: button.querySelector('strong')?.textContent || '' })));
      equalCheck('recent records expose real IDs and exact titles before opening', recentButtons, recentExpected.map((row) => ({ id: row.id, title: row.title })));
      await page.locator('#studio-home .st-left .st-record').first().click();
      await waitEditor(recentTarget.id, recentTarget.title);
      const opened = { id: await attr('#flow-select', 'data-entry-id'), title: await page.inputValue('#note-title'), savePhase: await attr('#note-save-state', 'data-phase'), saveText: (await inner('#note-save-state')).trim(), flowPhase: await attr('#flow-status', 'data-phase') };
      check('recent record opens its exact real entry ID and readbacks saved status', opened.id === recentTarget.id && opened.title === recentTarget.title && opened.savePhase === 'saved' && opened.saveText.includes('版本 1') && opened.flowPhase === 'saved', opened);
      await shot(page, 'entry-recent-opened', { viewport: '1440x900', theme: 'light' });
      const editedTitle = '模拟 · 回读标题 ' + recentTarget.id.slice(0, 8);
      await page.fill('#note-title', editedTitle);
      await wait(() => document.getElementById('flow-status')?.dataset.phase === 'pending');
      const pending = { flowPhase: await attr('#flow-status', 'data-phase'), savePhase: await attr('#note-save-state', 'data-phase') };
      check('editing title shows pending state', pending.flowPhase === 'pending', pending);
      await click('#note-save-now');
      await wait(({ id, title }) => {
        const input = document.getElementById('note-title');
        const save = document.getElementById('note-save-state');
        return document.getElementById('flow-select')?.dataset.entryId === id && input?.value === title &&
          save?.dataset.phase === 'saved' && save.textContent.includes('版本 2') && document.getElementById('flow-status')?.dataset.phase === 'saved';
      }, { id: recentTarget.id, title: editedTitle });
      const savedEditor = { title: await page.inputValue('#note-title'), heading: (await inner('#note-editor-heading')).trim(), savePhase: await attr('#note-save-state', 'data-phase'), saveText: (await inner('#note-save-state')).trim(), flowPhase: await attr('#flow-status', 'data-phase') };
      const persistedBySave = readEntryRecord(dbFile, recentTarget.id);
      check('save updates UI title and saved version state', savedEditor.title === editedTitle && savedEditor.heading === editedTitle && savedEditor.savePhase === 'saved' && savedEditor.saveText.includes('版本 2') && savedEditor.flowPhase === 'saved', savedEditor);
      check('saved edit is in SQLite before leaving editor', persistedBySave?.revision === 2 && persistedBySave.doc.data.title === editedTitle, { revision: persistedBySave?.revision, title: persistedBySave?.doc.data.title });
      edited.entryId = recentTarget.id;
      edited.title = editedTitle;
      await click('#note-back');
      await waitHome('科研工作台', '');
      await wait(({ id, title }) => document.getElementById('st-continue')?.dataset.entryId === id && document.querySelector('#studio-home .st-feature h3')?.textContent === title, { id: recentTarget.id, title: editedTitle });
      const recentsNow = [recentTarget.id, initialActive.id];
      const activeNow = expectedActive(allRows, recentsNow);
      const recentIdsAfter = await page.locator('#studio-home .st-left .st-record').evaluateAll((buttons) => buttons.map((button) => button.dataset.entryId));
      equalCheck('after save the edited real entry becomes active continue target', { activeId: await attr('#st-continue', 'data-entry-id'), recents: recentIdsAfter }, { activeId: activeNow.id, recents: allRows.filter((row) => row.id !== activeNow.id).slice(0, 4).map((row) => row.id) });
      await click('#st-continue');
      await waitEditor(recentTarget.id, editedTitle);
      const continueAgain = { id: await attr('#flow-select', 'data-entry-id'), title: await page.inputValue('#note-title'), heading: (await inner('#note-editor-heading')).trim(), savePhase: await attr('#note-save-state', 'data-phase'), saveText: (await inner('#note-save-state')).trim(), flowPhase: await attr('#flow-status', 'data-phase') };
      check('continue experiment reopens exact edited ID and readbacks new title/version 2', continueAgain.id === recentTarget.id && continueAgain.title === editedTitle && continueAgain.heading === editedTitle && continueAgain.savePhase === 'saved' && continueAgain.saveText.includes('版本 2') && continueAgain.flowPhase === 'saved', continueAgain);
      await shot(page, 'entry-continue-after-save', { viewport: '1440x900', theme: 'light' });
      report.observations.entryRoundTrip = { initialContinue: initialEditor, openedRecent: opened, pending, savedEditor, continueAgain, editedTitle };
      await click('#note-back');
      await waitHome('科研工作台', '');
      await wait((id) => document.getElementById('st-continue')?.dataset.entryId === id, recentTarget.id);
      return report.observations.entryRoundTrip;
    });

    // ---------------------------------------------------------------------
    // 5. Freezer box switching, real sample info/detail, linked source entry.
    // ---------------------------------------------------------------------
    await phase('freezer-box-sample-detail-and-source-entry', async () => {
      const originalBox = model.boxes.find((box) => box.name === 'BX-01');
      const extraBox = model.boxes.find((box) => box.name === 'BX-02');
      const occupancy = (box) => model.samples.filter((sample) => sample.box_id === box.id).length;
      const selectBox = async (box, expectedPlaced) => {
        await page.selectOption('#studio-home .st-box-pick select', box.id);
        const expectedKey = expectedPlaced + ' / ' + (box.rows * box.columns) + ' 已用';
        await wait(({ id, expectedPlaced, expectedKey }) => {
          const select = document.querySelector('#studio-home .st-box-pick select');
          if (!select || select.value !== id) return false;
          const beads = document.querySelectorAll('#studio-home .st-bead[data-sample-id]').length;
          const key = document.querySelector('#studio-home .st-key small')?.textContent.trim();
          const info = document.querySelector('#studio-home .st-info')?.innerText || '';
          return beads === expectedPlaced && key === expectedKey && (expectedPlaced > 0 || info.includes('这个盒子还没有样本。'));
        }, { id: box.id, expectedPlaced, expectedKey });
        return { id: box.id, placed: await page.locator('#studio-home .st-bead[data-sample-id]').count(), usedKey: (await inner('#studio-home .st-key small')).trim(), info: (await inner('#studio-home .st-info')).trim() };
      };
      check('fixture provides 2 boxes: 26 placed in BX-01 and an empty BX-02', occupancy(originalBox) === 26 && occupancy(extraBox) === 0, { original: occupancy(originalBox), extra: occupancy(extraBox) });
      await waitHome('科研工作台', '');
      const boxOptions = await page.locator('#studio-home .st-box-pick select option').allInnerTexts();
      check('freezer picker exposes both real boxes', boxOptions.length === 2 && boxOptions.some((text) => text.includes('BX-01')) && boxOptions.some((text) => text.includes('BX-02')), boxOptions);
      let current = await page.locator('#studio-home .st-box-pick select').inputValue();
      const transitions = [];
      if (current === originalBox.id) {
        transitions.push(await selectBox(extraBox, 0));
        transitions.push(await selectBox(originalBox, 26));
      } else {
        transitions.push(await selectBox(originalBox, 26));
        transitions.push(await selectBox(extraBox, 0));
        transitions.push(await selectBox(originalBox, 26));
      }
      check('switching to BX-02 shows its real empty state', transitions.some((item) => item.id === extraBox.id && item.placed === 0 && item.usedKey === '0 / 64 已用' && item.info.includes('这个盒子还没有样本。')), transitions);
      check('switching back to BX-01 shows all 26 occupied real samples', transitions.some((item) => item.id === originalBox.id && item.placed === 26 && item.usedKey === '26 / 64 已用'), transitions);
      await shot(page, 'freezer-second-box-empty', { viewport: '1440x900', theme: 'light' });
      await selectBox(extraBox, 0);
      await shot(page, 'freezer-bx02-empty', { viewport: '1440x900', theme: 'light' });
      await selectBox(originalBox, 26);
      const normalBeads = await page.locator('#studio-home .st-bead[data-sample-id]').evaluateAll((buttons) => buttons.map((button) => ({ id: button.dataset.sampleId, aria: button.getAttribute('aria-label'), title: button.title })));
      check('BX-01 grid contains 26 real sample objects with slot/code labels', normalBeads.length === 26 && normalBeads.every((item) => /^[A-H][1-8] · S\d{3} /.test(item.aria || '')), normalBeads.slice(0, 3));
      const targetSample = model.samples.find((sample) => sample.box_id === originalBox.id && sample.code === 'S001' && (model.linkedEntryIdsBySample.get(sample.id) || []).length === 1);
      check('selected real sample S001 has exactly one linked original experiment', Boolean(targetSample));
      const sourceEntry = model.entriesById.get(model.linkedEntryIdsBySample.get(targetSample.id)[0]);
      const sampleBead = `#studio-home .st-bead[data-sample-id="${targetSample.id}"]`;
      await click(sampleBead);
      await wait(({ id, code }) => document.querySelector('#st-detail')?.dataset.sampleId === id && document.querySelector('#studio-home .st-info h3')?.textContent === code, { id: targetSample.id, code: targetSample.code });
      const info = {
        code: (await inner('#studio-home .st-info h3')).trim(),
        chip: (await inner('#studio-home .st-info .st-chip')).trim(),
        description: (await inner('#studio-home .st-info > p')).trim(),
        sourceText: (await inner('#studio-home .st-info .st-source')).trim(),
        sourceEntryId: await attr('#studio-home .st-info .st-source', 'data-entry-id'),
        detailSampleId: await attr('#st-detail', 'data-sample-id'),
        pressed: await page.locator('#studio-home .st-bead[aria-pressed="true"]').evaluateAll((buttons) => buttons.map((button) => button.dataset.sampleId)),
      };
      check('clicking a real bead selects that exact sample and shows its actual info/source ID', info.code === targetSample.code && info.chip === targetSample.kind && info.description.includes(targetSample.quantity + ' ' + targetSample.unit) && info.description.includes(targetSample.name) && info.sourceText === sourceEntry.title && info.sourceEntryId === sourceEntry.id && info.detailSampleId === targetSample.id && JSON.stringify(info.pressed) === JSON.stringify([targetSample.id]), { info, targetSample, sourceEntryTitle: sourceEntry.title });
      await shot(page, 'freezer-sample-selected-info', { viewport: '1440x900', theme: 'light' });
      await click('#st-detail');
      const expectedLocation = [originalBox.freezer, originalBox.rack, originalBox.name, targetSample.slot].join(' / ');
      await wait(({ title }) => document.documentElement.dataset.workspaceView === 'samples' && !document.getElementById('sample-detail').hidden && document.getElementById('sample-detail-title').textContent === title, { title: targetSample.code + ' · ' + targetSample.name });
      await sleep(180);
      const detail = {
        title: (await inner('#sample-detail-title')).trim(),
        summary: (await inner('#sample-detail-summary')).trim(),
        metadata: (await inner('#sample-metadata')).trim(),
        linkedIds: await page.locator('#sample-note-links button[data-entry-id]').evaluateAll((buttons) => buttons.map((button) => ({ id: button.dataset.entryId, text: button.textContent.trim() }))),
      };
      check('sample detail opens the real sample with location, quantity/unit/status and linked original experiment', detail.title === targetSample.code + ' · ' + targetSample.name && detail.metadata.includes(expectedLocation) && detail.summary.includes(targetSample.quantity + ' ' + targetSample.unit) && detail.summary.includes('使用中') && detail.linkedIds.some((item) => item.id === sourceEntry.id && item.text.includes(sourceEntry.title)), { detail, expectedLocation });
      await page.locator('#sample-detail').scrollIntoViewIfNeeded();
      await sleep(220);
      await shot(page, 'sample-page-detail', { viewport: '1440x900', theme: 'light' });
      await click('#nav-notebook');
      await waitHome('科研工作台', '');
      await wait(({ boxId, code, sampleId }) => document.querySelector('#studio-home .st-box-pick select')?.value === boxId && document.querySelector('#studio-home .st-info h3')?.textContent === code && document.getElementById('st-detail')?.dataset.sampleId === sampleId, { boxId: originalBox.id, code: targetSample.code, sampleId: targetSample.id });
      check('workbench returns with BX-01 and the selected real sample still shown', (await page.locator('#studio-home .st-box-pick select').inputValue()) === originalBox.id);
      await click('#studio-home .st-info .st-source');
      await waitEditor(sourceEntry.id, sourceEntry.title);
      const originalOpened = { id: await attr('#flow-select', 'data-entry-id'), title: await page.inputValue('#note-title'), savePhase: await attr('#note-save-state', 'data-phase'), saveText: (await inner('#note-save-state')).trim(), flowPhase: await attr('#flow-status', 'data-phase'), projectLabel: (await inner('#flow-project')).trim() };
      check('freezer source button opens the exact original experiment and readbacks its saved title', originalOpened.id === sourceEntry.id && originalOpened.title === sourceEntry.title && originalOpened.savePhase === 'saved' && originalOpened.saveText.includes('版本 1') && originalOpened.flowPhase === 'saved' && originalOpened.projectLabel === model.projectsById.get(sourceEntry.projects[0]).title, { originalOpened, sourceEntryId: sourceEntry.id });
      await shot(page, 'freezer-original-experiment', { viewport: '1440x900', theme: 'light' });
      report.observations.freezer = { boxOptions, transitions, info, detail, expectedLocation, originalOpened };
      return { transitions: transitions.length, sample: targetSample.code, sourceEntryId: sourceEntry.id };
    });

    // ---------------------------------------------------------------------
    // 6. Templates: dialog validation, no-project, with-project, personal copy.
    // ---------------------------------------------------------------------
    await phase('template-dialog-validation-creation-and-personal-copy', async () => {
      const initialCounts = readCounts(dbFile);
      check('before template workflows raw SQLite has 32 entries / 0 personal templates / 0 versions', initialCounts.entries === 32 && initialCounts.personalTemplates === 0 && initialCounts.templateVersions === 0, initialCounts);
      const today = localDate(0);
      const openTemplateDialog = async (templateId) => {
        await wait((id) => {
          const root = document.documentElement;
          const use = document.querySelector(`#templates-page [data-template-id="${id}"] .template-use`);
          return root.dataset.workspaceView === 'templates' && !document.getElementById('templates-page').hidden && use;
        }, templateId);
        const use = page.locator(`#templates-page [data-template-id="${templateId}"] .template-use`);
        await use.scrollIntoViewIfNeeded();
        await use.click();
        await wait(() => Boolean(document.getElementById('studio-new')?.open));
        return {
          heading: (await inner('#studio-new #st-new-heading')).trim(),
          description: (await inner('#studio-new #st-description')).trim(),
          defaultTitle: await page.inputValue('#st-title'),
          defaultDate: await page.inputValue('#st-date'),
          defaultProject: await page.inputValue('#st-project'),
          projectOptions: await page.locator('#st-project option').evaluateAll((options) => options.map((option) => ({ value: option.value, text: option.textContent }))),
          defaultCopyChecked: await page.isChecked('#st-copy'),
        };
      };
      const dialogGone = async () => {
        await wait(() => !document.getElementById('studio-new'));
        check('template dialog #studio-new is removed after closing', await page.locator('#studio-new').count() === 0 && await page.locator('dialog[open]').count() === 0);
      };

      // Open templates with a real sidebar click.
      await click('#nav-templates');
      await openTemplateDialog('builtin-elisa');
      const validationText = '模拟 · 校验保留的个人版';
      const validationProject = model.projects[1];
      await page.fill('#st-title', '   ');
      await page.fill('#st-date', today);
      await page.selectOption('#st-project', validationProject.id);
      await page.check('#st-copy');
      await page.fill('#st-copy-title', validationText);
      const validationBefore = readCounts(dbFile);
      await page.locator('#studio-new button[type="submit"]').click();
      await wait(() => document.querySelector('#st-errors')?.textContent === '请填写实验标题。');
      const validationForm = {
        error: (await inner('#st-errors')).trim(),
        open: await page.locator('#studio-new').evaluate((dialog) => dialog.open),
        title: await page.inputValue('#st-title'),
        date: await page.inputValue('#st-date'),
        project: await page.inputValue('#st-project'),
        copyChecked: await page.isChecked('#st-copy'),
        copyTitle: await page.inputValue('#st-copy-title'),
      };
      check('validation error is shown and every entered value is preserved', validationForm.error === '请填写实验标题。' && validationForm.open && validationForm.title === '   ' && validationForm.date === today && validationForm.project === validationProject.id && validationForm.copyChecked && validationForm.copyTitle === validationText, validationForm);
      const validationAfter = readCounts(dbFile);
      check('validation error and cancel create no entry or template', JSON.stringify(validationBefore) === JSON.stringify(validationAfter), { before: validationBefore, after: validationAfter });
      await shot(page, 'template-validation-error-retained', { viewport: '1440x900', theme: 'light' });
      await page.locator('#studio-new footer button.secondary').click();
      await dialogGone();
      check('cancel after validation error leaves raw counts unchanged', JSON.stringify(readCounts(dbFile)) === JSON.stringify(validationBefore));

      // No-project creation from builtin-elisa.
      await openTemplateDialog('builtin-elisa');
      const independentTitle = '模拟 · 无课题模板实验';
      const independentBefore = readCounts(dbFile);
      await page.fill('#st-title', independentTitle);
      await page.fill('#st-date', today);
      await page.selectOption('#st-project', '');
      await page.locator('#studio-new button[type="submit"]').click();
      await dialogGone();
      await wait((title) => {
        const root = document.documentElement, editor = document.getElementById('notebook-editor'), input = document.getElementById('note-title');
        return root.dataset.workspaceView === 'notebook' && editor && !editor.hidden && /^[a-f0-9]{32}$/.test(document.getElementById('flow-select')?.dataset.entryId || '') && input?.value === title && document.getElementById('note-save-state')?.dataset.phase === 'saved';
      }, independentTitle);
      const independentId = await attr('#flow-select', 'data-entry-id');
      const independentRecord = readEntryRecord(dbFile, independentId);
      const independentBinding = independentRecord.doc.data.template_binding;
      const independentProjectLinks = readProjectLinks(dbFile, independentId);
      const independentAfter = readCounts(dbFile);
      const independentUi = { id: independentId, title: await page.inputValue('#note-title'), heading: (await inner('#note-editor-heading')).trim(), savePhase: await attr('#note-save-state', 'data-phase'), saveText: (await inner('#note-save-state')).trim(), projectLabel: (await inner('#flow-project')).trim(), projectDataset: await attr('#flow-select', 'data-project-id'), bindingVisible: !(await page.locator('#note-template-binding').isHidden()), bindingText: (await inner('#note-template-binding')).trim() };
      check('no-project creation opens exact new entry with saved state and builtin-elisa v1 snapshot', /^[a-f0-9]{32}$/.test(independentId) && independentUi.title === independentTitle && independentUi.heading === independentTitle && independentUi.savePhase === 'saved' && independentUi.saveText.includes('版本 1') && independentUi.projectLabel === '独立实验' && independentUi.projectDataset === '' && independentUi.bindingVisible && independentUi.bindingText.includes('模板字段 · ELISA 实验记录') && independentUi.bindingText.includes('使用版本 1') && independentUi.bindingText.includes('创建时的模板快照'), independentUi);
      check('no-project raw entry has no project links and exact template binding/date/title', independentProjectLinks.length === 0 && independentRecord.doc.data.title === independentTitle && independentRecord.doc.data.date === today && independentBinding.id === 'builtin-elisa' && independentBinding.revision === 1 && independentBinding.source === 'library' && independentBinding.definition.title === 'ELISA 实验记录', { independentProjectLinks, binding: independentBinding, data: independentRecord.doc.data });
      equalCheck('no-project creation changes only entries (+1), no templates', independentAfter, { ...independentBefore, entries: independentBefore.entries + 1 });
      await shot(page, 'template-created-no-project', { viewport: '1440x900', theme: 'light' });
      templateResults.independent = { id: independentId, title: independentTitle, templateRef: { id: independentBinding.id, revision: independentBinding.revision }, projectLinks: independentProjectLinks, ui: independentUi };

      // With-project creation from builtin-od.
      await click('#nav-templates');
      const odDialog = await openTemplateDialog('builtin-od');
      const withProjectTitle = '模拟 · 带课题模板实验';
      const targetProject = model.projects[0];
      const withProjectBefore = readCounts(dbFile);
      await page.fill('#st-title', withProjectTitle);
      await page.fill('#st-date', today);
      await page.selectOption('#st-project', targetProject.id);
      check('with-project dialog leaves personal-copy unchecked by default', !(await page.isChecked('#st-copy')));
      await page.locator('#studio-new button[type="submit"]').click();
      await dialogGone();
      await wait(({ title, projectId }) => {
        const root = document.documentElement, editor = document.getElementById('notebook-editor');
        const select = document.getElementById('flow-select');
        return root.dataset.workspaceView === 'notebook' && editor && !editor.hidden && select?.dataset.projectId === projectId && select?.dataset.entryId && document.getElementById('note-title')?.value === title && document.getElementById('note-save-state')?.dataset.phase === 'saved';
      }, { title: withProjectTitle, projectId: targetProject.id });
      const withId = await attr('#flow-select', 'data-entry-id');
      const withRecord = readEntryRecord(dbFile, withId);
      const withBinding = withRecord.doc.data.template_binding;
      const withLinks = readProjectLinks(dbFile, withId);
      const withAfter = readCounts(dbFile);
      const withUi = { id: withId, title: await page.inputValue('#note-title'), savePhase: await attr('#note-save-state', 'data-phase'), saveText: (await inner('#note-save-state')).trim(), projectLabel: (await inner('#flow-project')).trim(), projectDataset: await attr('#flow-select', 'data-project-id'), entryCaption: (await inner('#flow-entry')).trim(), bindingText: (await inner('#note-template-binding')).trim() };
      check('with-project creation opens exact new entry with project label/caption and saved state', /^[a-f0-9]{32}$/.test(withId) && withId !== independentId && withUi.title === withProjectTitle && withUi.savePhase === 'saved' && withUi.saveText.includes('版本 1') && withUi.projectLabel === targetProject.title && withUi.projectDataset === targetProject.id && withUi.entryCaption === withProjectTitle + ' · ' + withId.slice(0, 8) && withUi.bindingText.includes('模板字段 · 常规读数记录') && withUi.bindingText.includes('使用版本 1'), withUi);
      check('with-project raw entry links the exact project and binds builtin-od v1', JSON.stringify(withLinks) === JSON.stringify([targetProject.id]) && withRecord.doc.data.title === withProjectTitle && withRecord.doc.data.date === today && withBinding.id === 'builtin-od' && withBinding.revision === 1 && withBinding.source === 'library' && withBinding.definition.title === '常规读数记录', { withLinks, withBinding, data: withRecord.doc.data });
      equalCheck('with-project creation changes only entries (+1), no templates', withAfter, { ...withProjectBefore, entries: withProjectBefore.entries + 1 });
      await shot(page, 'template-created-with-project', { viewport: '1440x900', theme: 'light' });
      templateResults.withProject = { id: withId, title: withProjectTitle, projectId: targetProject.id, templateRef: { id: withBinding.id, revision: withBinding.revision }, dialogDescription: odDialog.description, ui: withUi };

      // Create another entry while saving a personal template copy.
      await click('#nav-templates');
      const qpcrDialog = await openTemplateDialog('builtin-qpcr');
      const copyTitle = '模拟 · 个人化 qPCR 模板';
      const copyEntryTitle = '模拟 · 另存个人模板实验';
      const copyProject = model.projects[2];
      const copyBefore = readCounts(dbFile);
      await page.fill('#st-title', copyEntryTitle);
      await page.fill('#st-date', today);
      await page.selectOption('#st-project', copyProject.id);
      await page.check('#st-copy');
      await wait(() => !document.getElementById('st-copy-label').hidden && document.getElementById('st-copy-title').required);
      await page.fill('#st-copy-title', copyTitle);
      await page.locator('#studio-new button[type="submit"]').click();
      await dialogGone();
      await wait(({ title, projectId }) => {
        const root = document.documentElement, editor = document.getElementById('notebook-editor'), select = document.getElementById('flow-select');
        return root.dataset.workspaceView === 'notebook' && editor && !editor.hidden && select?.dataset.projectId === projectId && select?.dataset.entryId && document.getElementById('note-title')?.value === title && document.getElementById('note-save-state')?.dataset.phase === 'saved';
      }, { title: copyEntryTitle, projectId: copyProject.id });
      const copyId = await attr('#flow-select', 'data-entry-id');
      const copyRecord = readEntryRecord(dbFile, copyId);
      const copyBinding = copyRecord.doc.data.template_binding;
      const copyLinks = readProjectLinks(dbFile, copyId);
      const bundle = readTemplateBundle(dbFile, copyBinding.id);
      const copyAfter = readCounts(dbFile);
      const copyUi = { id: copyId, title: await page.inputValue('#note-title'), savePhase: await attr('#note-save-state', 'data-phase'), saveText: (await inner('#note-save-state')).trim(), projectLabel: (await inner('#flow-project')).trim(), projectDataset: await attr('#flow-select', 'data-project-id'), bindingVisible: !(await page.locator('#note-template-binding').isHidden()), bindingText: (await inner('#note-template-binding')).trim() };
      check('personal-copy creation opens exact new entry with saved state and copied-template snapshot label', /^[a-f0-9]{32}$/.test(copyId) && copyId !== independentId && copyId !== withId && copyUi.title === copyEntryTitle && copyUi.savePhase === 'saved' && copyUi.saveText.includes('版本 1') && copyUi.projectLabel === copyProject.title && copyUi.projectDataset === copyProject.id && copyUi.bindingVisible && copyUi.bindingText.includes('模板字段 · ' + copyTitle) && copyUi.bindingText.includes('使用版本 1') && copyUi.bindingText.includes('创建时的模板快照'), copyUi);
      check('new personal template row is revision 1 active under same owner', /^[a-f0-9]{32}$/.test(copyBinding.id) && copyBinding.id !== 'builtin-qpcr' && bundle.row && bundle.row.revision === 1 && bundle.row.archived === 0 && bundle.row.owner === copyRecord.owner, bundle.row || { binding: copyBinding });
      check('new personal template version stores the exact copied definition/hash used by the entry', bundle.versions.length === 1 && bundle.versions[0].revision === 1 && bundle.versions[0].definition.title === copyTitle && JSON.stringify(bundle.versions[0].definition) === JSON.stringify(copyBinding.definition) && bundle.versions[0].sha256 === copyBinding.sha256 && copyBinding.source === 'library' && copyBinding.revision === 1, { version: bundle.versions[0], binding: copyBinding });
      check('personal-copy entry links exact project and stores the copied title/date', JSON.stringify(copyLinks) === JSON.stringify([copyProject.id]) && copyRecord.doc.data.title === copyEntryTitle && copyRecord.doc.data.date === today, { copyLinks, data: copyRecord.doc.data });
      equalCheck('personal-copy creation changes entries +1, personal templates +1, template versions +1', copyAfter, { ...copyBefore, entries: copyBefore.entries + 1, personalTemplates: copyBefore.personalTemplates + 1, templateVersions: copyBefore.templateVersions + 1 });
      await shot(page, 'template-created-with-personal-copy', { viewport: '1440x900', theme: 'light' });

      // Return to the real template page and verify the new catalog entry.
      await click('#nav-templates');
      await wait(({ templateId, title }) => {
        const root = document.documentElement;
        const card = document.querySelector(`#templates-page [data-template-id="${templateId}"]`);
        return root.dataset.workspaceView === 'templates' && !document.getElementById('templates-page').hidden && card && card.querySelector('h2')?.textContent === title;
      }, { templateId: copyBinding.id, title: copyTitle });
      const personalCard = await page.locator(`#templates-page [data-template-id="${copyBinding.id}"]`).innerText();
      const personalCardTitle = (await inner(`#templates-page [data-template-id="${copyBinding.id}"] h2`)).trim();
      const builtinStillThere = await page.locator('#templates-page [data-template-id="builtin-qpcr"]').count();
      check('personal template card appears in catalog with personal/v1 metadata while builtin remains', personalCardTitle === copyTitle && personalCard.includes('个人模板') && personalCard.includes('v1') && builtinStillThere === 1, { personalCard, builtinStillThere });
      await page.locator(`#templates-page [data-template-id="${copyBinding.id}"]`).scrollIntoViewIfNeeded();
      await sleep(200);
      await shot(page, 'templates-personal-card', { viewport: '1440x900', theme: 'light' });
      check('all template dialogs are gone after final close/navigation', await page.locator('#studio-new').count() === 0 && await page.locator('dialog[open]').count() === 0);
      templateResults.personalCopy = { id: copyId, title: copyEntryTitle, projectId: copyProject.id, templateId: copyBinding.id, templateTitle: copyTitle, templateRevision: copyBinding.revision, templateSha256: copyBinding.sha256, builtinSource: qpcrDialog.description, personalCard, ui: copyUi };
      report.observations.templates = { ...templateResults, validation: validationForm };
      return { independent: independentId, withProject: withId, personalCopy: copyId, personalTemplate: copyBinding.id };
    });

    // ---------------------------------------------------------------------
    // 7. Console / API / external network clean before close.
    // ---------------------------------------------------------------------
    await phase('console-api-external-network-clean', async () => {
      const net = snapshotNetwork();
      report.metrics.network = { ...net, checkedAt: 'before-close' };
      check('console and page errors are zero', net.consoleErrors.length === 0, net.consoleErrors);
      check('external http/ws requests are zero', net.externalRequests.length === 0, net.externalRequests);
      check('API responses were observed and API error responses are zero', net.apiResponses.length > 0 && net.apiErrors.length === 0 && net.badResponses.length === 0, { apiResponses: net.apiResponses.length, apiErrors: net.apiErrors, badResponses: net.badResponses });
      check('failed requests are zero', net.requestFailures.length === 0, net.requestFailures);
      return { apiResponses: net.apiResponses.length, consoleErrors: 0, externalRequests: 0, apiErrors: 0 };
    });
  } catch (error) {
    fatal = error;
    report.failure = { phase: currentPhase, check: error.checkName || null, message: error.message, stack: String(error.stack || '').split('\n').slice(0, 10).join('\n'), detail: error.detail ?? null };
    report.failures.push(report.failure);
    if (page && !page.isClosed()) {
      try {
        await page.screenshot({ path: path.join(evidenceDir, 'failure.png'), scale: 'css' }).catch(() => {});
        if (fs.existsSync(path.join(evidenceDir, 'failure.png'))) report.screenshots.push({ name: 'failure', file: 'failure.png', ...pngDimensions(path.join(evidenceDir, 'failure.png')) });
      } catch {}
    }
    saveReport();
    console.error('[workbench] FAILED in ' + currentPhase + ': ' + error.message);
  } finally {
    if (app) {
      try {
        closeResult = await app.close();
      } catch (error) {
        report.failures.push({ phase: 'close', message: String(error.message || error) });
      }
      await sleep(250);
      const finalNet = snapshotNetwork();
      const netClean = finalNet.consoleErrors.length === 0 && finalNet.externalRequests.length === 0 && finalNet.apiErrors.length === 0 && finalNet.badResponses.length === 0 && finalNet.requestFailures.length === 0;
      report.metrics.network = { ...finalNet, checkedAt: 'after-close', clean: netClean };
      report.metrics.close = { clean: closeResult === true, exitCode: app.cmd.exitCode, signalCode: app.cmd.signalCode };
      if (closeResult !== true || app.cmd.exitCode !== 0) report.failures.push({ phase: 'close', message: 'Spawned Electron did not exit cleanly', exitCode: app.cmd.exitCode, closeResult });
      if (!netClean) report.failures.push({ phase: 'network-after-close', message: 'Console/API/external/request errors were not all zero after close', metrics: { consoleErrors: finalNet.consoleErrors, externalRequests: finalNet.externalRequests, apiErrors: finalNet.apiErrors, badResponses: finalNet.badResponses, requestFailures: finalNet.requestFailures } });
    }
  }

  // -----------------------------------------------------------------------
  // 8. Reopen SQLite after window closed and verify persisted delivery state.
  // -----------------------------------------------------------------------
  if (!fatal && app && model) {
    try {
      await phase('final-sqlite-readback-after-window-closed', async () => {
        const quick = sqliteQuickCheck(dbFile);
        check('SQLite quick_check is ok after clean close', quick === 'ok', { quick });
        const finalModel = readModel(dbFile);
        const counts = readCounts(dbFile);
        const originalIds = new Set(model.entries.map((entry) => entry.id));
        check('raw final totals are 35 entries / 3 projects / 26 samples / 2 boxes / 1 personal template / 1 version', finalModel.entries.length === 35 && finalModel.projects.length === 3 && finalModel.samples.length === 26 && finalModel.boxes.length === 2 && counts.personalTemplates === 1 && counts.templateVersions === 1 && counts.projects === 3 && counts.samples === 26, counts);
        check('no original entry disappeared and exactly 3 template-created entries were added', [...originalIds].every((id) => finalModel.entriesById.has(id)) && finalModel.entries.filter((entry) => !originalIds.has(entry.id)).length === 3, { original: originalIds.size, total: finalModel.entries.length });
        const projectIdentity = (rows) => rows.map((project) => [project.id, project.title]).sort((a, b) => a[0].localeCompare(b[0]));
        equalCheck('no project was created, deleted or replaced during template validation/creation', projectIdentity(finalModel.projects), projectIdentity(model.projects));
        const editedRecord = readEntryRecord(dbFile, edited.entryId);
        check('title edit survives reopening: exact ID, new title, revision 2', editedRecord?.revision === 2 && editedRecord.doc.data.title === edited.title, { id: edited.entryId, revision: editedRecord?.revision, title: editedRecord?.doc.data.title, expectedTitle: edited.title });
        const created = [templateResults.independent, templateResults.withProject, templateResults.personalCopy];
        for (const createdItem of created) {
          const record = readEntryRecord(dbFile, createdItem.id);
          check('persisted template entry exists with exact title/revision and no duplicate title', record && record.revision === 1 && record.doc.data.title === createdItem.title && finalModel.entries.filter((entry) => entry.title === createdItem.title).length === 1, { id: createdItem.id, recordTitle: record?.doc.data.title, revision: record?.revision });
        }
        const personal = templateResults.personalCopy;
        const bundle = readTemplateBundle(dbFile, personal.templateId);
        const personalRecord = readEntryRecord(dbFile, personal.id);
        const binding = personalRecord.doc.data.template_binding;
        check('personal template row, version digest and entry binding still agree after reopen', bundle.row?.revision === 1 && bundle.row?.archived === 0 && bundle.versions.length === 1 && bundle.versions[0].sha256 === binding.sha256 && bundle.versions[0].sha256 === personal.templateSha256 && bundle.versions[0].definition.title === personal.templateTitle && JSON.stringify(bundle.versions[0].definition) === JSON.stringify(binding.definition) && binding.id === personal.templateId && JSON.stringify(readProjectLinks(dbFile, personal.id)) === JSON.stringify([personal.projectId]), { row: bundle.row, versionCount: bundle.versions.length, bindingId: binding.id });
        check('independent and project template entries retain their exact links/bindings', JSON.stringify(readProjectLinks(dbFile, templateResults.independent.id)) === JSON.stringify([]) && readEntryRecord(dbFile, templateResults.independent.id).doc.data.template_binding.id === 'builtin-elisa' && JSON.stringify(readProjectLinks(dbFile, templateResults.withProject.id)) === JSON.stringify([templateResults.withProject.projectId]) && readEntryRecord(dbFile, templateResults.withProject.id).doc.data.template_binding.id === 'builtin-od');
        report.observations.finalPersistence = { quickCheck: quick, counts, editedId: edited.entryId, editedRevision: editedRecord.revision, editedTitle: editedRecord.doc.data.title, personalTemplateId: personal.templateId, personalTemplateSha256: bundle.versions[0].sha256, templateEntryIds: created.map((item) => item.id) };
        return report.observations.finalPersistence;
      });
    } catch (error) {
      if (!fatal) {
        fatal = error;
        report.failure = { phase: currentPhase, check: error.checkName || null, message: error.message, stack: String(error.stack || '').split('\n').slice(0, 10).join('\n'), detail: error.detail ?? null };
        report.failures.push(report.failure);
      }
    }
  }

  const network = report.metrics.network;
  const networkClean = Boolean(network && network.clean);
  const phasesOk = report.phases.length > 0 && report.phases.every((item) => item.ok);
  const checksOk = report.checks.every((item) => item.ok);
  report.ok = Boolean(!fatal && report.failures.length === 0 && phasesOk && checksOk && networkClean && closeResult === true);
  report.finishedAt = new Date().toISOString();

  if (report.ok) {
    let removed = false;
    for (let attempt = 0; attempt < 4 && !removed; attempt++) {
      try {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
        removed = !fs.existsSync(tmpRoot);
      } catch {
        await sleep(200);
      }
    }
    report.metrics.temporary = { workDir: tmpRoot, removed, retained: !removed };
  } else {
    report.metrics.temporary = { workDir: tmpRoot, removed: false, retained: true, reason: 'failed run retained for diagnosis' };
  }
  saveReport();
  console.log('[workbench] ' + (report.ok ? 'PASS' : 'FAIL') + ' checks=' + report.checks.filter((item) => item.ok).length + '/' + report.checks.length + ' phases=' + report.phases.filter((item) => item.ok).length + '/' + report.phases.length);
  console.log('[workbench] report: ' + reportFile);
  if (!report.ok) {
    console.error(JSON.stringify(report.failures, null, 2));
    process.exitCode = 1;
  }
}

main().catch((error) => {
  report.failures.push({ phase: 'uncaught', message: String(error.message || error), stack: String(error.stack || '').split('\n').slice(0, 10).join('\n') });
  report.finishedAt = new Date().toISOString();
  report.metrics.temporary = { workDir: tmpRoot, removed: false, retained: true, reason: 'uncaught failure' };
  saveReport();
  console.error(error);
  console.error('[workbench] report: ' + reportFile);
  process.exitCode = 1;
});
