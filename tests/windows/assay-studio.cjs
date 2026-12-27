'use strict';
// With NODE_PATH pointing to Playwright, run node tests/windows/assay-studio.cjs
// using CL_FLOW_DEV=1 or CL_EXE=<absolute path to the packaged preview>.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');

const root = path.resolve(__dirname, '../..');
function folder(...names) {
  let dir = path.dirname(root);
  for (const name of names) {
    dir = path.join(dir, name);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir);
    const stat = fs.lstatSync(dir);
    assert(stat.isDirectory() && !stat.isSymbolicLink(), 'Unsafe test directory: ' + dir);
  }
  return dir;
}
const work = fs.mkdtempSync(path.join(folder('scratch', 'assay-qa'), 'run-'));
const profile = path.join(work, 'profile');
const out = folder('evidence', 'assay-test', path.basename(work));
process.env.TMP = process.env.TEMP = path.join(work, 'temp');
fs.mkdirSync(process.env.TEMP);
const {start, exe} = require('./window.cjs');
const dev = process.env.CL_FLOW_DEV === '1';
assert(dev || (process.env.CL_EXE && path.isAbsolute(exe)), 'Choose CL_FLOW_DEV=1 or an absolute CL_EXE');
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const report = {ok:false, mode:dev ? 'dev' : 'packaged', synthetic:true, profile, steps:[], runs:[], ids:{}, issues:[]};
const save = () => fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
function issue(message) {
  report.issues.push(message);
  console.error(message);
  save();
}
function step(label) {
  report.steps.push(label);
  console.log(label);
  save();
}
const title = '模拟 · 同名专项复验';
const noteTitle = '模拟 · 读数核对';
const kit = 'SIM-A-OD';
const short = id => id.slice(0, 8);

