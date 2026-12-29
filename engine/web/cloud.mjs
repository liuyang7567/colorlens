import {previewValues} from './value-import.mjs';
import {request,uploadFile,getBytes,saveBlob,sha,unbase64} from './transport.mjs';
import {mountActionDialog} from './action-dialog.mjs';
import {downloadAnalysis,downloadNotebook,importBackup} from './archives.mjs';
import {measurePhoto} from '../src/photo-compute.mjs';
import {containsRegionPoint,insetRegion,maxRegionVertices,traceRegion,validRegion} from '../src/roi-geometry.mjs';
import {inspectImageFormat} from '../src/image-format.mjs';
import {planDecode,uncertain} from '../src/color-profile.mjs';
import {fitPhotoRegistration,projectPhotoRegion,transformPoint} from '../src/photo-comparison.mjs';
import {photoSampleSelection} from '../src/photo-samples.mjs';
import {parseCsv} from '../src/instrument-input.mjs';
import {motionButton,mountMotionSettings} from './motion.mjs';
import {mountAnalysisView} from './analysis-view.mjs';
import {mountSnapshotLibrary} from './snapshot-library.mjs';
import {mountWorkspacePages} from './pages.mjs';
import {mountQpcr} from './qpcr.mjs';
import {mountTemplates} from './templates.mjs';
import {mountElisa} from './elisa.mjs';
import {mountChartInspection} from './chart-inspection.mjs';
import {mountSamples} from './samples.mjs';
import {mountInventory} from './inventory.mjs';
import {mountEquipment} from './equipment.mjs';
import {mountInteroperability} from './interoperability.mjs';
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
import {notebookDataMatches} from '../src/notebook.mjs';

