import {randomUUID} from 'node:crypto';
import {mkdirSync, readdirSync, readFileSync, writeFileSync, renameSync, lstatSync, rmSync, rmdirSync, statfsSync,
  openSync, readSync, closeSync} from 'node:fs';
import path from 'node:path';
import {segmentLayout, readCompletedSegments} from './video-segments.mjs';

const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const clipLimit = 512 * 1048576;
const storageLimit = 4 * 1024 * 1048576;
const maxSeconds = 30 * 60;
const maxRunSeconds = 2 * 60 * 60;
const segmentStopMargin = 8 * 1048576;
const activePhases = ['starting', 'recording', 'finalizing'];
const localTime = () => new Date().toISOString();
const legacyLimitMessage = '已达到本段录像时间或容量上限。';

export function recordingCompletion({duration, bytes, budget, code, interrupted, reason, durationLimit = maxSeconds, playable = bytes>4096}) {
  if (!playable) return { phase:'failed', message:reason || '未收到足够画面，未生成可播放录像。' };
  const limitReached = bytes >= budget ? 'capacity' : duration >= durationLimit-0.5 ? 'duration' : null;
  if (interrupted || code !== 0 || (!reason && !limitReached)) {
    return { phase:'interrupted', message:reason || '直播提前结束，已保留写入的片段。' };
  }
  if (reason) return { phase:'saved', message:reason };
  return { phase:'saved', limitReached, message:limitReached==='duration' ? '达到单段时长上限，录像已保存。' : '达到本段容量上限，录像已保存。' };
}