async function session(round, test) {
  const run = {round, artifact:hash(dev ? path.join(root, 'bundle/studio-flow.js') :
    path.join(path.dirname(exe), 'resources/app.asar')), writes:[], expectedConflicts:[]};
  if (dev) run.notebook = hash(path.join(root, 'bundle/notebook.js'));
  report.runs.push(run);
  const app = await start(out, profile);
  const {p,ctx} = app;
  const at = selector => p.locator(selector);
  const click = selector => at(selector).click();
  const wait = (fn,arg) => p.waitForFunction(fn,arg,{timeout:7000});
  const shot = async name => {
    const target=path.join(out,name+'.png');
    for(let attempt=1;;attempt++){
      try{return await p.screenshot({path:target,scale:'css',animations:'disabled',timeout:20000});}
      catch(error){if(attempt>=2||!/Timeout/i.test(String(error)))throw error;}
    }
  };
  const api = (route,payload) => p.evaluate(async ({route,payload}) => {
    if (location.origin !== 'colorlens://local') throw Error('Unexpected origin');
    return window.ColorLensCloud.api('/api/'+route, payload);
  }, {route,payload});
  const entry = id => api('notebook/entry/'+id);
  const detail = (id,owner=report.ids.a) => api('assay-notes/detail/'+id+'?entry='+owner);
  const notes = async id => (await api('assay-notes/list?entry='+id)).items;
  const dialog = at('#assay-notes-dialog[open]');
  const button = name => dialog.getByRole('button',{name,exact:true});
  const field = name => dialog.locator('[name="'+name+'"]');
  const close = async () => {
    await button('关闭').click();
    await dialog.waitFor({state:'hidden'});
  };
  const row = id => at('#flow-assay-notes [data-note-id="'+id+'"]');
  const editor = async id => {
    await wait(id => document.documentElement.dataset.workspaceView === 'notebook' &&
      window.ColorLensNotebook.getEntry()?.id === id && document.querySelector('#flow-select').dataset.entryId === id &&
      !document.querySelector('#studio-notes').hidden, id);
    assert.equal(await p.inputValue('#note-title'),title);
  };
  const choose = async id => {
    await click('#flow-select');
    await click('#flow-projects [data-project-id="*"]');
    await click('#flow-entries [data-entry-id="'+id+'"]');
    await editor(id);
  };
  const open = async (id,owner=report.ids.a) => {
    await row(id).click();
    await dialog.locator('.an-values').waitFor();
    assert((await dialog.locator('#assay-notes-context').innerText()).includes(short(owner)));
  };
  const confirm = async (label,yes=true) => {
    await at('#note-action-dialog[open]').waitFor();
    assert.equal(await p.innerText('#note-action-title'),label);
    await click(yes ? '#note-action-confirm' : '#note-action-cancel');
    // A second prompt may reuse this dialog before the next animation frame.
    await wait(label=>!document.querySelector('#note-action-dialog').open ||
      document.querySelector('#note-action-title').textContent!==label,label);
  };
  const back = async () => {
    await click('#analysis-back-note');
    await editor(report.ids.a);
  };
  const startImport = async (note,prior=false,switching=false) => {
    await button('继续导入').click();
    if (prior) await confirm('继续核对读数');
    if (switching) await confirm('清空读数并切换');
    await at('#studio-binding button').waitFor();
    assert((await p.innerText('#studio-binding')).includes(short(note.id)));
    const link = await p.evaluate(() => window.ColorLensNotebook.analysisLink());
    assert.equal(link.entry_id, report.ids.a);
    assert.equal(link.entry_revision,(await entry(link.entry_id)).revision);
    assert.equal(await dialog.count(),0);
    await at(note.method==='qpcr' ? '#qpcr-workspace' : '#instrument-workspace').waitFor();
  };
  const demo = async () => {
    await click('#instrument-demo');
    await at('#od-save-result:enabled').waitFor();
    assert(await at('#instrument-simulated').isChecked());
    assert((await p.inputValue('#instrument-csv')).includes('sample_id'));
  };
  const archive = async (selector='#od-save-result') => {
    const before = await entry(report.ids.a);
    await click(selector);
    await at('#export-dialog[open]').waitFor();
    assert.match(await p.innerText('#export-note'),/模拟数据/);
    await click('#export-dialog .close-dialog');
    await at('#export-dialog').waitFor({state:'hidden'});
    const after = await entry(before.id);
    assert.equal(after.revision,before.revision+1);
    assert.equal(after.analyses.length,before.analyses.length+1);
    const fresh = after.analyses.filter(a => !before.analyses.some(b => a.record_id===b.record_id));
    assert.equal(fresh.length,1);
    assert.equal(fresh[0].entry_id,before.id);
    assert.match(fresh[0].record_id,/^[a-f0-9]{32}$/);
    return fresh[0].record_id;
  };
  let safeClose = false;
  try {
    await ctx.setOffline(true);
    await p.setViewportSize({width:1440,height:900});
    assert.equal(new URL(p.url()).host,'local');
    await wait(() => document.documentElement.dataset.workspaceView === 'notebook' &&
      typeof window.ColorLensBridge?.continueAssay === 'function');
    p.on('response',r => {
      const route = new URL(r.url()).pathname;
      if (r.request().method()==='POST') run.writes.push({route,status:r.status()});
      if (route==='/api/assay-notes/bind' && r.status()===409 && run.testingStaleRevision)
        run.expectedConflicts.push({route,status:r.status(),note:report.ids.qpcr});
    });
    await test({p,at,click,wait,shot,api,entry,detail,notes,dialog,button,field,close,row,editor,choose,open,
      confirm,back,startImport,demo,archive,run});
    safeClose = true;
  } catch (error) {
    await shot('failure-'+round).catch(()=>{});
    run.context = await p.evaluate(() => ({
      hash:location.hash, text:document.body.innerText.slice(0,1100),
      modal:document.querySelector('dialog[open]')?.innerText,
      strip:document.getElementById('studio-binding')?.innerText
    })).catch(()=>null);
    throw error;
  } finally {
    // Avoid native unsaved-work prompts if an assertion interrupted an edit.
    if (!safeClose && app.cmd.exitCode===null) app.cmd.kill();
    run.closed = await app.close();
    // Chromium may log the expected optimistic-lock conflict as a console error.
    run.external = app.external;
    run.unsuccessful = app.network.filter(([code]) => code>=400);
    run.errors = [...app.errors];
    for (const conflict of run.expectedConflicts) {
      const i=run.errors.findIndex(line=>/^Failed to load resource: .*\b409\b/.test(line));
      if (i>=0) run.errors.splice(i,1);
    }
    save();
  }
  assert(run.closed,'Electron failed to close cleanly');
  assert.deepEqual(run.external,[]);
  assert.deepEqual(run.errors,[]);
  assert(run.expectedConflicts.length<=1);
  assert.deepEqual(run.unsuccessful,run.expectedConflicts.map(c=>[c.status,'colorlens://local'+c.route]));
}

