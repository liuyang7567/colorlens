import {sha,base64,unbase64} from '../src/common.mjs';
export async function request(path,payload,options={}) {
  let response;
  try {
    response=await fetch(path,{...payload===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)},...options.signal?{signal:options.signal}:{}});
  } catch (error) {
    if (error.name !== 'TypeError') throw error;
    throw new Error(payload === undefined ? '本机读取中断，请重试。' : '未收到本机写入确认，请核对实验记录。', {cause:error});
  }
  let content;
  try {content=await response.json();} catch {throw new Error('本机返回内容无效，请重试。');}
  if (!response.ok) {const error=new Error(content.error||'请求未完成。');error.status=response.status;error.detail=content;throw error;}
  return content;
}
export async function uploadFile(entry,filename,bytes,onProgress,review) {
  const ticket=await request('/api/files/begin',{id:entry.id,revision:entry.revision,filename,size:bytes.length,sha256:await sha(bytes)});
  try {
    onProgress?.(0,bytes.length,ticket.id);
    for (let position=0;position<ticket.chunks;position++) {
      const end=Math.min((position+1)*786432,bytes.length);
      await request('/api/files/chunk',{upload_id:ticket.id,position,data:base64(bytes.subarray(position*786432,end))});
      onProgress?.(end,bytes.length,ticket.id);
    }
    const result=await request('/api/files/finish',{upload_id:ticket.id,revision:entry.revision,reading_review:review});
    return {entry:result,file:result.attachments.find(item=>item.id===ticket.id)};
  } catch(error) {await request('/api/files/cancel',{upload_id:ticket.id}).catch(()=>{});throw error;}
}
export async function getBytes(id) {
  const response=await fetch('/api/notebook/attachment/'+id,{cache:'no-store'});
  if (!response.ok) throw new Error((await response.json()).error||'附件读取失败。');
  return new Uint8Array(await response.arrayBuffer());
}
export function saveBlob(blob,filename) {
  const url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
export {sha,base64,unbase64};
