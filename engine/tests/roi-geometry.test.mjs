import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzePixels} from '../src/photo.mjs';
import {containsRegionPoint,insetRegion,regionMask,validRegion} from '../src/roi-geometry.mjs';

function fixtureImage(width,height,isSample) {
  const pixels=new Uint8ClampedArray(width*height*4);
  let count=0;
  for (let y=0;y<height;y++) {
    for (let x=0;x<width;x++) {
      const included=isSample(x+.5,y+.5);
      pixels.set(included ? [160,90,40,255] : [20,30,210,255],(y*width+x)*4);
      if(included) count++;
    }
  }
  return {pixels,count};
}

test('a circle measures only pixel centers inside the inset radius',()=>{
  const region={id:'R1',label:'合成圆形',shape:'circle',x:8,y:8,w:24,h:24};
  const {pixels,count}=fixtureImage(40,40,(x,y)=>(x-20)**2+(y-20)**2<=6**2);
  const result=analyzePixels(40,40,pixels,[region],'R1',{inset:.25,min_pixels:25});
  assert.equal(result.results[0].pixels,count);
  assert.deepEqual(result.results[0].rgb,[160,90,40]);
  assert.equal(result.results[0].sharpness,0);
  assert.equal(containsRegionPoint(region,8,8),false);
  assert.equal(containsRegionPoint(region,20,20),true);
});

test('polygons and freehand outlines exclude bounding-box pixels and keep original pixels intact',()=>{
  const triangle={id:'R1',label:'合成三角形',shape:'polygon',x:2,y:2,w:16,h:16,points:[[0,0],[16,0],[0,16]]};
  const {pixels,count}=fixtureImage(20,20,(x,y)=>x>=2 && y>=2 && x+y<=20);
  const original=new Uint8ClampedArray(pixels);
  for (const shape of ['polygon','freehand']) {
    const result=analyzePixels(20,20,pixels,[{...triangle,shape}],'R1',{inset:0,min_pixels:25});
    assert.equal(result.results[0].pixels,count);
    assert.deepEqual(result.results[0].rgb,[160,90,40]);
    assert.equal(result.results[0].delta_e,0);
  }
  assert.deepEqual(pixels,original);
});

test('a concave inset samples only the intersection with the original outline',()=>{
  const region={shape:'freehand',x:0,y:0,w:20,h:20,points:[[0,0],[20,0],[20,20],[14,20],[14,6],[6,6],[6,20],[0,20]]};
  const frame=insetRegion(region,.15);
  const {mask,count}=regionMask(region,frame);
  let expected=0;
  for (let row=0;row<frame.h;row++) {
    for (let column=0;column<frame.w;column++) {
      const x=frame.x+column+.5;
      const y=frame.y+row+.5;
      const localX=column+.5,localY=row+.5;
      const original=y<=6 || x<=6 || x>=14;
      const inset=localY<=4.2 || localX<=4.2 || localX>=9.8;
      assert.equal(Boolean(mask[row*frame.w+column]),original&&inset);
      if (original&&inset) expected++;
    }
  }
  assert.equal(count,expected);
});

test('non-square circles, out-of-bounds vertices and degenerate outlines are rejected',()=>{
  const frame={x:1,y:1,w:10,h:8};
  assert.equal(validRegion(frame,16,16),true);
  assert.equal(validRegion({...frame,shape:'circle'},16,16),false);
  assert.equal(validRegion({...frame,shape:'polygon',points:[[0,0],[5,5],[8,8]]},16,16),false);
  assert.equal(validRegion({...frame,shape:'polygon',points:[[0,0],[5,5],[10,9]]},16,16),false);
});