async function checkLockAndBooking({p,api,click,confirm,open,at,close,button,dialog,shot,detail,entry,notes},booked) {
  const ids=report.ids;
  const device=await api('equipment/detail',{id:booked.device_id});
  await api('equipment/booking-action',{id:device.id,revision:device.revision,booking_id:booked.id,
    booking_revision:booked.revision,action:'cancel',reason:'模拟取消预约'});
  const cancelled=await detail(ids.od);
  assert.equal(cancelled.booking.status,'cancelled');
  assert.equal(cancelled.note.booking_ref.status,'confirmed');
  const {bookings}=await api('assay-notes/options?entry='+ids.a);
  assert(!bookings.some(b=>b.id===booked.id));
  await open(ids.od);
  assert.match(await dialog.innerText(),/已取消/);
  await button('查看预约').waitFor();
  await shot('08-reservation');
  await close();
  step('取消预约保留原始预约版本和当前状态，新补记不再提供该时段');

  const before=await notes(ids.a);
  await click('#note-complete');
  await confirm('完成并锁定');
  await at('#note-reopen:enabled').waitFor();
  assert.equal((await entry(ids.a)).data.status,'complete');
  await open(ids.qpcr);
  assert.match(await dialog.innerText(),/只读/);
  assert.equal(await button('继续导入').count(),0);
  assert.equal(await button('修订记录').count(),0);
  await close();
  await at('#studio-notes').scrollIntoViewIfNeeded();
  await shot('09-locked');
  const active=at('#studio-add-note:visible:enabled,#studio-photo:visible:enabled');
  if (await active.count()) {
    issue('原地锁定后仍启用 '+(await active.evaluateAll(nodes=>nodes.map(n=>n.id))).join('、'));
    if (await at('#studio-add-note:visible:enabled').count()) {
      await click('#studio-add-note');
      await dialog.locator('.an-error').waitFor();
      assert.match(await dialog.innerText(),/锁定/);
      await shot('09b-refused');
      await close();
    }
  }
  assert.deepEqual(await notes(ids.a),before);
  step('锁定后详情只读，未新增或改写补记');
}

