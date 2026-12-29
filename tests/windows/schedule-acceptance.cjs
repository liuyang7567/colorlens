'use strict';
// W09 / P07. Set NODE_PATH to the offline Playwright runtime, then choose
// CL_FLOW_DEV=1 or an isolated P4 executable. CL_SCHEDULE_OUT is a parent only.
// Every launch is owned by window.cjs. All mutations go through real UI controls.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {promisify} = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const {start, root, exe, sleep} = require('./window.cjs');
const sizes = [[1280,760], [1440,900], [2560,1318], [1024,680]];
const dev = process.env.CL_FLOW_DEV === '1';

function runDirectory() {
  const dirs = ['evidence', 'scratch'].map(s => path.resolve(root, '..', s, 'p4-check'));
  const parent = path.resolve(process.env.CL_SCHEDULE_OUT || dirs[0]);
  const allowed = dirs.find(dir => parent === dir || parent.startsWith(dir + path.sep));
  assert(allowed, 'CL_SCHEDULE_OUT must be inside Flow-P2/{evidence,scratch}/p4-check');
  // A junction in an existing prefix must not redirect mkdir or a profile.
  let here = path.resolve(root, '..');
  for (const component of path.relative(here, parent).split(path.sep)) {
    here = path.join(here, component);
    if (!fs.existsSync(here)) fs.mkdirSync(here);
    assert(fs.lstatSync(here).isDirectory(), 'Refusing redirected evidence path');
    assert.equal(fs.realpathSync.native(here), here, 'Refusing redirected evidence path');
  }
  const out = fs.mkdtempSync(path.join(parent, 'w09-schedule-'));
  process.env.TMP = process.env.TEMP = path.join(out, 'temp');
  fs.mkdirSync(process.env.TEMP);
  return out;
}

// Browser.getWindowForTarget isn't exposed by Electron. Move only our child
// window and compensate for actual DPI, caption, borders and Electron menu.
// No viewport emulation, zoom or system display changes.
async function resize(app, out, width, height) {
  const measure = () => app.p.evaluate(() => ({
    width:innerWidth, height:innerHeight, outerWidth, outerHeight, dpr:devicePixelRatio,
    screen:[screen.width, screen.height], scale:visualViewport.scale
  }));
  const history = [];
  for (let i = 0; i < 4; i++) {
    const before = await measure();
    assert.equal(app.cmd.exitCode, null);
    const dx = Math.round((width - before.width) * before.dpr);
    const dy = Math.round((height - before.height) * before.dpr);
    const {stdout} = await execFile(process.env.CL_PWSH || 'powershell.exe',
      ['-NoProfile','-NonInteractive','-Command', nativeResize], {
        cwd:out, windowsHide:true, timeout:16000, env:{
          ...process.env, CL_CHILD_PID:String(app.cmd.pid), CL_DX:String(dx), CL_DY:String(dy)
        }
      });
    const native = JSON.parse(stdout.trim());
    assert.equal(native.pid, app.cmd.pid);
    await sleep(220);
    const after = await measure();
    history.push({native, after});
    if (after.width === width && after.height === height) {
      assert.equal(after.scale, 1);
      assert.equal(Math.round(after.dpr * 96), native.dpi);
      assert(native.w >= width * after.dpr - 1 && native.h >= height * after.dpr - 1);
      return {requested:[width,height], ...after, native};
    }
  }
  throw Error('Native client size ' + width + 'x' + height + ' not reached: ' + JSON.stringify(history));
}

const nativeResize = String.raw`
[Console]::OutputEncoding=[Text.UTF8Encoding]::new()
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class W09Window {
 [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left, top, right, bottom; }
 // The Electron tooltip can be the process's most recent window. Only resize
 // the largest visible top-level client owned by the child we just started.
 private delegate bool Enumerate(IntPtr h, IntPtr p);
 [DllImport("user32.dll")] private static extern bool EnumWindows(Enumerate visit, IntPtr p);
 [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr h, uint relation);
 public static IntPtr Client(uint pid) {
  IntPtr target=IntPtr.Zero;
  long area=0;
  EnumWindows((h,p)=>{
    uint owner; GetWindowThreadProcessId(h,out owner);
    if(owner!=pid || !IsWindowVisible(h) || GetWindow(h,4)!=IntPtr.Zero) return true;
    Rect r; if(!GetWindowRect(h,out r)) return true;
    long a=(long)(r.right-r.left)*(r.bottom-r.top);
    if(a>area && (a>250000 || IsIconic(h))) { area=a; target=h; }
    return true;
  },IntPtr.Zero);
  return target;
 }
 [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr v);
 [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
 [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr z, int x, int y, int w, int t, uint flags);
}
"@
$null=[W09Window]::SetThreadDpiAwarenessContext([IntPtr](-4))
$child=Get-Process -Id ([int]$env:CL_CHILD_PID)
$h=[W09Window]::Client($child.Id)
[uint32]$owner=0
$null=[W09Window]::GetWindowThreadProcessId($h,[ref]$owner)
if (!$h -or $owner -ne $child.Id) {throw 'No owned Electron window'}
if ([W09Window]::IsIconic($h) -or [W09Window]::IsZoomed($h)) {
  $null=[W09Window]::ShowWindow($h,4)
  Start-Sleep -Milliseconds 180
}
$r=New-Object W09Window+Rect
if (![W09Window]::GetWindowRect($h,[ref]$r)) {throw 'No window rectangle'}
$w=$r.right-$r.left+[int]$env:CL_DX
$t=$r.bottom-$r.top+[int]$env:CL_DY
if (![W09Window]::SetWindowPos($h,[IntPtr]::Zero,0,0,$w,$t,0x14)) {throw 'Resize failed'}
if (![W09Window]::GetWindowRect($h,[ref]$r)) {throw 'Unable to verify native window'}
@{pid=$owner;w=$r.right-$r.left;h=$r.bottom-$r.top;dpi=[W09Window]::GetDpiForWindow($h)} | ConvertTo-Json -Compress
`;

