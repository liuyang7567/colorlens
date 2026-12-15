import {request,uploadFile,getBytes,saveBlob,sha,unbase64} from './transport.mjs';
import {mountActionDialog} from './action-dialog.mjs';
import {downloadAnalysis,downloadNotebook,importBackup} from './archives.mjs';
import {measurePhoto} from '../src/photo-compute.mjs';
import {containsRegionPoint,insetRegion,maxRegionVertices,traceRegion,validRegion} from '../src/roi-geometry.mjs';
import {inspectImageFormat} from '../src/image-format.mjs';
import {planDecode,uncertain} from '../src/color-profile.mjs';
import {fitPhotoRegistration,projectPhotoRegion,transformPoint} from '../src/photo-comparison.mjs';
import {photoSampleSelection} from '../src/photo-samples.mjs';
import {parseCsv} from '../src/instrument.mjs';
import {mountAccounts} from './accounts.mjs';
import {motionButton,mountMotionSettings,playBrandIntro} from './motion.mjs';
import {mountAnalysisView} from './analysis-view.mjs';
import {mountSnapshotLibrary} from './snapshot-library.mjs';
import {mountWorkspacePages} from './pages.mjs';
import {mountQpcr} from './qpcr.mjs';
import {mountTemplates} from './templates.mjs';
import {mountElisa} from './elisa.mjs';
import {mountChartInspection} from './chart-inspection.mjs';
import {mountTeams} from './teams.mjs';
import {mountSamples} from './samples.mjs';
import {mountInventory} from './inventory.mjs';
import {mountEquipment} from './equipment.mjs';
import {mountCollaboration} from './collaboration.mjs';
import {mountInteroperability} from './interoperability.mjs';
import {mountAiWorkspace} from './ai-workspace.mjs';
import {reviewLabels,mountTutor,reviewTools,usageLabel} from './ai-review.mjs';
import {createElement,Hand,Expand,Ratio,Undo2,Redo2,ZoomIn,ZoomOut,Focus,Image as ImageIcon,Columns2,SlidersHorizontal} from 'lucide';

document.addEventListener('DOMContentLoaded',()=>requestAnimationFrame(()=>{
  const tools=[['#tool-pan',Hand],['#tool-undo',Undo2],['#tool-redo',Redo2],['#zoom-in',ZoomIn],['#zoom-out',ZoomOut],
    ['#reference-minus',ZoomOut],['#reference-plus',ZoomIn],['#reference-fit',Focus],['#reference-original',Ratio],
    ['#zoom-fit',Focus],['#zoom-fit + button',Ratio],['#zoom-fit + button + button',Expand],['#studio-single-mode',ImageIcon],['#studio-comparison-mode',Columns2],['.method-toggle',SlidersHorizontal]];
  for(const [selector,icon] of tools){
    const node=document.querySelector(selector);if(!node)continue;
    node.title ||= node.getAttribute('aria-label')||node.textContent.trim();
    node.classList.add('bench-icon');
    node.append(createElement(icon,{'aria-hidden':'true',width:'17',height:'17','stroke-width':'1.75'}));
  }
}));
import {mountGlasses} from './glasses.mjs';
import {notebookDataMatches} from '../src/notebook.mjs';

window.COLORLENS={runtime:'web',token:'',version:'2.4.0-g2'};
window.ColorLensCsv = {parse: parseCsv};
window.ColorLensRoi = {containsRegionPoint,insetRegion,maxRegionVertices,traceRegion,validRegion};
window.ColorLensRegistration = {fitPhotoRegistration,projectPhotoRegion,transformPoint};
const element=id=>document.getElementById(id);
const safe=operation=>Promise.resolve().then(operation).catch(error=>window.toast?toast(error.message,true):alert(error.message));
let resolveReady,asset=null,referenceAsset=null;
const ready=new Promise(resolve=>{resolveReady=resolve;});
const notify=message=>{if(window.toast)toast(message);};
const bytesBlob=async id=>new Blob([await getBytes(id)]);

function convertProfile(profile,pixels){
  return new Promise((resolve,reject)=>{
    const worker=new Worker('/icc-worker.js',{type:'module'});
    const done=value=>{clearTimeout(timer);worker.terminate();if(value)resolve(value);else reject(new Error('ICC 转换不可用'));};
    const timer=setTimeout(()=>done(),30000);
    worker.onmessage=({data})=>done(data.pixels);
    worker.onerror=event=>{event.preventDefault();done();};
    worker.onmessageerror=()=>done();
    try{worker.postMessage({profile,pixels},[profile.buffer,pixels.buffer]);}catch{done();}
  });
}
async function loadImage(bytes,filename,simulated=false,fallback=false) {
  if (!bytes.length || bytes.length>20*1048576) throw new Error('请选择 20 MB 以内的静态实验照片。');
  const format=inspectImageFormat(bytes);
  if(!format) throw new Error('只支持 JPEG、PNG、WebP。');
  if(format.animated) throw new Error('请选择静态图片，不支持动画。');
  const plan=fallback?{bytes,color:uncertain()}:planDecode(bytes,format);
  let url=URL.createObjectURL(new Blob([plan.bytes],{type:format.mime}));
  const image=new Image();
  image.src=url;
  try { await image.decode(); } catch { URL.revokeObjectURL(url);if(plan.profile)return loadImage(bytes,filename,simulated,true);throw new Error('无法解码照片，文件可能已损坏。'); }
  if (image.naturalWidth*image.naturalHeight>32000000) {URL.revokeObjectURL(url);throw new Error('照片超过 3200 万像素，请先缩小。');}
  const surface=document.createElement('canvas');surface.width=image.naturalWidth;surface.height=image.naturalHeight;
  try {
    const context=surface.getContext('2d',{willReadFrequently:true,colorSpace:'srgb'});
    context.drawImage(image,0,0);
    let {data:pixels}=context.getImageData(0,0,surface.width,surface.height);
    if(format.mime!=='image/jpeg'){
      // JPEG has no alpha channel. PNG and WebP may decode with transparent pixels.
      for(let position=3;position<pixels.length;position+=4){
        if(pixels[position]!==255)throw new Error('图片包含透明像素，请使用带完整背景的照片。');
      }
    }
    if(plan.profile){
      try {
        pixels=await convertProfile(plan.profile,pixels);
        context.putImageData(new ImageData(pixels,surface.width,surface.height),0,0);
        const png=await new Promise(resolve=>surface.toBlob(resolve,'image/png'));
        if(!png)throw new Error('转换预览失败');
        URL.revokeObjectURL(url);url=URL.createObjectURL(png);
        plan.color={status:'icc-converted',verified:true,working_space:'sRGB',engine:'lcms-wasm@1.0.5',intent:'perceptual',label:'ICC → sRGB · LittleCMS'};
      }catch{
        URL.revokeObjectURL(url);
        return loadImage(bytes,filename,simulated,true);
      }
    }
    const metadata={
      filename:filename.replaceAll('\\','/').split('/').at(-1).slice(0,160),
      width:surface.width,height:surface.height,sha256:await sha(bytes),
      has_icc_profile:format.hasIcc,color_interpretation:plan.color.label,color_management:plan.color,
      ...plan.color.status==='srgb-declared' ? {source_color_space:'sRGB'} : {}
    };
    return {image_id:crypto.randomUUID(),image_url:url,image:metadata,simulated,bytes,pixels};
  } catch(error) {
    URL.revokeObjectURL(url);
    throw error;
  } finally {
    surface.width=0;
  }
}

