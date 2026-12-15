import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectImageFormat} from '../src/image-format.mjs';

function png(...chunks) {
  const signature=[137,80,78,71,13,10,26,10];
  return Uint8Array.from([...signature,...chunks.flatMap(([type,data])=>{
    const length=data.length;
    return [0,0,0,length,...Buffer.from(type),...data,0,0,0,0];
  })]);
}

test('PNG recognizes color and animation metadata only in structured chunks',()=>{
  const image=png(['iCCP',[65,0,0,120]],['sRGB',[0]],['IDAT',[...Buffer.from('acTL')]]);
  assert.deepEqual(inspectImageFormat(image),{mime:'image/png',hasIcc:true,declaredSrgb:true,animated:false});
  assert.equal(inspectImageFormat(png(['acTL',[0,0,0,2,0,0,0,0]])).animated,true);
  assert.equal(inspectImageFormat(image.subarray(0,16)).hasIcc,false);
});

test('JPEG distinguishes the ICC APP2 marker from ordinary payload bytes',()=>{
  const identifier=[...Buffer.from('ICC_PROFILE\0')];
  const payload=[0,17,...identifier,1,1,10];
  assert.equal(inspectImageFormat(Uint8Array.from([255,216,255,226,...payload,255,217])).hasIcc,true);
  assert.equal(inspectImageFormat(Uint8Array.from([255,216,255,225,...payload,255,217])).hasIcc,false);
});

test('WebP recognizes padded ICC chunks and its animation flag',()=>{
  const chunks=Buffer.concat([
    Buffer.from('ICCP'),Buffer.from([1,0,0,0,87,0]),
    Buffer.from('VP8X'),Buffer.from([10,0,0,0,2,0,0,0,0,0,0,0,0,0])
  ]);
  const length=Buffer.alloc(4);
  length.writeUInt32LE(4+chunks.length);
  const image=Buffer.concat([Buffer.from('RIFF'),length,Buffer.from('WEBP'),chunks]);
  assert.deepEqual(inspectImageFormat(image),{mime:'image/webp',hasIcc:true,declaredSrgb:false,animated:true});
  assert.equal(inspectImageFormat(Uint8Array.from([1,2,3])),null);
});