const codes = ['CM-05','IM-04','LC-01','MR-03','QP-02'];
const grid = '#equipment-schedule-grid';
const card = '#equipment-list [data-device-id]';
const saveButton = '#equipment-book-save';
const purpose = '#equipment-book-purpose';
const entry = '#equipment-book-entry';
const hint = '#equipment-book-hint';
const slot = value => grid + ' button[data-slot="' + value + '"]';
const pad = n => String(n).padStart(2, '0');
function localDay(date, offset = 0) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
}

// Independent of the renderer and its API. Never open or create a writable DB.
function ledger(profile) {
  const lab = path.join(profile, 'Lab');
  const db = path.join(lab, 'workspace.sqlite');
  const marker = path.join(lab, '.colorlens-flow-demo');
  for (const file of [profile, lab, marker, db]) assert.equal(fs.realpathSync.native(file), file);
  assert.equal(fs.readFileSync(marker, 'utf8'), 'ColorLens Flow P4 · simulated workspace v1');
  const sql = new DatabaseSync(db, {readOnly:true, timeout:2500});
  try {
    assert.equal(sql.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    assert.equal(sql.prepare('PRAGMA foreign_key_check').get(), undefined);
    const all = query => sql.prepare(query).all().map(row => ({...row}));
    const devices = all('SELECT id, code, status, revision FROM equipment_devices ORDER BY code');
    assert.deepEqual(devices.map(d => d.code), codes);
    const bookings = all('SELECT b.id, d.code, b.starts_at, b.ends_at, b.purpose, b.status, b.revision, ' +
      'b.actual_start, b.actual_end, l.entry_id, l.entry_revision FROM equipment_bookings b ' +
      'JOIN equipment_devices d ON d.id=b.device_id LEFT JOIN booking_entry_links l ON l.booking_id=b.id ORDER BY b.id');
    const events = all("SELECT d.code, e.revision, e.kind, e.reason, json_extract(e.data,'$.booking.id') AS booking " +
      'FROM equipment_events e JOIN equipment_devices d ON d.id=e.device_id ORDER BY d.code, e.revision');
    return {devices, bookings, events};
  } finally { sql.close(); }
}

// Only the named mutations may change the fixture. The expected times come
// from local user inputs, never from the renderer or a response to a save.
function verifyChanges(before, after, bookings, changes) {
  const devices = before.devices.map(device => ({...device}));
  const events = before.events.slice();
  for (const change of changes) {
    const device = devices.find(d => d.code === change.code);
    if (['maintenance','available'].includes(change.kind)) device.status = change.kind;
    events.push({...change, revision:++device.revision});
  }
  events.sort((a,b) => a.code.localeCompare(b.code) || a.revision - b.revision);
  assert.deepEqual(after.devices, devices, 'Unexpected device revision or state');
  assert.deepEqual(after.events, events, 'Unexpected history, reason or booking ID');
  const expected = bookings.map(b => ({
    id:b.id, code:'MR-03', starts_at:Date.parse(b.from), ends_at:Date.parse(b.to),
    purpose:b.purpose, status:b.status, revision:b.status === 'cancelled' ? 2 : 1,
    actual_start:null, actual_end:null, entry_id:b.link?.id ?? null, entry_revision:b.link?.revision ?? null
  }));
  const rows = before.bookings.concat(expected).sort((a,b) => a.id.localeCompare(b.id));
  assert.deepEqual(after.bookings, rows, 'Unexpected booking, time, link or state');
}

// Calendar order, local midnight and half-open overlap are checked separately
// from equipment-schedule.mjs. Call this with the default 30-minute duration.
async function checkWeek(p, days, index, state, code = 'MR-03') {
  const dates = days.slice(index * 7, index * 7 + 7);
  assert.equal(await p.getAttribute('#equipment-schedule', 'data-week-index'), String(index));
  assert.equal(await p.getAttribute('#equipment-schedule-week-' + index, 'aria-pressed'), 'true');
  const cells = await p.locator(grid).evaluate(table => ({
    header:[...table.querySelectorAll('thead th[data-date]')].map(th => th.dataset.date),
    slots:[...table.querySelectorAll('tbody button')].map(b => [b.dataset.slot, b.dataset.state, b.disabled, b.getAttribute('aria-label')])
  }));
  assert.deepEqual(cells.header, dates);
  assert.equal(cells.slots.length, 7 * 48);
  const spans = state.bookings.filter(b => b.code === code && b.status === 'confirmed');
  const locked = state.devices.find(d => d.code === code).status === 'maintenance';
  const counts = {};
  cells.slots.forEach(([value, status, disabled, label], i) => {
    const row = Math.floor(i / 7);
    const time = pad(Math.floor(row / 2)) + (row % 2 ? ':30' : ':00');
    assert.equal(value, dates[i % 7] + 'T' + time);
    assert(label?.includes(time) && label.includes(dates[i % 7]), 'Missing slot label ' + value);
    const t = Date.parse(value);
    const busy = spans.some(b => b.starts_at < t + 1800000 && b.ends_at > t);
    const invalid = new Date(t).getHours() !== Math.floor(row / 2);
    const expected = locked ? 'maintenance' : invalid ? 'invalid' : busy ? 'mine' : t < Date.now() ? 'past' : 'free';
    // A tick can be pending for the slot that just started.
    if (!(expected === 'past' && status === 'free' && Date.now() - t < 31000))
      assert.equal(status, expected, code + ' ' + value);
    assert.equal(disabled, status !== 'free', 'Incorrect availability ' + value);
    counts[status] = (counts[status] || 0) + 1;
  });
  return counts;
}

// Collect all layout problems before failing so one small size can't hide
// failures at the other sizes. Scrolling inside the calendar is legitimate.
async function inspectLayout(p, view, theme) {
  return p.evaluate(({view, theme, card}) => {
    const root = document.documentElement;
    const issues = [];
    const boxes = {};
    const rect = el => el.getBoundingClientRect();
    const visible = el => el && rect(el).width > 0 && rect(el).height > 0;
    function measure(el, name) {
      if (!visible(el)) { issues.push(name + ' not visible'); return; }
      const r = rect(el);
      boxes[name] = [r.left, r.top, r.width, r.height].map(Math.round);
      if (r.left < -1 || r.right > root.clientWidth + 1) issues.push(name + ' outside window');
      if (el.scrollWidth > el.clientWidth + 2) issues.push(name + ' overflow ' + (el.scrollWidth - el.clientWidth));
    }
    function separate(nodes) {
      nodes.forEach((a,i) => {
        for (const b of nodes.slice(i+1)) {
          const u = rect(a), v = rect(b);
          if (Math.min(u.right,v.right) - Math.max(u.left,v.left) > 1 &&
              Math.min(u.bottom,v.bottom) - Math.max(u.top,v.top) > 1)
            issues.push('Overlap: ' + (a.dataset.deviceId || a.className) + ' / ' + (b.dataset.deviceId || b.className));
        }
      });
    }
    const selectors = ['html', '#main-workspace', '#equipment-page', ...(view === 'catalog'
      ? ['#equipment-list', '#equipment-find']
      : ['#equipment-detail', '#equipment-schedule', '.eq-week', '.eq-confirm',
         '#equipment-schedule-scroll', '#equipment-book-duration', '#equipment-book-save'])];
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      if (selector === '#equipment-schedule-scroll') {
        if (!visible(el)) issues.push('Calendar is hidden');
        else if (el.scrollWidth > el.clientWidth + 2 && !/auto|scroll/.test(getComputedStyle(el).overflowX))
          issues.push('Calendar columns clipped');
      } else measure(el, selector);
    }
    if (view === 'catalog') {
      const cards = [...document.querySelectorAll(card)];
      if (cards.length !== 5) issues.push('Expected five cards');
      cards.forEach((el,i) => {
        measure(el, 'card-' + i);
        measure(el.querySelector('button'), 'action-' + i);
      });
      separate(cards);
    } else {
      separate([...document.querySelectorAll('#equipment-schedule > .eq-week, #equipment-schedule > .eq-confirm')]);
      const presets = [...document.querySelectorAll('#equipment-book-duration button')];
      presets.forEach(el => measure(el, 'minutes-' + el.dataset.duration));
      separate(presets);
      const cells = [...document.querySelectorAll('#equipment-schedule-grid tbody tr:first-child button')];
      if (cells.length !== 7 || cells.some(el => !visible(el))) issues.push('Not all days rendered');
      separate(cells);
      const tint = state => {
        const el = document.querySelector('#equipment-schedule-grid button[data-state="'+state+'"]:not([aria-pressed=true])');
        return el ? getComputedStyle(el).background : null;
      };
      const free = tint('free');
      for (const state of ['mine','past','maintenance','busy']) {
        if (free && tint(state) === free) issues.push('Indistinguishable calendar state: ' + state);
      }
      if (!visible(document.querySelector('.eq-miniature svg')) && innerWidth > 1230) issues.push('Missing instrument illustration');
    }
    const frame = getComputedStyle(document.querySelector('.topbar'));
    const title = getComputedStyle(document.querySelector(view === 'catalog' ? '#equipment-title' : '#equipment-detail-title'));
    if (root.dataset.workbenchTheme !== theme) issues.push('Theme mismatch');
    if (root.dataset.opaque === 'true' && frame.backdropFilter !== 'none') issues.push('Opaque frame still blurred');
    return {view, theme, width:innerWidth, height:innerHeight, nav:root.dataset.workbenchNav,
      motion:root.dataset.motion, opaque:root.dataset.opaque, frame:frame.backgroundColor, title:title.color,
      overflow:root.scrollWidth - root.clientWidth, boxes, issues};
  }, {view, theme, card});
}

