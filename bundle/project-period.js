/* P02/P06. Local project ledger controls only; no model or external requests. */
"use strict";
(function (global) {
  const dayPattern=/^(?!0000)\d{4}-\d{2}-\d{2}$/;
  function validDay(value){
    if(typeof value!=="string"||!dayPattern.test(value))return false;
    const parsed=new Date(value);
    return Number.isFinite(+parsed)&&parsed.toISOString().slice(0,10)===value;
  }
  function rangeError(start,end){
    if(start&&!validDay(start))return "起始日期无效，请填写完整日期。";
    if(end&&!validDay(end))return "结束日期无效，请填写完整日期。";
    if(start&&end&&start>end)return "起始日期不能晚于结束日期。";
    return "";
  }
  function normalizeRange(start,end){
    if(rangeError(start,end))return undefined;
    return start||end?{start:start||"",end:end||""}:null;
  }
  function rangeLabel(range){
    if(!range)return "不限日期";
    if(!range.start)return "截至 "+range.end+"（含当日）";
    if(!range.end)return "自 "+range.start+" 起（含当日）";
    return range.start===range.end?range.start+" 当日":range.start+" 至 "+range.end+"（含首尾）";
  }
  function rangeIncludes(range,day){
    return !range||Boolean(day&&(!range.start||day>=range.start)&&(!range.end||day<=range.end));
  }
  function eventTime(item){
    return item?.actual_at||item?.planned_at||item?.recorded_at||"";
  }
  function eventDay(item,localEventTime){
    const stamp=eventTime(item);
    if(!stamp)return "";
    if(typeof localEventTime==="function")return localEventTime(stamp).slice(0,10);
    if(!/(?:Z|[+-]\d\d:\d\d)$/.test(stamp))return stamp.slice(0,10);
    const date=new Date(stamp);
    return Number.isFinite(+date)?new Date(+date-date.getTimezoneOffset()*60000).toISOString().slice(0,10):"";
  }
  function filterEvents(items,{individualId="",kind="",range=null,error="",localEventTime}={}){
    if(error)return [];
    const result=(items||[]).filter(item=>(!individualId||item.individual_id===individualId)&&
      (!kind||item.kind===kind)&&rangeIncludes(range,eventDay(item,localEventTime)));
    const local=value=>typeof localEventTime==="function"?localEventTime(value):value;
    result.sort((left,right)=>local(eventTime(right)).localeCompare(local(eventTime(left)))||
      String(left.id||"").localeCompare(String(right.id||"")));
    return result;
  }
  function reviewItems(items,type,{range=null,error="",localEventTime}={}){
    if(type==="individual")return items||[];
    if(error)return [];
    return (items||[]).filter(item=>rangeIncludes(range,type==="entry"?item.date||"":eventDay(item,localEventTime)));
  }
  const logic=Object.freeze({validDay,rangeError,normalizeRange,rangeLabel,rangeIncludes,eventTime,eventDay,filterEvents,reviewItems});
  global.ColorLensProjectPeriodLogic=logic;

  global.ColorLensProjectPeriod=function ({labels,localEventTime,formatTime,api,dirty,filterTimeline,changeRange}) {
    const byId=id=>document.getElementById(id);
    function node(tag,text="",id=""){
      const element=document.createElement(tag);
      if(text)element.textContent=text;
      if(id)element.id=id;
      return element;
    }
    function option(text,value){
      const element=node("option",text);
      element.value=value;
      return element;
    }
    function field(parent,id,label,choices,type="text"){
      const wrapper=node("label",label),control=node(choices?"select":"input","",id);
      if(choices){
        control.append(option("未填写",""));
        for(const [key,title] of Object.entries(choices))control.append(option(title,key));
      }else{
        control.type=type;
        if(type==="text")control.maxLength=200;
      }
      wrapper.append(control);
      parent.append(wrapper);
      return control;
    }
    function action(parent,id,label,handler){
      const button=node("button",label,id);
      button.type="button";
      button.className="button secondary";
      button.onclick=handler;
      parent.append(button);
      return button;
    }

    // Ledger metadata only. Unknown keys stay in the original free-form JSON.
    const fields={
      observation:[["status","观察状态",{normal:"正常",abnormal:"异常",unobserved:"未观察"}],["description","观察摘要"]],
      weight:[["value","体重数值"],["unit","计量单位",{g:"g",kg:"kg",mg:"mg"}]],
      medication:[["medication_name","登记名称"],["medication_ref","给药记录编号"]],
      imaging:[["modality","影像类别"],["image_ref","影像编号"]],
      epigenetic:[["marker","标记名称"],["report_ref","报告编号"]],
      deviation:[["severity","偏差程度",{minor:"轻微",major:"重大",critical:"严重"}],["deviation_ref","偏差记录编号"]],
      endpoint:[["endpoint_name","终点名称"],["status","确认状态",{pending:"待确认",confirmed:"已确认"}]],
      death:[["source_ref","原始记录编号"],["verification","核实情况"]],
      sudden_death:[["discovery","发现情况"],["source_ref","原始记录编号"]],
      custom:[["item_name","事项名称"],["item_value","记录内容"]]
    };
    const kindInput=byId("pwb-event-kind");
    const editor=node("section","","pwb-event-fields"),heading=node("strong"),grid=node("div");
    const help=node("small","专项字段仅作为本机事件台账 data 的结构化元数据保存；不会推断结论、调用外部模型或自动生成操作步骤。");
    help.className="pwb-period-help";
    grid.className="pwb-period-grid";
    editor.append(heading,help,grid);
    byId("pwb-event-note").closest("label").before(editor);
    const drafts=new Map();
    let currentKind="",original={};
    function showFields(){
      const kind=kindInput.value;
      if(kind===currentKind)return;
      if(currentKind&&fields[currentKind]){
        drafts.set(currentKind,Object.fromEntries([...grid.querySelectorAll("input,select")].map(input=>[input.name,input.value])));
      }
      currentKind=kind;
      const draft=drafts.get(kind)||{};
      grid.replaceChildren();
      if(!fields[kind]){
        heading.textContent="专项字段";
        return;
      }
      heading.textContent=labels[kind]+"专项字段（仅台账元数据，选填）";
      for(const [key,label,choices] of fields[kind]){
        const input=field(grid,"pwb-event-field-"+key,label,choices);
        input.name=key;
        if(key==="value")input.inputMode="decimal";
        input.value=draft[key]??"";
        for(const type of ["input","change"])input.addEventListener(type,dirty);
      }
    }
    kindInput.addEventListener("change",showFields);
    function loadEvent(item){
      const kind=item?.kind&&fields[item.kind]?item.kind:kindInput.value;
      if(fields[kind])kindInput.value=kind;
      drafts.clear();
      currentKind="";
      original={};
      const extra={...(item?.data&&typeof item.data==="object"?item.data:{})};
      for(const [key,,choices] of fields[kindInput.value]||[]){
        const value=extra[key];
        if(!Object.hasOwn(extra,key)||(typeof value==="string"&&!value.trim()))continue;
        const valid=choices?typeof value==="string"&&Object.hasOwn(choices,value):
          key==="value"?typeof value==="number"&&Number.isFinite(value):
            typeof value==="string"&&value.length<=200&&!/[\r\n]/.test(value);
        if(!valid)continue;
        original[key]=value;
        delete extra[key];
      }
      drafts.set(kindInput.value,original);
      showFields();
      return extra;
    }
    function eventData(extra){
      if(kindInput.value!==currentKind)showFields();
      const result={...(extra||{})};
      for(const [key,label] of fields[currentKind]||[]){
        const control=byId("pwb-event-field-"+key);
        const raw=control?control.value:"";
        const value=raw.trim();
        if(!value)continue;
        if(Object.hasOwn(result,key))throw Error("高级字段与“"+label+"”重复，请只保留一处。");
        if(Object.hasOwn(original,key)&&raw===String(original[key]))result[key]=original[key];
        else if(key==="value"){
          if(!/^(?:\d+\.?\d*|\.\d+)$/.test(value)||!Number.isFinite(Number(value))||Number(value)<=0)
            throw Error("体重数值请填写大于零的数字，或留空。");
          result[key]=Number(value);
        }else result[key]=value;
      }
      return result;
    }
    function summary(item){
      const parts=[];
      for(const [key,label,choices] of fields[item?.kind]||[]){
        const value=item?.data?.[key];
        if((typeof value==="string"&&value.trim())||(typeof value==="number"&&Number.isFinite(value))){
          const shown=typeof value==="string"?value.trim():String(value);
          parts.push(label+" "+(choices&&Object.hasOwn(choices,shown)?choices[shown]:shown));
        }
      }
      return parts.join(" · ");
    }
    function history(item){
      const panel=node("details"),select=node("select"),body=node("div");
      panel.className="pwb-event-history";
      panel.dataset.eventId=item.id;
      panel.append(node("summary","版本历史（当前 "+item.revision+"）"),select,body);
      select.setAttribute("aria-label","查看事件版本");
      body.setAttribute("aria-live","polite");
      let ticket=0;
      async function read(){
        const revision=Number(select.value),request=++ticket;
        const active=()=>request===ticket&&panel.open&&panel.isConnected&&Number(select.value)===revision;
        if(!Number.isSafeInteger(revision)||revision<1)return;
        body.textContent="正在读取本机版本…";
        try{
          const result=await api("/api/project-workbench/event/version",{id:item.id,project_id:item.project_id,revision});
          if(!active())return;
          const snapshot=result?.snapshot;
          if(!snapshot||snapshot.id!==item.id||snapshot.project_id!==item.project_id||
            snapshot.individual_id!==item.individual_id||snapshot.revision!==revision)
            throw Error("版本与当前事件不一致。");
          const data=snapshot.data&&typeof snapshot.data==="object"?snapshot.data:{};
          const raw=node("details");
          raw.append(node("summary","查看原始字段"),node("pre",JSON.stringify(data,null,2)));
          body.replaceChildren(
            node("small",[formatTime(result.created_at),result.reason].filter(Boolean).join(" · ")||"本机版本快照"),
            node("strong",[labels[snapshot.kind]||snapshot.kind,snapshot.sample_id,summary(snapshot)].filter(Boolean).join(" · ")),
            node("small","计划 "+formatTime(snapshot.planned_at)+" · 实际 "+formatTime(snapshot.actual_at)+" · 补录 "+formatTime(snapshot.recorded_at)));
          const note=data.source==="batch-observation"?data.note:data.record_note;
          if(typeof note==="string"&&note)body.append(node("div",note));
          body.append(raw);
        }catch(error){if(active())body.textContent=error.message;}
      }
      panel.ontoggle=()=>{
        if(!panel.open){++ticket;return;}
        if(!select.options?.length){
          for(let revision=item.revision;revision>0;revision--)select.append(option("版本 "+revision,String(revision)));
        }
        read();
      };
      select.onchange=read;
      return panel;
    }

    function dates(parent,prefix,onChange){
      const start=field(parent,prefix+"-start","起始日期",null,"date");
      const end=field(parent,prefix+"-end","结束日期",null,"date");
      for(const input of [start,end]){
        input.min="0001-01-01";
        input.max="9999-12-31";
        input.oninput=input.onchange=onChange;
      }
      function error(){
        if(start.validity&&!start.validity.valid)return "起始日期无效，请填写完整日期。";
        if(end.validity&&!end.validity.valid)return "结束日期无效，请填写完整日期。";
        return logic.rangeError(start.value,end.value);
      }
      function range(){
        if(error())return undefined;
        return logic.normalizeRange(start.value,end.value)||undefined;
      }
      function clear(){start.value=end.value="";}
      return {error,range,clear,start,end};
    }
    const eventLabel=item=>(item.actual_at?"实际 ":item.planned_at?"计划 ":"补录 ")+formatTime(logic.eventTime(item));
    const eventRule="事件按本机日期筛选，依次取实际、计划、补录时间。";
    const timeline=node("fieldset","","pwb-event-filters"),filters=node("div");
    timeline.setAttribute("aria-label","事件筛选");
    filters.className="pwb-period-grid";
    const person=field(filters,"pwb-event-filter-individual","个体",{});
    const kind=field(filters,"pwb-event-filter-kind","事件类型",labels);
    if(kind.options?.[0])kind.options[0].textContent="全部类型";
    person.onchange=kind.onchange=filterTimeline;
    const eventDates=dates(filters,"pwb-event-filter",filterTimeline);
    const timelineStatus=node("small","","pwb-event-filter-state");
    timelineStatus.setAttribute("role","status");
    const filterHeader=node("div");
    filterHeader.className="project-workbench-actions";
    filterHeader.append(node("strong","事件时间线"));
    function clearTimeline(){
      person.value="";
      kind.value="";
      eventDates.clear();
    }
    action(filterHeader,"pwb-event-filter-clear","清空筛选",()=>{clearTimeline();filterTimeline();});
    timeline.append(filterHeader,filters,timelineStatus);
    byId("pwb-event-list").before(timeline);
    function filteredEvents(items){
      const error=eventDates.error(),range=error?null:eventDates.range();
      const result=logic.filterEvents(items,{individualId:person.value,kind:kind.value,range,error,localEventTime});
      const message=error||(result.length?"显示 "+result.length+" / "+(items||[]).length+" 条":"没有符合条件的事件");
      timelineStatus.textContent=[message,rangeLabel(range),eventRule].join(" · ");
      timelineStatus.dataset.error=String(Boolean(error));
      return result;
    }

    const review=node("fieldset","","pwb-review-period"),row=node("div"),reviewStatus=node("small","","pwb-review-range");
    row.className="pwb-period-row";
    reviewStatus.setAttribute("role","status");
    const reviewDates=dates(row,"pwb-review",()=>changeRange("filter"));
    const apply=action(row,"pwb-review-apply","用范围内条目替换选择",()=>changeRange("apply"));
    apply.title="替换实验和事件选择，并使旧预览失效";
    action(row,"pwb-review-clear","清空日期",()=>{reviewDates.clear();changeRange("filter");});
    action(row,"pwb-review-uncheck","清空勾选",()=>changeRange("uncheck"));
    const reviewHelp=node("small","快捷筛选“用范围内条目替换选择”会替换实验记录和事件的勾选，不改变个体勾选，并使旧预览失效。实验按实验日期、事件按本机日期筛选；范围外条目不会进入清单、离线预览或保存。");
    reviewHelp.id="pwb-review-range-help";
    reviewHelp.className="pwb-period-help";
    apply.setAttribute("aria-describedby",reviewHelp.id);
    review.append(node("legend","复盘日期范围"),row,reviewStatus,reviewHelp,
      node("small","实验按实验日期筛选。"+eventRule));
    byId("pwb-review-entries").closest(".project-review-selection").before(review);
    function reviewItems(items,type){
      const error=reviewDates.error();
      return logic.reviewItems(items,type,{error,range:error?null:reviewDates.range(),localEventTime});
    }
    function countSelection(selection){
      const error=reviewDates.error(),range=error?null:reviewDates.range();
      reviewStatus.dataset.error=String(Boolean(error));
      reviewStatus.textContent=error||[rangeLabel(range),"已选实验 "+(selection?.entry_ids?.length||0)+" 条",
        "个体 "+(selection?.individual_ids?.length||0)+" 个","事件 "+(selection?.event_ids?.length||0)+" 条"].join(" · ");
      apply.disabled=!range||Boolean(error);
      const preview=byId("pwb-review-preview");
      if(preview)preview.disabled=review.disabled||Boolean(error);
    }
    let projectId="";
    function sync(detail){
      const id=detail?.project?.id||"";
      timeline.disabled=review.disabled=!id;
      if(id!==projectId){
        projectId=id;
        clearTimeline();
        reviewDates.clear();
      }
      const selected=person.value;
      person.replaceChildren(option("全部个体",""));
      for(const item of detail?.individuals||[])person.append(option(item.label+" · "+item.id.slice(0,8),item.id));
      if(selected&&[...(person.options||[])].some(entry=>entry.value===selected))person.value=selected;
      else person.value="";
    }
    loadEvent();
    return {loadEvent,eventData,summary,history,filteredEvents,eventLabel,reviewDates,reviewItems,rangeLabel,countSelection,sync};
  };
})(window);
