import {measurePhoto} from '../src/photo-compute.mjs';

self.onmessage=({data})=>{
  let response;
  try {
    response={result:measurePhoto(data)};
  } catch(error) {
    response={error:error?.message||'照片分析未完成。'};
  }
  const pixels=data.returnPixels?[data.primary.pixels, data.reference?.pixels].filter(Boolean):[];
  self.postMessage({...response,pixels},pixels.map(buffer=>buffer.buffer));
};
