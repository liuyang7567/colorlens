import path from 'node:path';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {CaptureEngine,runProcess} from './media/engine.mjs';
import {Companion} from './companion.mjs';

// Keep resilient fragmented originals in the library. Export a seekable MP4 with
// a complete duration and index for phone decoders. Never feed a torn final box.
async function exportMovie(runtime,clip,file){
  const output=file+'.'+randomUUID()+'.tmp';
  const child=runProcess(path.join(runtime,'ffmpeg.exe'),[
    '-hide_banner','-loglevel','error','-nostdin','-xerror','-f','mov','-i','pipe:0',
    '-map','0:v:0','-map','0:a:0?','-c','copy','-movflags','+faststart','-f','mp4','-n',output
  ],{timeout:180000});
  child.stdout.resume();child.stderr.resume();
  const done=new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.once('close',code=>code===0?resolve():reject(Error('MP4 写入失败，请检查剩余空间。原片已保留。')));
  });
  try{
    await Promise.all([done,pipeline(fs.createReadStream(clip.filename,{end:clip.size-1}),child.stdin)]);
    const {size}=await fs.promises.stat(output);
    if(!size)throw Error('没有可导出的画面。');
    await fs.promises.rename(output,file);
    return {bytes:size};
  }catch(error){
    child.kill();await done.catch(()=>{});
    await fs.promises.rm(output,{force:true}).catch(()=>{});throw error;
  }
}
const fresh=3000;
const local={user_id:'desktop',issuer:'colorlens-local',nonce:'station'};
function claims(entry){
  if(!/^(?:inbox|[0-9a-f]{32})$/i.test(entry))throw Error('请先选定本机实验或录像收件箱。');
  return {...local,entry_id:entry};
}
// One decoder for both screens. Keep only the newest complete JPEG, never a frame queue.
class FrameReceiver extends CaptureEngine {
  startPreview(device){
    const child=runProcess(path.join(this.runtime,'ffmpeg.exe'),['-hide_banner','-loglevel','error','-nostdin','-rw_timeout','6000000','-analyzeduration','650000','-probesize','1000000','-threads','2','-i',this.inputUrl(device),'-map','0:v:0','-an','-vf',"fps=8,scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",'-threads','2','-q:v','3','-f','image2pipe','-vcodec','mjpeg','pipe:1']);
    const source=device.inputSource;
    this.children.add(child);device.transcoder=child;device.previewStart=Date.now();child.stderr.resume();
    let bytes=Buffer.alloc(0);let from=0;
    child.stdout.on('data',part=>{
      if(device.transcoder!==child||device.inputSource!==source||!device.online||!this.running)return;
      bytes=Buffer.concat([bytes,part]);
      while(bytes.length>1){
        const end=bytes.indexOf('\xff\xd9',from,'latin1');
        if(end<0){from=bytes.length-1;break;}
        if(bytes[0]===255&&bytes[1]===216&&end<1500000){
          this.frame={jpeg:bytes.subarray(0,end+2).toString('base64'),stamp:Date.now(),id:randomUUID(),source};
          device.previewFailures=0;device.error='';device.ready=true;
        }
        bytes=bytes.subarray(end+2);from=0;
      }
      if(bytes.length>2000000)child.kill();
    });
    child.on('error',()=>{device.error='无法打开预览组件，请检查安装。';});
    child.on('close',()=>{
      this.children.delete(child);if(child!==device.transcoder)return;
      device.transcoder=null;device.ready=false;
      if(!this.running||!device.online)return;
      device.previewRetryAt=performance.now()+Math.min(8000,1000*2**Math.min(3,device.previewFailures++));
    });
  }
  async tick(){
    await super.tick();const d=this.devices.values().next().value;
    if(!this.running||!d?.online||d.inputSource!==this.frame?.source)this.frame=null;
    if(d?.transcoder&&Date.now()-Math.max(d.previewStart,this.frame?.stamp||0)>11000)d.transcoder.kill();
  }
}
export class LensStation {
  constructor(options){
    this.options=options;this.engine=new FrameReceiver({...options,allowFirewall:async()=>null});
    this.bridge=new Companion(this);this.clearOnStop='';this.locked=false;
    this.watch=setInterval(()=>{if(!this.engine.running&&!this.engine.busy){this.bridge.close();this.clearBoard();}else if(this.bridge.invitation&&Date.now()>=this.bridge.until){this.bridge.close();this.clearBoard();}},1000);this.watch.unref();
  }
  active(){return this.engine.running||this.engine.busy||!!this.engine.video.job;}
  publish(){const address=this.engine.status().devices[0]?.publishUrl;if(!address)throw Error('请先启动接收。');return address;}
  clearBoard(){if(!this.clearOnStop)return;try{if(this.options.clipboard.readText()===this.clearOnStop)this.options.clipboard.clear();}catch{}this.clearOnStop='';}
  snapshot(create){
    if(!this.bridge.ticket||!this.engine.running)throw Error('请先配对手机。');
    if(create){
      if(!this.screen('metadata').live)throw Error('请等待新画面再定格。');
      this.pinned={...this.engine.frame};
    }
    if(!this.pinned)throw Error('本次连接还没有共享定格。');
    return this.pinned;
  }
  async byPhone(start){
    if(!this.allowRecording||!this.bridge.ticket||!this.engine.running)return {unavailable:true};
    if(start){
      if(this.engine.video.job||!this.screen('metadata').live)return {unavailable:true};
      const job=this.handle('record',{entry:'inbox',title:'录像收件箱',consent:true,audio:false,split:true});
      this.fromPhone=this.engine.video.job;await job;
    }else{
      if(!this.fromPhone||this.engine.video.job!==this.fromPhone)return {unavailable:true};
      await this.handle('finish');this.fromPhone=null;
    }
    return {ok:true};
  }
  screen(previous){
    const e=this.engine,d=e.devices.values().next().value;const job=e.video.job;
    const f=e.running&&d?.online&&d.inputSource===e.frame?.source?e.frame:null;
    const age=f?Math.max(0,Date.now()-f.stamp):null;
    const live=!!f&&age<fresh;
    return {running:e.running,online:!!d?.online,live,age,stamp:f?.stamp||0,id:f?.id||'',source:f?.source||'',jpeg:live&&previous!==f.id&&previous!=='metadata'?f.jpeg:undefined,
      error:e.error||d?.error||'',audio:!!d?.tracks?.some(t=>/Audio|Opus|AAC/i.test(t.codec)),
      remaining:e.running?Math.max(0,Math.ceil((e.startedAt+7200000-Date.now())/1000)):0,
      shared:this.pinned?.id,sharedTime:this.pinned?.stamp,remote:!!this.allowRecording,phoneJob:!!job&&this.fromPhone===job,
      recording:job?{id:job.record.id,phase:job.record.phase,seconds:Math.round(job.record.duration),audio:job.record.withAudio}:null};
  }
  async stop(){
    this.speech?.abort();this.bridge.close();this.clearBoard();this.engine.frame=null;
    await this.engine.unbind();this.engine.frame=null;
  }
  async close(){clearInterval(this.watch);this.closed=true;await this.stop();await this.exporting?.catch(()=>{});}
  async handle(action,arg={}){
    if(this.closed)throw Error('接收端已关闭。');
    const e=this.engine,device=e.devices.values().next().value;
    switch(action){
      case 'networks':return {networks:e.getNetworks()};
      case 'screen':return {...this.screen(arg.meta?'metadata':arg.last),...this.bridge.status(),address:e.running?e.address:null,entry:e.video.job?.record.entryId,speech:e.speechProgress?.phase};
      case 'start':{
        if(this.locked||this.active())throw Error('接收端正在工作。');this.locked=true;
        try{e.bind({...local,expires_at:Date.now()+7300000});await e.start(arg.address);return {running:e.running};}
        finally{this.locked=false;}
      }
      case 'stop':await this.stop();return {};
      case 'invite':{
        if(this.locked||!e.running)throw Error('请先启动接收。');this.locked=true;const revision=e.transition;
        try{
          if(!this.bridge.server)await this.bridge.listen(e.address,e.scope,e.testMode);
          if(!e.running||revision!==e.transition||this.closed){this.bridge.close();throw Error('本次接收已结束。');}
          return this.bridge.invite();
        }finally{this.locked=false;}
      }
      case 'dismiss':if(!this.bridge.ticket)this.bridge.close();return {};
      case 'revoke':this.bridge.close();this.clearBoard();return {};
      case 'copy':{
        const text=arg.pair&&this.bridge.invitation&&Date.now()<this.bridge.until?this.bridge.prefix+this.bridge.invitation:arg.pair?'':this.publish();
        if(!text)throw Error('请重新生成配对码。');this.options.clipboard.writeText(text);this.clearOnStop=text;
        clearTimeout(this.boardTimer);this.boardTimer=setTimeout(()=>this.clearBoard(),90000);this.boardTimer.unref();return {};
      }
      case 'authorize':{
        if(!this.bridge.ticket||!this.engine.running)throw Error('请先配对一个手机。');
        this.allowRecording=arg.enabled===true;return {};
      }
      case 'pin':case 'getPin':return this.snapshot(action==='pin');
      case 'record':{
        if(!this.screen('metadata').live)throw Error('请等待实时画面。');
        e.startVideo({...claims(arg.entry),entryTitle:String(arg.title||'').slice(0,100)},{deviceId:device.id,consent:arg.consent,withAudio:arg.audio,autoContinue:arg.split},{started:()=>{},valid:()=>e.running});return {};
      }
      case 'finish':await e.video.stop('已结束录像，片段保存在本机。');return {};
      case 'collections':{const groups=new Map();for(const name of fs.readdirSync(e.video.root)){try{const r=e.video.read(name);if(r.issuer===local.issuer&&r.owner===local.user_id)groups.set(r.entryId,r.entryTitle);}catch{}}return {items:[...groups].map(([entry,name])=>({entry,name}))};}
      case 'list':return e.video.list(claims(arg.entry));
      case 'remove':if(this.exporting)throw Error('请等待当前录像导出完成。');e.video.remove(claims(arg.entry),arg.id);return {};
      case 'play':case 'export':{
        const clip=e.video.open(claims(arg.entry),arg.id);
        if(action==='play'){
          if(await this.options.play(clip.filename))throw Error('无法打开播放器，可导出后查看。');return {};
        }
        const target=await this.options.choose(clip.downloadName);
        if(target.canceled)return {canceled:true};
        const file=target.filePath;
        if(!/\.mp4$/i.test(file)||this.options.insideLibrary(file)||!path.relative(e.state,file).startsWith('..')&&!path.isAbsolute(path.relative(e.state,file)))throw Error('请另选实验库和录像库以外的 MP4 路径。');
        if(this.exporting)throw Error('请等待上一段录像导出完成。');
        this.exporting=exportMovie(e.runtime,clip,file);
        try{return await this.exporting;}finally{this.exporting=null;}
      }
      case 'speech':{
        if(!arg.consent||this.speech||!device)throw Error('请先确认语音读取。');this.speech=new AbortController();
        try{return await e.transcribe(device.id,'zh',this.speech.signal,arg.seconds);}
        finally{this.speech=null;}
      }
      case 'cancelSpeech':this.speech?.abort();return {};
      default:throw Error('未知的眼镜操作。');
    }
  }
}


