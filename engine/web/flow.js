(() => {
  'use strict';
  const $=id=>document.getElementById(id),root=document.documentElement;
  const prefs=window.ColorLensWorkbenchPreferences,store=prefs.storage;
  const book=()=>window.ColorLensNotebook;
  const project=()=>window.ColorLensProjectWorkbench;
  const view=()=>root.dataset.workspaceView;
  const short=id=>id?.slice(0,8)||'';
  const api=async url=>{await window.ColorLensCloud.ready;return window.ColorLensCloud.api(url)};
  const currentEntry=()=>view()==='plate-review'?window.ColorLensPlateReview?.context?.().entryId:book().getEntry()?.id;
  const message=e=>toast(e.message||'未能读取资料，请重试。',true);
  const run=fn=>Promise.resolve().then(fn).catch(message);
  const el=(tag,cls,text)=>{
    const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;
  };
  function action(text,fn,cls='flow-item'){
    const b=el('button',cls,text);b.type='button';b.onclick=()=>run(fn);return b;
  }
  function row(title,detail,fn){
    const b=action('',fn);
    b.append(el('strong','',title),el('small','',detail));
    return b;
  }
  const stamp=t=>t?new Date(t).toLocaleString('zh-CN',{hour12:false,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
  let index={projects:[],entries:[]},seq=0,chooserTicket=0,selected='',lookup='',ready=false;
  let recents=[];
  try{recents=JSON.parse(store.get('flow-history')||'[]').filter(id=>/^[a-f0-9]{32}$/.test(id)).slice(0,8)}catch{}
  function lookupEntry(id){return index.entries.find(e=>e.id===id)}
  function preferredProject(){
    const e=lookupEntry(currentEntry()),last=store.get('flow-project');
    if(view()==='notebook'&&!currentEntry()&&window.ColorLensBridge)return window.ColorLensBridge.scope();
    if(e)return e.projects.includes(last)?last:e.projects.length===1?e.projects[0]:'';
    if(currentEntry())return '';
    return index.projects.some(p=>p.id===last)?last:'';
  }
  function setTab(section){
    if(!['overview','subjects','review'].includes(section))return;
    root.dataset.flowTab=section;
    const page=$('project-workbench-page');
    const parts=[...page.querySelectorAll(':scope > .project-workbench-columns,:scope > .project-review-card')];
    parts.forEach((part,i)=>part.hidden=i!==['overview','subjects','review'].indexOf(section));
    page.querySelectorAll('[data-section]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.section===section)));
    $('pwb-observe').hidden=section!=='subjects';
    $('pwb-open-plate-review').hidden=section!=='overview';
    $('project-workbench-heading').textContent={overview:'课题工作台',subjects:'个体与观察',review:'课题复盘'}[section];
    page.querySelector('.project-workbench-header p').textContent={
      overview:'关联已有实验，保留每次方案修订。',
      subjects:'先登记个体，再按实验记录观察。未观察和正常分开保存。',
      review:'选择实验、个体和事件，在本机整理可追溯的复盘。'
    }[section];
    window.ColorLensResearch?.updateNavigation();
    window.scrollTo({top:0});
  }
  function projectChanged(detail){
    if(detail?.project)store.set('flow-project',detail.project.id);
    if(ready)sync();
  }
  async function openEntry(id,projectId){
    if(!/^[a-f0-9]{32}$/.test(id))throw Error('实验编号无效。');
    const ok=await book().openEntry(id);
    if(!ok||view()!=='notebook'||book().getEntry()?.id!==id)return false;
    if(projectId)store.set('flow-project',projectId);
    sync();return true;
  }
  function navigate(id){
    return run(async()=>{
      if(id==='plate-review'){
        const entryId=currentEntry();
        return window.ColorLensPlateReview.open(entryId?{entryId}:{});
      }
      return project().open({section:id});
    });
  }
  function status(){
    if(!ready)return;
    const output=$('flow-status'),state=$('note-save-state'),plate=window.ColorLensPlateReview?.context?.();
    const phase=view()==='project-workbench'?(project().hasDirtyInput()?'pending':'local'):
      view()==='plate-review'?(plate?.busy?'working':plate?.dirty?'pending':'local'):
      view()==='notebook'&&book().getEntry()?state.dataset.phase:'local';
    const isolated=window.desktopLab?.demo?'模拟体验':'隔离预览';
    const text={working:'处理中',pending:'未保存',saved:'已保存',error:'保存失败',local:isolated}[phase]||isolated;
    if(output.textContent!==text)output.textContent=text;
    output.dataset.phase=phase;
    output.title=phase==='local'?'独立本机资料库 · 仅用于试用':view()==='notebook'?state.textContent:text;
    const glasses=$('ls-status');
    $('flow-glasses').textContent=glasses?.classList.contains('online')?'眼镜在线':'眼镜未连接';
  }
  function heading(){
    const id=currentEntry(),pwb=view()==='project-workbench';
    const item=lookupEntry(id);
    const p=pwb?project().detail()?.project:index.projects.find(p=>p.id===preferredProject());
    const note=book().getEntry();
    const title=note?.id===id&&id?note.data.title:item?.title;
    const label=p?.title||(!id&&preferredProject()==='-'?'独立实验':id&&item?.projects.length>1?'多个课题':id?'独立实验':'选择课题');
    const caption=id?(title||'核对实验中')+' · '+short(id):'选择实验';
    $('flow-project').textContent=label;
    $('flow-entry').textContent=caption;
    $('flow-select').title=label+(p?' · '+short(p.id):'')+' / '+caption+'  (Ctrl + K)';
    $('flow-select').dataset.entryId=id||'';
    $('flow-select').dataset.projectId=p?.id||'';
    status();
  }
  function recent(){
    const list=$('flow-recent-list');list.replaceChildren();
    for(const id of recents){
      const e=lookupEntry(id);if(!e)continue;
      const b=row(e.title,e.date+' · '+short(id),()=>openEntry(id));
      b.dataset.entryId=id;list.append(b);
    }
    if(!list.childElementCount)list.append(el('p','flow-muted','打开过的实验会留在这里。'));
  }
  function drawChooser(){
    const q=lookup.trim().toLocaleLowerCase();
    const match=(...fields)=>fields.join(' ').toLocaleLowerCase().includes(q);
    const projects=$('flow-projects'),entries=$('flow-entries');
    projects.replaceChildren();entries.replaceChildren();
    function filter(id,title,count){
      const b=action('',()=>{selected=id;drawChooser();$('flow-projects').querySelector('[aria-pressed=true]')?.focus()});
      b.append(el('strong','',title),el('small','',count));
      b.dataset.projectId=id;b.setAttribute('aria-pressed',String(id===selected));projects.append(b);
    }
    filter('*','全部实验',String(index.entries.length));
    filter('-','独立实验',String(index.entries.filter(e=>!e.projects.length).length));
    for(const p of index.projects)if(p.id===selected||match(p.title,p.id)||index.entries.some(e=>e.projects.includes(p.id)&&match(e.title,e.id,e.date))){
      filter(p.id,p.title,short(p.id));
    }
    const p=index.projects.find(x=>x.id===selected);
    const list=index.entries.filter(e=>(selected==='*'||(selected==='-'?!e.projects.length:e.projects.includes(selected)))&&
      match(e.title,e.id,e.date,...index.projects.filter(x=>e.projects.includes(x.id)).map(x=>x.title)));
    for(const e of list){
      const b=row(e.title,[e.date||'无日期',short(e.id),e.status==='complete'?'已锁定':'进行中'].join('  ·  '),()=>{
        $('flow-chooser').close();
        return openEntry(e.id,p?.id);
      });
      b.dataset.entryId=e.id;b.setAttribute('aria-pressed',String(currentEntry()===e.id));entries.append(b);
    }
    if(!list.length)entries.append(el('p','flow-muted',q?'没有匹配的实验。':'此课题尚未关联实验。'));
    $('flow-open-project').textContent=p?'进入所选课题':'课题工作台';
    $('flow-open-project').disabled=selected==='-';
    $('flow-choice-count').textContent='实验 · '+list.length;
  }
  async function choose(){
    if(!ready||document.querySelector('dialog[open]'))return;
    const token=++chooserTicket,dlg=$('flow-chooser');
    lookup='';$('flow-query').value='';
    $('flow-projects').replaceChildren();$('flow-entries').replaceChildren(el('p','flow-muted','正在读取本机实验…'));
    $('flow-open-project').disabled=true;$('flow-query').disabled=true;
    dlg.showModal();
    try{
      const result=await api('/api/flow/index');
      if(token!==chooserTicket||!dlg.open)return;
      index=result;
      selected=(view()==='project-workbench'?project().detail()?.project.id:preferredProject())||'*';
      drawChooser();$('flow-query').disabled=false;$('flow-query').focus();
    }catch(e){if(token===chooserTicket){dlg.close();message(e)}}
  }
  const observation={normal:'正常',abnormal:'异常',unobserved:'未观察'};
  function renderLinks(detail){
    const container=$('flow-record');
    container.replaceChildren();
    const title=el('div','flow-related-head');
    title.append(el('h2','','实验关联'),el('small','',short(detail.entry.id)));
    const parts=[
      ['samples','样本与冻存',s=>[s.code,[s.freezer,s.rack,s.name,s.slot].filter(Boolean).join(' / ')||'待定位',()=>book().openPage('samples',s.id)]],
      ['plates','检测板',s=>[s.plate_label,'版本 '+s.revision,()=>window.ColorLensPlateReview.open({entryId:detail.entry.id,reviewId:s.id})]],
      ['bookings','设备预约',s=>[s.code,stamp(s.starts_at)+' · '+(s.started_at&&s.status==='confirmed'?'使用中':{confirmed:'已预约',completed:'已完成',cancelled:'已取消'}[s.status]),async()=>{
        await book().openPage('equipment',s.device_id);
        if(view()!=='equipment'||!location.hash.endsWith(s.device_id))return;
        const d=new Date(s.starts_at);d.setMinutes(d.getMinutes()-d.getTimezoneOffset());
        const week=$('equipment-week');$('equipment-booking-state').value='all';week.value=d.toISOString().slice(0,10);week.dispatchEvent(new Event('change'));
        document.querySelector('[data-booking-id="'+s.id+'"]')?.scrollIntoView({block:'center'});
      }]],
      ['usage','库存领用',s=>[s.code+' · '+s.quantity+' '+s.unit,stamp(s.created_at),async()=>{
        await book().openPage('inventory','lot/'+s.lot_id);
        if(view()==='inventory'&&location.hash.endsWith(s.lot_id))document.querySelector('[data-usage-id="'+s.id+'"]')?.scrollIntoView({block:'center'});
      }]],
      ['snapshots','分析快照',s=>[s.name||'分析快照',stamp(s.created_at),()=>book().openPage('snapshot',s.id)]],
      ['observations','个体观察',s=>[s.label+' · '+observation[s.status],stamp(s.actual_at)+' '+(s.description||s.note||''),()=>project().open({section:'subjects',projectId:s.project_id})]]
    ];
    const list=el('div','flow-related-list');list.hidden=true;
    for(const [key,label,describe] of parts){
      const items=detail[key]||[];
      const b=action('',()=>{
        const active=b.getAttribute('aria-expanded')==='true';
        title.querySelectorAll('button').forEach(c=>c.setAttribute('aria-expanded','false'));
        b.setAttribute('aria-expanded',String(!active));list.hidden=active;
        list.replaceChildren();
        if(active)return;
        if(!items.length)list.append(el('span','flow-muted','本实验暂时没有关联的'+label+'。'));
        for(const s of items){
          const [name,meta,fn]=describe(s);
          const link=row(name,meta,()=>{
            if(book().getEntry()?.id!==detail.entry.id)throw Error('实验已切换，请刷新后再试。');
            return fn();
          });
          link.dataset.objectId=s.id;list.append(link);
        }
      },'flow-link');
      b.append(el('span','',label),el('b','',String(items.length)));
      b.dataset.links=key;b.setAttribute('aria-expanded','false');title.append(b);
    }
    container.append(title,list);
  }
  async function sync(){
    if(!ready)return;
    const token=++seq,id=currentEntry(),editor=id&&view()==='notebook';
    heading();
    if(!editor||$('studio-notes')?.dataset.entryId!==id)$('studio-notes').hidden=true;
    if(editor){
      recents=[id,...recents.filter(key=>key!==id)].slice(0,8);
      store.set('flow-history',JSON.stringify(recents));
      $('flow-record').replaceChildren(el('span','flow-muted','正在核对实验关联…'));
    }
    try{
      const [next,links]=await Promise.all([api('/api/flow/index'),editor?api('/api/flow/links?entry='+id):null]);
      if(seq!==token||id!==currentEntry())return;
      index=next;heading();recent();
      if(links&&view()==='notebook'&&links.entry.id===id){renderLinks(links);$('studio-notes').dataset.entryId=id}
      window.ColorLensBridge?.sync({index,links,recents});
    }catch(e){if(seq===token){if(editor)$('flow-record').replaceChildren(action('重新读取实验关联',sync));message(e)}}
  }
  function mount(){
    if(window.desktopLab?.demo){
      root.dataset.previewLab='demo';
      document.title='镜析 ColorLens 3 · Flow 隔离预览 4 · 模拟体验';
    }
    const top=document.querySelector('.topbar');
    const trigger=action('',choose,'flow-select');trigger.id='flow-select';
    trigger.setAttribute('aria-haspopup','dialog');trigger.setAttribute('aria-keyshortcuts','Control+K');
    trigger.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7V5h7l2 3h9v3M3 7v12h16l3-8H6l-3 8"/></svg><span id="flow-project"></span><i aria-hidden="true">›</i><strong id="flow-entry"></strong><kbd>Ctrl K</kbd>';
    top.querySelector('.breadcrumb').before(trigger);
    const save=el('span','flow-status');save.id='flow-status';save.setAttribute('role','status');
    trigger.after(save);
    const glass=action('眼镜未连接',()=>$('nav-optics').click(),'flow-glasses');glass.id='flow-glasses';
    save.after(glass);
    const theme=action('',()=>prefs.setTheme(root.dataset.workbenchTheme==='dark'?'light':'dark'),'flow-theme');
    theme.title='切换明暗主题';theme.setAttribute('aria-label',theme.title);theme.id='flow-theme';
    theme.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14a8.5 8.5 0 0 1-10-10A8.5 8.5 0 1 0 20 14Z"/></svg>';
    top.querySelector('.topbar-right').append(theme);
    const dlg=el('dialog','flow-chooser');dlg.id='flow-chooser';dlg.setAttribute('aria-labelledby','flow-picker-title');
    dlg.innerHTML='<header><h2 id="flow-picker-title">切换课题与实验</h2><button type="button" aria-label="关闭" class="flow-close">×</button></header><input type="search" id="flow-query" aria-label="搜索课题或实验" placeholder="按课题、实验名称、日期或编号搜索" autocomplete="off"><div class="flow-pane"><section><h3>课题</h3><div id="flow-projects"></div></section><section><h3 id="flow-choice-count">实验</h3><div id="flow-entries"></div></section></div><footer><button type="button" class="button secondary" id="flow-open-project">课题工作台</button><span>选择实验后打开记录</span></footer>';
    document.body.append(dlg);
    dlg.querySelector('.flow-close').onclick=()=>dlg.close();
    $('flow-open-project').onclick=()=>{dlg.close();run(()=>project().open({projectId:selected==='*'?undefined:selected}))};
    $('flow-query').oninput=ev=>{lookup=ev.target.value;drawChooser()};
    $('flow-query').onkeydown=ev=>{
      if(ev.isComposing)return;
      if(ev.key==='ArrowDown')$('flow-entries').querySelector('button')?.focus();
      if(ev.key==='Enter'&&$('flow-entries').querySelectorAll('button').length===1)$('flow-entries').querySelector('button')?.click();
    };
    document.querySelectorAll('.flow-tabs button').forEach(b=>b.onclick=()=>setTab(b.dataset.section));
    const nav=$('workbench-navigation');
    const history=el('details','flow-recent');history.innerHTML='<summary>最近打开</summary><div id="flow-recent-list"></div>';
    nav.prepend(history);
    const scroll=el('div','flow-scroll');
    for(const item of nav.querySelectorAll('.flow-recent,details:not([data-group="system"])'))scroll.append(item);
    nav.prepend(scroll);
    const other=action('全部功能',()=>$('workspace-command-open').click(),'flow-more');other.title='全部功能';other.setAttribute('aria-label','全部功能');
    other.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>';
    nav.append(other);
    const opacity=$('flow-opaque');
    opacity.checked=store.get('flow-opaque')==='true';root.dataset.opaque=String(opacity.checked);
    opacity.onchange=()=>{root.dataset.opaque=String(opacity.checked);store.set('flow-opaque',String(opacity.checked))};
    const scenes=new MutationObserver(sync);
    scenes.observe(root,{attributes:true,attributeFilter:['data-workspace-view']});
    const observer=new MutationObserver(()=>{status();if(view()==='notebook')heading()});
    for(const id of ['note-save-state','ls-status','pwb-project-save-state'])if($(id))observer.observe($(id),{subtree:true,characterData:true,childList:true,attributes:true});
    document.addEventListener('colorlens:plate-context',sync);
    $('project-workbench-page').addEventListener('input',()=>queueMicrotask(status));
    ready=true;
    sync();
  }
  window.ColorLensFlow={navigate,choose,heading,openEntry:(...args)=>run(()=>openEntry(...args)),setTab,projectChanged,preferredProject,sync};
  document.addEventListener('DOMContentLoaded',mount);
})();