async function layoutMatrix(app, run, view) {
  const {p} = app;
  for (const [width,height] of sizes) {
    const native = await resize(app, run.out, width, height);
    for (const theme of ['light','dark']) {
      if (await p.getAttribute('html','data-workbench-theme') !== theme) await p.click('#flow-theme');
      await p.locator('html[data-workbench-theme="' + theme + '"]').waitFor();
      await p.evaluate(() => window.scrollTo({top:0, behavior:'instant'}));
      await sleep(300);
      const result = await inspectLayout(p, view, theme);
      result.native = native;
      result.image = await run.shot(view + '-' + width + 'x' + height + '-' + theme);
      run.report.layout.push(result);
      run.save();
    }
    const [light, dark] = run.report.layout.slice(-2);
    if (light.frame === dark.frame && light.title === dark.title) dark.issues.push('Theme colors unchanged');
  }
  await resize(app, run.out, 1440, 900);
}

const idle = p => p.locator('#equipment-page:not([inert])').waitFor();
const week = (p, i) => p.locator('#equipment-schedule-week-' + i).click();
const duration = (p, n) => p.locator('#equipment-book-duration [data-duration="' + n + '"]').click();
const rowFor = (p, b) => p.locator('#equipment-bookings [data-booking-id="' + b.id + '"]');

