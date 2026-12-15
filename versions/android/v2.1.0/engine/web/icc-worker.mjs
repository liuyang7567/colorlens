import {instantiate,TYPE_RGBA_8} from 'lcms-wasm';

self.onmessage=async({data:{profile,pixels}})=>{
  let cms,source,target,transform;
  try{
    cms=await instantiate({locateFile:()=>new URL('/lcms.wasm',self.location.href).href});
    source=cms.cmsOpenProfileFromMem(profile,profile.length);
    if(!source||cms.cmsGetColorSpaceASCII(source)!=='RGB')throw new Error();
    target=cms.cmsCreate_sRGBProfile();
    if(!target)throw new Error();
    transform=cms.cmsCreateTransform(source,TYPE_RGBA_8,target,TYPE_RGBA_8,0,0);
    if(!transform)throw new Error();
    // Only opaque photos are accepted. LCMS does not copy the extra channel by default.
    const block=4*65536;
    for(let start=0;start<pixels.length;start+=block){
      const input=pixels.subarray(start,start+block);
      const out=cms.cmsDoTransform(transform,new Uint8Array(input.buffer,input.byteOffset,input.byteLength),input.length/4);
      for(let p=3;p<out.length;p+=4)out[p]=255;
      pixels.set(out,start);
    }
    self.postMessage({pixels},[pixels.buffer]);
  }catch{self.postMessage({failed:true});}
  finally{
    if(transform)cms.cmsDeleteTransform(transform);
    if(target)cms.cmsCloseProfile(target);
    if(source)cms.cmsCloseProfile(source);
  }
};