async function checkTemplate({api,p,at,click,shot,wait,entry,notes}) {
  const ids=report.ids;
  const project=async ()=> (await api('project-workbench/project/create',{title:'模拟 · 同名课题'})).project;
  const first=await project(), second=await project();
  const library=(await api('templates')).items;
  const base=library.find(t=>t.id==='builtin-od');
  const use='[data-template-id="builtin-od"] .template-use';
  const copyTitle='模拟 · 个人读数模板', experiment='模拟 · 由模板创建';
  await click('#nav-templates');
  await click(use);
  await at('#st-copy').check();
  await at('#studio-new').getByRole('button',{name:'取消',exact:true}).click();
  await at('#studio-new').waitFor({state:'detached'});
  assert.deepEqual((await api('templates')).items,library);
  assert.equal((await api('flow/index')).entries.length,2);

  await click(use);
  await p.fill('#st-title',experiment);
  await p.selectOption('#st-project',second.id);
  await at('#st-copy').check();
  await p.fill('#st-copy-title',copyTitle);
  await shot('09c-template');
  await click('#studio-new button[type=submit]');
  await wait(name=>window.ColorLensNotebook.getEntry()?.data.title===name,experiment);
  await at('#note-template-binding [data-template-field="series"]').waitFor({state:'attached'});
  ids.fromTemplate=await p.evaluate(()=>window.ColorLensNotebook.getEntry().id);
  const stored=await entry(ids.fromTemplate);
  const index=await api('flow/index');
  assert.equal(index.entries.length,3);
  assert.deepEqual(index.entries.find(e=>e.id===stored.id).projects,[second.id]);
  assert.equal(index.projects.find(e=>e.id===first.id).revision,first.revision);
  assert.equal((await notes(stored.id)).length,0);
  const copies=(await api('templates')).items.filter(t=>!t.builtin);
  assert.equal(copies.length,1);
  const [copy]=copies;
  ids.template=copy.id;
  assert.deepEqual(copy.definition,{...base.definition,title:copyTitle});
  assert.equal(stored.data.template_binding.id,copy.id);
  assert.equal(stored.data.template_binding.sha256,copy.sha256);
  assert.equal(stored.data.template_binding.revision,1);
  assert.equal(stored.data.body,'');
  assert.deepEqual(stored.data.template_checks,base.definition.steps.map(()=>false));
  assert.deepEqual(stored.data.template_values,Object.fromEntries(base.definition.fields.map(f=>[f.key,''])));
  const updated=await api('templates/save',{id:copy.id,revision:copy.revision,
    definition:{...copy.definition,title:copyTitle+' v2'}});
  assert.equal(updated.revision,2);
  assert.deepEqual((await entry(stored.id)).data.template_binding,stored.data.template_binding);
  assert((await p.innerText('#note-template-binding')).includes(copyTitle));
  await shot('09d-template-entry');
  step('模板取消无写入，按编号绑定同名课题，另存个人模板，升版后旧实验保留原版');
}

