import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,readFileSync,rmSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import vm from 'node:vm';
import {openWorkspace,verifySnapshot} from '../shell/workspace.mjs';
import {notebookDataMatches} from '../engine/src/notebook.mjs';

const projectRoot=resolve(import.meta.dirname,'..');
const reportPath=resolve(projectRoot,'..','reviews','vnext-foundation-regression.json');
const packageInfo=JSON.parse(readFileSync(resolve(projectRoot,'package.json'),'utf8'));
const report={
  schema:'colorlens-vnext-foundation-regression-1',
  generated_at:new Date().toISOString(),
  scope:['W01','W04','W05','W12'],
  candidate:projectRoot,
  baseline:{platform:'Windows',version:packageInfo.version,evidence:resolve(projectRoot,'package.json')},
  isolation:'仅使用临时 SQLite、内置模拟 PNG 和模拟眼镜归档 JSON。候选工程源文件仅作只读调用或契约读取，未写入正式源、正式数据、回退包、release 或真实设备。',
  checks:[],
  unverified:[],
  evidence_paths:{
    test:resolve(projectRoot,'tests/vnext-foundation-regression.test.mjs'),
    workspace:resolve(projectRoot,'shell/workspace.mjs'),
    notebook:resolve(projectRoot,'engine/src/notebook.mjs'),
    analyses:resolve(projectRoot,'engine/src/analyses.mjs'),
    preferences:resolve(projectRoot,'engine/web/workbench-preferences.js'),
    motion:resolve(projectRoot,'engine/web/motion.mjs'),
    webNotebook:resolve(projectRoot,'engine/web/notebook.js'),
    optics:resolve(projectRoot,'engine/web/optics.mjs'),
    app:resolve(projectRoot,'engine/web/app.js'),
    index:resolve(projectRoot,'engine/web/index.html'),
    desktopCss:resolve(projectRoot,'engine/web/desktop.css'),
    opticalCss:resolve(projectRoot,'engine/web/optical-controls.css'),
    spectralCss:resolve(projectRoot,'engine/web/spectral-material.css')
  }
};

const digestBytes=bytes=>createHash('sha256').update(bytes).digest('hex');
const digestFile=file=>digestBytes(readFileSync(file));
const request=(path,payload)=>new Request('colorlens://local'+path,payload===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});

async function call(workspace,path,payload){
  const response=await workspace.handle(request(path,payload));
  let body=null;
  try{body=await response.json();}catch{body=await response.text();}
  return {status:response.status,body};
}

async function api(workspace,path,payload){
  const result=await call(workspace,path,payload);
  assert.equal(result.status,200,JSON.stringify(result.body));
  return result.body;
}

async function expectStatus(workspace,path,payload,status){
  const result=await call(workspace,path,payload);
  assert.equal(result.status,status,`期望 ${status}，实际 ${result.status}：${JSON.stringify(result.body)}`);
  return result.body;
}

async function downloadBytes(workspace,path){
  const response=await workspace.handle(request(path));
  assert.equal(response.status,200);
  return new Uint8Array(await response.arrayBuffer());
}

async function upload(workspace,entry,filename,bytes){
  const content=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
  const hash=digestBytes(content);
  const started=await api(workspace,'/api/files/begin',{id:entry.id,revision:entry.revision,filename,size:content.length,sha256:hash});
  const chunkSize=786432;
  for(let position=0;position<started.chunks;position++){
    const chunk=content.slice(position*chunkSize,Math.min(content.length,(position+1)*chunkSize));
    await api(workspace,'/api/files/chunk',{upload_id:started.id,position,data:Buffer.from(chunk).toString('base64')});
  }
  return {entry:await api(workspace,'/api/files/finish',{upload_id:started.id,revision:entry.revision}),id:started.id,sha256:hash};
}

function check(id,label,fn,evidence=[]){
  return Promise.resolve().then(fn).then(detail=>{
    report.checks.push({id,label,status:'PASS',evidence,detail:detail??null});
    return detail;
  }).catch(error=>{
    report.checks.push({id,label,status:'FAIL',evidence,error:String(error?.stack||error)});
    return undefined;
  });
}

function unverified(id,label,reason,evidence=[]){
  report.unverified.push({id,label,status:'UNVERIFIED',reason,evidence});
}

