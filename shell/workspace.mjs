import {resolve, dirname, join, extname} from 'node:path';
import {backup,DatabaseSync} from 'node:sqlite';
import {existsSync, renameSync, rmSync} from 'node:fs';
import {localDatabase} from '../engine/scripts/local-db.mjs';
import {AppError,check,body,json,now,uid} from '../engine/src/common.mjs';
import {notebookRoute,upload} from '../engine/src/notebook.mjs';
import {analysisRoute} from '../engine/src/analyses.mjs';
import {templatesRoute} from '../engine/src/templates.mjs';
import {samplesRoute} from '../engine/src/samples.mjs';
import {inventoryRoute} from '../engine/src/inventory.mjs';
import {equipmentRoute} from '../engine/src/equipment.mjs';
import {readingList} from '../engine/src/reading-reviews.mjs';
import {assayNotesRoute} from '../engine/src/assay-notes.mjs';
import {flowIndex,flowLinks,flowCreate,flowBoard} from '../engine/src/flow.mjs';
import {projectWorkbenchRoute} from '../engine/src/project-workbench.mjs';
import {plateReviewRoute} from '../engine/src/plate-review.mjs';

const tools=new Map([['templates',templatesRoute],['samples',samplesRoute],['equipment',equipmentRoute],['inventory',inventoryRoute]]);
const notebookRead=/^\/api\/notebook(?:\/(?:info|backup-index|(?:attachment|preview|history|entry|archive)\/[a-f0-9]{32}|revision\/[a-f0-9]{32}\/\d+))?$/;
const notebookWrite=/^\/api\/notebook\/(?:create|save|event|action|duplicate)$/;
const analysisRead=/^\/api\/(?:assays|records|analysis\/thumbnail\/[a-f0-9]{32}|notebook\/analysis\/[a-f0-9]{32})$/;
const analysisWrite=/^\/api\/(?:restore|analysis\/photo|instrument\/(?:demo|analyze|export))$/;
const fileWrite=/^\/api\/files\/(?:begin|chunk|finish|cancel)$/;
const projectWorkbench=/^\/api\/project-workbench(?:\/|$)/;
const plateReviewRead=/^\/api\/plate-review(?:\/(?:detail\/[a-f0-9]{32}|revision\/[a-f0-9]{32}\/\d+))?$/;
const plateReviewWrite=/^\/api\/plate-review\/save$/;

