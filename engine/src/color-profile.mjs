import {unzlibSync} from 'fflate';

// Bound both compressed and decompressed profiles. Never mutate the attachment.
const limit=1024*1024;
const tag=(b,i,n=4)=>String.fromCharCode(...b.subarray(i,i+n));
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
function valid(ok){if(!ok)throw new Error('颜色配置结构异常');}
function joined(parts){
  const result=new Uint8Array(parts.reduce((n,b)=>n+b.length,0));
  let i=0;
  for(const part of parts){result.set(part,i);i+=part.length;}
  return result;
}
function crc(bytes){
  let c=-1;
  for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}
  return (~c)>>>0;
}
function inflateProfile(data){
  const end=data.indexOf(0);
  valid(end>=1&&end<=79&&data[end+1]===0&&data.length<=limit&&data.length>end+8);
  const raw=unzlibSync(data.subarray(end+2),{out:new Uint8Array(limit+1)});
  valid(raw.length<=limit);
  let a=1,b=0;
  for(const x of raw){a=(a+x)%65521;b=(b+a)%65521;}
  valid(((b<<16|a)>>>0)===view(data).getUint32(data.length-4));
  return raw;
}
function png(bytes,omit){
  const dv=view(bytes);
  let profile,declared=false,auxiliary=false,seenPixels=false;
  for(let i=8;i+12<=bytes.length;){
    const n=dv.getUint32(i),key=tag(bytes,i+4),end=i+12+n;
    valid(end<=bytes.length);
    if(key==='IDAT'||key==='PLTE')seenPixels=true;
    if(key==='cICP')throw new Error('尚不支持 cICP 转换');
    if(['iCCP','sRGB','gAMA','cHRM'].includes(key)){
      valid(n<=limit&&!seenPixels&&crc(bytes.subarray(i+4,end-4))===dv.getUint32(end-4));
      if(key==='iCCP'){
        valid(!profile&&!declared&&[2,3,6].includes(bytes[25])&&bytes[24]<=8);
        profile=inflateProfile(bytes.subarray(i+8,end-4));
      }else if(key==='sRGB'){
        valid(!declared&&!profile&&n===1&&bytes[i+8]<4);declared=true;
      }else auxiliary=true;
      omit(i,end);
    }
    if(key==='IEND')break;
    i=end;
  }
  valid(profile||declared||!auxiliary);
  return {profile,declared};
}
function jpeg(bytes,omit){
  const dv=view(bytes),parts=new Map();
  let count=0,total=0,components;
  for(let i=2;i+3<bytes.length&&bytes[i]===255;){
    const from=i;
    while(bytes[i]===255)i++;
    const marker=bytes[i++];
    if(marker===0xda||marker===0xd9)break;
    if(marker===1||marker>=0xd0&&marker<=0xd7)continue;
    const n=dv.getUint16(i),end=i+n;
    valid(n>=2&&end<=bytes.length);
    if([0xc0,0xc1,0xc2].includes(marker))components=bytes[i+7];
    if(marker===0xe2&&tag(bytes,i+2,12)==='ICC_PROFILE\0'){
      const index=bytes[i+14],size=bytes[i+15];
      total+=n-16;
      valid(n>16&&total<=limit&&index>0&&index<=size&&(!count||count===size)&&!parts.has(index));
      count=size;parts.set(index,bytes.subarray(i+16,end));omit(from,end);
    }
    i=end;
  }
  valid(count===parts.size&&(!count||components===3));
  return {profile:count?joined(Array.from({length:count},(_,i)=>parts.get(i+1))):null};
}
function webp(bytes,omit){
  const dv=view(bytes),length=dv.getUint32(4,true)+8;
  valid(length===bytes.length);
  let profile,flag=false,seenPixels=false;
  for(let i=12;i+8<=length;){
    const key=tag(bytes,i),size=dv.getUint32(i+4,true),end=i+8+size;
    valid(end+size%2<=length);
    if(key==='VP8X'){valid(i===12&&size===10);flag=!!(bytes[i+8]&32);}
    if(key==='VP8 '||key==='VP8L')seenPixels=true;
    if(key==='ICCP'){
      valid(flag&&!profile&&!seenPixels&&size<=limit);
      profile=bytes.subarray(i+8,end);omit(i,end+size%2);
    }
    i=end+size%2;
  }
  valid(flag===!!profile);
  return {profile};
}
export const uncertain=()=>({status:'color-unverified',working_space:'sRGB',verified:false,label:'颜色配置未核实 · 浏览器 sRGB · 仅定性复核'});
export function planDecode(bytes,format){
  const chunks=[];let pos=0;
  const omit=(start,end)=>{chunks.push(bytes.subarray(pos,start));pos=end;};
  try{
    const reader={'image/png':png,'image/jpeg':jpeg,'image/webp':webp}[format.mime];
    const {profile,declared}=reader(bytes,omit);
    if(!profile){
      valid(!format.hasIcc);
      return {bytes,color:declared?{status:'srgb-declared',working_space:'sRGB',verified:true,label:'源文件声明 sRGB'}:
        {status:'srgb-assumed',working_space:'sRGB',verified:false,label:'未嵌入 ICC · 假定 sRGB · 仅定性复核'}};
    }
    valid(profile.length>=132&&profile.length<=limit&&view(profile).getUint32(0)===profile.length&&tag(profile,36)==='acsp'&&tag(profile,16)==='RGB ');
    chunks.push(bytes.subarray(pos));
    const raw=joined(chunks);
    if(format.mime==='image/webp'){view(raw).setUint32(4,raw.length-8,true);raw[20]&=~32;}
    return {bytes:raw,profile:profile.slice()};
  }catch{return {bytes,color:uncertain()};}
}
