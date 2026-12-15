import {check,text,sha} from './common.mjs';

export const reportSections=['实验目的','实验方法','实验结果','数据分析','结果解读','讨论','局限性','后续建议'];
export const analysisRules=`照片比较请解释样本差异、顺序变化和关系。没有明确时间序列时不推断时间趋势。
依据 quality、ICC 和逐区域 warnings，分别列出客观检测、待验证假设和未提供信息。高亮或饱和不等于过曝，离散不等于光照不均。
任一快照的 qualitative_only 为 true 或前次回复含 quality_notice 时，整份回复只做定性解释并提出复测条件。所有段落仅用文字和 R、S 编号引用证据，不用序号和阿拉伯数字，不复述数值、百分比、倍数、显著性或快照长编号。模拟数据必须标记 SIMULATED / 教学模拟数据。
定性时用字段名和本次存在的 R、S 编号引用依据，来源编号由系统标注。不要写长编号、编号片段、阈值、像素数或质量读数。仅描述是否触发警告。没有时间序列不能推断平台或反应进程。
若任务为实验报告草稿或完整实验复盘，JSON 还必须有 report_sections 对象，按以下八个键各写一段纯文本：${reportSections.join('、')}。每段最多 1200 字。没有依据写“未提供”，report_draft 置空。
其他任务省略 report_sections 并将 report_draft 留空。
教学助手只能使用当前提供的选区，禁止假定存在灰卡或校准控件。按当前步骤解释原理、界面操作、RGB / Lab / HSV / ΔE₀₀ 和常见误差。先给当前一步的反馈，再给一项可执行练习。`;

function profile(image){
  const meta=image?.color_management;
  return {status:meta?.status||'legacy-unverified',working_space:'sRGB',has_icc:!!image?.has_icc_profile,
    verified:meta?.verified===true&&['icc-converted','srgb-declared'].includes(meta.status),description:meta?.label||'旧快照，颜色转换未经核实'};
}

export function regionQuality(rows,params){
  return rows.map(({id,status,pixels,clipped,dark,spread,sharpness,warnings})=>({
    id,status,pixels,clipped,dark,spread,sharpness,warnings,
    below_threshold:Number.isFinite(pixels)&&Number.isFinite(params.min_pixels)?pixels<params.min_pixels:null,
    channel_warning:Number.isFinite(clipped)&&Number.isFinite(params.clip_warning)?clipped>=params.clip_warning:null
  }));
}

export function photoEvidence(record){
  const {result:r}=record;
  const profiles=[profile(r.image)];
  if(r.comparison)profiles.push(profile(r.comparison.reference_image));
  const byId=new Map(r.results.map(row=>[row.id,row]));
  const setup=record.photo_input?.sample_setup||r.results.map((row,i)=>({id:'S'+(i+1),name:row.label,roi_ids:[row.id],included:true}));
  const samples=setup.map(({id,name,group,roi_ids,included})=>({id,name,group:group||null,included,roi_ids,roi_count:roi_ids.length,
    valid_pixels:roi_ids.reduce((sum,key)=>sum+(byId.get(key)?.pixels||0),0)}));
  const params=r.parameters||{};
  const quality=regionQuality(r.results,params);
  const suspect=q=>q.status!=='ok'||q.warnings?.length>0||!Number.isSafeInteger(q.pixels)||q.pixels<=0||
    !Number.isFinite(q.clipped)||q.clipped<0||q.clipped>1||q.pixels<params.min_pixels||q.clipped>=params.clip_warning;
  const reference=r.comparison?.reference_rows;
  const qualitative_only=profiles.some(p=>!p.verified)||!Number.isSafeInteger(params.min_pixels)||params.min_pixels<=0||
    !Number.isFinite(params.clip_warning)||params.clip_warning<0||params.clip_warning>1||!quality.length||quality.some(suspect)||
    Boolean(r.comparison&&(reference?.length!==quality.length||reference.some(suspect)));
  return {samples,control_id:r.control_id,roi_count:r.results.length,quality,icc:profiles,qualitative_only,
    ...(qualitative_only?{restriction:'仅定性解读；不作定量结论，需核对色彩管理或质量提示。'}:{})};
}