async function main(){
  console.log(out);
  assert(!fs.existsSync(profile));
  const ids=report.ids;
  let twin, sentinel, original, linked, booked;
  await session(1,async ui=>{
    const {p,at,click,wait,shot,api,entry,detail,notes,dialog,button,field,close,editor,open,
      confirm,back,startImport,demo,archive,run}=ui;
    assert.deepEqual((await api('flow/index')).entries,[]);
    await click('#note-new');
    await at('#studio-add-note').waitFor();
    await p.fill('#note-title',title);
    await click('#note-save-now');
    await wait(title => window.ColorLensNotebook.getEntry()?.data.title===title &&
      document.querySelector('#note-save-state').dataset.phase==='saved',title);
    const a=await p.evaluate(()=>window.ColorLensNotebook.getEntry());
    ids.a=a.id;
    await editor(ids.a);

    // The second experiment and its identically titled note are immutable controls.
    const b=await api('notebook/create',{data:{title,body:'仅作模拟对照'}});
    ids.b=b.id;
    assert.notEqual(ids.a,ids.b);
    const control=await api('assay-notes/save',{entry_id:b.id,entry_revision:b.revision,method:'od',
      fields:{kit:'SIM-B-OD'},title:noteTitle});
    ids.control=control.note.id;
    const reserve = async (e,suffix) => {
      const device=await api('equipment/create',{code:'SIM-'+suffix,name:'模拟台位 '+suffix,location:'模拟区'});
      const minutes=m=>new Date(Date.now()+m*60000).toISOString();
      const result=await api('equipment/book',{id:device.id,revision:device.revision,entry_id:e.id,
        entry_revision:e.revision,start:minutes(15),end:minutes(45)});
      return result.bookings[0];
    };
    booked=await reserve(a,'A');
    const other=await reserve(b,'B');
    ids.booking=booked.id;
    twin=await entry(b.id);
    sentinel=await detail(ids.control,b.id);
    step('两个同名实验，独立预约和同名对照补记');

    await click('#studio-add-note');
    await field('method').selectOption('od');
    await field('kit').fill(kit);
    await field('wave').fill('450');
    await field('method').selectOption('qpcr');
    assert.equal(await field('kit').count(),0);
    await field('target').fill('SIM-DISCARD');
    await field('method').selectOption('od');
    assert.equal(await field('kit').inputValue(),kit);
    assert.equal(await field('target').count(),0);
    await field('title').fill(noteTitle);
    await field('operator').fill('模拟记录人');
    await field('notes').fill('仅用于隔离复验');
    const options=await field('booking_id').locator('option').evaluateAll(list=>list.map(o=>o.value));
    assert(!options.includes(other.id));
    assert.deepEqual(options,['',booked.id]);
    await field('booking_id').selectOption(booked.id);
    assert.equal(await field('actual_at').inputValue(),'');
    await button('保存补记').click();
    await button('继续导入').waitFor();
    const list=await notes(a.id);
    assert.equal(list.length,1);
    ids.od=list[0].id;
    original=(await detail(ids.od)).note;
    assert.equal(original.entry_id,a.id);
    assert.equal(original.method,'od');
    assert.equal(original.revision,1);
    assert.equal(original.booking_id,booked.id);
    assert.equal(original.actual_at,'');
    assert.deepEqual(original.fields,{kit,wave:'450'});
    assert.match(await dialog.innerText(),/模拟台位 A/);
    await shot('01-od-saved');
    step('OD 补记保存，切换模板保留本类字段，排除同名实验预约');

    await startImport(original);
    await demo();
    await at('#studio-binding').scrollIntoViewIfNeeded();
    await shot('02-handoff');
    ids.shot=await archive();
    assert((await p.innerText('#studio-binding')).includes(short(ids.od)));
    await back();
    await open(ids.od);
    linked=await detail(ids.od);
    assert.equal(linked.note.snapshot_id,ids.shot);
    assert.equal(linked.note.entry_revision,(await entry(ids.a)).revision);
    assert.equal(linked.snapshot.method,'od');
    assert(linked.snapshot.simulated);
    assert.equal(linked.note.revision,2);
    assert.deepEqual(linked.note.fields,original.fields);
    assert.deepEqual(linked.note.booking_ref,original.booking_ref);
    assert.deepEqual(linked.versions.map(v=>v.revision),[2,1]);
    assert.equal(await button('继续导入').count(),0);
    await button('回看快照').waitFor();
    assert((await dialog.innerText()).includes(short(ids.shot)));
    await shot('03-bound');
    await click('.an-history summary');
    await click('.an-history button');
    await button('回到当前版本').waitFor();
    assert(!(await dialog.innerText()).includes(short(ids.shot)));
    assert.deepEqual((await api('assay-notes/revision/'+ids.od+'/1?entry='+a.id)).note,original);
    await button('回到当前版本').click();
    await close();
    step('从已保存详情继续导入，模拟快照绑定原补记并保留版本 1');

    // Mismatched snapshots must not survive a method edit. Cancel twice to
    // exercise both choices in the in-app discard dialog without writing.
    await open(ids.od);
    await button('修订记录').click();
    await field('method').selectOption('qpcr');
    assert.equal(await field('snapshot_id').inputValue(),ids.shot);
    assert(await field('snapshot_id').evaluate(el=>el.validity.customError));
    await field('target').fill('SIM-UNSAVED');
    await button('取消').click();
    await confirm('放弃补记',false);
    assert.equal(await field('target').inputValue(),'SIM-UNSAVED');
    await button('取消').click();
    await confirm('放弃补记');
    await dialog.waitFor({state:'hidden'});
    assert.deepEqual(await detail(ids.od),linked);
    step('跨方法修订触发校验，保留编辑与放弃编辑均未改动原补记');

    // Change the selected assay twice, with demo OD input so switching requires
    // an asynchronous confirmation. A round trip must not revive the binding.
    await click('#studio-add-note');
    await field('method').selectOption('od');
    await field('title').fill('模拟 · 方法切换');
    await field('kit').fill('SIM-SWITCH');
    await button('保存补记').click();
    await button('继续导入').waitFor();
    const changeNote=(await notes(a.id)).find(n=>n.id!==ids.od);
    ids.switch=changeNote.id;
    const snapshotBefore=await detail(ids.switch);
    await startImport(changeNote,true);
    const method=await p.inputValue('#assay-select');
    const alt=method==='il10'?'il6':'il10';
    const csv=await p.inputValue('#instrument-csv');
    assert(csv.includes('sample_id'));
    await p.selectOption('#assay-select',alt);
    await confirm('清空读数并切换',false);
    assert.equal(await p.inputValue('#instrument-csv'),csv);
    assert.equal(await p.inputValue('#assay-select'),method);
    assert((await p.innerText('#studio-binding')).includes(short(ids.switch)));
    await p.selectOption('#assay-select',alt);
    await confirm('清空读数并切换');
    await wait(id=>document.querySelector('#assay-select').value===id,alt);
    assert.equal(await p.inputValue('#instrument-csv'),'');
    await at('#assay-select').scrollIntoViewIfNeeded();
    await shot('04-switch');
    if(await at('#studio-binding button').isVisible()) issue('确认切换方法后仍显示待关联补记');
    await p.selectOption('#assay-select',method);
    await demo();
    ids.switchedShot=await archive();
    const changed=await detail(ids.switch);
    const reverse=await api('assay-notes/sources?snapshot_id='+ids.switchedShot);
    await back();
    await open(ids.switch);
    await shot('05-after-switch');
    if(changed.note.snapshot_id || reverse.items.length) issue('确认方法切换再切回后，快照仍自动绑定到原补记 '+ids.switch);
    else assert.deepEqual(changed.note,snapshotBefore.note);
    await close();
    step('已复验有输入时的取消切换、确认切换及切回后归档');

    await click('#studio-add-note');
    await field('method').selectOption('qpcr');
    await field('title').fill('模拟 · 版本冲突');
    await field('target').fill('SIM-Q');
    await field('batch').fill('SIM-01');
    await button('保存补记').click();
    await button('继续导入').waitFor();
    const q=(await notes(a.id)).find(n=>n.method==='qpcr');
    ids.qpcr=q.id;
    const revise=async (note,batch)=>(await api('assay-notes/save',{
      entry_id:a.id,entry_revision:(await entry(a.id)).revision,note_id:q.id,revision:note.revision,
      title:q.title,method:q.method,fields:{target:'SIM-Q',batch},reason:'模拟另一处保存'
    })).note;
    const v2=await revise(q,'SIM-02');
    await button('继续导入').click();
    await dialog.locator('.an-error').waitFor();
    assert.match(await dialog.innerText(),/修订|重新打开/);
    await close();
    await editor(a.id);
    await open(q.id);
    await button('继续导入').click();
    await confirm('继续核对读数');
    await confirm('清空读数并切换',false);
    await dialog.locator('.an-error').waitFor();
    await shot('06-cancel-switch');
    assert.equal(await p.inputValue('#instrument-csv'),csv);
    const view=await p.evaluate(()=>document.documentElement.dataset.workspaceView);
    if(view!=='notebook') {
      await button('继续导入').click();
      await dialog.locator('.an-error').waitFor();
      await shot('06b-retry');
      issue('取消跨方法切换后，补记详情停在 '+view+' 页。重试返回 '+await dialog.locator('.an-error').innerText());
      await close();
      await back();
      await open(q.id);
    }
    await editor(ids.a);
    assert.match(await dialog.innerText(),/SIM-02/);
    assert.deepEqual((await detail(q.id)).note,v2);
    await startImport(v2,true,true);
    if(view==='notebook') step('连续确认中取消切换，留在原实验详情，保留 OD 输入并可直接重试');
    await click('#qpcr-demo');
    await wait(()=>document.getElementById('qpcr-simulated').checked);
    await at('#qpcr-assumptions').check();
    await click('#qpcr-calculate');
    await at('#qpcr-save:enabled').waitFor();
    const v3=await revise(v2,'SIM-03');
    run.testingStaleRevision=true;
    try { ids.conflictShot=await archive('#qpcr-save'); }
    finally { delete run.testingStaleRevision; }
    const {snapshots}=await api('assay-notes/options?entry='+ids.a);
    const conflict=snapshots.find(s=>s.id===ids.conflictShot);
    assert.equal(conflict.method,'qpcr');
    assert(conflict.simulated);
    await at('#studio-binding').scrollIntoViewIfNeeded();
    await shot('07-conflict');
    assert.match(await p.innerText('#studio-binding'),/尚未关联|变化|已修订/);
    assert.deepEqual((await detail(q.id)).note,v3);
    assert.deepEqual((await api('assay-notes/sources?snapshot_id='+ids.conflictShot)).items,[]);
    await back();
    await open(q.id);
    assert.match(await dialog.innerText(),/SIM-03/);
    assert.equal(await button('回看快照').count(),0);
    await close();
    step('过期详情无法继续导入，导入中修订保留最新补记，qPCR 模拟快照独立归档');

    await checkLockAndBooking(ui,booked);
    await checkTemplate(ui);
  });
  await session(2,async ({choose,open,shot,entry,detail,notes,api,dialog,button,close,row,at,click,confirm})=>{
    await choose(ids.a);
    await open(ids.od);
    assert.equal(await at('#studio-add-note:visible:enabled').count(),0);
    assert.equal(await button('修订记录').count(),0);
    assert.equal((await entry(ids.fromTemplate)).data.template_binding.revision,1);
    assert.equal((await detail(ids.qpcr)).note.snapshot_id,null);
    assert.equal((await detail(ids.switch)).note.snapshot_id,null);
    const restored=await detail(ids.od);
    assert.deepEqual(restored.note,linked.note);
    assert.deepEqual(restored.snapshot,linked.snapshot);
    assert.deepEqual(restored.versions,linked.versions);
    assert((await dialog.innerText()).includes(short(ids.shot)));
    await shot('10-restart');
    await close();
    for(const key of ['booking_id='+ids.booking,'snapshot_id='+ids.shot]){
      const {items}=await api('assay-notes/sources?'+key);
      assert.deepEqual(items.map(n=>[n.entry_id,n.id]),[[ids.a,ids.od]]);
    }
    await click('#note-reopen');
    await at('#note-action-reason').fill('模拟修订，检查补记入口恢复');
    await confirm('添加修订');
    await at('#studio-add-note:enabled').waitFor();
    await at('#studio-photo:enabled').waitFor();
    assert.equal((await entry(ids.a)).data.status,'draft');
    await open(ids.qpcr);
    await button('修订记录').waitFor();
    await button('继续导入').waitFor();
    await shot('11-reopen');
    await close();
    assert.deepEqual((await detail(ids.od)).note,linked.note);
    step('重启后锁定仍有效，添加修订可恢复入口且保留原补记');

    await choose(ids.b);
    await open(ids.control,ids.b);
    assert.match(await dialog.innerText(),/SIM-B-OD/);
    assert.equal(await row(ids.od).count(),0);
    assert.deepEqual(await entry(ids.b),twin);
    assert.deepEqual(await detail(ids.control,ids.b),sentinel);
    assert.deepEqual((await notes(ids.b)).map(n=>n.id),[ids.control]);
    await shot('12-twin');
    await close();
    step('重启后原补记、快照、预约反查一致，同名对照实验及补记完全未变');
  });
  assert.deepEqual(report.issues,[]);
  report.ok=true;
  step('PASS');
}
main().catch(error=>{
  report.failure=String(error.stack||error);
  save();
  console.error(report.failure);
  process.exitCode=1;
});