function imagePreview({image_id,image_url,image,simulated}) {
  return {image_id,image_url,image,simulated};
}

async function loadPhotoFile(file,simulated) {
  let buffer;
  try {buffer=await file.arrayBuffer();}
  catch {throw new Error('读取文件失败，请重试。');}
  return loadImage(new Uint8Array(buffer),file.name,simulated);
}

function replaceAsset(side,next) {
  const previous=side==='reference' ? referenceAsset : asset;
  if (previous && previous!==next) URL.revokeObjectURL(previous.image_url);
  if (side==='reference') referenceAsset=next;
  else asset=next;
  return next && imagePreview(next);
}

async function restoreImage(id,metadata,simulated,existing) {
  if (existing?.attachment_id===id && existing.image.sha256===metadata.sha256 && existing.simulated===simulated) return existing;
  const bytes=await getBytes(id);
  if (await sha(bytes)!==metadata.sha256) throw new Error('原图完整性校验失败，已停止复核。');
  const restored=await loadImage(bytes,metadata.filename,simulated);
  restored.attachment_id=id;
  return restored;
}

async function attachBase64(payload) {
  const entry=await request('/api/notebook/entry/'+payload.id);
  if (entry.revision!==payload.revision) throw new Error('记录已更新，请保留输入后刷新。');
  return (await uploadFile(entry,payload.filename,unbase64(payload.data))).entry;
}

const photoPixels=({image,pixels,simulated})=>({image,pixels,simulated});
let photoMeasurement=Promise.resolve();

async function restoreMeasurementPixels(source,returned) {
  if(source.pixels.byteLength)return;
  if(returned instanceof Uint8ClampedArray &&
    returned.byteLength===source.image.width*source.image.height*4){
    source.pixels=returned;
    return;
  }
  const restored=await loadImage(source.bytes,source.image.filename,source.simulated);
  URL.revokeObjectURL(restored.image_url);
  if(restored.image.color_management.status!==source.image.color_management.status)throw new Error('颜色转换状态已变化，请重新载入原图。');
  source.pixels=restored.pixels;
}

async function measureWithWorker(primary,reference,settings) {
  const sources=reference?[primary,reference]:[primary];
  for(const source of sources)await restoreMeasurementPixels(source);
  const input={...settings,primary:photoPixels(primary),reference:reference?photoPixels(reference):null};
  const response=await new Promise(resolve=>{
    let worker;
    const finish=value=>{worker?.terminate();resolve(value);};
    try {
      worker=new Worker('/photo-analysis-worker.js');
      worker.onmessage=({data})=>finish(data);
      worker.onmessageerror=()=>finish(null);
      worker.onerror=event=>{event.preventDefault();finish(null);};
      worker.postMessage({...input,returnPixels:true},sources.map(source=>source.pixels.buffer));
    } catch {
      finish(null);
    }
  });
  for(const [index,source] of sources.entries())await restoreMeasurementPixels(source,response?.pixels?.[index]);
  if(!response)return measurePhoto({...input,primary:photoPixels(primary),reference:reference?photoPixels(reference):null});
  if(response.error) throw new Error(response.error);
  return response.result;
}

function measureInBrowser(primary,reference,settings) {
  // Another analysis on these assets starts after the active Worker has returned their buffers.
  const measurement=photoMeasurement.then(()=>measureWithWorker(primary,reference,settings));
  photoMeasurement=measurement.then(()=>{},()=>{});
  return measurement;
}

