import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import vm from 'node:vm';

const root=resolve(import.meta.dirname,'..');
const read=relative=>readFileSync(resolve(root,relative),'utf8');
const source={
  index:read('engine/web/index.html'),
  research:read('engine/web/research-workbench.js'),
  notebook:read('engine/web/notebook.js'),
  preferences:read('engine/web/workbench-preferences.js'),
  analysis:read('engine/web/analysis-view.mjs'),
  snapshots:read('engine/web/snapshot-library.mjs')
};

function eventTarget(){
  const listeners=new Map();
  return {
    addEventListener(type,listener){if(!listeners.has(type))listeners.set(type,new Set());listeners.get(type).add(listener);},
    dispatch(type,event={}){for(const listener of listeners.get(type)||[])listener(event);},
    _listeners:listeners
  };
}

function runPreferences(recentRoute,hash='#analysis'){
  const storageMap=new Map();
  if(recentRoute)storageMap.set('colorlens.workbench.recent-route',recentRoute);
  const storage={
    getItem(key){return storageMap.has(key)?storageMap.get(key):null;},
    setItem(key,value){storageMap.set(key,String(value));},
    removeItem(key){storageMap.delete(key);}
  };
  const rootNode={dataset:{workspaceView:'analysis'}};
  const location={hash};
  const documentTarget=eventTarget();
  const windowTarget=eventTarget();
  const meta={content:'',setAttribute(_name,value){this.content=value;}};
  const history={
    pushState(_state,_title,url){if(String(url).includes('#'))location.hash=String(url).slice(String(url).indexOf('#'));},
    replaceState(_state,_title,url){if(String(url).includes('#'))location.hash=String(url).slice(String(url).indexOf('#'));}
  };
  const media={matches:false,addEventListener(){},removeEventListener(){}};
  const context={
    document:{
      documentElement:rootNode,
      hidden:false,
      querySelector(selector){return selector==='meta[name="theme-color"]'?meta:null;},
      getElementById(){return null;},
      ...documentTarget
    },
    window:{history,location,innerWidth:1920,...windowTarget},
    history,location,localStorage:storage,matchMedia:()=>media,
    innerWidth:1920,setTimeout,clearTimeout,
    MutationObserver:class{observe(){}disconnect(){}},
    console
  };
  vm.runInNewContext(source.preferences,context,{filename:resolve(root,'engine/web/workbench-preferences.js')});
  return {location,preferences:context.window.ColorLensWorkbenchPreferences};
}

test('导航入口、返回和最近路由都包含课题工作台',()=>{
  assert.match(source.index,/id="nav-project-workbench"/);
  assert.match(source.index,/id="pwb-back-notebook"[^>]+href="#notebook"/);
  assert.ok(source.research.includes('window.ColorLensNotebook.enterTool("project-workbench")'));
  assert.match(source.notebook,/setRoute\(name\);\s+view\(name\);/);
  assert.match(source.notebook,/target\[0\] === "project-workbench"/);
  assert.match(source.notebook,/window\.ColorLensProjectWorkbench\?\.open/);
  assert.match(source.preferences,/project-workbench/);
  const restored=runPreferences('project-workbench','#analysis');
  assert.equal(restored.location.hash,'#project-workbench');
});

test('课题工作台保护未保存输入并让旧响应失效',()=>{
  for(const text of [
    'function hasDirtyInput() {return state.projectDirty||state.childDirty;}',
    'async function confirmDiscard()',
    'if(hasDirtyInput()&&!await confirmDiscard())',
    'if(!await confirmDiscard())return;',
    'const preserve=Boolean(project&&state.projectDirty);',
    'const select=byId("pwb-event-individual"),previous=select.value,preserve=Boolean(state.childDirty);',
    'state.serial++',
    'page.hidden=true',
    'for(const type of ["input","change"]) byId(id).addEventListener(type,setProjectDirty);',
    'for(const type of ["input","change"]) byId(id).addEventListener(type,setChildDirty);'
  ]) assert.ok(source.research.includes(text),`缺少工作台保护契约：${text}`);
});

test('复盘选择变化和迟到响应不会覆盖当前选择',()=>{
  assert.match(source.research,/const selectionKey=JSON\.stringify\(state\.reviewSelection\)/);
  assert.match(source.research,/JSON\.stringify\(collectSelection\(\)\)!==selectionKey/);
  assert.match(source.research,/if\(changed&&state\.review\)\{state\.review=null/);
  assert.match(source.research,/function invalidateReview\(/);
  assert.match(source.research,/byId\("pwb-review-save"\)\.disabled=!state\.review/);
});

test('分析视图和快照库保留对象票据与异步序列保护',()=>{
  assert.match(source.analysis,/let current=null,sequence=0/);
  assert.match(source.analysis,/const ticket=\+\+sequence/);
  assert.match(source.analysis,/if\(ticket!==sequence\|\|view\.hidden\)return/);
  assert.match(source.analysis,/if\(current\?\.id===id\)status\.textContent/);
  assert.match(source.snapshots,/let records=\[\],sequence=0,compareSequence=0/);
  assert.match(source.snapshots,/const ticket=\+\+compareSequence/);
  assert.match(source.snapshots,/if\(ticket!==compareSequence\)return/);
  assert.match(source.snapshots,/sequence\+\+;records=\[\]/);
});

test('模拟数据标识、本机保存状态和隔离提示仍在界面契约中',()=>{
  for(const text of [
    'id="source-badge">模拟数据',
    'id="demo-notice"',
    'value="simulated">模拟 / 演示图片',
    'id="instrument-simulated"',
    'id="note-save-state" data-phase="saved" role="status"',
    '当前功能只写入这台 Windows 用户的本机实验库',
    '不调用真实外部模型'
  ]) assert.ok(source.index.includes(text),`缺少模拟/保存状态契约：${text}`);
  assert.match(source.snapshots,/record\.simulated\?["']模拟数据["']:["']实际数据["']/,'快照库缺少模拟数据标识契约');
  assert.match(source.analysis,/result\.simulated\?'模拟数据 · '/);
});