function lineEvidence(file,patterns){
  const lines=readFileSync(file,'utf8').split(/\r?\n/);
  return patterns.map(pattern=>{
    const index=lines.findIndex(line=>line.includes(pattern));
    return {pattern,line:index<0?null:index+1};
  });
}

function makeStorage(initial=new Map()){
  return {
    getItem(key){return initial.has(key)?initial.get(key):null;},
    setItem(key,value){initial.set(key,String(value));},
    removeItem(key){initial.delete(key);},
    clear(){initial.clear();},
    _map:initial
  };
}

function makeEventTarget(){
  const listeners=new Map();
  return {
    addEventListener(type,listener){if(!listeners.has(type))listeners.set(type,new Set());listeners.get(type).add(listener);},
    dispatch(type,event={}){for(const listener of listeners.get(type)||[])listener(event);},
    _listeners:listeners
  };
}

function runPreferences(storageMap,recentRoute,hash='#analysis'){
  const source=readFileSync(join(projectRoot,'engine/web/workbench-preferences.js'),'utf8');
  const storage=makeStorage(storageMap);
  if(recentRoute!==undefined)storage.setItem('colorlens.workbench.recent-route',recentRoute);
  const root={dataset:{workspaceView:'analysis'}};
  const meta={content:'',setAttribute(_name,value){this.content=value;}};
  const location={hash};
  const history={
    pushState(_state,_title,url){location.hash=String(url).includes('#')?String(url).slice(String(url).indexOf('#')):location.hash;},
    replaceState(_state,_title,url){location.hash=String(url).includes('#')?String(url).slice(String(url).indexOf('#')):location.hash;}
  };
  const documentTarget=makeEventTarget();
  const windowTarget=makeEventTarget();
  const mediaCache=new Map();
  const matchMedia=query=>{
    if(!mediaCache.has(query)){
      const matches=query.includes('min-width:1600px')&&!query.includes('max-width')||query.includes('prefers-color-scheme: dark')&&false;
      mediaCache.set(query,{matches,addEventListener(){},removeEventListener(){}});
    }
    return mediaCache.get(query);
  };
  const context={
    document:{
      documentElement:root,
      hidden:false,
      querySelector(selector){return selector==='meta[name="theme-color"]'?meta:null;},
      getElementById(){return null;},
      ...documentTarget
    },
    window:{history,location,innerWidth:1920,...windowTarget},
    history,location,localStorage:storage,matchMedia,
    innerWidth:1920,setTimeout,clearTimeout,
    MutationObserver:class{observe(){}disconnect(){}},
    console
  };
  vm.runInNewContext(source,context,{filename:join(projectRoot,'engine/web/workbench-preferences.js')});
  return {preferences:context.window.ColorLensWorkbenchPreferences,storage,root,location,meta,context};
}

function makeControl(value){
  const target=makeEventTarget();
  return {value,checked:Boolean(value),...target};
}

function runMotion(storageMap){
  const source=readFileSync(join(projectRoot,'engine/web/motion.mjs'),'utf8').replaceAll('export function ','function ');
  const storage=makeStorage(storageMap);
  const root={dataset:{}};
  const controls={
    preference:makeControl('system'),
    decoration:makeControl(true),
    status:{textContent:''}
  };
  const documentTarget=makeEventTarget();
  const windowTarget=makeEventTarget();
  const media={matches:false,addEventListener(){},removeEventListener(){}};
  const context={
    document:{
      documentElement:root,
      hidden:false,
      querySelectorAll(){return [];},
      getElementById(id){return id==='motion-preference'?controls.preference:id==='motion-decoration'?controls.decoration:id==='motion-status'?controls.status:null;},
      ...documentTarget
    },
    window:{...windowTarget},
    localStorage:storage,matchMedia:()=>media,setTimeout,clearTimeout,console
  };
  vm.runInNewContext(source+'\nthis.__motion={mountMotionSettings,applyPreference};',context,{filename:join(projectRoot,'engine/web/motion.mjs')});
  context.__motion.mountMotionSettings();
  return {storage,root,controls,context};
}

function entryProjection(entry){
  return {id:entry.id,revision:entry.revision,data:entry.data,attachments:entry.attachments,events:entry.events,analyses:entry.analyses};
}

function archiveProjection(archive){
  return {entry:entryProjection(archive.entry),revisions:archive.revisions,analyses:archive.analyses};
}

