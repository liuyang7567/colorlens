import {request} from './transport.mjs';

const limit=48;
const boxLabel=box=>[box.freezer,box.rack,box.name].join(' / ');
const entryLabel=entry=>entry
  ? `${entry.title} · 编号 ${entry.id} · 版本 ${entry.revision}` : '本批不关联实验';
function cell(tag,text){
  const item=document.createElement(tag);
  item.textContent=text;
  return item;
}

export function openSampleBatch({settings,boxes,source,isCurrent,confirm}){
  if(document.getElementById('sample-batch-dialog')?.open)throw Error('批量建档窗口已经打开。');
  if(!document.querySelector('link[href="/sample-batch.css"]')){
    const link=document.createElement('link');
    link.rel='stylesheet';link.href='/sample-batch.css';
    document.head.append(link);
  }
  const dialog=document.createElement('dialog');
  dialog.id='sample-batch-dialog';
  dialog.setAttribute('aria-labelledby','sample-batch-title');
  dialog.innerHTML=`
    <header><div><h2 id="sample-batch-title">批量建档</h2>
      <p>我的私有样本 · 隔离预览请使用模拟资料 · 编号和单位保存后固定，留空盒位将标记为待定位。</p></div>
      <strong id="sample-batch-count"></strong>
    </header>
    <div class="sb-body">
      <form id="sample-batch-editor" autocomplete="off">
        <div class="sb-link">
          <label>查找个人实验<input id="sample-batch-query" type="search" maxlength="200" placeholder="标题、编号或日期"></label>
          <label>关联实验（全批可选）<select id="sample-batch-entry"></select></label>
          <button class="button secondary" type="button" id="sample-batch-reload">刷新实验</button>
        </div>
        <p id="sample-batch-source" aria-live="polite"></p>
        <details class="sb-common"><summary>共同资料（可选）</summary>
          <div><label>来源<input name="origin" maxlength="200" placeholder="请勿填写身份信息" aria-label="来源"></label>
          <label>批次<input name="batch" maxlength="100" aria-label="批次"></label>
          <label>采集日期<input name="collected_on" type="date" aria-label="采集日期"></label></div>
        </details>
        <div class="sb-toolbar"><h3>逐管登记</h3>
          <small>新增空行沿用上一管的类别和单位</small>
          <button class="button secondary" type="button" id="sample-batch-add">新增空行</button>
        </div>
        <div id="sample-batch-rows"></div>
      </form>
      <section id="sample-batch-review" tabindex="-1" hidden>
        <h3>核对建档清单</h3>
        <p class="sb-target"></p><p class="sb-summary"></p>
        <div class="sb-table-wrap"><table><thead><tr><th>编号</th><th>名称 / 部位</th><th>类别</th><th>初始数量</th><th>冻存位置</th></tr></thead>
          <tbody></tbody></table></div>
      </section>
    </div>
    <p id="sample-batch-message" role="status" aria-live="polite"></p>
    <footer>
      <button class="button secondary" type="button" id="sample-batch-cancel">取消</button>
      <button class="button secondary" type="button" id="sample-batch-edit" hidden>返回修改</button>
      <button class="button secondary" type="button" id="sample-batch-preview">预览清单</button>
      <button class="button primary" type="button" id="sample-batch-save" disabled>确认建档</button>
    </footer>`;
  const get=id=>dialog.querySelector('#sample-batch-'+id);
  const form=get('editor'),review=get('review'),list=get('rows'),add=get('add');
  const search=get('query'),select=get('entry'),refresh=get('reload'),message=get('message');
  const preview=get('preview'),edit=get('edit'),save=get('save'),cancel=get('cancel');
  const locations=new Map(boxes.map(box=>[box.id,boxLabel(box)]));
  let options=new Map(),pending=null,saved=null,busy=false,dirty=false,loading=false;
  const live=()=>dialog.open&&isCurrent();
  const notify=(text='',error=false)=>{
    message.textContent=text;
    message.toggleAttribute('data-error',error);
  };
  function editing(){
    pending=null;
    review.hidden=edit.hidden=save.disabled=true;
    form.hidden=preview.hidden=false;
    notify();
  }
  function changed(){
    dirty=true;
    editing();
  }
  form.oninput=form.onchange=changed;
  form.onsubmit=event=>event.preventDefault();

  // Changing a search or refreshing never silently chooses a new revision,
  // a namesake, or "no link" in place of a previous selection.
  function showEntry(){
    const entry=options.get(select.value);
    const state=get('source');
    state.textContent=select.value==='?'
      ? '请重新选择实验，或明确选择“不关联实验”。'
      : entryLabel(entry);
    state.dataset.state=select.value==='?'?'warning':entry?'linked':'unlinked';
  }
  function fillEntries(selected){
    const query=search.value.trim().toLowerCase();
    const placeholder=new Option('请选择实验或不关联','?');
    placeholder.disabled=true;
    select.replaceChildren(placeholder,new Option('不关联实验',''));
    for(const entry of options.values()){
      if(query&&![entry.title,entry.id,entry.date].some(value=>value.toLowerCase().includes(query)))continue;
      select.add(new Option(`${entry.id.slice(0,8)} · ${entry.title} · ${entry.date} · 版本 ${entry.revision}`,entry.id));
    }
    select.value=selected;
    showEntry();
  }
  async function loadEntries(initial){
    if(busy||loading)return;
    const mustChoose=initial?Boolean(source):Boolean(select.value||search.value);
    loading=select.disabled=search.disabled=refresh.disabled=preview.disabled=true;
    editing();
    search.value='';
    get('source').textContent='正在读取本机实验…';
    try{
      const result=await request('/api/samples/entry-options',{});
      if(!dialog.open)return;
      options=new Map(result.entries.map(entry=>[entry.id,entry]));
      const match=initial&&source&&live()&&options.get(source.id)?.revision===source.revision;
      fillEntries(match?source.id:mustChoose?'?':'');
      if(initial&&source&&!match)notify('来源实验已变化，请核对编号和版本后重新选择。',true);
    }catch(error){
      options.clear();
      fillEntries('?');
      notify('读取个人实验失败，请刷新或明确选择不关联。'+error.message,true);
    }finally{
      loading=select.disabled=search.disabled=refresh.disabled=preview.disabled=false;
    }
  }
  select.onchange=showEntry;
  search.oninput=()=>fillEntries('?');
  refresh.onclick=()=>loadEntries(false);

  function renumber(){
    const count=list.childElementCount;
    get('count').textContent=count+' / '+limit+' 管';
    add.disabled=count>=limit;
    for(const [i,row] of Array.from(list.children).entries()){
      row.setAttribute('aria-label',`第 ${i+1} 管`);
      row.querySelector('strong').textContent=String(i+1).padStart(2,'0');
      const remove=row.querySelector('button');
      remove.setAttribute('aria-label',`删除第 ${i+1} 管`);
      remove.disabled=count===1;
    }
  }
  async function discard(title,description,button){
    if(busy)return false;
    busy=true;
    try{return await confirm(title,description,button);}
    finally{busy=false;}
  }
  function appendRow(){
    if(busy||list.childElementCount>=limit)return;
    const previous=list.lastElementChild;
    const row=document.createElement('div');
    row.className='sb-row';
    row.setAttribute('role','group');
    row.innerHTML=`
      <strong></strong>
      <label>样本编号<input name="code" maxlength="60" required></label>
      <label>名称 / 部位<input name="name" maxlength="120" required></label>
      <label>类别<select name="kind"></select></label>
      <label>初始数量<input name="quantity" inputmode="decimal" maxlength="16" required></label>
      <label>单位<select name="unit"></select></label>
      <label>冻存盒<select name="box_id"><option value="">待定位</option></select></label>
      <label>孔位<input name="slot" maxlength="3" placeholder="如 A1" disabled></label>
      <button type="button" class="button secondary">删除</button>`;
    for(const [key,items,fallback] of [['kind',settings.kinds,'其他'],['unit',settings.units,'支']]){
      const selector='[name="'+key+'"]',control=row.querySelector(selector);
      for(const item of items)control.add(new Option(item,item));
      control.value=previous?.querySelector(selector).value??fallback;
    }
    const box=row.querySelector('[name=box_id]'),slot=row.querySelector('[name=slot]');
    for(const [id,label] of locations)box.add(new Option(label,id));
    box.onchange=()=>{
      slot.value='';
      slot.disabled=!box.value;
      slot.required=Boolean(box.value);
      box.title=locations.get(box.value)||'待定位';
    };
    const remove=row.querySelector('button');
    remove.onclick=async()=>{
      if(busy||list.childElementCount<=1)return;
      if((box.value||Array.from(row.querySelectorAll('input')).some(input=>input.value))
         &&!await discard('删除这管',row.getAttribute('aria-label')+'的输入将从本批清单中移除。',remove))return;
      row.remove();renumber();changed();add.focus();
    };
    list.append(row);
    renumber();
    return row;
  }
  add.onclick=()=>{
    const row=appendRow();
    if(row){changed();row.querySelector('input').focus();}
  };
  appendRow();appendRow();

  function read(){
    const entry=options.get(select.value);
    if(select.selectedIndex<0||select.value&& !entry)throw Error('请核对关联实验，或选择“不关联实验”。');
    const shared=Object.fromEntries(Array.from(form.querySelectorAll('.sb-common input'),input=>[input.name,input.value.trim()]));
    const samples=Array.from(list.children,row=>{
      const item=Object.fromEntries(Array.from(row.querySelectorAll('input,select'),input=>[input.name,input.value.trim()]));
      return {...shared,...item,box_id:item.box_id||null,slot:item.slot.toUpperCase()||null};
    });
    return entry?{samples,entry_id:entry.id,entry_revision:entry.revision}:{samples};
  }
  function showPlan(result){
    const {samples,entry}=result,shared=samples[0];
    const placed=samples.filter(item=>item.box_id).length;
    review.querySelector('.sb-target').textContent=entry
      ? `逐管关联至 ${entryLabel(entry)}` : entryLabel(null);
    review.querySelector('.sb-summary').textContent=[
      `${samples.length} 管`,`已指定位置 ${placed} 管`,`待定位 ${samples.length-placed} 管`,
      shared.origin&&'来源 '+shared.origin,shared.batch&&'批次 '+shared.batch,
      shared.collected_on&&'采集日期 '+shared.collected_on
    ].filter(Boolean).join(' · ');
    const body=review.querySelector('tbody');
    body.replaceChildren();
    for(const sample of samples){
      const row=document.createElement('tr');
      const position=sample.box_id?locations.get(sample.box_id)+' / '+sample.slot:'待定位';
      for(const value of [sample.code,sample.name,sample.kind,sample.quantity+' '+sample.unit,position]){
        row.append(cell('td',value));
      }
      body.append(row);
    }
    form.hidden=preview.hidden=true;
    review.hidden=edit.hidden=save.disabled=false;
    dialog.querySelector('.sb-body').scrollTop=0;
    notify('请逐管核对。确认后一次写入本机台账，任一冲突将整批取消。');
  }
  async function send(commit){
    if(busy||loading||saved||commit!==Boolean(pending)||!dialog.open)return;
    let restoreFocus=null;
    try{
      if(!live())throw Error('样本页或来源实验已变化，请取消后重新打开。');
      if(!commit&&!form.reportValidity())return;
      const data=read(),snapshot=JSON.stringify(data);
      if(commit&&pending.snapshot!==snapshot)throw Error('清单已变化，请重新预览。');
      busy=dialog.inert=true;
      notify(commit?'正在登记本批样本…':'正在核对编号、盒位与实验版本…');
      if(commit){
        saved=await request('/api/samples/create-batch',{...data,key:pending.key});
        dialog.close();
        return;
      }
      const result=await request('/api/samples/create-preview',data);
      if(!live()||JSON.stringify(read())!==snapshot||result.entry?.id!==data.entry_id||
         result.entry?.revision!==data.entry_revision||result.samples.length!==data.samples.length||!result.key){
        throw Error('预览与当前选择不符，请核对后重新预览。');
      }
      pending={snapshot,key:result.key};
      showPlan(result);
    }catch(error){
      editing();restoreFocus=preview;
      notify(error.message,true);
    }finally{
      busy=dialog.inert=false;
      if(dialog.open)(pending?review:restoreFocus)?.focus({preventScroll:true});
    }
  }
  edit.onclick=()=>{editing();preview.focus();};
  preview.onclick=()=>send(false);
  save.onclick=()=>send(true);
  async function close(){
    if(busy||saved)return;
    if(!dirty||await discard('放弃本批输入','取消建档将清空本次填写的所有样本，台账保持不变。',cancel))dialog.close();
  }
  cancel.onclick=close;
  dialog.oncancel=event=>{event.preventDefault();void close();};
  const guardUnload=event=>{
    if(dialog.open&&dirty&&!saved){event.preventDefault();event.returnValue='';}
  };
  window.addEventListener('beforeunload',guardUnload);
  return new Promise(resolve=>{
    dialog.onclose=()=>{window.removeEventListener('beforeunload',guardUnload);dialog.remove();resolve(saved);};
    document.body.append(dialog);
    dialog.showModal();
    list.querySelector('input').focus();
    void loadEntries(true);
  });
}
