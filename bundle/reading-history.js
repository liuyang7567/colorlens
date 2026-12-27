(() => {
  'use strict';
  const api=url=>window.ColorLensCloud.api('/api/flow/readings?entry='+url);
  const node=(tag,label)=>{const n=document.createElement(tag);if(label!=null)n.textContent=label;return n};
  const book=()=>window.ColorLensNotebook;
  const format=at=>new Date(at).toLocaleString('zh-CN',{hour12:false});
  const button=(text,fn)=>{
    const b=node('button',text);b.className='studio-text';b.type='button';
    b.onclick=()=>Promise.resolve().then(fn).catch(err=>toast(err.message,true));return b;
  };
  const current=id=>document.documentElement.dataset.workspaceView==='notebook'&&book().getEntry()?.id===id;
  let last=null,serial=0;
  // Keep the exact confirmed table in volatile memory for comparison. A manual edit cannot silently inherit the reference.
  function record(owner,csv,simulated,fileId){
    last=fileId?{id:owner.entry.id,csv,simulated,fileId,assay:owner.assay,method:owner.method}:null;
  }
  function reference(payload){
    const method=payload.assay_id==='qpcr'?'qPCR':payload.quantification==='elisa'?'ELISA':'OD';
    if(last&&last.id===payload.entry_id&&last.assay===payload.assay_id&&last.csv===payload.csv&&
       last.simulated===Boolean(payload.simulated)&&method===last.method)return last.fileId;
  }
  function openReview(id,source,data){
    const dialog=node('dialog');dialog.className='st-readback';dialog.setAttribute('aria-label','照片读数核对记录');
    const heading=node('header'),left=node('div'),body=node('section'),right=node('div'),table=node('table'),head=node('tr');
    const title=data.method+' · '+data.column+' · '+(data.hand?'手写表':'数字表')+(data.simulated?' · 模拟':'');
    const close=button('关闭',()=>dialog.close());close.className='button secondary';
    heading.append(node('h2',title),close);
    const canvas=node('canvas'),status=node('p','正在读取原图…'),photo=new Image();
    const link=node('a','下载原件');link.href='/api/notebook/attachment/'+source.file_id;link.download='';
    left.append(canvas,status,link);
    for(const shot of source.shots)left.append(button('打开快照 · '+shot.slice(0,8),()=>{
      if(!current(id))throw Error('请重新打开来源实验。');
      dialog.close();return book().openPage('snapshot',shot);
    }));
    left.append(node('p','核对时间　'+format(source.created_at)),node('small','原图 SHA-256　'+data.file_sha256));
    for(const label of ['图中孔','样本','候选','填入','核对状态'])head.append(node('th',label));
    const thead=node('thead');thead.append(head);table.append(thead);
    const tbody=node('tbody');table.append(tbody);right.append(table);body.append(left,right);
    const project=ColorLensReadingPhotoDigits.projection(data.points);
    canvas.width=data.width;canvas.height=data.height;
    const ctx=canvas.getContext('2d');
    const render=i=>{
      if(!photo.naturalWidth)return;
      ctx.save();ctx.translate(canvas.width/2,canvas.height/2);ctx.rotate(data.rotation*Math.PI/2);
      const [w,h]=data.rotation%2?[canvas.height,canvas.width]:[canvas.width,canvas.height];
      ctx.drawImage(photo,-w/2,-h/2,w,h);ctx.restore();
      const x=i%data.cols,y=Math.floor(i/data.cols);
      ctx.beginPath();ctx.moveTo(...project(x/data.cols,y/data.rows));
      for(const [a,b] of [[x+1,y],[x+1,y+1],[x,y+1]])ctx.lineTo(...project(a/data.cols,b/data.rows));
      ctx.closePath();ctx.strokeStyle='#e56a14';ctx.lineWidth=Math.max(2,canvas.width/172);ctx.stroke();
      const item=data.items[i];
      status.textContent=item.well+'　'+(item.skip?'已跳过':('表内第 '+item.row+' 行 · 原值 '+(item.previous||'空')))+(item.flag?' · '+item.flag:'');
      [...tbody.rows].forEach((row,j)=>row.classList.toggle('is-current',i===j));
    };
    data.items.forEach((item,i)=>{
      const row=node('tr'),cell=node('td'),b=button(item.well,()=>render(i));b.onfocus=()=>render(i);cell.append(b);
      row.append(cell,node('td',item.sample||'—'),node('td',item.candidate||'空'),node('td',item.skip?'—':item.value),
        node('td',item.skip?'已跳过':item.candidate!==item.value?'已更正':item.reviewed?'逐格核对':'整表确认'));
      row.onclick=()=>render(i);tbody.append(row);
    });
    dialog.append(heading,body);document.body.append(dialog);dialog.onclose=()=>{photo.src='';dialog.remove()};
    photo.onload=()=>render(0);photo.onerror=()=>{status.textContent='无法显示原图，请核对原始附件。'};
    photo.src='/api/notebook/preview/'+source.file_id;
    dialog.showModal();
  }
  async function mount(container,id){
    const token=++serial;
    container.hidden=true;container.replaceChildren();
    if(!book().getEntry()?.attachments?.length)return;
    try{
      const {items}=await api(id);
      if(!current(id)||token!==serial||!items.length)return;
      container.hidden=false;container.append(node('strong','照片核对记录'));
      for(const item of items){
        const label=item.method+' · '+item.col+' / '+item.cells+' 格'+(item.simulated?' · 模拟':'')+(item.shots.length?' · 已关联快照':'')+' · '+format(item.created_at);
        const b=button(label,async()=>{
          const data=await api(id+'&file='+item.file_id);
          if(current(id)&&token===serial)openReview(id,item,data);
        });
        b.dataset.fileId=item.file_id;container.append(b);
      }
    }catch(err){
      if(!current(id)||token!==serial)return;
      container.hidden=false;
      container.append(node('span','读取核对记录失败。'+err.message),button('重试',()=>mount(container,id)));
    }
  }
  window.addEventListener('hashchange',()=>{if(last?.id!==book()?.analysisLink()?.entry_id)last=null});
  window.ColorLensReadingHistory=Object.freeze({record,reference,mount});
})();
