// Android touch navigation and inspection tools. The same model backs every layout.
document.addEventListener('DOMContentLoaded',()=>{
  const id=s=>document.getElementById(s),root=document.documentElement;
  const make=(tag,cls,text)=>{const n=document.createElement(tag);n.className=cls;n.textContent=text??'';return n;};
  function action(text,run,cls=''){
    const button=make('button',cls,text);button.type='button';button.onclick=run;return button;
  }
  if(id('report-record')){
    id('report-print').before(action('返回笔记',()=>LabDevice.closeReport(),'phone-return'));
    return;
  }
  root.classList.add('phone');
  const routes={optics:'眼镜采集',notebook:'实验记录',workbench:'图像显色分析',archive:'分析快照',instrument:'仪器数据分析',templates:'实验模板',samples:'样本与冻存',inventory:'库存与采购',equipment:'设备与预约',backup:'数据与备份',guide:'使用指南',settings:'系统设置'};
  const laboratory=['templates','samples','inventory','equipment'];
  const menu=make('dialog','phone-menu'),dock=make('nav','phone-dock');
  menu.id='lab-menu';menu.setAttribute('aria-labelledby','menu-name');dock.setAttribute('aria-label','工作区');
  document.body.append(menu,dock);
  const icon=key=>{
    const svg=id('nav-'+key)?.querySelector('svg.workbench-nav-icon-face, svg:not([class])')?.cloneNode(true);
    if(svg){svg.removeAttribute('class');return svg;}
    const v=make('span','phone-symbol',key==='lab'?'⌘':'•••');v.setAttribute('aria-hidden','true');return v;
  };
  function route(key){
    if(menu.open)menu.close();
    if(key==='legacy'){LabDevice.field();return;}
    id('nav-'+key)?.click();
  }
  function tool(key,text,run){
    const button=action('',run,'phone-tool');button.dataset.item=key;
    button.append(icon(key),make('span','',text));return button;
  }
  function showMenu(lab){
    const title=make('h2','',lab?'实验室管理':'更多工具');title.id='menu-name';
    const head=make('div','phone-head');head.append(title,action('关闭',()=>menu.close()));
    menu.replaceChildren(head);
    const list=make('div','phone-grid');
    for(const key of lab?laboratory:['optics','instrument','archive','backup','guide','settings','legacy']){
      const button=tool(key,routes[key]||'移动测色',()=>route(key));
      if(key==='legacy')button.firstChild.replaceWith(icon('workbench'));
      list.append(button);
    }
    menu.append(list,make('p','',lab?'台账保存在本机实验库。切换前请提交已填好的表单。':'移动测色可打开旧版记录，数据单独保存。'));
    if(!lab)menu.append(action('开源许可与版本信息',()=>{
      menu.close();const box=make('dialog','phone-licenses');const pre=make('pre');
      box.append(action('返回',()=>box.close()),pre);document.body.append(box);box.showModal();
      fetch('/notices.txt').then(r=>r.text()).then(t=>pre.textContent=t);box.onclose=()=>box.remove();
    },'license-link'));
    menu.showModal();menu.scrollTop=0;
  }
  menu.addEventListener('click',e=>{if(e.target===menu&&e.clientY<menu.getBoundingClientRect().top)menu.close()});
  for(const [key,text] of [['notebook','实验'],['workbench','测色'],['archive','快照'],['lab','实验室'],['more','更多']]){
    const button=tool(key,text,()=>key==='lab'||key==='more'?showMenu(key==='lab'):route(key));
    if(key==='lab')button.firstChild.replaceWith(icon('samples'));
    dock.append(button);
  }
  function highlight(){
    const page=root.dataset.workspaceView;
    const target=page==='analysis'?(id('photo-workspace').hidden?'more':'workbench'):page?.startsWith('snapshot')?'archive':laboratory.includes(page)?'lab':page==='notebook'?'notebook':'more';
    for(const item of dock.children)item.setAttribute('aria-current',item.dataset.item===target?'page':'false');
  }
  const observer=new MutationObserver(highlight);
  observer.observe(root,{attributes:true,attributeFilter:['data-workspace-view']});
  observer.observe(id('photo-workspace'),{attributes:true,attributeFilter:['hidden']});highlight();
  const brand=action('',()=>route('notebook'),'phone-brand');brand.setAttribute('aria-label','镜析工作台');
  const mark=new Image();mark.src='/favicon.svg';mark.alt='';brand.append(mark,make('b','','镜析'),make('small','','ColorLens'));
  document.querySelector('.topbar').prepend(brand);
  const backup=document.querySelector('.desktop-panel');
  if(backup){
    backup.querySelector('p').textContent='工作台中的笔记、快照、附件和台账保存在一起。备份未加密，不含移动测色记录、外观设置和未提交的修改。';
    backup.append(action('从备份恢复',async()=>{
      try{
        await ColorLensNotebook.flush();
        if(state.busy){toast('请等待工作台加载或分析完成。',true);return;}
        if(state.asset&&!state.savedId&&state.rois.length&&!state.asset.simulated){toast('请先保存当前分析。',true);return;}
        LabDevice.restore();
      }catch(e){toast('请先保存当前记录。',true);}
    },'button secondary'));
  }
  const stage=document.querySelector('.studio-views'),panel=document.querySelector('.image-panel');
  const picker=make('div','phone-panes');
  const views=[['primary','标注图'],['reference','原图'],['both','并排']];
  function selectPane(which){
    panel.dataset.pane=which;
    for(const button of picker.children)button.setAttribute('aria-pressed',String(button.dataset.pane===which));
    requestAnimationFrame(()=>window.ColorLensStudio?.resize());
  }
  for(const [key,text] of views){const b=action(text,()=>selectPane(key));b.dataset.pane=key;picker.append(b);}
  stage.before(picker);selectPane('primary');
  const dual=id('studio-comparison-mode');
  const refresh=()=>{const on=dual.getAttribute('aria-pressed')==='true';picker.children[1].textContent=on?'参考图':'原图';selectPane(on?'both':'primary');};
  new MutationObserver(refresh).observe(dual,{attributes:true,attributeFilter:['aria-pressed']});
  new MutationObserver(()=>{if(stage.classList.contains('is-picking'))selectPane('both');}).observe(stage,{attributes:true,attributeFilter:['class']});
  id('import-button').setAttribute('title','拍照或从相册和文件导入');
  const surface=id('specimen-canvas'),touches=new Map();
  let start=0,zoom=1;
  const distance=()=>{const [a,b]=touches.values();return Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);};
  surface.addEventListener('pointerdown',event=>{
    if(event.pointerType!=='touch'||!state.image||state.busy||state.tool==='polygon')return;
    touches.set(event.pointerId,event);
    if(touches.size!==2)return;
    cancelDrag();event.stopImmediatePropagation();surface.setPointerCapture(event.pointerId);
    start=Math.max(1,distance());zoom=fittedZoom();
  },true);
  surface.addEventListener('pointermove',event=>{
    if(!touches.has(event.pointerId))return;
    touches.set(event.pointerId,event);
    if(touches.size===2&&start){event.stopImmediatePropagation();updateZoom(zoom*distance()/start);}
  },true);
  for(const type of ['pointerup','pointercancel','lostpointercapture'])surface.addEventListener(type,event=>{touches.delete(event.pointerId);if(touches.size<2)start=0;},true);
  window.phoneBack=()=>{
    const dialog=[...document.querySelectorAll('dialog[open]')].at(-1);
    if(dialog){const close=dialog.querySelector('.close-dialog,[data-action=cancel],button[value=cancel]');if(close)close.click();else if(dialog.dispatchEvent(new Event('cancel',{cancelable:true})))dialog.close();return true;}
    if(document.fullscreenElement){document.exitFullscreen();return true;}
    if(id('note-more-tools')?.open){id('note-more-tools').open=false;return true;}
    if(root.dataset.workspaceView==='snapshot'){route('archive');return true;}
    if(root.dataset.workspaceView!=='notebook'){route('notebook');return true;}
    if(!id('notebook-editor').hidden){id('note-back').click();return true;}
    return false;
  };
  const keyboard=()=>root.classList.toggle('typing',!!document.activeElement?.matches('input,textarea,[contenteditable=true]')&&innerHeight<560);
  window.addEventListener('resize',keyboard);document.addEventListener('focusout',()=>setTimeout(keyboard,80));
});
