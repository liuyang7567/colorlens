import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isAbsolute} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {openWorkspace} from '../../shell/workspace.mjs';
import {uid} from '../../engine/src/common.mjs';

const require=createRequire(import.meta.url);
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const dev=process.env.CL_FLOW_DEV==='1';
const executable=dev?require('electron'):process.env.CL_EXE;
if(!dev&&(!executable||!isAbsolute(executable)))throw Error('Use CL_FLOW_DEV=1 or an absolute CL_EXE');
const localMoment=(year,month,day,hour=10,minute=0)=>new Date(year,month-1,day,hour,minute).toISOString();

async function seed(file){
  const workspace=openWorkspace(file);
  const api=async(path,payload)=>{
    const response=await workspace.handle(new Request('colorlens://local/api/'+path,payload===undefined?{}:{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)
    }));
    const body=await response.json();
    assert.equal(response.status,200,path+' '+JSON.stringify(body));
    return body;
  };
  try{
    const entry1=await api('notebook/create',{data:{title:'模拟实验甲',date:'2024-02-10',kind:'research',tags:['模拟数据'],body:'虚构正文甲'}});
    const entry2=await api('notebook/create',{data:{title:'模拟实验乙',date:'2024-02-20',kind:'research',tags:['模拟数据'],body:'虚构正文乙'}});
    const entry3=await api('notebook/create',{data:{title:'模拟实验丙',date:'2024-03-05',kind:'research',tags:['模拟数据'],body:'虚构正文丙'}});
    let project=(await api('project-workbench/project/create',{title:'模拟 P02/P06 窗口课题',stage:'active',tags:['模拟数据']})).project;
    for(const entry of [entry1,entry2,entry3]){
      project=(await api('project-workbench/project/link-entry',{project_id:project.id,revision:project.revision,entry_id:entry.id,action:'link'})).project;
    }
    let detail=await api('project-workbench/project/detail',{id:project.id});
    const newIndividual=async label=>{
      detail=await api('project-workbench/individual/create',{project_id:project.id,project_revision:project.revision,label,species:'模拟物种',sample_id:'SIM-'+label});
      return detail.individuals.find(item=>item.label===label);
    };
    const a=await newIndividual('模拟甲'),b=await newIndividual('模拟乙');
    const scope={project_id:project.id,project_revision:project.revision};
    detail=await api('project-workbench/event/create',{...scope,individual_id:a.id,kind:'weight',actual_at:localMoment(2024,2,12),sample_id:'SIM-WEIGHT',data:{value:21.5,unit:'g',ledger:'模拟台账'}});
    detail=await api('project-workbench/event/create',{...scope,individual_id:b.id,kind:'custom',planned_at:'2024-02-18',sample_id:'SIM-FREE',data:{record_note:'模拟旧自由事件',nested:{keep:true},free_ref:'SIM-FREE-REF'}});
    const medication=await api('project-workbench/event/create',{...scope,individual_id:a.id,kind:'medication',actual_at:localMoment(2024,2,25),sample_id:'SIM-MED',data:{medication_name:'模拟登记药名',medication_ref:'SIM-REF-01',extra_ledger:'模拟额外'}});
    const batch=await api('project-workbench/observation/batch',{
      ...scope,entry_id:entry1.id,entry_revision:entry1.revision,batch_id:uid(),actual_at:localMoment(2024,2,15,9,30),
      items:[{individual_id:a.id,individual_revision:a.revision,status:'normal',description:'',note:'模拟批量观察'}]
    });
    detail=await api('project-workbench/project/detail',{id:project.id});
    return {project,a,b,entries:[entry1,entry2,entry3],events:detail.events,batch:batch.events[0],medication:medication.events.find(event=>event.data.medication_ref==='SIM-REF-01')};
  }finally{await workspace.close();}
}

