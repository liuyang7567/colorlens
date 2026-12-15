import {request,saveBlob} from './transport.mjs';

export function usageLabel({usage}={}){
  return usage?`Token ${usage.total_tokens} · 输入 ${usage.prompt_tokens} / 输出 ${usage.completion_tokens}`:'供应商未返回可核对的 Token 用量';
}

export const aiLabels={summary:'摘要 · AI 草稿',evidence:'模型引用的实验依据',issues:'模型识别的异常',hypotheses:'待验证原因假设',next_steps:'下一步验证建议',report_draft:'实验报告草稿',missing_info:'还缺哪些信息'};

// Only the server sets this field after replacing a rejected model summary.
export function reviewLabels(result){
  return result.summary_source==='local_quality'?{...aiLabels,summary:'摘要 · ColorLens 本地质检'}:aiLabels;
}

// Copy/export uses the saved response, independent of which details are expanded.
export function reviewText(run,metadata){
  const {result,sources}=run;
  const body=result.report_draft||Object.entries(reviewLabels(result)).flatMap(([key,title])=>{
    const value=result[key];
    if(!value?.length)return [];
    return [title+'\n'+(Array.isArray(value)?value.join('\n'):value)];
  }).join('\n\n');
  const heading=result.summary_source==='local_quality'?'ColorLens · 本地质检及 AI 片段，须人工核对':'ColorLens · AI 草稿，须人工核对';
  return [heading,result.quality_notice,metadata,
    `实验 ${run.entry_id} · 请求 ${run.input_hash}`,
    sources?.analyses?.length?'数值快照 '+sources.analyses.join('、'):'',body].filter(Boolean).join('\n\n');
}

export function reviewTools(container,run,regenerate,status){
  const {result,model,created_at,revision}=run;
  const meta=document.createElement('p');
  meta.className='cloud-status';
  meta.textContent=`${model} · ${created_at} · 版本 ${revision} · ${usageLabel(result)}`;
  container.prepend(meta);
  if(result.quality_notice){
    const warning=document.createElement('strong');warning.className='cloud-warning';
    warning.textContent=result.quality_notice;container.prepend(warning);
  }
  if(!regenerate)return;
  const actions=document.createElement('div');actions.className='cloud-actions';
  function action(id,label,handler){
    const button=document.createElement('button');button.type='button';button.id=id;
    button.className='button secondary';button.textContent=label;button.onclick=handler;actions.append(button);
  }
  const report=result.report_draft;
  const content=reviewText(run,meta.textContent);
  action('ai-copy',report?'复制报告':'复制解读',async()=>{
    try {await navigator.clipboard.writeText(content);status.textContent='已复制草稿及来源。';}
    catch {status.textContent='剪贴板不可用，可导出文本。';}
  });
  action('ai-text-export',report?'导出报告':'导出解读',()=>saveBlob(new Blob([content],{type:'text/plain;charset=utf-8'}),`ColorLens-${run.id}.txt`));
  action('ai-regenerate','重新生成…',regenerate);
  container.append(actions);
}

