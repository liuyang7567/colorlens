import {request,uploadFile,sha} from './transport.mjs';
import {captureProtocol,captureNonce,captureOrigin,captureMessage,captureArchivePart} from './capture-bridge.mjs';
import {mountGuidance} from './guidance.mjs';
import {mountColorTrend} from './color-trend.mjs';
import {mountCaptureDrafts,captureImageType} from './capture-drafts.mjs';
import {mountNotebookVideoHistory} from './notebook-video-history.mjs';
import {mountCapturePreview} from './capture-console-preview.mjs';
import {inspectImageFormat} from '../src/image-format.mjs';

async function readCaptureBitmap(blob){try{return await createImageBitmap(blob);}catch{throw new Error('图片无法读取，可能文件损坏或格式不受浏览器支持。请选择其他原图，原文件未改动。');}}

export function mountGlasses(){
  const stylesheet=document.createElement('link');stylesheet.rel='stylesheet';stylesheet.href='/glasses.css';document.head.append(stylesheet);
  const guidanceStyle=document.createElement('link');guidanceStyle.rel='stylesheet';guidanceStyle.href='/guidance.css';document.head.append(guidanceStyle);
  const page=document.createElement('section');page.id='glasses-page';page.className='workspace-page';page.hidden=true;page.tabIndex=-1;
  page.innerHTML='<div class="dialog-header"><div><div class="eyebrow">GLASSES / FIRST-PERSON LAB NOTES</div><h1>眼镜实验记录</h1></div><a class="button secondary" href="#notebook">返回我的实验</a></div><p class="dialog-description">无线直播在本机窗口查看。只有你确认的截图、原图或转写文字才写入当前账号的实验记录，不持续录像、不自动发送 AI。</p><section class="panel capture-entry-panel"><h2>1. 选择目标实验</h2><div class="cloud-actions"><label>搜索可编辑实验<input id="capture-search" type="search" maxlength="200"></label><button id="capture-search-button" class="button secondary" data-optic="find">搜索 / 刷新</button></div><label>当前账号的草稿实验<select id="capture-entry" disabled></select></label><div class="cloud-actions"><button id="capture-prev" class="button secondary" disabled data-optic="back">上一页</button><button id="capture-next" class="button secondary" disabled data-optic="next">下一页</button></div><p id="capture-target-status" class="cloud-status" role="status"></p><label>Windows 本机助手地址<input id="capture-helper" value="http://127.0.0.1:49186" autocomplete="off" spellcheck="false"></label><div class="cloud-actions"><button id="capture-open" class="button primary" disabled data-optic="camera">2. 打开本机采集窗口</button><button id="capture-import" class="button secondary" disabled data-optic="import">导入官方 App 导出的原图</button><button id="capture-ai" class="button secondary" disabled data-optic="graph">本实验的文字 / 图片 AI</button></div><input id="capture-files" type="file" accept="image/jpeg,image/png,image/webp" multiple hidden><p id="capture-connection" class="cloud-status" role="status" aria-live="polite">请先启动 Windows 接收助手；本页不会直接访问或扫描局域网设备。</p><p class="cloud-warning">视频截图不是原生高清照片；照片导入保留原文件，不代表设备自动同步。多张关键帧可在 AI 助手中明确选择，不是持续视频上传。音频转写在本机窗口处理，文字仍需人工核对。</p></section><section class="capture-review-section"><div class="cloud-actions"><h2>3. 确认后插入正文</h2><button id="capture-discard-all" class="button secondary" disabled>丢弃全部待保存内容</button></div><p id="capture-pending-status" role="status" aria-live="polite">尚无待保存内容。</p><div id="capture-pending" class="capture-review-grid"></div></section>';
  const captureLayout=document.createElement('div');
  page.querySelector('.dialog-description').textContent='通过局域网接收小米 AI 眼镜画面。选好实验后，可在电脑工作台连接眼镜、录像和回看。';
  const phoneStatus=document.createElement('p');
  phoneStatus.className='cloud-status';
  phoneStatus.setAttribute('role','status');
  phoneStatus.hidden=true;
  page.querySelector('#capture-connection').after(phoneStatus);
  const helperLabel=page.querySelector('#capture-helper').closest('label');
  const previewHelper=document.querySelector('meta[name="colorlens-preview-helper"]')?.content;
  if(previewHelper&&location.hostname==='127.0.0.1')page.querySelector('#capture-helper').value=captureOrigin(previewHelper);
  const helperSettings=document.createElement('details');
  helperSettings.className='capture-helper-settings';
  const helperTitle=document.createElement('summary');
  helperTitle.textContent='连接设置与手动连接';
  helperLabel.before(helperSettings);
  helperSettings.append(helperTitle,helperLabel);
  const openHelper=page.querySelector('#capture-open');
  openHelper.textContent='手动打开电脑助手';
  openHelper.className='button secondary';
  helperSettings.append(openHelper);
  const connect=document.createElement('button');
  connect.type='button';connect.id='capture-connect';connect.dataset.optic='camera';connect.className='button secondary';
  connect.textContent='仅查看画面';connect.disabled=true;
  helperSettings.before(connect);
  const record=document.createElement('button');
  record.type='button';record.id='capture-record';record.dataset.optic='camera';record.className='button primary';
  record.textContent='开始实验采集';record.disabled=true;
  connect.before(record);
  const createEntry=document.createElement('button');
  createEntry.type='button';createEntry.id='capture-create-entry';createEntry.dataset.optic='create';createEntry.className='button secondary';
  createEntry.textContent='新建实验记录';createEntry.hidden=true;
  connect.before(createEntry);
  const searchInput=page.querySelector('#capture-search');
  const searchRow=searchInput.closest('.cloud-actions');
  const searchSettings=document.createElement('details');
  const searchTitle=document.createElement('summary');
  searchTitle.textContent='查找其他实验';
  searchSettings.className='capture-helper-settings';
  searchRow.before(searchSettings);
  searchSettings.append(searchTitle,searchRow);
  searchSettings.insertAdjacentHTML('afterend',`<div id="capture-list-feedback" hidden>
    <p id="capture-list-status" class="cloud-status" role="status"></p>
    <button id="capture-list-action" type="button" class="button secondary" data-optic="sync" hidden></button>
  </div>`);
  page.querySelector('.capture-entry-panel .cloud-warning').textContent='录像留在运行助手的电脑。回到同一实验可查看本机录像；截图和转写由你确认后写入实验记录。';
  page.querySelector('#capture-connection').textContent='选好实验后点「开始实验采集」。收到直播画面后开始录像，默认只录画面。';
  captureLayout.className='capture-layout';
  const entryPanel=page.querySelector('.capture-entry-panel');
  entryPanel.querySelector('h2').textContent='连接与实验';
  entryPanel.querySelector('#capture-import').textContent='导入眼镜照片';
  entryPanel.querySelector('#capture-ai').textContent='用 AI 复核本实验';
  entryPanel.before(captureLayout);
  captureLayout.insertAdjacentHTML('beforeend',`<section class="capture-observation" aria-labelledby="capture-observation-title">
    <div class="capture-observation-heading"><h2 id="capture-observation-title">采集画面</h2><span id="capture-device-state" data-phase="idle">尚未连接</span></div>
    <div class="capture-observation-stage"><p id="capture-observation-empty">连接眼镜后可在这里打开网页预览</p><img id="capture-observation-image" alt="当前采集画面" hidden></div>
    <div class="capture-console-controls"><span id="capture-observation-source">等待采集</span><button type="button" class="button secondary" id="capture-live-preview" aria-pressed="false" data-optic="image">打开网页预览</button></div>
    <p id="capture-preview-feedback" role="status"></p>
    <section class="capture-strip" aria-labelledby="capture-strip-title">
      <div class="capture-console-controls"><h3 id="capture-strip-title">采集记录</h3><button type="button" class="text-button" id="capture-local-videos" disabled data-optic="play">回看本机录像</button></div>
      <div id="capture-thumbnails" class="capture-thumbnails"></div>
      <p id="capture-video-status" class="cloud-status" role="status" hidden></p>
    </section>
  </section>`);
  captureLayout.prepend(entryPanel);
  page.querySelector('#capture-pending-status').insertAdjacentHTML('afterend',
    '<div class="capture-save-feedback" id="capture-save-feedback" hidden><span id="capture-save-progress-text" role="status"></span><progress id="capture-save-progress" aria-label="实验附件上传进度"></progress></div>'
  );
  document.querySelector('main').append(page);
  const navigation=document.createElement('button');navigation.id='nav-glasses';navigation.className='nav-button';navigation.dataset.view='glasses';navigation.textContent='眼镜采集';document.getElementById('nav-ai').after(navigation);
  const mobile=document.createElement('button');mobile.dataset.view='glasses';mobile.textContent='眼镜采集';const mobileNav=document.querySelector('.mobile-nav');mobileNav.insertBefore(mobile,mobileNav.children[1]||null);
  navigation.textContent='眼镜实验记录';mobile.textContent='眼镜记录';
  const toolbar=document.createElement('button');toolbar.id='note-glasses';toolbar.dataset.optic='camera';toolbar.className='button secondary';toolbar.textContent='眼镜采集 / 原图';document.querySelector('.note-toolbar').prepend(toolbar);
  const element=(identifier)=>page.querySelector('#'+identifier),pending=[];
  let selected=null,account=null,session=null,offset=0,sequence=0,renewal=null,watcher=null,saving=false;
  let liveFrame=null,selectedPreview=null,saveProgress=null;
  let closingCapture=null;
  const previewController=mountCapturePreview({
    page,button:element('capture-live-preview'),status:element('capture-preview-feedback'),
    getSession:()=>session,onFrame(frame){liveFrame=frame;renderObservation();}
  });
  const connectedCapture=()=>session?.phase==='disconnected'?null:session;
  const guidance=mountGuidance({root:page,getEntryId:()=>selected?.id,getCapture:connectedCapture,queue});window.ColorLensGuidance=guidance;
  const guideLink=document.createElement('button');
  guideLink.type='button';guideLink.className='button secondary capture-guide-link';guideLink.textContent='设置直播指导';
  page.querySelector('#capture-ai').after(guideLink);
  const focusGuidance=()=>{
    const heading=page.querySelector('#guidance-panel h2');
    heading.tabIndex=-1;heading.focus({preventScroll:true});heading.scrollIntoView({block:'start'});
  };
  guideLink.onclick=focusGuidance;
  const colorTrend=mountColorTrend({root:page,getCapture:connectedCapture,getEntryId:()=>selected?.id,queue});
  const openColor=document.createElement('button');openColor.className='button secondary';openColor.textContent='显色复核';page.querySelector('#capture-ai').after(openColor);openColor.onclick=()=>page.querySelector('#color-trend').scrollIntoView({block:'start'});
  const notify=(text)=>{element('capture-connection').textContent=text;};
  const safe=(operation)=>Promise.resolve().then(operation).catch(error=>notify(error.message));
  const appearance=()=>document.documentElement.dataset.workbenchTheme==='dark'?'dark':'light';
  const videoHistory=mountNotebookVideoHistory({getEntry:()=>window.ColorLensNotebook.getEntry(),
    getAccount:()=>account,getOrigin:()=>captureOrigin(element('capture-helper').value.trim()),getAppearance:appearance,
    onStatus(text){const status=element('capture-video-status');status.hidden=!text;status.textContent=text;}});
  element('capture-local-videos').onclick=()=>{if(selected)videoHistory.open(selected);};
  function showConnection(phase) {
    const indicator=element('capture-device-state');
    indicator.dataset.phase=phase;
    indicator.textContent={idle:'尚未连接',opening:'正在打开助手',ready:'助手已连接','choose-network':'待选网络',starting:'正在启动接收',waiting:'等待眼镜直播',live:'眼镜直播中',error:'连接待处理',disconnected:'连接已断开'}[phase];
    previewController.update();
  }
  function shareAppearance(active) {
    if(active?.source&&!active.source.closed)active.source.postMessage({protocol:captureProtocol,nonce:active.nonce,type:'appearance',theme:appearance()},active.origin);
  }
  function armRecording(active) {
    if(!active.ready||!active.record||active.source.closed)return;
    active.record=false;
    active.source.postMessage({protocol:captureProtocol,nonce:active.nonce,type:'arm-recording'},active.origin);
  }
  new MutationObserver(()=>{shareAppearance(session);videoHistory.shareAppearance();}).observe(document.documentElement,{attributes:true,attributeFilter:['data-workbench-theme']});
  const drafts=mountCaptureDrafts({root:page,getScope:()=>({account,entryId:selected?.id,entryTitle:selected?.data.title}),getItems:()=>pending,validateTarget:async id=>{const entry=await request('/api/notebook/entry/'+id);if(entry.deleted||entry.data.status!=='draft')throw new Error('目标实验已只读或删除，请先恢复为草稿。');},restoreItems:async(items)=>{
    const owner=account,target=selected?.id,restored=[];
    try{for(const item of items){if(item.kind==='image'){const blob=new Blob([item.bytes],{type:captureImageType(item.bytes)}),bitmap=await readCaptureBitmap(blob);const valid=bitmap.width*bitmap.height<=32000000;bitmap.close();if(!valid)throw new Error('草稿原图超过 3200 万像素，未恢复。');restored.push({...item,url:URL.createObjectURL(blob)});}else restored.push(item);}
      if(owner!==account||target!==selected?.id||pending.length)throw new Error('账号、目标实验或待保存区已变化，未恢复。');pending.push(...restored);render();drafts.changed();await drafts.flush();
    }catch(error){for(const item of restored)if(item.url&&!pending.includes(item))URL.revokeObjectURL(item.url);throw error;}
  }});
  function disconnect(text){
    guidance.disconnect();
    colorTrend.disconnect();
    const closing=session;session=null;clearInterval(renewal);clearInterval(watcher);
    previewController.stop();
    showConnection(closing?'disconnected':'idle');
    phoneStatus.hidden=true;
    clearTimeout(closing?.connectionWait);
    connect.textContent='仅查看画面';
    record.textContent='开始实验采集';
    if(closing?.source&&!closing.source.closed){
      if(!closing.ready)closing.source.close();
      else{
        let complete;
        const pending={active:closing,done:new Promise(resolve=>{complete=resolve;})};
        const watch=setInterval(()=>{if(closing.source.closed)pending.finish(true);},150);
        const timeout=setTimeout(()=>pending.finish(closing.source.closed),18000);
        pending.finish=confirmed=>{
          clearInterval(watch);clearTimeout(timeout);
          if(closingCapture===pending)closingCapture=null;
          complete(confirmed);
        };
        closingCapture=pending;
        closing.source.postMessage({protocol:captureProtocol,nonce:closing.nonce,type:'parent-closing'},closing.origin);
      }
    }
    if(text)notify(text);
    return closingCapture?.done||Promise.resolve(true);
  }
  function remove(item){const index=pending.indexOf(item);if(index>=0)pending.splice(index,1);if(item.url)URL.revokeObjectURL(item.url);render();drafts.changed();}
  function clear(preserve=false){for(const item of pending)if(item.url)URL.revokeObjectURL(item.url);pending.length=0;render();if(!preserve)drafts.changed();}
  function captureImages() {
    const saved=[];
    const imageMarker=/\[\[colorlens-image:([a-f0-9]{32})\]\]\r?\n([^\r\n]+)\r?\n\[镜析采集编号：[^\r\n]+\]/g;
    const byId=new Map((selected?.attachments||[]).map(file=>[file.id,file]));
    const seen=new Set();
    for(const [,id,description] of (selected?.data.body||'').matchAll(imageMarker)){
      if(!byId.has(id)||seen.has(id))continue;
      seen.add(id);
      saved.push({id,url:'/api/notebook/preview/'+id,source:description.split(' · ').slice(0,2).join(' · '),saved:true});
    }
    return [...pending.filter(item=>item.kind==='image').reverse(),...saved.reverse().slice(0,12)];
  }
  function renderObservation(images=liveFrame?[]:captureImages()) {
    const preview=liveFrame || images.find(item=>item.id===selectedPreview) || images[0];
    const image=element('capture-observation-image');
    if(preview && image.getAttribute('src')!==preview.url)image.src=preview.url;
    if(!preview)image.removeAttribute('src');
    image.hidden=!preview;
    element('capture-observation-empty').hidden=Boolean(preview);
    element('capture-observation-source').textContent=liveFrame?'网页直播预览':preview?(preview.saved?'已保存':'待核对')+' · '+preview.source:'等待采集';
  }
  function renderThumbnails(images, incomingId) {
    const strip=element('capture-thumbnails');
    const focused=document.activeElement?.dataset.captureThumbnail;
    strip.replaceChildren(...images.map(item=>{
      const button=document.createElement('button');
      button.type='button';button.dataset.captureThumbnail=item.id;
      if(item.id===incomingId)button.classList.add('capture-thumbnail-arrival');
      button.setAttribute('aria-pressed',String(!liveFrame && (selectedPreview===item.id || !images.some(image=>image.id===selectedPreview)&&images[0]===item)));
      const image=document.createElement('img');image.src=item.url;image.alt=item.source;image.loading='lazy';
      const label=document.createElement('span');label.textContent=item.saved?'已保存':'待核对';
      button.append(image,label);
      button.onclick=()=>{previewController.stop();selectedPreview=item.id;renderObservation(images);renderThumbnails(images);};
      return button;
    }));
    if(!images.length)strip.textContent='该实验暂无已回传或保存的图片';
    if(focused) [...strip.children].find(button=>button.dataset.captureThumbnail===focused)?.focus({preventScroll:true});
  }
  function render(incomingId){
    const images=captureImages();
    renderObservation(images);renderThumbnails(images,incomingId);
    element('capture-local-videos').disabled=!selected;
    element('capture-target-status').textContent=selected?'当前写入 · '+selected.data.title:'请选择可编辑的实验记录。';
    const list=element('capture-pending');list.replaceChildren();element('capture-discard-all').disabled=!pending.length||saving;
    element('capture-pending-status').textContent=pending.length?`${pending.length} 项仍待确认，尚未全部写入实验记录。${drafts.enabled()?'本机暂存状态见下方草稿保护。':'保存失败会保留本页内容，请勿刷新；可开启本机草稿保护。'}`:'尚无待保存内容。';
    element('capture-entry').disabled=Boolean(pending.length)||!selected;
    for(const item of pending){
      const card=document.createElement('article');card.className='panel capture-review-card';
      const heading=document.createElement('h3');heading.textContent=item.source+' · 待核对';
      const meta=document.createElement('p');meta.className='cloud-status';meta.textContent=(item.recordedAt?(item.kind==='image'?'截图采集：':'音轨采样：')+new Date(item.recordedAt).toLocaleString('zh-CN')+' · 传回：':'')+new Date(item.capturedAt).toLocaleString('zh-CN')+' · 仅待保存区';card.append(heading,meta);
      if(item.kind==='image'){const image=document.createElement('img');image.src=item.url;image.alt=item.source;image.loading='lazy';card.append(image);}
      else if(item.kind==='file'){const description=document.createElement('p');const group=captureArchivePart(item.filename);description.textContent=item.filename+' · '+Math.ceil(item.bytes.length/1024)+' KB，确认后作为实验附件保存。'+(group?.total>1?' 本记录共 '+group.total+' 组，这是第 '+group.number+' 组，请保存全部组才能保留所有照片。':'');const label=document.createElement('label'),review=document.createElement('input');review.type='checkbox';review.checked=Boolean(item.reviewed);label.append(review,document.createTextNode('我已核对目标实验，可以保存本附件。'));review.onchange=()=>{item.reviewed=review.checked;save.disabled=saving||!item.reviewed;};card.append(description,label);}
      else{const editor=document.createElement('textarea');editor.value=item.text;editor.rows=6;editor.maxLength=12000;editor.setAttribute('aria-label','核对并编辑本段语音转写');editor.oninput=()=>{item.text=editor.value;item.reviewed=false;review.checked=false;save.disabled=true;drafts.changed();};const reviewLabel=document.createElement('label'),review=document.createElement('input');review.type='checkbox';review.checked=Boolean(item.reviewed);reviewLabel.append(review,document.createTextNode('我已核对转写中的术语、数值与隐私，可以写入实验记录。'));card.append(editor,reviewLabel);review.onchange=()=>{item.reviewed=review.checked;save.disabled=saving||!item.reviewed;};}
      const actions=document.createElement('div');actions.className='cloud-actions';const save=document.createElement('button');save.className='button primary';save.textContent=item.saved?'已写入正文，移除待保存项':item.uploadId?'继续将已上传图片插入正文':'确认并插入实验正文';save.disabled=saving||['text','file'].includes(item.kind)&&!item.reviewed;save.onclick=()=>safe(()=>saveItem(item));const discard=document.createElement('button');discard.className='button secondary';discard.textContent=item.saved?'完成':'丢弃';discard.disabled=saving;discard.onclick=()=>safe(async()=>{
        const entryId=selected?.id,owner=account;
        if(!item.saved&&item.uploadId&&!await window.ColorLensConfirmAction('移除待保存项','已上传的图片仍会留在实验附件中。',{invoker:discard}))return;
        if(!saving&&selected?.id===entryId&&account===owner&&pending.includes(item))remove(item);
      });actions.append(save,discard);card.append(actions);
      if(item.error){const error=document.createElement('p');error.className='cloud-warning';error.textContent=item.error;card.append(error);}list.append(card);
    }
    renderSaveProgress();
  }
  function renderSaveProgress() {
    const feedback=element('capture-save-feedback'),progress=element('capture-save-progress');
    feedback.hidden=!saveProgress;
    if(!saveProgress)return;
    element('capture-save-progress-text').textContent=saveProgress.text;
    if(saveProgress.total){
      progress.max=saveProgress.total;
      progress.value=saveProgress.bytes;
    }else progress.removeAttribute('value');
  }
  async function saveItem(item){
    if(saving)return;
    if(item.saved){remove(item);return;}
    if(!selected||selected.id!==item.entryId)throw new Error('待保存内容属于原目标实验，请恢复原目标后再保存。');
    if(item.kind==='text'&&(!item.reviewed||!item.text.trim())||item.kind==='file'&&!item.reviewed)throw new Error('请先核对并确认待保存内容。');
    saving=true;item.error='';
    saveProgress={text:'正在核对目标实验…'};
    render();
    try{
      await window.ColorLensNotebook.flush();
      let entry=await request('/api/notebook/entry/'+item.entryId);
      if(entry.deleted||entry.data.status!=='draft')throw new Error('目标实验已只读或删除，请恢复为草稿后重试。');
      const marker='[镜析采集编号：'+item.id+']';
      if(entry.data.body.includes(marker)){selected=entry;item.saved=true;remove(item);return;}
      let addition;
      if(['image','file'].includes(item.kind)){
        const checksum=await sha(item.bytes);
        let file=entry.attachments.find(file=>file.filename===item.filename&&file.sha256===checksum);
        if(!file){
          saveProgress={text:'正在上传附件…',bytes:0,total:item.bytes.length};
          renderSaveProgress();
          const result=await uploadFile(entry,item.filename,item.bytes,(bytes,total)=>{
            saveProgress={text:bytes===total?'附件已传输，正在校验…':`已传输 ${Math.floor(bytes*100/total)}%`,bytes,total};
            renderSaveProgress();
          });
          entry=result.entry;file=result.file;
          if(!file)throw new Error('附件已上传但返回信息缺失，请保留本页后重试。');
        }
        item.uploadId=file.id;
        const group=item.kind==='file'?captureArchivePart(file.filename):null;addition=item.kind==='image'?`\n[[colorlens-image:${file.id}]]\n${item.source.replaceAll('[[','［［')} · ${item.recordedAt?'截图采集：'+item.recordedAt+' · 传回：':'采集/导入时间：'}${item.capturedAt}\n${marker}\n`:`\n${item.source.replaceAll('[[','［［')} · ${item.capturedAt}\n${group?.total>1?'记录分组附件（第 '+group.number+'/'+group.total+' 组，请保留全部组）：':'完整结果已保存为附件：'}${file.filename}（${file.id}）\n${marker}\n`;
      }else addition=`\n${item.source.replaceAll('[[','［［')} · ${item.recordedAt?'音轨采样完成：'+item.recordedAt+' · 传回：':''}${item.capturedAt}\n${item.text.trim()}\n${marker}\n`;
      if(entry.data.body.length+addition.length>100000)throw new Error('实验正文接近长度上限，请先整理或拆分记录；待保存内容仍在。');
      const body=entry.data.body+addition;
      saveProgress={text:'正在写入实验正文…'};
      renderSaveProgress();
      const updated=await request('/api/notebook/save',{id:entry.id,revision:entry.revision,data:{...entry.data,body,...item.kind==='image'?{body_format:'inline-images-v1'}:{}}});
      if(selected?.id===updated.id)selected=updated;
      item.saved=true;remove(item);notify('已确认写入目标实验正文，可重新打开核对；没有自动发送给 AI。');
      if(page.hidden && window.ColorLensNotebook.getEntry()?.id===entry.id && document.documentElement.dataset.workspaceView==='notebook')await window.ColorLensNotebook.openEntry(entry.id);
    }catch(error){
      try{const current=await request('/api/notebook/entry/'+item.entryId);if(current.data.body.includes('[镜析采集编号：'+item.id+']')){if(selected?.id===current.id)selected=current;item.saved=true;remove(item);notify('已核对服务器：这项内容已经保存，没有重复插入。');return;}}catch{}
      item.error=error.message+' 待保存内容仍在本页；重试会核对附件与采集编号，不重复插入。';
    }finally{saving=false;saveProgress=null;render();}
  }
  async function queue(item){
    if(!selected||item.entryId&&selected.id!==item.entryId){if(item.url)URL.revokeObjectURL(item.url);throw new Error('目标实验已变化，请重新采集。');}
    const previous=pending.find(current=>current.id===item.id);if(previous){if(item.url)URL.revokeObjectURL(item.url);if(item.receiptHash&&previous.receiptHash&&item.receiptHash!==previous.receiptHash)throw new Error('同一采集编号的内容已变化，请作为新内容重新传回。');await drafts.flush();notify('此项已在待保存区，没有重复添加。');return;}
    if(pending.length>=10||pending.reduce((total,current)=>total+(current.bytes?.length||0),0)+(item.bytes?.length||0)>32*1048576){if(item.url)URL.revokeObjectURL(item.url);throw new Error('待保存区最多 10 项/32 MB，请先保存或丢弃已有内容。');}
    item.entryId=selected.id;pending.push(item);render(item.id);drafts.changed();await drafts.flush();notify('收到新的待保存内容，请核对后逐项确认；尚未上传。');
  }
  async function list(preferred,{signal,pageOffset=offset}={}){
    const serial=++sequence,owner=account;
    const current=()=>serial===sequence&&owner===account&&!signal?.aborted;
    const query=searchInput.value.trim();
    const result=await request('/api/notebook?status=draft&offset='+pageOffset+'&q='+encodeURIComponent(query),undefined,{signal});
    if(!current())return;
    const selector=element('capture-entry'),entries=result.entries.filter(entry=>entry.data.status==='draft'&&!entry.deleted);
    const matched=entries.length;
    if(preferred&&!entries.some(entry=>entry.id===preferred)){
      const entry=await request('/api/notebook/entry/'+preferred,undefined,{signal});
      if(!current())return;
      if(!entry.deleted&&entry.data.status==='draft')entries.unshift(entry);
    }
    if((pending.length||!preferred&&session?.entryId===selected?.id)&&selected&&!entries.some(entry=>entry.id===selected.id))entries.unshift(selected);
    const next=entries.find(entry=>entry.id===preferred)||entries.find(entry=>entry.id===selected?.id)||entries[0];
    if(!pending.length&&session&&session.entryId!==next?.id){
      if(!await disconnect('正在结束上一个实验的采集…'))throw new Error('尚未确认原实验已结束，请在采集窗口或 Windows 助手中停止后重试。');
      if(!current())return;
    }
    selector.replaceChildren();
    for(const entry of entries){const option=document.createElement('option');option.value=entry.id;option.textContent=entry.data.title;selector.append(option);}
    if(preferred&&entries.some(entry=>entry.id===preferred))selector.value=preferred;
    else if(selected&&entries.some(entry=>entry.id===selected.id))selector.value=selected.id;
    if(!pending.length)selected=entries.find(entry=>entry.id===selector.value)||null;
    selector.disabled=!entries.length||Boolean(pending.length);if(pending.length&&selected)selector.value=selected.id;
    openHelper.disabled=connect.disabled=record.disabled=!selected;element('capture-import').disabled=!selected;element('capture-ai').disabled=!selected;
    createEntry.hidden=Boolean(selected)||Boolean(query);
    offset=pageOffset;
    element('capture-prev').disabled=offset===0;element('capture-next').disabled=offset+result.entries.length>=result.total;
    element('capture-prev').parentElement.hidden=element('capture-prev').disabled&&element('capture-next').disabled;
    element('capture-target-status').textContent=selected?'截图和转写经确认后，保存到所选实验。':'没有可编辑的实验记录。';
    await guidance.select(selected?.id||null);
    drafts.scopeChanged();
    return {query,matched};
  }

  function listFeedback(message,label,action){
    const feedback=element('capture-list-feedback'),button=element('capture-list-action');
    feedback.hidden=!message;
    element('capture-list-status').textContent=message;
    button.hidden=!action;
    button.textContent=label||'';
    button.onclick=action?()=>{
      searchInput.focus({preventScroll:true});
      action();
    }:null;
  }

  async function refreshList(pageOffset){
    const serial=sequence+1,owner=account;
    const current=()=>sequence===serial&&owner===account&&!page.hidden;
    listFeedback('正在查找可编辑实验…');
    try {
      const result=await list(selected?.id,{pageOffset});
      if(!result||!current())return;
      if(result.query&&!result.matched){
        listFeedback('没有符合搜索条件的草稿。','查看全部草稿',()=>{
          searchInput.value='';
          void refreshList(0);
        });
      }else listFeedback('');
    }catch(error){
      if(current())listFeedback('未能读取实验列表。'+error.message,'重试读取实验',()=>void refreshList(pageOffset));
    }
  }
  async function authorise(active){
    if(active.phase==='disconnected')return;
    const issued=await request('/api/capture/ticket',{id:active.entryId,nonce:active.nonce});
    if(session!==active||active.source.closed||active.phase==='disconnected')return;
    if(active.userId&&issued.user_id!==active.userId)throw new Error('登录账号已变化，采集窗口已关闭。');
    active.userId=issued.user_id;active.expiresAt=issued.expires_at;active.ticket=issued.ticket;
    active.source.postMessage({protocol:captureProtocol,nonce:active.nonce,type:'authorise',ticket:issued.ticket},active.origin);
  }
  async function recoverCapture(active,requestId){
    if(active.phase!=='disconnected'||active.recovering)return;
    active.recovering=true;
    const reply=(type,data)=>active.source.postMessage({protocol:captureProtocol,nonce:active.nonce,type,requestId,...data},active.origin);
    try {
      if(active.entryId!==selected?.id)throw new Error('主页面的目标实验已变化，请从镜析重新打开采集。');
      const issued=await request('/api/capture/ticket',{id:active.entryId,nonce:active.nonce},{signal:AbortSignal.timeout(8000)});
      if(session!==active||active.source.closed)return;
      if(issued.user_id!==active.userId||issued.entry_id!==selected?.id)throw new Error('账号或目标实验已变化，请从镜析重新打开采集。');
      active.expiresAt=issued.expires_at;active.ticket=issued.ticket;
      reply('recover-authorise',{ticket:issued.ticket});
    } catch(error) {
      if(session!==active||active.source.closed)return;
      const status=String(error.message||'实验授权暂不可用，请稍后重试。').slice(0,300);
      reply('recover-error',{message:status});notify(status);
    } finally {active.recovering=false;}
  }
  function openCapture(quick, shouldRecord=false) {void safe(async()=>{
    if(!selected)throw new Error('请先选择目标实验。');
    const origin=captureOrigin(element('capture-helper').value.trim());
    if(session?.entryId===selected.id && session.origin===origin && !session.source.closed && session.phase!=='disconnected'){
      session.source.focus();
      if(shouldRecord){session.record=true;armRecording(session);}
      if(!session.phase)notify('已打开本实验的采集窗口。');
      return;
    }
    const closed=disconnect();
    const source=window.open('about:blank','_blank','popup,width=1240,height=980');if(!source)throw new Error('浏览器阻止了窗口，请允许本次用户主动打开的采集窗口。');
    const nonce=captureNonce();
    const active={source,origin,nonce,entryId:selected.id,userId:null,expiresAt:Date.now()+600000,seen:new Set(),record:shouldRecord,ready:false};
    session=active;
    showConnection('opening');
    try {
      if(!await closed)throw new Error('尚未确认原实验已结束，请在采集窗口或 Windows 助手中停止后重试。');
      await window.ColorLensNotebook.flush();
      if(session!==active||active.entryId!==selected?.id){source.close();return;}
      const issued=await request('/api/capture/ticket',{id:active.entryId,nonce});
      if(session!==active||source.closed){source.close();return;}
      active.ticket=issued.ticket;active.userId=issued.user_id;active.expiresAt=issued.expires_at;
      const target=new URL('/capture.html',origin);
      target.searchParams.set('parent',location.origin);
      target.searchParams.set('appearance',appearance());
      if(quick)target.searchParams.set('connect','quick');
      if(shouldRecord)target.searchParams.set('record','1');
      target.hash=nonce;source.location=target.href;
      notify('正在打开电脑助手…');
      connect.textContent='打开采集窗口';
      record.textContent='录像当前实验';
      active.connectionWait=setTimeout(()=>{
        if(session!==active)return;
        source.close();
        disconnect('还没有收到电脑助手的响应。请打开 Windows 采集助手，然后点“连接眼镜”重试。');
      },8500);
      renewal=setInterval(()=>{void authorise(active).catch(error=>disconnect(error.message));},240000);
      watcher=setInterval(()=>{if(session===active&&(source.closed||active.phase!=='disconnected'&&Date.now()>=active.expiresAt))disconnect('采集窗口已关闭，待保存内容仍保留。');},1000);
    }catch(error){source.close();if(session?.source===source)disconnect();throw error;}
  });}
  connect.onclick=()=>openCapture(true);
  record.onclick=()=>openCapture(true,true);
  openHelper.onclick=()=>openCapture(false);
  createEntry.onclick=()=>{void safe(async()=>{
    createEntry.disabled=true;
    try {
      await window.ColorLensNotebook.flush();
      const label=new Date().toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
      const entry=await request('/api/notebook/create',{data:{title:'眼镜采集 '+label}});
      offset=0;
      await list(entry.id);
      record.focus();
    } finally {createEntry.disabled=false;}
  });};
  window.addEventListener('message',event=>{void safe(async()=>{
    if(event.data?.type==='closed'&&closingCapture&&captureMessage(event,{...closingCapture.active,expiresAt:Infinity})){
      closingCapture.finish(true);
      return;
    }
    const active=session;
    // An existing window can request recovery after its old ticket expires.
    const recoveryRequest=active?.phase==='disconnected'&&event.data?.type==='recover';
    const message=captureMessage(event,recoveryRequest?{...active,expiresAt:Infinity}:active);if(!message)return;
    if(message.type==='recover'){await recoverCapture(active,message.requestId);return;}
    if(active.phase==='disconnected'&&!['connection-status','closed'].includes(message.type))return;
    if(message.type==='ready'){
      clearTimeout(active.connectionWait);
      active.source.postMessage({protocol:captureProtocol,nonce:active.nonce,type:'authorise',ticket:active.ticket},active.origin);
      active.ready=true;
      shareAppearance(active);
      armRecording(active);
      notify('助手已打开，正在配对当前实验。');
      active.connectionWait=setTimeout(()=>{if(session===active&&!active.phase)notify('请按电脑助手窗口里的提示连接眼镜。');},8000);
      return;
    }
    if(message.type==='connection-status'){
      clearTimeout(active.connectionWait);
      active.phase=message.phase;
      showConnection(message.phase);
      if(message.phase==='disconnected'){
        active.record=false;guidance.disconnect();colorTrend.disconnect();phoneStatus.hidden=true;
        connect.textContent='重新连接眼镜';record.textContent='重新连接并录像';
      }else{connect.textContent='打开采集窗口';record.textContent='录像当前实验';}
      notify({ready:'助手已配对，可在电脑窗口开始接收。','choose-network':'请在电脑窗口选择眼镜所在的网络。',starting:'正在启动接收，Windows 如有提示请确认。',waiting:'电脑已就绪。请按采集窗口的提示在手机开播。',live:'已收到眼镜直播，可直接录像或留图。',error:'连接需要处理。打开电脑窗口查看提示。',disconnected:'采集连接已断开。可在原窗口恢复本实验，草稿仍保留。'}[message.phase]);
      return;
    }
    if(message.type==='phone-status'){
      phoneStatus.textContent={unpaired:'手机助手未配对。可在电脑窗口的设备设置里配对。',waiting:'等待已配对的手机助手。',online:'手机助手在线。'}[message.phase];
      phoneStatus.hidden=false;
      return;
    }
    if(message.type==='closed'){disconnect('采集窗口已关闭；待保存内容没有自动上传。');return;}
    if(await previewController.receive(message,active))return;
    if(message.type==='guide-open'&&active.entryId===selected?.id){if(!page.hidden)focusGuidance();return;}
    if(['guide-command','guide-live-status'].includes(message.type)){if(active.entryId===selected?.id)guidance.receive(message);return;}
    if(message.type==='observation-unavailable'){guidance.receive(message);colorTrend.receive(message);return;}
    const target=()=>{if(session!==active||active.phase==='disconnected'||!selected||active.entryId!==selected.id)throw new Error('目标实验已改变或采集连接已中断，未接收这项内容。');};
    if(message.type==='observation'){target();const bitmap=await createImageBitmap(new Blob([message.image],{type:'image/jpeg'})),valid=bitmap.width===message.width&&bitmap.height===message.height;bitmap.close();target();if(!valid)throw new Error('观察截图尺寸不匹配。');guidance.receive(message);colorTrend.receive(message);return;}
    const reply=(accepted,text)=>{try{active.source.postMessage({protocol:captureProtocol,nonce:active.nonce,type:'transfer-result',requestId:message.id,accepted,message:String(text).slice(0,300)},active.origin);}catch{}};
    const fingerprint=value=>sha(new TextEncoder().encode(JSON.stringify(value)));
    try{
      target();
      if(message.type==='archive'){
        const bytes=new Uint8Array(message.archive),checksum=await sha(bytes);if(checksum!==message.sha256)throw new Error('资料包校验失败，请重新传入。');target();const key=checksum.slice(0,32),id=[key.slice(0,8),key.slice(8,12),key.slice(12,16),key.slice(16,20),key.slice(20)].join('-');await queue({kind:'file',id,entryId:active.entryId,source:message.source,capturedAt:message.capturedAt,bytes,filename:message.filename,receiptHash:checksum,reviewed:false});
      }else if(message.type==='frame'){
        const bytes=new Uint8Array(message.image),blob=new Blob([bytes],{type:'image/jpeg'}),bitmap=await readCaptureBitmap(blob),valid=bitmap.width===message.width&&bitmap.height===message.height;bitmap.close();if(!valid)throw new Error('截图尺寸校验失败，未接收。');const checksum=await sha(bytes),receiptHash=await fingerprint(['frame',checksum,message.width,message.height,message.recordedAt||null,message.source]);target();const id=message.captureId||message.id;await queue({kind:'image',id,entryId:active.entryId,source:message.source,capturedAt:message.capturedAt,recordedAt:message.recordedAt,bytes,url:URL.createObjectURL(blob),filename:'眼镜截帧-'+id+'.jpg',receiptHash});
      }else{
        const receiptHash=await fingerprint(['transcript',message.text,message.recordedAt||null,message.source]);target();await queue({kind:'text',id:message.captureId||message.id,entryId:active.entryId,source:message.source,capturedAt:message.capturedAt,recordedAt:message.recordedAt,text:message.text,receiptHash,reviewed:false});
      }
      target();reply(true,'已进入「'+selected.data.title+'」的待保存区，仍需核对并确认保存。');
    }catch(error){reply(false,error.message);throw error;}
  });});
  element('capture-import').onclick=()=>element('capture-files').click();
  element('capture-files').onchange=()=>{void safe(async()=>{
    const owner=account,entryId=selected?.id;
    try{
      for(const file of element('capture-files').files){
        if(!entryId||!file.size||file.size>20*1048576||!/\.(jpe?g|png|webp)$/i.test(file.name))throw new Error('原图请选择 20 MB 以内的 JPEG、PNG 或 WebP。');
        const bytes=new Uint8Array(await file.arrayBuffer()),format=inspectImageFormat(bytes);
        if(!format || format.animated)throw new Error('请选择静态 JPEG、PNG 或 WebP 原图。');
        const blob=new Blob([bytes],{type:format.mime}),bitmap=await readCaptureBitmap(blob);
        const valid=bitmap.width*bitmap.height<=32000000;
        bitmap.close();
        if(!valid)throw new Error('原图超过 3200 万像素，请另选图片。');
        if(account!==owner)throw new Error('登录账号已切换，请重新选择照片。');
        await queue({kind:'image',id:crypto.randomUUID(),entryId,source:'官方 App 导出原图（用户选择，拍摄时间未验证）',
          capturedAt:new Date().toISOString(),bytes,url:URL.createObjectURL(blob),filename:file.name});
      }
    }finally{element('capture-files').value='';}
  });};
  element('capture-entry').onchange=()=>{void safe(async()=>{
    const selector=element('capture-entry');
    if(pending.length){selector.value=selected.id;throw new Error('请先保存或丢弃原实验的待保存内容，再切换目标。');}
    listFeedback('');
    const target=selector.value, owner=account, serial=++sequence;
    const closed=disconnect('正在结束上一个实验的采集…');
    selector.disabled=connect.disabled=record.disabled=openHelper.disabled=true;
    try {
      if(!await closed)throw new Error('尚未确认原实验已结束，请在采集窗口或 Windows 助手中停止后重试。');
      const entry=await request('/api/notebook/entry/'+target);
      if(account!==owner||sequence!==serial)return;
      if(entry.deleted||entry.data.status!=='draft')throw new Error('所选实验已锁定，请刷新实验列表。');
      selected=entry;
      await guidance.select(selected.id);
      drafts.scopeChanged();
      notify('已选择「'+entry.data.title+'」，可以连接眼镜。');
    }finally{
      if(account===owner&&sequence===serial){selector.value=selected?.id||'';render();connect.disabled=record.disabled=openHelper.disabled=!selected;}
    }
  });};
  element('capture-discard-all').onclick=()=>safe(async()=>{
    const entryId=selected?.id,owner=account,items=pending.slice();
    if(!await window.ColorLensConfirmAction('丢弃待保存内容','确认后会移除当前列出的待保存项。已经上传的附件仍可从实验记录查看。')
      || saving || selected?.id!==entryId || account!==owner)return;
    if(items.length===pending.length&&items.every((item,index)=>item===pending[index])){
      clear();
      await list(entryId);
    }else notify('待保存内容已更新，请核对后重新确认。');
  });
  element('capture-search-button').onclick=()=>void refreshList(0);
  element('capture-prev').onclick=()=>void refreshList(Math.max(0,offset-40));
  element('capture-next').onclick=()=>void refreshList(offset+40);
  element('capture-ai').onclick=()=>{void safe(()=>window.ColorLensNotebook.openPage('ai',selected.id));};
  toolbar.onclick=()=>{void safe(()=>window.ColorLensNotebook.openPage('glasses',window.ColorLensNotebook.getEntry()?.id));};navigation.onclick=mobile.onclick=()=>{void safe(()=>window.ColorLensNotebook.openPage('glasses'));};
  window.addEventListener('beforeunload',event=>{if(pending.length||saving){event.preventDefault();event.returnValue='';}});
  window.addEventListener('pagehide',()=>{const active=session;if(active?.source&&!active.source.closed)active.source.postMessage({protocol:captureProtocol,nonce:active.nonce,type:'parent-closing'},active.origin);});
  setInterval(()=>{guidance.connected();colorTrend.connected();},2000);
  toolbar.textContent='眼镜采集';page.querySelector('h1').textContent='眼镜采集';page.querySelector('.dialog-description').textContent='在同一局域网连接眼镜。用电脑窗口查看直播、录像和留图。';
  return {async open(preferred,signal){listFeedback('');await list(preferred||selected?.id,{signal});if(!signal?.aborted)render();},onAccount(user){const identity=user?.id||user?.email;if(account&&account!==identity){selected=null;selectedPreview=null;disconnect();videoHistory.close();guidance.reset();colorTrend.reset();clear(true);}account=identity;drafts.scopeChanged();},async confirmExit(){
    const owner=account,entryId=selected?.id;
    if(saving)return false;
    const items=pending.length,observations=colorTrend.hasUnsaved();
    if(items||observations){
      const notice=[
        items&&(drafts.enabled()?'待保存区仍有内容。显示“已暂存”的版本可以在此浏览器恢复。':'待保存区的内容会随退出丢失。'),
        observations&&'本页尚有未导出的显色结果。'
      ].filter(Boolean).join(' ');
      if(!await window.ColorLensConfirmAction('仍然退出账号',notice))return false;
      if(account!==owner||selected?.id!==entryId||pending.length!==items||saving)return false;
    }
    disconnect();videoHistory.close();clear(true);return true;
  }};
}
