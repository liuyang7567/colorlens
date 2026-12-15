import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { rmdirSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { createServer, isIPv4 } from 'node:net';
import { createSocket } from 'node:dgram';
import path from 'node:path';
import {pcmWave,trimQuietEdges} from './audio.mjs';
import {VideoRecorder} from './video.mjs';

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const rtmpConnectionIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const previewRetryDelays = [1200, 3500];
const previewStableMs = 20_000;
const receiverLimitMs = 2 * 60 * 60 * 1000;
const liveInputSource = input => (input?.online ?? input?.ready) ? input.source?.id || input.onlineTime || input.readyTime : null;
export function subnet(address, mask) {
  const bytes = address.split('.').map(Number), masks = mask.split('.').map(Number);
  if (bytes.length !== 4 || masks.length !== 4 || [...bytes, ...masks].some((value) => !Number.isInteger(value) || value < 0 || value > 255)) throw new Error('无效 IPv4 地址。');
  const bits = masks.map((value) => value.toString(2).padStart(8, '0')).join('');
  if (!/^1+0*$/.test(bits)) throw new Error('无效子网掩码。');
  const prefix = bits.indexOf('0');
  return bytes.map((value, index) => value & masks[index]).join('.') + '/' + (prefix < 0 ? 32 : prefix);
}
export function networks() {
  return Object.entries(networkInterfaces()).flatMap(([name, entries]) => entries.filter((entry) => entry.family === 'IPv4' && !entry.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address)).map((entry) => ({ name, address: entry.address, scope: subnet(entry.address, entry.netmask) })));
}
async function port(address = '127.0.0.1') {
  const probe = createServer();
  await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(0, address, resolve); });
  const number = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return number;
}
async function udpPort() {
  const probe = createSocket('udp4');
  await new Promise((resolve, reject) => { probe.once('error', reject); probe.bind(0, '127.0.0.1', resolve); });
  const number = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return number;
}
export function runProcess(filename, argumentsList, options = {}) {
  const child = spawn(filename, argumentsList, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], ...options });
  return child;
}
export class CaptureEngine {
  constructor({ runtime, state, allowFirewall, testMode = false, publisherStore = null, testNetworks }) {
    this.runtime = runtime;
    this.state = state;
    this.allowFirewall = testMode ? async () => null : allowFirewall;
    this.testMode = testMode;
    this.getNetworks = testMode ? () => (testNetworks?.() ?? [{name:'自动化测试 · 人工图案',address:'127.0.0.1',scope:'127.0.0.1/32'}])
      .filter(({address}) => isIPv4(address) && address.startsWith('127.')) : networks;
    this.publisherStore = publisherStore;
    this.publisherRemembered = false;
    this.publisherReused = false;
    this.rememberedPublisherNetwork = null;
    this.devices = new Map();
    this.owner = null;
    this.running = false;
    this.busy = false;
    this.polling = false;
    this.error = '';
    this.ownerExpires = 0;
    this.children = new Set();
    this.transition = 0;
    this.stopPromise = null;
    mkdirSync(state, { recursive: true });
    this.video = new VideoRecorder({state,
      launch:(device, filename, options)=>this.spawnVideo(device, filename, options),
      launchSegments:(device, filename, options)=>this.spawnSegmentedVideo(device, filename, options)});
  }
  bind(claims) {
    if (this.owner && (this.owner !== claims.user_id || this.ownerIssuer && claims.issuer && this.ownerIssuer !== claims.issuer) && (this.running || this.busy || this.devices.size)) throw new Error('本机助手已绑定另一个账号或工作区，请先结束原连接。');
    const previousExpiry=this.owner===claims.user_id?this.ownerExpires||0:0;
    const issuer = claims.issuer || this.ownerIssuer;
    const bindingChanged = this.owner !== claims.user_id || this.ownerIssuer !== issuer;
    this.owner = claims.user_id;
    this.ownerIssuer = issuer;
    if (bindingChanged) this.loadSavedPublisher();
    // A delayed/shorter observer ticket cannot shorten another valid window's media lease.
    this.ownerExpires = Math.max(previousExpiry,claims.expires_at);
    if (!this.devices.size) this.addDevice('小米 AI 眼镜');
  }
  addDevice(label) {
    if (!this.owner || this.devices.size >= 3) throw new Error('请先配对账号；本预览版每个本机助手最多 3 台设备。');
    const id = randomUUID(), name = String(label).trim();
    if (!name || name.length > 60) throw new Error('设备名称需为 1–60 字。');
    const device = { id, publisherId: id, label: name, raw: 'input/' + randomBytes(12).toString('hex'), processed: 'preview/' + randomBytes(12).toString('hex'), password: randomBytes(24).toString('hex'), ready: false, online: false, error: '', transcoder: null, previewFailures: 0, previewRetryAt: 0, previewReadySince: null };
    this.devices.set(id, device);
    if (this.running) this.saveConfiguration();
    return id;
  }
  loadSavedPublisher() {
    const saved = this.ownerIssuer ? this.publisherStore?.read(this.owner, this.ownerIssuer) : null;
    if (saved && saved.owner === this.owner && saved.issuer === this.ownerIssuer &&
        /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(saved.id) &&
        /^input\/[a-f0-9]{24}$/.test(saved.raw) && /^[a-f0-9]{48}$/.test(saved.password)) {
      this.rememberedPublisherNetwork = { address: saved.address, scope: saved.scope,
        adapterName: typeof saved.adapterName === 'string' ? saved.adapterName : undefined };
      return saved;
    }
    this.rememberedPublisherNetwork = null;
    return null;
  }
  setPublisherPreference(claims, {deviceId, remember, receiverRevision}) {
    const device = this.devices.values().next().value;
    if (!this.publisherStore || !this.running || this.busy || !device || device.id !== deviceId || claims.user_id !== this.owner || claims.issuer !== this.ownerIssuer || typeof remember !== 'boolean') throw new Error('请先连接本实验的默认眼镜，再设置直播地址。');
    if (receiverRevision !== this.transition) throw new Error('接收已切换，请核对当前直播后再设置地址。');
    if (remember === this.publisherRemembered) return;
    if (remember) {
      const network = this.getNetworks().find(item => item.address === this.address && item.scope === this.scope);
      if (!device.addressConfirmed || !network) throw new Error('请先在当前网络收到眼镜画面，再记住直播地址。');
      const remembered = { address: this.address, scope: this.scope, adapterName: network.name };
      this.publisherStore.save({owner:this.owner, issuer:this.ownerIssuer, ...remembered, id:device.publisherId, raw:device.raw, password:device.password});
      this.rememberedPublisherNetwork = remembered;
    } else {
      this.publisherStore.forget(this.owner, this.ownerIssuer);
      this.publisherReused = false;
      this.rememberedPublisherNetwork = null;
    }
    this.publisherRemembered = remember;
  }
  completeRememberedAdapter(device) {
    const remembered = this.rememberedPublisherNetwork;
    if (!this.publisherReused || !remembered || remembered.adapterName || this.ownerExpires <= Date.now()) return;
    const matches = this.getNetworks().filter(item => item.address === this.address);
    const network = matches[0];
    if (matches.length !== 1 || network.scope !== this.scope || !network.name) return;
    try {
      const saved = this.publisherStore.read(this.owner, this.ownerIssuer);
      if (!saved || saved.owner !== this.owner || saved.issuer !== this.ownerIssuer ||
          saved.address !== network.address || saved.scope !== network.scope || saved.id !== device.publisherId ||
          saved.raw !== device.raw || saved.password !== device.password) return;
      if (typeof saved.adapterName === 'string' && saved.adapterName) {
        this.rememberedPublisherNetwork = { ...remembered, adapterName: saved.adapterName };
        return;
      }
      this.publisherStore.save({ ...saved, adapterName: network.name });
      this.rememberedPublisherNetwork = { ...remembered, adapterName: network.name };
    } catch {
      // Keep using the existing profile. The next reception can retry the optional upgrade.
    }
  }
  async start(address, approve = this.allowFirewall) {
    if (this.busy || this.stopPromise) throw new Error('接收端正在切换状态，请稍候。');
    if (this.testMode && (!isIPv4(address) || !address.startsWith('127.'))) throw new Error('自动化测试只允许回环地址。');
    if (this.running) {
      if (this.address !== address) throw new Error('请先停止接收，再切换网络。');
      return;
    }
    if (this.firewall) throw new Error('上次临时防火墙清理尚未确认，请先再次停止接收以完成清理。');
    const choice = this.getNetworks().find((item) => item.address === address);
    if (!choice || !this.owner || this.ownerExpires <= Date.now()) throw new Error('请确认当前会话有效，并选择当前电脑的局域网地址。');
    this.busy = true;
    const transition = ++this.transition;
    this.receiverStart = transition;
    const current = () => { if (transition !== this.transition) throw new Error('接收已取消或配对已结束，请重新确认开始。'); };
    this.error = '';
    try {
      this.address = choice.address;
      this.scope = choice.scope;
      this.internalPassword = randomBytes(24).toString('hex');
      this.ports = { rtmp: this.testMode ? await port(this.address) : 1935, api: await port(), rtc: await port(), ice: await udpPort(), rtsp: await port() };
      current();
      this.sessionDirectory = path.join(this.state, randomUUID());
      mkdirSync(this.sessionDirectory);
      this.configurationPath = path.join(this.sessionDirectory, 'mediamtx.yml');
      for (const device of this.devices.values()) {
        device.publisherId = device.id;
        device.raw = 'input/' + randomBytes(12).toString('hex');
        device.processed = 'preview/' + randomBytes(12).toString('hex');
        device.password = randomBytes(24).toString('hex');
        device.addressConfirmed = false;
      }
      this.publisherRemembered = this.publisherReused = false;
      const saved = this.loadSavedPublisher();
      const first = this.devices.values().next().value;
      if (first && saved?.address === this.address && saved.scope === this.scope) {
        Object.assign(first,{publisherId:saved.id,raw:saved.raw,password:saved.password});
        this.publisherRemembered = this.publisherReused = true;
      }
      this.saveConfiguration();
      const media = runProcess(path.join(this.runtime, 'mediamtx.exe'), [this.configurationPath], { cwd: this.sessionDirectory });
      this.media = media;
      this.children.add(media);
      media.stdout.resume(); media.stderr.resume();
      media.on('error', () => { this.error = '媒体程序无法启动，请检查便携组件是否完整。'; });
      media.on('exit', () => {
        this.children.delete(media);
        if (this.media === media && this.running) { this.error = '媒体接收程序已退出，请重新启动接收。'; void this.stop(); }
      });
      for (let attempt = 0; attempt < 50; attempt += 1) {
        current();
        try { await this.api('/v3/paths/list'); current(); break; }
        catch { current(); if (attempt === 49 || media.exitCode !== null) throw new Error('媒体端口启动失败，可能已被其他应用占用。'); await delay(150); }
      }
      current();
      this.firewall = await approve({ directory: this.sessionDirectory, program: path.join(this.runtime, 'mediamtx.exe'), address: this.address, scope: this.scope, port: this.ports.rtmp }, current);
      current();
      this.running = true;
      this.startedAt = Date.now();
      this.timer = setInterval(() => { void this.tick(); }, 800);
    } catch (error) {
      await this.stop();
      throw error;
    } finally { this.busy = false; }
  }
  saveConfiguration() {
    if (!this.configurationPath) return;
    const permissions = [{ action: 'api' }];
    const paths = {};
    for (const device of this.devices.values()) {
      permissions.push({ action: 'read', path: device.raw }, { action: 'publish', path: device.processed }, { action: 'read', path: device.processed });
      paths[device.raw] = { source: 'publisher' }; paths[device.processed] = { source: 'publisher' };
    }
    const users = [{ user: 'bridge', pass: this.internalPassword, ips: ['127.0.0.1', this.address], permissions }, ...[...this.devices.values()].map((device) => ({ user: device.publisherId, pass: device.password, ips: [this.scope], permissions: [{ action: 'publish', path: device.raw }] }))];
    writeFileSync(this.configurationPath, JSON.stringify({ logLevel: 'warn', logDestinations: ['stdout'], dumpPackets: false, authMethod: 'internal', authInternalUsers: users, api: true, apiAddress: `127.0.0.1:${this.ports.api}`, metrics: false, pprof: false, playback: false, rtsp: false, rtspAddress: `127.0.0.1:${this.ports.rtsp}`, rtspTransports: ['tcp'], rtmp: true, rtmpAddress: `${this.address}:${this.ports.rtmp}`, rtmpEncryption: 'no', hls: false, webrtc: false, webrtcAddress: `127.0.0.1:${this.ports.rtc}`, webrtcAllowOrigins: [], webrtcLocalUDPAddress: `127.0.0.1:${this.ports.ice}`, webrtcLocalTCPAddress: '', webrtcIPsFromInterfaces: false, webrtcAdditionalHosts: ['127.0.0.1'], webrtcICEServers2: [], srt: false, moq: false, pathDefaults: { record: false, overridePublisher: false }, paths }, null, 2));
  }
  authorization() { return 'Basic ' + Buffer.from('bridge:' + this.internalPassword).toString('base64'); }
  async api(endpoint) {
    const response = await fetch(`http://127.0.0.1:${this.ports.api}${endpoint}`, { headers: { Authorization: this.authorization() }, signal: AbortSignal.timeout(1500) });
    if (!response.ok) throw new Error('媒体状态读取失败。');
    return response.json();
  }
  inputUrl(device) { return `rtmp://${this.address}:${this.ports.rtmp}/${device.raw}?user=bridge&pass=${this.internalPassword}`; }
  outputUrl(device) { return `rtsp://bridge:${this.internalPassword}@127.0.0.1:${this.ports.rtsp}/${device.processed}`; }
  async tick() {
    if (!this.running || this.polling) return;
    this.polling = true;
    const transition = this.transition;
    try {
      if (this.ownerExpires <= Date.now() || Date.now() - this.startedAt > receiverLimitMs) { this.error = '采集授权或本次两小时接收时段已到期，请重新配对并启动。'; await this.stop(); return; }
      if (!this.getNetworks().some((item) => item.address === this.address && item.scope === this.scope)) {
        this.error = '电脑网络已变化。请重新开始采集，并在小米眼镜 App 使用本次直播地址。';
        await this.stop('电脑网络变化，已保留中断前的录像。');
        return;
      }
      const paths = (await this.api('/v3/paths/list')).items;
      if (!this.running || transition !== this.transition) return;
      if(this.error==='暂时无法读取接收状态；请检查连接或重新启动。')this.error='';
      const defaultDevice = this.devices.values().next().value;
      for (const device of this.devices.values()) {
        const input = paths.find((item) => item.name === device.raw), processed = paths.find((item) => item.name === device.processed);
        const online = Boolean(input?.online ?? input?.ready);
        const source = liveInputSource(input);
        const replaced = Boolean(device.inputSource && source && device.inputSource !== source);
        device.online = online;
        device.inputSource = source;
        device.publisherConnection = online && input.source?.type === 'rtmpConn' && rtmpConnectionIdPattern.test(input.source.id || '') ? input.source.id : null;
        device.tracks = input?.tracks2 || []; device.bytes = input?.inboundBytes || 0;
        if (!online || replaced) {
          Object.assign(device,{error:'',previewFailures:0,previewRetryAt:0,previewReadySince:null});
          if (device.transcoder) { const child = device.transcoder; device.transcoder = null; child.kill(); }
          if (this.video.job?.deviceId === device.id) {
            void this.video.stop('眼镜直播断开，已保留中断前的片段。',{interrupted:true});
          }
        }
        const previewOnline = Boolean(online && this.frame && this.frame.source===source && Date.now()-this.frame.stamp<3000);
        const now = performance.now();
        if (online && !device.transcoder && !device.error && !previewOnline && now >= device.previewRetryAt) this.startPreview(device);
        device.ready = Boolean(device.transcoder && previewOnline);
        if (device.ready && !device.addressConfirmed) {
          device.addressConfirmed = true;
          if (device === defaultDevice) this.completeRememberedAdapter(device);
        }
        device.previewReadySince = device.ready ? device.previewReadySince ?? now : null;
        if (device.previewFailures && device.previewReadySince !== null && now - device.previewReadySince >= previewStableMs) {
          device.previewFailures = 0;
        }
        device.previewSource = device.ready ? source : null;
      }
    } catch { if (this.running) this.error = '暂时无法读取接收状态；请检查连接或重新启动。'; }
    finally { this.polling = false; }
  }
  status() {
    const devices = [...this.devices.values()].map((device,index) => ({
      id:device.id,label:device.label,online:device.online,ready:device.ready,previewSource:device.previewSource||null,tracks:device.tracks||[],bytes:device.bytes||0,error:device.error,
      publisherConnection:this.running&&device.online?device.publisherConnection||null:null,
      previewRecovering:Boolean(this.running&&device.online&&!device.ready&&device.previewFailures&&!device.error),
      publishUrl:this.running?`rtmp://${this.address}:${this.ports.rtmp}/${device.raw}?user=${device.publisherId}&pass=${device.password}`:null,
      canRemember:Boolean(index===0&&this.running&&this.publisherStore&&this.ownerIssuer&&(device.addressConfirmed||this.publisherRemembered)),
      remembered:Boolean(index===0&&this.running&&this.publisherRemembered),
      reusedAddress:Boolean(index===0&&this.running&&this.publisherReused),
      addressConfirmed:Boolean(this.running&&device.addressConfirmed)
    }));
    const networks = this.getNetworks();
    const saved = this.rememberedPublisherNetwork;
    const rememberedNetwork = saved && networks.find(item => item.address === saved.address && item.scope === saved.scope);
    const movedAdapter = !rememberedNetwork && saved?.adapterName
      ? networks.filter(item => item.name === saved.adapterName && item.scope === saved.scope) : [];
    const candidate = movedAdapter.length === 1 ? movedAdapter[0] : null;
    const updatedNetworkAddress = candidate && !networks.some(item => item !== candidate && item.address === candidate.address)
      ? candidate.address : null;
    return {running:this.running,busy:this.busy||Boolean(this.stopPromise),owner:this.owner,error:this.error,cleanupPending:Boolean(this.firewall)&&!this.running,address:this.address||null,scope:this.scope||null,receiverRevision:this.transition,devices,networks,
      rememberedNetworkAddress:rememberedNetwork?.address||null,updatedNetworkAddress,
      offlineSpeech:existsSync(path.join(this.runtime,'whisper','ggml-base-q5_1.bin'))};
  }
  startVideo(claims, payload, continuation) {
    if (payload.consent !== true || typeof payload.withAudio !== 'boolean') throw new Error('请确认开始本机录像。');
    const device = this.devices.get(payload.deviceId);
    if (!this.running || !device?.online) throw new Error('请先在小米眼镜 App 开播，等助手收到画面。');
    if (payload.withAudio && !device.tracks.some(track=>/Audio|Opus|AAC/i.test(track.codec))) throw new Error('眼镜当前没有音轨，可取消声音选项后录像。');
    const transition = this.transition;
    const source = device.inputSource;
    const eligible = () => Boolean(source && continuation.valid() && this.running && this.transition === transition &&
      this.devices.get(device.id) === device && device.online && device.inputSource === source &&
      this.ownerExpires > Date.now() && Date.now() - this.startedAt < receiverLimitMs &&
      this.getNetworks().some(network => network.address === this.address && network.scope === this.scope));
    return this.video.start(claims, device, payload.withAudio, continuation && payload.autoContinue === true ? {
      started: continuation.started,
      current: source ? eligible : undefined,
      remainingSeconds: Math.ceil((receiverLimitMs - (Date.now()-this.startedAt))/1000),
      valid: async () => {
        if (!eligible()) return false;
        const { items } = await this.api('/v3/paths/list');
        return eligible() && liveInputSource(items.find(item => item.name === device.raw)) === source;
      }
    } : undefined);
  }
  videoInputArguments(device, withAudio) {
    return [
      '-hide_banner','-loglevel','error','-stats_period','0.5','-progress','pipe:1',
      '-rw_timeout','10000000','-analyzeduration','1500000','-i',this.inputUrl(device),'-map','0:v:0',
      ...(withAudio?['-map','0:a:0','-c:a','aac','-b:a','96k']:['-an']),
      '-vf',"scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      '-c:v','libx264','-preset','veryfast','-crf','23','-pix_fmt','yuv420p','-threads','3',
      '-force_key_frames','expr:gte(t,n_forced*2)'
    ];
  }
  spawnVideo(device, filename, {withAudio,budget,maxSeconds}) {
    return this.startVideoProcess([...this.videoInputArguments(device,withAudio),'-t',String(maxSeconds),'-fs',String(budget),
      '-movflags','+frag_keyframe+empty_moov+default_base_moof','-f','mp4','-n',filename]);
  }
  spawnSegmentedVideo(device, pattern, {withAudio,segmentSeconds,totalSeconds,list}) {
    // The segment muxer ignores -fs. Bound bitrate and track on-disk sizes in the recorder.
    // Allow for keyframe timestamp rounding near the segment boundary.
    // Keep the audio lead. Without B-frames, the MP4 edit list does not trim audio at the split.
    const mp4Header=withAudio?'delay_moov':'empty_moov';
    const flushFragments=withAudio?':flush_packets=1':'';
    return this.startVideoProcess([...this.videoInputArguments(device,withAudio),...(withAudio?['-fps_mode:v','vfr','-bf','0']:[]),
      '-maxrate','2000k','-bufsize','2000k',
      '-t',String(totalSeconds),'-f','segment','-segment_time',String(segmentSeconds),'-segment_time_delta','0.05','-reset_timestamps','1',
      '-segment_format','mp4','-segment_format_options',`movflags=+frag_keyframe+${mp4Header}+default_base_moof:frag_duration=1000000${flushFragments}`,
      '-segment_list',list,'-segment_list_type','csv','-n',pattern]);
  }
  startVideoProcess(args) {
    const child=runProcess(path.join(this.runtime,'ffmpeg.exe'),args);
    this.children.add(child);
    child.once('close',()=>this.children.delete(child));
    return child;
  }
  async transcribe(deviceId, language, signal,duration=30) {
    if (this.speechBusy) throw new Error('已有一段语音正在处理，请等待或取消。');
    const device = this.devices.get(deviceId);
    if (!this.running || !device?.online || !device.tracks.some((track) => /Audio|Opus|AAC/i.test(track.codec))) throw new Error('眼镜当前没有可读取的音轨。');
    if (!['zh', 'en', 'auto'].includes(language)) throw new Error('转写语言无效。');
    if(![6,30].includes(duration))throw new Error('语音读取时长无效。');
    this.speechBusy = true;
    this.speechProgress={phase:'connecting',duration,capturedMs:0};
    const children = [];
    const stop = () => children.forEach((child) => child.kill());
    signal?.addEventListener('abort', stop, { once: true });
    try {
      let received=0;
      const pcm = await this.collect(path.join(this.runtime, 'ffmpeg.exe'), ['-hide_banner', '-loglevel', 'error', '-nostdin', '-rw_timeout', '10000000', '-i', this.inputUrl(device), '-t', String(duration), '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1'], 2 * 1048576, 45000, children, signal,undefined,chunk=>{received+=chunk.length;this.speechProgress={phase:'listening',duration,capturedMs:Math.min(duration*1000,Math.floor(received/32))};});
      const capturedAt=new Date().toISOString(),durationSeconds=pcm.length/32000;
      const speech=trimQuietEdges(pcm);if(!speech)throw new Error('未检测到清晰语音，请等收到音轨提示后再说话。');const wav=pcmWave(speech);
      this.speechProgress={phase:'recognizing',duration,capturedMs:duration*1000};
      // The native CLI requires a relative model path for non-ASCII installations.
      const transcript = await this.collect(path.join(this.runtime, 'whisper', 'Release', 'whisper-cli.exe'), ['-m', 'ggml-base-q5_1.bin', '-f', '-', '-of', 'memory', '-l', language, '-nt', '-np', '-ng', '-t', '4'], 65536, 180000, children, signal, wav,undefined,path.join(this.runtime,'whisper'));
      const text = transcript.toString('utf8').trim();
      if (!text || text.length > 12000) throw new Error('未识别到可用语音，请检查音量并重试。');
      return {text,deviceId:device.id,deviceLabel:device.label,language,durationSeconds,requestedDuration:duration,source:'眼镜音轨 · '+device.label+' · 约 '+durationSeconds.toFixed(1)+' 秒本机离线转写',capturedAt,needsReview:true};
    } finally { stop(); this.speechBusy = false;this.speechProgress={phase:'idle'}; signal?.removeEventListener('abort', stop); }
  }
  async collect(filename, argumentsList, maximum, timeout, children, signal, input,onData,cwd) {
    if (signal?.aborted) throw new Error('语音转写已取消。');
    const child = runProcess(filename, argumentsList,{cwd}); children.push(child); this.children.add(child);
    return new Promise((resolve, reject) => {
      const output = []; let length = 0; let exceeded = false;
      const timer = setTimeout(() => { exceeded = true; child.kill(); }, timeout);
      child.stdout.on('data', (chunk) => { length += chunk.length; if (length > maximum) { exceeded = true; child.kill(); } else {output.push(chunk);onData?.(chunk);} });
      child.stderr.resume(); child.stdin.on('error', () => {});
      child.on('error', () => { clearTimeout(timer); this.children.delete(child); reject(new Error('离线语音组件无法启动，请检查安装文件。')); });
      child.on('close', (code) => { clearTimeout(timer); this.children.delete(child); if (signal?.aborted) reject(new Error('语音转写已取消。')); else if (code !== 0 || exceeded) reject(new Error('本机音频读取或转写失败/超时，请检查音轨后重试。')); else resolve(Buffer.concat(output)); });
      child.stdin.end(input);
    });
  }
  stop(videoInterruption) {
    this.transition++;
    this.running = false;
    if (this.stopPromise) return this.stopPromise;
    this.stopPromise = this.finishStop(videoInterruption).finally(() => { this.stopPromise = null; });
    return this.stopPromise;
  }
  async finishStop(videoInterruption) {
    clearInterval(this.timer);
    let signalFailed = false;
    if(this.video.job)await this.video.stop(videoInterruption || '本机接收已停止，录像已结束。',{interrupted:Boolean(videoInterruption)});
    try { if (this.sessionDirectory) writeFileSync(path.join(this.sessionDirectory, 'stop.signal'), 'stop'); }
    catch { signalFailed = true; this.error = '媒体已停止，但本机会话目录不可写；请检查磁盘，必要时在启动器点“停止并退出”。'; }
    for (const device of this.devices.values()) {
      Object.assign(device,{ready:false,online:false,error:'',transcoder:null,inputSource:null,previewSource:null,previewFailures:0,previewRetryAt:0,previewReadySince:null});
    }
    for (const child of this.children) child.kill();
    this.children.clear(); this.media = null;
    await delay(100);
    if(this.configurationPath){
      try { rmSync(this.configurationPath,{force:true}); }
      catch { this.error ||= '媒体已停止，临时配置未能清理，请检查本机目录权限。'; }
      this.configurationPath = null;
    }
    if(this.sessionDirectory && !this.firewall){try{rmSync(path.join(this.sessionDirectory,'stop.signal'),{force:true});rmdirSync(this.sessionDirectory)}catch{}this.sessionDirectory=null;}
    if (this.firewall?.statePath) {
      let removed = false;
      for (let attempt = 0; attempt < 30; attempt += 1) {
        try { removed = JSON.parse(readFileSync(this.firewall.statePath, 'utf8').replace(/^\uFEFF/, '')).state === 'removed'; } catch {}
        if (removed) break;
        await delay(250);
      }
      if (!removed) this.error = signalFailed ? '媒体已停止，但无法写入临时放行的清理标记；请在启动器点“停止并退出”，等待清理后再重新打开。' : '媒体已停止，但尚未确认临时防火墙规则已移除，请在助手中查看清理状态。';
      else this.firewall = null;
    }
  }
  async unbind() {
    await this.stop(); this.owner = null; this.ownerIssuer = null; this.ownerExpires = 0; this.rememberedPublisherNetwork = null; this.devices.clear();
  }
}