export function usageReceipt(usage){
  if(!usage)return null;
  const fields=['prompt_tokens','completion_tokens','total_tokens','prompt_cache_hit_tokens','prompt_cache_miss_tokens'];
  if(!fields.slice(0,3).every(k=>Number.isSafeInteger(usage[k])&&usage[k]>=0))return null;
  if(usage.prompt_tokens+usage.completion_tokens!==usage.total_tokens)return null;
  return Object.fromEntries(fields.filter(k=>Number.isSafeInteger(usage[k])&&usage[k]>=0).map(k=>[k,usage[k]]));
}

export async function lessonPreview(payload){
  const {lesson}=payload;
  check(lesson?.simulated===true&&payload.task==='teaching'&&/^lesson-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(payload.id)&&
    Number.isSafeInteger(payload.revision)&&payload.revision>=1&&!payload.parent_id&&!payload.image_ids?.length&&!payload.analysis_ids?.length,'教学上下文无效。');
  check(Number.isInteger(lesson.step)&&lesson.step>=1&&lesson.step<=5&&Array.isArray(lesson.rows)&&lesson.rows.length<=32,'教学步骤或选区无效。');
  const ids=new Set();
  const readings=lesson.rows.map(row=>{
    const triple=(a,max,min=[0,0,0])=>a===null?row.status==='invalid':Array.isArray(a)&&a.length===3&&a.every((n,i)=>Number.isFinite(n)&&n>=min[i]&&n<=max[i]);
    check(typeof row?.id==='string'&&/^R\d{1,6}$/.test(row.id)&&!ids.has(row.id)&&triple(row.rgb,[255,255,255])&&triple(row.lab,[101,128,128],[0,-128,-128])&&
      triple(row.hsv,[360,100,100])&&Number.isInteger(row.pixels)&&row.pixels>=0&&row.pixels<=32000000&&
      (row.delta_e===null||Number.isFinite(row.delta_e)&&row.delta_e>=0&&row.delta_e<=300)&&['ok','caution','invalid'].includes(row.status),'教学读数无效。');
    ids.add(row.id);
    const {id,rgb,lab,hsv,pixels,delta_e,status}=row;
    return {id,rgb,lab,hsv,pixels,delta_e,status};
  });
  check(!ids.size||ids.has(lesson.control_id),'教学对照不在当前结果中。');
  const context={task:'教学助手',revision:payload.revision,record:{title:'SIMULATED / 教学模拟数据'},question:text(payload.question||'',500,'问题'),
    step:lesson.step,analyses:[{id:payload.id,simulated:true,qualitative_only:true,icc:'内置模拟图 · 假定 sRGB',
      control_id:ids.size?lesson.control_id:null,results:readings}],notices:['只作操作教学，不用于真实实验结论。']};
  return {context,revision:payload.revision,preview_hash:await sha(JSON.stringify(context))};
}

const lists=['evidence','issues','hypotheses','next_steps','missing_info'];
const blocked='读数质量尚待复核，系统已拦截可能含定量判断的草稿。';
const simulatedMark='SIMULATED / 教学模拟数据';

// Resolve citations against a single selected snapshot. Never infer a sample from its position.
function citationNormalizer(analysis){
  const labels=new Map();
  for(const {id,name} of analysis?.samples||[]){
    if(!/^S\d{1,6}$/.test(id))continue;
    const label=/^样本\s*(\d{1,6})$/.exec(name)?.[1];
    if(label)labels.set(label,labels.has(label)?null:id);
  }
  return text=>text.replace(/快照\s*(lesson-[a-f0-9-]{36}|[a-f0-9]{32})(?![a-z0-9_-])/gi,
    (source,id)=>id===analysis?.id?'当前快照':source)
    .replace(/样本\s*(\d{1,6})(?=\s*(?:$|与|和|至|到|的|最|较|更|为|在|有|无|依次|之间|接近|[、，。；：）]))/g,(source,label)=>labels.get(label)||source);
}