async function cloudApi(path,payload,onProgress) {
  if(inLesson && ['/api/export','/api/import','/api/photo/reference','/api/notebook/photo','/api/restore'].includes(path))
    throw new Error('教学会话仅使用内置模拟图，不写入科研记录。');
  const session=photoSession;
  function receive(next,existing){
    if(session===photoSession)return next;
    if(next && next!==existing)URL.revokeObjectURL(next.image_url);
    throw new Error('工作模式已切换，请重新载入照片。');
  }
  if(path==='/api/demo') {
    const response=await fetch('/samples/simulated_tubes_5.png');
    if(!response.ok) throw new Error('模拟图片未载入。');
    const data=replaceAsset('primary',receive(await loadImage(new Uint8Array(await response.arrayBuffer()),'SIMULATED-tubes.png',true)));
    replaceAsset('reference',null);
    return {...data,rois:Array.from({length:5},(_,index)=>({id:'R'+(index+1),label:index?'样本 '+(index+1):'对照组',role:index?'sample':'control',x:225+index*247-34,y:410,w:68,h:180})),control_id:'R1'};
  }
  if(path==='/api/import') {
    const image=payload.file ? await loadPhotoFile(payload.file,payload.simulated) :
      await loadImage(unbase64(payload.data),payload.filename,payload.simulated);
    const preview=replaceAsset('primary',receive(image));
    return {...preview,keep_reference:Boolean(referenceAsset)};
  }
  if(path==='/api/photo/reference') {
    return replaceAsset('reference',receive(await loadPhotoFile(payload.file,payload.simulated)));
  }
  if(path==='/api/photo/clear-reference') return replaceAsset('reference',null);
  if(path==='/api/mark-simulated') {if(!asset)throw new Error('请先载入照片。');asset.simulated=true;return {simulated:true};}
  if(path==='/api/analyze') {
    if(!asset||payload.image_id!==asset.image_id)throw new Error('照片已变更，请重新载入。');
    const primary=asset,comparison=payload.comparison,reference=comparison?referenceAsset:null;
    if(comparison&&reference?.image_id!==comparison.reference_id)throw new Error('参考图已变更，请重新载入。');
    const measuredRois=payload.sample_setup===undefined ? payload.rois :
      photoSampleSelection(payload.sample_setup,payload.rois,payload.control_id,primary.image).measuredRois;
    const result=await measureInBrowser(primary,reference,{
      rois:measuredRois,controlId:payload.control_id,parameters:payload.parameters,anchors:comparison?.anchors});
    if(primary!==asset||comparison&&reference!==referenceAsset)throw new Error('照片已变更，请重新载入。');
    const data=await request('/api/assays');
    const assay=data.assays.find(item=>item.id===(payload.assay_id||'generic'));
    if(!assay?.photo_allowed)throw new Error('所选方法需要仪器读数，照片不能替代吸光度。');
    if(primary!==asset||comparison&&reference!==referenceAsset)throw new Error('照片已变更，请重新载入。');
    return {...result,assay};
  }
  if(path==='/api/notebook/attach') return attachBase64(payload);
  if(path==='/api/notebook/photo') {
    const entry=window.ColorLensNotebook.getEntry(),file=entry.attachments.find(item=>item.id===payload.attachment_id);
    if(!file)throw new Error('附件不属于当前实验。');
    const next=receive(await loadImage(await getBytes(file.id),file.filename,payload.simulated));
    next.attachment_id=file.id;
    replaceAsset('reference',null);
    return replaceAsset('primary',next);
  }
  if(path==='/api/export') {
    const primary=asset,reference=payload.comparison?referenceAsset:null;
    if(!primary||primary.image_id!==payload.image_id)throw new Error('照片已变更，请重新载入。');
    const owner=window.COLORLENS.user?.id,linkedEntry=payload.entry_id||null;
    const uploadDescription=payload.comparison ? '两张原图及对照图标注' : '原图及标注图';
    if(!await window.ColorLensConfirmAction('保存到私有账号','确认后，'+uploadDescription+'和分析结果将保存到你的私有账号。'))
      throw new Error('已取消上传，照片仍只在当前浏览器。');
    if(asset!==primary || (payload.comparison && referenceAsset!==reference) || window.COLORLENS.user?.id!==owner ||
      (window.ColorLensNotebook.analysisLink().entry_id||null)!==linkedEntry)throw new Error('照片或所关联的实验已变化，请重新保存。');
    const previous=primary.pendingPhotoSave;
    let pending=previous?.owner===owner&&previous?.linkedEntry===linkedEntry?previous:null;
    const intent=JSON.stringify({...payload,entry_revision:undefined});
    async function saveSnapshot(){
      onProgress?.('正在保存分析快照…');
      const data=pending.request;
      let saved;
      try {saved=await request('/api/analysis/photo',data);}
      catch(error){
        if(error.status>=400&&error.status<500&&error.status!==408)pending.request=null;
        throw error;
      }
      primary.attachment_id=data.original_attachment_id;
      if(reference)reference.attachment_id=data.reference_attachment_id;
      delete primary.pendingPhotoSave;
      return saved;
    }
    if(pending?.request&&pending.intent===intent)return saveSnapshot();
    onProgress?.('正在准备照片和标注图…');
    const result=await cloudApi('/api/analyze',payload);
    const {annotation:annotated,thumbnail}=await window.ColorLensAnnotatedImage();
    if(!annotated)throw new Error('标注图生成失败。');
    const entryId=linkedEntry||pending?.entryId;
    let entry=entryId ? await request('/api/notebook/entry/'+entryId) :
      await request('/api/notebook/create',{data:{title:payload.experiment.name,tags:result.simulated?['模拟数据']:[]}});
    if(linkedEntry&&entry.revision!==payload.entry_revision){
      const matchesUpload=pending?.uploadId&&entry.revision===pending.revision+1&&
        entry.attachments.some(item=>item.id===pending.uploadId);
      if(!pending||pending.sourceRevision!==payload.entry_revision||(entry.revision!==pending.revision&&!matchesUpload)){
        throw new Error('实验已在其他窗口更新。请核对最新实验，当前照片和测量结果仍在此页。');
      }
    }
    pending={owner,linkedEntry,entryId:entry.id,sourceRevision:payload.entry_revision,revision:entry.revision,intent};
    primary.pendingPhotoSave=pending;
    async function retain(filename,bytes,hash,label) {
      const existing=entry.attachments.find(item=>item.sha256===hash && /\.(jpe?g|png|webp)$/i.test(item.filename));
      if(existing) return existing.id;
      onProgress?.('正在上传'+label+'…',0,bytes.length);
      const uploaded=await uploadFile(entry,filename,bytes,(sent,total,id)=>{
        pending.uploadId=id;
        onProgress?.(sent===total?label+'已传输，正在校验…':'正在上传'+label+'…',sent,total);
      });
      entry=uploaded.entry;
      pending.revision=entry.revision;
      pending.uploadId=null;
      return uploaded.file.id;
    }
    const originalId=await retain(primary.image.filename,primary.bytes,primary.image.sha256,result.comparison?'对照原图':'原始照片');
    const referenceId=result.comparison
      ? await retain(reference.image.filename,reference.bytes,reference.image.sha256,'参考原图') : null;
    const annotatedBytes=new Uint8Array(await annotated.arrayBuffer());
    const annotatedId=await retain('annotated-'+Date.now()+'.png',annotatedBytes,await sha(annotatedBytes),'标注图');
    pending.request={...payload,entry_id:entry.id,entry_revision:entry.revision,save_id:crypto.randomUUID().replaceAll('-',''),result,
      ...thumbnail?.length<=12000 ? {thumbnail} : {},
      original_attachment_id:originalId,annotated_attachment_id:annotatedId,
      ...(referenceId ? {reference_attachment_id:referenceId} : {})};
    return saveSnapshot();
  }
  if(path==='/api/restore') {
    const record=await request(path,payload);
    receive(null);
    if(record.analysis_type==='instrument')return record;
    const comparison=record.result.comparison;
    const original=asset,previousReference=referenceAsset;
    const primary=receive(await restoreImage(record.original_attachment_id,record.result.image,comparison?.primary_simulated??record.result.simulated,original),original);
    let reference=null;
    try {
      if (comparison) reference=receive(await restoreImage(record.reference_attachment_id,comparison.reference_image,comparison.reference_simulated,previousReference),previousReference);
    } catch(error) {
      if (primary!==original) URL.revokeObjectURL(primary.image_url);
      throw error;
    }
    const data=replaceAsset('primary',primary);
    const referencePreview=replaceAsset('reference',reference);
    return {...data,...record.photo_input,experiment:record.experiment,mode:record.mode,
      ...(referencePreview ? {reference:referencePreview,anchors:comparison.anchors,registration_confirmed:true} : {})};
  }
  if(path==='/api/notebook/restore') {
    const owner=window.COLORLENS.user?.id;
    if(!await window.ColorLensConfirmAction('导入备份副本','确认后会上传 ZIP 中的实验文字、原件与来源历史，并在当前账号创建新副本。重复导入同一备份会产生多个副本。'))
      throw new Error('已取消导入。');
    if(window.COLORLENS.user?.id!==owner)throw new Error('当前账号已切换，请重新选择备份。');
    return importBackup(unbase64(payload.data),message=>{element('note-backup-status').textContent=message;});
  }
  return request(path,payload);
}

