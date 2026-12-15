import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzePixels,deltaE,rgbLab} from '../src/photo.mjs';
import {comparePhotoRegions,fitPhotoRegistration,projectPhotoRegion,transformPoint} from '../src/photo-comparison.mjs';

const primaryImage={width:100,height:100};
const referenceImage={width:160,height:180};
const positions=[[10,10],[70,10],[10,70],[70,70]];
const anchors=positions.map(([x,y])=>({primary:[x,y],reference:[2*y+10,x+20]}));

test('affine registration handles different sizes, rotation, reflection and translation',()=>{
  const fit=fitPhotoRegistration(anchors,primaryImage,referenceImage);
  assert.equal(fit.valid,true);
  assert.equal(fit.referenceError,0);
  assert.deepEqual(transformPoint(fit.forward,[30,40]),[90,50]);
  assert.deepEqual(transformPoint(fit.reverse,[90,50]),[30,40]);
  const roi={id:'R1',x:15,y:20,w:16,h:12};
  assert.deepEqual(projectPhotoRegion(roi,fit.forward,referenceImage),{
    id:'R1',shape:'polygon',x:50,y:35,w:24,h:16,points:[[0,0],[0,16],[24,16],[24,0]]
  });
  assert.equal(projectPhotoRegion({...roi,y:90},fit.forward,referenceImage),null);
});

test('registration requires four distinct, well-distributed anchors and an accurate check point',()=>{
  assert.equal(fitPhotoRegistration(anchors.slice(0,3),primaryImage,referenceImage).valid,false);
  const bad=[...anchors.slice(0,3),{...anchors[3],reference:[120,120]}];
  assert.equal(fitPhotoRegistration(bad,primaryImage,referenceImage).valid,false);
  assert.equal(fitPhotoRegistration([anchors[0],anchors[1],anchors[1],anchors[3]],primaryImage,referenceImage).valid,false);
});

test('cross-image differences use a mapped native-pixel ROI on each original image',()=>{
  const region={id:'R1',label:'SIMULATED · paired ROI',x:15,y:20,w:16,h:12};
  const primary=new Uint8ClampedArray(primaryImage.width*primaryImage.height*4);
  const reference=new Uint8ClampedArray(referenceImage.width*referenceImage.height*4);
  for(let index=0;index<primary.length;index+=4) primary.set([180,90,45,255],index);
  for(let y=0;y<referenceImage.height;y++) {
    for(let x=0;x<referenceImage.width;x++) {
      const inMapped=x>=50&&x<74&&y>=35&&y<51;
      reference.set(inMapped ? [140,80,45,255] : [0,0,255,255],(y*referenceImage.width+x)*4);
    }
  }
  const result=analyzePixels(100,100,primary,[region],'R1',{inset:0,min_pixels:25},false,primaryImage);
  const compared=comparePhotoRegions(result,{image:referenceImage,pixels:reference,simulated:true},anchors);
  assert.deepEqual(compared.results,result.results);
  assert.equal(compared.simulated,true);
  assert.deepEqual(compared.comparison.reference_rows[0].rgb,[140,80,45]);
  assert.equal(compared.comparison.reference_rows[0].pixels,384);
  const expected=deltaE(rgbLab([180,90,45]),rgbLab([140,80,45]));
  assert.ok(Math.abs(compared.comparison.pairs[0].delta_e-expected)<.0001);
});

test('a shear maps the inset before measuring the reference pixels',()=>{
  const roi={id:'R1',label:'SIMULATED · inset',x:10,y:10,w:20,h:20};
  const correspondences=positions.map(([x,y])=>({primary:[x,y],reference:[x+y/2+20,y+20]}));
  const primary=new Uint8ClampedArray(100*100*4).fill(255);
  const reference=new Uint8ClampedArray(160*180*4);
  let expected=0;
  for (let y=0;y<180;y++) {
    for (let x=0;x<160;x++) {
      const minimumX=41+(y+.5-34)/2;
      const included=y>=34&&y<46&&x+.5>=minimumX&&x+.5<=minimumX+12;
      reference.set(included ? [100,75,25,255] : [0,0,255,255],(y*160+x)*4);
      if (included) expected++;
    }
  }
  const right=analyzePixels(100,100,primary,[roi],'R1',{inset:.2,min_pixels:25},false,primaryImage);
  const {comparison}=comparePhotoRegions(right,{image:referenceImage,pixels:reference,simulated:false},correspondences);
  const sampled=comparison.reference_rows[0];
  assert.equal(sampled.pixels,expected);
  assert.deepEqual(sampled.rgb,[100,75,25]);
  assert.deepEqual(comparison.reference_sample_rois[0].points,[[0,0],[12,0],[18,12],[6,12]]);
});