function connectCdp(url,onEvent){
  const socket=new WebSocket(url),pending=new Map();let serial=0;
  const opened=new Promise((resolveOpen,rejectOpen)=>{
    socket.addEventListener('open',resolveOpen,{once:true});
    socket.addEventListener('error',()=>rejectOpen(Error('CDP WebSocket 连接失败。')),{once:true});
  });
  socket.addEventListener('message',event=>{
    const message=JSON.parse(String(event.data));
    if(!message.id){onEvent?.(message);return;}
    const job=pending.get(message.id);if(!job)return;pending.delete(message.id);
    if(message.error)job.reject(Error(message.error.message||JSON.stringify(message.error)));
    else job.resolve(message.result);
  });
  return {
    async send(method,params={}){
      await opened;const id=++serial;let timer;
      try{
        return await Promise.race([
          new Promise((resolveSend,rejectSend)=>{
            pending.set(id,{resolve:resolveSend,reject:rejectSend});
            socket.send(JSON.stringify({id,method,params}));
          }),
          new Promise((_,rejectTimeout)=>{
            timer=setTimeout(()=>{pending.delete(id);rejectTimeout(Error('CDP timeout: '+method+' '+JSON.stringify(params).slice(0,180)));},12000);
            timer.unref?.();
          })
        ]);
      }finally{clearTimeout(timer);}
    },
    close(){try{socket.close();}catch{}}
  };
}

async function launch(out,profile){
  const child=spawn(executable,[...(dev?[root]:[]),'--user-data-dir='+profile,'--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--lang=zh-CN'],{
    cwd:out,windowsHide:true,stdio:['ignore','pipe','pipe']
  });
  let logs='';for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{logs+=chunk.toString();});
  let browserUrl="";
  for(let attempt=0;attempt<120;attempt++){
    browserUrl=logs.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f0-9-]+)/)?.[1]||"";
    if(browserUrl||child.exitCode!==null)break;
    await sleep(100);
  }
  if(!browserUrl)throw Error('隔离 Electron 未启动：'+logs.slice(-1200));
  const port=new URL(browserUrl.replace(/^ws:/,'http:')).port;
  let target;
  for(let attempt=0;attempt<100;attempt++){
    try{
      const targets=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
      target=targets.find(item=>item.type==='page'&&item.url.startsWith('colorlens://local/'));
      if(target?.webSocketDebuggerUrl)break;
    }catch{}
    await sleep(100);
  }
  if(!target?.webSocketDebuggerUrl)throw Error('未找到隔离窗口页面：'+logs.slice(-1200));
  const errors=[],external=[];
  const page=connectCdp(target.webSocketDebuggerUrl,message=>{
    if(message.method==='Runtime.exceptionThrown'){
      const detail=message.params?.exceptionDetails;
      errors.push(detail?.exception?.description||detail?.text||'页面未捕获异常');
    }else if(message.method==='Runtime.consoleAPICalled'&&message.params?.type==='error'){
      errors.push((message.params.args||[]).map(item=>item.value??item.description??'').join(' '));
    }else if(message.method==='Network.requestWillBeSent'){
      const url=message.params?.request?.url||'';
      if(/^(?:https?|wss?):/i.test(url))external.push(url);
    }
  });
  const browser=connectCdp(browserUrl);
  await page.send('Runtime.enable');
  await page.send('Page.enable');
  await page.send('Network.enable');
  await page.send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  const evaluate=async expression=>{
    const result=await page.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});
    if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text||'页面脚本异常');
    return result.result?.value;
  };
  async function until(expression,label,timeout=9000){
    const deadline=Date.now()+timeout;let last;
    while(Date.now()<deadline){
      try{last=await evaluate(expression);if(last)return last;}catch(error){last=error.message;}
      await sleep(90);
    }
    throw Error('等待超时：'+label+'；最后结果='+JSON.stringify(last));
  }
  async function close(){
    try{await browser.send('Browser.close');}catch{}
    for(let attempt=0;attempt<40&&child.exitCode===null;attempt++)await sleep(100);
    if(child.exitCode===null)child.kill();
    page.close();browser.close();
  }
  return {child,page,evaluate,until,errors,external,close,logs:()=>logs};
}

