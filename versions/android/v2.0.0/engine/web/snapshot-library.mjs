import {request} from './transport.mjs';
import {renderSnapshot} from './analysis-view.mjs';
import {revealCards} from './motion.mjs';

const types={photo:'图像显色',comparison:'双图显色对比',instrument:'仪器读数',qpcr:'qPCR / RT-qPCR',elisa:'ELISA 定量'};
const timeFormat=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'});
const dateFormat=new Intl.DateTimeFormat('sv-SE',{dateStyle:'short',timeZone:'Asia/Shanghai'});

function make(tag,text,className){
  const node=document.createElement(tag);
  if(text)node.textContent=text;
  if(className)node.className=className;
  return node;
}

const category=record=>record.comparison?'comparison':record.measurement||record.analysis_type;

export function mountSnapshotLibrary(){
  const page=document.getElementById('records-dialog'),list=document.getElementById('records-list');
  const placeholder=document.getElementById('workspace-loading-rows');
  const tools=make('div',null,'snapshot-library-controls');
  tools.innerHTML='<label>搜索分析快照<input type="search" id="snapshot-search" maxlength="120" placeholder="实验、文件名或记录编号"></label><label>分析类型<select id="snapshot-type"><option value="">全部</option></select></label><button type="button" id="snapshot-compare" class="button primary" disabled data-optic="graph">对比快照 (0/2)</button>';
  const search=tools.querySelector('input'),type=tools.querySelector('select'),compare=tools.querySelector('button');
  for(const [key,label] of Object.entries(types))type.add(new Option(label,key));
  const status=make('p',null,'cloud-status');
  status.setAttribute('role','status');
  const comparison=make('section',null,'snapshot-comparison');
  comparison.hidden=true;
  comparison.setAttribute('aria-labelledby','snapshot-compare-heading');
  const compareHeading=make('h2','快照对比');
  compareHeading.id='snapshot-compare-heading';
  compareHeading.tabIndex=-1;
  const closeComparison=make('button','收起对比','button secondary');
  closeComparison.type='button';
  const compareHeader=make('div',null,'dialog-header');
  compareHeader.append(compareHeading,closeComparison);
  const compareBody=make('div',null,'snapshot-comparison-grid');
  const compareStatus=make('p',null,'cloud-status');
  compareStatus.setAttribute('role','status');
  comparison.append(compareHeader,compareStatus,compareBody);
  list.before(tools,status,comparison);
  list.classList.add('snapshot-timeline');

  let records=[],sequence=0,compareSequence=0;
  const chosen=new Set();

  function resetComparison(){
    compareSequence++;
    comparison.hidden=true;
    compareBody.replaceChildren();
    compareBody.removeAttribute('aria-busy');
    compareStatus.textContent='';
    compare.disabled=chosen.size!==2;
    compare.textContent=`对比快照 (${chosen.size}/2)`;
  }
  closeComparison.onclick=()=>{resetComparison();compare.focus();};

  function rowFor(record){
    const row=make('article',null,'record-row snapshot-card'),image=make('div',null,'snapshot-thumbnail');
    const method=types[category(record)]||'分析快照';
    image.setAttribute('aria-hidden','true');
    for(const rgb of record.colors||[]){
      const swatch=make('span');
      swatch.style.backgroundColor='rgb('+rgb.join(',')+')';
      image.append(swatch);
    }
    if(!image.childElementCount)image.append(make('strong',method));
    if(record.thumbnail){
      const img=make('img');
      img.alt='';img.loading='lazy';img.decoding='async';
      image.dataset.loading='true';
      img.addEventListener('load',()=>delete image.dataset.loading,{once:true});
      img.addEventListener('error',()=>{img.remove();delete image.dataset.loading;},{once:true});
      img.dataset.labSrc='/api/analysis/thumbnail/'+encodeURIComponent(record.id);
      image.append(img);
    }
    const info=make('div',null,'record-main'),title=make('strong',record.name||'未命名快照');
    info.append(title);
    if(record.valid){
      const countLabel=record.analysis_type==='photo'?'个区域':record.measurement==='qpcr'?'行结果':'条读数';
      info.append(make('small',`${method} · ${record.roi_count} ${countLabel} · ${record.simulated?'模拟数据':'实际数据'}`));
      if(record.source_name)info.append(make('small',record.source_name));
      if(record.entry_title){
        const original=make('a','实验 · '+record.entry_title,'snapshot-entry-link');
        original.href='#entry/'+encodeURIComponent(record.entry_id);info.append(original);
      }
    }else info.append(make('small','快照无法读取'));
    const created=new Date(record.created_at),time=make('time',timeFormat.format(created)+' · 北京时间');
    time.dateTime=record.created_at;info.append(time);
    row.append(image,info);
    if(!record.valid)return row;
    const actions=make('div',null,'snapshot-card-actions'),open=make('button','查看快照','button secondary restore-record');
    open.type='button';open.dataset.record=record.id;
    const zip=make('a','下载 ZIP','button secondary');
    zip.href='/api/download/'+encodeURIComponent(record.id);zip.download='';
    const label=make('label',null,'snapshot-compare-choice'),checkbox=make('input');
    checkbox.type='checkbox';checkbox.dataset.compareRecord=record.id;
    checkbox.setAttribute('aria-label','对比 '+title.textContent);
    checkbox.checked=chosen.has(record.id);
    checkbox.disabled=!checkbox.checked&&chosen.size===2;
    checkbox.onchange=()=>{
      if(checkbox.checked)chosen.add(record.id);else chosen.delete(record.id);
      resetComparison();
      for(const input of list.querySelectorAll('[data-compare-record]'))input.disabled=!input.checked&&chosen.size===2;
    };
    label.append(checkbox,document.createTextNode('加入对比'));
    actions.append(open,zip,label);row.append(actions);
    return row;
  }

  function render(){
    const query=search.value.trim().toLocaleLowerCase();
    const visible=records.filter(record=>(!type.value||category(record)===type.value)&&
      (!query||[record.id,record.name,record.entry_title,record.source_name].some(value=>value?.toLocaleLowerCase().includes(query))));
    status.textContent=visible.length===records.length
      ?`最近 ${records.length} 个快照`
      :`显示 ${visible.length} 个，共 ${records.length} 个快照`;
    const nodes=[];
    let previousDate,group;
    for(const record of visible){
      const date=dateFormat.format(new Date(record.created_at));
      if(date!==previousDate){
        const day=make('h2',date,'snapshot-day');
        group=make('section',null,'snapshot-day-group');
        group.append(day);nodes.push(group);previousDate=date;
      }
      group.append(rowFor(record));
    }
    if(!nodes.length){
      const empty=make('div',null,'empty-result');
      empty.append(make('p',records.length?'没有匹配的快照。':'还没有快照。完成分析后可保存到这里。'));
      if(records.length){
        const clearFilters=make('button','清除筛选','button secondary');
        clearFilters.type='button';
        clearFilters.onclick=()=>{
          search.value='';
          type.value='';
          render();
          search.focus();
        };
        empty.append(clearFilters);
      }
      nodes.push(empty);
    }
    list.replaceChildren(...nodes);
  }

  search.oninput=render;
  type.onchange=render;
  compare.onclick=async()=>{
    if(chosen.size!==2)return;
    const ticket=++compareSequence;
    compare.disabled=true;comparison.hidden=false;
    compareBody.replaceChildren();
    compareBody.setAttribute('aria-busy','true');
    compareStatus.textContent='正在读取两份快照的保存值…';
    compareHeading.focus();
    try{
      const pair=await Promise.all([...chosen].map(id=>request('/api/restore',{id})));
      if(ticket!==compareSequence)return;
      const cards=pair.map(record=>{
        const card=make('section',null,'analysis-snapshot');
        renderSnapshot(card,record);
        return card;
      });
      compareBody.replaceChildren(...cards);
      compareStatus.textContent='按选择顺序并排显示两份原快照的保存值。请核对各自的单位与方法。';
    }catch(error){if(ticket===compareSequence)compareStatus.textContent=error.message;}
    finally{
      if(ticket===compareSequence){
        compareBody.removeAttribute('aria-busy');
        compare.disabled=false;
      }
    }
  };

  function clear(){
    sequence++;records=[];chosen.clear();resetComparison();
    list.removeAttribute('aria-busy');
    search.value='';type.value='';status.textContent='';list.replaceChildren();
  }
  return {
    clear,
    async open(){
      const ticket=++sequence;
      search.disabled=type.disabled=compare.disabled=true;
      list.setAttribute('aria-busy','true');
      status.textContent='正在读取分析快照…';
      list.replaceChildren(placeholder.content.cloneNode(true));
      try{
        const result=await request('/api/records');
        if(ticket!==sequence||page.hidden)return;
        records=result;
        const available=new Set(records.filter(record=>record.valid).map(record=>record.id));
        for(const id of chosen)if(!available.has(id))chosen.delete(id);
        resetComparison();
        render();
        revealCards(list,'.snapshot-card');
        search.disabled=type.disabled=false;
        compare.disabled=chosen.size!==2;
      }catch(error){
        if(ticket!==sequence||page.hidden)return;
        status.textContent='';
        list.replaceChildren();
        throw error;
      }finally{
        if(ticket===sequence)list.removeAttribute('aria-busy');
      }
    }
  };
}
