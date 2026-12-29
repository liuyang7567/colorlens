(() => {
  'use strict';
  const $=id=>document.getElementById(id), root=document.documentElement;
  const book=()=>window.ColorLensNotebook, flow=()=>window.ColorLensFlow;
  const view=()=>root.dataset.workspaceView;
  const api=async(path,payload)=>{await window.ColorLensCloud.ready;return window.ColorLensCloud.api('/api/'+path,payload)};
  const error=e=>toast(e.message||'无法读取本机记录，请重试。',true);
  const run=fn=>Promise.resolve().then(fn).catch(error);
  const el=(tag,cls,text)=>{
    const node=document.createElement(tag);
    if(cls)node.className=cls;if(text!=null)node.textContent=text;
    return node;
  };
  const glyphs={
    note:'M6 3h14v18H6zM3 7h5M3 12h5M3 17h5M11 8h5M11 12h5M11 16h3',
    lines:'M4 6l1.5 1.5L8 4M11 6h9M4 13l1.5 1.5L8 11M11 13h9M4 20l1.5 1.5L8 18M11 20h9',
    graph:'M3 3v17h18M6 14l5-6 4 3 6-7',
    grid:'M4 4h16v16H4zM4 10h16M4 15h16M10 4v16M15 4v16',
    photo:'M3 7h4l2-3h6l2 3h4v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
    pen:'M13 6l5 5M4 15L16 3l5 5L9 20l-6 1z',
    arrow:'M4 12h16m-7-7 7 7-7 7',next:'M9 5l7 7-7 7',
    vial:'M14 3l7 7M15 4 4 15a3.6 3.6 0 0 0 5 5L20 9M9 10l5 5',
    pin:'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    target:'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0M12 1v3M12 20v3M1 12h3M20 12h3',
    box:'M3 6l9-4 9 4v12l-9 4-9-4zM3 6l9 4 9-4M12 10v12M8 4l9 4',
    calendar:'M3 5h18v16H3zM7 3v5M17 3v5M3 10h18',
    folder:'M3 7V5h7l2 3h9v3M3 7v12h16l3-8H6l-3 8',
    pulse:'M2 12h5l3-8 4 16 3-8h5',
    eye:'M2 12q10-16 20 0-10 16-20 0M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0'
  };
  function icon(name){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.classList.add('st-icon');
    const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',glyphs[name]);svg.append(path);return svg;
  }
  function action(text,fn,symbol,cls='studio-text'){
    const node=el('button',cls,text);node.type='button';if(symbol)node.prepend(icon(symbol));
    node.onclick=()=>run(fn);return node;
  }
  const short=id=>id.slice(0,8);
  const localDate=(offset=0)=>{const d=new Date();d.setDate(d.getDate()+offset);return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10)};
  const stamp=t=>new Date(t).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
  let boardToken=0,scope='',span=14,selectedBox='',selectedSample='',pending=null,lastEntry='';
  const methods={qpcr:'qPCR',od:'常规读数',elisa:'ELISA',image:'显色分析'};
  const current=id=>view()==='notebook' && book().getEntry()?.id===id && !book().getEntry().deleted;
  const home=()=>view()==='notebook' && !book().getEntry();
  function select(options,selected,label,change){
    const n=el('select','st-select');n.setAttribute('aria-label',label);
    for(const [key,text] of options)n.append(new Option(text,key,false,key===selected));
    n.onchange=()=>change(n.value);return n;
  }
  function section(title){
    const part=el('section','st-part'),head=el('header','st-head');
    head.append(el('h2','',title));part.append(head);return [part,head];
  }
  // Keep labels and circular markers at a legible pixel size even on ultrawide displays.
  const chartSize=new ResizeObserver(([item])=>{
    const {width,height}=item.contentRect;
    if(!width||!height)return;
    const svg=item.target;
    for(const t of svg.querySelectorAll('text,circle')){
      const x=t.getAttribute('x')||t.getAttribute('cx'),y=t.getAttribute('y')||t.getAttribute('cy');
      t.setAttribute('transform','translate('+x+' '+y+') scale('+(696/width)+' '+(154/height)+') translate(-'+x+' -'+y+')');
    }
  });
  function drawChart(rows,sampleMap){
    const [s,h]=section('实验动态');
    const range=el('div','st-range');
    for(const days of [7,14,30]){
      const b=action(days+' 天',()=>{span=days;s.replaceWith(drawChart(rows,sampleMap))});
      b.setAttribute('aria-pressed',String(span===days));range.append(b);
    }
    h.append(range);
    const points=Array.from({length:span},(_,i)=>localDate(i+1-span)).map(date=>{
      const records=rows.filter(r=>r.date===date);
      return {date,count:records.length,samples:new Set(records.flatMap(r=>sampleMap.get(r.id)||[])).size};
    });
    const max=Math.max(3,...points.flatMap(p=>[p.count,p.samples])),unit=Math.ceil(max/3);
    const legend=el('div','st-legend');
    const graph=document.createElementNS('http://www.w3.org/2000/svg','svg');
    graph.setAttribute('viewBox','0 0 696 154');graph.setAttribute('preserveAspectRatio','none');
    graph.setAttribute('role','img');graph.setAttribute('aria-label','按实验日期统计实验数和每天关联的不同样本数');
    const x=i=>26+647*i/(span-1),y=v=>127-36*v/unit;
    let markup='<defs>';
    for(const [name,color] of [['count','#04a799'],['samples','#8263da']]){
      markup+='<linearGradient id="st-'+name+'" x2="0" y2="1"><stop stop-color="'+color+'" stop-opacity=".21"/><stop offset="1" stop-color="'+color+'" stop-opacity=".015"/></linearGradient>';
    }
    markup+='</defs>';
    for(let i=0;i<=3;i++){
      markup+='<path d="M26 '+y(i*unit)+'H674" stroke="var(--line)" stroke-dasharray="3 3"/><text x="16" y="'+(y(i*unit)+4)+'" text-anchor="end">'+(i*unit)+'</text>';
    }
    const interval=Math.ceil((span-1)/7);
    points.forEach((p,i)=>{
      if(i===span-1||(!(i%interval)&&i<span-interval))markup+='<text x="'+x(i)+'" y="149" text-anchor="middle">'+(i===span-1?'今天':p.date.slice(5).replace('-','/'))+'</text>';
    });
    for(const [key,label,total] of [['count','实验记录',points.reduce((s,v)=>s+v.count,0)],['samples','关联样本',new Set(rows.filter(r=>r.date>=points[0].date&&r.date<=points.at(-1).date).flatMap(r=>sampleMap.get(r.id)||[])).size]]){
      const pill=el('span','st-dot '+key,label);pill.append(el('b','',total));legend.append(pill);
      let path='M'+x(0)+' '+y(points[0][key]);
      points.slice(1).forEach((p,i)=>{
        const mid=(x(i)+x(i+1))/2;
        path+=' C'+mid+' '+y(points[i][key])+' '+mid+' '+y(p[key])+' '+x(i+1)+' '+y(p[key]);
      });
      markup+='<g class="st-series '+key+'"><path d="'+path+' V127 H26Z" fill="url(#st-'+key+')"/><path d="'+path+'" fill="none" stroke="currentColor" stroke-width="2.2"/>';
      points.forEach((p,i)=>{
        markup+='<circle cx="'+x(i)+'" cy="'+y(p[key])+'" r="3" fill="var(--paper)" stroke="currentColor"><title>'+p.date+' · '+label+' '+p[key]+'</title></circle>';
      });
      markup+='</g>';
    }
    // The only interpolated values are numeric counts, ISO calendar days and local constants.
    graph.innerHTML=markup;
    chartSize.disconnect();chartSize.observe(graph);
    const caption=el('small','st-chart-help','按实验日期统计，关联样本总数已去重');
    legend.append(caption);
    s.append(legend,graph);s.classList.add('st-chart');return s;
  }
  function drawBox(data,entry){
    const [s,h]=section('冻存定位');s.classList.add('st-freezer');
    h.append(action('样本与冻存 ↗',()=>book().openPage('samples')));
    const {samples,boxes,links}=data;
    const ids=new Set(links.filter(l=>l.entry_id===entry?.id).map(l=>l.sample_id));
    const focus=samples.find(item=>ids.has(item.id)&&item.box_id);
    const box=boxes.find(b=>b.id===selectedBox)||boxes.find(b=>b.id===focus?.box_id)||
      boxes.find(b=>samples.some(item=>item.box_id===b.id))||boxes[0];
    if(!box){
      const empty=el('div','st-empty');empty.append(icon('box'),el('h3','','还没有冻存盒'),el('p','','登记冻存盒和样本后，可以在这里按孔位查找样本与来源实验。'),action('登记样本',()=>book().openPage('samples'),'vial','button secondary'));
      s.append(empty);return s;
    }
    const placed=samples.filter(item=>item.box_id===box.id),slotMap=new Map(placed.map(v=>[v.slot,v]));
    const kinds=[...new Set(placed.map(item=>item.kind))].sort();
    const tone=kind=>({'血清/血浆':'mint','组织':'amber','蛋白':'violet','核酸':'blue','细胞':'rose','菌株':'lime'}[kind]||'slate');
    const picker=el('div','st-box-pick');
    const chooseBox=select(boxes.map(b=>[b.id,b.name+' · '+b.freezer+' / '+b.rack]),box.id,'切换冻存盒',id=>{
      selectedBox=id;selectedSample='';s.replaceWith(drawBox(data,entry));
    });
    chooseBox.title=chooseBox.selectedOptions[0].textContent;picker.append(icon('pin'),chooseBox);s.append(picker);
    const scroll=el('div','st-wells'),grid=el('div','st-grid'),key=el('div','st-key'),info=el('div','st-info');
    grid.style.gridTemplateColumns='14px repeat('+box.columns+', minmax(24px,1fr))';grid.append(el('span'));
    for(let col=1;col<=box.columns;col++)grid.append(el('span','',String(col).padStart(2,'0')));
    function inspect(item){
      selectedSample=item?.id||'';
      grid.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.sampleId===selectedSample)));
      info.replaceChildren();
      if(!item){info.append(el('p','','这个盒子还没有样本。'));return}
      const row=el('div','st-sample-line'),where=el('b','',item.slot);where.prepend(icon('target'));
      row.append(el('h3','',item.code),el('span','st-chip',item.kind),where);
      const desc=el('p','',item.quantity+' '+item.unit+'　'+item.name+(item.status!=='active'?' · 已归档':''));
      const sourceIds=new Set(links.filter(l=>l.sample_id===item.id).map(l=>l.entry_id));
      const matches=data.entries.filter(e=>sourceIds.has(e.id));
      const source=matches.find(e=>e.id===entry?.id)||matches[0];
      const open=source?action(source.title,()=>openEntry(source),'note','st-source'):el('small','st-source','未关联实验');
      if(source){open.title='打开关联实验 · '+source.title+' · '+short(source.id);open.dataset.entryId=source.id}
      const ops=el('div','st-ops');
      const details=action('样本详情',()=>book().openPage('samples',item.id),'vial','button secondary');details.id='st-detail';details.dataset.sampleId=item.id;
      ops.append(details);
      if(matches.length>1){
        const pick=select(matches.map(e=>[e.id,e.title+' · '+short(e.id)]),source.id,'关联实验',id=>run(()=>openEntry(matches.find(e=>e.id===id))));
        pick.title='切换关联实验';ops.append(pick);
      }else if(source)ops.append(action('打开实验',()=>openEntry(source),'note','button st-soft'));
      info.append(row,desc,open,ops);
    }
    for(let r=0;r<box.rows;r++){
      const a=String.fromCharCode(65+r);grid.append(el('span','',a));
      for(let c=1;c<=box.columns;c++){
        const slot=a+c,item=slotMap.get(slot);
        const dot=item?action('',()=>inspect(item),null,'st-bead '+tone(item.kind)):el('span','st-bead');
        dot.title=slot+' · '+(item?item.code+' '+item.kind:'空位');
        if(item){dot.dataset.sampleId=item.id;dot.setAttribute('aria-label',dot.title)}
        grid.append(dot);
      }
    }
    for(const kind of kinds)key.append(el('span','st-dot '+tone(kind),kind));
    key.append(el('small','',placed.length+' / '+box.rows*box.columns+' 已用'));
    scroll.append(grid);s.append(scroll,key,info);
    inspect(placed.find(v=>v.id===selectedSample)||placed.find(v=>ids.has(v.id))||placed[0]);
    return s;
  }

  async function openEntry(row){
    if(!home()||!row)return false;
    return flow().openEntry(row.id,row.projects.includes(scope)?scope:row.projects.length===1?row.projects[0]:undefined);
  }
  async function withEntry(row,operation){
    if(await openEntry(row)&&current(row.id))return operation(row.id);
  }
  function render(data,recents){
    const {entries,projects,notes}=data,container=$('studio-home');
    const filters=[['','全部课题与实验'],...projects.map(p=>[p.id,p.title+' · '+short(p.id)]),['-','独立实验']];
    if(!filters.some(([id])=>scope===id))scope='';
    const rows=entries.filter(r=>scope==='-'?!r.projects.length:!scope||r.projects.includes(scope));
    const project=projects.find(p=>p.id===scope);
    const sampleMap=new Map(),noteMap=new Map();
    for(const {entry_id:key,sample_id:id} of data.links){
      if(!sampleMap.has(key))sampleMap.set(key,[]);
      sampleMap.get(key).push(id);
    }
    for(const n of notes){
      if(!noteMap.has(n.entry_id))noteMap.set(n.entry_id,[]);
      noteMap.get(n.entry_id).push(n);
    }
    const active=recents.map(id=>rows.find(r=>r.id===id&&r.status==='draft')).find(Boolean)||rows.find(r=>r.status==='draft');
    if(lastEntry!==active?.id){selectedBox=selectedSample='';lastEntry=active?.id}
    const heading=document.querySelector('#notebook-dashboard .notebook-heading');
    heading.querySelector('h1').textContent=project?.title||(scope==='-'?'独立实验':'科研工作台');
    const meta=heading.querySelector('p');
    const picker=select(filters,scope,'筛选工作台课题',id=>{
      scope=id;selectedBox=selectedSample='';render(data,recents);flow().heading();
    });
    picker.id='st-scope';
    const count=rows.filter(r=>r.status==='draft').length;
    meta.replaceChildren(icon('folder'),picker,el('span','',rows.length+' 条实验'),el('span','st-chip',count+' 进行中'),el('span','',rows.length-count+' 已完成'));
    if(project)meta.append(action('查看方案 ↗',()=>window.ColorLensProjectWorkbench.open({projectId:project.id,section:'overview'})));
    const left=el('div','st-left');
    const [hero,h]=section('继续实验');
    const switcher=action('切换实验',()=>flow().choose(),'note');switcher.append(icon('next'));h.append(switcher);
    const body=el('div','st-feature'),badge=el('span','st-symbol'),title=el('div','st-summary');
    badge.append(icon('note'));body.append(badge,title);
    if(active){
      const group=project||projects.find(p=>p.id===active.projects[0]);
      const heading=el('h3','',active.title),metaLine=el('p','',[active.date,group?(active.projects.length>1?active.projects.length+' 个课题':group.title):'独立实验',short(active.id)].join('　·　'));
      heading.title=active.title;metaLine.title=metaLine.textContent;title.append(heading,metaLine);
      const open=action('打开记录',()=>openEntry(active),null,'button primary');
      open.id='st-continue';open.dataset.entryId=active.id;open.append(icon('arrow'));body.append(open);
      const tools=el('div','st-quick');
      const shortcut=(label,symbol,fn)=>tools.append(action(label,()=>withEntry(active,fn),symbol));
      shortcut('补记检测','pen',id=>window.ColorLensAssayNotes.open(id));
      shortcut('照片读数','photo',photo);
      shortcut('排板与复核','grid',id=>window.ColorLensPlateReview.open({entryId:id}));
      shortcut('仪器分析','graph',id=>enterInstrument(id));
      const reserve=action('预约仪器',()=>book().openPage('equipment'),'calendar');
      reserve.id='st-reserve';tools.append(reserve);
      hero.append(body,tools);
    }else{
      title.append(el('h3','',rows.length?'当前实验都已完成':'从第一条实验开始'),el('p','','使用专项模板建立记录，或新建一条自由笔记。'));
      body.append(action('选择模板',()=>book().openPage('templates'),'lines','button secondary'));hero.append(body);
    }
    const [recent,head]=section('最近记录');
    head.append(action('全部实验 ›',()=>{$('note-search').focus({preventScroll:true});document.querySelector('.notebook-library').scrollIntoView({block:'start'})}));
    const records=rows.filter(r=>r!==active).slice(0,4);
    for(const r of records){
      const assays=noteMap.get(r.id)||[],ids=sampleMap.get(r.id)||[];
      const kind=ids.length?'vial':assays.length?'pulse':r.status==='complete'?'lines':'note';
      const item=action('',()=>openEntry(r),null,'st-record');
      const symbol=el('span','st-symbol '+kind);symbol.append(icon(kind));
      const status=r.status==='complete'?'已完成':'进行中';
      const label=ids.length?ids.length+' 份样本':assays.length?assays.length+' 条检测':status;
      const stampDate=new Date(r.updated_at);
      const trigger=el('strong','',r.title);
      item.dataset.entryId=r.id;
      item.title=[r.title,r.template||'自由笔记',status,short(r.id)].join(' · ');
      const subject=el('span','st-subject');
      subject.append(trigger);
      if(status!==label)subject.append(el('small',r.status==='complete'?'st-done':'st-ongoing',status));
      item.append(symbol,subject,el('span','st-tag',r.template?.replace(/(实验)?记录$/,'')||'自由笔记'),el('span','st-chip',label),
        el('time','',(stampDate.toDateString()===new Date().toDateString()?'今天 ':stampDate.toLocaleDateString('zh-CN',{month:'2-digit',day:'2-digit'})+' ')+stamp(r.updated_at)),icon('next'));
      recent.append(item);
    }
    if(!records.length)recent.append(el('p','st-hint','新建或修改的其他实验会按最近更新时间排列。'));
    left.append(hero,recent,drawChart(rows,sampleMap));
    const panel=el('div','st-panes');
    panel.append(left,drawBox(data,active));
    container.replaceChildren(panel);container.dataset.ready='true';
  }

  const sameAnalysis=id=>view()==='analysis'&&book().analysisLink().entry_id===id;
  function family(){
    return state.path==='photo'?'image':state.assayId==='qpcr'?'qpcr':window.ColorLensElisa?.active()?'elisa':'od';
  }
  function detach(message){
    pending=null;
    const box=$('studio-binding');
    if(!box)return;
    box.replaceChildren();box.hidden=!message;
    if(message)box.append(el('span','',message));
  }
  function checkTransfer(){
    if(!pending)return;
    if(!sameAnalysis(pending.entryId))return detach();
    if(pending.method!==family()||pending.assay!==state.assayId)detach('分析方法已变更，原补记保留。新快照不再自动关联该补记。');
  }
  function bindStatus(note){
    const box=$('studio-binding');
    box.hidden=false;box.replaceChildren(icon('note'),el('span','','归档后关联补记 · '+note.title+' · '+short(note.id)+' · '+methods[note.method]),
      action('取消关联',()=>detach('已取消自动关联，实验归属保持不变。')));
  }
  async function enterInstrument(entryId,method){
    if(!current(entryId))throw Error('当前实验已切换，请重新打开。');
    await book().flush();
    if(!current(entryId)||!await book().showAnalysisPath('instrument')||!sameAnalysis(entryId))return false;
    if(!method)return true;
    let id=state.assayId;
    if(method==='qpcr')id='qpcr';
    else if(id==='qpcr'||(method==='elisa'&&$('elisa-selector').hidden))id='il6';
    if(id!==state.assayId&&!await window.ColorLensMethods.requestAssay(id))return false;
    if(!sameAnalysis(entryId)||!await window.ColorLensMethods.openPath('instrument')||!sameAnalysis(entryId))return false;
    if(method!=='qpcr'){
      const mode=$('elisa-mode'),value=method==='elisa'?'curve':'od';
      if(mode.value!==value){mode.value=value;mode.dispatchEvent(new Event('change',{bubbles:true}))}
    }
    return sameAnalysis(entryId)&&family()===method;
  }
  async function continueAssay({entryId,noteId,method,revision}){
    if(!current(entryId)||!['od','qpcr','elisa'].includes(method))return false;
    const {entry,note}=await api('assay-notes/detail/'+noteId+'?entry='+entryId);
    if(!current(entryId)||entry.status!=='draft'||note.snapshot_id||note.revision!==revision||
       note.id!==noteId||note.entry_id!==entryId||note.method!==method)throw Error('补记或实验状态已变化，请重新打开。');
    if(book().analysisLink().entry_id===entryId&&($('instrument-csv').value.trim()||window.ColorLensQpcr.hasInput()||window.ColorLensElisa.hasInput())){
      if(!await book().confirmAction('继续核对读数','本实验已有读数。请核对读数来源，归档后会将新的同方法快照关联到「'+note.title+'」。'))return false;
    }
    if(!await enterInstrument(entryId,method)){
      if(sameAnalysis(entryId))await book().openEntry(entryId);
      return false;
    }
    pending={entryId,noteId,revision,method,assay:state.assayId,entryRevision:book().analysisLink().entry_revision};
    bindStatus(note);return true;
  }
  async function archived(saved){
    checkTransfer();
    const item=pending;if(!item)return;
    const link=book().analysisLink();
    const message='快照已保存，补记尚未关联。请从原实验的专项检测中核对快照。';
    if(saved.entry_id!==item.entryId||link.entry_revision!==item.entryRevision+1||!saved.id){detach(message);return}
    pending=null;
    try{
      await window.ColorLensAssayNotes.bind({...item,entryRevision:link.entry_revision,snapshotId:saved.id});
      if(!pending&&sameAnalysis(item.entryId))detach('快照已保存并关联原补记 · '+short(item.noteId));
    }catch(e){
      if(!pending&&sameAnalysis(item.entryId))detach(message+' '+e.message);
      toast(message,true);
    }
  }
  async function photo(id){
    if(await enterInstrument(id))window.ColorLensReadingPhoto.open();
  }
  function editor({entry}){
    const box=$('studio-notes');box.hidden=false;
    const locked=book().getEntry().data.status!=='draft';
    $('studio-add-note').hidden=$('studio-photo').hidden=locked;
    $('studio-add-note').onclick=()=>run(async()=>{
      if(!current(entry.id))return;
      await book().flush();
      if(current(entry.id))await window.ColorLensAssayNotes.open(entry.id);
    });
    $('studio-photo').onclick=()=>run(()=>photo(entry.id));
    window.ColorLensAssayNotes.mount($('flow-assay-notes'),entry.id);
    window.ColorLensReadingHistory.mount($('studio-readings'),entry.id);
  }
  async function newFromTemplate(record){
    if($('studio-new')||record.archived)return;
    const route=location.hash;
    const {projects}=await api('flow/index');
    if($('studio-new')||location.hash!==route)return;
    const dialog=el('dialog','st-dialog');dialog.id='studio-new';dialog.setAttribute('aria-labelledby','st-new-heading');
    dialog.innerHTML='<form><h2 id="st-new-heading">从模板新建实验</h2><p id="st-description"></p><label>实验标题<input id="st-title" maxlength="200" required></label><div class="st-form-pair"><label>实验日期<input type="date" id="st-date" required></label><label id="st-owner">归属课题</label></div><label class="st-check"><input type="checkbox" id="st-copy"> 同时另存一份个人模板</label><label hidden id="st-copy-label">个人模板名称<input id="st-copy-title" maxlength="100"></label><p id="st-errors" role="status"></p><footer><button type="button" class="button secondary">取消</button><button type="submit" class="button primary">创建并打开实验</button></footer></form>';
    document.body.append(dialog);
    const form=dialog.querySelector('form'),buttons=form.querySelectorAll('button');
    const {title,fields,steps}=record.definition;
    $('st-description').textContent=title+' · v'+record.revision+'　'+fields.length+' 个字段 · '+steps.length+' 项检查';
    $('st-title').value=title;$('st-date').value=localDate();
    const owner=select([['','独立实验'],...projects.map(p=>[p.id,p.title+' · '+short(p.id)])],scope||flow().preferredProject(),'归属课题',()=>{});
    owner.id='st-project';$('st-owner').append(owner);
    const copy=$('st-copy'),name=$('st-copy-title');
    name.value=(title+' · 个人版').slice(0,100);
    copy.onchange=()=>{$('st-copy-label').hidden=!copy.checked;name.required=copy.checked};
    let busy=false;
    buttons[0].onclick=()=>dialog.close();dialog.oncancel=e=>{if(busy)e.preventDefault()};
    dialog.onclose=()=>dialog.remove();
    form.onsubmit=async ev=>{
      ev.preventDefault();if(busy)return;
      const project=projects.find(p=>p.id===owner.value);
      const data={template_ref:{id:record.id,revision:record.revision},title:$('st-title').value.trim(),date:$('st-date').value,
        project_id:project?.id,project_revision:project?.revision,copy_title:copy.checked?name.value.trim():undefined};
      if(!data.title){$('st-errors').textContent='请填写实验标题。';return}
      busy=true;form.inert=true;
      try{
        await book().flush();
        if(location.hash!==route||!dialog.open)throw Error('页面已变化，未创建实验。');
        const entry=await api('flow/create',data);
        dialog.close();
        if(location.hash===route&&await flow().openEntry(entry.id,project?.id))return;
        toast('实验已创建，请从工作台打开 · '+short(entry.id));
      }catch(e){
        if(dialog.open)$('st-errors').textContent=e.message;else error(e);
      }finally{busy=false;form.inert=false}
    };
    dialog.showModal();$('st-title').select();
  }
  function sync({links,recents}){
    const ticket=++boardToken;
    if(view()!=='analysis')detach();
    if(links&&current(links.entry.id)){editor(links);return}
    $('studio-notes').hidden=true;
    if(!home())return;
    run(async()=>{
      const data=await api('flow/board');
      if(ticket!==boardToken||!home())return;
      render(data,recents);
    });
  }
  function init(){
    const bar=el("div","st-bar");
    const title=document.querySelector('#notebook-dashboard .notebook-heading>div:first-child');
    const seal=el('span','p4-seal');seal.setAttribute('aria-hidden','true');
    seal.append(icon('pulse'));title.prepend(seal);
    $("flow-select").before(bar);bar.append($("flow-select"),$("flow-status"),$("flow-glasses"));
    const strip=el('div','st-binding');strip.id='studio-binding';strip.hidden=true;$('analysis-context').after(strip);
    const mark=el('div','st-spectrum');mark.setAttribute('aria-hidden','true');document.body.prepend(mark);
    const db=$('desktop-db');
    if(db){db.title='打开本机实验库';db.setAttribute('aria-label',db.title)}
    const theme=document.querySelector('.brand img');theme.src='/studio-mark.svg';
    $('studio-add-note').prepend(icon('pen'));$('studio-photo').prepend(icon('photo'));
    document.addEventListener('change',()=>queueMicrotask(checkTransfer));
    new MutationObserver(checkTransfer).observe($('analysis-context-label'),{childList:true,subtree:true});
  }
  function revisionAdded(id,from,to){
    if(pending?.entryId===id&&pending.entryRevision===from)pending.entryRevision=to;
  }
  window.ColorLensBridge={sync,revisionAdded,archived,newFromTemplate,continueAssay,checkTransfer,scope:()=>scope};
  document.addEventListener('DOMContentLoaded',init);
})();
