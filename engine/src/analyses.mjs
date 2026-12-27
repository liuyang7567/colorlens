import {readingReference} from './reading-reviews.mjs';
import referenceAssays from './assays.json' with {type:'json'};
import {check,text,uid,now,sha,query,first,rows,json,unbase64} from './common.mjs';
import {validRegion} from './roi-geometry.mjs';
import {inspectImageFormat} from './image-format.mjs';
import {fitPhotoRegistration,projectPhotoRegion} from './photo-comparison.mjs';
import {deltaE} from './photo.mjs';
import {photoSampleSelection} from './photo-samples.mjs';
import {detail,editable,save,create,fileRow} from './notebook.mjs';
import {instrumentDemo} from './instrument.mjs';
import {analyzeInstrument,prepareElisa,prepareQpcr} from './instrument-input.mjs';
import {analyzeQpcr,qpcrAssay,qpcrDemo} from './qpcr.mjs';
import {analyzeElisa,elisaDemo} from './elisa.mjs';
const assays=[...referenceAssays,qpcrAssay];
const calculate=payload=>payload.assay_id==='qpcr'?analyzeQpcr(prepareQpcr(payload)):payload.quantification==='elisa'?analyzeElisa(prepareElisa(payload),assays):analyzeInstrument(payload,assays);
export {assays};

function validatePhotoRow(row) {
  check(row && ['ok','caution','invalid'].includes(row.status) &&
    Array.isArray(row.warnings) && row.warnings.length<=10,'照片质量标记无效。');
  for (const key of ['rgb','hsv','lab']) {
    check(row[key]===null || Array.isArray(row[key]) && row[key].length===3 &&
      row[key].every(Number.isFinite),'照片颜色数据无效。');
  }
  check(row.delta_e===null || Number.isFinite(row.delta_e)&&row.delta_e>=0,'色差数据无效。');
}

function validatePhotoComparison(result) {
  const comparison=result.comparison;
  check(comparison?.method==='affine-4-anchor' && typeof comparison.primary_simulated==='boolean' &&
    typeof comparison.reference_simulated==='boolean' &&
    result.simulated===(comparison.primary_simulated || comparison.reference_simulated),'双图来源标识无效。');
  const fit=fitPhotoRegistration(comparison.anchors,result.image,comparison.reference_image);
  check(fit.valid,fit.reason);
  const {reference_rois,reference_sample_rois,reference_rows,pairs}=comparison;
  const inset=result.parameters?.inset;
  check(Number.isFinite(inset) && inset>=0 && inset<=.3,'双图内缩参数无效。');
  check([reference_rois,reference_sample_rois,reference_rows,pairs].every(items=>Array.isArray(items)&&items.length===result.rois.length),
    '双图选区和结果数量不匹配。');
  const sameOutline=(expected,actual)=>expected && actual &&
    ['id','shape','x','y','w','h'].every(key=>expected[key]===actual[key]) &&
    JSON.stringify(expected.points)===JSON.stringify(actual.points);
  for (const [index,roi] of result.rois.entries()) {
    const mapped=projectPhotoRegion(roi,fit.forward,comparison.reference_image);
    const sampling=projectPhotoRegion(roi,fit.forward,comparison.reference_image,inset);
    const stored=reference_rois[index], referenceRow=reference_rows[index], primaryRow=result.results[index], pair=pairs[index];
    validatePhotoRow(referenceRow);
    check(sameOutline(mapped,stored) && sameOutline(sampling,reference_sample_rois[index]) &&
      primaryRow.id===roi.id && referenceRow.id===roi.id && pair?.id===roi.id,'双图选区与配准映射不匹配。');
    const expected=primaryRow.lab && referenceRow.lab ? Number(deltaE(primaryRow.lab,referenceRow.lab).toFixed(4)) : null;
    check(pair.delta_e===expected && (expected===null || Number.isFinite(expected)),'双图色差与提供的 Lab 值不匹配。');
  }
  return {...comparison,primary_error:fit.primaryError,reference_error:fit.referenceError};
}

