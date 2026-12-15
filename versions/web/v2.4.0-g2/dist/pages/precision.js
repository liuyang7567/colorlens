document.addEventListener('DOMContentLoaded',()=>{
  'use strict';
  const root = byId('analysis-view'), photo = byId('photo-workspace');
  const heading = root.querySelector('.page-heading');
  const groups=window.ColorLensPhotoSamples;
  const prefs=window.ColorLensWorkbenchPreferences;
  const el=(tag,cls,content)=>{
    const node=document.createElement(tag);
    node.className=cls;
    node.innerHTML=content;
    return node;
  };
  const layoutNames=['精密观测台','流程实验室','样本证据'];
  const layout=el('div','bench-switch',layoutNames.map((label,i)=>`<button title="${label}" data-layout="${'ABC'[i]}"><b>${'ABC'[i]}</b><span>${label}</span></button>`).join(''));
  layout.setAttribute('role','group');layout.setAttribute('aria-label','工作区布局');
  heading.querySelector('.heading-actions').prepend(layout);
  const switcher=heading.querySelector('.mode-switch');
  switcher.prepend(byId('mode-research'));
  const methodToggle=el('button','text-button method-toggle','分析方法');
  methodToggle.setAttribute('aria-expanded','false');
  methodToggle.onclick=()=>methodToggle.setAttribute('aria-expanded',String(methodToggle.getAttribute('aria-expanded')!=='true'));
  layout.before(methodToggle);
  const context=byId('analysis-context');
  heading.firstElementChild.append(context);
  const flow=el('div','bench-flow',['图像来源','样本与选区','参数与测量','质量复核','分析结果'].map((v,i)=>`<button data-flow="${i}"><b>0${i+1}</b>${v}</button>`).join(''));
  flow.setAttribute('role','navigation');
  flow.setAttribute('aria-label','分析流程');
  photo.querySelector('.workbench-grid').before(flow);
  function chooseLayout(value){
    if(!['A','B','C'].includes(value))value='A';
    root.dataset.layout=value;
    for(const b of layout.children)b.setAttribute('aria-pressed',String(b.dataset.layout===value));
    prefs.storage.set('photo-layout',value);
    if(value==='C')window.ColorLensResearch.revealSection('regions-heading');
    requestAnimationFrame(()=>{window.ColorLensStudio.resize();drawCanvas();});
  }
  for(const b of layout.children)b.onclick=()=>chooseLayout(b.dataset.layout);
  chooseLayout(prefs.storage.get('photo-layout'));
  byId('reset-layout').addEventListener('click',()=>chooseLayout('A'));
  function phase(i){
    for(const b of flow.children)b.setAttribute('aria-current',Number(b.dataset.flow)===i?'step':'false');
    if(i==null)return;
    if(i===0)goToPhotoSection('photo-heading');
    if(i===1||i===2){goToPhotoSection('regions-heading');byId('inspector-tab-'+(i===1?'samples':'properties')).click();}
    if(i>2){byId('result-tab-'+(i===3?'quality':'overview')).click();goToPhotoSection('results-heading');}
  }
  for(const b of flow.children)b.onclick=()=>phase(Number(b.dataset.flow));
  flow.firstElementChild.setAttribute('aria-current','step');
  const readout=el('div','bench-readout','');
  byId('studio-sample-list').after(readout);
  const roiDetails=el('details','roi-index','<summary>全部 ROI</summary>');
  byId('roi-list').before(roiDetails);
  roiDetails.append(byId('roi-list'));
  const material=el('div','profile-strip','<span></span><div class="sample-ribbon"></div>');
  photo.querySelector('.image-caption').before(material);
  const chart=el('section','bench-charts','');
  byId('workbench-results-body').querySelector('.results-tabs').before(chart);
  const ai=el('section','bench-ai','<div><h2>DeepSeek 科研解读</h2><p></p></div><div class="bench-ai-actions"></div>');
  byId('results-section').after(ai);
  ai.querySelector('.bench-ai-actions').append(byId('workbench-photo-ai'));
  const topbar=photo.querySelector('.studio-commandbar');
  for(const tool of photo.querySelectorAll('.tool-group .tool'))tool.setAttribute('aria-label',tool.textContent.trim());
  topbar.prepend(photo.querySelector('.image-panel .panel-actions'));
  const caption=photo.querySelector('.image-caption');
  caption.prepend(byId('image-size'));
  byId('workbench-photo-ai').addEventListener('click',e=>{
    if(window.ColorLensLesson?.active){e.stopImmediatePropagation();e.preventDefault();window.ColorLensTutor?.open();}
  },true);
  function current(){
    if(window.ColorLensLesson?.active){byId('workbench-photo-ai').firstElementChild.textContent='预览课堂问题';byId('workbench-photo-ai').disabled=state.busy;}
    const row=state.result?.results.find(r=>r.id===state.selected);
    const sample=groups.groupForRoi(state.selected);
    const note=sample?`${escapeHtml(sample.id)} · ${escapeHtml(state.selected)} · ${sample.roi_ids.length} ROI`:'未选区域';
    const values=row?.rgb?[['RGB',row.rgb.map(n=>number(n,1)).join(' / ')],['Lab',row.lab.map(n=>number(n)).join(' / ')],['HSV',row.hsv.map((n,i)=>number(n,1)+(i?'%':'°')).join(' / ')]]:[];
    readout.innerHTML=`<div><b>${note}</b><button class="text-button" data-control ${!sample||state.selected===state.control||state.busy?'disabled':''}>${state.control&&state.selected===state.control?'当前对照':'设为对照'}</button></div>${values.map(([name,v])=>`<div><span>${name}</span><strong>${v}</strong></div>`).join('')}<div><span>${row?`${row.pixels.toLocaleString()} px · ${statuses[row.status]}`:sample?.included===false?'已排除':'未测量'}</span><b>ΔE₀₀ ${number(row?.delta_e)}</b></div>`;
    readout.querySelector('button').onclick=()=>byId('set-control').click();
    if(row){
      const pair=state.result.comparison?.pairs.find(p=>p.id===row.id);
      readout.lastElementChild.lastElementChild.textContent=`对照差 ${number(row.delta_e)}`;
      if(pair)readout.append(el('div','paired-delta',`<span>双图 ΔE₀₀</span><b>${number(pair.delta_e)}</b>`));
      if(row.warnings.length){
        const warning=el('button','text-button roi-warning','');warning.textContent=row.id+' · '+row.warnings[0];
        warning.onclick=()=>phase(3);readout.append(warning);
      }
    }
    for(const item of photo.querySelectorAll('[data-measured]')){
      const active=String(item.dataset.measured===state.selected);
      if(item.getAttribute('aria-pressed')!==active)item.setAttribute('aria-pressed',active);
    }
    window.ColorLensLesson?.refresh();
  }
  function target(row,detail=''){return `data-measured="${escapeHtml(row.id)}" aria-label="${escapeHtml([row.id,row.label,detail].join(' ').trim())}"`;}
  function channels(rows){
    const marks=rows.map(r=>{
      const [h,s]=r.hsv, angle=h*Math.PI/180;
      return `<button ${target(r)} tabindex="-1" style="left:${50+Math.cos(angle)*s*.44}%;top:${50+Math.sin(angle)*s*.44}%;background:${rgbCss(r.rgb)}" title="${escapeHtml(r.id)} · ${s?number(h,1)+'°':'无彩色'} / ${number(s,1)}%"></button>`;
    }).join('');
    const angles=rows.map(r=>{
      const [h,s]=r.hsv,hue=s?number(h,1)+'°':'无彩色',sat=number(s,1)+'%';
      return `<button ${target(r,`色相 ${hue} 饱和度 ${sat}`)}><b>${escapeHtml(r.id)}</b><span>${hue}</span><span>${sat}</span></button>`;
    }).join('');
    const table=rows.map(r=>`<button ${target(r,'RGB '+r.rgb.join(' / '))}><b>${escapeHtml(r.id)}</b>${r.rgb.map(n=>`<span style="--channel:${n/255*100}%">${number(n,1)}</span>`).join('')}</button>`).join('');
    const series=state.result.results.slice(1).map((r,i)=>({r,prev:state.result.results[i],d:state.result.matrix[i][i+1]}));
    const max=Math.max(1,...series.map(({d})=>d??0));
    const timeline=series.map(({r,prev,d})=>`<button ${target(r,`与 ${prev.id} 的色差 ${number(d)}`)} title="${escapeHtml(prev.id+' → '+r.id)} · ΔE₀₀ ${number(d)}"><span>${number(d)}</span><i style="height:${(d??0)*64/max}px;background:${r.rgb?rgbCss(r.rgb):'transparent'}"></i><b>${escapeHtml(prev.id+'→'+r.id)}</b></button>`).join('');
    return `<div><h3>RGB 通道 <small>0 – 255</small></h3><div class="rgb-bars">${table}</div></div><div><h3>色相与饱和度 <small>H° · S%</small></h3><div class="hue-view"><div class="hue-plane">${marks}</div><div class="hue-table">${angles}</div></div></div><div><h3>相邻色差 ΔE₀₀ <small>按 ROI 顺序，非时间轴</small></h3><div class="delta-bars">${timeline||'仅一个区域'}</div></div>`;
  }
  let lastResult;
  function refresh(){
    const image=state.asset?.image, teaching=window.ColorLensLesson?.active;
    const ref=window.ColorLensComparison.referenceMetadata;
    const profile=m=>m?.color_management?.label||(m?.has_icc_profile?'ICC 待核验':'未嵌入 ICC · 假定 sRGB');
    photo.querySelector('.results-method').textContent=`CIEDE2000 · D65 / 2° · ${image?profile(image):'sRGB'}`;
    material.firstElementChild.textContent=image?(ref?`左 ${profile(ref)} · 右 `:'')+profile(image):'等待导入';
    material.dataset.warning=String([image,ref].some(m=>m&&m.color_management?.verified!==true));
    const rows=state.result?.results.filter(r=>r.rgb&&r.hsv&&r.status!=='invalid')||[];
    if(lastResult!==state.result){
      lastResult=state.result;
      material.lastElementChild.innerHTML=rows.map(r=>`<button ${target(r)} style="background:${rgbCss(r.rgb)}" title="${escapeHtml(r.id+' · RGB '+r.rgb.join(' / '))}"></button>`).join('');
      chart.innerHTML=rows.length?channels(rows):'';
    }
    chart.hidden=!rows.length||state.tab!=='overview';
    ai.querySelector('h2').textContent=teaching?'DeepSeek 教学助手':'DeepSeek 科研解读';
    ai.querySelector('p').textContent=teaching?'SIMULATED / 教学模拟数据 · 仅发送本次练习的预览内容':state.savedId?'当前快照 · 结果解读、异常排查与报告草稿':'未关联快照 · 原图须单独授权';
    const launch=byId('workbench-photo-ai');
    launch.disabled=state.busy||(!teaching&&!state.result);
    launch.firstElementChild.textContent=teaching?'预览课堂问题':state.savedId?'解读此快照':'保存快照后使用 AI';
    current();
  }
  for(const container of [chart,material])container.addEventListener('click',event=>{
    const button=event.target.closest('[data-measured]');
    if(button&&!state.busy)chooseRoi(button.dataset.measured,true);
  });
  window.ColorLensPrecision={current,refresh};
  refresh();
});

