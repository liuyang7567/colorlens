import {base64} from '../src/common.mjs';
import {AppError,check,body,json,now,uid} from '../src/common.mjs';
import {notebookRoute,upload} from '../src/notebook.mjs';
import {analysisRoute} from '../src/analyses.mjs';
import {templatesRoute} from '../src/templates.mjs';
import {samplesRoute} from '../src/samples.mjs';
import {inventoryRoute} from '../src/inventory.mjs';
import {equipmentRoute} from '../src/equipment.mjs';

const tools=new Map([['templates',templatesRoute],['samples',samplesRoute],['equipment',equipmentRoute],['inventory',inventoryRoute]]);
const notebookRead=/^\/api\/notebook(?:\/(?:info|backup-index|(?:attachment|preview|history|entry|archive)\/[a-f0-9]{32}|revision\/[a-f0-9]{32}\/\d+))?$/;
const notebookWrite=/^\/api\/notebook\/(?:create|save|event|action|duplicate)$/;
const analysisRead=/^\/api\/(?:assays|records|analysis\/thumbnail\/[a-f0-9]{32}|notebook\/analysis\/[a-f0-9]{32})$/;
const analysisWrite=/^\/api\/(?:restore|analysis\/photo|instrument\/(?:demo|analyze|export))$/;
const fileWrite=/^\/api\/files\/(?:begin|chunk|finish|cancel)$/;