async function pick(p, selector, value) {
  // Flow may replace a native select with a visible searchable popover.
  const field = p.locator(selector);
  if (await field.inputValue() === value) return;
  if (await field.getAttribute('data-spectral-source') !== null) {
    const label = await field.evaluate((el,v) => [...el.options].find(opt => opt.value === v)?.label, value);
    assert(label, selector + ' missing ' + value);
    await p.locator(selector + ' + .spectral-select-mount .spectral-select-trigger').click();
    await p.locator('.spectral-select-option:visible').filter({hasText:label}).click();
    await p.locator('.spectral-select-popover:visible').waitFor({state:'hidden'});
  } else await field.selectOption(value);
  assert.equal(await field.inputValue(), value);
}

async function catalog(p, run) {
  await p.locator('#nav-equipment').click();
  await p.locator('html[data-workspace-view=equipment]').waitFor();
  await p.locator(card).nth(4).waitFor();
  await idle(p);
  assert.equal(await p.inputValue('#equipment-workspace'), 'private');
  assert.equal(await p.locator(card + ':visible').count(), 5);
  for (const {id,code} of run.before.devices) {
    const tile = p.locator(card + '[data-device-id="' + id + '"]');
    assert((await tile.innerText()).includes(code), 'Wrong card for ' + code);
    assert(await tile.locator('button').isVisible());
  }
  if (await p.isVisible('#equipment-detail')) await p.click('#equipment-back');
  await p.locator('#equipment-detail').waitFor({state:'hidden'});
}

async function openDevice(p, run, code) {
  const {id} = run.before.devices.find(d => d.code === code);
  await p.locator(card + '[data-device-id="' + id + '"] button').click();
  await p.locator('#equipment-detail-title').filter({hasText:code}).waitFor();
  await p.locator(grid + ' button').first().waitFor();
  await idle(p);
  assert.equal(await p.getAttribute('#equipment-schedule','data-week-index'), '0');
}

async function maintenance(p, run) {
  await openDevice(p, run, 'CM-05');
  async function locked() {
    await p.locator('#equipment-book-locked').waitFor();
    assert.match(await p.innerText('#equipment-book-locked'), /维护/);
    assert(await p.isHidden('#equipment-book-form'));
    assert(await p.isHidden(saveButton));
    assert.equal(await p.locator('#equipment-days button').count(), 0);
  }
  await locked();
  const counts = [];
  for (const i of [0,1]) {
    await week(p, i);
    counts.push(await checkWeek(p, run.days, i, run.state(), 'CM-05'));
  }
  assert.deepEqual(counts, [{maintenance:336},{maintenance:336}]);
  await run.shot('maintenance-locked');
  for (const kind of ['available','maintenance']) {
    const reason = 'W09 模拟校准 · ' + kind;
    await p.click(kind === 'available' ? '#equipment-locked-manage' : '#equipment-see-admin');
    await pick(p, '#equipment-action', kind);
    await p.fill('#equipment-manage-reason', reason);
    await p.locator('#equipment-manage-form button.secondary').click();
    await p.locator(kind === 'available' ? '#equipment-book-form' : '#equipment-book-locked').waitFor();
    await idle(p);
    run.changes.push({code:'CM-05', kind, reason, booking:null});
    const state = run.state();
    await week(p, 0);
    await checkWeek(p, run.days, 0, state, 'CM-05');
    if (kind === 'available') assert(await p.isEnabled(slot(run.at(1,'10:00'))));
    else await locked();
  }
  await p.click('#equipment-back');
  await p.locator('#equipment-detail').waitFor({state:'hidden'});
  run.step('maintenance, recovery and re-lock', counts);
}

