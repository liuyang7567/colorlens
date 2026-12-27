const {start,sleep,root,exe}=require('./window.cjs');
const fs=require('node:fs'),path=require('node:path'),{promisify}=require('node:util'),{execFile}=require('node:child_process'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const out=fs.mkdtempSync(path.join(__dirname,'accept-'));console.log(out);
const profile=path.join(out,'profile'),reference=require('../desktop-reference.json');
const digest=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const log={version:require('../../package.json').version,mode:'isolated local synthetic test',exeSha256:digest(exe),asarSha256:digest(path.join(path.dirname(exe),'resources/app.asar')),started:new Date().toISOString(),steps:[],requests:[],external:[],errors:[]};
function step(text){console.log(text);log.steps.push(text)}
function writeJson(file,what){fs.writeFileSync(path.join(out,file),JSON.stringify(what,null,2)+'\n');}
async function round(num){
 const a=await start(out,profile),p=a.p;
 const native=async (op,file)=>{const {stdout}=await promisify(execFile)(process.env.CL_PY,['-X','utf8',path.join(__dirname,'native.py'),String(a.cmd.pid),op,path.join(out,file)],{windowsHide:true,timeout:19000});return stdout.trim()};
 const screen=async file=>{await sleep(380);await p.screenshot({path:path.join(out,file+'.png'),scale:'css'});};
 const click=async sel=>{
   const control=p.locator(sel).first();
   if(sel.startsWith('#nav-')&&!await control.isVisible()){
    if(await p.locator('html[data-workbench-nav="collapsed"]').count())await p.locator('#workbench-nav-toggle').click();
    const group=control.locator('xpath=ancestor::details[1]');
    if(await group.count()&&!await group.evaluate(d=>d.open))await group.locator('summary').click();
   }
   return control.click();
 };
 const until=async fn=>p.waitForFunction(fn,null,{timeout:7500});
 const baseline=async name=>{
  const result=await p.evaluate(()=>state.result);assert(result.simulated);assert.deepEqual(result.matrix,reference.matrix);
  for(const [i,r] of result.results.entries())for(const k of ['rgb','lab','hsv','pixels','delta_e'])assert.deepEqual(r[k],reference.results[i][k]);
  assert.equal(result.image.sha256,reference.image.sha256);writeJson(name+'.json',result);step(name+' five ROIs RGB, Lab, HSV, 40320 pixels, matrix 25/25');
 };
  const check=async()=>{
  await until(()=>['analysis','backup'].includes(document.documentElement.dataset.workspaceView) && state.result?.results?.length===5&&!state.busy);
  const env=await p.evaluate(()=>({url:location.href,secure:isSecureContext,hasRequire:!!window.require,hasNode:!!window.process,login:!!document.querySelector('#cloud-auth:not([hidden])'),network:navigator.onLine,ua:navigator.userAgent}));
  assert(!env.hasRequire&&!env.hasNode&&!env.login&&env.secure);log.environment=env;
 };
 try{
  await a.ctx.setOffline(true);
  if(await p.locator('#notebook-dashboard').isVisible())await click('#nav-workbench');
  await check();assert.equal(log.environment.network,false);
  if(num===1){
    await p.locator('#page-location').waitFor({state:'attached'});await native('capture','01-win.png');await screen('01-landing');
    await baseline('desktop-comparison');
    for(const sel of ['#mode-teaching','#mode-research']){await click(sel);await sleep(420);}
    await until(()=>!state.busy&&state.result?.results.length===5&&!window.ColorLensLesson.active);step('teaching to research');
    await click('#analyze-button');await until(()=>!state.busy&&state.result?.results.length===5);await baseline('offline-remeasure');
    await click('#export-top');await click('#note-action-confirm');await until(()=>document.getElementById('export-dialog').open);await screen('02-saved');
    step('saved to local database');
    const pending=native('save','five-tubes.zip');pending.catch(()=>{});await click('#download-link');await pending;await sleep(500);step('native save ZIP');
    await p.keyboard.press('Escape');await click('#nav-archive');await until(()=>document.querySelector('.restore-record'));await screen('03-archive');
    await click('#nav-notebook');await click('#note-new');await until(()=>!document.getElementById('notebook-editor').hidden);
    await p.locator('#note-title').fill('显色记录 · 五管样本复核');await p.locator('#note-rich-body textarea').first().fill('使用软件内置模拟图，复核五个选区。数据仅用于软件演示。');await click('#note-save-now');
    await until(()=>window.ColorLensNotebook.getEntry()?.data?.title==='显色记录 · 五管样本复核'&&document.getElementById('note-save-state').textContent.includes('已保存'));await screen('04-entry');step('local note saved');
    const waitReport=a.ctx.waitForEvent('page',{timeout:4500});await click('#note-print');const report=await waitReport;await report.waitForSelector('#report-record h2');await sleep(300);assert((await report.locator('body').innerText()).includes('五管样本复核'));await report.screenshot({path:path.join(out,'05-report.png'),scale:'css'});await report.close();step('native report window');
    await click('#desktop-db');await until(()=>document.getElementById('storage-files-used').textContent.includes('4096'));await screen('06-backup');
    const saved=native('save','lab.sqlite');saved.catch(()=>{});await click('#note-backup-dialog [data-desktop-backup]');await saved;await sleep(450);step('native whole-library backup');
    const exchange=native('save','notebooks.zip');exchange.catch(()=>{});await click('#note-backup-export');await exchange;await sleep(350);step('experiment ZIP saved');
  }else{
    await click('#nav-archive');await until(()=>document.querySelector('.restore-record'));await click('.restore-record');await until(()=>!document.querySelector('#analysis-view-review').disabled);await screen('07-reopen');
    await click('#analysis-view-review');await until(()=>!state.busy&&document.documentElement.dataset.workspaceView==='analysis'&&state.result?.results?.length===5);await baseline('reopened');
    await click('#nav-notebook');await until(()=>document.body.innerText.includes('显色记录 · 五管样本复核'));step('note present after restart');
    for(const view of ['templates','samples','inventory','equipment','guide','settings','backup']){await click('#nav-'+view);await until(`document.documentElement.dataset.workspaceView==='${view}'`);await sleep(380);if(['templates','guide','inventory'].includes(view))await screen('view-'+view);step('open '+view);}
    if(fs.existsSync(path.join(out,'notebooks.zip'))){await p.setInputFiles('#note-backup-file',path.join(out,'notebooks.zip'));await click('#note-action-confirm');await until(()=>document.getElementById('note-backup-status').textContent.includes('已导入 2 条新副本'));step('notebook ZIP restored as two copies');}
    await click('#nav-workbench');await until(()=>!state.busy&&document.documentElement.dataset.workspaceView==='analysis');
    const source=path.join(root,'engine/samples/simulated_tubes_5.png');await p.setInputFiles('#file-input',source);
    await until(()=>!state.busy&&state.asset?.image.filename==='simulated_tubes_5.png');
    await p.evaluate(()=>{const select=document.getElementById('import-kind'); select.value='simulated';select.dispatchEvent(new Event('change'))});await until(()=>state.asset.simulated);await click('#tool-draw');await p.locator('#specimen-canvas').scrollIntoViewIfNeeded();const box=await p.locator('#specimen-canvas').boundingBox();
    const drag=async(x)=>{await p.mouse.move(box.x+box.width*x/1440,box.y+box.height*410/900);await p.mouse.down();await p.mouse.move(box.x+box.width*(x+68)/1440,box.y+box.height*590/900,{steps:12});await p.mouse.up();};
    await drag(191);await click('#tool-draw');await drag(438);await click('#analyze-button');await until(()=>!state.busy&&state.result?.results?.length===2);
    const manual=await p.evaluate(()=>state.result);assert.deepEqual(manual.results[0].rgb,reference.results[0].rgb);assert.deepEqual(manual.results[1].rgb,reference.results[1].rgb);writeJson('manual-import.json',manual);step('manual drag, imported synthetic PNG, two ROI reads');await screen('08-manual');
    await click('#export-top');await click('#note-action-confirm');await until(()=>document.getElementById('export-dialog').open);await p.keyboard.press('Escape');step('imported image saved');
    for(const [width,height] of [[1920,1080],[1600,900],[1440,900],[1366,768],[1280,760],[1024,680]]){await p.setViewportSize({width,height});await sleep(310);const dims=await p.evaluate(()=>({width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth}));step('layout '+JSON.stringify(dims));assert(dims.overflow<2);if(width===1280){await sleep(2700);await screen('09-compact')};}
  }
  assert.deepEqual(a.external,[]);assert.deepEqual(a.errors,[]);assert.deepEqual(a.network.filter(([status])=>status>=400),[]);
 }catch(e){await a.info();await p.keyboard.press('Escape').catch(()=>{});await sleep(200);console.log((await p.locator('body').innerText()).slice(-320));await screen('failure');throw e;}
 finally{log.requests.push(...a.network);log.external.push(...a.external);log.errors.push(...a.errors);let closed=await a.close();step('closed '+closed);writeJson('acceptance.json',log);if(!closed)throw Error('app did not close normally');}
}
(async()=>{if(process.argv[2]){fs.mkdirSync(path.join(profile,'Lab'),{recursive:true});fs.copyFileSync(path.join(__dirname,process.argv[2],'lab.sqlite'),path.join(profile,'Lab/workspace.sqlite'))}else await round(1);await round(2);log.ok=true;log.completed=new Date().toISOString();writeJson('acceptance.json',log);console.log('OK');})().catch(e=>{console.error(e);process.exitCode=1});

