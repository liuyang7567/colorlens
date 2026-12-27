(() => {
  'use strict';
  const base='/api/assay-notes/';
  const valid=id=>typeof id==='string' && /^[a-f0-9]{32}$/.test(id);
  const notebook=()=>window.ColorLensNotebook;
  const mounts=new Map();
  let dialog,title,context,body,status,actions,closeButton,session;
  const api=async (path,data)=>{
    await window.ColorLensCloud.ready;
    return window.ColorLensCloud.api(base+path,data);
  };
  function element(tag,cls,value){
    const node=document.createElement(tag);
    if(cls)node.className=cls;
    if(value!=null)node.textContent=value;
    return node;
  }
  function button(label,fn,primary=false){
    const node=element('button','an-button'+(primary?' an-primary':''),label);
    node.type='button';
    node.onclick=fn;
    return node;
  }
  function stamp(value){
    return value ? new Date(value).toLocaleString('zh-CN',{hour12:false,year:'numeric',month:'2-digit',day:'2-digit',
      hour:'2-digit',minute:'2-digit'}) : '未填写';
  }
  function localTime(value){
    const d=new Date(value);
    return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
  }
  const slot=(b,asOf=Date.now())=>[b.name,b.code,stamp(b.starts_at)+' – '+stamp(b.ends_at),
    b.status==='cancelled'?'已取消':b.status==='completed'?'已归还':b.started_at?'使用中':
      b.ends_at<asOf?'已过期，未登记使用':'预约计划'].join(' · ');
  function usage(b){
    if(!b)return '可直接补记。预约和使用登记不会代填检测时间。';
    if(b.status==='cancelled')return '此时段已取消，仅保留原关联。';
    const start=b.actual_start || b.started_at;
    return [b.location,start ? '登记使用 '+stamp(start)+(b.actual_end?' – '+stamp(b.actual_end):' 起') :
      '仅关联计划，尚未登记使用。'].filter(Boolean).join(' · ');
  }
  const shotLabel=s=>[s.name||'分析快照',stamp(s.created_at),s.simulated?'模拟数据':'',s.id.slice(0,8)].filter(Boolean).join(' · ');
  function checkEntry(id){
    if(!valid(id))throw Error('请先选择实验。');
    const inNotebook=document.documentElement.dataset.workspaceView==='notebook';
    if(session?.inNotebook && session.entryId===id && !inNotebook && !session.handoff)
      throw Error('已离开原实验，请保留当前输入并重新核对。');
    if(inNotebook && notebook()?.getEntry){
      const current=notebook().getEntry();
      if(!current || current.id!==id || current.deleted)throw Error('当前实验已切换或移除，请重新打开。');
    }
  }
  function notify(error){
    const message=error?.message||'操作失败，请核对记录。';
    if(typeof window.toast==='function')window.toast(message,true);
    else if(typeof toast==='function')toast(message,true);
    else console.warn(message);
  }
  function live(s){return session===s && dialog.open}
  function finish(s){
    if(!live(s))return;
    session=null;
    dialog.close();
    body.replaceChildren();
    actions.replaceChildren();
  }
  async function cancel(){
    const s=session;
    if(!s || s.writing || s.confirming)return;
    if(s.dirty){
      s.confirming=true;
      try{
        const confirm=notebook()?.confirmAction;
        if(!(confirm ? await confirm('放弃补记','关闭后，本次未保存的填写内容会丢失。') :
          window.confirm('放弃本次未保存的填写内容？')))return;
      }finally{s.confirming=false}
    }
    finish(s);
  }
  function init(){
    if(dialog)return;
    dialog=element('dialog','assay-notes-dialog');
    dialog.id='assay-notes-dialog';
    dialog.setAttribute('aria-labelledby','assay-notes-title');
    dialog.setAttribute('aria-describedby','assay-notes-context');
    const header=element('div','an-head'),group=element('div');
    title=element('h2');title.id='assay-notes-title';title.tabIndex=-1;
    context=element('p','an-sub');context.id='assay-notes-context';
    closeButton=button('关闭',cancel);
    group.append(title,context);header.append(group,closeButton);
    body=element('div','an-body');
    actions=element('div','an-actions');
    status=element('p','an-status');status.setAttribute('role','status');
    dialog.append(header,body,status,actions);
    dialog.oncancel=e=>{e.preventDefault();cancel()};
    dialog.onkeydown=e=>{
      if((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='s'){
        e.preventDefault();e.stopPropagation();
        if(!e.repeat && !session?.busy)body.querySelector('form')?.requestSubmit();
      }
    };
    document.body.append(dialog);
  }
  function heading(label,entry){
    closeButton.textContent='关闭';
    title.textContent=label;
    context.textContent=entry ? [entry.title,entry.id.slice(0,8),'实验版本 '+entry.revision,entry.status==='draft'?'':'只读'].filter(Boolean).join(' · ') : '';
    body.replaceChildren();body.scrollTop=0;
    actions.replaceChildren();status.textContent='';
    status.classList.remove('an-error');
  }
  async function run(s,task,write=false){
    if(!live(s) || s.busy || s.confirming)return false;
    s.busy=true;s.writing=write;
    closeButton.disabled=write;
    body.inert=actions.inert=true;
    status.classList.remove('an-error');
    status.textContent=write?'正在保存到本机…':'正在核对记录…';
    try{
      checkEntry(s.entryId);
      await task();
      return true;
    }catch(error){
      if(live(s)){
        status.textContent=error.message || '操作未完成，请核对当前输入。';
        status.classList.add('an-error');
      }else if(!session)notify(error);
      return false;
    }finally{
      s.busy=s.writing=false;
      if(live(s)){
        body.inert=actions.inert=closeButton.disabled=false;
        if(!status.classList.contains('an-error'))title.focus({preventScroll:true});
      }
    }
  }

  function changed(note){
    for(const [container,token] of mounts){
      if(!container.isConnected)mounts.delete(container);
      else if(token.entryId===note.entry_id)mount(container,note.entry_id);
    }
    document.dispatchEvent(new CustomEvent('colorlens:assay-notes-changed',{
      detail:{entryId:note.entry_id,noteId:note.id,revision:note.revision}
    }));
  }
  async function mount(container,entryId){
    const token={entryId};
    const list=element('div','assay-notes-list');
    container.replaceChildren(list);
    if(!entryId){mounts.delete(container);return}
    mounts.set(container,token);
    list.setAttribute('aria-label','专项检测记录');
    list.textContent='正在读取检测记录…';
    try{
      checkEntry(entryId);
      const {items,entry}=await api('list?entry='+entryId);
      if(mounts.get(container)!==token || entry.id!==entryId)return;
      checkEntry(entryId);
      list.replaceChildren();
      if(!items.length)list.append(element('p','an-sub','尚未补记检测。可先记下检测信息，稍后关联结果。'));
      for(const n of items){
        const row=button('',()=>open(entryId,n.id));
        row.className='an-row';row.dataset.noteId=n.id;
        const summary=[n.title===n.method_name?'':n.method_name,n.actual_at?stamp(n.actual_at):'检测时间未填',
          n.operator,n.booking_id?'有关联预约':'',n.snapshot_id?'已关联快照':'','版本 '+n.revision];
        row.append(element('strong','',n.title),element('small','',summary.filter(Boolean).join(' · ')));
        list.append(row);
      }
    }catch(error){
      if(mounts.get(container)===token)list.replaceChildren(element('p','an-sub',error.message),
        button('重试',()=>mount(container,entryId)));
    }
  }
  async function bind({entryId,noteId,revision,entryRevision,snapshotId}){
    if(session?.editing && session.editing===noteId && session.entryId===entryId)
      throw Error('这条检测正在修订，已保留输入。请先完成修订，再核对并引用快照。');
    const result=await api('bind',{entry_id:entryId,note_id:noteId,revision,entry_revision:entryRevision,snapshot_id:snapshotId});
    changed(result.note);
    return result;
  }
  async function open(entryId,noteId){
    init();
    if(session?.handoff || dialog.open){
      if(session?.dirty && !session.busy)status.textContent='正在编辑，已保留输入。请先保存或取消本次补记。';
      return false;
    }
    try{
      checkEntry(entryId);
      if(noteId!=null && !valid(noteId))throw Error('检测记录编号无效。');
    }catch(error){notify(error);return false}
    const s=session={entryId,dirty:false,inNotebook:document.documentElement.dataset.workspaceView==='notebook'};
    heading(noteId?'检测记录':'补记检测');
    closeButton.disabled=body.inert=actions.inert=false;
    dialog.showModal();
    return run(s,()=>noteId ? showNote(s,noteId) : edit(s));
  }
  function pair(list,key,value){
    if(value==null || value==='')return;
    list.append(element('dt','',key),element('dd','',value));
  }
  async function fresh(s,note){
    const result=await api('detail/'+note.id+'?entry='+s.entryId);
    checkEntry(s.entryId);
    if(result.note.revision!==note.revision)throw Error('检测记录已修订，请重新打开。');
    return result;
  }
  async function follow(s,note,kind){
    const {entry,booking,snapshot}=await fresh(s,note);
    if(!live(s))return;
    if(kind==='import'){
      if(entry.status!=='draft' || snapshot)throw Error('实验已锁定或检测记录已有快照，请重新核对。');
      const bridge=window.ColorLensBridge;
      if(typeof bridge?.continueAssay!=='function')throw Error('导入入口暂不可用，已保存的补记可以稍后再打开。');
      // Let the bridge present its own draft checks. Keep this view intact
      // until it accepts the transfer, including on asynchronous rejection.
      s.handoff=true;
      dialog.close();
      try{
        const accepted=await bridge.continueAssay({entryId:entry.id,noteId:note.id,method:note.method,revision:note.revision});
        if(accepted===false)throw Error('未切换到导入，当前记录和已有输入已保留。');
        session=null;
        body.replaceChildren();actions.replaceChildren();
      }catch(error){
        if(s.inNotebook&&(document.documentElement.dataset.workspaceView!=='notebook'||notebook().getEntry()?.id!==s.entryId)){
          session=null;notify(error);return;
        }
        dialog.showModal();
        throw error;
      }finally{s.handoff=false}
      return;
    }
    finish(s);
    if(kind==='snapshot')return notebook().openPage('snapshot',snapshot.id);
    await notebook().openPage('equipment',booking.device_id);
    if(document.documentElement.dataset.workspaceView!=='equipment' || !location.hash.endsWith(booking.device_id))return;
    const week=document.getElementById('equipment-week'),filter=document.getElementById('equipment-booking-state');
    if(week && filter){
      filter.value='all';week.value=localTime(booking.starts_at).slice(0,10);
      week.dispatchEvent(new Event('change'));
    }
    document.querySelector('[data-booking-id="'+CSS.escape(booking.id)+'"]')?.scrollIntoView({block:'center'});
  }
  async function showNote(s,id,revision){
    const path=revision?'revision/'+id+'/'+revision:'detail/'+id;
    const {entry,note,booking,snapshot,versions,reason}=await api(path+'?entry='+s.entryId);
    if(!live(s))return;
    checkEntry(s.entryId);
    heading(revision?'历史版本 '+revision:note.title,entry);
    const info=element('dl','an-values');
    pair(info,'检测类型',note.template.name+' · 模板 v'+note.template_version);
    if(revision)pair(info,'检测标题',note.title);
    pair(info,'实际检测',stamp(note.actual_at));pair(info,'记录人',note.operator);
    for(const [key,label] of Object.entries(note.template.fields))pair(info,label,note.fields[key]);
    pair(info,'检测说明',note.notes);
    if(note.booking_ref){
      pair(info,'保存时预约',slot(note.booking_ref,Date.parse(note.updated_at)));
      pair(info,'保存时登记',usage(note.booking_ref));
      if(booking && booking.revision!==note.booking_ref.revision)pair(info,'当前预约',slot(booking)+' · '+usage(booking));
    }
    if(note.snapshot_ref)pair(info,'引用快照',shotLabel(note.snapshot_ref));
    pair(info,'补录时间',stamp(note.created_at));
    pair(info,'本次保存',stamp(note.updated_at)+' · 版本 '+note.revision+' · 实验版本 '+note.entry_revision);
    pair(info,'修订说明',reason);
    body.append(info);
    if(revision){
      actions.append(button('回到当前版本',()=>run(s,()=>showNote(s,id))));
      return;
    }
    if(versions.length>1){
      const history=element('details','an-history');
      history.append(element('summary','','修订历史 · '+versions.length+' 版'));
      for(const v of versions.slice(1)){
        history.append(button('版本 '+v.revision+' · '+stamp(v.created_at)+' · '+v.reason,
          ()=>run(s,()=>showNote(s,id,v.revision))));
      }
      body.append(history);
    }
    if(booking)actions.append(button('查看预约',()=>run(s,()=>follow(s,note,'booking'))));
    if(entry.status==='draft')actions.append(button('修订记录',()=>run(s,()=>edit(s,note))));
    if(snapshot)actions.append(button('回看快照',()=>run(s,()=>follow(s,note,'snapshot')),true));
    else if(entry.status==='draft' && ['od','qpcr','elisa'].includes(note.method))
      actions.append(button('继续导入',()=>run(s,()=>follow(s,note,'import')),true));
  }

  function field(parent,label,name,value,maxLength,kind='text'){
    const wrap=element('label','an-field'),multi=kind==='textarea';
    const control=element(kind==='select' || multi ? kind : 'input');
    if(control.tagName==='INPUT')control.type=kind;
    control.name=name;
    if(maxLength)control.maxLength=maxLength;
    if(multi)control.rows=3;
    control.value=value??'';
    wrap.append(element('span','',label),control);
    parent.append(wrap);
    return control;
  }
  async function edit(s,note){
    const {entry,templates,template_version,bookings,snapshots}=await api('options?entry='+s.entryId+(note?'&note='+note.id:''));
    if(!live(s))return;
    checkEntry(s.entryId);
    if(entry.status!=='draft')throw Error('已锁定的实验只能回看，添加实验修订后再补记。');
    heading(note?'修订检测记录':'补记检测',entry);
    const form=element('form','an-form'),common=element('div','an-grid');
    form.autocomplete='off';
    const method=field(common,'检测类型','method','',0,'select');
    method.required=true;method.add(new Option('选择专项模板',''));
    for(const [key,t] of Object.entries(templates))method.add(new Option(t.name,key));
    method.value=note?.method||'';
    const name=field(common,'检测标题','title',note && note.title!==note.template.name ? note.title : '',200);
    name.placeholder='留空使用检测类型';
    const priorTime=note?.actual_at ? localTime(note.actual_at) : '';
    const actual=field(common,'实际检测时间（本机时间）','actual_at',priorTime,0,'datetime-local');
    actual.max=localTime(Date.now());
    const operator=field(common,'记录人','operator',note?.operator??entry.operator,100);
    const specific=element('div','an-grid'),inputs=new Map();
    const references=element('div','an-sources');
    const booking=field(references,'我的预约时段（选填）','booking_id','',0,'select');
    booking.add(new Option('不关联预约',''));
    for(const b of bookings)booking.add(new Option(slot(b),b.id));
    booking.value=note?.booking_id||'';
    const hint=element('p','an-sub');hint.id='assay-notes-booking-hint';
    booking.setAttribute('aria-describedby',hint.id);references.append(hint);
    const snapshot=field(references,'引用已归档结果（选填）','snapshot_id','',0,'select');
    const shotHint=element('p','an-sub','仅引用本实验同类型快照，不重复计算或归档。');
    references.append(shotHint);
    const selected=()=>bookings.find(item=>item.id===booking.value);
    function refreshResults(){
      const available=snapshots.filter(item=>item.method===method.value);
      const old=snapshot.value || '';
      snapshot.replaceChildren(new Option('暂不引用',''));
      for(const sh of available)snapshot.add(new Option(shotLabel(sh),sh.id));
      if(old && !available.some(sh=>sh.id===old))snapshot.add(new Option('原快照与方法不符，请重选或取消引用',old));
      snapshot.value=old;
      snapshot.parentElement.hidden=shotHint.hidden=!available.length && !old;
      validateLinks();
    }
    function validateLinks(){
      hint.textContent=usage(selected());
      const shot=snapshots.find(item=>item.id===snapshot.value);
      const mismatch=snapshot.value && shot?.method!==method.value;
      snapshot.setCustomValidity(mismatch ? '快照与检测类型不符，请重选或取消引用。' :
        shot?.booking_id && booking.value && shot.booking_id!==booking.value ? '该快照关联了另一预约，请核对时段。' : '');
    }
    function refreshFields(){
      specific.replaceChildren();
      const t=templates[method.value];
      specific.hidden=!t;
      if(t){
        if(!inputs.has(method.value)){
          const controls=[];
          for(const [key,label] of Object.entries(t.fields)){
            const value=method.value===note?.method ? note.fields[key] : '';
            controls.push(field(specific,label,key,value,80));
          }
          inputs.set(method.value,controls);
        }else for(const control of inputs.get(method.value))specific.append(control.parentElement);
      }
      refreshResults();
    }
    method.onchange=refreshFields;
    booking.onchange=snapshot.onchange=validateLinks;
    refreshFields();
    if(note?.snapshot_id){
      snapshot.value=note.snapshot_id;
      if(!snapshot.value)throw Error('原快照不可用，请核对来源后重试。');
      validateLinks();
    }
    if(note?.booking_id && !booking.value)throw Error('原预约不可用，请核对来源后重试。');
    form.append(common,specific);
    const notes=field(form,'检测说明','notes',note?.notes,4000,'textarea');
    notes.placeholder='可补充样本、来源或异常情况';
    form.append(references);
    const reason=note ? field(form,'修订说明','reason','',500) : null;
    if(reason)reason.required=true;
    body.append(form);
    s.editing=note?.id??null;
    closeButton.textContent='取消';
    const saveButton=button(note?'保存修订':'保存补记',()=>form.requestSubmit(),true);
    actions.append(saveButton);
    form.oninput=()=>{
      s.dirty=true;
      status.classList.remove('an-error');status.textContent='未保存';
    };
    form.onchange=()=>{s.dirty=true};
    actual.onfocus=()=>{actual.max=localTime(Date.now())};
    form.onsubmit=e=>{
      e.preventDefault();
      run(s,async()=>{
        const fields=Object.fromEntries(inputs.get(method.value).map(control=>[control.name,control.value]));
        const payload={entry_id:entry.id,entry_revision:entry.revision,method:method.value,template_version,fields,
          title:name.value,operator:operator.value,notes:notes.value,
          actual_at:!actual.value ? '' : actual.value===priorTime ? note.actual_at : new Date(actual.value).toISOString(),
          booking_id:booking.value||null,booking_revision:selected()?.revision,snapshot_id:snapshot.value||null};
        if(note)Object.assign(payload,{note_id:note.id,revision:note.revision,reason:reason.value});
        const saved=await api('save',payload);
        if(!live(s))return;
        s.dirty=false;s.editing=null;
        heading('补记已保存',entry);
        changed(saved.note);
        await showNote(s,saved.note.id);
        if(live(s))status.textContent='已保存到本机 · 版本 '+saved.note.revision;
      },true);
    };
  }
  window.ColorLensAssayNotes=Object.freeze({open,mount,bind});
  document.addEventListener('DOMContentLoaded',init,{once:true});
  if(document.readyState==='complete')init();
})();