test('P02/P06 隔离 Electron 窗口：专项字段、筛选、版本、日期范围和旧预览失效',{timeout:90000},async()=>{
  const out=mkdtempSync(join(tmpdir(),'colorlens-project-period-window-'));
  const profile=join(out,'profile'),database=join(profile,'Lab','workspace.sqlite');
  const {preparePreview}=await import('../../shell/preview-lab.mjs');
  assert.equal(await preparePreview(profile,false),true);
  const seeded=await seed(database);
  const app=await launch(out,profile);
  try{
    const {evaluate,until}=app;
    const expression=(fn,...args)=>'('+fn.toString()+')('+args.map(value=>JSON.stringify(value)).join(',')+')';
    const click=async selector=>{
      const result=await evaluate(expression(selector=>{
        const element=[...document.querySelectorAll(selector)].find(node=>node.getClientRects().length);
        if(!element)return false;element.click();return true;
      },selector));
      assert.equal(result,true,'找不到可点击元素 '+selector);
    };
    const fill=async(selector,value)=>evaluate(expression((selector,value)=>{
      const element=document.querySelector(selector);if(!element)return false;
      element.value=value;element.dispatchEvent(new Event('input',{bubbles:true}));element.dispatchEvent(new Event('change',{bubbles:true}));return true;
    },selector,value));
    const select=async(selector,value)=>evaluate(expression((selector,value)=>{
      const element=document.querySelector(selector);if(!element)return false;
      element.value=value;element.dispatchEvent(new Event('change',{bubbles:true}));return true;
    },selector,value));
    const text=selector=>evaluate(expression(selector=>document.querySelector(selector)?.innerText||document.querySelector(selector)?.textContent||'',selector));
    await until("document.readyState==='complete'&&window.ColorLensProjectPeriodLogic&&window.ColorLensProjectWorkbench",'隔离工作台就绪',12000);
    await click('#nav-project-workbench');
    await until("document.documentElement.dataset.workspaceView==='project-workbench'&&document.getElementById('pwb-event-count')?.textContent==='4'",'课题工作台与 4 条模拟事件');
    await click('.flow-tabs [data-section="subjects"]');
    await until("document.querySelectorAll('#pwb-event-list .project-workbench-list-item').length===4",'事件列表可见');

    const special=await text('#pwb-event-fields');
    assert.match(special,/仅台账元数据/);
    assert.match(special,/不会推断结论、调用外部模型或自动生成操作步骤/);

    // Specialized weight fields load into controls, preserve unknown JSON, and save version 2.
    assert.equal(await evaluate(expression(()=>{
      const row=[...document.querySelectorAll('#pwb-event-list .project-workbench-list-item')].find(item=>item.innerText.includes('体重'));
      row?.querySelector(':scope > button')?.click();return Boolean(row);
    })),true);
    await until("document.getElementById('pwb-event-field-value')?.value==='21.5'&&document.getElementById('pwb-event-field-unit')?.value==='g'",'体重专项字段载入');
    const extras=await evaluate("document.getElementById('pwb-event-data').value");
    assert.match(extras,/ledger/);
    assert.doesNotMatch(extras,/"value"|"unit"/);
    await fill('#pwb-event-field-value','22.5');
    await click('#pwb-event-save');
    await until("Array.from(document.querySelectorAll('#pwb-event-list .pwb-event-summary')).some(node=>node.textContent.includes('22.5'))",'体重事件保存并回显');
    const savedWeight=await evaluate(expression(()=>{
      const row=[...document.querySelectorAll('#pwb-event-list .project-workbench-list-item')].find(item=>item.innerText.includes('体重'));
      return {meta:row.innerText,summary:row.querySelector('.pwb-event-summary')?.textContent||''};
    }));
    assert.match(savedWeight.meta,/版本 2/);
    assert.match(savedWeight.summary,/体重数值 22.5/);

    // Open the old immutable revision from the rendered history panel.
    assert.equal(await evaluate(expression(()=>{
      const row=[...document.querySelectorAll('#pwb-event-list .project-workbench-list-item')].find(item=>item.innerText.includes('体重'));
      row?.querySelector('.pwb-event-history summary')?.click();return Boolean(row);
    })),true);
    await until("(()=>{const row=[...document.querySelectorAll('#pwb-event-list .project-workbench-list-item')].find(item=>item.innerText.includes('体重'));return row?.querySelector('.pwb-event-history select')?.options.length===2})()",'事件版本列表');
    await evaluate(expression(()=>{
      const row=[...document.querySelectorAll('#pwb-event-list .project-workbench-list-item')].find(item=>item.innerText.includes('体重'));
      const control=row.querySelector('.pwb-event-history select');control.value='1';control.dispatchEvent(new Event('change',{bubbles:true}));
    }));
    await until("(()=>{const row=[...document.querySelectorAll('#pwb-event-list .project-workbench-list-item')].find(item=>item.innerText.includes('体重'));return row?.querySelector('.pwb-event-history > div')?.textContent.includes('21.5')})()",'读取体重版本 1');
    const historyText=await evaluate(expression(()=>{const row=[...document.querySelectorAll('#pwb-event-list .project-workbench-list-item')].find(item=>item.innerText.includes('体重'));return row.querySelector('.pwb-event-history > div').innerText;}));
    assert.match(historyText,/创建个体事件/);
    const historyRaw=await evaluate(expression(()=>{const row=[...document.querySelectorAll('#pwb-event-list .project-workbench-list-item')].find(item=>item.innerText.includes('体重'));return row.querySelector('.pwb-event-history pre')?.textContent||'';}));
    assert.match(historyRaw,/"ledger": "模拟台账"/);

    // Legacy free-form fields and batch observations remain separate editable paths.
    assert.equal(await evaluate(expression(()=>{
      const row=[...document.querySelectorAll('#pwb-event-list .project-workbench-list-item')].find(item=>item.innerText.includes('模拟旧自由事件'));
      row?.querySelector(':scope > button')?.click();return Boolean(row);
    })),true);
    await until("document.getElementById('pwb-event-kind')?.value==='custom'",'旧自由事件载入');
    const freeExtra=await evaluate("document.getElementById('pwb-event-data').value");
    assert.match(freeExtra,/"nested"/);
    assert.match(freeExtra,/"keep": true/);
    assert.equal(await evaluate("document.getElementById('pwb-event-note').value"),'模拟旧自由事件');
    await click('#pwb-event-save');
    await until("Array.from(document.querySelectorAll('#pwb-event-list .project-workbench-list-item')).some(row=>row.innerText.includes('模拟旧自由事件')&&row.innerText.includes('版本 2'))",'旧自由事件仍可保存');
    const batchState=await evaluate(expression(()=>{
      const row=[...document.querySelectorAll('#pwb-event-list .project-workbench-list-item')].find(item=>item.innerText.includes('模拟批量观察'));
      return {exists:Boolean(row),button:row?.querySelector(':scope > button')?.textContent||'',summary:row?.querySelector('.pwb-event-summary')?.textContent||''};
    }));
    assert.deepEqual(batchState,{exists:true,button:'更正',summary:''});

    // Timeline filters by kind, individual, and local calendar range with explicit errors.
    await select('#pwb-event-filter-kind','weight');
    await until("document.getElementById('pwb-event-count')?.textContent==='1'",'按类型筛选体重');
    assert.match(await text('#pwb-event-filter-state'),/显示 1 \/ 4 条/);
    await select('#pwb-event-filter-individual',seeded.b.id);
    await until("document.getElementById('pwb-event-count')?.textContent==='0'",'类型与个体交集为空');
    await click('#pwb-event-filter-clear');
    await until("document.getElementById('pwb-event-count')?.textContent==='4'",'清空事件筛选');
    await fill('#pwb-event-filter-start','2024-02-11');
    await fill('#pwb-event-filter-end','2024-02-20');
    await until("document.getElementById('pwb-event-count')?.textContent==='3'",'按日期范围筛选');
    assert.match(await text('#pwb-event-filter-state'),/2024-02-11 至 2024-02-20（含首尾）/);
    await fill('#pwb-event-filter-start','2024-02-20');
    await fill('#pwb-event-filter-end','2024-02-11');
    await until("document.getElementById('pwb-event-filter-state')?.dataset.error==='true'",'事件起止倒置提示');
    assert.match(await text('#pwb-event-filter-state'),/起始日期不能晚于结束日期/);
    assert.equal(await evaluate("document.getElementById('pwb-event-count').textContent"),'0');
    await click('#pwb-event-filter-clear');
    await until("document.getElementById('pwb-event-count')?.textContent==='4'",'再次清空事件筛选');

    // Review range validation, generated checklists, explicit replacement, and old-preview invalidation.
    await click('.flow-tabs [data-section="review"]');
    await until("document.getElementById('pwb-review-period')?.getClientRects().length>0",'复盘页可见');
    const reviewHelp=await text('#pwb-review-period');
    assert.match(reviewHelp,/会替换实验记录和事件的勾选/);
    assert.match(reviewHelp,/并使旧预览失效/);
    assert.match(reviewHelp,/范围外条目不会进入清单、离线预览或保存/);

    await fill('#pwb-review-start','2024-02-20');
    await fill('#pwb-review-end','2024-02-11');
    await until("document.getElementById('pwb-review-range')?.dataset.error==='true'",'复盘倒置日期错误');
    assert.match(await text('#pwb-review-range'),/起始日期不能晚于结束日期/);
    assert.equal(await evaluate("document.getElementById('pwb-review-preview').disabled"),true);
    assert.equal(await evaluate("document.getElementById('pwb-review-apply').disabled"),true);
    assert.equal(await evaluate("document.querySelectorAll('#pwb-review-entries input,#pwb-review-events input').length"),0);
    assert.equal(await evaluate("document.querySelectorAll('#pwb-review-individuals input').length"),2);

    await click('#pwb-review-clear');
    await until("document.querySelectorAll('#pwb-review-entries input').length===3&&document.querySelectorAll('#pwb-review-events input').length===4",'清空日期后恢复复盘清单');
    await fill('#pwb-review-start','2024-02-11');
    await fill('#pwb-review-end','2024-02-20');
    await until("document.querySelectorAll('#pwb-review-entries input').length===1&&document.querySelectorAll('#pwb-review-events input').length===3",'复盘范围只显示范围内条目');
    const rangedIds=await evaluate(expression(()=>({
      entries:[...document.querySelectorAll('#pwb-review-entries input')].map(input=>input.value),
      events:[...document.querySelectorAll('#pwb-review-events input')].map(input=>input.value)
    })));
    assert.deepEqual(rangedIds.entries,[seeded.entries[1].id]);
    assert.deepEqual(new Set(rangedIds.events),new Set([seeded.batch.id,...seeded.events.filter(event=>['weight','custom'].includes(event.kind)).map(event=>event.id)]));
    assert.equal(rangedIds.events.includes(seeded.medication.id),false);

    // A preview based only on one individual is valid; pressing the quick range replacement changes
    // only experiment/event checks and invalidates that preview immediately.
    await evaluate(expression(id=>{
      const input=document.querySelector('#pwb-review-individuals input[value="'+id+'"]');
      input.checked=true;input.dispatchEvent(new Event('change',{bubbles:true}));
    },seeded.a.id));
    await click('#pwb-review-preview');
    await until("!document.getElementById('pwb-review-save').disabled",'仅个体预览生成',10000);
    await click('#pwb-review-apply');
    await until("document.getElementById('pwb-review-save').disabled",'快捷筛选替换选择后旧预览失效');
    assert.match(await text('#pwb-review-state'),/替换实验和事件选择/);
    assert.match(await text('#pwb-review-state'),/旧预览已失效/);
    const afterApply=await evaluate(expression((aId,bId)=>({
      entries:[...document.querySelectorAll('#pwb-review-entries input')].every(input=>input.checked),
      events:[...document.querySelectorAll('#pwb-review-events input')].every(input=>input.checked),
      a:document.querySelector('#pwb-review-individuals input[value="'+aId+'"]').checked,
      b:document.querySelector('#pwb-review-individuals input[value="'+bId+'"]').checked
    }),seeded.a.id,seeded.b.id));
    assert.deepEqual({entries:afterApply.entries,events:afterApply.events,a:afterApply.a,b:afterApply.b},{entries:true,events:true,a:true,b:false});
    assert.match(await text('#pwb-review-range'),/已选实验 1 条 · 个体 1 个 · 事件 3 条/);

    await click('#pwb-review-preview');
    await until("!document.getElementById('pwb-review-save').disabled",'再次生成范围内离线预览',10000);
    const report=await text('#pwb-review-preview-output');
    assert.match(report,/复盘日期范围：2024-02-11 至 2024-02-20（含首尾）/);
    assert.match(report,/实验\s+1/);
    assert.match(report,/个体\s+1/);
    assert.match(report,/事件\s+3/);
    assert.doesNotMatch(report,/模拟登记药名|2024-02-25|2024-03-05/);
    await click('#pwb-review-save');
    await until("document.getElementById('pwb-review-state')?.textContent.includes('已保存本机复盘版本 1')",'保存范围内离线复盘',10000);
    await click('#pwb-history summary');
    await until("document.querySelector('#pwb-history-output .review-totals')",'读取已保存复盘版本',10000);
    const savedReport=await text('#pwb-history-output');
    assert.match(savedReport,/复盘日期范围：2024-02-11 至 2024-02-20（含首尾）/);
    assert.match(savedReport,/事件\s+3/);

    assert.deepEqual(app.errors,[]);
    assert.deepEqual(app.external,[]);
    assert.equal(await evaluate("document.getElementById('pwb-review-save').disabled"),false);
  }finally{
    await app.close();
    rmSync(out,{recursive:true,force:true});
  }
});