async function draft(p, from, to, valid = true) {
  assert.equal(await p.inputValue('#equipment-book-start'), from);
  assert.equal(await p.inputValue('#equipment-book-end'), to);
  assert.equal(await p.isEnabled(saveButton), valid, await p.innerText(hint));
  if (valid) {
    assert((await p.innerText('#equipment-book-date')).includes(from.slice(0,10)));
    const range = await p.innerText('#equipment-book-range');
    assert(range.includes(from.slice(11)) && range.includes(to.slice(11)), range);
    assert.equal(await p.getAttribute(hint, 'data-tone'), 'ok');
    assert((await p.innerText(hint)).includes((Date.parse(to) - Date.parse(from)) / 60000 + ' 分钟'));
  }
}

async function rejected(p, run, name, message) {
  const button = p.locator(saveButton);
  assert(await button.isDisabled(), name);
  const reason = await p.innerText(hint);
  assert.match(reason, message);
  assert.equal(await p.getAttribute(hint, 'data-tone'), 'error');
  // Send a real pointer click to the disabled control without overriding it.
  const point = await button.evaluate(el => {
    el.scrollIntoView({block:'center', behavior:'instant'});
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x,y);
    return {x, y, targeted:el.contains(hit) || (getComputedStyle(el).pointerEvents === 'none' && hit?.contains(el))};
  });
  assert(point.targeted, 'Save control obscured during ' + name);
  const before = run.writes.length;
  await p.mouse.click(point.x, point.y);
  await idle(p);
  assert.equal(await p.innerText(hint), reason);
  assert.equal(run.writes.length, before, 'Rejected draft sent a mutation');
  run.state();
  await run.shot(name);
  run.step(name, {reason, writes:0});
}

async function saved(p, run, booking) {
  await draft(p, booking.from, booking.to);
  assert.equal(await p.inputValue(entry), booking.link?.id || '');
  assert.equal(await p.inputValue(purpose), booking.purpose);
  await p.locator(saveButton).click();
  await p.locator(hint + '[data-tone=saved]').filter({hasText:booking.from.replace('T',' ')}).waitFor();
  await idle(p);
  assert.match(await p.innerText('#equipment-status'), /预约已保存/);
  assert(await p.isDisabled(saveButton));
  assert.equal(await p.inputValue(entry), '');
  assert.equal(await p.inputValue(purpose), '');
  const row = p.locator('#equipment-bookings [data-booking-id]').filter({hasText:booking.purpose});
  await row.waitFor();
  booking.id = await row.getAttribute('data-booking-id');
  assert.match(booking.id, /^[0-9a-f]{32}$/);
  booking.status = 'confirmed';
  assert.equal(await row.getAttribute('data-status'), booking.status);
  assert.equal(await row.getByRole('button',{name:/查看实验/}).count(), booking.link ? 1 : 0);
  run.bookings.push(booking);
  run.changes.push({code:'MR-03', kind:'book', reason:booking.purpose, booking:booking.id});
  run.state();
  run.step('saved ' + booking.purpose, {...booking});
}