async function download(path,filename) {
  const status=message=>{element('note-backup-status').textContent=message;};
  if(path==='/api/notebook/backup') return downloadNotebook(null,filename,status);
  if(path.startsWith('/api/notebook/export/'))return downloadNotebook(path.split('/').at(-1),filename,status);
  throw new Error('未知导出类型。');
}
window.ColorLensConfirmAction=mountActionDialog();
// Inactive session owns its original bytes, decoded buffers and blob URLs. Never
// pass a research asset to replaceAsset() while the lesson is the active owner.
let parked = {asset:null,referenceAsset:null}, inLesson=false,photoSession=0;
function switchPhotoSession(lesson) {
  if (inLesson===lesson) return;
  photoSession++;
  const next=parked;
  parked={asset,referenceAsset};
  ({asset,referenceAsset}=next);
  inLesson=lesson;
}
window.ColorLensCloud={ready,api:cloudApi,download,notebookDataMatches,mountChartInspection,switchPhotoSession};

function dialog(id,title,html) {
  const node=document.createElement('dialog');node.id=id;node.className='cloud-dialog';
  node.innerHTML=`<div class="dialog-header"><h2>${title}</h2><button class="icon-button" type="button" aria-label="关闭"><span aria-hidden="true" class="optic-mark">×</span></button></div>${html}`;
  node.querySelector('.icon-button').onclick=()=>node.close();document.body.append(node);return node;
}
function updateCloudLabels() {
  document.querySelector('#analysis-view .page-heading h1').firstChild.textContent='实验分析工作台';
  document.querySelector('#analysis-view .page-heading p').textContent='照片颜色比较、仪器读数整理，以及 qPCR / RT-qPCR 表达量计算。';
  document.querySelector('.method-heading p').textContent='保留原有 18 个参考模板与通用比较，新增 qPCR / RT-qPCR 多方法分析';
  document.querySelector('.analysis-type small').textContent='Notebook + assay references + qPCR';
  document.querySelector('.workspace-label span').textContent='CLOUD';
  document.querySelector('.tiny-label').textContent='你的私有联网实验空间';
  document.querySelector('.mini-badge').textContent='V2.4 G2';
  document.querySelector('.privacy-label').textContent='账号私有 · 主动分享';
  document.querySelector('.sidebar-footer').firstChild.after(document.createTextNode('云端保存 · 浏览器计算'));
  document.querySelector('.sidebar-footer').childNodes.forEach(node=>{if(node.nodeType===Node.TEXT_NODE&&node.textContent.includes('本机离线处理'))node.textContent='';});
  document.querySelector('.notebook-footer span:last-child').textContent='云端私有保存 · AI 按次确认 · 非临床用途';
  document.querySelector('.page-footer span:last-child').textContent=window.COLORLENS.version+' · 非临床用途';
  document.querySelector('#notebook-guide-dialog .guide-warning').textContent='正式联网部署的笔记和附件保存在独立 Cloudflare 云端；V0.5 本机验收版保存在当前 Windows 用户的独立测试库。记录默认仅本人可见。AI 只发送预览并确认的文字、统计与单独授权的已选图片。不自动发送其他附件、持续视频或音频。不要上传受试者身份、临床病历或未获授权数据。历史、哈希和 AI 结果不是合规电子签名。重要资料请定期离线备份。';
  document.querySelectorAll('#note-backup-dialog .dialog-description').forEach((node,index)=>{node.textContent=[
    '联网版与旧本地版分开，旧 D 盘数据不会自动上传或改动。导出仅包含当前账号资料；ZIP 中可能有敏感实验信息，请妥善保存。',
    '支持镜析 V0.3 / V0.4 ZIP。导入为新副本：正文图片保留；原始时间线追加到讨论，历史、AI 与原分析保存在“导入来源”附件中，不伪装成新版本的原生历史。相同 ZIP 重复导入会生成副本；中断后请检查已导入记录。ZIP ≤128 MB、展开 ≤256 MB。',
    '试用限额：每人附件 50 MB、文字与历史 10 MB；全站附件 150 MB、文字与历史 40 MB。达到限制会拒绝新写入，不自动删除资料，不自动开通付费套餐。可导出后联系管理员扩容。'
  ][index]||'';});
  element('note-import-legacy').hidden=true;
  element('note-backup-import').textContent='导入镜析 ZIP 为新副本';
  document.querySelector('.note-events-panel .note-hint').textContent='服务器记录时间 · 北京时间显示';
  document.querySelector('#note-backup-dialog label').firstChild.textContent='当前私有云端空间';
  document.querySelector('#export-dialog .saved-path-label').firstChild.textContent='云端记录位置';
  document.querySelector('#records-dialog .dialog-description').textContent='点击“在线查看”直接阅读已保存结果，不下载 ZIP、不自动加载原图。需要复核或备份时再主动选择。';
}
function accepted(result) {
  if(window.COLORLENS.user?.id !== result.user.id){
    window.ColorLensTutor?.close();
    window.ColorLensAiWorkspace?.reset();
    window.ColorLensSnapshotLibrary?.clear();
    requestAnimationFrame(playBrandIntro);
  }
  window.COLORLENS.token=result.csrf;
  window.COLORLENS.user=result.user;window.ColorLensGlasses?.onAccount(result.user);
  resolveReady();
}
function outputAi(container,result) {
  container.replaceChildren();
  for(const [key,title] of Object.entries(reviewLabels(result))){
    const value=result[key];if(!value || Array.isArray(value)&&!value.length)continue;
    const section=document.createElement('details');
    section.open=['summary','evidence','hypotheses'].includes(key);
    const heading=document.createElement('summary');heading.textContent=title;section.append(heading);
    if(Array.isArray(value)){const list=document.createElement('ul');for(const item of value){const row=document.createElement('li');row.textContent=item;list.append(row);}section.append(list);}
    else{const paragraph=document.createElement('p');paragraph.textContent=value;section.append(paragraph);}
    container.append(section);
  }
}
function aiUi() {
  mountTutor(dialog,outputAi,()=>window.ColorLensLesson.readings());
  const button=document.createElement('button');button.id='note-ai';button.className='button primary';button.textContent='✧ DeepSeek AI 分析';document.querySelector('.note-toolbar').prepend(button);
  const view=dialog('ai-dialog','DeepSeek · 实验复盘助手',`<div class="cloud-warning">AI 不是仪器。照片不换算 OD / 浓度，技术重复不等于生物学重复，原因分析仅是待验证假设。AI 草稿单独保存，不自动写入原始笔记。</div><p class="cloud-status" id="ai-quota"></p><label>本次需要什么帮助<select id="ai-task"><option value="full">完整复盘：解释＋异常＋原因假设＋下一步＋报告草稿</option><option value="interpret">结果解释</option><option value="anomaly">异常检查</option><option value="failure">失败原因假设</option><option value="next">下一步建议</option><option value="report">实验报告草稿</option><option value="chat">针对已选 AI 回复追问</option></select></label><label>选择本次允许发送的文字字段</label><div id="ai-fields" class="cloud-checks">${Object.entries({title:'标题',body:'正文',purpose:'目的',materials:'材料试剂',procedure:'步骤',results:'结果',discussion:'讨论'}).map(([key,title])=>`<label><input type="checkbox" value="${key}" checked>${title}</label>`).join('')}</div><label>选择本实验的数值分析快照（最多 3 个）</label><div id="ai-analyses" class="cloud-checks"></div><label>问题或补充说明（可选）<textarea id="ai-question" rows="3" maxlength="2000" placeholder="例如：重复孔差异较大，先检查哪些环节？请不要输入个人身份信息。"></textarea></label><div class="cloud-actions"><button class="button secondary" id="ai-preview" data-optic="image">1. 预览本次发送内容</button></div><pre id="ai-preview-content" hidden></pre><label class="cloud-consent"><input type="checkbox" id="ai-consent">我确认上方所选文字与统计可发送给 DeepSeek，未包含敏感身份或未授权资料；本次不发送照片、其他附件、其他实验或密码。</label><div class="cloud-actions"><button class="button primary" id="ai-send" disabled data-optic="send">2. 确认发送并分析</button><button class="button secondary" id="ai-download" hidden data-optic="export">下载 AI 草稿与来源</button></div><p id="ai-status" class="cloud-status" role="status"></p><div id="ai-output" class="ai-output" hidden></div><h3>本实验的 AI 记录</h3><div id="ai-history"></div>`);
  const source=document.createElement('p');source.id='ai-source';source.className='cloud-status';view.querySelector('.dialog-header').after(source);
  const entryLink=document.createElement('a');
  entryLink.className='text-button ai-source-link';entryLink.textContent='打开原实验';entryLink.hidden=true;
  source.after(entryLink);
  const steps=document.createElement('ol');
  steps.className='ai-request-steps';steps.setAttribute('aria-label','分析进度');
  steps.innerHTML='<li>选择资料</li><li>预览授权</li><li>分析</li><li>保存草稿</li>';
  entryLink.after(steps);
  const inputs=document.createElement('details');
  inputs.className='ai-input-sources';inputs.hidden=true;
  inputs.innerHTML='<summary>本次分析来源</summary><ul></ul>';
  element('ai-output').before(inputs);
  const imageLabel=document.createElement('p');imageLabel.textContent='选择本实验允许发送给 DeepSeek 的图片（最多 3 张，单张 4 MB、合计 8 MB；默认不选）';
  const imageList=document.createElement('div');imageList.id='ai-images';imageList.className='cloud-checks';
  element('ai-question').closest('label').before(imageLabel,imageList);
  const imageConsent=document.createElement('label');imageConsent.className='cloud-consent';
  const imageCheckbox=document.createElement('input');imageCheckbox.type='checkbox';imageCheckbox.id='ai-image-consent';
  imageConsent.append(imageCheckbox,document.createTextNode('我单独同意把勾选的图片原文件发送给 DeepSeek，已检查隐私和实验资料授权；未选择图片时不需要勾选。'));
  element('ai-consent').closest('label').before(imageConsent);
  for(const node of element('ai-consent').parentElement.childNodes)if(node.nodeType===Node.TEXT_NODE)node.textContent='我确认本次预览的文字与统计可以发送给 DeepSeek；只发送本次选择的内容，不发送其他实验或密码。图片需要另行勾选授权。';
  const pending=new Set(),previewContent=element('ai-preview-content'),previewButton=element('ai-preview');
  const status=element('ai-status'),output=element('ai-output'),history=element('ai-history');
  const centralEmpty=element('ai-workbench-empty');
  let openSequence=0,historySequence=0,mode=null,currentEntry=null,previewSequence=0,previewing=false;
  let aiPrepared=null,aiParent=null,lastAi=null,preparedContext=null,supportsImages=true;
  let sendRestriction='尚未确认服务状态';
  const loadingForEntry=()=>pending.has(currentEntry?.id);
  const setStep=phase=>{
    view.dataset.aiPhase=phase;
    const current=['selection','preview','running','saved'].indexOf(phase);
    [...steps.children].forEach((step,index)=>{
      if(index===current)step.setAttribute('aria-current','step');else step.removeAttribute('aria-current');
    });
  };
  const invalidate=()=>{
    previewSequence++;
    previewing=false;
    aiPrepared=null;preparedContext=null;
    element('ai-consent').checked=false;imageCheckbox.checked=false;element('ai-send').disabled=true;
    previewContent.hidden=true;previewContent.textContent='';
    imageConsent.hidden=true;element('ai-consent').parentElement.hidden=true;
    if(!loadingForEntry()){previewButton.disabled=false;setStep('selection');}
  };
  for(const id of ['ai-task','ai-fields','ai-analyses','ai-images','ai-question'])element(id).addEventListener('input',invalidate);
  const updateConsent=()=>{
    const restricted=Boolean(sendRestriction);
    element('ai-consent').disabled=imageCheckbox.disabled=restricted;
    element('ai-send').disabled=restricted||!aiPrepared||!element('ai-consent').checked||Boolean(aiPrepared.image_ids.length&&!imageCheckbox.checked)||loadingForEntry();
  };
  element('ai-consent').onchange=updateConsent;imageCheckbox.onchange=updateConsent;
  function selected(entry){return {id:entry.id,revision:entry.revision,task:element('ai-task').value,fields:[...element('ai-fields').querySelectorAll('input:checked')].map(input=>input.value),analysis_ids:[...element('ai-analyses').querySelectorAll('input:checked')].map(input=>input.value),image_ids:[...imageList.querySelectorAll('input:checked')].map(input=>input.value),question:element('ai-question').value,parent_id:element('ai-task').value==='chat'?aiParent:null};}
  function renderSources(run){
    const rows=[`实验记录版本 ${run.revision}`,`请求摘要 ${run.input_hash}`];
    const sources=run.sources;
    if(sources){
      const names={title:'标题',body:'正文',purpose:'目的',materials:'材料试剂',procedure:'步骤',results:'结果',discussion:'讨论'};
      if(sources.fields.length)rows.push('实验字段 · '+sources.fields.map(key=>names[key]||key).join('、'));
      rows.push(...sources.analyses.map(id=>'数值快照 · '+id));
      rows.push(...sources.images.map(filename=>'图片 · '+filename));
    }
    inputs.querySelector('ul').replaceChildren(...rows.map(value=>{
      const item=document.createElement('li');item.textContent=value;return item;
    }));
    inputs.hidden=false;
  }
  async function historyAi(entry){
    const ticket=++historySequence,result=await request('/api/ai/list',{id:entry.id});
    if(currentEntry!==entry||ticket!==historySequence)return;
    history.replaceChildren();
    for(const run of result.items){const row=document.createElement('article');row.className='ai-run';const title=document.createElement('strong');title.textContent=run.status==='complete'?'AI 草稿':run.status==='failed'?'调用失败':'请求处理中 / 中断（请勿立即重复付费请求）';const meta=document.createElement('small');meta.textContent=`${run.model} · 原记录版本 ${run.revision} · ${run.created_at} · 输入 ${run.input_hash.slice(0,12)}`;row.append(title,meta);
      if(run.result){
        const stored=JSON.parse(run.result);
        meta.textContent+=' · '+usageLabel(stored);
        if(stored.structured_report)title.textContent='实验报告 · AI 草稿';
        if(stored.partial)title.textContent='AI 草稿 · 仅展示部分内容';
      }
      if(run.status==='complete'){
        const show=document.createElement('button');show.className='text-button';show.textContent='查看并追问';
        show.onclick=()=>{
          if(loadingForEntry())return;
          displayRun({...run,entry_id:entry.id,result:JSON.parse(run.result)});
          element('ai-task').value='chat';element('ai-task').dispatchEvent(new Event('change'));invalidate();
          status.textContent='已选上一条 AI 回复作为追问上下文。请预览下一次发送内容。';
        };
        row.append(show);
      }else if(run.status==='failed'){
        const error=document.createElement('p');try{error.textContent=JSON.parse(run.result).error;}catch{error.textContent='调用失败，原记录未修改。';}row.append(error);
      }
      history.append(row);
    }
  }
  function displayRun(run,context){
    lastAi=context?{...run,sources:{
      fields:Object.keys(context.record),
      analyses:context.analyses.map(item=>item.id),
      images:(context.images||[]).map(item=>item.filename)
    }}:run;
    aiParent=run.id;
    outputAi(output,run.result);renderSources(lastAi);
    output.hidden=false;element('ai-download').hidden=false;
    reviewTools(output,lastAi,()=>{
      if(loadingForEntry())return;
      invalidate();aiParent=null;
      const task=element('ai-task');task.value=run.result.structured_report?'report':run.task==='chat'?'interpret':run.task;
      task.dispatchEvent(new Event('change'));
      for(const box of element('ai-fields').querySelectorAll('input'))box.checked=lastAi.sources.fields.includes(box.value);
      for(const box of element('ai-analyses').querySelectorAll('input'))box.checked=lastAi.sources.analyses.includes(box.value);
      for(const box of imageList.querySelectorAll('input'))box.checked=false;
      element('ai-question').value='';
      status.textContent='按当前记录版本重新生成。请复核字段、快照，按需重新选择图片和问题，再预览授权。';
      (view.querySelector('.liquid-task-choice [role=combobox]')||task).focus();
    },status);
  }
  function renderImages(entry){
    imageList.replaceChildren();
    if(!supportsImages){
      imageLabel.hidden=true;
      imageList.textContent='当前模型支持文字和数值分析。图片分析需由管理员配置视觉模型。';
      return;
    }
    imageLabel.hidden=false;
    for(const item of entry.attachments.filter(file=>/\.(jpe?g|png|webp)$/i.test(file.filename))){
      const label=document.createElement('label'),checkbox=document.createElement('input');
      checkbox.type='checkbox';checkbox.value=item.id;
      label.append(checkbox,document.createTextNode(item.filename+' · '+(item.size/1048576).toFixed(2)+' MB'));
      imageList.append(label);
    }
    if(!imageList.childElementCount)imageList.textContent='这条实验暂无图片附件。';
  }
  async function quota(entry){
    sendRestriction='尚未确认服务状态';
    updateConsent();
    const result=await request('/api/ai/status',{});
    if(currentEntry!==entry)return;
    sendRestriction=!result.configured?'尚未配置密钥':result.user_used>=result.user_limit||result.global_used>=result.global_limit?'今日额度已用完':'';
    updateConsent();
    element('ai-quota').textContent=`${result.model} · 当前账号今日 ${result.user_used}/${result.user_limit} 次 · 全站 ${result.global_used}/${result.global_limit} 次（UTC 日期）${sendRestriction?' · '+sendRestriction+'，仅可预览':''}`;
    const available=result.supports_images!==false;
    if(supportsImages!==available){
      if(!available&&imageList.querySelector('input:checked'))invalidate();
      supportsImages=available;
      renderImages(entry);
    }
  }
  function close(expectedMode){
    if(expectedMode && mode!==expectedMode)return;
    openSequence++;
    if(view.open)view.close();
    mode=null;currentEntry=null;aiParent=null;lastAi=null;
    invalidate();
    centralEmpty.hidden=false;
    output.replaceChildren();history.replaceChildren();inputs.querySelector('ul').replaceChildren();
    imageList.replaceChildren();element('ai-analyses').replaceChildren();
    source.textContent='';status.textContent='';element('ai-question').value='';
  }
  const waiting='正在请求 DeepSeek，回复完成后将保存为草稿。';
  async function open(inlineId,snapshotId,initialTask='full'){
    close();
    const ticket=openSequence;
    mode=inlineId?'inline':'modal';
    try{
      await window.ColorLensNotebook.flush();
      if(ticket!==openSequence)return;
      const entry=inlineId ? await request('/api/notebook/entry/'+inlineId) : window.ColorLensNotebook.getEntry();
      if(ticket!==openSequence)return;
      if(!entry||entry.deleted)throw new Error('请选择一条可以查看的实验。');
      if(snapshotId&&!entry.analyses.some(item=>item.record_id===snapshotId))throw new Error('此快照无法在当前实验中查看。');
      currentEntry=entry;
      view.dataset.inline=String(Boolean(inlineId));
      entryLink.href='#entry/'+entry.id;entryLink.hidden=!inlineId;
      const host=element('ai-workbench');
      if(inlineId){host.append(view);centralEmpty.hidden=true;}else document.body.append(view);
      inputs.hidden=true;
      source.textContent='当前实验：'+entry.data.title+' · 版本 '+entry.revision;
      output.hidden=true;element('ai-download').hidden=true;element('ai-task').value=snapshotId?'interpret':initialTask;element('ai-task').dispatchEvent(new Event('change'));
      status.textContent=loadingForEntry()?waiting:'正在读取服务状态和草稿历史…';
      setStep(loadingForEntry()?'running':'selection');
      element('ai-quota').textContent='';previewButton.disabled=true;
      for(const field of element('ai-fields').querySelectorAll('input'))field.checked=!snapshotId||field.value==='title';
      for(const item of entry.analyses){
        const label=document.createElement('label'),checkbox=document.createElement('input');
        checkbox.type='checkbox';checkbox.value=item.record_id;checkbox.checked=item.record_id===snapshotId;
        label.append(checkbox,document.createTextNode(item.record_id.slice(0,12)+' · '+item.created_at.slice(0,10)));
        element('ai-analyses').append(label);
      }
      supportsImages=true;
      renderImages(entry);
      if(inlineId)view.show();else view.showModal();
      const initialMessage=status.textContent;
      const results=await Promise.allSettled([quota(entry),historyAi(entry)]);
      if(ticket!==openSequence||status.textContent!==initialMessage||loadingForEntry())return;
      const failure=results.find(result=>result.status==='rejected');
      status.textContent=failure?'服务或历史读取失败：'+failure.reason.message+'。可关闭后重试。':sendRestriction?'仅可预览，未发送资料。':'选择内容后先预览，再授权发送。';
    }catch(error){if(ticket===openSequence)throw error;}
    finally{if(ticket===openSequence)previewButton.disabled=loadingForEntry()||previewing;}
  }
  button.onclick=()=>safe(()=>open());
  element('ai-preview').onclick=async()=>{
    if(previewing||loadingForEntry()||!currentEntry)return;
    invalidate();
    const ticket=previewSequence,active=currentEntry;
    previewing=true;previewButton.disabled=true;
    status.textContent='正在整理本次发送的资料…';
    try{
      await window.ColorLensNotebook.flush();
      if(ticket!==previewSequence)return;
      const entry=await request('/api/notebook/entry/'+active.id);
      if(ticket!==previewSequence)return;
      const payload=selected(entry),prepared=await request('/api/ai/preview',payload);
      if(ticket!==previewSequence)return;
      aiPrepared={...payload,preview_hash:prepared.preview_hash};preparedContext=prepared.context;
      previewContent.textContent=JSON.stringify(prepared.context,null,2);
      previewContent.hidden=false;
      imageConsent.hidden=!!sendRestriction||!aiPrepared.image_ids.length;element('ai-consent').parentElement.hidden=!!sendRestriction;
      updateConsent();
      setStep('preview');
      element('ai-status').textContent=sendRestriction?`仅预览 · ${sendRestriction}，未发送资料。`:'已整理本次发送的上下文，请核对并勾选授权。';
    }catch(error){if(ticket===previewSequence)element('ai-status').textContent=error.message;}
    finally{if(ticket===previewSequence){previewing=false;element('ai-preview').disabled=false;}}
  };
  element('ai-send').onclick=async()=>{
    if(!currentEntry||sendRestriction||element('ai-send').disabled||!aiPrepared||loadingForEntry())return;
    const id=currentEntry.id,account=window.COLORLENS.user?.id,context=preparedContext;
    const payload={...aiPrepared,consent:true,image_consent:imageCheckbox.checked};
    const stillSelected=()=>currentEntry?.id===id && window.COLORLENS.user?.id===account;
    pending.add(id);invalidate();previewButton.disabled=true;setStep('running');status.textContent=waiting;
    try{
      const run=await request('/api/ai/run',payload);
      if(stillSelected()){
        displayRun(run,context);setStep('saved');
        status.textContent=`${run.result.partial?'已保存可复核的片段':'AI 草稿已独立保存'} · ${run.model} · 原记录版本 ${run.revision}。请人工核对。`;
      }
    }catch(error){if(stillSelected()){setStep('selection');status.textContent=error.message;}}
    finally{
      pending.delete(id);
      if(stillSelected()){
        previewButton.disabled=false;
        await Promise.allSettled([quota(currentEntry),historyAi(currentEntry),mode==='inline'&&window.ColorLensAiWorkspace.refreshService()]);
      }
    }
  };
  view.addEventListener('cancel',event=>{event.preventDefault();close();});
  view.querySelector('.icon-button').onclick=()=>{
    const wasInline=mode==='inline';close();
    if(wasInline)element('ai-entry-open').focus();
  };
  element('ai-download').onclick=()=>{if(lastAi)saveBlob(new Blob([JSON.stringify({notice:'AI 草稿，非原始实验结论；请人工核对。',...lastAi},null,2)],{type:'text/plain;charset=utf-8'}),'ColorLens-AI-'+lastAi.id+'.txt');};
  view.querySelector('.dialog-header h2').id='ai-dialog-title';
  view.setAttribute('aria-labelledby','ai-dialog-title');
  return {openInline:open,close};
}
function shareUi() {
  const button=document.createElement('button');button.id='note-share';button.className='button secondary';button.textContent='只读分享';document.getElementById('note-tool-list').append(button);
  const view=dialog('share-dialog','主动分享 · 可撤销快照',`<p class="cloud-warning">链接持有者可以查看本次笔记与全部原始附件。链接可能被转发，撤销也不能收回已经下载的副本。不含 AI 草稿、修改历史或其他实验；创建后不随正文更新。确认有权分享后再继续。</p><label>有效时间<select id="share-days"><option value="1">1 天</option><option value="7" selected>7 天</option><option value="30">30 天</option></select></label><label class="cloud-consent"><input type="checkbox" id="share-consent">我有权分享此记录及其全部附件，已检查敏感信息。</label><button class="button primary" id="share-create">生成只读链接</button><pre id="share-output" hidden></pre><div id="share-list"></div><p id="share-status" role="status"></p>`);
  async function list(){const entry=window.ColorLensNotebook.getEntry(),result=await request('/api/shares/list',{id:entry.id});const target=element('share-list');target.replaceChildren();for(const item of result.items){const row=document.createElement('div');row.className='cloud-share-row';const text=document.createElement('span');text.textContent=item.id.slice(0,8)+' · '+(item.revoked?'已撤销':item.expires*1000<Date.now()?'已过期':'有效至 '+new Date(item.expires*1000).toLocaleString());row.append(text);if(!item.revoked&&item.expires*1000>Date.now()){const revoke=document.createElement('button');revoke.className='text-button danger';revoke.textContent='撤销';revoke.onclick=()=>safe(async()=>{await request('/api/shares/revoke',{id:entry.id,share_id:item.id});await list();});row.append(revoke);}target.append(row);}}
  button.onclick=()=>safe(async()=>{await window.ColorLensNotebook.flush();element('share-consent').checked=false;element('share-output').hidden=true;await list();view.showModal();});
  element('share-create').onclick=()=>safe(async()=>{if(!element('share-consent').checked)throw new Error('请先确认分享权限与附件内容。');const entry=window.ColorLensNotebook.getEntry(),result=await request('/api/shares/create',{id:entry.id,revision:entry.revision,days:Number(element('share-days').value)});element('share-output').textContent=location.origin+'/share#'+result.token;element('share-output').hidden=false;await list();});
}

