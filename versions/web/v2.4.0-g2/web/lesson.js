// Two in-memory sessions, one renderer and one measurement pipeline.
document.addEventListener('DOMContentLoaded', () => {
  'use strict';
  const root=byId('analysis-view'), cloud=window.ColorLensCloud, comparison=window.ColorLensComparison;
  const studio=window.ColorLensStudio, samples=window.ColorLensPhotoSamples;
  const lesson=document.createElement('section');
  lesson.id='lesson';
  lesson.hidden=true;
  lesson.setAttribute('aria-label','模拟实验课堂');
  const steps=[
    ['实验目的','比较五个模拟样本与对照的颜色距离。','同图比较可减少拍摄条件差异。','对照 ROI 是色差的参照点。','色差不等于浓度，也不代表统计显著性。'],
    ['样本选择','选中一个样本，在检查器中核对对照。','一个样本可以关联多个 ROI。','S 是样本编号，R 是区域编号；排除的样本不参加测量。','同一样本的多个区域不等于独立重复。'],
    ['图像与 ROI','检查右图选框，在 ROI 页调整边界。','外框定位区域，内框限定采样范围。','边缘内缩按选区尺寸计算，可在属性中调整。','避开容器边缘、液面和反光。'],
    ['颜色分析','按「开始分析」，核对有效像素与质量。','RGB 逐通道取中位数；Lab 先逐像素转换再取中位数。','HSV 的 H 是色相角，S 是饱和度，V 是明度。','饱和或像素不足时，先检查内框与曝光。'],
    ['结果解读','切换样本，对照色差矩阵和色相环。','ΔE₀₀ 衡量两种 Lab 颜色之间的距离。','L* 表示明度，a* 和 b* 分别表示绿红、蓝黄方向。','顺序趋势不是时间变化，模拟结果不能替代实测。']
  ];
  lesson.innerHTML=`<div class="lesson-rail"><strong>SIMULATED / 教学模拟数据</strong><nav aria-label="五步教学">${steps.map(([name],i)=>`<button data-step="${i}">${i+1} ${name}</button>`).join('')}</nav></div>
    <div class="lesson-body"><div><h2></h2><p></p><small></small></div><div><output id="lesson-feedback"></output><div class="lesson-actions"><button class="button secondary" id="lesson-back">上一步</button><button class="button primary" id="lesson-next">下一步</button></div></div></div>`;
  byId('photo-workspace').prepend(lesson);
  let research=null, teaching=null, step=0, active=false, navigating=false;
  const fields=()=>[...root.querySelectorAll('#photo-workspace :is(input,textarea,select),[id^=experiment-],#shared-experiment-name')].filter(e=>e.id&&e.matches('input:not([type=file]),textarea,select'));
  const labels=['image-provenance','image-filename','image-size','source-badge','inset-label','analysis-status','roi-undo-message'];
  const buttons=()=>[...lesson.querySelectorAll('[data-step]')];
  function capture(){
    return {data:{...state},views:studio.capture(),comparison:comparison.capture(),undo:[...undoHistory],redo:[...redoHistory],
      fields:fields().map(e=>[e,e.value,e.checked]),labels:labels.map(id=>[id,byId(id).textContent]),editing:samples.editing,
      notice:byId('demo-notice').querySelector('span:nth-child(2)').cloneNode(true),noticeHidden:byId('demo-notice').hidden,
      tab:document.querySelector('.inspector-tabs [aria-selected=true]')?.id,removed:!byId('roi-undo-bar').hidden,
      details:[...root.querySelectorAll('details')].map(el=>[el,el.open])};
  }
  function resume(session){
    Object.assign(state,session.data);
    undoHistory.splice(0,undoHistory.length,...session.undo);
    redoHistory.splice(0,redoHistory.length,...session.redo);
    comparison.resume(session.comparison);
    canvas.width=state.image?.naturalWidth||1;
    canvas.height=state.image?.naturalHeight||1;
    studio.load(state.image);
    byId('stage-loading').hidden=Boolean(state.image);
    byId('demo-notice').hidden=session.noticeHidden;
    byId('demo-notice').classList.toggle('real',!state.asset?.simulated);
    byId('demo-notice').querySelector('span:nth-child(2)').replaceWith(session.notice.cloneNode(true));
    byId('source-badge').classList.toggle('neutral',!state.asset?.simulated);
    samples.reset(session.editing);
    setMode(state.mode);
    setTool(state.tool);
    byId('zoom-label').textContent=state.zoom==='original'?'1:1':Math.round(state.zoom*100)+'%';
    for(const [el,value,checked] of session.fields){el.value=value;if(el.type==='checkbox')el.checked=checked;}
    setBusy(false);
    renderAll();
    for(const [el,value,checked] of session.fields){
      if(el.value!==value)el.value=value;
      if(el.type==='checkbox')el.checked=checked;
    }
    for(const [el,open] of session.details)el.open=open;
    for(const [id,value] of session.labels)byId(id).textContent=value;
    byId('roi-undo-bar').hidden=!session.removed;
    byId(session.tab)?.click();
    byId('result-tab-'+state.tab)?.click();
    studio.resume(session.views);
    refresh();
  }
  function display(value){
    active=value;
    root.dataset.session=value?'teaching':'research';
    lesson.hidden=!value;
    cloud.switchPhotoSession(value);
  }
  async function enter(){
    if(active||state.busy||state.path!=='photo')return;
    if(state.drag)return toast('请先完成当前拖动。');
    research=capture();
    if(teaching){display(true);resume(teaching);teaching=null;return;}
    // Keep the research UI intact until the independent lesson image is ready.
    setBusy(true,'载入课堂…');
    cloud.switchPhotoSession(true);
    try {
      const data=await api('/api/demo',{});
      display(true);
      comparison.resume(null);
      state.tab='overview';
      state.assayId='generic';
      for(const el of fields()){
        if(el.id.startsWith('experiment-')||el.id.startsWith('studio-sample-')||el.id==='sample-search')el.value='';
      }
      byId('inset-range').value=10;
      byId('minimum-pixels').value=400;
      byId('clipping-threshold').value=5;
      byId('experiment-name').value='SIMULATED / 教学模拟数据';
      await loadAsset(data);
      setMode('teaching');
      studio.resume(null);
    }catch(error){
      navigating=false;
      display(false);
      resume(research);
      research=null;
      toast(error.message,true);
      return;
    }finally{
      setBusy(false);
      if(active){byId('result-tab-overview').click();byId('inspector-tab-samples').click();refresh();}
    }
  }
  function leave(){
    if(!active||state.busy||state.drag)return;
    window.ColorLensTutor?.close();
    teaching=state.asset?.simulated&&state.mode==='teaching'?capture():null;
    display(false);
    const session=research;
    research=null;
    resume(session);
  }
  function refresh(){
    if(!active)return;
    if(navigating&&!state.busy){navigating=false;queueMicrotask(leave);return;}
    const valid=state.rois.filter(r=>samples.included(r.id));
    const ready=valid.length>1&&valid.some(r=>r.id===state.control);
    const row=state.result?.results.find(r=>r.id===state.selected);
    const measured=state.result?.results.some(r=>r.id!==state.control&&Number.isFinite(r.delta_e));
    const unlocked=!ready?1:measured?4:3;
    step=Math.min(step,unlocked);
    const [,guide,principle,parameter,caution]=steps[step];
    buttons().forEach((button,i)=>{
      button.disabled=state.busy||i>unlocked;
      if(i===step)button.setAttribute('aria-current','step');else button.removeAttribute('aria-current');
    });
    lesson.querySelector('h2').textContent=guide;
    lesson.querySelector('p').textContent=principle+' '+parameter;
    lesson.querySelector('small').textContent='注意：'+caution;
    const feedback=[`模拟样本 ${samples.groups().length} 个 · 本页独立练习`,ready?`已选 ${state.selected||'无'} · 对照 ${state.control}`:'请选定对照和至少一个比较区域',`${valid.length} 个参与测量的 ROI · 内缩 ${byId('inset-range').value}%`,state.result?`可用 ${state.result.results.filter(r=>r.status!=='invalid').length} / ${valid.length} 个区域${measured?'':' · 请复核'}`:'等待本轮测量',row?.rgb?`${row.id} · RGB ${row.rgb.join(' / ')} · ΔE₀₀ ${number(row.delta_e)}`:'请选择可用区域'];
    byId('lesson-feedback').textContent=feedback[step];
    byId('lesson-back').disabled=state.busy||step===0;
    byId('lesson-next').disabled=state.busy||step===unlocked&&step<4;
    byId('lesson-next').textContent=step===4?'返回科研':'下一步';
  }
  function go(index){
    if(index>4){leave();return;}
    step=index;
    refresh();
    if(step===1||step===2){window.ColorLensResearch.revealSection('regions-heading');byId(step===1?'inspector-tab-samples':'inspector-tab-regions').click();}
    if(step===4){byId('inspector-tab-samples').click();byId('result-tab-overview').click();}
  }
  buttons().forEach((btn,i)=>btn.onclick=()=>go(i));
  byId('lesson-back').onclick=()=>go(step-1);
  byId('lesson-next').onclick=()=>go(step+1);
  window.ColorLensLesson={enter,leave,refresh,get active(){return active;},get step(){return step;},
    readings(){
      if(!active||!state.asset?.simulated||state.busy)throw new Error('请先进入教学并等待测量结束。');
      const rows=(state.result?.results||[]).map(({id,rgb,lab,hsv,pixels,delta_e,status})=>({id,rgb,lab,hsv,pixels,delta_e,status}));
      return {session:state.asset.image_id,simulated:true,step:step+1,control_id:state.control,rows};
    },
    leaveForNavigation(){if(active||research){if(state.busy)navigating=true;else leave();}}};
});