async function crossWeek(p, run) {
  const {at, days} = run;
  const baseline = run.state();
  const first = await checkWeek(p, days, 0, baseline);
  assert.equal(await p.inputValue(entry), '');
  assert(await p.isDisabled(saveButton));
  assert(await p.isDisabled(slot(at(1,'10:00'))));
  await week(p, 1);
  const second = await checkWeek(p, days, 1, baseline);
  assert(await p.isDisabled(slot(at(8,'10:30'))));
  await p.click('#equipment-schedule-now');
  assert.equal(await p.getAttribute('#equipment-schedule','data-week-index'), '0');
  run.step('two weeks of demo occupancy', {first, second});

  await p.locator(slot(at(1,'09:00'))).click();
  await p.keyboard.press('ArrowDown');
  assert.equal(await p.locator(grid + ' button:focus').getAttribute('data-slot'), at(1,'09:30'));
  await p.keyboard.press('Enter');
  await draft(p, at(1,'09:30'), at(1,'10:00'));
  const returnWeek = '#equipment-book-return-week';
  await p.fill(purpose, 'W09 模拟切周核对');
  await week(p, 1);
  await rejected(p, run, 'outside-first-week', /不在当前周/);
  await p.click(returnWeek);
  assert.equal(await p.inputValue(purpose), 'W09 模拟切周核对');
  assert.equal(await p.getAttribute(slot(at(1,'09:30')), 'aria-pressed'), 'true');
  await draft(p, at(1,'09:30'), at(1,'10:00'));
  await duration(p, 60);
  await draft(p, at(1,'09:30'), at(1,'10:30'), false);
  assert(await p.isDisabled(slot(at(1,'09:30'))));
  assert(await p.isEnabled(slot(at(1,'09:00'))));
  await rejected(p, run, 'preset-overlap', /冲突/);
  await duration(p, 120);
  assert(await p.isDisabled(saveButton));
  await duration(p, 30);
  await week(p, 1);
  await p.locator(slot(at(13,'23:30'))).click();
  await draft(p, at(13,'23:30'), at(14,'00:00'));
  await p.click('#equipment-schedule-now');
  await rejected(p, run, 'outside-second-week', /不在当前周/);
  await p.click(returnWeek);
  await draft(p, at(13,'23:30'), at(14,'00:00'));
  await duration(p, 60);
  await rejected(p, run, 'beyond-two-weeks', /两周/);
  await duration(p, 30);
  await week(p, 0);

  const booking = {from:at(6,'23:30'), to:at(7,'01:00'), purpose:'W09 模拟跨周预约'};
  await p.locator(slot(booking.from)).click();
  await duration(p, 90);
  await draft(p, booking.from, booking.to);
  await p.fill(purpose, booking.purpose);
  await p.locator(entry + ' option[data-revision]').first().waitFor({state:'attached'});
  const previous = await p.getAttribute('#flow-select', 'data-entry-id');
  const choices = await p.locator(entry + ' option[data-revision]').evaluateAll(options =>
    options.map(o => ({id:o.value, revision:Number(o.dataset.revision), text:o.label})));
  booking.link = choices.find(o => o.id !== previous && !baseline.bookings.some(b => b.entry_id === o.id));
  assert(booking.link?.revision > 0, 'Missing distinct fictional experiment');
  await pick(p, entry, booking.link.id);
  const selected = () => p.locator(grid + ' [aria-pressed=true]').evaluateAll(buttons => buttons.map(b => b.dataset.slot));
  assert.deepEqual(await selected(), [booking.from]);
  await run.shot('cross-week-start');
  await week(p, 1);
  assert.deepEqual(await selected(), [at(7,'00:00'),at(7,'00:30')]);
  await draft(p, booking.from, booking.to);
  await run.shot('cross-week-end');
  await week(p, 0);
  await saved(p, run, booking);
  const after = run.state();
  await checkWeek(p, days, 0, after);
  assert(await p.isDisabled(slot(booking.from)));
  await week(p, 1);
  await checkWeek(p, days, 1, after);
  assert(await p.isDisabled(slot(at(7,'00:30'))));
  assert(await p.isEnabled(slot(booking.to)));
  await run.shot('cross-week-occupied', slot(at(7,'00:30')));
}

async function customAndManual(p, run) {
  const {at,days} = run;
  const custom = {from:at(10,'13:30'), to:at(10,'14:45'), purpose:'W09 模拟自定义 75 分钟'};
  await p.locator(slot(custom.from)).click();
  await duration(p, 'custom');
  for (const value of ['0','12.5','10081']) {
    await p.fill('#equipment-book-custom', value);
    assert(await p.isDisabled(saveButton), 'Accepted invalid duration ' + value);
    assert.match(await p.innerText(hint), /整数分钟/);
  }
  await p.fill('#equipment-book-custom', '75');
  assert.equal(await p.locator(grid + ' [aria-pressed=true]').count(), 3);
  await p.fill(purpose, custom.purpose);
  await run.shot('custom-75');
  await saved(p, run, custom);
  await checkWeek(p, days, 1, run.state());
  assert(await p.isDisabled(slot(at(10,'14:30'))));
  assert(await p.isEnabled(slot(at(10,'15:00'))));

  const manual = {from:custom.to, to:at(10,'15:25'), purpose:'W09 模拟精确相邻预约'};
  await p.click('#equipment-book-free');
  await p.locator('#equipment-book-times').waitFor();
  await p.fill('#equipment-book-start', at(10,'14:44'));
  await p.fill('#equipment-book-end', at(10,'14:43'));
  assert(await p.isDisabled(saveButton));
  assert.match(await p.innerText(hint), /结束时间应晚于/);
  await p.fill('#equipment-book-end', manual.to);
  await p.fill(purpose, manual.purpose);
  await rejected(p, run, 'one-minute-overlap', /冲突/);
  await p.fill('#equipment-book-start', manual.from);
  await run.shot('exact-adjacency');
  await saved(p, run, manual);
  await checkWeek(p, days, 1, run.state());
  await p.click('#equipment-see-agenda');
  await rowFor(p, custom).waitFor();
  await rowFor(p, manual).waitFor();
  await run.shot('adjacent-bookings', rowFor(p, custom));
}