document.addEventListener('DOMContentLoaded',()=>{
  document.querySelector('.topbar-right').prepend(motionButton());
  mountMotionSettings();
  updateCloudLabels();
  window.ColorLensCloud.loadStorage=mountWorkspacePages();
  window.ColorLensSnapshotLibrary=mountSnapshotLibrary();
  const snapshots=mountAnalysisView();window.ColorLensCloud.openRecord=snapshots.open;window.ColorLensCloud.closeRecord=snapshots.clear;
  window.ColorLensQpcr=mountQpcr();
  window.ColorLensElisa=mountElisa();
  window.ColorLensTemplates=mountTemplates();
  window.ColorLensTeams=mountTeams();
  window.ColorLensSamples=mountSamples();
  window.ColorLensInventory=mountInventory();
  window.ColorLensEquipment=mountEquipment();
  window.ColorLensCollaboration=mountCollaboration();
  mountInteroperability();
  window.ColorLensAiWorkspace=mountAiWorkspace();
  window.ColorLensGlasses=mountGlasses();
  window.ColorLensAiWorkspace.connect(aiUi());shareUi();mountAccounts(accepted);
  const footer=document.querySelector('.page-footer');
  footer.parentElement.append(footer);
  document.addEventListener('click',event=>{const link=event.target.closest('a[href^="/api/download/"]');if(!link||event.ctrlKey||event.metaKey)return;event.preventDefault();safe(async()=>{notify('正在校验并打包分析快照…');await downloadAnalysis(link.getAttribute('href').split('/').at(-1));notify('ZIP 已交给浏览器下载。');});});
});
