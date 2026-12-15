import {request,base64,sha,saveBlob} from './transport.mjs';
import {captureProtocol} from './capture-bridge.mjs';
import {auditProtocol,stepElapsed,videoPosition} from './live-guidance.mjs';

const operationId=()=>crypto.randomUUID().replaceAll('-','');
const demo={title:'SIMULATED · 可见标记与记录练习',source:'镜析自编模拟教学流程，不是真实生物实验 SOP',steps:[{title:'核对可见模拟标记',instruction:'让模拟标记进入画面，人工核对是否清晰可读。',evidence:'画面中可见且可读的模拟标记',watch_for:'看不清时回答无法判断，不猜测编号。'},{title:'记录模拟画面',instruction:'保留需要的画面，核对后写入记录。',evidence:'画面中直接可见的对象和标记',watch_for:'没有看到动作不代表动作没有发生。',timer_seconds:30},{title:'人工复核并结束',instruction:'检查记录、待保存截图和 AI 不确定性，再人工结束本次练习。',evidence:'由操作者人工核对',watch_for:'不根据模拟画面判断真实实验成功。'}]};
const uuidFromHex=value=>`${value.slice(0,8)}-${value.slice(8,12)}-${value.slice(12,16)}-${value.slice(16,20)}-${value.slice(20,32)}`;

