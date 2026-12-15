import {request} from './transport.mjs';

export function mountAiWorkspace(){
  const page=document.createElement('section');page.id='ai-page';page.className='workspace-page';page.hidden=true;page.tabIndex=-1;page.setAttribute('aria-labelledby','ai-page-title');
  page.innerHTML = `
    <header class="dialog-header">
      <div><h1 id="ai-page-title">AI 分析</h1><p>用 DeepSeek 解读结果、排查异常或起草实验报告。</p></div>
      <a class="button secondary" href="#notebook">返回我的实验</a>
    </header>
    <div class="ai-workspace-body">
      <section class="ai-entry-panel">
        <h2>选择实验记录</h2>
        <div class="cloud-actions ai-search-row">
          <label class="ai-entry-search">搜索我的实验<input id="ai-entry-search" type="search" maxlength="200" placeholder="输入标题、正文或标签…"></label>
          <button id="ai-entry-refresh" type="button" class="button secondary" data-optic="find">搜索</button>
        </div>
        <label>当前账号的实验<select id="ai-entry-select" disabled><option value="">正在读取…</option></select></label>
        <p id="ai-entry-status" class="cloud-status" role="status"></p>
        <div class="cloud-actions" id="ai-entry-pagination" hidden>
          <button id="ai-entry-prev" class="button secondary" disabled data-optic="back">上一页</button>
          <button id="ai-entry-next" class="button secondary" disabled data-optic="next">下一页</button>
        </div>
        <div class="cloud-actions"><button id="ai-entry-open" class="button primary" disabled data-optic="graph">打开 AI 助手</button><a class="button secondary" href="#notebook">去记录实验</a></div>
      </section>
      <section class="ai-conversation" aria-label="分析与追问">
        <div id="ai-workbench" class="ai-workbench"></div>
        <div id="ai-workbench-empty" class="ai-conversation-empty">
          <div class="ai-start-heading">
            <h2>开始一次实验分析</h2>
            <p>选好分析类型和实验，预览本次发送的资料。</p>
          </div>
          <div class="ai-start-actions" role="group" aria-label="选择分析类型">
            <button type="button" class="button secondary" aria-pressed="true" data-ai-start-task="full">完整复盘</button>
            <button type="button" class="button secondary" aria-pressed="false" data-ai-start-task="interpret">结果解读</button>
            <button type="button" class="button secondary" aria-pressed="false" data-ai-start-task="anomaly">异常排查</button>
            <button type="button" class="button secondary" aria-pressed="false" data-ai-start-task="report">报告草稿</button>
          </div>
          <section class="ai-recent" aria-labelledby="ai-recent-heading">
            <h3 id="ai-recent-heading">最近更新的实验</h3>
            <p id="ai-recent-status" role="status">正在读取最近实验…</p>
            <ul id="ai-recent-list" aria-busy="true"></ul>
            <button type="button" class="button secondary" id="ai-recent-retry" hidden data-optic="sync">重新读取最近实验</button>
          </section>
        </div>
      </section>
      <aside class="ai-service-details">
        <h2>服务状态</h2><p id="ai-service-status" class="cloud-status" role="status">正在检查服务端配置…</p><button type="button" class="button secondary" id="ai-service-retry" hidden data-optic="sync">重新检查服务</button>
        <h2>发送前确认</h2><p>选择文字、数值快照或图片，预览内容并授权本次发送。图片需要单独授权。AI 草稿保存在实验记录旁，可随时核对原始结果。</p>
      </aside>
    </div>`;
  document.querySelector('main').append(page);
  const element=id=>page.querySelector('#'+id),search=element('ai-entry-search'),select=element('ai-entry-select'),status=element('ai-entry-status'),launch=element('ai-entry-open');
  const recentList=element('ai-recent-list'),recentStatus=element('ai-recent-status'),recentRetry=element('ai-recent-retry');
  const taskButtons=[...page.querySelectorAll('[data-ai-start-task]')];
  let task='full',opening=false;
  let offset=0,sequence=0,recentSequence=0,preferred=null,assistant;

  function selectTask(value){
    task=value;
    taskButtons.forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.aiStartTask===value)));
  }
  taskButtons.forEach(button=>{button.onclick=()=>selectTask(button.dataset.aiStartTask);});

  function renderRecent(entries){
    const rows=entries.slice(0,3).map(entry=>{
      const item=document.createElement('li');
      const button=document.createElement('button');
      const title=document.createElement('strong');
      const details=document.createElement('small');
      button.type='button';
      button.className='button secondary';
      title.textContent=entry.data.title;
      details.textContent=`${entry.data.date} · ${entry.data.status==='complete'?'已完成':'进行中'}`;
      button.append(title,details);
      button.onclick=()=>openExperiment(entry.id);
      item.append(button);
      return item;
    });
    recentList.replaceChildren(...rows);
    recentList.removeAttribute('aria-busy');
    recentStatus.hidden=rows.length>0;
    recentStatus.textContent=rows.length?'':'还没有实验记录。';
    if(document.activeElement===recentRetry) (recentList.querySelector('button')||element('ai-entry-refresh')).focus();
    recentRetry.hidden=true;
  }

  async function list(){
    const ticket=++sequence;
    const keyword=search.value.trim();
    const recentTicket=offset===0&&!keyword?++recentSequence:0;
    let listLoaded=false;
    launch.disabled=true;select.disabled=true;element('ai-entry-prev').disabled=true;element('ai-entry-next').disabled=true;status.textContent='正在读取当前账号的实验…';
    if(recentTicket){
      recentList.setAttribute('aria-busy','true');
      recentStatus.hidden=false;
      recentStatus.textContent=recentList.childElementCount?'正在更新最近实验…':'正在读取最近实验…';
    }
    try{
      const query=new URLSearchParams({q:keyword,offset:String(offset)}),result=await request('/api/notebook?'+query);
      listLoaded=true;
      if(recentTicket&&recentTicket===recentSequence) renderRecent(result.entries);
      if(ticket!==sequence)return;
      select.replaceChildren(new Option('请选择一条实验记录',''));
      for(const entry of result.entries)select.add(new Option(entry.data.title+' · '+entry.data.date+' · '+(entry.data.status==='complete'?'已完成':'进行中'),entry.id));
      if(preferred&&!result.entries.some(entry=>entry.id===preferred)){
        const entry=await request('/api/notebook/entry/'+preferred);
        if(ticket!==sequence)return;
        if(!entry.deleted)select.add(new Option(entry.data.title+' · 当前选择',entry.id));
      }
      select.value=preferred||'';preferred=null;select.disabled=select.options.length<2;launch.disabled=!select.value;
      element('ai-entry-prev').disabled=offset===0;element('ai-entry-next').disabled=offset+40>=result.total;
      element('ai-entry-pagination').hidden = offset === 0 && result.total <= 40;
      status.textContent=result.total?`找到 ${result.total} 条实验 · 本页 ${result.entries.length} 条`:keyword?'没有找到匹配的实验，请修改搜索条件。':'暂无实验。请先记录实验或在分析工具中保存一次结果，再回来选择。';
    }catch(error){
      if(!listLoaded&&recentTicket&&recentTicket===recentSequence){
        recentList.removeAttribute('aria-busy');
        recentStatus.textContent=recentList.childElementCount?'最近实验更新失败。以下为上次读取的记录。':'暂时无法读取最近实验。';
        recentRetry.hidden=false;
      }
      if(ticket!==sequence)return;
      select.replaceChildren(new Option('读取失败，请搜索 / 刷新重试',''));
      status.textContent=error.message;
    }
  }
  select.onchange=()=>{launch.disabled=!select.value;};
  const refresh=()=>{offset=0;preferred=null;return list();};
  element('ai-entry-refresh').onclick=refresh;search.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.isComposing&&event.keyCode!==229){event.preventDefault();refresh();}});
  recentRetry.onclick=()=>{search.value='';search.dispatchEvent(new Event('change'));refresh();};
  element('ai-entry-prev').onclick=()=>{offset=Math.max(0,offset-40);list();};element('ai-entry-next').onclick=()=>{offset+=40;list();};
  async function openExperiment(id){
    if(!id||opening)return;
    opening=true;
    launch.disabled=true;
    try{await window.ColorLensNotebook.openPage('ai',id);}
    catch(error){status.textContent=error.message;}
    finally{opening=false;launch.disabled=!select.value;}
  }
  launch.onclick=()=>openExperiment(select.value);
  let serviceTicket=0;
  async function service(){
    const ticket=++serviceTicket;
    element('ai-service-retry').hidden=true;
    element('ai-service-status').textContent='正在检查服务端配置…';
    try{
      const result=await request('/api/ai/status',{});
      if(ticket!==serviceTicket)return;
      const state=result.configured?'服务端已配置 DeepSeek':'服务端尚未配置 DeepSeek，请联系管理员';
      const support=result.supports_images===true?' · 支持图片':result.supports_images===false?' · 支持文字和数值':'';
      element('ai-service-status').textContent=`${state} · ${result.model}${support} · 今日账号 ${result.user_used}/${result.user_limit} 次，全站 ${result.global_used}/${result.global_limit} 次（UTC 日期）。`;
    }
    catch(error){if(ticket!==serviceTicket)return;element('ai-service-status').textContent='服务状态读取失败。'+error.message;element('ai-service-retry').hidden=false;}
  }
  element('ai-service-retry').onclick=service;
  return {
    connect(value){assistant=value;},
    refreshService:service,
    leave(){sequence++;recentSequence++;serviceTicket++;selectTask('full');assistant?.close('inline');},
    closeModal(){assistant?.close('modal');},
    reset(){
      sequence++;recentSequence++;serviceTicket++;
      assistant?.close();
      selectTask('full');
      recentList.replaceChildren();
      recentList.removeAttribute('aria-busy');
      recentStatus.hidden=false;
      recentStatus.textContent='';
      recentRetry.hidden=true;
      select.replaceChildren(new Option('请选择一条实验记录',''));
      select.disabled=true;launch.disabled=true;
    },
    async open(id,snapshotId){
      assistant?.close('inline');
      offset=0;preferred=id||window.ColorLensNotebook.getEntry()?.id||null;search.value='';
      search.dispatchEvent(new Event('change'));
      await Promise.all([list(),service(),id && assistant?.openInline(id,snapshotId,task)]);
    }
  };
}