// Shared light for native inputs and other controls not covered by the WebGL portal.
(()=>{
  const selector='button,a.button,summary,select,textarea,input:not([type=hidden]),[role=switch],[role=tab]';
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let frame=0,owner=null,x=0,y=0;
  // An initial pointermove at the same coordinates must not force another layout.
  function paint(box){
    owner.style.setProperty('--lens-x',Math.round(x-box.left)+'px');
    owner.style.setProperty('--lens-y',Math.round(y-box.top)+'px');
  }
  function release(){
    if(!owner)return;
    cancelAnimationFrame(frame);frame=0;
    owner.removeAttribute('data-lens-light');
    owner.style.removeProperty('--lens-x');owner.style.removeProperty('--lens-y');
    owner=null;
  }
  function light(e){
    if(!owner||e.buttons||e.pointerType!=='mouse'||(x===e.clientX&&y===e.clientY))return;
    x=e.clientX;y=e.clientY;
    if(frame)return;
    frame=requestAnimationFrame(()=>{
      frame=0;
      paint(owner.getBoundingClientRect());
    });
  }
  document.addEventListener('pointerenter',e=>{
    const t=e.target;
    if(!(t instanceof HTMLElement)||!t.matches(selector)||e.pointerType!=='mouse'||e.buttons||reduced.matches||document.documentElement.dataset.motion==='reduced'||t.closest(':disabled,[aria-disabled=true],[aria-busy=true],[inert],.image-stage,[data-measured],.studio-color-graph'))return;
    const box=t.getBoundingClientRect();
    release();owner=t;x=e.clientX;y=e.clientY;
    owner.dataset.lensLight='';paint(box);
  },true);
  document.addEventListener('pointermove',light,{passive:true});
  document.addEventListener('pointerleave',e=>{if(e.target===owner)release();},true);
  document.addEventListener('visibilitychange',release);
  reduced.addEventListener('change',release);
  new MutationObserver(release).observe(document.documentElement,{attributes:true,attributeFilter:['data-motion']});
  window.addEventListener('blur',release);
})();
