const pngSignature = [137,80,78,71,13,10,26,10];
const tag = (bytes,offset,length) => String.fromCharCode(...bytes.subarray(offset,offset+length));

export function inspectImageFormat(bytes) {
  const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let hasIcc = false, declaredSrgb = false, animated = false;
  if (pngSignature.every((byte,index) => bytes[index] === byte)) {
    for (let offset=8;offset+12<=bytes.length;) {
      const size = view.getUint32(offset);
      const type = tag(bytes,offset+4,4);
      const end = offset+12+size;
      if (end>bytes.length) break;
      if (type==='iCCP' && size>2) hasIcc=true;
      if (type==='sRGB' && size===1 && bytes[offset+8]<=3) declaredSrgb=true;
      if (type==='acTL' && size===8) animated=true;
      if (type==='IEND') break;
      offset=end;
    }
    return {mime:'image/png',hasIcc,declaredSrgb,animated};
  }
  if (bytes[0]===255 && bytes[1]===216) {
    for (let offset=2;offset+3<bytes.length && bytes[offset]===255;) {
      while (bytes[offset]===255) offset++;
      const marker=bytes[offset++];
      if (marker===0xda || marker===0xd9 || offset+2>bytes.length) break;
      if (marker===0x01 || marker>=0xd0 && marker<=0xd7) continue;
      const size=view.getUint16(offset);
      if(size<2 || offset+size>bytes.length) break;
      if(marker===0xe2 && size>=17 && tag(bytes,offset+2,12)==='ICC_PROFILE\0') {
        const sequence=bytes[offset+14], total=bytes[offset+15];
        if(sequence>0 && sequence<=total) hasIcc=true;
      }
      offset+=size;
    }
    return {mime:'image/jpeg',hasIcc,declaredSrgb,animated};
  }
  if (bytes.length>=12 && tag(bytes,0,4)==='RIFF' && tag(bytes,8,4)==='WEBP') {
    const end=Math.min(bytes.length,8+view.getUint32(4,true));
    for(let offset=12;offset+8<=end;) {
      const type=tag(bytes,offset,4), size=view.getUint32(offset+4,true);
      const next=offset+8+size;
      if(next>end) break;
      if(type==='ICCP' && size>0) hasIcc=true;
      if(type==='ANIM' || type==='ANMF' || type==='VP8X' && size===10 && Boolean(bytes[offset+8]&2)) animated=true;
      offset=next+size%2;
    }
    return {mime:'image/webp',hasIcc,declaredSrgb,animated};
  }
  return null;
}