export async function analysisRecord(env,user,id) {
  const record=await first(env,'SELECT entry_id,data,sha256 FROM analyses WHERE id=? AND owner=?',id,user.id);
  check(record,'分析快照不存在或无权访问。',404);
  check(await sha(record.data)===record.sha256,'分析快照校验失败。',409);
  return {...JSON.parse(record.data),entry_id:record.entry_id};
}
function snapshotThumbnail(encoded) {
  if(typeof encoded!=='string'||encoded.length>12000||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))return null;
  try {
    const bytes=unbase64(encoded),format=inspectImageFormat(bytes);
    if(format?.mime!=='image/png'||format.animated||format.hasIcc||bytes.length<33)return null;
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const width=view.getUint32(16),height=view.getUint32(20);
    if(view.getUint32(8)!==13||view.getUint32(12)!==0x49484452||!width||!height||width>128||height>128)return null;
    return bytes;
  } catch {return null;}
}
export async function analysisRoute(env,user,path,payload) {
  if (path==='/api/assays') return json({assays,catalog_version:'2026.10.19'});
  if (path==='/api/records') {
    const records=await rows(env,`SELECT a.id,a.created_at,a.entry_id,a.data,e.doc AS entry_doc
      FROM analyses a LEFT JOIN entries e ON e.id=a.entry_id AND e.owner=a.owner
      WHERE a.owner=? ORDER BY a.created_at DESC,a.id DESC LIMIT 100`,user.id);
    return json(records.map(({id,created_at,entry_id,data,entry_doc})=>{
      try {
        const record=JSON.parse(data),{result}=record;
        const colors=(result.results||[]).map(item=>item.rgb)
          .filter(rgb=>Array.isArray(rgb)&&rgb.length===3&&rgb.every(value=>Number.isFinite(value)&&value>=0&&value<=255))
          .slice(0,8);
        const entry=entry_doc?JSON.parse(entry_doc):null;
        return {id,created_at,entry_id,entry_title:entry?.data?.title??null,name:record.experiment.name,valid:true,
          simulated:result.simulated,roi_count:result.rows?.length||result.results?.length||0,
          analysis_type:record.analysis_type,measurement:result.measurement||null,comparison:Boolean(result.comparison),
          source_name:result.image?.filename??record.instrument_input?.filename??null,
          thumbnail:Boolean(record.thumbnail),colors};
      } catch {return {id,created_at,entry_id,valid:false};}
    }));
  }
  if(path.startsWith('/api/analysis/thumbnail/')){
    const record=await analysisRecord(env,user,path.split('/').at(-1));
    const bytes=snapshotThumbnail(record.thumbnail);
    check(bytes,'此快照没有图片缩略图。',404);
    return new Response(bytes,{headers:{'Content-Type':'image/png'}});
  }
  if (path.startsWith('/api/notebook/analysis/')) {
    const record=await analysisRecord(env,user,path.split('/').at(-1));
    return json({analysis_type:record.analysis_type,assay_name:record.result.assay.name,simulated:record.result.simulated,algorithm:record.result.algorithm});
  }
  if (path==='/api/restore') return json(await analysisRecord(env,user,payload.id));
  if (path==='/api/instrument/demo') return json(payload.assay_id==='qpcr'?qpcrDemo(payload.input_type):payload.quantification==='elisa'?elisaDemo(payload.assay_id):instrumentDemo(assays.find(item=>item.id===payload.assay_id)));
  if (path==='/api/instrument/analyze') return json(calculate(payload));
  check(['/api/instrument/export','/api/analysis/photo'].includes(path),'接口不存在。',404);
  const computedResult=path==='/api/instrument/export'?calculate(payload):null;
  if(computedResult&&(payload.assay_id==='qpcr'||payload.quantification==='elisa'))check(new TextEncoder().encode(JSON.stringify({result:computedResult,input:payload})).length<440000,'定量输入与结果快照过大，请分批分析后保存。');
  const saveId=path==='/api/analysis/photo'?payload.save_id:undefined;
  if(saveId!==undefined)check(typeof saveId==='string'&&/^[a-f0-9]{32}$/.test(saveId)&&payload.entry_id,'快照保存编号无效。');
  if(payload.reading_review_id)check(typeof payload.reading_review_id==='string'&&/^[a-f0-9]{32}$/.test(payload.reading_review_id)&&payload.entry_id,'请指定读数和实验来源。',409);
  let entry=payload.entry_id?await detail(env,user,payload.entry_id):await create(env,user,{title:payload.experiment?.name||'仪器分析',date:payload.experiment?.date,tags:payload.simulated?['模拟数据']:[]});
  const requestHash=saveId?await sha(JSON.stringify(payload)):null;
  const acknowledge=(id,simulated)=>json({id,entry_id:entry.id,path:'本机实验库 / '+entry.id,download_url:'/api/download/'+id,simulated});
  if(saveId&&await first(env,'SELECT id FROM analyses WHERE id=? AND owner=?',saveId,user.id)){
    const saved=await analysisRecord(env,user,saveId);
    check(!entry.deleted&&saved.entry_id===entry.id&&saved.request_hash===requestHash,'快照保存编号已用于其他请求。',409);
    return acknowledge(saved.id,saved.result.simulated);
  }
  const previous=payload.entry_id?payload.entry_revision:entry.revision;
  editable(entry,previous);
  check(entry.analyses.length<100,'每条实验最多 100 个分析快照。');
  const experiment={};
  for (const [key,value] of Object.entries(payload.experiment||{})) experiment[text(key,40,'实验字段')]=text(value,4000,'实验信息');
  experiment.name ||= entry.data.title;
  let result,input,original=null,annotated=null,reference=null;
  if (path==='/api/instrument/export') {
    result=computedResult;
    input={};
    const fields=payload.assay_id==='qpcr'?['csv','assay_id','method','input_type','target_gene','reference_gene','control_group','calibration','replicate_kind','target_efficiency','reference_efficiency','standards_csv','quantity_unit','assumptions_confirmed','simulated','filename']:['csv','assay_id','wavelength','reference_wavelength','unit','subtract_blank','simulated','filename'];
    for (const key of fields) input[key]=payload[key]??null;
    if(result.measurement==='elisa')for(const key of ['quantification','model','curve_direction','assumptions_confirmed'])input[key]=payload[key];
    if(result.measurement==='qpcr'){
      if(result.input_type==='multi_ct')input.reference_genes_csv=payload.reference_genes_csv;
      for(const key of ['method','input_type','reference_gene','control_group','calibration','replicate_kind','target_efficiency','reference_efficiency','quantity_unit','simulated'])input[key]=result[key];
      if(result.method!=='standard')input.standards_csv=null;
    }
  } else {
    original=await fileRow(env,user,payload.original_attachment_id);
    check(original.entry_id===entry.id && /\.(jpe?g|png|webp)$/i.test(original.filename),'分析原图必须是本条实验的图片附件。');
    const assay=assays.find(item=>item.id===payload.assay_id);
    check(assay?.photo_allowed,'此方法需要仪器读数，照片不能替代吸光度。');
    result=payload.result;
    check(result && result.algorithm==='browser-srgb-lab-de00-1' && typeof result.simulated==='boolean','照片结果格式无效。');
    check(Array.isArray(result.results)&&result.results.length>0&&result.results.length<=32 && Array.isArray(result.rois) && result.rois.length===result.results.length,'照片区域结果无效。');
    check(result.image?.sha256===original.sha256,'分析原图与附件校验值不一致。');
    if (result.comparison || result.rois.some(roi => roi?.shape !== undefined)) {
      const {width,height}=result.image;
      check(Number.isSafeInteger(width)&&Number.isSafeInteger(height)&&width>0&&height>0&&width*height<=32000000 &&
        result.rois.every(roi => validRegion(roi,width,height)),'照片选区轮廓与坐标无效。');
    }
    for (const row of result.results) validatePhotoRow(row);
    if (result.comparison || payload.reference_attachment_id) {
      const comparison=validatePhotoComparison(result);
      reference=await fileRow(env,user,payload.reference_attachment_id);
      check(reference.entry_id===entry.id && /\.(jpe?g|png|webp)$/i.test(reference.filename) &&
        comparison.reference_image.sha256===reference.sha256,'参考原图必须属于当前实验，且通过哈希校验。');
      result={...result,comparison};
    }
    if (payload.annotated_attachment_id) { annotated=await fileRow(env,user,payload.annotated_attachment_id);check(annotated.entry_id===entry.id,'标注图不属于本实验。'); }
    result={...result,assay,provenance:'Windows 客户端本机计算并校验快照哈希。测量真实性需另行核对。'};
    input={assay_id:assay.id,rois:result.rois,control_id:result.control_id,parameters:result.parameters,simulated:result.comparison?.primary_simulated??result.simulated};
    if (payload.sample_setup!==undefined) {
      const {samples,measuredRois}=photoSampleSelection(payload.sample_setup,payload.rois,result.control_id,result.image);
      check(measuredRois.length===result.rois.length && measuredRois.every((roi,index)=>
        JSON.stringify(roi)===JSON.stringify(result.rois[index]) && result.results[index].id===roi.id),
        '快照中的测量区域与样本设置不一致。');
      input={...input,rois:payload.rois,sample_setup:samples};
    }
  }
  const id=saveId||uid();
  const record={id,analysis_type:result.analysis_type,result,instrument_input:result.analysis_type==='instrument'?input:undefined,photo_input:result.analysis_type==='photo'?input:undefined,original_attachment_id:original?.id||null,annotated_attachment_id:annotated?.id||null,...reference ? {reference_attachment_id:reference.id} : {},experiment,mode:payload.mode==='research'?'research':'teaching',created_at:now()};
  if(payload.reading_review_id){
    check(record.analysis_type==='instrument'&&payload.entry_id===entry.id,'请从原实验核对读数来源。',409);
    record.reading_review_id=await readingReference(env,user,entry.id,payload.reading_review_id,input,result);
  }
  if(requestHash)record.request_hash=requestHash;
  if(annotated&&snapshotThumbnail(payload.thumbnail)){
    record.thumbnail=payload.thumbnail;
    if(new TextEncoder().encode(JSON.stringify(record)).length>450000)delete record.thumbnail;
  }
  const serialized=JSON.stringify(record);
  check(new TextEncoder().encode(serialized).length<=450000,'分析快照过大，请分批整理仪器数据。');
  entry.analyses.push({entry_id:entry.id,record_id:id,created_at:record.created_at});
  if (result.simulated && !entry.data.tags.includes('模拟数据')) entry.data.tags.push('模拟数据');
  await save(env,user,entry,'保存分析快照',previous,[query(env,'INSERT INTO analyses VALUES(?,?,?,?,?,?)',id,user.id,entry.id,serialized,await sha(serialized),record.created_at)]);
  return acknowledge(id,result.simulated);
}
