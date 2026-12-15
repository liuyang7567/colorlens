import {check} from './common.mjs';
import {analyzePixels,deltaE} from './photo.mjs';
import {insetRegion,validRegion} from './roi-geometry.mjs';

export function transformPoint([a,b,c,d,e,f],[x,y]) {
  return [a*x+c*y+e,b*x+d*y+f];
}

function fitAffine(from,to) {
  const [origin,first,second]=from;
  const dx=first[0]-origin[0],dy=first[1]-origin[1];
  const sx=second[0]-origin[0],sy=second[1]-origin[1];
  const denominator=dx*sy-dy*sx;
  const [target,targetFirst,targetSecond]=to;
  const columnX=targetFirst.map((coordinate,index)=>coordinate-target[index]);
  const columnY=targetSecond.map((coordinate,index)=>coordinate-target[index]);
  const [a,b]=columnX.map((coordinate,index)=>(coordinate*sy-columnY[index]*dy)/denominator);
  const [c,d]=columnY.map((coordinate,index)=>(coordinate*dx-columnX[index]*sx)/denominator);
  return [a,b,c,d,target[0]-a*origin[0]-c*origin[1],target[1]-b*origin[0]-d*origin[1]];
}

function knownImage(image) {
  return image && Number.isSafeInteger(image.width) && Number.isSafeInteger(image.height) &&
    image.width>0 && image.height>0 && image.width*image.height<=32000000;
}

function validAnchors(points,image) {
  if (!points.every(point=>Array.isArray(point) && point.length===2 && point.every(Number.isSafeInteger) &&
      point[0]>=0 && point[0]<image.width && point[1]>=0 && point[1]<image.height)) return false;
  const normalized=points.map(([x,y])=>[x/image.width,y/image.height]);
  const [origin,first,second]=normalized;
  const area=(first[0]-origin[0])*(second[1]-origin[1])-(first[1]-origin[1])*(second[0]-origin[0]);
  return Math.abs(area)>=.02 && normalized.every(([x,y],index)=>
    normalized.slice(index+1).every(([otherX,otherY])=>Math.hypot(x-otherX,y-otherY)>=.035));
}

export function fitPhotoRegistration(anchors,primaryImage,referenceImage) {
  const pending={valid:false,reason:'在两张图上标出 4 对对应点。'};
  if (!knownImage(primaryImage) || !knownImage(referenceImage) || !Array.isArray(anchors) || anchors.length!==4) return pending;
  const primary=anchors.map(pair=>pair?.primary), reference=anchors.map(pair=>pair?.reference);
  if (!validAnchors(primary,primaryImage) || !validAnchors(reference,referenceImage)) {
    return {valid:false,reason:'对应点太集中或前三点接近共线。请选分布更广的点。'};
  }
  const forward=fitAffine(primary,reference), reverse=fitAffine(reference,primary);
  const [rx,ry]=transformPoint(forward,primary[3]);
  const [px,py]=transformPoint(reverse,reference[3]);
  const referenceError=Math.hypot(rx-reference[3][0],ry-reference[3][1]);
  const primaryError=Math.hypot(px-primary[3][0],py-primary[3][1]);
  const limit=image=>Math.max(3,Math.min(10,Math.hypot(image.width,image.height)*.01));
  const valid=referenceError<=limit(referenceImage) && primaryError<=limit(primaryImage);
  return {valid,forward,reverse,primaryError,referenceError,
    reason:valid ? '配准校验通过' : '第 4 对点的校验误差偏大。请重新标记对应点。'};
}

function outlinePoints(roi) {
  if (roi.shape==='circle') {
    return Array.from({length:64},(_,index)=>{
      const angle=index*Math.PI/32;
      return [roi.w/2*(1+Math.cos(angle)),roi.h/2*(1+Math.sin(angle))];
    });
  }
  if (roi.shape==='polygon' || roi.shape==='freehand') return roi.points;
  return [[0,0],[roi.w,0],[roi.w,roi.h],[0,roi.h]];
}

export function projectPhotoRegion(roi,forward,referenceImage,inset=0) {
  const frame=insetRegion(roi,inset);
  const outline=outlinePoints(roi).map(([x,y])=>transformPoint(forward,[
    frame.x+x*frame.w/roi.w,frame.y+y*frame.h/roi.h
  ]));
  if (outline.some(([x,y])=>x < -1e-6 || y < -1e-6 || x > referenceImage.width+1e-6 || y > referenceImage.height+1e-6)) return null;
  const points=outline.map(([x,y])=>[Math.round(x),Math.round(y)]);
  const xs=points.map(point=>point[0]),ys=points.map(point=>point[1]);
  const x=Math.min(...xs),y=Math.min(...ys);
  const mapped={...roi,shape:'polygon',x,y,w:Math.max(...xs)-x,h:Math.max(...ys)-y,points:points.map(([px,py])=>[px-x,py-y])};
  return validRegion(mapped,referenceImage.width,referenceImage.height) ? mapped : null;
}

export function comparePhotoRegions(result,reference,anchors) {
  const registration=fitPhotoRegistration(anchors,result.image,reference.image);
  check(registration.valid,registration.reason);
  const mapped=result.rois.map(roi=>{
    const region=projectPhotoRegion(roi,registration.forward,reference.image);
    check(region,`「${roi.label||roi.id}」在参考图中的映射超出图像或区域过小，请调整选区。`);
    return region;
  });
  const samplingOutlines=result.rois.map(roi=>{
    const outline=projectPhotoRegion(roi,registration.forward,reference.image,result.parameters.inset);
    check(outline,`「${roi.label||roi.id}」在参考图的有效采样轮廓过小，请扩大区域或调整内缩。`);
    return outline;
  });
  const sampled=analyzePixels(reference.image.width,reference.image.height,reference.pixels,
    mapped,result.control_id,result.parameters,reference.simulated,reference.image,samplingOutlines);
  const pairs=result.results.map((row,index)=>{
    const against=sampled.results[index];
    return {id:row.id,delta_e:row.lab && against.lab ? Number(deltaE(row.lab,against.lab).toFixed(4)) : null};
  });
  return {
    ...result,
    simulated:result.simulated || reference.simulated,
    disclaimer:'结果描述两张原图中对应区域的相对颜色差异。拍摄条件、白平衡和配准误差会影响读数。吸光度、浓度和酶活性须通过相应仪器测量。非临床用途。',
    comparison:{
      method:'affine-4-anchor',
      primary_simulated:result.simulated,reference_simulated:reference.simulated,
      reference_image:reference.image,anchors,
      primary_error:registration.primaryError,reference_error:registration.referenceError,
      reference_rois:mapped,reference_sample_rois:samplingOutlines,reference_rows:sampled.results,pairs
    }
  };
}