function initialize(db){
  db.exec('PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON');
  let id=db.prepare('SELECT owner FROM desktop_workspace WHERE singleton=1').get()?.owner;
  if(!id){
    check(!db.prepare('SELECT 1 FROM users LIMIT 1').get(),'请使用独立的本机工作区。');
    id=uid();db.exec('BEGIN IMMEDIATE');
    try{
      // Owner only scopes rows in this file. No password, login or network session exists.
      db.prepare('INSERT INTO users(id,username,password,created_at) VALUES(?,?,?,?)').run(id,'本机工作区','',now());
      db.prepare('INSERT INTO desktop_workspace VALUES(1,?)').run(id);db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  const owner=db.prepare('SELECT id,username,role FROM users WHERE id=? AND disabled=0').get(id);
  check(owner,'未找到本机实验库。');return Object.freeze(owner);
}

export function verifySnapshot(file){
  const sqlite=new DatabaseSync(file,{readOnly:true});
  try{
    check(sqlite.prepare('PRAGMA application_id').get().application_id===1129074244,'备份类型错误。');
    check(sqlite.prepare('PRAGMA quick_check').get().quick_check==='ok','文件校验失败。');
    check(!sqlite.prepare('PRAGMA foreign_key_check').get(),'记录关联不完整。');
    return sqlite.prepare('SELECT (SELECT count(*) FROM entries) AS entries,(SELECT count(*) FROM analyses) AS analyses,(SELECT count(*) FROM files WHERE ready=1) AS attachments').get();
  }finally{sqlite.close();}
}

export function openWorkspace(filename){
  const DB=localDatabase(filename),env={DB},user=initialize(DB.raw);
  // Serialize operations so a native backup never sees half of one request.
  let tail=Promise.resolve(),closing=false;
  function queue(run){
    if(closing)return Promise.reject(Error('正在关闭工作区'));
    const job=tail.then(run);tail=job.catch(()=>{});return job;
  }
  async function dispatch(request){
    const url=new URL(request.url),path=url.pathname,post=request.method==='POST';
    check(url.protocol==='colorlens:'&&url.host==='local'&&!url.username&&!url.password,'工作区地址无效。',403);
    check(post||request.method==='GET','请求方式无效。',405);
    const payload=post?await body(request,path==='/api/files/chunk'?1100000:500000):undefined;
    if(path.startsWith('/api/assay-notes/'))return assayNotesRoute(env,user,path,payload,url);
    if(post&&path==='/api/flow/create')return flowCreate(env,user,payload);
    if(!post&&path==='/api/flow/readings')return readingList(env,user,url.searchParams.get('entry'),url.searchParams.get('file'));
    if(!post&&path==='/api/flow/board')return flowBoard(env,user);
    if(!post&&path==='/api/flow/index')return flowIndex(env,user);
    if(!post&&path==='/api/flow/links')return flowLinks(env,user,url.searchParams.get('entry'));
    if(!post&&path==='/api/workspace')return json({user});
    if(post&&fileWrite.test(path))return json(await upload(env,user,path,payload));
    if((post?notebookWrite:notebookRead).test(path))return notebookRoute(env,user,request,path,payload,url);
    if((post?analysisWrite:analysisRead).test(path))return analysisRoute(env,user,path,payload);
    if(projectWorkbench.test(path))return projectWorkbenchRoute(env,user,path,payload,url);
    if((post?plateReviewWrite:plateReviewRead).test(path))return plateReviewRoute(env,user,path,payload,url);
    const match=/^\/api\/(templates|samples|inventory|equipment)(\/[a-z-]+)?$/.exec(path);
    if(match&&Boolean(match[2])===post){
      check(!payload?.team_id,'仅支持本机个人台账。');return tools.get(match[1])(env,user,path,payload);
    }
    throw new AppError(404,'本机工作区没有此功能。');
  }
  function handle(request){return queue(async()=>{
    try{return await dispatch(request);}catch(e){
      if(e instanceof AppError)return json({error:e.message},e.status);
      const message=String(e.message||'');
      for(const [pattern,error] of [
        [/FILE_QUOTA/,'本机附件已达 4 GB，请先备份。'],[/DOCUMENT_QUOTA/,'单条记录过大或本机文字与历史已达 512 MB。'],
        [/BOOKING_CONFLICT/,'设备已被预约，请更换时间。'],[/UNIQUE constraint failed/,'编号或位置已被占用，请核对。'],
        [/mutation_guard|value=1/,'数据已变更，请刷新后重试。'],[/disk is full/,'磁盘空间不足，请先腾出空间。']
      ])if(pattern.test(message))return json({error},409);
      return json({error:'本机操作失败，请保留当前输入并核对数据库和磁盘空间。'},500);
    }
  });}
  function copyTo(file){return queue(async()=>{
    check(extname(file).toLowerCase()==='.sqlite'&&resolve(filename).toLowerCase()!==resolve(file).toLowerCase(),'请选择其他 .sqlite 文件。');
    check(!existsSync(file),'请使用新的备份文件名，以保留旧版本。');
    const tmp=join(dirname(file),`.cl-${uid()}.tmp`);
    try{
      await backup(DB.raw,tmp);
      const totals=verifySnapshot(tmp);
      check(!existsSync(file),'目标已存在。');renameSync(tmp,file);
      return totals;
    }finally{if(existsSync(tmp))rmSync(tmp,{force:true});}
  });}
  return {handle,copyTo,async close(){if(closing)return;closing=true;await tail;DB.close();}};
}