async function loadPersisted(workspace,entryA,entryB,snapshotId){
  const A=await api(workspace,'/api/notebook/entry/'+entryA.id);
  const B=await api(workspace,'/api/notebook/entry/'+entryB.id);
  const archive=await api(workspace,'/api/notebook/archive/'+entryB.id);
  const snapshot=await api(workspace,'/api/restore',{id:snapshotId});
  return {A:entryProjection(A),B:entryProjection(B),archive:archiveProjection(archive),snapshot};
}

test('ColorLens VNext W01/W04/W05/W12 隔离回归',async()=>{
  const tempRoot=mkdtempSync(join(tmpdir(),'colorlens-vnext-foundation-'));
  const database=join(tempRoot,'isolated.sqlite');
  let workspace=null;
  let fatal=null;
  const state={};
  try{
    await check('SETUP-ISOLATED-WORKSPACE','建立独立 SQLite 工作区',async()=>{
      workspace=openWorkspace(database);
      const png=new Uint8Array(readFileSync(join(projectRoot,'bundle/samples/simulated_tubes_5.png')));
      state.png=png;
      state.pngHash=digestBytes(png);
      state.pngWidth=Buffer.from(png).readUInt32BE(16);
      state.pngHeight=Buffer.from(png).readUInt32BE(20);
      state.assayCatalog=(await api(workspace,'/api/assays')).assays;
      state.photoAssay=state.assayCatalog.find(assay=>assay.photo_allowed);
      assert.ok(state.photoAssay,'没有可用于模拟照片快照的照片方法。');
      state.entryA=await api(workspace,'/api/notebook/create',{data:{title:'隔离同名实验',date:'2026-12-23',kind:'research',tags:['模拟数据'],body:'甲实验初始记录'}});
      state.entryB=await api(workspace,'/api/notebook/create',{data:{title:'隔离同名实验',date:'2026-12-23',kind:'research',tags:['模拟数据'],body:'乙实验初始记录'}});
      assert.notEqual(state.entryA.id,state.entryB.id);
      assert.equal(state.entryA.data.title,state.entryB.data.title);
      return {entryA:state.entryA.id,entryB:state.entryB.id,photoAssay:state.photoAssay.id};
    },[report.evidence_paths.workspace]);

    if(!workspace){
      unverified('DEPENDENCY-ALL','后续隔离回归','独立工作区未能建立，无法安全执行依赖检查。',[database]);
    }else{
      await check('W01-W04-ENTRY-ID','同名实验按 entry_id 区分',async()=>{
        assert.notEqual(state.entryA.id,state.entryB.id);
        assert.equal(state.entryA.data.title,state.entryB.data.title);
        const listed=await api(workspace,'/api/notebook');
        assert.deepEqual(new Set(listed.entries.map(entry=>entry.id)),new Set([state.entryA.id,state.entryB.id]));
        return {sameTitle:state.entryA.data.title,entryIds:[state.entryA.id,state.entryB.id]};
      },[report.evidence_paths.workspace,report.evidence_paths.notebook]);

      await check('W04-ARCHIVE-OWNERSHIP','模拟眼镜归档附件只属于当前实验',async()=>{
        const archiveA=Buffer.from(JSON.stringify({schema:'colorlens-glasses-archive-sim-1',entry_id:state.entryA.id,source:'模拟眼镜归档',frames:[]}));
        const archiveB=Buffer.from(JSON.stringify({schema:'colorlens-glasses-archive-sim-1',entry_id:state.entryB.id,source:'模拟眼镜归档',frames:[]}));
        state.entryA=await api(workspace,'/api/notebook/entry/'+state.entryA.id);
        state.entryB=await api(workspace,'/api/notebook/entry/'+state.entryB.id);
        state.archiveA=(await upload(workspace,state.entryA,'glasses-archive-A.json',archiveA)).id;
        state.entryA=await api(workspace,'/api/notebook/entry/'+state.entryA.id);
        state.archiveB=(await upload(workspace,state.entryB,'glasses-archive-B.json',archiveB)).id;
        state.entryB=await api(workspace,'/api/notebook/entry/'+state.entryB.id);
        const aBytes=JSON.parse(new TextDecoder().decode(await downloadBytes(workspace,'/api/notebook/attachment/'+state.archiveA)));
        const bBytes=JSON.parse(new TextDecoder().decode(await downloadBytes(workspace,'/api/notebook/attachment/'+state.archiveB)));
        assert.equal(aBytes.entry_id,state.entryA.id);
        assert.equal(bBytes.entry_id,state.entryB.id);
        assert.equal(state.entryA.attachments.filter(item=>item.filename.endsWith('.json')).length,1);
        assert.equal(state.entryB.attachments.filter(item=>item.filename.endsWith('.json')).length,1);
        assert.notEqual(state.archiveA,state.archiveB);
        return {archiveA:state.archiveA,archiveB:state.archiveB};
      },[report.evidence_paths.workspace,report.evidence_paths.notebook]);

      await check('W04-IMAGE-OWNERSHIP','换图后原始图片只写入当前实验',async()=>{
        state.entryA=await api(workspace,'/api/notebook/entry/'+state.entryA.id);
        state.entryB=await api(workspace,'/api/notebook/entry/'+state.entryB.id);
        state.imageA=(await upload(workspace,state.entryA,'glasses-frame-A.png',state.png)).id;
        state.entryA=await api(workspace,'/api/notebook/entry/'+state.entryA.id);
        state.imageB=(await upload(workspace,state.entryB,'glasses-frame-B.png',state.png)).id;
        state.entryB=await api(workspace,'/api/notebook/entry/'+state.entryB.id);
        assert.ok(state.entryA.attachments.some(item=>item.id===state.imageA&&item.entry_id===state.entryA.id));
        assert.ok(state.entryB.attachments.some(item=>item.id===state.imageB&&item.entry_id===state.entryB.id));
        assert.ok(!state.entryA.attachments.some(item=>item.id===state.imageB));
        assert.ok(!state.entryB.attachments.some(item=>item.id===state.imageA));
        return {entryARevision:state.entryA.revision,entryBRevision:state.entryB.revision,imageA:state.imageA,imageB:state.imageB};
      },[report.evidence_paths.workspace,report.evidence_paths.notebook]);

      const roi={id:'R1',shape:'rectangle',x:100,y:100,w:240,h:200,label:'模拟样本 1',role:'sample'};
      state.photoResult={
        analysis_type:'photo',algorithm:'browser-srgb-lab-de00-1',simulated:true,
        image:{sha256:state.pngHash,width:state.pngWidth,height:state.pngHeight,filename:'glasses-frame-B.png',has_icc_profile:false,color_management:{label:'模拟 sRGB'}},
        rois:[roi],control_id:null,parameters:{inset:.1,min_pixels:400,clip_warning:.05},
        results:[{id:'R1',status:'ok',warnings:[],rgb:[100,120,140],hsv:[210,29,55],lab:[48,0,0],delta_e:null,pixels:48000,clipped:0}],
        measurement:'photo'
      };
      state.snapshotId='a'.repeat(32);
      state.snapshotPayload=()=>({
        save_id:state.snapshotId,entry_id:state.entryB.id,entry_revision:state.entryB.revision,
        original_attachment_id:state.imageB,assay_id:state.photoAssay.id,mode:'research',
        experiment:{name:state.entryB.data.title,notes:'乙实验快照备注'},result:state.photoResult
      });
      state.snapshotRequest=state.snapshotPayload();

      await check('W05-SNAPSHOT-OWNERSHIP','分析快照只写入当前实验',async()=>{
        const saved=await api(workspace,'/api/analysis/photo',state.snapshotRequest);
        assert.equal(saved.id,state.snapshotId);
        assert.equal(saved.entry_id,state.entryB.id);
        state.snapshotReceipt=saved;
        state.entryB=await api(workspace,'/api/notebook/entry/'+state.entryB.id);
        state.entryA=await api(workspace,'/api/notebook/entry/'+state.entryA.id);
        assert.equal(state.entryB.analyses.length,1);
        assert.equal(state.entryA.analyses.length,0);
        assert.equal(state.entryB.analyses[0].record_id,state.snapshotId);
        return {snapshotId:saved.id,entryId:saved.entry_id,entryAAnalyses:state.entryA.analyses.length,entryBAnalyses:state.entryB.analyses.length};
      },[report.evidence_paths.workspace,report.evidence_paths.analyses]);

      await check('W05-IDEMPOTENT-RECEIPT','相同保存编号重试只返回原快照',async()=>{
        const retry=await api(workspace,'/api/analysis/photo',state.snapshotRequest);
        state.entryB=await api(workspace,'/api/notebook/entry/'+state.entryB.id);
        assert.equal(retry.id,state.snapshotId);
        assert.equal(retry.entry_id,state.entryB.id);
        assert.equal(state.entryB.analyses.length,1);
        return {sameId:retry.id,analysisCount:state.entryB.analyses.length};
      },[report.evidence_paths.analyses]);

      await check('W04-CROSS-ATTACHMENT-REJECT','把甲实验图片用于乙实验时拒绝写入',async()=>{
        const cross={...state.snapshotRequest,save_id:'b'.repeat(32),entry_revision:state.entryB.revision,original_attachment_id:state.imageA};
        const body=await expectStatus(workspace,'/api/analysis/photo',cross,400);
        state.entryA=await api(workspace,'/api/notebook/entry/'+state.entryA.id);
        state.entryB=await api(workspace,'/api/notebook/entry/'+state.entryB.id);
        assert.equal(state.entryA.analyses.length,0);
        assert.equal(state.entryB.analyses.length,1);
        return {error:body.error,entryAAnalyses:state.entryA.analyses.length,entryBAnalyses:state.entryB.analyses.length};
      },[report.evidence_paths.analyses,report.evidence_paths.notebook]);

      await check('W01-UNSAVED-FAILURE-PRESERVES-INPUT','旧版本保存失败时不覆盖当前输入',async()=>{
        const savedBeforeNote=state.entryB;
        const currentDraft={...savedBeforeNote.data,body:'乙实验 · 新输入保留'};
        const before=JSON.stringify(currentDraft);
        state.entryB=await api(workspace,'/api/notebook/save',{id:state.entryB.id,revision:state.entryB.revision,data:{...state.entryB.data,body:'乙实验 · 已确认备注'}});
        const response=await expectStatus(workspace,'/api/notebook/save',{id:state.entryB.id,revision:savedBeforeNote.revision,data:currentDraft},409);
        assert.equal(JSON.stringify(currentDraft),before);
        const after=await api(workspace,'/api/notebook/entry/'+state.entryB.id);
        assert.equal(after.data.body,'乙实验 · 已确认备注');
        assert.notEqual(after.data.body,currentDraft.body);
        assert.match(response.error,/其他窗口修改|已在其他窗口更新|记录已在其他窗口修改/);
        state.entryB=after;
        return {staleRevision:savedBeforeNote.revision,currentRevision:after.revision,error:response.error};
      },[report.evidence_paths.workspace,report.evidence_paths.notebook]);

      await check('W05-STALE-SNAPSHOT-REJECT','旧实验版本不能提交新的快照',async()=>{
        const stale={...state.snapshotRequest,save_id:'c'.repeat(32),entry_revision:state.entryB.revision-1};
        const body=await expectStatus(workspace,'/api/analysis/photo',stale,409);
        const after=await api(workspace,'/api/notebook/entry/'+state.entryB.id);
        assert.equal(after.analyses.length,1);
        assert.match(body.error,/其他窗口|已在其他窗口|记录已变更/);
        return {error:body.error,analysisCount:after.analyses.length,currentRevision:after.revision};
      },[report.evidence_paths.analyses,report.evidence_paths.notebook]);

      await check('W05-OLD-RECEIPT-CANNOT-CROSS-ENTRY','旧乙回执不能在甲实验上被确认',async()=>{
        const crossReceipt={...state.snapshotRequest,entry_id:state.entryA.id,entry_revision:state.entryA.revision,original_attachment_id:state.imageA};
        const body=await expectStatus(workspace,'/api/analysis/photo',crossReceipt,409);
        const A=await api(workspace,'/api/notebook/entry/'+state.entryA.id);
        const B=await api(workspace,'/api/notebook/entry/'+state.entryB.id);
        assert.equal(A.analyses.length,0);
        assert.equal(B.analyses.length,1);
        assert.notEqual(state.snapshotReceipt.entry_id,A.id);
        return {oldReceiptEntry:state.snapshotReceipt.entry_id,currentEntry:A.id,error:body.error};
      },[report.evidence_paths.analyses,report.evidence_paths.notebook]);

      await check('W05-LOST-RESPONSE-MATCH','丢失回执时只接受同对象同内容的回读',async()=>{
        const B=await api(workspace,'/api/notebook/entry/'+state.entryB.id);
        assert.equal(notebookDataMatches(B,B.data),true);
        assert.equal(notebookDataMatches(B,{...B.data,body:'另一个未保存输入'}),false);
        return {sameData:true,changedData:false,entryId:B.id,revision:B.revision};
      },[report.evidence_paths.notebook]);

      await check('RESTART-READBACK','重新打开隔离数据库后对象、附件、快照和归档一致',async()=>{
        const before=await loadPersisted(workspace,state.entryA,state.entryB,state.snapshotId);
        await workspace.close();workspace=null;
        const verified=verifySnapshot(database);
        assert.equal(verified.entries,2);
        assert.equal(verified.analyses,1);
        assert.equal(verified.attachments,4);
        workspace=openWorkspace(database);
        const after=await loadPersisted(workspace,state.entryA,state.entryB,state.snapshotId);
        assert.deepEqual(after,before);
        await workspace.close();workspace=null;
        workspace=openWorkspace(database);
        const second=await loadPersisted(workspace,state.entryA,state.entryB,state.snapshotId);
        assert.deepEqual(second,before);
        return {entries:verified.entries,attachments:verified.attachments,analyses:verified.analyses,restarts:2};
      },[report.evidence_paths.workspace,report.evidence_paths.analyses]);

      await check('READONLY-DATABASE-INTEGRITY','只读数据库完整性与对象归属一致',async()=>{
        if(workspace){await workspace.close();workspace=null;}
        const beforeDigest=digestFile(database);
        const db=new DatabaseSync(database,{readOnly:true});
        let files,analyses,orphanChunks,integrity,foreign;
        try{
          db.exec('PRAGMA query_only=ON;');
          integrity=db.prepare('PRAGMA integrity_check').get().integrity_check;
          foreign=db.prepare('PRAGMA foreign_key_check').all();
          files=db.prepare('SELECT id,entry_id,filename,size,sha256,ready FROM files WHERE ready=1 ORDER BY entry_id,filename').all();
          analyses=db.prepare('SELECT id,entry_id,data,sha256 FROM analyses ORDER BY id').all();
          orphanChunks=db.prepare('SELECT COUNT(*) AS count FROM file_chunks WHERE file_id NOT IN (SELECT id FROM files)').get().count;
          assert.equal(integrity,'ok');
          assert.deepEqual(foreign,[]);
          assert.equal(orphanChunks,0);
          assert.equal(files.length,4);
          assert.equal(files.filter(row=>row.entry_id===state.entryA.id).length,2);
          assert.equal(files.filter(row=>row.entry_id===state.entryB.id).length,2);
          assert.ok(files.find(row=>row.id===state.archiveA&&row.entry_id===state.entryA.id));
          assert.ok(files.find(row=>row.id===state.archiveB&&row.entry_id===state.entryB.id));
          assert.ok(files.find(row=>row.id===state.imageA&&row.entry_id===state.entryA.id));
          assert.ok(files.find(row=>row.id===state.imageB&&row.entry_id===state.entryB.id));
          assert.equal(analyses.length,1);
          assert.equal(analyses[0].id,state.snapshotId);
          assert.equal(analyses[0].entry_id,state.entryB.id);
          assert.equal(analyses[0].sha256,digestBytes(Buffer.from(analyses[0].data)));
          for(const row of files){
            const chunks=db.prepare('SELECT data FROM file_chunks WHERE file_id=? ORDER BY position').all(row.id);
            const bytes=Buffer.concat(chunks.map(chunk=>Buffer.from(chunk.data,'base64')));
            assert.equal(bytes.length,row.size);
            assert.equal(digestBytes(bytes),row.sha256);
          }
        }finally{db.close();}
        assert.equal(digestFile(database),beforeDigest);
        return {integrity,foreignKeys:foreign.length,files:files.length,analyses:analyses.length,orphanChunks};
      },[report.evidence_paths.workspace]);

      await check('W12-PREFERENCES-READBACK','主题、导航布局和最近页面可以回读',async()=>{
        const storage=new Map();
        const route='entry/'+'d'.repeat(32);
        const first=runPreferences(storage,route,'#analysis');
        assert.equal(first.location.hash,'#'+route);
        first.preferences.setTheme('dark');
        first.preferences.setNav('collapsed');
        assert.equal(first.preferences.theme,'dark');
        assert.equal(first.preferences.navMode,'collapsed');
        const second=runPreferences(storage,undefined,'#analysis');
        assert.equal(second.location.hash,'#'+route);
        assert.equal(second.preferences.theme,'dark');
        assert.equal(second.preferences.navMode,'collapsed');
        assert.equal(second.root.dataset.workbenchTheme,'dark');
        assert.equal(second.root.dataset.workbenchNav,'collapsed');
        assert.equal(second.storage.getItem('colorlens.workbench.recent-route'),route);
        return {route,theme:second.preferences.theme,navMode:second.preferences.navMode,workbenchTheme:second.root.dataset.workbenchTheme,workbenchNav:second.root.dataset.workbenchNav};
      },[report.evidence_paths.preferences]);

      await check('W12-THEME-SCHEDULE-READBACK','主题切换时段可以保存和回读',async()=>{
        const storage=new Map();
        const first=runPreferences(storage,'settings','#analysis');
        assert.equal(first.preferences.setSchedule('08:15','20:45'),true);
        assert.equal(first.preferences.schedule.lightAt,'08:15');
        assert.equal(first.preferences.schedule.darkAt,'20:45');
        const second=runPreferences(storage,undefined,'#analysis');
        assert.equal(second.preferences.schedule.lightAt,'08:15');
        assert.equal(second.preferences.schedule.darkAt,'20:45');
        assert.equal(second.preferences.setSchedule('08:15','08:15'),false);
        return {schedule:second.preferences.schedule,invalidScheduleRejected:true};
      },[report.evidence_paths.preferences]);

      await check('W12-MOTION-PREFERENCE-READBACK','动效偏好和装饰动画偏好可以回读',async()=>{
        const storage=new Map();
        const first=runMotion(storage);
        first.controls.preference.value='reduced';
        first.controls.preference.dispatch('change');
        first.controls.decoration.checked=false;
        first.controls.decoration.dispatch('change');
        assert.equal(first.root.dataset.motion,'reduced');
        assert.equal(first.root.dataset.motionDecoration,'off');
        const second=runMotion(storage);
        assert.equal(second.root.dataset.motion,'reduced');
        assert.equal(second.root.dataset.motionDecoration,'off');
        assert.equal(second.controls.preference.value,'reduced');
        assert.equal(second.controls.decoration.checked,false);
        return {motion:second.root.dataset.motion,motionDecoration:second.root.dataset.motionDecoration,preference:second.controls.preference.value,decoration:second.controls.decoration.checked};
      },[report.evidence_paths.motion]);

      await check('UNSAVED-SOURCE-GUARDS','未保存状态、失败保留输入和旧回执保护具备可测源代码契约',async()=>{
        const notebook=readFileSync(report.evidence_paths.webNotebook,'utf8');
        const optics=readFileSync(report.evidence_paths.optics,'utf8');
        const app=readFileSync(report.evidence_paths.app,'utf8');
        const index=readFileSync(report.evidence_paths.index,'utf8');
        assert.match(index,/id="note-save-state"[^>]*data-phase="saved"[^>]*role="status"/);
        for(const text of [
          'byId("note-form").addEventListener("input", markDirty)',
          'notes.dirty = true',
          'saveStatus("有未保存的修改…", false, "pending")',
          'saveStatus("未保存，请勿关闭 · " + error.message, true)',
          'if (notes.entry?.id !== entryId) return;',
          'if (notes.generation === generation) notes.dirty = false'
        ])assert.ok(notebook.includes(text),`缺少 notebook 契约：${text}`);
        for(const text of [
          'const dirty=()=>unfiled||rows.length>savedRows||el(\'note\').value!==noteSaved;',
          'if(!sameTarget())return;',
          'const unchanged=()=>intent===selection',
          'el(\'size\').onchange=()=>{if(held){unfiled=true;targetHint();}'
        ])assert.ok(optics.includes(text),`缺少 optics 契约：${text}`);
        for(const text of [
          'byId("inset-range").oninput = () => {byId("inset-label").textContent = `${byId("inset-range").value}%`; invalidate();};',
          'function invalidate(message = "区域或参数已修改，请重新分析。")',
          'state.savedId = state.savedEntryId = null;'
        ])assert.ok(app.includes(text),`缺少 app 契约：${text}`);
        return {
          notebook:lineEvidence(report.evidence_paths.webNotebook,['byId("note-form").addEventListener("input", markDirty)','saveStatus("有未保存的修改…", false, "pending")','saveStatus("未保存，请勿关闭 · " + error.message, true)','if (notes.entry?.id !== entryId) return;']),
          optics:lineEvidence(report.evidence_paths.optics,['const dirty=()=>unfiled||rows.length>savedRows||el(\'note\').value!==noteSaved;','const unchanged=()=>intent===selection']),
          app:lineEvidence(report.evidence_paths.app,['function invalidate(message = "区域或参数已修改，请重新分析。")','state.savedId = state.savedEntryId = null;']),
          dom:lineEvidence(report.evidence_paths.index,['id="note-save-state"'])
        };
      },[report.evidence_paths.notebook,report.evidence_paths.optics,report.evidence_paths.app,report.evidence_paths.index]);

      await check('DOM-HIGHLIGHT-BOUNDARY-CONTRACT','高光层存在 DOM 边界契约',async()=>{
        const desktop=readFileSync(report.evidence_paths.desktopCss,'utf8');
        const optical=readFileSync(report.evidence_paths.spectralCss,'utf8');
        assert.match(desktop,/#lens \[data-spectral-light\] \{ position:relative !important; isolation:isolate; \}/);
        assert.match(desktop,/#lens \[data-spectral-light\] > \.spectral-hover-layer \{ inset:0; overflow:clip; \}/);
        assert.match(optical,/\.spectral-hover-layer\s*\{[\s\S]*?position:absolute;[\s\S]*?inset:0;[\s\S]*?pointer-events:none;/);
        return {type:'DOM/CSS boundary evidence only',desktop:lineEvidence(report.evidence_paths.desktopCss,['#lens [data-spectral-light] { position:relative !important; isolation:isolate;','#lens [data-spectral-light] > .spectral-hover-layer { inset:0; overflow:clip;']),optical:lineEvidence(report.evidence_paths.spectralCss,['.spectral-hover-layer {','pointer-events:none;'])};
      },[report.evidence_paths.desktopCss,report.evidence_paths.spectralCss]);
    }

    unverified('ELECTRON-UI-RENDER','未保存状态在实际界面中的即时呈现','本轮没有可用 Electron/浏览器自动化驱动，已验证源代码契约和 DOM 节点存在，未宣称视觉或事件实测通过。',[report.evidence_paths.index,report.evidence_paths.notebook,report.evidence_paths.optics]);
    unverified('HIGHLIGHT-VISUAL','高光层在实际窗口中的边界、缩放和透明度视觉表现','只核对了 DOM/CSS 边界契约，没有把静态 CSS 当作视觉实测。',[report.evidence_paths.desktopCss,report.evidence_paths.opticalCss]);
    unverified('REAL-GLASSES','真实眼镜采集与真实录像','本轮只使用模拟归档 JSON 和内置模拟 PNG，未连接眼镜、未读取真实录像。',[report.evidence_paths.optics]);
    unverified('FORCE-RECOVERY','强退、断电和未提交草稿恢复','本轮只验证正常关闭后的隔离 SQLite 重开回读。',[report.evidence_paths.workspace]);
  }catch(error){
    fatal=error;
    report.fatal=String(error?.stack||error);
  }finally{
    try{if(workspace)await workspace.close();}catch(error){report.cleanup_error=String(error?.stack||error);}
    try{mkdirSync(resolve(projectRoot,'..','reviews'),{recursive:true});}catch(error){report.report_directory_error=String(error?.stack||error);}
    const all=[...report.checks,...report.unverified];
    report.summary={
      pass:all.filter(item=>item.status==='PASS').length,
      fail:all.filter(item=>item.status==='FAIL').length,
      unverified:all.filter(item=>item.status==='UNVERIFIED').length,
      measured:report.checks.length,
      total:all.length
    };
    report.verdict=report.summary.fail?'FAIL':'PASS_WITH_UNVERIFIED_SCOPE';
    try{writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n','utf8');}catch(error){report.report_write_error=String(error?.stack||error);}
    try{rmSync(tempRoot,{recursive:true,force:true});}catch(error){report.temp_cleanup_error=String(error?.stack||error);}
  }
  if(fatal)throw fatal;
  const failures=report.checks.filter(item=>item.status==='FAIL');
  assert.deepEqual(failures,[],`独立回归存在失败项，详见 ${reportPath}`);
});