function qualitativeCheck(analyses){
  const ids=new Set(analyses.flatMap(a=>[...(a.results||[]),...(a.samples||[])].map(row=>row.id)));
  return text=>{
    const plain=text.normalize('NFKC').replace(/ΔE00(?!\d)|\b[RS]\d{1,6}\b/g,
      id=>id==='ΔE00'||ids.has(id)?'':id);
    return !/[\p{N}%]|[百分千]分之|[一二三四五六七八九十百千万两]+(?:倍|毫克)|(?:具有|达到|存在|证明|表明|呈现)统计学显著|差异(?:有|具有)统计学意义|[零〇一二三四五六七八九十百千万两]+点[零〇一二三四五六七八九]+/u.test(plain);
  };
}

// If the provider mixed numbers into an anomaly summary, show only checks the app actually ran.
function localQuality(analysis){
  const {quality,icc,comparison,control_id,results}=analysis;
  if(comparison||!quality?.length||quality.length!==results?.length||!icc?.length)return '';
  const detail=['ColorLens 本地质检（模型摘要已拦截）'];
  if(results.some(r=>r.id===control_id))detail.push(`对照区域为 ${control_id}。`);
  if(quality.every(q=>q.status==='ok'&&q.below_threshold===false&&q.channel_warning===false&&q.warnings?.length===0)){
    detail.push('各选区均未触发像素不足或通道裁切警告。');
  }else detail.push('请逐区核对质量标记及缺失的检测项。');
  if(icc[0].status==='srgb-assumed')detail.push('图像按 sRGB 假定，未验证 ICC。');
  else if(!icc[0].verified)detail.push('颜色配置尚未核实。');
  return detail.join('\n');
}

export function enforcePhotoLimits(result,context,task){
  const {analyses,previous_ai}=context;
  const simulated=context.simulated||analyses.some(a=>a.simulated)||previous_ai?.simulated;
  if(analyses.some(a=>a.qualitative_only)||previous_ai?.quality_notice){
    const selected=analyses.length===1?analyses[0]:null;
    const normalize=citationNormalizer(selected),safe=qualitativeCheck(analyses);
    const excerpt=selected?.qualitative_only&&!previous_ai&&!result.report_draft&&
      ['interpret','teaching','anomaly'].includes(task)&&(selected.analysis_type==='photo'||task==='teaching');
    let omitted=0;
    result.summary=normalize(result.summary);
    result.report_draft=normalize(result.report_draft);
    for(const key of lists){
      const items=result[key].map(normalize);
      if(!excerpt){result[key]=items;continue;}
      // Drop whole items. Never remove a number from a sentence or fabricate replacement evidence.
      result[key]=items.filter(item=>{
        if(!safe(item))return false;
        if(task==='teaching'&&key==='next_steps'&&/(?:选择|选取|新增|添加|框选|改用).{0,16}(?:灰卡|色卡)/.test(item))return false;
        // A simulated still has no time axis, even when a pair of colours is close.
        if(selected.simulated&&key==='hypotheses'&&/(?:进入|趋于|达到|处于|形成|出现|接近)(?:了|反应|显色)?平台/.test(item))return false;
        return true;
      });
      omitted+=items.length-result[key].length;
    }
    if(excerpt&&task==='anomaly'&&!safe(result.summary)){
      result.summary=localQuality(selected);
      result.summary_source='local_quality';
      omitted++;
    }
    if(omitted){
      check(result.summary.trim()&&result.evidence.some(x=>x.trim())&&result.next_steps.some(x=>x.trim()),blocked,502);
      result.partial=true;
    }
    check([result.summary,result.report_draft,...lists.flatMap(k=>result[k])].every(safe),blocked,502);
    result.quality_notice='仅供定性复核 · 不作为定量结论。'+(result.partial?' 仅展示部分内容。含读数或无法核实的条目已隐藏，请核对原快照。':'');
  }
  if(simulated){
    result.simulated=true;
    if(!result.summary.startsWith(simulatedMark))result.summary=simulatedMark+'\n'+result.summary;
    if(result.report_draft&&!result.report_draft.startsWith(simulatedMark))result.report_draft=simulatedMark+'\n'+result.report_draft;
  }
}