export function mountTutor(dialog,render,readLesson){
  const view=dialog('lesson-ai','DeepSeek · 教学助手',`<strong class="cloud-warning">SIMULATED / 教学模拟数据</strong>
    <p id="lesson-ai-quota"></p><label>课堂问题（可选）<textarea id="lesson-question" rows="2" maxlength="500" placeholder="当前步骤有哪些常见误差？"></textarea></label>
    <button id="lesson-preview" class="button secondary">预览本步数据</button><pre id="lesson-context" hidden></pre>
    <label class="cloud-consent" hidden><input type="checkbox" id="lesson-allow">允许将以上模拟读数、步骤和问题发送给 DeepSeek，独立保存课堂记录。与科研解读共用额度。</label>
    <button class="button primary" id="lesson-send" disabled>确认发送</button>
    <p class="cloud-status" role="status"></p><div class="ai-output"></div>`);
  view.setAttribute('aria-labelledby','tutor-heading');view.querySelector('h2').id='tutor-heading';
  const get=sel=>view.querySelector(sel),question=get('#lesson-question'),preview=get('#lesson-preview'),allow=get('#lesson-allow');
  const send=get('#lesson-send'),status=get('[role=status]'),output=get('.ai-output'),detail=get('pre');
  let sequence=0,prepared=null,revision=0,sessionId=null,running=false,configured=false,restriction='尚未确认服务状态';
  function invalidate(){
    ++sequence;prepared=null;allow.checked=false;allow.parentElement.hidden=true;send.disabled=true;
    detail.hidden=true;detail.textContent='';preview.disabled=running;
  }
  const active=()=>view.open&&window.ColorLensLesson.active;
  const payload=()=>({task:'teaching',id:sessionId,revision,lesson:readLesson(),question:question.value});
  question.oninput=()=>{invalidate();status.textContent='问题已更新，请重新预览。';};
  allow.onchange=()=>{send.disabled=!(prepared&&configured&&allow.checked&&!running);};
  preview.onclick=async()=>{
    if(!active()||running)return;
    invalidate();const ticket=sequence;
    preview.disabled=true;status.textContent='正在准备本步读数…';
    try{
      revision++;
      const data=payload(),response=await request('/api/ai/preview',data);
      if(!active()||sequence!==ticket)return;
      detail.textContent=JSON.stringify(response.context,null,2);detail.hidden=false;
      prepared={data,hash:response.preview_hash};allow.parentElement.hidden=false;
      status.textContent=configured?'请核对并授权本次发送。':`仅预览 · ${restriction}，未发送资料。`;
    }catch(e){if(ticket===sequence)status.textContent=e.message;}
    finally{if(ticket===sequence)preview.disabled=false;}
  };
  send.onclick=async()=>{
    if(!active()||!prepared||send.disabled||running)return;
    if(JSON.stringify(prepared.data)!==JSON.stringify(payload())){invalidate();status.textContent='练习已变化，请重新预览。';return;}
    const body={...prepared.data,preview_hash:prepared.hash,consent:true};
    running=true;invalidate();const ticket=sequence;
    question.disabled=true;output.replaceChildren();status.textContent='正在请求教学解读…';
    try{
      const run=await request('/api/ai/run',body);
      if(!active()||sequence!==ticket)return;
      render(output,run.result);reviewTools(output,run);status.textContent=run.result.partial?'可复核的片段已保存到独立教学记录中。':'本步反馈已保存在独立教学记录中。';
    }catch(e){if(ticket===sequence)status.textContent=e.message;}
    finally{running=false;question.disabled=false;preview.disabled=false;if(active())quota();}
  };
  async function quota(){
    const id=sessionId;
    configured=false;restriction='尚未确认服务状态';allow.disabled=true;allow.onchange();
    try{
      const q=await request('/api/ai/status',{});
      if(!active()||sessionId!==id)return;
      restriction=!q.configured?'尚未配置密钥':q.user_used>=q.user_limit||q.global_used>=q.global_limit?'今日额度已用完':'';
      configured=!restriction;
      get('#lesson-ai-quota').textContent=`${q.model} · 今日 ${q.user_used}/${q.user_limit} · ${restriction||'服务已配置'}`;
      if(prepared)status.textContent=configured?'请核对并授权本次发送。':`仅预览 · ${restriction}，未发送资料。`;
      allow.disabled=!configured;allow.onchange();
    }catch(e){if(active())status.textContent=e.message;}
  }
  view.onclose=()=>{invalidate();output.replaceChildren();question.value='';configured=false;};
  window.ColorLensTutor={open(){
    if(!window.ColorLensLesson.active||view.open||running)return;
    invalidate();sessionId='lesson-'+readLesson().session;revision=0;
    status.textContent='只发送本步预览，不包含照片、笔记或真实实验。';get('#lesson-ai-quota').textContent='';
    view.showModal();quota();
  },close(){if(view.open)view.close();}};
}