const native=window.LabDevice;
function call(type,statements){
  const result=JSON.parse(native.database(type,JSON.stringify(statements)));
  if(result.error)throw new Error(result.error);
  return result.value;
}
const DB={
  prepare(sql){
    return {sql,args:[],bind(...args){this.args=args;return this;},
      first(){return call('first',[this])[0]??null;},
      all(){return {results:call('all',[this])};},
      run(){return call('write',[this])[0];}
    };
  },
  batch(items){return call('write',items);}
};
function openWorkspace(){
  const env={DB},user=DB.prepare('SELECT id,username,role FROM users JOIN desktop_workspace ON owner=id WHERE singleton=1 AND disabled=0').first();
  check(user,'无法读取实验库');
  // Serialize operations so a native backup never sees half of one request.
  let tail=Promise.resolve(),closing=false;
  function queue(run){
    if(closing)return Promise.reject(Error('正在关闭工作区'));
    const job=tail.then(run);tail=job.catch(()=>{});return job;
  }
  async function dispatch(request){
    const url=new URL(request.url),path=url.pathname,post=request.method==='POST';
    check(url.origin===location.origin&&!url.username&&!url.password,'工作区地址无效。',403);
    check(post||request.method==='GET','请求方式无效。',405);
    const payload=post?await body(request,path==='/api/files/chunk'?1100000:500000):undefined;
    if(!post&&path==='/api/workspace')return json({user});
    if(post&&fileWrite.test(path))return json(await upload(env,user,path,payload));
    if((post?notebookWrite:notebookRead).test(path))return notebookRoute(env,user,request,path,payload,url);
    if((post?analysisWrite:analysisRead).test(path))return analysisRoute(env,user,path,payload);
    const match=/^\/api\/(templates|samples|inventory|equipment)(\/[a-z-]+)?$/.exec(path);
    if(match&&Boolean(match[2])===post){
      check(!payload?.team_id,'仅支持本机个人台账。');return tools.get(match[1])(env,user,path,payload);
    }
    throw new AppError(404,'本机工作区没有此功能。');
  }
  function handle(request){return queue(async()=>{
    try{return await dispatch(request);}catch(e){
      if(e instanceof AppError)return json({error:e.message},e.status);
      const message=String(e.message||'');if(native.debug())console.warn(pathLabel(request),message);
      for(const [pattern,error] of [
        [/FILE_QUOTA/,'本机附件已达 4 GB，请先备份。'],[/DOCUMENT_QUOTA/,'单条记录过大或本机文字与历史已达 512 MB。'],
        [/BOOKING_CONFLICT/,'设备已被预约，请更换时间。'],[/UNIQUE constraint failed/,'编号或位置已被占用，请核对。'],
        [/mutation_guard|value=1/,'数据已变更，请刷新后重试。'],[/disk is full/,'磁盘空间不足，请先腾出空间。']
      ])if(pattern.test(message))return json({error},409);
      return json({error:'本机操作失败，请保留当前输入并核对数据库和磁盘空间。'},500);
    }
  });}

  return {handle,backup:()=>queue(()=>native.backup())};
}
const pathLabel=request=>new URL(request.url).pathname;
let workspace;
const current=()=>workspace??=openWorkspace();
const originalFetch=window.fetch.bind(window);
window.fetch=async(resource,options)=>{
  const request=new Request(resource,options),url=new URL(request.url);
  if(url.origin!==location.origin)throw Error('仅支持离线资源');
  if(!url.pathname.startsWith('/api/'))return originalFetch(request);
  if(request.signal.aborted)throw request.signal.reason;
  const response=await current().handle(request);
  if(request.signal.aborted)throw request.signal.reason;
  return response;
};
let command,notice;
window.desktopLab=Object.freeze({onCommand:fn=>command=fn,onNotice:fn=>notice=fn,backup:()=>current().backup()});
window.labCommand=name=>command?.(name);
window.labNotice=(message,error=false)=>notice?notice({message,error}):native.notify(message);
window.print=()=>native.printReport();
const queue=[];
let writing=false;
async function saveNext(){
  if(writing||!queue.length)return;
  writing=true;
  const {name,blob}=queue.shift();
  try{
    if(!native.begin(name,blob.size))throw Error('导出未就绪，请稍后重试。');
    for(let pos=0;pos<blob.size;pos+=196608){
      const bytes=new Uint8Array(await blob.slice(pos,pos+196608).arrayBuffer());
      if(!native.append(base64(bytes)))throw Error('写入中断，请检查设备空间。');
    }
    if(!native.finish())throw Error('文件长度不一致，请重新导出。');
  }catch(e){native.cancel();window.labNotice(e.message,true);writing=false;saveNext();}
}
window.labSaved=()=>{writing=false;saveNext();};
async function download(link){
  try{
    const data=await fetch(link.href);
    if(!data.ok)throw Error('文件读取失败');
    const original=data.headers.get('content-disposition')?.split("''")[1];
    const name=link.download||decodeURIComponent(original||'ColorLens.bin');
    queue.push({name,blob:await data.blob()});saveNext();
  }catch(e){window.labNotice(e.message,true);}
}
function handleLink(a){
  if(!a)return false;
  if(a.origin===location.origin&&a.pathname==='/report.html'){
    native.report(a.hash.slice(1));return true;
  }
  if(a.protocol==='blob:'||a.pathname.startsWith('/api/notebook/attachment/')){
    download(a);return true;
  }
  return false;
}
const click=HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click=function(){if(!handleLink(this))click.call(this);};
document.addEventListener('click',e=>{if(handleLink(e.target.closest('a'))){e.preventDefault();e.stopImmediatePropagation();}},true);
// Resolve image URLs through the same owner-scoped routes, including integrity checks.
const sources=new WeakMap();
function imageResource(image){
  const url=image.dataset.labSrc||'';
  if(!/^\/api\/(analysis\/thumbnail|notebook\/preview)\/[a-f0-9]{32}$/.test(url)||sources.get(image)===url)return;
  sources.set(image,url);
  fetch(url).then(async r=>{
    if(!r.ok)throw Error();
    const blob=await r.blob();
    if(image.dataset.labSrc!==url)return;
    const reader=new FileReader();reader.onload=()=>{if(image.dataset.labSrc===url)image.src=reader.result;};reader.readAsDataURL(blob);
  }).catch(()=>{image.alt='预览不可用';image.dispatchEvent(new Event('error')); });
}
new MutationObserver(changes=>{
  for(const change of changes){
    if(change.type==='attributes')imageResource(change.target);
    for(const node of change.addedNodes)if(node.nodeType===1){
      if(node.matches('img'))imageResource(node);
      for(const img of node.querySelectorAll('img[data-lab-src]'))imageResource(img);
    }
  }
}).observe(document,{childList:true,subtree:true,attributes:true,attributeFilter:['data-lab-src']});