export function mountGuidance({root,getEntryId,getCapture,queue}){
  const section=document.createElement('section');section.id='guidance-panel';section.className='guidance-panel panel';
  section.innerHTML=`<div class="dialog-header"><div><div class="eyebrow">SOP / VISIBLE EVIDENCE / HUMAN CONFIRMATION</div><h2>实验操作指导</h2></div><button id="guidance-refresh" class="button secondary" data-optic="sync">刷新指导记录</button></div><p>按 SOP 跟踪步骤，用授权后的周期截帧提出可见观察和疑似偏差。不是逐帧识别，不自动推进、不控制仪器。</p><div class="guidance-layout"><div><label>本实验的指导会话<select id="guidance-runs"><option value="">尚未读取</option></select></label><details id="guidance-create-panel"><summary>创建 / 导入 SOP 指导</summary><div class="cloud-actions"><button id="guidance-demo" class="button secondary">填入模拟教学流程</button><button id="guidance-from-note" class="button secondary" data-optic="import">从本实验步骤导入</button><button id="guidance-import" class="button secondary" data-optic="import">导入 TXT / MD / JSON</button></div><input id="guidance-file" type="file" accept=".txt,.md,.json" hidden><label>方案标题<input id="guidance-title" maxlength="160"></label><label>来源 / 说明<input id="guidance-source" maxlength="400" placeholder="厂家说明书、审核版本或自编来源；填写不代表系统已验证"></label><label>步骤（每行一步；也支持完整 JSON）<textarea id="guidance-protocol" rows="9" maxlength="24000" placeholder="1. 第一步\n2. 第二步"></textarea></label><label class="cloud-consent"><input type="checkbox" id="guidance-reviewed">我已核对方案来源、适用性、步骤和安全要求；AI 不审核 SOP 的可靠性。</label><button id="guidance-create" class="button secondary" data-optic="create">创建独立指导会话</button></details><p id="guidance-state" class="cloud-status" role="status"></p><ol id="guidance-step-list"></ol><div class="guidance-current"><h3 id="guidance-step-title">请选择或创建会话</h3><p id="guidance-step-instruction"></p><p id="guidance-step-evidence"></p><p id="guidance-step-watch" class="cloud-warning"></p><p id="guidance-timer" role="timer"></p></div><div class="cloud-actions"><button id="guidance-start" class="button primary" disabled data-optic="play">开始指导</button><button id="guidance-pause" class="button secondary" disabled>暂停指导</button><button id="guidance-resume" class="button secondary" disabled data-optic="play">继续指导</button><button id="guidance-previous" class="button secondary" disabled data-optic="back">上一步</button><button id="guidance-next" class="button primary" disabled data-optic="next">人工确认完成本步 → 下一步</button><button id="guidance-skip" class="button secondary" disabled>说明原因并跳过</button><button id="guidance-read" class="button secondary" disabled>本机朗读当前步骤</button></div></div><div><h3>明确授权后观察画面</h3><p id="guidance-quota" class="cloud-status"></p><p>只发送当前步骤、方案标题/来源和当前截帧；不发送其他实验、完整笔记、音频或持续视频。截图默认不留存，观察日志保留。</p><label class="cloud-consent"><input type="checkbox" id="guidance-image-consent">我同意将本次采集窗口选定设备的截帧发送给 DeepSeek，已取得在场人员授权。</label><label class="cloud-consent"><input type="checkbox" id="guidance-sop-consent">我同意发送当前 SOP 步骤及方案标题、来源。</label><label class="cloud-consent"><input type="checkbox" id="guidance-cost-consent">我确认可能产生接口费用；含失败尝试，达到本次次数或日限额即停止。</label><div class="cloud-actions"><label>最低观察间隔<select id="guidance-interval"><option value="15">15 秒</option><option value="30" selected>30 秒</option><option value="60">60 秒</option></select></label><label>本次最多请求<select id="guidance-maximum"><option value="1">1 次</option><option value="3" selected>3 次</option><option value="5">5 次</option></select></label></div><label class="cloud-consent"><input type="checkbox" id="guidance-speak-alerts">用可用的本机中文语音朗读疑似偏差提醒</label><div class="cloud-actions"><button id="guidance-once" class="button secondary" disabled data-optic="camera">仅观察当前一帧</button><button id="guidance-watch" class="button primary" disabled data-optic="play">开始周期观察</button><button id="guidance-stop" class="button secondary" disabled>停止 AI 观察</button></div><p id="guidance-monitor-status" class="cloud-status" role="status" aria-live="polite">观察默认关闭；打开页面不会调用 AI。</p><p class="cloud-warning">不确定或没看到 ≠ 没执行。疑似问题需人工核对；看不清的数字不补全，照片不能替代 OD / 浓度测量。停止后，在途请求仍可能计费，但不会推进步骤。</p></div></div><div class="cloud-actions"><h3>观察与人工核对记录</h3><button id="guidance-export" class="button secondary" disabled data-optic="export">导出本会话 JSON</button><button id="guidance-report" class="button secondary" disabled data-optic="import">摘要传入待保存区</button></div><div id="guidance-events" class="guidance-events"></div><p id="guidance-status" role="status" aria-live="polite"></p>`;
  root.append(section);
  const element=id=>section.querySelector('#'+id),notify=message=>{element('guidance-status').textContent=message;};
  element('guidance-create').insertAdjacentHTML('beforebegin','<div class="cloud-actions"><button id="guidance-check" class="button secondary" type="button" data-optic="graph">预检协议</button></div><div id="guidance-preflight" role="status"></div>');
  element('guidance-step-instruction').insertAdjacentHTML('afterend','<p id="guidance-next-preview"></p><p id="guidance-live-feedback" role="status"></p>');
  element('guidance-read').insertAdjacentHTML('afterend','<label class="cloud-consent"><input id="guidance-voice" type="checkbox" checked>播报步骤、计时和直播提示</label>');
  element('guidance-create-panel').querySelector('summary').textContent='导入流程并预检';
  element('guidance-protocol').placeholder='每行一步：操作 | 完成条件 | 提醒秒数（选填）\n1. 核对编号 A | A 清晰可见 | 30';
  section.querySelector('.dialog-header h2').textContent='直播实验指导';
  element('guidance-watch').textContent='开始直播观察';
  element('guidance-start').textContent='开始步骤提醒';
  element('guidance-once').textContent='观察一张画面';
  element('guidance-speak-alerts').checked=true;
  element('guidance-monitor-status').textContent='请打开无线工作台并启动直播。开始观察前可确认本轮发送范围。';
  element('guidance-step-list').insertAdjacentHTML('beforebegin','<p class="cloud-status">免手动操作需在无线工作台开启口令监听。可以说「实验助手，重复这一步」「实验助手，确认完成」或「实验助手，暂停提醒」。</p>');
  section.querySelector('.dialog-header + p').textContent='实验前核对流程，直播时按步骤听提示。可另外开启 AI 画面核对，遇到疑似偏差时会提示依据。';
  section.querySelector('.guidance-layout > div:nth-child(2) > p:nth-of-type(2)').textContent='每轮只发送当前步骤、方案标题、来源和一到两张截帧。';
  let entryId=null,run=null,runs=[],generation=0,watching=false,watchGeneration=0,pending=null,controller=null,timer=null,selectionSerial=0,createId=operationId(),busy=false,configured=false;
  let recentVideo=null,liveOnline=null,viewDark=false,alert='',timeoutNotice=null,lastScene=null,oneFrame=false,lastSpokenAlert='';
  const frames=new Map();
  const safe=operation=>Promise.resolve().then(operation).catch(error=>notify(error.message));
  const authorised=()=>['image','sop','cost'].every(key=>element('guidance-'+key+'-consent').checked);
  const resetConsent=()=>{for(const key of ['image','sop','cost'])element('guidance-'+key+'-consent').checked=false;};
  const activeCapture=()=>{const capture=getCapture();return capture&&capture.entryId===entryId&&!capture.source.closed&&capture.expiresAt>Date.now()?capture:null;};
  function signalCapture(type,extra={}){
    const capture=activeCapture();
    if(capture)capture.source.postMessage({protocol:captureProtocol,nonce:capture.nonce,type,...extra},capture.origin);
  }
  function display(){
    const step=run?.protocol.steps[run.step_index],next=run?.protocol.steps[run.step_index+1];
    const visible=step&&run.status!=='draft'&&location.hash.startsWith('#glasses');
    const title=run?.status==='finished'?'已完成直播指导':step?`第 ${run.step_index+1} 步 · ${step.title}`:'';
    element('guidance-next-preview').textContent=next&&run.status!=='finished'?'下一步 · '+next.title:'';
    const feedback=viewDark&&run?.status==='running'?'画面过暗，可能被遮挡。请检查镜头或调整视角。':alert;
    if(element('guidance-live-feedback').textContent!==feedback)element('guidance-live-feedback').textContent=feedback;
    signalCapture('guide-display',{details:visible?{status:run.status,title,instruction:run.status==='finished'?'':step.instruction,next:run.status==='finished'?'':next?.title||'',alert:feedback}:null});
  }
  function announceStep(){
    if(!run||!element('guidance-voice').checked)return;
    const step=run.protocol.steps[run.step_index];
    if(run.status==='finished')speak('本次指导已结束。');
    else speak('第 '+(run.step_index+1)+' 步，'+step.title+'。'+step.instruction);
  }
  function speak(message){const voice=window.speechSynthesis?.getVoices().find(voice=>voice.localService&&/^zh/i.test(voice.lang));if(!voice){notify('当前浏览器没有可用的本机中文语音，已保留文字提示，不改用云端语音。');return;}const utterance=new SpeechSynthesisUtterance(message.slice(0,400));utterance.voice=voice;utterance.lang=voice.lang;window.speechSynthesis.speak(utterance);}
  function availability(){element('guidance-watch').disabled=busy||watching||run?.status!=='running'||!activeCapture()||liveOnline===false||!configured||!authorised();element('guidance-once').disabled=element('guidance-watch').disabled;element('guidance-stop').disabled=!watching&&!run?.monitor.expires_at;}
  function render(){
    const running=run?.status==='running',step=run?.protocol.steps[run.step_index];
    element('guidance-state').textContent=run?`会话：${run.protocol.title} · ${({draft:'未开始',running:'进行中',paused:'已暂停',finished:'人工确认结束'})[run.status]} · 版本 ${run.revision} · ${run.simulated?'模拟数据':'方案由用户提供'}`:'尚无指导会话。请先选择目标实验，再创建 SOP。';
    element('guidance-step-list').replaceChildren(...(run?.protocol.steps||[]).map((step,index)=>{const item=document.createElement('li');item.textContent=step.title+(index===run.step_index?' ← 当前步骤':'');item.className=index===run.step_index?'guidance-active-step':'';return item;}));
    element('guidance-step-title').textContent=step?`${run.step_index+1}/${run.protocol.steps.length} · ${step.title}`:'请选择或创建会话';
    element('guidance-step-instruction').textContent=step?.instruction||'';element('guidance-step-evidence').textContent=step?.evidence?'拟核对的可见证据：'+step.evidence:'';element('guidance-step-watch').textContent=step?.watch_for||'';
    for(const [id,disabled] of Object.entries({start:run?.status!=='draft',pause:!running,resume:run?.status!=='paused',previous:!running||run?.step_index===0,next:!running,skip:!running,read:!step,export:!run,report:!run}))element('guidance-'+id).disabled=busy||Boolean(disabled);
    element('guidance-next').textContent=run&&run.step_index===run.protocol.steps.length-1?'人工确认完成并结束指导':'人工确认完成本步 → 下一步';
    availability();element('guidance-runs').disabled=watching||busy;
    renderEvents();display();renderTimer();
  }
  function renderTimer(){
    const step=run?.protocol.steps[run.step_index];
    if(!step||!['running','paused'].includes(run.status)){element('guidance-timer').textContent='';return;}
    const legacyPause=run.status==='paused'&&run.step_elapsed_ms===undefined;
    const seconds=Math.floor(stepElapsed(run.step_started_at,run.step_elapsed_ms,legacyPause?Date.parse(run.updated_at):Date.now())/1000);
    element('guidance-timer').textContent=step.timer_seconds?`步骤计时 ${seconds} / ${step.timer_seconds} 秒${run.status==='paused'?' · 暂停':''}`:`本步已用时 ${seconds} 秒`;
    const key=run.id+':'+(run.step_visit||run.step_index);
    if(run.status==='running'&&step.timer_seconds&&seconds>=step.timer_seconds&&timeoutNotice!==key){
      timeoutNotice=key;
      const timerMessage='本步骤计时已到，请核对当前操作。';
      if(!alert.startsWith('疑似偏差')&&!alert.startsWith('画面看不清')){alert=timerMessage;display();}
      if(element('guidance-voice').checked)speak(timerMessage);
      const id=run.id;
      void request('/api/guidance/action',{run_id:id,revision:run.revision,operation_id:operationId(),action:'timer',video:recentVideo}).then(result=>{
        if(run?.id!==id)return;
        const event=result.events.findLast(item=>item.kind==='timer'&&item.data.visit===(run.step_visit||String(run.step_index)));
        if(event&&!run.events.some(item=>item.id===event.id)){run.events.push(event);renderEvents();}
      }).catch(error=>notify(error.message));
    }
  }
  function renderEvents(){
    const target=element('guidance-events');target.replaceChildren();
    for(const event of [...(run?.events||[])].reverse()){
      const card=document.createElement('article');card.className='guidance-event';const heading=document.createElement('h4');heading.textContent=event.kind==='vision'?`画面观察 · ${{complete:'待人工核对',stale:'已过期，不用于当前步骤',failed:'请求失败',pending:'请求处理中，请勿重复付费'}[event.status]||event.status}`:event.kind==='review'?'人工核对':`人工操作 · ${event.data.action||event.kind}`;
      const meta=document.createElement('small');meta.textContent=new Date(event.created_at).toLocaleString('zh-CN')+' · '+event.id.slice(0,10);card.append(heading,meta);
      if(event.data.result){const summary=document.createElement('p');summary.textContent=event.data.result.observation;card.append(summary);for(const [key,label] of [['visible_evidence','可见证据'],['uncertainties','无法判断'],['suspected_deviations','疑似偏差'],['questions','待核对']]){if(!event.data.result[key].length)continue;const paragraph=document.createElement('p');paragraph.textContent=label+'：'+event.data.result[key].join('；');card.append(paragraph);}if(event.data.result.readings.length){const paragraph=document.createElement('p');paragraph.textContent='屏幕候选读数（非仪器直连，需人工核对）：'+event.data.result.readings.map(item=>item.label+' '+item.value_text+' '+item.unit).join('；');card.append(paragraph);}
        const actions=document.createElement('div');actions.className='cloud-actions';
        if(frames.has(event.id)){const keep=document.createElement('button');keep.className='button secondary';keep.textContent='保留此截图到待保存区';keep.onclick=()=>safe(()=>keepFrame(event));actions.append(keep);}
        if(event.status==='complete'){for(const [decision,label] of [['accepted','已核对，采纳观察'],['rejected','不采纳，保留原记录']]){const button=document.createElement('button');button.className='button secondary';button.textContent=label;button.disabled=busy;button.onclick=()=>safe(async()=>{const response=await request('/api/guidance/action',{run_id:run.id,revision:run.revision,operation_id:operationId(),action:'review',observation_id:event.id,decision});run=response;render();});actions.append(button);}}card.append(actions);
      }else{const paragraph=document.createElement('p');paragraph.textContent=event.data.error||event.data.note||event.data.reason||(event.kind==='review'?event.data.decision:event.kind==='vision'?'正在处理；不要换编号重复调用。':'已记录操作。');card.append(paragraph);}
      const marker=videoPosition(event.data.video||event.data.input?.video);
      if(marker){
        const jump=document.createElement('button');jump.type='button';jump.className='button secondary';
        jump.textContent='回看录像约 '+Math.floor(marker.seconds/60)+':'+String(Math.floor(marker.seconds%60)).padStart(2,'0');
        jump.onclick=()=>{if(!activeCapture()){notify('请先为同一实验打开本机工作台，再回看。');return;}signalCapture('guide-video-seek',{video:marker});activeCapture()?.source.focus();};
        card.append(jump);
      }
      target.append(card);
    }
  }
  async function keepFrame(event){const frame=frames.get(event.id);if(!frame)throw new Error('此截图未留存或已刷新，请重新采集。');const bytes=new Uint8Array(frame.image.slice(0));await queue({kind:'image',entryId:run.entry_id,id:uuidFromHex(event.id),source:'指导证据截帧 · AI 观察未核验',capturedAt:frame.capturedAt,bytes,url:URL.createObjectURL(new Blob([bytes],{type:'image/jpeg'})),filename:'指导证据-'+event.id+'.jpg'});notify('截图已进入待保存区，尚未写入正文；请在采集页上方确认保存。');}
  function cancelLocal(keepSpeech=false){watching=false;watchGeneration++;clearTimeout(timer);controller?.abort();controller=null;if(pending){pending.reject(new Error('画面观察已停止。'));pending=null;}if(!keepSpeech)window.speechSynthesis?.cancel();}
  async function stop(message='AI 观察已停止。',remote=true,keepSpeech=false){
    const previous=run;
    cancelLocal(keepSpeech);resetConsent();element('guidance-monitor-status').textContent=message;
    if(remote&&previous?.monitor.expires_at){try{const stopped=await request('/api/guidance/action',{run_id:previous.id,revision:previous.revision,operation_id:operationId(),action:'stop'});if(run?.id===previous.id&&run.revision<=stopped.revision)run=stopped;}catch(error){notify('本页采样已停止。在途请求可能已计费。'+error.message);}}
    render();
  }
  async function load(preferred){
    const serial=++selectionSerial;if(!entryId){runs=[];run=null;render();return;}
    const list=await request('/api/guidance/list',{entry_id:entryId});if(serial!==selectionSerial)return;runs=list.items;const selector=element('guidance-runs');selector.replaceChildren(...runs.map(item=>new Option(item.protocol.title+' · '+item.status,item.id)));if(!runs.length)selector.add(new Option('暂无指导会话',''));
    const selected=runs.find(item=>item.id===(preferred||run?.id))||runs[0],loaded=selected?await request('/api/guidance/get',{run_id:selected.id}):null;if(serial!==selectionSerial)return;run=loaded;if(run)selector.value=run.id;
    await refreshQuota();render();
  }
  async function refreshQuota(){
    const quota=await request('/api/ai/status',{});
    configured=quota.configured&&quota.supports_images!==false;
    const status=!quota.configured?'尚未配置密钥。':configured?'':'画面观察需配置视觉模型。可继续手动指导。';
    element('guidance-quota').textContent=`${quota.model} · UTC 今日账号 ${quota.user_used}/${quota.user_limit} 次，全站 ${quota.global_used}/${quota.global_limit} 次。与普通 AI 分析共用限额。${status}`;
  }
  async function select(id){if(entryId===id){render();return;}await stop('目标实验切换，观察已停止。');entryId=id;generation++;run=null;recentVideo=null;liveOnline=null;alert='';frames.clear();resetConsent();await load();}
  function parsedProtocol(){
    const raw=element('guidance-protocol').value.trim(),title=element('guidance-title').value,source=element('guidance-source').value;
    if(raw.startsWith('{'))return {...JSON.parse(raw),title,source};
    const steps=raw.split(/\r?\n/).map(line=>line.replace(/^\s*(?:\d+[.)、]|[-*])\s*/, '').trim()).filter(Boolean).map(line=>{
      const [instruction,evidence='',seconds='']=line.split(/[|｜]/).map(part=>part.trim());
      return {title:instruction.slice(0,160),instruction,evidence,timer_seconds:seconds?Number(seconds):0};
    });
    return {title,source,steps};
  }
  async function control(action,{spoken=false,video=recentVideo}={}){
    if(!run||busy)return;
    const previous=run;
    const extra={video:videoPosition(video)};
    if(['advance','previous','skip'].includes(action)){
      if(!spoken||action==='skip'){
        const titles={advance:'完成并继续',previous:'返回上一步',skip:'跳过当前步骤'};
        const descriptions={advance:'确认后将当前步骤记为已完成。',previous:'确认后返回上一步并记录这次变更。',skip:'请填写跳过原因，至少两个字。'};
        const confirmation=await window.ColorLensConfirmAction(titles[action],descriptions[action],
          {collectReason:action==='skip',reasonLabel:'跳过原因',minimumReasonLength:2});
        if(!confirmation||busy||run?.id!==previous.id||run.revision!==previous.revision||getEntryId()!==previous.entry_id)return;
        if(action==='skip')extra.reason=confirmation;
      }
      extra.confirmation=true;
    }
    const continueWatch=watching&&!oneFrame&&action==='advance'&&Boolean(activeCapture());
    extra.continue_observation=continueWatch;
    busy=true;
    cancelLocal();
    render();
    try{
      const next=await request('/api/guidance/action',{run_id:previous.id,revision:previous.revision,operation_id:operationId(),action,...extra});
      if(run?.id!==previous.id)return;
      run=next;alert='';lastSpokenAlert='';lastScene=null;
      if(continueWatch&&run.monitor.expires_at>Date.now()){
        watching=true;
        schedule(watchGeneration,run.monitor.interval_s*1000);
        element('guidance-monitor-status').textContent='已确认当前步骤，直播观察将在下一轮继续。';
      }else{
        resetConsent();
        if(action==='pause')element('guidance-monitor-status').textContent='提醒与计时已暂停。录像可继续。';
        else if(previous.monitor.expires_at)element('guidance-monitor-status').textContent='本轮观察已结束。需要时可重新授权。';
      }
      if(['start','advance','previous','skip','resume'].includes(action))announceStep();
      notify(action==='pause'?'已暂停指导。':'已记录本次步骤操作。');
    }catch(error){
      if(run?.id===previous.id && previous.monitor.expires_at)await stop('步骤切换失败，观察已暂停，请刷新会话核对。');
      throw error;
    }finally{busy=false;render();}
  }
  function getFrame(epoch){const capture=activeCapture();if(!capture)throw new Error('请先打开本实验的本机采集窗口并启动真实直播。');const requestId=operationId();return new Promise((resolve,reject)=>{const timeout=setTimeout(()=>{if(pending?.id===requestId)pending=null;reject(new Error('采集窗口未在 8 秒内返回新画面，未调用 AI。'));},8000);pending={id:requestId,resolve:frame=>{clearTimeout(timeout);pending=null;resolve(frame);},reject:error=>{clearTimeout(timeout);pending=null;reject(error);}};capture.source.postMessage({protocol:captureProtocol,nonce:capture.nonce,type:'request-observation',requestId,epoch},capture.origin);});}
  function schedule(current, delay){timer=setTimeout(()=>void tick(current),delay);}
  async function sceneSignature(frame){
    const bitmap=await createImageBitmap(new Blob([frame.image],{type:'image/jpeg'}));
    try{
      const canvas=document.createElement('canvas');
      canvas.width=24;canvas.height=16;
      const context=canvas.getContext('2d',{willReadFrequently:true});
      context.drawImage(bitmap,0,0,24,16);
      const {data}=context.getImageData(0,0,24,16);
      return Array.from({length:24*16*3},(_,index)=>data[Math.floor(index/3)*4+index%3]);
    }finally{bitmap.close();}
  }
  async function tick(current){
    const valid=()=>watching&&current===watchGeneration;
    if(!valid())return;
    const next=()=>schedule(current,run.monitor.interval_s*1000);
    try{
      if(!location.hash.startsWith('#glasses')||!activeCapture()){await stop('已离开直播指导，画面核对已停止。');return;}
      if(run.monitor.expires_at<=Date.now()||run.monitor.used>=run.monitor.maximum){
        await stop('本轮观察授权已结束，录像与步骤提示仍可继续。');return;
      }
      if(liveOnline===false){
        element('guidance-monitor-status').textContent='直播暂时断开，画面分析已暂停。';
        next();return;
      }
      if(viewDark&&!oneFrame){
        element('guidance-monitor-status').textContent='画面过暗，本轮未发送给 AI。';
        next();return;
      }
      if(run.monitor.busy){
        const refreshed=await request('/api/guidance/get',{run_id:run.id});
        if(!valid())return;
        run=refreshed;
        if(run.monitor.busy){schedule(current,2500);return;}
      }
      const epoch=run.monitor.epoch;
      const earlier=await getFrame(epoch);
      if(!valid())return;
      let frame=earlier;
      if(!oneFrame){
        await new Promise(resolve=>setTimeout(resolve,800));
        if(!valid())return;
        frame=await getFrame(epoch);
        if(!valid())return;
        const scene=await sceneSignature(frame);
        if(!valid())return;
        const difference=lastScene&&scene.reduce((sum,value,index)=>sum+Math.abs(lastScene[index]-value),0)/scene.length;
        if(lastScene&&difference<3){
          element('guidance-monitor-status').textContent='画面变化较小，本轮没有发送。';
          next();return;
        }
        lastScene=scene;
      }
      controller=new AbortController();
      element('guidance-monitor-status').textContent='正在核对当前步骤的画面…';
      const photo=item=>({captured_at:item.capturedAt,width:item.width,height:item.height,image:base64(new Uint8Array(item.image)),video:videoPosition(item.video)});
      const response=await request('/api/guidance/observe',{run_id:run.id,epoch,source_nonce:activeCapture()?.nonce,
        operation_id:frame.requestId,...photo(frame),...oneFrame?{}:{previous_frame:photo(earlier)}},{signal:controller.signal});
      if(!valid())return;
      controller=null;
      run=response.run;
      frames.set(response.event.id,frame);
      while(frames.size>5)frames.delete(frames.keys().next().value);
      if(response.event.status!=='complete'){
        render();
        throw new Error(response.event.data.error||'观察已过期，未用于当前步骤。');
      }
      const result=response.event.data.result,late=liveOnline===false||viewDark||Date.now()-Date.parse(frame.capturedAt)>15000;
      const evidence=result.visible_evidence.length>0;
      const warning=evidence&&result.visibility==='clear'&&result.suspected_deviations.length>0;
      if(result.visibility==='unclear'||!evidence)alert='画面看不清，请调整视角或人工确认当前步骤。';
      else if(warning)alert='疑似偏差 · '+result.suspected_deviations[0]+' 请核对当前步骤的要求。';
      else alert='本次画面已核对，未发现明显偏差。请人工确认本步骤。';
      if(late)alert='本轮结果已归入时间线，请按当前步骤继续核对。';
      if(!late&&(warning||result.visibility==='unclear'||!evidence)&&element('guidance-voice').checked&&element('guidance-speak-alerts').checked&&lastSpokenAlert!==alert){
        lastSpokenAlert=alert;speak(alert);
      }
      render();
      if(run.monitor.used>=run.monitor.maximum){await stop('本轮观察次数已用完，录像与步骤提示仍可继续。',true,true);return;}
      element('guidance-monitor-status').textContent='已完成 '+run.monitor.used+'/'+run.monitor.maximum+' 次观察。下次采样至少间隔 '+run.monitor.interval_s+' 秒。';
      next();
    }catch(error){
      if(!valid())return;
      if((liveOnline===false||error.captureUnavailable) && activeCapture()){
        element('guidance-monitor-status').textContent='直播断开，等待新画面后继续。';
        next();return;
      }
      await stop('观察已暂停 · '+error.message+'。录像可继续。');
      notify('可以刷新时间线核对已经提交的请求。');
    }
  }
  async function start(once){
    if(busy)return;
    const capture=activeCapture(),previous=run;
    if(!previous||!capture)throw new Error('请先选择指导会话并打开本实验的采集窗口。');
    if(!authorised())throw new Error('请先分别确认三项授权。');
    const generationAtStart=watchGeneration;
    busy=true;oneFrame=once;lastScene=null;lastSpokenAlert='';render();
    try{
      const enabled=await request('/api/guidance/action',{run_id:previous.id,revision:previous.revision,operation_id:operationId(),action:'enable',image_consent:true,sop_consent:true,cost_consent:true,capture_ticket:capture.ticket,source_nonce:capture.nonce,interval_s:Number(element('guidance-interval').value),maximum:once?1:Number(element('guidance-maximum').value)});
      if(run?.id!==previous.id||generationAtStart!==watchGeneration||activeCapture()?.nonce!==capture.nonce||!authorised()||!location.hash.startsWith('#glasses')){
        const revoked=await request('/api/guidance/action',{run_id:enabled.id,revision:enabled.revision,operation_id:operationId(),action:'stop'});
        if(run?.id===revoked.id&&run.revision<revoked.revision)run=revoked;
        return;
      }
      run=enabled;
      watching=true;watchGeneration++;render();void tick(watchGeneration);
    }finally{busy=false;render();}
  }
  for(const key of ['image','sop','cost'])element('guidance-'+key+'-consent').onchange=()=>{if(watching)void stop('授权已撤回，观察已停止。');render();};
  element('guidance-check').onclick=()=>{
    const target=element('guidance-preflight');
    target.replaceChildren();
    let issues;
    try{issues=auditProtocol(element('guidance-protocol').value,parsedProtocol());}
    catch{issues=['无法读取 JSON 流程，请检查格式。'];}
    const label=document.createElement('strong');
    label.textContent=issues.length?'需要核对 '+issues.length+' 处':'结构检查已通过，请确认协议内容。';
    target.append(label);
    if(issues.length){
      const list=document.createElement('ul');
      for(const issue of issues){const item=document.createElement('li');item.textContent=issue;list.append(item);}
      target.append(list);
    }
  };
  section.addEventListener('input',event=>{
    if(['guidance-protocol','guidance-title','guidance-source'].includes(event.target.id)){
      element('guidance-preflight').replaceChildren();element('guidance-reviewed').checked=false;
    }
  });
  element('guidance-demo').onclick=()=>{element('guidance-title').value=demo.title;element('guidance-source').value=demo.source;element('guidance-protocol').value=JSON.stringify(demo,null,2);element('guidance-reviewed').checked=false;};
  element('guidance-from-note').onclick=()=>safe(async()=>{const entry=await request('/api/notebook/entry/'+entryId);element('guidance-title').value=entry.data.title+' · 操作指导';element('guidance-source').value='用户实验步骤，待人工核对';element('guidance-protocol').value=entry.data.procedure||'';element('guidance-reviewed').checked=false;notify('仅复制步骤文字，尚未创建指导或发送 AI；请整理为每行一步并核对。');});
  element('guidance-import').onclick=()=>element('guidance-file').click();element('guidance-file').onchange=()=>safe(async()=>{const file=element('guidance-file').files[0];try{if(!file||file.size>30000)throw new Error('请选择 30 KB 内的文本或 JSON SOP。');const text=await file.text();element('guidance-protocol').value=text;element('guidance-reviewed').checked=false;if(file.name.endsWith('.json')){const value=JSON.parse(text);element('guidance-title').value=value.protocol?.title||value.title||file.name;element('guidance-source').value=value.protocol?.source||value.source||'用户导入，待核对';if(value.protocol)element('guidance-protocol').value=JSON.stringify(value.protocol,null,2);}else{element('guidance-title').value=file.name;element('guidance-source').value='用户导入，待核对';}}finally{element('guidance-file').value='';}});
  element('guidance-create').onclick=()=>safe(async()=>{if(!entryId)throw new Error('请先选择目标实验。');if(!element('guidance-reviewed').checked)throw new Error('请先人工核对 SOP。');busy=true;render();try{const created=await request('/api/guidance/create',{entry_id:entryId,operation_id:createId,protocol:parsedProtocol(),reviewed:true});createId=operationId();await load(created.id);element('guidance-create-panel').open=false;notify('会话已创建；没有自动开启 AI 或实验操作。');}finally{busy=false;render();}});
  for(const action of ['start','pause','resume','previous','skip'])element('guidance-'+action).onclick=()=>safe(()=>control(action));element('guidance-next').onclick=()=>safe(()=>control('advance'));
  element('guidance-read').onclick=()=>{if(run)speak(run.protocol.steps[run.step_index].title+'。'+run.protocol.steps[run.step_index].instruction);};
  element('guidance-watch').onclick=()=>safe(()=>start(false));element('guidance-once').onclick=()=>safe(()=>start(true));element('guidance-stop').onclick=()=>safe(()=>stop());
  element('guidance-refresh').onclick=()=>safe(async()=>{await stop('已停止本页观察，正在读取已保存结果。');resetConsent();await load();});
  element('guidance-runs').onchange=()=>safe(async()=>{await stop('指导会话切换，观察已停止。');resetConsent();await load(element('guidance-runs').value);});
  element('guidance-export').onclick=()=>{if(run){const exported={...run};delete exported.monitor;delete exported.source_nonce;saveBlob(new Blob([JSON.stringify({schema:'colorlens-guidance-1',...exported,notice:'AI 观察待人工核验，非仪器数据或合规签署。'},null,2)],{type:'application/json'}),'镜析指导-'+run.id+'.json');}};
  element('guidance-report').onclick=()=>safe(async()=>{if(!run)return;const exported={...run};delete exported.monitor;delete exported.source_nonce;const digest=await sha(JSON.stringify(exported));const text=['【实验操作指导摘要：AI 观察需人工核验】',run.protocol.title,'方案来源：'+run.protocol.source,'会话：'+run.id,'状态：'+run.status,...run.events.slice(-25).map(event=>`${event.created_at} · ${event.kind} · ${event.status} · ${event.data.result?.observation||event.data.error||event.data.reason||event.data.decision||''}`),'不代表实验成功、仪器定量或合规电子签名。'].join('\n');await queue({kind:'text',id:uuidFromHex(digest),source:'实验操作指导摘要（待人工复核）',capturedAt:new Date().toISOString(),text,reviewed:false});notify('摘要已进入上方待保存区；核对并勾选后才会写入实验正文。');});
  element('guidance-voice').onchange=()=>{if(!element('guidance-voice').checked)window.speechSynthesis?.cancel();};
  window.addEventListener('hashchange',()=>{if(watching&&!location.hash.startsWith('#glasses'))void stop('已离开采集页，AI 观察已停止。');});
  window.addEventListener('pagehide',()=>{const previous=run;cancelLocal();if(previous?.monitor.expires_at)void fetch('/api/guidance/action',{method:'POST',headers:{'Content-Type':'application/json','X-ColorLens-Token':window.COLORLENS.token},body:JSON.stringify({run_id:previous.id,revision:previous.revision,operation_id:operationId(),action:'stop'}),keepalive:true}).catch(()=>{});});
  setInterval(renderTimer,1000);
  return {
    select,connected(){
      if(watching&&!location.hash.startsWith('#glasses'))void stop('已离开采集页，画面核对已停止。');
      availability();display();
    },
    disconnect(){liveOnline=null;viewDark=false;recentVideo=null;void stop('采集窗口已关闭或切换，AI 观察已停止。');},
    receive(message){
      if(message.type==='guide-live-status'){
        recentVideo=videoPosition(message.video);
        const dark=Boolean(message.online&&message.dark);
        if(dark!==viewDark){
          viewDark=dark;
          if(viewDark&&run?.status==='running'&&element('guidance-voice').checked)speak('画面过暗，请检查镜头或调整视角。');
          display();
        }
        if(liveOnline!==message.online){
          liveOnline=message.online;
          if(!liveOnline&&watching){alert='直播暂时断开，画面分析暂停。';display();}
          if(liveOnline&&alert.startsWith('直播暂时断开')){alert='直播已恢复，等待下一轮观察。';display();}
          availability();
        }
        return;
      }
      if(message.type==='guide-command'){
        if(!run||busy)return;
        if(message.command==='repeat'){announceStep();return;}
        const allowed=run.status==='running'?['advance','pause']:run.status==='paused'?['resume']:[];
        if(allowed.includes(message.command))void safe(()=>control(message.command,{spoken:true,video:message.video}));
        return;
      }
      if(!pending||message.requestId!==pending.id)return;
      if(message.type==='observation-unavailable'){
        const error=new Error(message.reason);
        error.captureUnavailable=/没有新鲜的直播画面|本机接收尚未开启/.test(message.reason);
        pending.reject(error);
      }else pending.resolve(message);
    },
    reset(){cancelLocal();run=null;entryId=null;frames.clear();recentVideo=null;liveOnline=null;viewDark=false;alert='';resetConsent();render();}
  };
}