import {mountDesktop} from './desktop.mjs';
window.COLORLENS={runtime:'desktop',version:'2.5.0'};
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
    if(!await window.ColorLensConfirmAction('保存到本机实验库','确认后，'+uploadDescription+'和分析结果将保存在此 Windows 用户的实验库中。'))
      throw new Error('已取消保存，照片仍在当前工作台。');
    function checkOwner(){
      const link=window.ColorLensNotebook.analysisLink();
      if(session!==photoSession || asset!==primary || (payload.comparison && referenceAsset!==reference) ||
        window.COLORLENS.user?.id!==owner || (link.entry_id||null)!==linkedEntry ||
        (linkedEntry && link.entry_revision!==payload.entry_revision))
        throw new Error('照片或所关联的实验已变化，请重新保存。');
    }
    checkOwner();
    const previous=primary.pendingPhotoSave;
    const experimentKey=JSON.stringify([payload.experiment.name,payload.experiment.date]);
    let pending=previous&&previous.owner===owner&&previous.linkedEntry===linkedEntry&&
      (linkedEntry||previous.experimentKey===experimentKey)?previous:null;
    const intent=JSON.stringify({...payload,entry_revision:undefined});
    async function saveSnapshot(){
      checkOwner();
      onProgress?.('正在保存分析快照…');
      const data=pending.request;
      let saved;
      try {saved=await request('/api/analysis/photo',data);}
      catch(error){
        if(error.status>=400&&error.status<500&&error.status!==408)pending.request=null;
        throw error;
      }
      checkOwner();
      primary.attachment_id=data.original_attachment_id;
      if(reference)reference.attachment_id=data.reference_attachment_id;
      delete primary.pendingPhotoSave;
      return saved;
    }
    if(pending?.request&&pending.intent===intent)return saveSnapshot();
    onProgress?.('正在准备照片和标注图…');
    const result=await cloudApi('/api/analyze',payload);
    checkOwner();
    const {annotation:annotated,thumbnail}=await window.ColorLensAnnotatedImage();
    if(!annotated)throw new Error('标注图生成失败。');
    checkOwner();
    const entryId=linkedEntry||pending?.entryId;
    let entry=entryId ? await request('/api/notebook/entry/'+entryId) :
      await request('/api/notebook/create',{data:{title:payload.experiment.name,date:payload.experiment.date,tags:result.simulated?['模拟数据']:[]}});
    if((entryId&&entry.id!==entryId)||entry.deleted||entry.data.status!=='draft')
      throw new Error('实验已变化或无法编辑。请核对原实验。');
    if(entryId&&entry.revision!==(linkedEntry?payload.entry_revision:pending.revision)){
      const matchesUpload=pending?.uploadId&&entry.revision===pending.revision+1&&
        entry.attachments.some(item=>item.id===pending.uploadId&&item.entry_id===entry.id&&item.sha256===pending.uploadHash);
      if(!pending||pending.sourceRevision!==payload.entry_revision||(entry.revision!==pending.revision&&!matchesUpload)){
        throw new Error('实验已在其他窗口更新。请核对最新实验，当前照片和测量结果仍在此页。');
      }
    }
    pending={owner,linkedEntry,experimentKey,entryId:entry.id,sourceRevision:payload.entry_revision,revision:entry.revision,intent};
    primary.pendingPhotoSave=pending;
    async function retain(filename,bytes,hash,label) {
      checkOwner();
      const existing=entry.attachments.find(item=>item.entry_id===entry.id && item.sha256===hash && /\.(jpe?g|png|webp)$/i.test(item.filename));
      if(existing) return existing.id;
      onProgress?.('正在写入'+label+'…',0,bytes.length);
      const uploaded=await uploadFile(entry,filename,bytes,(sent,total,id)=>{
        checkOwner();
        pending.uploadId=id;
        pending.uploadHash=hash;
        onProgress?.(sent===total?label+'已写入，正在校验…':'正在写入'+label+'…',sent,total);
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
    pending.request={...payload,experiment:{...payload.experiment,date:payload.experiment.date||entry.data.date},
      entry_id:entry.id,entry_revision:entry.revision,save_id:crypto.randomUUID().replaceAll('-',''),result,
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
    if(!await window.ColorLensConfirmAction('导入备份副本','确认后会读取 ZIP 中的实验文字、原件与来源历史，并在本机工作区创建新副本。重复导入同一备份会产生多个副本。'))
      throw new Error('已取消导入。');
    if(window.COLORLENS.user?.id!==owner)throw new Error('本机工作区已切换，请重新选择备份。');
    return importBackup(unbase64(payload.data),message=>{element('note-backup-status').textContent=message;});
  }
  if(path==='/api/instrument/export'&&payload.entry_id){
    const ref=window.ColorLensReadingHistory?.reference(payload);
    if(ref)payload={...payload,reading_review_id:ref};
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
// A review is identified by its upload ticket. Equal pixels and even an equal
// output table can have different skipped cells, corrections or source geometry.
async function verifyReading(entryId,file,review,csv){
  const detail=await request('/api/flow/readings?entry='+entryId+'&file='+file.id);
  if(detail.file_sha256!==file.sha256||detail.table_sha256!==await sha(csv)||
    !['method','column','assay','simulated','hand','width','height','rotation','rows','cols']
      .every(key=>detail[key]===review[key]))return false;
  return detail.points?.length===review.points.length&&review.points.every(({x,y},i)=>
    detail.points[i]?.x===x&&detail.points[i]?.y===y)&&
    detail.items?.length===review.items.length&&review.items.every((item,i)=>{
      const saved=detail.items[i];
      return saved&&['well','skip','reviewed'].every(key=>saved[key]===item[key])&&
        ['flag','candidate','previous','sample'].every(key=>saved[key]===(item[key]??''))&&
        saved.value===(item.skip?'':item.value)&&saved.row===(item.skip?null:item.row);
    });
}

// Keep an uncertain finish only for this open File/Blob. If the first readback
// also fails, a second confirmation must reconcile the ticket before re-uploading.
const pendingReadings=new WeakMap();
async function keepReading(entry,file,review,csv){
  const session=photoSession,owner=window.COLORLENS.user?.id;
  function checkOwner(){
    const link=window.ColorLensNotebook.analysisLink();
    if(inLesson||session!==photoSession||window.COLORLENS.user?.id!==owner||
       link.entry_id!==entry.id||link.entry_revision!==entry.revision)
      throw new Error('工作区或实验已切换，未填表。请回原实验核对保存状态。');
  }
  checkOwner();
  const bytes=new Uint8Array(await file.arrayBuffer());
  const name=(file.name||'SIMULATED-reading.png');
  const record={...review,entry_id:entry.id,table_sha256:await sha(csv)};
  async function reconcile(id){
    checkOwner();
    const saved=await request('/api/notebook/entry/'+entry.id);
    checkOwner();
    const attachment=saved.attachments.find(item=>item.id===id&&item.entry_id===entry.id);
    if(saved.id===entry.id&&!saved.deleted&&saved.data.status==='draft'){
      if(!attachment&&saved.revision===entry.revision){
        pendingReadings.delete(file);
        return null;
      }
      if(attachment&&saved.revision===entry.revision+1&&attachment.sha256===await sha(bytes)){
        checkOwner();
        const matches=await verifyReading(entry.id,attachment,review,csv);
        checkOwner();
        if(matches){
          pendingReadings.delete(file);
          return {entry:saved,file:attachment};
        }
      }
    }
    throw new Error('原图、实验版本或核对记录不一致，未填表。请回到原实验核对。');
  }
  let uploadId,finishing=false;
  checkOwner();
  const prior=pendingReadings.get(file);
  if(prior&&prior.owner===owner&&prior.session===session&&prior.entry===entry){
    const saved=await reconcile(prior.id);
    if(saved)return saved;
  }
  let saved;
  try {
    saved=await uploadFile(entry,name,bytes,(sent,total,id)=>{
      checkOwner();
      uploadId=id;
      finishing=sent===total;
    },record);
  } catch(error) {
    if(!finishing||!uploadId||(error.status>=400&&error.status<500&&error.status!==408))throw error;
    pendingReadings.set(file,{owner,session,entry,id:uploadId});
    const recovered=await reconcile(uploadId);
    if(!recovered)throw error;
    return recovered;
  }
  checkOwner();
  return saved;
}
window.ColorLensCloud={keepReading,verifyReading,previewValues,ready,api:cloudApi,download,notebookDataMatches,mountChartInspection,switchPhotoSession};

document.addEventListener('DOMContentLoaded',()=>{
  document.querySelector('.topbar-right').prepend(motionButton());
  mountMotionSettings();
  mountDesktop();
  window.ColorLensCloud.loadStorage=mountWorkspacePages();
  window.ColorLensSnapshotLibrary=mountSnapshotLibrary();
  const snapshots=mountAnalysisView();window.ColorLensCloud.openRecord=snapshots.open;window.ColorLensCloud.closeRecord=snapshots.clear;
  window.ColorLensQpcr=mountQpcr();
  window.ColorLensElisa=mountElisa();
  window.ColorLensTemplates=mountTemplates();
  window.ColorLensSamples=mountSamples();
  window.ColorLensInventory=mountInventory();
  window.ColorLensEquipment=mountEquipment();
  mountInteroperability();
  request('/api/workspace').then(({user})=>{window.COLORLENS.user=user;resolveReady();}).catch(()=>{
    const notice=document.createElement('p');notice.className='cloud-warning';notice.setAttribute('role','alert');
    notice.textContent='本机工作区暂时无法读取。请退出后重新启动镜析，保留原实验库与备份。';
    document.querySelector('main').prepend(notice);
  });
  const footer=document.querySelector('.page-footer');
  footer.parentElement.append(footer);
  document.addEventListener('click',event=>{const link=event.target.closest('a[href^="/api/download/"]');if(!link||event.ctrlKey||event.metaKey)return;event.preventDefault();safe(async()=>{notify('正在校验并打包分析快照…');await downloadAnalysis(link.getAttribute('href').split('/').at(-1));notify('已请求保存 ZIP。');});});
});