async function cancelCustom(p, run) {
  const [,custom] = run.bookings;
  const reason = 'W09 模拟取消自定义时段';
  await rowFor(p, custom).getByRole('button', {name:'处理预约'}).click();
  await p.locator('#equipment-booking-action-form').waitFor();
  await pick(p, '#equipment-booking-action', 'cancel');
  await p.fill('#equipment-booking-reason', reason);
  for (const action of ['cancel','confirm']) {
    await p.click('#equipment-booking-action-form button.primary');
    await p.locator('#note-action-dialog[open]').waitFor();
    assert.equal(await p.innerText('#note-action-title'), '取消预约');
    const confirmation = await p.innerText('#note-action-dialog');
    assert(confirmation.includes('MR-03') && confirmation.includes(custom.from.slice(11)) &&
      confirmation.includes(custom.to.slice(11)), 'Missing device or booking times on cancel');
    if (action === 'cancel') await run.shot('cancel-confirmation');
    await p.click('#note-action-' + action);
    await p.locator('#note-action-dialog').waitFor({state:'hidden'});
    await idle(p);
    if (action === 'cancel') {
      assert.equal(await p.inputValue('#equipment-booking-reason'), reason);
      assert.equal(await rowFor(p, custom).getAttribute('data-status'), 'confirmed');
      run.state();
    }
  }
  await p.locator('#equipment-booking-action-form').waitFor({state:'hidden'});
  custom.status = 'cancelled';
  run.changes.push({code:'MR-03', kind:'cancel', reason, booking:custom.id});
  assert.equal(await rowFor(p, custom).getAttribute('data-status'), 'cancelled');
  await p.click('#equipment-audit > summary');
  await p.locator('#equipment-events .team-event').filter({hasText:reason}).waitFor();
  await run.shot('cancellation-history', '#equipment-events .team-event:first-child');
  await p.click('#equipment-audit > summary');
  await checkRelease(p, run);
  run.step('dismissal preserved draft, confirmation persisted reason and released only unused cells');
}

async function checkRelease(p, run) {
  const {at, days} = run;
  const [,custom,manual] = run.bookings;
  await week(p, 1);
  await checkWeek(p, days, 1, run.state());
  assert(await p.isEnabled(slot(custom.from)));
  assert(await p.isEnabled(slot(at(10,'14:00'))));
  // The adjacent booking still covers the last 15 minutes of this cell.
  assert(await p.isDisabled(slot(at(10,'14:30'))));
  assert(await p.isDisabled(slot(at(10,'15:00'))));
  assert(await p.isEnabled(slot(at(10,'15:30'))));
  await p.click('#equipment-see-agenda');
  await p.fill('#equipment-week', days[10]);
  await pick(p, '#equipment-booking-state', 'cancelled');
  await rowFor(p, custom).waitFor();
  assert.equal(await rowFor(p, custom).getAttribute('data-status'), 'cancelled');
  assert.equal(await rowFor(p, manual).count(), 0);
  await pick(p, '#equipment-booking-state', 'confirmed');
  await rowFor(p, manual).waitFor();
  assert.equal(await rowFor(p, manual).getAttribute('data-status'), 'confirmed');
  assert.equal(await rowFor(p, custom).count(), 0);
  await pick(p, '#equipment-booking-state', 'all');
}

async function firstLaunch(app, run) {
  const {p} = app;
  await catalog(p, run);
  await layoutMatrix(app, run, 'catalog');
  await maintenance(p, run);
  await openDevice(p, run, 'MR-03');
  await layoutMatrix(app, run, 'schedule');
  await week(p, 0);
  await p.locator(slot(run.at(1,'08:30'))).focus();
  for(let row=16;row>=0;row--){
    await p.keyboard.press('ArrowUp');
    const visible=await p.evaluate(()=>{
      const b=document.activeElement,r=b.getBoundingClientRect(),head=document.querySelector('#equipment-schedule-grid thead');
      return {time:b.dataset.time,clear:r.top>=head.getBoundingClientRect().bottom-1&&b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))};
    });
    assert.equal(visible.time,pad(Math.floor(row/2))+':'+(row%2?'30':'00'));
    assert(visible.clear,'Calendar focus behind the date row at '+visible.time);
  }
  run.step('keyboard focus remains visible up to midnight, below the sticky date heading');
  await crossWeek(p, run);
  await customAndManual(p, run);
  await cancelCustom(p, run);
  await p.click('#equipment-back');
  await p.locator('#equipment-detail').waitFor({state:'hidden'});
  await p.click('#nav-settings');
  await p.check('#flow-opaque');
  await pick(p, '#motion-preference', 'reduced');
  await p.locator('html[data-workbench-theme=dark][data-opaque=true][data-motion=reduced]').waitFor();
  run.step('dark theme, opaque frame and reduced motion selected');
}

async function restarted(app, run) {
  const {p} = app;
  assert.deepEqual(run.state(), run.closedState, 'Restart changed the original lab');
  await p.locator('html[data-workbench-theme=dark][data-opaque=true][data-motion=reduced]').waitFor();
  await catalog(p, run);
  await openDevice(p, run, 'MR-03');
  const layout = await inspectLayout(p, 'schedule', 'dark');
  layout.image = await run.shot('restart-opaque-reduced');
  run.report.layout.push(layout);
  const [linked] = run.bookings;
  await checkWeek(p, run.days, 0, run.state());
  assert(await p.isDisabled(slot(linked.from)));
  await run.shot('restart-cross-week-start', slot(linked.from));
  await checkRelease(p, run);
  await run.shot('restart-released-slots', slot(run.at(10,'14:00')));
  await p.click('#equipment-see-agenda');
  await p.fill('#equipment-week', run.days[7]);
  const row = rowFor(p, linked);
  await row.waitFor();
  assert.equal(await row.getAttribute('data-status'), 'confirmed');
  assert((await row.innerText()).includes(linked.purpose));
  await row.getByRole('button',{name:/查看实验/}).click();
  await p.locator('html[data-workspace-view=notebook] #flow-select[data-entry-id="' + linked.link.id + '"]').waitFor();
  await p.click('#flow-record [data-links=bookings]');
  const backlink = p.locator('.flow-related-list [data-object-id="' + linked.id + '"]');
  await backlink.waitFor();
  assert.match(await backlink.innerText(), /MR-03/);
  await run.shot('restart-linked-experiment', backlink);
  run.step('restart retained exact booking IDs, filtered states, experiment backlink and preferences');
}

