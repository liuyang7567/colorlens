import {analyzePixels} from '../src/photo.mjs';
import {request,uploadFile,saveBlob,sha,unbase64} from './transport.mjs';
import QR from '../third-party/qr.mjs';

const mobile=Boolean(window.LensLink);
let serial=0;
const pending=new Map();
window.lensReply=(id,error,value)=>{
  const task=pending.get(id);if(!task)return;
  pending.delete(id);clearTimeout(task.timer);error?task.reject(Error(error)):task.resolve(value);
};
async function call(command,data={}){
  if(!mobile){
    const value=await window.desktopLab.optics(command,data);
    if(value?.errorMessage)throw Error(value.errorMessage);
    return value;
  }
  return new Promise((resolve,reject)=>{
    const id=++serial;
    const timer=setTimeout(()=>window.lensReply(id,'操作超时，请重新尝试。'),['scan','devices','movieOpen'].includes(command)?180000:command==='movieFrame'?30000:12000);
    pending.set(id,{resolve,reject,timer});LensLink.dispatch(id,command,JSON.stringify(data));
  });
}
const make=(tag,text,cls)=>{const item=document.createElement(tag);if(text)item.textContent=text;if(cls)item.className=cls;return item;};
const now=ms=>new Date(ms).toLocaleTimeString('zh-CN',{hour12:false});
const mmss=s=>Math.floor(s/60)+':'+String(s%60).padStart(2,'0');
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const date=()=>{const d=new Date();return new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,10);};
const modes={live:'实时预览',hold:'冻结帧',file:'本机照片',movie:'录像取帧'};
function launch(){
 const nav=document.getElementById('nav-optics');if(!nav)return;
 const win=make('dialog');win.id='lens';win.setAttribute('aria-labelledby','ls-title');
 const btn=(id,text,cls='')=>`<button type="button" id="ls-${id}" class="${cls}">${text}</button>`;
 const row=(id,label)=>`<button type="button" id="ls-${id}" class="sample"><span class="swatch">${id.toUpperCase()}</span><span><b>${label}</b><span class="rgb">RGB　—</span><span class="lab">Lab　—</span></span></button>`;
 const connect=mobile?`
    <p>打开电脑端「眼镜采集」，启动接收并显示配对码。两台设备需连接同一可信网络。</p>
    <div class="line">${btn('scan','扫描电脑配对码','go')}${btn('leave','断开连接','danger')}</div>
    <details id="ls-manual"><summary>手动粘贴配对码</summary><div class="line"><input type="password" autocomplete="off" id="ls-code" placeholder="粘贴本次配对码" maxlength="190" aria-label="配对码">${btn('pair','连接')}</div></details>
    <section><h3>眼镜与手机</h3><div class="line">${btn('devices','查看已配对设备')}${btn('bt','蓝牙设置')}</div>
    <select id="ls-device" aria-label="核对蓝牙设备" hidden></select><p>蓝牙列表仅用于核对设备。请在小米眼镜 App 确认连接并启停直播。</p></section>
    ${btn('handoff','复制推流地址并打开小米眼镜','go wide')}`:`
    <div id="ls-net"><p>选择与手机同一局域网的网卡。仅在可信的专用网络中接收。</p>
      <div class="line"><select id="ls-address" aria-label="本机网卡"></select>${btn('refresh','刷新')}</div>${btn('start','启动接收','go wide')}</div>
    <div id="ls-receive" hidden><div class="line">${btn('invite','显示配对码','go')}${btn('revoke','撤销配对')}${btn('stop','停止接收','danger')}</div>
     <div id="ls-invitation" hidden><canvas id="ls-qr" aria-label="仅供本次手机连接的二维码"></canvas><p id="ls-expiry"></p>${btn('copyPair','复制配对码')}</div>
     <p>手机打开「更多 → 眼镜采集」扫码。也可以直接将本次推流地址交给官方 App。</p>${btn('copy','复制推流地址','wide')}</div>`;
 const recording=mobile?`<h3>电脑端录像</h3><p id="ls-permission">配对后，请在电脑「录像」页允许手机控制静音录像。</p><div class="line">${btn('remote','开始静音录像','go')}${btn('remoteEnd','结束录像','danger')}</div><p>手机发起的片段保存到电脑录像收件箱。断开手机后电脑可继续录像，结束前请检查电脑状态。</p>`:`
   <h3>保存到电脑</h3><p>在录像库选择实验或收件箱。录像单独存储，请另行导出备份。</p><label id="ls-permit"><input id="ls-authorize" type="checkbox">允许本次配对手机发起静音录像</label>
   <label><input id="ls-audio" type="checkbox">录入眼镜声音</label><label><input id="ls-split" type="checkbox" checked>自动续录下一段</label>
   <div class="line">${btn('record','开始录像','go')}${btn('finish','结束并保存','danger')}</div>
   <p>单段最长 30 分钟或 512 MB。录像库上限 4 GB，接收最长 2 小时。</p>
   <section><h3>录像库</h3><select id="ls-collection" aria-label="录像归属"></select><div id="ls-clips"></div></section>
   <section><h3>语音摘记</h3><p>从直播音轨读取普通话，在电脑上转为文字。校对后可随冻结帧归档。</p>
   <div class="line">${btn('speech','听写 6 秒')}${btn('long','听写 30 秒')}${btn('cancelVoice','取消听写')}</div><p id="ls-progress"></p></section>`;
 win.innerHTML=`<div class="ls-head"><span class="ls-mark"><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M3 18 6 8q1-3 4-2M29 18 26 8q-1-3-4-2M13 18q3-3 6 0"/><circle cx="8" cy="19" r="5"/><circle cx="24" cy="19" r="5"/></svg></span><h2 id="ls-title">眼镜采集</h2><span id="ls-status"></span>${btn('exit','返回','close-dialog')}</div>
 <div class="ls-body"><div class="viewer">
 <div class="ls-preview"><div id="ls-empty"><svg viewBox="0 0 168 92" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M1 22V1H22 M146 1h21v21M1 70v21h21M146 91h21V70"/><path d="M43 54l8-27q2-6 12-5M125 54l-8-27q-2-6-12-5M76 52q8-6 16 0" stroke-width="3"/><rect x="42" y="43" width="34" height="23" rx="10" stroke-width="3"/><rect x="92" y="43" width="34" height="23" rx="10" stroke-width="3"/></svg>
 <strong id="ls-wait"></strong><span id="ls-hint"></span></div>
 <div id="ls-image" hidden><canvas id="ls-frame" tabindex="0" aria-label="点击画面定位，方向键微调"></canvas><i id="ls-boxa">A</i><i id="ls-boxb">B</i></div>
 <div class="ls-tag" id="ls-rec" hidden></div><span id="ls-static" hidden></span>${btn('zoom','放大 2×')}</div>
 <div class="ls-meta"><strong id="ls-source">等待图像</strong><span id="ls-meta"></span></div>
 <div class="line actions">${btn('freeze','冻结当前帧','go')}${btn('load','导入照片')}${btn('send','转到显色分析')}<input type="file" id="ls-input" hidden accept="image/jpeg,image/png,image/webp"></div>
 <div class="line" id="ls-shared" hidden>${btn('pin','共享定格')}${btn('getPin','取同一帧')}</div>
 <p id="ls-tip">直播画面经过压缩。建议固定机位和光源，使用高清原图复核。</p>
 <div id="ls-banner" role="status" hidden></div>
 </div><div class="ls-aside"><div class="ls-tabs">${btn('connect','连接')}${btn('observe','测色')}${btn('archive','归档')}${btn('video','录像')}</div>
 <div class="ls-panels"><div id="ls-conflict" hidden><p role="alert"><strong id="ls-owner"></strong></p>${btn('return','返回原实验继续采集','go wide')}</div>
 <div id="ls-p-connect"><h3 id="ls-peer">连接工作台</h3>${connect}
 <details><summary>如何开始和结束直播</summary><p>1　电脑启动接收，手机配对。配对码仅能使用一次，有效期 2 分钟。</p><p>2　复制地址，在小米眼镜 App 的自定义 RTMP 直播设置中粘贴完整地址并开播。请勿外传或保留剪贴板内容。</p><p>3　检查是否收到画面。若一直等待，请确认设备在同一网段、路由器允许设备互访、专用网络允许接收端口 1935 和配对端口 45847。</p><p>4　结束录像后在官方 App 停播，再在电脑停止接收。断开手机配对不会使已复制的推流地址失效。</p></details></div>
 <div id="ls-p-observe" hidden><div class="ls-reading"><div><small>同帧色差 · ΔE00</small><strong id="ls-de">—</strong></div><div><small>正方形边长</small><select id="ls-size" aria-label="采样边长">${[9,17,25,41,65].map(x=>`<option ${x===25?'selected':''} value="${x}">${x} px</option>`).join('')}</select></div></div>
 ${row('a','样本')}${row('b','参照')}<p id="ls-point">选择样本或参照，再轻点画面。读数取区域中位数。</p>
 <div class="line" id="ls-nudge" hidden><span>微调 1 px</span>${btn('left','←')}${btn('up','↑')}${btn('down','↓')}${btn('right','→')}</div>
 <p id="ls-warn" hidden></p>
 <section><h3>色差趋势 <span id="ls-count">0 点</span></h3><canvas id="ls-plot" width="620" height="128" aria-label="按时间绘制的色差折线图"></canvas>
 <div class="line"><select id="ls-period" aria-label="间隔秒数"><option value="1">每秒</option><option value="5">5 秒</option><option value="10">10 秒</option><option value="30">30 秒</option></select>${btn('trend','开始采样')}${btn('csv','导出 CSV')}${btn('reset','清空')}</div><p>仅供同图相对比较。曲线记录当前采样位置的变化，不能替代仪器读数。</p></section></div>
 <div id="ls-p-archive" hidden><h3>保存到本机实验</h3><p>选择草稿或新建实验。双端实验库各自保存，配对不会同步笔记。</p>
 <input type="search" id="ls-search" placeholder="按标题搜索实验" aria-label="搜索实验"><select id="ls-entry" aria-label="选择实验"></select>
 <div class="line"><input id="ls-name" maxlength="80" placeholder="新实验名称" aria-label="新实验名称">${btn('new','新建')}</div>
 <section><h3>观察记录</h3><textarea id="ls-note" placeholder="填写样本、时间点、光源或校对语音摘记" maxlength="4000"></textarea>
 <p id="ls-savehint">冻结画面或导入照片后，保存图像、区域读数与时序数据。</p>${btn('save','保存图像和读数','go wide')}${btn('view','查看实验笔记','wide')}</section></div>
 <div id="ls-p-video" hidden><details id="ls-playback"><summary>从本机视频中取帧</summary>
   <p>选择保存在本机的眼镜录像，在播放器中定位到需要比较的画面。原始视频留在原处。</p>
   ${btn('chooseVideo','选择视频','wide')}<input id="ls-film" type="file" hidden accept="video/mp4,video/webm,video/quicktime">
   <div id="ls-localFilm" hidden><video id="ls-movie" preload="auto" playsinline muted controls controlslist="nodownload noremoteplayback"></video>
   <div id="ls-vstrip" hidden><img id="ls-still" alt="录像定位画面"><input type="range" min="0" step="1" id="ls-slider" aria-label="录像位置"><p>拖动定位，松手后更新画面。取最近可解码帧，最长边不超过 1920 px。</p></div>
   <div class="line">${btn('earlier','−0.2 秒')}${btn('later','+0.2 秒')}${btn('take','取当前帧','go')}</div>
   <p id="ls-duration"></p>${btn('unload','关闭视频','wide')}</div></details><section>${recording}</section></div></div></div></div>`;
 document.body.append(win);
 const el=id=>win.querySelector('#ls-'+id),book=()=>window.ColorLensNotebook;
 const allowed=['connect','observe','archive','video'];
 const visible=(key,f)=>el(key).hidden=!f;
 const enable=(key,f)=>{if(el(key))el(key).disabled=!f;};
 let zoom=1,pane='connect',selected='a',spots={a:[.35,.5],b:[.65,.5]},current=null,readings=null,held=false,loop=null,stamp=0,until=0,decoded=0,sampleAt=0,trend=false,rows=[],status={},source='',flashTimer,inviting=false;
 let receiving=false,measureAt=0,seq=0,savePending=false,going=false,archiveId='',lookup=0,hadFrame=false,unfiled=false;
 let target=null,choices=new Map(),openedFor='',conflict=false,ready=false,selection=0,searchTimer;
 const writable=e=>!!e?.id&&!e.deleted&&e.data?.status==='draft';
 const notebookId=()=>{const e=book().getEntry();return writable(e)?e.id:'';};
 const entryLabel=e=>[e.data.project||'未设课题','编号 '+e.id,e.data.title,e.data.date].join(' · ');
 const inContext=()=>win.open&&ready&&openedFor===notebookId();
 const selectedTarget=()=>inContext()&&!conflict&&writable(target)&&el('entry').value===target.id;
 const canSend=()=>selectedTarget()||(inContext()&&!conflict&&!target&&!el('entry').value&&!book().getEntry());
 const frame=el('frame'),ctx=frame.getContext('2d',{willReadFrequently:true}),plot=el('plot');
 function alertUser(message,bad=false,ms=5800){clearTimeout(flashTimer);el('banner').textContent=message;el('banner').classList.toggle('bad',bad);visible('banner',true);flashTimer=setTimeout(()=>visible('banner',false),ms);}
 let savedRows=0, noteSaved='', videoVersion=0, clipRequest=0, showing=false;
 const dirty=()=>unfiled||rows.length>savedRows||el('note').value!==noteSaved;
 const hasDraft=()=>savePending||showing||dirty();
 if(!mobile)window.addEventListener('beforeunload',event=>{if(hasDraft()){event.preventDefault();event.returnValue='';}});
 const fail=e=>alertUser(e.message||'本次操作没有完成，请重试。',true,9000);
 function on(name,fn){const b=el(name);if(!b)return;b.onclick=async()=>{const replace=['load','take','pin','getPin','freeze','send','view','return','save'].includes(name);
   if(b.dataset.busy||!win.open||replace&&(showing||savePending))return;
   b.dataset.busy='1';if(replace)showing=true;
   try{await fn();}catch(e){fail(e);}finally{delete b.dataset.busy;if(replace)showing=false;}};}
 function ask(title,copy,confirm='继续'){
   return new Promise(resolve=>{const q=make('dialog');q.className='ls-question';const no=make('button','取消','close-dialog'),yes=make('button',confirm,'go');q.append(make('h3',title),make('p',copy),no,yes);document.body.append(q);no.onclick=()=>q.close();yes.onclick=()=>q.close('ok');q.onclose=()=>{q.remove();resolve(q.returnValue==='ok');};q.showModal();});
 }
 function tab(next){if(next!==pane)visible('banner',false);if(next!=='video')el('movie').pause();pane=next;for(const key of allowed){visible('p-'+key,key===next);el(key).setAttribute('aria-pressed',key===next);}
   win.querySelector('.ls-panels').scrollTop=0;
   if(next==='archive'||next==='video')fitTargetPickers();
   if(next==='video'&&!mobile&&ready)clips().catch(fail);
   if(matchMedia('(max-width:760px)').matches&&win.scrollTop>win.querySelector('.viewer').offsetHeight)win.scrollTop=0;
 }
 allowed.forEach(k=>on(k,()=>tab(k)));
 function cycle(key){selected=key;position();for(const k of ['a','b']){el(k).setAttribute('aria-pressed',k===key);el('box'+k).classList.toggle('active',k===key);}}
 for(const k of ['a','b'])on(k,()=>cycle(k));cycle(selected);
 function resetTrend(){savedRows=0;trend=false;rows=[];sampleAt=0;drawPlot();}
 function pause(){if(trend){trend=false;drawPlot();}}
 function drawPlot(){
   el('trend').textContent=trend?'暂停采样':rows.length?'继续采样':'开始采样';el('count').textContent=rows.length+' 点';
   const c=plot.getContext('2d');c.clearRect(0,0,620,128);c.strokeStyle='#d9e5e4';c.lineWidth=1;
   for(let y=12;y<=112;y+=50){c.beginPath();c.moveTo(0,y);c.lineTo(620,y);c.stroke();}
   c.font='21px sans-serif';c.fillStyle='#526f72';if(!rows.length){c.fillText('等待实时采样',240,73);return;}
   const hi=Math.max(1,Math.ceil(Math.max(...rows.map(r=>r.de)))),span=Math.max(1000,rows.at(-1).time-rows[0].time);
   c.fillText(String(hi),0,21);c.fillText('0',0,119);c.lineWidth=4;c.strokeStyle='#008279';c.beginPath();
   rows.forEach((r,i)=>{const x=60+(r.time-rows[0].time)/span*550,y=112-r.de/hi*100;c[i?'lineTo':'moveTo'](x,y);if(!i)c.fillRect(x-3,y-3,6,6);});c.stroke();
 }
 function position(){
   const container=el('image'),stage=win.querySelector('.ls-preview');
   if(!current||!win.open)return;
   const w=frame.width,h=frame.height,scale=zoom*Math.min(stage.clientWidth/w,stage.clientHeight/h);
   const offset=(outer,inner,fraction)=>inner<=outer?(outer-inner)/2:clamp(outer/2-inner*fraction,outer-inner,0);
   container.style.inset='auto';container.style.margin=0;
   container.style.left=offset(stage.clientWidth,w*scale,spots[selected][0])+'px';
   container.style.top=offset(stage.clientHeight,h*scale,spots[selected][1])+'px';
   container.style.width=w*scale+'px';container.style.height=h*scale+'px';
   for(const r of areas()){const box=el('box'+r.id);box.classList.toggle('low',r.y*scale<25);Object.assign(box.style,{left:r.x*scale+'px',top:r.y*scale+'px',width:r.w*scale+'px',height:r.h*scale+'px'});}
 }
 new ResizeObserver(position).observe(win.querySelector('.ls-preview'));
 function areas(){const w=frame.width,h=frame.height,n=Math.min(w,h,+el('size').value);
   return ['a','b'].map(id=>{const [u,v]=spots[id];return {id,label:id==='a'?'样本':'参照',x:clamp(Math.round(u*w)-Math.floor(n/2),0,w-n),y:clamp(Math.round(v*h)-Math.floor(n/2),0,h-n),w:n,h:n,shape:'rectangle'};});
 }
 function measure(){
   if(!current)return;measureAt=performance.now();const regions=areas(),n=regions[0].w;
   const strip=new Uint8ClampedArray(8*n*n);
   regions.forEach((r,i)=>strip.set(ctx.getImageData(r.x,r.y,n,n).data,i*4*n*n));
   readings=null;
   const r=analyzePixels(n,2*n,strip,regions.map((q,i)=>({...q,x:0,y:i*n})),'b',{inset:0,min_pixels:25});
   const [a,b]=r.results;
   if(a.delta_e==null)throw Error('有效像素太少，请使用更大的图像。');
   readings={regions,a,b,de:a.delta_e,time:current.time,algorithm:r.algorithm};
   for(const p of [a,b]){
     const root=el(p.id);root.querySelector('.rgb').textContent='RGB   '+p.rgb.join(' · ');root.querySelector('.lab').textContent='Lab    '+p.lab.map(x=>x.toFixed(2)).join(' · ');
     const dot=root.querySelector('.swatch');dot.style.background=`rgb(${p.rgb.join(',')})`;dot.style.color=p.lab[0]<58?'white':'#13252d';
   }
   el('de').textContent=a.delta_e.toFixed(4);
   const warnings=[...new Set([...a.warnings,...b.warnings])];if(Math.abs(regions[0].x-regions[1].x)<n&&Math.abs(regions[0].y-regions[1].y)<n)warnings.unshift('两个区域有重叠。');
   visible('warn',warnings.length);el('warn').textContent=warnings.join(' ');
   if(trend&&!held&&current.time-sampleAt>=+el('period').value*1000){
     rows.push({source:current.source,width:frame.width,height:frame.height,time:current.time,de:a.delta_e,a,b,regions});sampleAt=current.time;
     if(rows.length>=7200){trend=false;alertUser('已采集 7200 点。请先导出再新建曲线。');}drawPlot();
   }
 }
 function point(x,y){if(!current)return;if(rows.length)return alertUser('请先导出并清空现有曲线，再调整位置。',true);spots[selected]=[clamp(x,0,1),clamp(y,0,1)];position();measure();if(held){unfiled=true;targetHint();}}
 on('zoom',()=>{zoom=zoom===1?2:zoom===2?4:1;el('zoom').textContent=zoom===4?'还原':`放大 ${zoom*2}×`;position();});
 for(const [name,dx,dy] of [['left',-1,0],['right',1,0],['up',0,-1],['down',0,1]])on(name,()=>point(spots[selected][0]+dx/frame.width,spots[selected][1]+dy/frame.height));
 frame.onclick=e=>{const b=frame.getBoundingClientRect();point((e.clientX-b.left)/b.width,(e.clientY-b.top)/b.height);};
 frame.onkeydown=e=>{const step={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];if(step){e.preventDefault();point(spots[selected][0]+step[0]/frame.width,spots[selected][1]+step[1]/frame.height);}};
 el('size').onchange=()=>{if(held){unfiled=true;targetHint();}position();measure();};
 function clearImage(){zoom=1;el('zoom').textContent='放大 2×';current=null;readings=null;frame.width=frame.height=1;visible('image',false);visible('empty',true);el('de').textContent='—';visible('warn',false);el('source').textContent='等待图像';el('meta').textContent='';
   for(const k of ['a','b']){el(k).querySelector('.swatch').style.cssText='';el(k).querySelector('.rgb').textContent='RGB　—';el(k).querySelector('.lab').textContent='Lab　—';}}
 async function show(item,intent=selection){
   const revision=++decoded,bitmap=await createImageBitmap(item.file);
   try{
     if(item.kind!=='live'&&(!win.open||decoded!==revision||intent!==selection))throw Error('窗口或选择已变化，已取消载入图像。');
     if(decoded!==revision||!win.open||item.kind==='live'&&(held||document.hidden||performance.now()-stamp>=3000))return;
     if(Math.min(bitmap.width,bitmap.height)<9||bitmap.width*bitmap.height>24000000)throw Error('请使用边长至少 9 px 且不超过 2400 万像素的照片。');
     if(item.kind==='file'){
       const test=make('canvas');test.width=bitmap.width;test.height=bitmap.height;const tc=test.getContext('2d',{willReadFrequently:true});tc.drawImage(bitmap,0,0);
       for(let y=0;y<bitmap.height;y+=128){const bytes=tc.getImageData(0,y,bitmap.width,Math.min(128,bitmap.height-y)).data;for(let i=3;i<bytes.length;i+=4)if(bytes[i]!==255)throw Error('照片含透明区域，请选择不透明原图。');}test.width=1;
     }
     if(rows.length&&item.kind==='live'&&(rows[0].width!==bitmap.width||rows[0].height!==bitmap.height)){
       if(trend)alertUser('画面尺寸发生变化，已暂停采样。请导出并清空旧曲线。',true);pause();
     }
     if(frame.width!==bitmap.width||frame.height!==bitmap.height){frame.width=bitmap.width;frame.height=bitmap.height;}
     ctx.drawImage(bitmap,0,0);current=item;visible('empty',false);visible('image',true);position();
     if(item.kind!=='live'||performance.now()-measureAt>=210||!readings)measure();
     describe();
   }finally{bitmap.close();}
 }
 function describe(){if(!current)return;el('source').textContent=(current.shared?'共享定格':modes[current.kind])+(current.kind==='file'?'':' · 压缩');el('meta').textContent=`${frame.width} × ${frame.height}　${now(current.time)}`;}
 function suspend(){pause();if(!held&&current){clearImage();}source='';}
 function render(){
   const s=status,live=!!s.live,connected=mobile?s.paired:s.running,record=s.recording;
   visible('conflict',conflict);
   if(conflict){
     const message='未归档内容属于「'+entryLabel(target)+'」。当前笔记不同或原实验不可写，已暂停保存，请返回原实验。';
     if(el('owner').textContent!==message)el('owner').textContent=message;
   }
   visible('zoom',!!current);visible('nudge',!!current&&!rows.length);
   visible('shared',!!s.paired&&(live||!!s.shared));enable('pin',live&&!held&&!savePending);
   enable('getPin',s.shared&&s.shared!==current?.id&&!savePending);
   el('getPin').textContent=s.shared?(current?.id===s.shared?'同一帧已载入':'取同一帧 '+now(s.sharedTime)):'取同一帧';
   if(mobile){enable('remote',s.remote&&live&&!record);enable('remoteEnd',s.remote&&s.phoneJob);
     el('permission').textContent=s.remote?'电脑已允许本次静音录像。':record?'请在电脑结束本次录像。':'配对后，请在电脑「录像」页允许手机控制静音录像。';
   }else{visible('permit',s.paired);el('authorize').checked=!!s.remote;}
   if(record&&pane==='video'&&!mobile){const first=el('clips').querySelector('p[data-live]');if(first)first.textContent=(record.phase==='starting'?'正在等待视频帧':record.phase==='finalizing'?'正在保存':'正在写入 · '+mmss(record.seconds));}
   const label=s.lost?'连接中断':live?'正在接收':s.online?'等待新帧':connected?hadFrame?'直播中断':'等待开播':'尚未连接';
   visible('static',held&&!!current);el('static').textContent=current?.kind==='movie'?'录像 '+current.seconds.toFixed(2)+' s':held&&current?.kind==='file'?'本机照片':'已冻结';el('status').textContent=label;el('status').classList.toggle('online',live);el('tip').textContent=held&&live?'当前画面已固定。点「返回实时」后可查看直播并开始采样。':current?.kind==='movie'?'时间为定位位置，取附近可解码帧。建议用原图复核颜色。':current?.kind==='file'?'在测色页选择 A 或 B，再轻点图片设置采样区域。':'直播画面经过压缩。建议固定机位和光源，使用高清原图复核。';
   el('wait').textContent=connected?label:'连接眼镜，观察显色变化';
   el('hint').textContent=connected?s.online?'正在解码画面，请稍候':'请在小米眼镜 App 中开播':mobile?'先扫描电脑配对码，或导入手机照片':'启动接收，或导入本机照片进行比较';
   el('peer').textContent=connected?(s.address||'本机')+(s.remaining?'　剩余 '+mmss(s.remaining):''):mobile?'连接电脑':'接收眼镜直播';
   if(mobile){visible('scan',!connected||s.lost);visible('leave',connected||s.lost);visible('manual',!connected||s.lost);enable('handoff',connected&&!s.lost);}
   else{
     visible('net',!connected);visible('receive',connected);
     if(until&&Date.now()>=until&&!s.paired&&connected)alertUser('配对码已过期。请重新显示配对码。');
     if(!connected||s.paired||Date.now()>=until)hideInvite();else el('expiry').textContent='仅限本次 · '+Math.ceil((until-Date.now())/1000)+' 秒后失效';
     el('invite').textContent=s.paired?s.here?'手机已配对':'手机已配对 · 暂离':until?'刷新配对码':'显示配对码';enable('invite',!s.paired&&!inviting);visible('revoke',!!s.paired||!!until);
     enable('record',live&&!record&&inContext()&&!conflict&&el('collection').value);enable('finish',!!record);enable('split',!record);enable('audio',s.audio&&!record);if(!s.audio)el('audio').checked=false;
     const voice=s.speech&&s.speech!=='idle';enable('speech',s.audio&&!voice);enable('long',s.audio&&!voice);enable('cancelVoice',voice);el('progress').textContent=({connecting:'正在连接音轨',listening:'读取语音中…',recognizing:'正在本机转写…'})[s.speech]||'';
   }
   visible('rec',!!record);if(record)el('rec').textContent='● '+(record.phase==='starting'?'准备录像':record.phase==='finalizing'?'正在保存':'录像 '+mmss(record.seconds))+(record.audio?' · 有声':' · 静音');
   enable('freeze',!savePending&&(held||live&&current));el('freeze').textContent=held?(connected?'返回实时':'关闭图像'):'冻结当前帧';
   enable('save',held&&readings&&!savePending&&selectedTarget());enable('send',held&&current&&!savePending&&canSend());
   enable('view',inContext()&&target);enable('return',inContext()&&target);
   for(const key of ['entry','collection','new'])enable(key,inContext()&&!conflict);
   enable('trend',!held&&live&&current&&rows.length<7200);enable('csv',rows.length);enable('reset',rows.length);enable('size',!rows.length);enable('period',!trend);
   targetHint();
   nav.classList.toggle('ls-running',!!connected);nav.title=record?'录像中 · '+mmss(record.seconds):connected?'眼镜采集中':'眼镜采集';
 }
 function hideInvite(){if(mobile)return;visible('invitation',false);el('qr').width=1;until=0;}
 async function poll(){
   if(receiving||!win.open||document.hidden||going)return;receiving=true;const generation=seq,start=performance.now();
   try{
     const s=await call('screen',{last:held?'metadata':current?.id||''});if(generation!==seq||!win.open)return;
     if(s.live&&(performance.now()-start+s.age>=3000))s.live=false;
     if(s.error&&s.error!==status.error)alertUser(s.error,true);
     if(!mobile&&ready&&status.recording?.id!==s.recording?.id)clips().catch(fail);
     if(!s.live){pause();if(!held&&current)suspend();if(!s.running&&!s.lost)hadFrame=false;}
     if(s.live&&!held&&s.jpeg){
       if(rows.length&&rows[0].source!==s.source&&trend){pause();alertUser('直播来源已更换，曲线已暂停。请先导出再清空。',true);}
       source=s.source;stamp=performance.now()-s.age-(performance.now()-start);hadFrame=true;
       await show({file:new File([unbase64(s.jpeg)],`眼镜直播帧-${s.stamp}.jpg`,{type:'image/jpeg'}),id:s.id,time:s.stamp,kind:'live',source:s.source});
     }
     delete s.jpeg;status=s;render();
   }catch(e){if(generation===seq){if(!status.lost)fail(e);status={lost:true};suspend();render();}}
   finally{receiving=false;clearTimeout(loop);if(win.open&&!document.hidden)loop=setTimeout(poll,status.lost?2500:status.live&&!held?(mobile?160:95):680);}
 }
 function refresh(){seq++;clearTimeout(loop);if(!receiving)loop=setTimeout(poll,0);}
 setInterval(()=>{if(win.open&&!held&&current&&current.kind==='live'&&performance.now()-stamp>=3000){status.live=false;suspend();render();}},250);
 document.addEventListener('visibilitychange',()=>{if(document.hidden){seq++;decoded++;pause();if(!held){clearImage();status.live=false;render();}}else if(win.open)refresh();});
 async function networks(){
   const list=(await call('networks')).networks,box=el('address'),old=box.value;
   box.replaceChildren(...list.map(n=>new Option(n.name+' · '+n.address,n.address)));
   if(list.some(n=>n.address===old))box.value=old;
   if(!list.length)box.add(new Option('未发现局域网，请连接 Wi-Fi',''));enable('start',list.length);
 }
 on('refresh',networks);
 on('start',async()=>{enable('start',false);try{await call('start',{address:el('address').value});hadFrame=false;refresh();}finally{enable('start',true);}});
 on('stop',async()=>{if(!await ask('停止电脑接收？','将结束录像与手机连接。请另行在小米眼镜 App 停播。','停止接收'))return;
   await call('stop');pause();hideInvite();refresh();await networks();});
 on('invite',async()=>{
   inviting=true;enable('invite',false);
   try{const payload=await call('invite');if(!win.open){await call('dismiss');return;}until=payload.until;
     const qr=QR.create(payload.code,{errorCorrectionLevel:'M'}).modules;
     const q=el('qr');q.width=q.height=(qr.size+8)*6;const pen=q.getContext('2d');pen.fillStyle='white';pen.fillRect(0,0,q.width,q.height);pen.fillStyle='#09242c';
     for(let i=0;i<qr.size;i++)for(let j=0;j<qr.size;j++)if(qr.get(i,j))pen.fillRect((j+4)*6,(i+4)*6,6,6);
     visible('invitation',true);render();refresh();
   }finally{inviting=false;}
 });
 on('revoke',async()=>{await call('revoke');hideInvite();refresh();alertUser('手机配对已撤销。要使推流地址失效，请停止接收。');});
 for(const key of ['copy','copyPair'])on(key,async()=>{await call('copy',{pair:key==='copyPair'});alertUser('已复制'+(key==='copyPair'?'配对码':'推流地址')+'，请仅交给本次使用的设备。');});
 for(const key of ['pair','scan'])on(key,async()=>{
   const code=el('code').value.trim();el('code').value='';el('manual').open=false;
   const s=await call(key,{code});if(s.paired){alertUser('电脑已配对。请复制推流地址，并在小米眼镜 App 开播。');refresh();}
 });
 on('leave',async()=>{await call('leave');status={};suspend();render();refresh();alertUser('手机已断开。请在官方 App 停播，并在电脑端停止接收。');});
 on('bt',()=>call('bluetooth'));
 on('devices',async()=>{const {names}=await call('devices');const list=el('device');list.replaceChildren(...names.map(x=>new Option(x,x)));visible('device',names.length);if(!names.length)alertUser('暂未找到已配对设备。请打开蓝牙设置。');});
 on('handoff',async()=>{const v=await call('handoff');if(!v.paired&&!('opened' in v))throw Error('请先配对电脑。');alertUser(v.opened?'请在小米眼镜 App 粘贴地址并开播。':'地址已复制。未找到小米眼镜 App，请检查安装。');});
 if(!mobile)el('authorize').onchange=async()=>{
   const enabled=el('authorize').checked;el('authorize').checked=false;
   if(enabled&&!await ask('允许手机控制静音录像？','本次配对的手机可以在电脑上开始静音录像并结束它发起的录像。文件保存在录像收件箱。撤销配对将同时关闭此授权。','允许'))return;
   try{await call('authorize',{enabled});refresh();}catch(e){fail(e);}
 };
 on('remote',async()=>{
   if(!await ask('开始电脑静音录像？','请确认涉及人员已经同意。录像只保存在电脑的收件箱。','开始录像'))return;
   if(!(await call('record')).ok)throw Error('未能启动录像，请核对电脑端授权与接收状态。');refresh();
 });
 on('remoteEnd',async()=>{if(!(await call('finish')).ok)throw Error('请在电脑核对录像状态。');alertUser('已通知电脑结束录像。请在电脑核对文件。');refresh();});
 for(const key of ['pin','getPin'])on(key,async()=>{
   const intent=selection;
   if(unfiled&&held&&!await ask('切换到共享画面？','本机冻结帧还未归档，切换后将被替换。','切换'))return;
   const pin=await call(key);if(!pin.jpeg)throw Error('配对或共享已结束。');
   if(rows.length&&rows[0].source!==pin.source)throw Error('来源变化，请先导出并清空现有曲线。');
   if(!win.open||intent!==selection)return;
   const previous=held;pause();held=true;
   try{await show({file:new File([unbase64(pin.jpeg)],`眼镜直播帧-${pin.stamp}.jpg`,{type:'image/jpeg'}),id:pin.id,time:pin.stamp,kind:'hold',source:pin.source,shared:true});unfiled=true;}catch(e){held=previous;throw e;}
   tab('observe');render();refresh();alertUser(key==='pin'?'已定格。另一端可以选择「取同一帧」。':'已载入同一帧。使用相同的取样位置可复核结果。');
 });
 on('freeze',async()=>{
   if(held){if(unfiled&&!await ask('离开当前图像？','本帧未归档，离开后只能保留已采集的曲线。','离开'))return;
     held=false;unfiled=false;clearImage();refresh();render();return;}
   if(!current||!status.live||performance.now()-stamp>=3000)throw Error('没有新画面，请检查连接。');
   pause();decoded++;held=true;unfiled=true;current.kind='hold';measure();describe();tab('observe');render();
 });
 let photoIntent=null;
 on('load',async()=>{
   const intent=selection;
   if(rows.length)throw Error('切换图像前，请导出并清空采样曲线。');
   if(unfiled&&!await ask('更换图像？','当前帧还未归档。','选择照片'))return;
   if(intent!==selection||!win.open)return;
   photoIntent=intent;el('input').click();
 });
 el('input').oncancel=()=>{photoIntent=null;};
 el('input').onchange=async()=>{
   const file=el('input').files[0],intent=photoIntent??selection;photoIntent=null;el('input').value='';if(!file||intent!==selection)return;
   if(showing||savePending||!win.open||rows.length)return;showing=true;const prev=held;try{if(!/\.(jpg|jpeg|png|webp)$/i.test(file.name)||file.size>20*1024*1024)throw Error('请选择 20 MB 以内的 JPEG、PNG 或 WebP。');
     held=true;pause();await show({file,id:crypto.randomUUID(),time:Date.now(),kind:'file'});unfiled=true;tab('observe');
   }catch(e){held=prev;fail(e);}finally{showing=false;render();}
 };
 on('send',async()=>{
   if(!canSend()||!held||!current)return;
   const id=target?.id||'',item=current,caption=el('note').value,intent=++selection;
   const unchanged=()=>intent===selection&&held&&current===item&&el('note').value===caption&&el('entry').value===id&&canSend();
   function check(){
     if(!unchanged())throw Error('采集内容或实验已变化，请重新核对后再转分析。');
     if(state.busy||window.ColorLensLesson?.active)throw Error('请先完成当前分析或退出练习，再打开冻结帧。');
     if(state.asset&&!state.asset.simulated&&!state.savedId)throw Error('显色页还有未保存的图像。请先保存或移除，冻结帧会保留在此处。');
   }
   check();
   const owner=id?'分析将关联到实验「'+entryLabel(target)+'」。':'独立分析，保存时将新建实验。';
   if(!await ask('打开图像显色分析？',owner+'将载入当前图像和备注，原页已保存的快照会保留。','打开分析'))return;
   check();
   // receiveFrame 按当前笔记关联。openEntry 可能因更新的导航而提前返回。
   if(id&&notebookId()!==id){
     await book().openEntry(id);
     if(!win.open||notebookId()!==id)throw Error('未能切换到选定的可写实验，图像未转入分析。');
     openedFor=id;check();
   }
   win.inert=true;
   try{
     if(!await book().receiveFrame(item.file))throw Error('未转入显色分析，采集原稿已保留。');
     if(!unchanged()||notebookId()!==id||(book().analysisLink().entry_id||'')!==id)throw Error('分析归属已变化，未填入采集备注，请核对实验。');
     document.getElementById('experiment-device').value=item.kind==='file'?'本机导入':item.kind==='movie'?'本机录像取帧 · '+item.seconds.toFixed(2)+' s':'眼镜直播 · 压缩帧';
     document.getElementById('experiment-notes').value=caption+'\n'+new Date(item.time).toISOString()+(item.kind==='file'?' 导入时间':item.kind==='movie'?' 录像取帧时间 · '+item.seconds.toFixed(3)+' s':' 接收时间 · 仅供同帧比较');
     win.close();
   }finally{win.inert=false;}
 });
 const movie=el('movie');let movieURL='',fileMeta;
 function dropMovie(){movie.pause();movie.removeAttribute('src');movie.load();if(movieURL)URL.revokeObjectURL(movieURL);movieURL='';fileMeta=null;visible('localFilm',false);}
 async function seekVideo(ms){
   const id=++seekId;el('slider').value=String(ms);enable('take',false);
   el('duration').textContent='正在定位…';
   let frame;const target=+el('slider').value;
   try{frame=await call('movieFrame',{millis:target,preview:true});}
   catch(e){if(id!==seekId)return;el('duration').textContent='定位失败，请调整时间重试。';el('still').removeAttribute('src');throw e;}
   if(seekId!==id||!fileMeta||+el('slider').value!==target)return;
   el('still').src='data:image/jpeg;base64,'+frame.base64;el('duration').textContent=`${(frame.millis/1000).toFixed(3)} / ${(fileMeta.duration/1000).toFixed(3)} s`;enable('take',true);
 }
 let seekId=0;
 el('slider').oninput=()=>{seekId++;enable('take',false);el('duration').textContent=(+el('slider').value/1000).toFixed(3)+' s';};
 el('slider').onchange=()=>seekVideo(+el('slider').value).catch(fail);
 on('chooseVideo',async()=>{
   if(!mobile)return el('film').click();
   const round=++videoVersion;seekId++;enable('take',false);let file;
   try{file=await call('movieOpen');}
   catch(e){if(videoVersion===round){fileMeta=null;visible('localFilm',false);el('still').removeAttribute('src');}throw e;}
   if(!win.open||round!==videoVersion)return;
   if(!file.duration){if(fileMeta)await seekVideo(+el('slider').value);return;}
   fileMeta=file;el('slider').max=String(file.duration-1);visible('movie',false);visible('vstrip',true);visible('localFilm',true);
   await seekVideo(0);el('localFilm').scrollIntoView({block:'center'});
 });on('unload',async()=>{videoVersion++;seekId++;enable('take',false);if(mobile){await call('movieClose');el('still').removeAttribute('src');visible('localFilm',false);fileMeta=null;}else dropMovie();});
 el('playback').ontoggle=()=>{if(!el('playback').open)movie.pause();};
 el('film').onchange=()=>{
   const f=el('film').files[0];el('film').value='';if(!f)return;
   if(!f.size||!(/\.(mp4|mov|webm)$/i.test(f.name)||/^video\//.test(f.type)))return alertUser('请选择 MP4、MOV 或 WebM 录像。',true);
   dropMovie();fileMeta={name:f.name,bytes:f.size};movieURL=URL.createObjectURL(f);movie.src=movieURL;movie.muted=true;visible('localFilm',true);enable('take',false);el('duration').textContent='正在解码…';
 };
 movie.onerror=()=>{if(movieURL){dropMovie();alertUser('此视频无法读取，请检查文件，或尝试 H.264 编码的 MP4。',true);}};
 function videoReady(){
   enable('take',!movie.seeking&&movie.readyState>=2);
   if(movieURL&&Number.isFinite(movie.duration))el('duration').textContent=`${movie.videoWidth} × ${movie.videoHeight}　${movie.currentTime.toFixed(2)} / ${movie.duration.toFixed(2)} s`;
 }
 for(const event of ['timeupdate','seeked','seeking','loadeddata','canplay'])movie.addEventListener(event,videoReady);
 for(const [id,n] of [['earlier',-.2],['later',.2]])on(id,()=>{if(mobile)return seekVideo(+el('slider').value+n*1000);movie.pause();if(Number.isFinite(movie.duration))movie.currentTime=clamp(movie.currentTime+n,0,Math.max(0,movie.duration-.01));});
 on('take',async()=>{
   const intent=selection;
   movie.pause();
   if(rows.length)throw Error('请先导出并清空直播曲线，再选取录像画面。');
   if(held&&current&&unfiled&&!await ask('使用录像画面？','当前冻结帧未保存，继续将替换它。','替换'))return;
   if(mobile){
     const origin=fileMeta,target=+el('slider').value,grab=await call('movieFrame',{millis:target,preview:false});
     if(!win.open||intent!==selection||!origin||fileMeta!==origin||+el('slider').value!==target||rows.length)return;
     const previous=held;held=true;
     try{await show({file:new File([unbase64(grab.base64)],'录像取帧.png',{type:'image/png'}),time:Date.now(),kind:'movie',seconds:grab.millis/1000,video:origin});}
     catch(e){held=previous;throw e;}
     unfiled=true;tab('observe');render();win.scrollTop=0;alertUser('已取得指定位置附近的画面。可在录像页继续选择。');return;
   }
   const seconds=movie.currentTime,w=movie.videoWidth,h=movie.videoHeight;
   if(movie.seeking||movie.readyState<2||!w||!h)throw Error('请等待定位完成。');
   if(w*h>16000000)throw Error('此视频分辨率过大，请选用 1600 万像素以内的录像。');
   const tmp=make('canvas');tmp.width=w;tmp.height=h;tmp.getContext('2d').drawImage(movie,0,0,w,h);
   const file=await new Promise(resolve=>tmp.toBlob(resolve,'image/png'));tmp.width=1;
   if(!win.open||intent!==selection)return;
   if(!file||file.size>20*1024*1024)throw Error('无法生成 20 MB 以内的无损图像。');
   const previous=held;held=true;
   try{await show({file:new File([file],'录像取帧.png',{type:'image/png'}),time:Date.now(),kind:'movie',seconds,video:fileMeta});}
   catch(e){held=previous;throw e;}
   unfiled=true;tab('observe');render();win.scrollTop=0;alertUser('已从录像 '+seconds.toFixed(2)+' 秒处取帧。可回到录像页继续选择。');
 });
 on('trend',()=>{
   if(trend){pause();render();return;}
   if(!current||held||!status.live)return;
   if(rows.length&&(rows[0].source!==current.source||rows[0].width!==frame.width||rows[0].height!==frame.height))throw Error('来源或尺寸已变化，请先导出并清空曲线。');
   trend=true;sampleAt=0;measure();drawPlot();render();
 });
 on('reset',async()=>{if(await ask('清空本次曲线？','清空后不能恢复。已归档的记录不受影响。','清空')){resetTrend();render();}});
 function csv(){
   const header='接收时间UTC,样本X,样本Y,参照X,参照Y,边长px,A_R,A_G,A_B,A_L,A_a,A_b,B_R,B_G,B_B,B_L,B_a,B_b,DE00,样本质量,参照质量';
   return '\ufeff'+[header,...rows.map(r=>[new Date(r.time).toISOString(),r.regions[0].x,r.regions[0].y,r.regions[1].x,r.regions[1].y,r.regions[0].w,...r.a.rgb,...r.a.lab,...r.b.rgb,...r.b.lab,r.de,r.a.status,r.b.status].join(','))].join('\r\n');
 }
 on('csv',()=>saveBlob(new Blob([csv()],{type:'text/csv;charset=utf-8'}),'眼镜色差趋势-'+Date.now()+'.csv'));
 const initialHint=el('savehint').textContent;
 let receipt='';
 function targetHint(){
   const hint=openedFor!==notebookId()?'笔记已切换，请返回后重新进入采集。':!ready?'正在核对实验归属…':
     dirty()?'未归档 · '+(target?entryLabel(target):'请选择或新建实验'):
     archiveId&&archiveId===target?.id?receipt:initialHint;
   if(el('savehint').textContent!==hint)el('savehint').textContent=hint;
 }
 function fitTargetPickers(){
   // 桌面端的可见控件是选择框旁的按钮。长标签在箭头左侧换行，保留完整编号。
   for(const key of ['entry','collection']){
     const button=el(key)?.nextElementSibling?.querySelector('.spectral-select-trigger');
     if(!button)continue;
     button.style.width='100%';
     const text=button.querySelector('span');
     if(text)Object.assign(text.style,{whiteSpace:'normal',overflowWrap:'anywhere'});
   }
 }
 function showTargets(videoId=el('collection')?.value){
   // 搜索只筛选可选项，保留用户在请求发出后选中的实验和录像库。
   const list=el('entry'),video=el('collection'),prior=video?.selectedOptions[0];
   const options=()=>Array.from(choices.values(),e=>new Option(entryLabel(e),e.id));
   list.replaceChildren(new Option('选择实验草稿',''),...options());
   list.value=target?.id||'';
   if(video){
     video.replaceChildren(new Option('录像收件箱','inbox'),...options());
     if(videoId&&videoId!=='inbox'&&!choices.has(videoId)&&prior?.value===videoId)video.add(prior);
     video.value=videoId||list.value||'inbox';
   }
   fitTargetPickers();ready=true;render();
   if(pane==='video'&&!mobile)clips().catch(fail);
 }
 async function entries(intent=selection){
   const token=++lookup,valid=()=>win.open&&token===lookup&&openedFor===notebookId();
   try{
     const result=await request('/api/notebook?status=draft&trash=0&offset=0&q='+encodeURIComponent(el('search').value.trim()));
     if(!valid())return;
     const next=new Map(result.entries.filter(writable).map(e=>[e.id,e]));
     // 首页最多 40 条。重进时单独核实未列出的归属，不能回退到第一条。
     if(target&&!next.has(target.id)&&!ready){
       const id=target.id;
       const detail=await request('/api/notebook/entry/'+id).catch(e=>{if(e.status!==404)throw e;});
       if(!valid())return;
       if(detail?.id===id&&writable(detail))next.set(id,detail);
       else if(dirty())conflict=true;
       else target=null;
     }
     if(target){
       target=next.get(target.id)||target;
       next.set(target.id,target);
     }
     choices=next;showTargets();
     if(mobile)return;
     const {items}=await call('collections');
     if(!valid())return;
     const picker=el('collection');
     for(const group of items)if(!Array.from(picker.options).some(x=>x.value===group.entry))
       picker.add(new Option((group.name||'历史实验')+' · 编号 '+group.entry,group.entry));
   }catch(e){if(valid()&&intent===selection)fail(e);}
 }
 el('search').oninput=()=>{clearTimeout(searchTimer);lookup++;searchTimer=setTimeout(entries,300,selection);};
 el('entry').onchange=()=>{
   if(!inContext()||conflict){el('entry').value=target?.id||'';return;}
   const next=choices.get(el('entry').value);
   if(target&&dirty()&&!next){el('entry').value=target.id;return;}
   selection++;target=next||null;visible('banner',false);
   if(!mobile)el('collection').value=target?.id||'inbox';
   render();
 };
 on('new',async()=>{
   if(!inContext()||conflict)return;
   const title=el('name').value.trim();if(!title)throw Error('请输入新实验名称。');
   clearTimeout(searchTimer);
   const token=++lookup,intent=++selection,valid=()=>inContext()&&token===lookup&&intent===selection&&el('name').value.trim()===title;
   await book().flush();if(!valid())return;
   const entry=await request('/api/notebook/create',{data:{title,date:date(),kind:'course'}}).catch(e=>{if(valid())throw e;});
   if(!valid())return;
   if(!writable(entry))throw Error('新实验暂不可写，请重新核对。');
   el('name').value='';el('search').value='';selection++;target=entry;choices.set(entry.id,entry);
   showTargets(entry.id);
   alertUser('实验已建好，已选中「'+entryLabel(entry)+'」。');entries();
 });
 el('note').oninput=targetHint;
 on('save',async()=>{
   if(!held||!readings||!selectedTarget()||!current)return;
   const entryId=target.id,shot=current,data=readings,caption=el('note').value,intent=selection;
   const sameTarget=()=>selection===intent&&selectedTarget()&&target.id===entryId;
   const verify=e=>{if(e?.id!==entryId||!writable(e))throw Error('归档目标不一致或已不可写，请重新核对。');return e;};
    const files=[],addedFiles=[],name=(shot.kind==='file'?'导入照片':shot.kind==='movie'?'录像取帧':'眼镜冻结帧')+'-'+shot.time;
   const series=rows.filter(r=>r.source===shot.source&&r.width===frame.width&&r.height===frame.height);
   if(rows.length&&!series.length)throw Error('已有曲线与本帧的来源或分辨率不同。请先导出并清空曲线。');
   const info={version:1,shared:!!shot.shared,source:shot.kind==='file'?'导入照片':shot.kind==='movie'?'本机录像提取帧':'眼镜 RTMP 压缩预览帧',video:shot.video,videoTimeSeconds:shot.seconds,videoTimeBasis:shot.kind==='movie'?'用户定位时间，实际解码帧可能相邻':undefined,timeKind:shot.kind==='file'?'导入':shot.kind==='movie'?'取帧':'接收',time:new Date(shot.time).toISOString(),width:frame.width,height:frame.height,note:caption,
     method:data.algorithm,regions:data.regions,results:[data.a,data.b].map((p,i)=>{const r=data.regions[i];return {...p,sample_bounds:[r.x,r.y,r.x+r.w,r.y+r.h]};}),deltaE00:data.de,trendCount:series.length,
     notice:'sRGB 同图颜色比较。直播和曝光可能改变颜色，不作浓度或临床判断。'};
   const seriesCSV=series.length===rows.length&&series.length?csv():'';
   savePending=true;render();
   try{
     await book().flush();if(!sameTarget())return;
     let entry=verify(await request('/api/notebook/entry/'+entryId));
     const bytes=new Uint8Array(await shot.file.arrayBuffer());info.sha256=await sha(bytes);info.filename=name+'.'+shot.file.name.split('.').at(-1).toLowerCase();
     const add=async(filename,content)=>{
       const hash=await sha(content);
       if(!files.length&&!sameTarget())throw Error('实验已切换，请核对后重新保存。');
        if(!entry.attachments.some(x=>x.filename===filename&&x.sha256===hash)){
          entry=verify((await uploadFile(entry,filename,content)).entry);
          addedFiles.push({filename,hash});
        }
       files.push({filename,hash});
     };
     await add(info.filename,bytes);
     await add(name+'-读数.json',new TextEncoder().encode(JSON.stringify(info,null,2)));
     if(seriesCSV)await add(name+'-趋势.csv',new TextEncoder().encode(seriesCSV));
     const check=verify(await request('/api/notebook/entry/'+entryId));
     if(files.some(f=>!check.attachments.some(x=>x.entry_id===entryId&&x.filename===f.filename&&x.sha256===f.hash)))throw Error('附件回读不一致。');
     if(!sameTarget())return;
     if(openedFor===entryId)await book().openEntry(entryId);
     if(!sameTarget())return;
     const unchanged=current===shot&&readings===data&&el('note').value===caption;
     unfiled=!unchanged;
     if(seriesCSV&&series[0]===rows[0])savedRows=series.length;
     noteSaved=caption;archiveId=entryId;
     receipt='已保存至「'+entryLabel(check)+'」 · '+files.length+' 个附件，'+now(Date.now());
     if(!dirty())alertUser('已核对图像与读数。可在实验笔记中查看。');
    }catch(e){if(!sameTarget())return;throw Error('已写入 '+addedFiles.length+' 项，请检查实验后再重试。'+e.message);}
   finally{savePending=false;render();}
 });
 async function viewTarget(resume){
   if(!inContext()||!target||el('entry').value!==target.id)return;
   const id=target.id,intent=++selection;
   await book().openEntry(id);
   if(!win.open||selection!==intent||book().getEntry()?.id!==id)return;
   if(!resume||notebookId()!==id){win.close();return;}
   openedFor=id;conflict=false;render();tab('archive');
 }
 on('view',()=>viewTarget(false));
 on('return',()=>viewTarget(true));
 if(!mobile)el('collection').onchange=()=>{selection++;clips().catch(fail);};
 async function clips(){
   if(mobile||!ready||!win.open)return;
   const check=++clipRequest,entry=el('collection').value,intent=selection;if(!entry)return;
   const valid=()=>check===clipRequest&&entry===el('collection').value&&win.open;
   const list=el('clips');list.replaceChildren();
   let result;
   try{result=await call('list',{entry});}catch(e){if(valid()&&intent===selection)throw e;return;}
   if(!valid())return;
   if(!result.clips.length)list.append(make('p','此处暂无录像。'));
   for(const c of result.clips){
     const box=make('div',null,'ls-clip');box.append(make('b',new Date(c.requestedAt).toLocaleString('zh-CN')+' · '+mmss(Math.round(c.duration))+' · '+(c.withAudio?'有声':'静音')),make('p',c.message+'　'+(c.bytes/1048576).toFixed(1)+' MB'));
     if(['starting','recording','finalizing'].includes(c.phase))box.querySelector('p').dataset.live='1';
     for(const [action,txt] of [['play','播放'],['export','导出'],['remove','删除']]){
       if(action!=='remove'&&!c.playable||['starting','recording','finalizing'].includes(c.phase))continue;
       const b=make('button',txt);box.append(b);b.onclick=async()=>{try{
         if(action==='remove'&&!await ask('删除本机片段？','删除后无法恢复，外部导出的副本不受影响。','删除'))return;
         if(action==='export'){b.disabled=true;b.textContent='导出中…';}
         const r=await call(action,{entry,id:c.id});if(r.bytes)alertUser('已导出 MP4，可在电脑或手机上取帧。');if(action==='remove')await clips();
        }catch(e){fail(e);}finally{b.disabled=false;b.textContent=txt;}};
     }
     list.append(box);
   }
 }
 on('record',async()=>{
   const dest=el('collection').selectedOptions[0],audio=el('audio').checked,intent=selection;
   const valid=()=>inContext()&&!conflict&&intent===selection&&dest?.value&&dest.value===el('collection').value;
   if(!valid())return;
   if(!await ask('开始本机录像？',(audio?'同时录入声音。':'本次为静音录像。')+'请确认涉及人员已经同意。片段将保存至「'+dest.textContent+'」。','开始录像'))return;
   if(!valid())return;
   if(dest.value!=='inbox'){
     const entry=await request('/api/notebook/entry/'+dest.value);
     if(!valid())return;
     if(entry.id!==dest.value||!writable(entry))throw Error('录像目标不可写，请重新选择实验或录像收件箱。');
   }
   await call('record',{entry:dest.value,title:dest.textContent,consent:true,audio,split:el('split').checked});el('audio').checked=false;await clips();refresh();
 });
 on('finish',async()=>{await call('finish');await clips();refresh();alertUser('录像已结束，请核对片段。');});
 for(const [id,seconds] of [['speech',6],['long',30]])on(id,async()=>{
   if(!await ask('读取直播声音？','请先确认录音许可。读取 '+seconds+' 秒音轨后在电脑离线转写，结果需人工校对。','开始听写'))return;
   const intent=selection,result=await call('speech',{consent:true,seconds});
   if(!win.open||intent!==selection)return;
   el('note').value+=(el('note').value?'\n':'')+result.text;targetHint();tab('archive');alertUser('请在观察记录中校对听写内容。');
 });
 on('cancelVoice',()=>call('cancelSpeech'));
 const indicator=make('button');indicator.id='ls-reopen';indicator.hidden=true;document.body.append(indicator);
 async function open(){
   if(win.open)return;
   if(state.busy||window.ColorLensLesson?.active)return window.toast('请等待当前操作完成或退出教学模式。',true);
   const intent=++selection;
   try{
     await book().flush();if(intent!==selection||win.open)return;
     openedFor=notebookId();
     // 只有未归档的采集内容随原实验保留。干净的回看画面不能成为另一实验的输入。
     if(!dirty()){
       if(archiveId&&archiveId!==openedFor){
         held=false;clearImage();resetTrend();el('note').value=noteSaved='';archiveId=receipt='';
       }
       target=openedFor?book().getEntry():null;
     }
     conflict=!!target&&target.id!==openedFor;
     ready=false;clearTimeout(searchTimer);el('search').value='';visible('banner',false);
     for(const key of ['entry','collection'])el(key)?.replaceChildren(new Option('正在核对实验…',''));
     if(!mobile)el('clips').replaceChildren();
     indicator.hidden=true;win.showModal();win.scrollTop=0;tab(conflict?'archive':current?'observe':'connect');drawPlot();position();render();refresh();
     entries();if(!mobile)await networks();
   }catch(e){if(win.open)fail(e);else window.toast(e.message,true);}
 }
 nav.onclick=open;indicator.onclick=open;
 on('exit',()=>{if(savePending||showing)return alertUser('请等待当前操作完成。');win.close();});
 win.oncancel=e=>{if(savePending||showing)e.preventDefault();};
 win.onclose=()=>{if(win.open)return;selection++;lookup++;clipRequest++;clearTimeout(searchTimer);ready=false;
   movie.pause();if(until&&!mobile)call('dismiss').catch(()=>{});el('code')&&(el('code').value='');seq++;decoded++;clearTimeout(loop);pause();hideInvite();if(!held)clearImage();
   indicator.hidden=!(status.running||status.paired||held||hasDraft());indicator.textContent=status.recording?'● 录像中 · 返回眼镜':status.running||status.paired?'眼镜采集 · 返回':held?'查看冻结图像':'查看采集记录';};
 setInterval(async()=>{if(win.open||indicator.hidden||mobile||document.hidden)return;try{const s=await call('screen',{last:current?.id||'',meta:true});if(!win.open){indicator.hidden=!s.running&&!held&&!hasDraft();indicator.textContent=s.recording?'● 录像中 '+mmss(s.recording.seconds):s.running?'眼镜接收中':held?'查看冻结图像':'查看采集记录';nav.classList.toggle('ls-running',s.running);}}catch{}},2500);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',launch);else launch();




