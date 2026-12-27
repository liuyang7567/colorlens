'use strict';
// ColorLens Flow P04/P05 · Codex adaptation of Prism r7 · see reading-photo-notice.txt (CC BY 4.0 data).
const ColorLensReadingPhotoDigits = (() => {
const glyphData = ColorLensReadingPhotoGlyphs;
function assert(condition, message) { if (!condition) throw new Error(message); }
'use strict';
// Offline, bounded digit recognition. Source image is immutable; only crops are rectified.
const Digits=(()=>{
 const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
 const [w,b,v,c]=glyphData.w.map(([scale,s])=>Float32Array.from(new Int8Array(bytes(s).buffer),x=>scale*x));
 function feature(ink,W,x0,x1,y0,y1){
  const sx=Math.max(x1-x0,(y1-y0)*.48),sy=Math.max(y1-y0,(x1-x0)*.83);
  const input=new Float32Array(144);
  let sum=0;
  for(let y=0;y<48;y++)for(let x=0;x<48;x++){
   const a=Math.floor(((x+.5)/48-.5)*sx+(x0+x1)*.5),q=Math.floor(((y+.5)/48-.5)*sy+(y0+y1)*.5);
   if(a>=x0&&a<x1&&q>=y0&&q<y1&&ink[q*W+a]){input[(y>>2)*12+(x>>2)]+=.0625;sum+=.0625}
  }
  return input.map(x=>Math.min(1,x*.29/Math.max(sum/144,.08)));
 }
 let printLibrary;
 function printed(input){
  if(!printLibrary){
   printLibrary=[];
   const target=canvas(80,84),g=target.getContext('2d',{willReadFrequently:true});
   for(const font of ['Arial','Consolas','Segoe UI','Times New Roman','Tahoma','Courier New'])for(const bold of ['400','700']){
    g.font=bold+' 72px '+font;
    for(let j=0;j<10;j++){
     g.clearRect(0,0,80,84);g.fillText(String(j),5,68);
     const pixels=g.getImageData(0,0,80,84).data;
     let x0=80,x1=0,y0=84,y1=0;
     const ink=new Uint8Array(80*84);
     for(let n=0;n<ink.length;n++)if(pixels[4*n+3]>=128){
      const x=n%80,y=Math.floor(n/80);ink[n]=1;
      x0=Math.min(x0,x);x1=Math.max(x1,x+1);y0=Math.min(y0,y);y1=Math.max(y1,y+1);
     }
     printLibrary.push({digit:String(j),values:feature(ink,80,x0,x1,y0,y1)});
    }
   }
  }
  let best=Infinity,digit='';
  for(const item of printLibrary){
   let d=0;for(let j=0;j<144;j++)d+=(input[j]-item.values[j])**2;
   if(d<best){best=d;digit=item.digit}
  }
  return {digit,score:1-best/50,error:best};
 }
 function classify(ink,W,x0,x1,y0,y1,map){
  const input=feature(ink,W,x0,x1,y0,y1);
  if(!map){
   const r=printed(input);
   if(r.error<8)return r;
  }
  const h=b.slice(),z=c.slice();
  for(let k=0;k<144;k++){
   const f=input[k];if(f)for(let j=0;j<96;j++)h[j]+=f*w[96*k+j];
  }
  for(let j=0;j<96;j++)if(h[j]>0)for(let k=0;k<10;k++)z[k]+=h[j]*v[j*10+k];
  const best=Math.max(...z),score=1/z.reduce((s,x)=>s+Math.exp(x-best),0);
  return {digit:String(z.indexOf(best)),score};
 }
 function decode(pixels,W,H,map){
  const gray=new Uint8Array(W*H),ink=gray.slice(),hist=new Uint32Array(256);
  let total=0;
  for(let n=0;n<gray.length;n++){
   const t=n*4;const m=gray[n]=(pixels[t]*3+pixels[t+1]*6+pixels[t+2])/10;hist[m]++;total+=m;
  }
  let threshold=0,sum=0,tally=0,best=0;
  for(let k=0;k<255;k++){
   sum+=hist[k]*k;tally+=hist[k];if(!tally||tally===gray.length)continue;
   const weight=(total*tally-sum*gray.length)**2/(tally*(gray.length-tally));
   if(weight>best){best=weight;threshold=k}
  }
  threshold=Math.min(total/gray.length-22,threshold);
  const columns=new Uint16Array(W);
  for(let j=0;j<gray.length;j++)if(gray[j]<=threshold){ink[j]=1;columns[j%W]++}
  const runs=[];
  for(let x=0;x<W;x++){
   if(!columns[x])continue;
   const left=x;while(x<W&&columns[x])x++;
   let top=H,base=0,size=0;
   for(let y=0;y<H;y++)for(let u=left;u<x;u++)if(ink[u+y*W]){top=Math.min(top,y);base=Math.max(base,y+1);size++}
   if(size>4)runs.push({left,x,top,base,height:base-top});
  }
  const high=Math.max(0,...runs.map(r=>r.height));
  if(high<H*.22)return {text:'',flag:runs.length?'墨迹不清':'空格'};
  let text='',flag='',point=false;
  for(const r of runs){
   if(r.height<.32*high){
    if(r.top>H*.54&&r.x-r.left<.35*high&&!point){text+='.';point=true}
    else flag='符号不清';
    continue;
   }
   const result=classify(ink,W,r.left,r.x,r.top,r.base,map);
   if(result.score<.9||r.height<high*.56||r.x-r.left>high*1.17)flag='笔迹不清';
   text+=result.digit;
  }
  return {text,flag};
 }
 function canvas(w,h){
  const el=document.createElement('canvas');el.width=w;el.height=h;return el;
 }
 function demo(map){
  const data=map?[['24','15','28','13'],['7','17','29','14']]:[['0.460','0.490','0.520','0.470'],['0.880','0.920','0.960','0.680']];
  const img=canvas(960,288),ctx=img.getContext('2d');
  ctx.fillStyle='#f9f7ed';ctx.fillRect(0,0,960,288);ctx.lineWidth=3;ctx.strokeStyle='#899cb3';
  data.forEach((row,r)=>row.forEach((val,j)=>{
   ctx.strokeRect(j*240,r*144,240,144);
   if(!map){
    ctx.font='54px Consolas';ctx.textAlign='center';ctx.fillStyle='#132641';
    ctx.fillText(val,j*240+120,r*144+90);return;
   }
   const step=84;
   let cx=j*240+120-val.length*step/2;
   for(const char of val){
    const glyph=bytes(glyphData.bank[+char][(r*4+j+ +char)%7]),tile=canvas(32,32),pen=tile.getContext('2d');
    pen.fillStyle='#172854';
    for(let z=0;z<1024;z++)if(glyph[z>>3]&(128>>(z%8)))pen.fillRect(z%32,z>>5,1,1);
    ctx.drawImage(tile,cx+2,r*144+32,80,80);
    cx+=step;
   }
  }));
  return img.toDataURL('image/png');
 }
 // Map the unit square onto four ordered corners of a photographed table.
 function projection(pts){
  let [a,b,c,d]=pts;
  for(let j=0;j<4;j++){
   const [p,q,r]=[pts[j],pts[(j+1)%4],pts[(j+2)%4]];
   assert((q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x)>10,'四角不可交叉，请按左上、右上、右下、左下调整。');
  }
  const dx=b.x-c.x,ex=d.x-c.x,dy=b.y-c.y,ey=d.y-c.y;
  const tx=a.x-b.x+c.x-d.x,ty=a.y-b.y+c.y-d.y;
  const div=dx*ey-ex*dy,g=(tx*ey-ex*ty)/div,h=(dx*ty-tx*dy)/div;
  const ax=(1+g)*b.x-a.x,bx=(1+h)*d.x-a.x,ay=(1+g)*b.y-a.y,by=(1+h)*d.y-a.y;
  return (u,v)=>[(u*ax+v*bx+a.x)/(1+g*u+h*v),(u*ay+v*by+a.y)/(1+g*u+h*v)];
 }
 function scan(image,points,rows,cols,start,map){
  assert(rows+Math.floor(start/12)<=8&&cols+start%12<=12,'识别区域越过 H12，请调整起始孔或行列数。');
  const project=projection(points),ctx=image.getContext('2d',{willReadFrequently:true}),pixels=ctx.getImageData(0,0,image.width,image.height).data;
  const out=[];
  for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
   const [a,b]=project((col+.5)/cols,row/rows),[l,t]=project((col+.5)/cols,(row+1)/rows);
   const [u,p]=project(col/cols,(row+.5)/rows),[x,y]=project((col+1)/cols,(row+.5)/rows);
   const H=88,W=Math.round(Math.min(410,Math.max(46,H*Math.hypot(u-x,p-y)/Math.max(1,Math.hypot(a-l,b-t)))));
   const piece=canvas(W,H),c=piece.getContext('2d'),crop=c.createImageData(W,H);
   for(let j=0;j<H;j++)for(let k=0;k<W;k++){
    const [sx,sy]=project((col+.055+.89*(k+.5)/W)/cols,(row+.07+.86*(j+.5)/H)/rows);
    const ix=4*(Math.floor(sy)*image.width+Math.floor(sx)),offset=(j*W+k)*4;
    for(let z=0;z<4;z++)crop.data[offset+z]=pixels[ix+z];
   }
   c.putImageData(crop,0,0);
   const v=decode(crop.data,W,H,map);
   if(v.text&&(map?v.text.includes('.'):!v.text.includes('.')))v.flag=map?'核对编号':'核对小数点';
   out.push({n:start+row*12+col,v:v.text,flag:v.flag,raw:'图中 '+(row+1)+' 行 '+(col+1)+' 列',tile:piece.toDataURL('image/png')});
  }
  return out;
 }
 return {demo,projection,scan,canvas};
})();

return Digits;
})();