function availableSize(filename) {
  try {
    const file = lstatSync(filename);
    return file.isFile() ? file.size : 0;
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
}

function scanMp4Fragments(filename, bytes) {
  const file = openSync(filename, 'r');
  const header = Buffer.alloc(16);
  let offset = 0, lastCompleteFragment = 0, awaitingMedia = false;
  try {
    while (bytes - offset >= 8) {
      const read = readSync(file, header, 0, Math.min(header.length, bytes - offset), offset);
      if (read < 8) break;
      const type = header.toString('ascii', 4, 8);
      if (offset === 0 && type !== 'ftyp') return { usableBytes:bytes, completeFragment:false };
      let size = header.readUInt32BE(0);
      let headerSize = 8;
      if (size === 0) return { usableBytes:bytes, completeFragment:Boolean(lastCompleteFragment) };
      if (size === 1) {
        if (read < 16) break;
        const extended = header.readBigUInt64BE(8);
        if (extended < 16n || extended > BigInt(bytes - offset)) break;
        size = Number(extended);
        headerSize = 16;
      }
      if (size < 8 || size > bytes - offset) break;
      offset += size;
      if (type === 'mdat' && awaitingMedia && size > headerSize) lastCompleteFragment = offset;
      awaitingMedia = type === 'moof';
    }
  } finally {
    closeSync(file);
  }
  // Use a complete prefix when a crash leaves an unfinished box. Keep the source file intact.
  return {
    usableBytes:lastCompleteFragment && (offset !== bytes || awaitingMedia) ? lastCompleteFragment : bytes,
    completeFragment:Boolean(lastCompleteFragment)
  };
}

function hasPlayableMedia(filename, bytes) {
  return bytes > 4096 || (bytes > 0 && scanMp4Fragments(filename,bytes).completeFragment);
}

export class VideoRecorder {
  constructor({state, launch, launchSegments, segmentSeconds = maxSeconds}) {
    this.root = path.join(state, 'videos');
    this.launch = launch;
    this.launchSegments = launchSegments;
    this.segmentSeconds = segmentSeconds;
    this.maxRunSeconds = maxRunSeconds;
    this.job = null;
    mkdirSync(this.root, {recursive:true});
  }

  folder(id) {
    if (typeof id !== 'string' || !idPattern.test(id)) throw new Error('本机录像不存在。');
    return path.join(this.root, id);
  }

  belongs(record, claims) {
    return record.owner === claims.user_id && record.entryId === claims.entry_id && record.issuer === claims.issuer;
  }

  save(record) {
    const directory = this.folder(record.id);
    const temporary = path.join(directory, 'clip.tmp');
    writeFileSync(temporary, JSON.stringify(record), {mode:0o600});
    renameSync(temporary, path.join(directory, 'clip.json'));
  }

  read(id) {
    const directory = this.folder(id);
    if (!lstatSync(directory).isDirectory()) throw new Error('本机录像不存在。');
    if (this.job?.record.id === id) return this.job.record;
    if (this.job?.records?.some(record => record.id === id && record.reserved)) throw new Error('本机录像尚未写入。');
    const record = JSON.parse(readFileSync(path.join(directory, 'clip.json'), 'utf8'));
    if (record.id !== id) throw new Error('本机录像记录无法读取。');
    if (record.reserved && !availableSize(path.join(directory,'video.mp4'))) throw new Error('本机录像尚未写入。');
    if (activePhases.includes(record.phase)) {
      return {...record, endedAt:record.lastFrameAt || null, ...this.recoverSegmentTiming(record), phase:'interrupted',
        message:'上次接收中断。可尝试播放或下载已写入的视频片段。'};
    }
    return record;
  }

  recoverSegmentTiming(record) {
    const {id,takeId,requestedAt} = record;
    if (!idPattern.test(takeId || '') || !takeId.endsWith('00000') || id.slice(0,-5) !== takeId.slice(0,-5)) return {};
    const index = Number(id.slice(-5));
    if (!Number.isSafeInteger(index)) return {};
    try {
      const spans = readCompletedSegments(path.join(this.root,'.segments-'+takeId+'.csv'));
      const closed = spans[index];
      const start = closed?.start ?? spans[index-1]?.end;
      const requested = Date.parse(requestedAt);
      if (!Number.isFinite(start) || !Number.isFinite(requested)) return {};
      const startedAt = record.startedAt || new Date(requested+start*1000).toISOString();
      if (!closed) return {startedAt};
      const filename = path.join(this.folder(id),'video.mp4');
      const bytes = availableSize(filename);
      const fragments = bytes ? scanMp4Fragments(filename,bytes) : null;
      if (!fragments?.completeFragment || fragments.usableBytes!==bytes) return {startedAt};
      const duration = closed.end-closed.start;
      return {startedAt,duration,endedAt:new Date(Date.parse(startedAt)+duration*1000).toISOString()};
    } catch {
      return {};
    }
  }

  summary(record) {
    const {owner, issuer, entryId, lastFrameAt, reserved, ...visible} = record;
    const filename = path.join(this.folder(record.id), 'video.mp4');
    const bytes = availableSize(filename);
    if (record.phase==='saved' && !visible.limitReached && record.message===legacyLimitMessage) visible.limitReached='limit';
    return {...visible, bytes, playable:!activePhases.includes(record.phase) && hasPlayableMedia(filename,bytes)};
  }

  list(claims) {
    const clips = [];
    for (const item of readdirSync(this.root, {withFileTypes:true})) {
      if (!item.isDirectory() || !idPattern.test(item.name)) continue;
      let record;
      try {record = this.read(item.name);} catch {continue;}
      if (this.belongs(record, claims)) clips.push(this.summary(record));
    }
    clips.sort((left, right) => right.requestedAt.localeCompare(left.requestedAt));
    const canStop = Boolean(this.job && this.belongs(this.job.record,claims) && claims.nonce === this.job.nonce);
    return {clips, busy:Boolean(this.job), canStop, continuing:Boolean(canStop && this.job.continuing),
      maxMinutes:this.segmentSeconds/60, maxMegabytes:clipLimit/1048576};
  }

  start(claims, device, withAudio, continuation) {
    if (this.job) throw new Error('已有录像正在进行或保存，请先结束。');
    if (continuation?.current && this.launchSegments) this.startSegmented(claims, device, withAudio, continuation);
    else this.startClip(claims, device, withAudio, continuation);
    return this.list(claims);
  }

  capacity() {
    const storage = readdirSync(this.root,{withFileTypes:true})
      .filter(item=>item.isDirectory() && idPattern.test(item.name))
      .reduce((total,item)=>total+availableSize(path.join(this.folder(item.name),'video.mp4')),0);
    const disk = statfsSync(this.root);
    const remaining = Math.min(storageLimit-storage,disk.bavail*disk.bsize-128*1048576);
    if (remaining < 32*1048576) throw new Error('本机录像空间不足。请先下载并删除不再需要的录像，或释放电脑存储空间。');
    return remaining;
  }

  allocateClip(claims, device, withAudio, id, takeId, reserved = false) {
    const record = {
      id, takeId, owner:claims.user_id, entryId:claims.entry_id, entryTitle:claims.entryTitle, issuer:claims.issuer,
      deviceId:device.id, deviceLabel:device.label, withAudio, requestedAt:localTime(), startedAt:null, endedAt:null,
      duration:0, phase:'starting', message:'正在等待可写入的视频帧。', ...(reserved && {reserved})
    };
    const directory = this.folder(record.id);
    mkdirSync(directory, {mode:0o700});
    this.save(record);
    return record;
  }

  startClip(claims, device, withAudio, continuation, takeId) {
    const budget = Math.min(clipLimit,this.capacity());
    const id = randomUUID();
    const record = this.allocateClip(claims, device, withAudio, id, takeId || id);
    const directory = this.folder(id);
    const durationLimit = this.segmentSeconds;
    const child = this.launch(device, path.join(directory,'video.mp4'), {withAudio,budget,maxSeconds:durationLimit});
    let resolveDone;
    const done = new Promise(resolve=>{resolveDone=resolve;});
    const job = {record, child, nonce:claims.nonce, deviceId:device.id, done, bytesLimit:budget,
      lastProgress:Date.now(), lastSave:0, reason:'', tail:''};
    this.job = job;
    child.stdin.on('error',()=>{});
    child.stderr.resume();
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk=>this.progress(job,chunk));
    child.once('error',()=>{job.reason ||= '本机录像组件无法启动。';});
    child.once('close',async code=>{
      clearInterval(job.watchdog);
      clearTimeout(job.force);
      record.endedAt=record.lastFrameAt || localTime();
      try {
        const file=path.join(directory,'video.mp4');
        const bytes=availableSize(file);
        Object.assign(record,recordingCompletion({duration:record.duration,bytes,budget,code,interrupted:job.interrupted,
          reason:job.reason,durationLimit,playable:hasPlayableMedia(file,bytes)}));
        this.save(record);
        if (record.limitReached === 'duration' && continuation) {
          job.continuing = true;
          if (await continuation.valid() && !job.reason) {
            const next = this.startClip(claims, device, withAudio, continuation, record.takeId);
            continuation.started(next);
          }
        }
      } catch {
        if (job.continuing) {
          record.message='本段已保存。电脑未能开始下一段，请核对直播与本机空间后继续。';
        } else {
          record.phase='interrupted';
          record.message='录像目录暂时无法读取或写入。请保留本机文件，检查磁盘后刷新列表。';
        }
        try { this.save(record); } catch { /* The already written media remains available. */ }
      } finally {
        if (this.job === job) this.job=null;
        resolveDone();
      }
    });
    job.watchdog=setInterval(()=>{
      if (!job.reason && Date.now()-job.lastProgress>16000) void this.stop('较长时间未收到新画面，录像已停止。',{interrupted:true});
    },1000);
    return job;
  }

  startSegmented(claims, device, withAudio, continuation) {
    const capacity = this.capacity();
    const segmentSeconds = this.segmentSeconds;
    const totalSeconds = Math.min(this.maxRunSeconds, continuation.remainingSeconds);
    if (totalSeconds <= 0 || !continuation.current()) throw new Error('当前实验的录像授权已失效。');
    const layout = segmentLayout(this.root,segmentSeconds,totalSeconds);
    const records = [];
    const clearReserved = () => {
      for (const record of records) {
        if (!record.reserved || availableSize(path.join(this.folder(record.id),'video.mp4'))) continue;
        rmSync(path.join(this.folder(record.id),'clip.json'),{force:true});
        rmSync(path.join(this.folder(record.id),'clip.tmp'),{force:true});
        rmdirSync(this.folder(record.id));
      }
    };
    let child;
    try {
      for (const id of layout.ids) records.push(this.allocateClip(claims, device, withAudio, id, layout.ids[0], true));
      child = this.launchSegments(device, layout.pattern, {withAudio,segmentSeconds,totalSeconds,list:layout.list});
    } catch (error) {
      try { clearReserved(); } catch { /* Empty reservations can remain hidden until recovery. */ }
      throw error;
    }
    let resolveDone;
    const done = new Promise(resolve=>{resolveDone=resolve;});
    const job = {record:records[0], records, child, nonce:claims.nonce, deviceId:device.id, done,
      continuation, listFile:layout.list, index:0, offset:0, totalDuration:0, completedBytes:0, capacity, totalSeconds,
      lastProgress:Date.now(), lastSave:0, reason:'', tail:''};
    this.job = job;
    child.stdin.on('error',()=>{});
    child.stderr.resume();
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk=>this.progress(job,chunk));
    child.once('error',()=>{job.reason ||= '本机录像组件无法启动。'; job.interrupted = true;});
    child.once('close', code => {
      clearInterval(job.watchdog);
      clearTimeout(job.force);
      try {
        this.updateSegments(job, true);
        const last = job.record;
        const file = path.join(this.folder(last.id),'video.mp4');
        const bytes = availableSize(file);
        const reason = job.reason || (job.totalDuration >= totalSeconds - 1 ? '达到本次接收时长上限，录像已保存。' : '');
        last.endedAt = last.lastFrameAt || localTime();
        if (bytes) delete last.reserved;
        Object.assign(last, recordingCompletion({duration:last.duration,bytes,budget:clipLimit,code,
          interrupted:job.interrupted,reason,durationLimit:Infinity,playable:hasPlayableMedia(file,bytes)}));
        this.save(last);
        rmSync(layout.list,{force:true});
        clearReserved();
      } catch {
        // The original fragmented MP4 files and their scoped reservations stay recoverable.
      } finally {
        this.job = null;
        resolveDone();
      }
    });
    job.watchdog = setInterval(()=>{
      if (job.reason) return;
      if (!continuation.current() || Date.now()-job.lastProgress>16000) {
        void this.stop('直播或当前录像授权已中断，已保留写入的片段。',{interrupted:true});
        return;
      }
      try { this.guardSegmentSpace(job); }
      catch { void this.stop('无法检查本机录像空间，已停止采集。',{interrupted:true}); }
    },500);
    return job;
  }

  updateSegments(job, ending = false) {
    const completed = readCompletedSegments(job.listFile);
    while (job.index < completed.length) {
      const current = job.record;
      const next = job.records[job.index + 1];
      const span = completed[job.index];
      current.duration = span.end-span.start;
      if (!next || !availableSize(path.join(this.folder(next.id),'video.mp4'))) break;
      delete current.reserved;
      current.phase = 'saved';
      current.limitReached = 'duration';
      current.endedAt = current.lastFrameAt || localTime();
      current.message = '本段录像已保存。';
      this.save(current);
      job.completedBytes += availableSize(path.join(this.folder(current.id),'video.mp4'));
      job.index++;
      job.offset = span.end;
      job.record = next;
      next.requestedAt = localTime();
      job.lastSave = 0;
      if (job.reason && !ending) next.phase = 'finalizing';
      job.continuation.started(job);
    }
  }

  guardSegmentSpace(job) {
    const size = availableSize(path.join(this.folder(job.record.id),'video.mp4'));
    const disk = statfsSync(this.root);
    if (size >= clipLimit-segmentStopMargin || job.completedBytes+size >= job.capacity-segmentStopMargin ||
        disk.bavail*disk.bsize < 128*1048576+segmentStopMargin) {
      void this.stop('接近本机录像容量上限，已保存当前片段。');
    }
  }

  progress(job, chunk) {
    job.tail += chunk;
    let boundary;
    while ((boundary=job.tail.indexOf('\n'))>=0) {
      const line=job.tail.slice(0,boundary).trim();
      job.tail=job.tail.slice(boundary+1);
      if (!line.startsWith('out_time_us=')) continue;
      let duration=Number(line.slice('out_time_us='.length))/1000000;
      if (job.records && Number.isFinite(duration) && duration > job.totalDuration) {
        job.totalDuration = duration;
        try { this.updateSegments(job); }
        catch { void this.stop('本机分段状态无法写入，已停止录像。',{interrupted:true}); }
        duration = Math.max(0,duration-job.offset);
      } else if (job.records) continue;
      if (!Number.isFinite(duration)||duration<=job.record.duration) continue;
      const now=Date.now();
      job.lastProgress=now;
      job.record.duration=duration;
      job.record.lastFrameAt=new Date(now).toISOString();
      job.record.startedAt ||= new Date(now - duration*1000).toISOString();
      if (job.record.phase==='starting') {
        job.record.phase='recording';
        job.record.message='画面正在写入电脑。';
      }
      if (now-job.lastSave>4000) {
        try {this.save(job.record);job.lastSave=now;}
        catch {void this.stop('磁盘状态写入失败，已停止录像。',{interrupted:true});}
      }
    }
  }

  async stop(reason, {nonce, interrupted=false}={}) {
    const job=this.job;
    if (!job || nonce && nonce!==job.nonce) return;
    if (job.continuing) {
      job.reason ||= reason;
      return job.done;
    }
    if (!job.reason) {
      job.reason=reason;
      job.interrupted=interrupted;
      job.record.phase='finalizing';
      job.record.message='正在保存已录制的画面。';
      job.child.stdin.end('q\n');
      job.force=setTimeout(()=>{job.interrupted=true;job.child.kill();},6500);
    }
    await job.done;
  }

  open(claims, id) {
    const record=this.read(id);
    if (!this.belongs(record, claims)) throw new Error('当前实验没有可播放的这段录像。');
    const {bytes, playable}=this.summary(record);
    if (!playable) throw new Error('当前实验没有可播放的这段录像。');
    const filename=path.join(this.folder(id),'video.mp4');
    const size=record.phase==='interrupted'?scanMp4Fragments(filename,bytes).usableBytes:bytes;
    return {filename, size, downloadName:'ColorLens-'+record.requestedAt.replace(/[:.]/g,'-')+'-'+id.slice(0,8)+'.mp4'};
  }

  remove(claims,id) {
    const record=this.read(id);
    if (!this.belongs(record,claims) || activePhases.includes(record.phase)) throw new Error('当前实验无法删除这段录像。');
    const directory=this.folder(id);
    for (const name of ['video.mp4','clip.tmp','clip.json']) rmSync(path.join(directory,name),{force:true});
    rmdirSync(directory);
  }
}

