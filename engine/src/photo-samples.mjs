import {check,text} from './common.mjs';
import {validRegion} from './roi-geometry.mjs';

export function photoSampleSelection(setup,rois,controlId,image) {
  check(Number.isSafeInteger(image?.width) && Number.isSafeInteger(image?.height) &&
    image.width>0 && image.height>0 && image.width*image.height<=32000000,'原图尺寸无效。');
  check(Array.isArray(rois) && rois.length>0 && rois.length<=32,'请保留 1–32 个测量区域。');
  const allowed=new Set();
  for (const roi of rois) {
    check(typeof roi?.id==='string' && roi.id.length>0 && roi.id.length<=64 && !allowed.has(roi.id) &&
      validRegion(roi,image?.width,image?.height),'选区编号或原图坐标无效。');
    allowed.add(roi.id);
  }
  check(Array.isArray(setup) && setup.length>0 && setup.length<=32,'请保留 1–32 个样本。');
  const sampleIds=new Set(), assigned=new Set(), measured=new Set();
  const samples=setup.map(sample=>{
    check(/^S[1-9]\d{0,5}$/.test(sample?.id) && !sampleIds.has(sample.id) &&
      typeof sample.name==='string' && typeof sample.notes==='string' &&
      typeof sample.included==='boolean' && Array.isArray(sample.roi_ids) && sample.roi_ids.length<=32,'样本编号或资料无效。');
    sampleIds.add(sample.id);
    const name=text(sample.name.trim(),80,'样本名称',true);
    const notes=text(sample.notes.trim(),500,'样本备注');
    for (const id of sample.roi_ids) {
      check(allowed.has(id) && !assigned.has(id),'选区必须关联到一个现存样本。');
      assigned.add(id);
      if (sample.included) measured.add(id);
    }
    const group=sample.group==null?'':text(sample.group,48,'样本分组').trim();
    return {id:sample.id,name,notes,...group?{group}:{},included:sample.included,roi_ids:[...sample.roi_ids]};
  });
  check(assigned.size===rois.length,'请为每个选区指定所属样本。');
  check(measured.size>0,'至少启用一个带选区的样本后才能分析。');
  check(measured.has(controlId),'请在参与测量的样本中设定对照区域。');
  return {samples,measuredRois:rois.filter(roi=>measured.has(roi.id))};
}