async function launch(run, round) {
  const {out,profile,report} = run;
  const session = {round};
  report.launches.push(session);
  run.save();
  if (round === 1) assert(!fs.existsSync(profile));
  else assert.deepEqual(run.state(), run.closedState);
  const app = await start(out, profile, {demo:true});
  const {p} = app;
  session.pid = app.cmd.pid;
  try {
    await app.ctx.setOffline(true);
    assert.equal(await p.evaluate(() => location.href.startsWith('colorlens://local/') && window.desktopLab?.demo), true);
    p.on('request', request => {
      const match = request.url().match(/\/api\/equipment\/(book|action|booking-action)$/);
      if (match) run.writes.push(match[1]);
    });
    run.shot = async (name, target) => {
      if (target) await (typeof target === 'string' ? p.locator(target) : target)
        .evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
      await sleep(140);
      const file = name + '.png';
      await p.screenshot({path:path.join(out,file), scale:'css', timeout:8000});
      report.images.push(file);
      return file;
    };
    session.window = await resize(app, out, 1440, 900);
    if (round === 1) {
      run.before = ledger(profile);
      report.initial = {devices:run.before.devices, bookings:run.before.bookings.length};
      run.step('fresh isolated demo', report.initial);
      await firstLaunch(app, run);
    } else await restarted(app, run);
  } catch (error) {
    await run.shot?.('failure-' + round).catch(() => {});
    session.status = await p.locator('#equipment-status').textContent({timeout:800}).catch(() => null);
    // Avoid a native unsaved-input prompt on a failed run. Only our fresh child.
    if (app.cmd.exitCode === null) app.cmd.kill();
    throw error;
  } finally {
    session.closed = await app.close().catch(() => false);
    session.errors = app.errors;
    session.external = app.external;
    session.failedResponses = app.network.filter(([status]) => status >= 400);
    run.save();
  }
  assert(session.closed, 'Electron did not close cleanly');
  assert.deepEqual(session.errors, []);
  assert.deepEqual(session.external, []);
  assert.deepEqual(session.failedResponses, []);
  const state = run.state();
  if (round === 1) run.closedState = state;
  else assert.deepEqual(state, run.closedState, 'Readback changed persisted data');
  run.step('clean exit and read-only SQLite verification ' + round);
}

async function main() {
  const binary = fs.realpathSync.native(exe);
  const permitted = [root, ...['evidence','scratch'].map(s => path.resolve(root, '..', s, 'p4-check'))];
  assert(permitted.some(parent => binary.startsWith(parent + path.sep)), 'Executable outside isolated P4 workspace');
  assert.equal(path.basename(binary).toLowerCase(), dev ? 'electron.exe' : 'colorlens-flow-p4.exe');
  const out = runDirectory();
  console.log(out);
  const profile = path.join(out, 'profile');
  const base = new Date();
  const days = Array.from({length:15}, (_,i) => localDay(base,i));
  const report = {ok:false, version:require('../../package.json').version, binary, dev,
    started:base.toISOString(), localDay:days[0], zone:Intl.DateTimeFormat().resolvedOptions().timeZone,
    launches:[], steps:[], layout:[], images:[], bookings:[], changes:[], writes:[]};
  const save = () => fs.writeFileSync(path.join(out,'schedule.json'), JSON.stringify(report,null,2));
  const run = {
    out, profile, report, save, days, at:(i,time) => days[i] + 'T' + time,
    bookings:report.bookings, changes:report.changes, writes:report.writes,
    step(name, data) {
      report.steps.push({name, data, at:new Date().toISOString()});
      save();
      console.log(name);
    },
    state() {
      assert.equal(localDay(new Date()), days[0], 'Local midnight changed the rolling two-week window');
      const state = ledger(profile);
      verifyChanges(run.before, state, this.bookings, this.changes);
      return state;
    }
  };
  try {
    await launch(run, 1);
    await launch(run, 2);
    assert.equal(report.bookings.length, 3);
    assert.deepEqual(report.changes.map(c => c.kind), ['available','maintenance','book','book','book','cancel']);
    if (report.writes.length) assert.deepEqual(report.writes, ['action','action','book','book','book','booking-action']);
    assert.equal(report.layout.length, 4 * sizes.length + 1);
    const problems = report.layout.flatMap(l => l.issues.map(issue => l.image + ': ' + issue));
    assert.deepEqual(problems, []);
    report.ok = true;
    console.log('P4 schedule acceptance passed');
  } catch (error) {
    report.failure = String(error.stack || error);
    throw error;
  } finally {
    report.finished = new Date().toISOString();
    save();
  }
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
