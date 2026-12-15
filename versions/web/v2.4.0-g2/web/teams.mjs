import {request,saveBlob} from './transport.mjs';
import {confirmWorkspaceAction,startListLoad,workspaceAction} from './pages.mjs';

const element=id=>document.getElementById(id);
const roleNames={owner:'负责人',editor:'编辑者',reviewer:'评阅者',viewer:'只读成员'};
const statusNames={pending:'待评阅',changes_requested:'需修改',approved:'已通过评阅',withdrawn:'已撤回'};
const fieldNames={title:'实验标题',date:'实验日期',project:'原课程 / 课题',operator:'记录的操作者',kind:'实验类别',tags:'标签',purpose:'目的',materials:'材料',procedure:'步骤',results:'结果',discussion:'讨论',body:'正文',template_fields:'结构化字段'};
function node(tag,text,className){const result=document.createElement(tag);if(text!==undefined)result.textContent=text;if(className)result.className=className;return result;}
function option(value,label){const result=node('option',label);result.value=value;return result;}
function button(label,action,className='button secondary'){const result=node('button',label,className);result.type='button';result.onclick=action;return result;}
function roleSelect(value){const select=node('select');for(const role of ['editor','reviewer','viewer'])select.append(option(role,roleNames[role]));select.value=value;return select;}
export function mountTeams(){
  const page=node('section');page.id='teams-page';page.className='workspace-page';page.hidden=true;page.tabIndex=-1;page.setAttribute('aria-labelledby','teams-title');
  page.innerHTML=`<div class="dialog-header"><div><h1 id="teams-title">团队与评阅</h1><p>私人记录不自动公开；主动提交文字副本，按版本讨论。</p></div><a class="button secondary" href="#notebook">返回我的实验</a></div>
    <p class="cloud-warning">编辑者提交自己的笔记，评阅者给出意见，只读成员仅查看。原附件、正文图片、AI 草稿和修改历史不共享；评阅通过不锁定私人原件，也不是电子签名。团队内的文字可被复制，撤回或移除成员不能收回已复制内容。</p>
    <p id="teams-status" class="cloud-status" role="status" aria-live="polite"></p>
    <div id="team-inbox"></div><div class="team-grid"><form id="team-create-form"><h2>创建团队</h2><label>团队名称<input id="team-name" maxlength="100" required></label><button class="button primary">创建团队</button></form><section><h2>我的团队</h2><label>选择团队<select id="team-select"><option value="">请选择团队</option></select></label><button id="teams-refresh" type="button" class="button secondary" data-optic="sync">刷新团队与邀请</button>
      <div id="team-selection-error" class="spectral-form-error" hidden><p role="alert"></p><button id="team-selection-retry" type="button" class="button secondary" data-optic="sync">重试读取团队</button></div></section></div>
    <section id="team-detail" hidden><h2 id="team-heading"></h2><p id="team-role"></p><details><summary>成员与邀请</summary><div id="team-members"></div><form id="team-invite-form" hidden><h3>邀请已验证邮箱的用户</h3><p>邀请在对方的“团队与评阅”页面出现，7 天有效，不发送邮件。新用户仍需先按实验室注册邀请制创建账号，团队邀请不等于注册邀请码。</p><label>对方邮箱<input id="team-invite-email" type="email" maxlength="254" required></label><label>团队角色<select id="team-invite-role"><option value="editor">编辑者</option><option value="reviewer">评阅者</option><option value="viewer">只读成员</option></select></label><button class="button secondary">创建团队邀请</button></form><div id="team-pending-invites"></div></details>
    <form id="team-project-form" hidden><h3>新建项目</h3><label>项目名称<input id="team-project-title" maxlength="100" required></label><label>项目说明<textarea id="team-project-description" rows="2" maxlength="2000"></textarea></label><button class="button secondary">新建项目</button></form>
    <label>项目筛选<select id="team-project-filter"><option value="">全部项目</option></select></label><p id="team-project-description-view"></p><div class="cloud-actions"><button id="team-new-submission" type="button" class="button primary" hidden data-optic="create">提交我的实验文字</button></div>
    <form id="team-submit-form" hidden><h3 id="team-submit-heading">主动提交文字副本</h3><p>仅提交下方预览；引用不会随原笔记自动更新。每次发布新版本会重置为“待评阅”。</p><label>目标团队项目<select id="team-submit-project" required></select></label><div id="team-note-picker"><label>搜索自己的实验<input id="team-note-query" maxlength="200" type="search"></label><button id="team-find-notes" type="button" class="button secondary" data-optic="find">搜索已保存笔记</button><label>笔记（最多显示前 40 条，请用标题缩小范围）<select id="team-submit-note" required></select></label></div><button id="team-preview" type="button" class="button secondary" data-optic="image">预览将提交的文字</button><div id="team-preview-content"></div><label class="cloud-consent"><input id="team-consent" type="checkbox"> 我有权将以上文字提交给当前团队的所有成员，并了解团队角色与成员今后可能变更。</label><div class="cloud-actions"><button id="team-publish" class="button primary" disabled data-optic="send">确认提交文字副本</button><button id="team-cancel-submit" type="button" class="button secondary">取消</button></div></form>
    <section class="team-review-queue" aria-labelledby="team-submissions-heading"><h3 id="team-submissions-heading">项目提交</h3><div id="team-review-filters" role="group" aria-label="筛选评阅状态"></div><p id="team-review-count" class="cloud-status" role="status"></p><div id="team-submissions"></div></section>
    <section id="team-record" hidden><div class="dialog-header"><h2 id="team-record-title"></h2><button id="team-record-refresh" type="button" class="button secondary" data-optic="sync">刷新此提交</button></div><p id="team-record-meta"></p><label id="team-version-label">查看提交版本<select id="team-version"></select></label><div id="team-record-content"></div><div class="cloud-actions"><button id="team-update" type="button" class="button secondary" hidden>从我的原笔记发布新版本</button></div><form id="team-comment-form" hidden><label>评语 / 撤回说明（最多 2000 字，按所示版本保存）<textarea id="team-comment" rows="4" maxlength="2000" required></textarea></label><div class="cloud-actions"><button id="team-comment-send" class="button secondary" type="submit" data-optic="send">添加评论</button><button id="team-review-changes" type="button" class="button secondary" hidden>要求修改</button><button id="team-review-approve" type="button" class="button primary" hidden>通过评阅</button><button id="team-withdraw" type="button" class="button secondary" hidden>撤回此提交</button></div></form><h3>按版本保留的动态</h3><div id="team-events"></div></section></section>`;
  document.querySelector('main').append(page);
  const navigation=button('团队与评阅',()=>window.ColorLensNotebook.openPage('teams').catch(error=>toast(error.message,true)),'nav-button');navigation.id='nav-teams';navigation.dataset.view='teams';element('nav-archive').before(navigation);
  const mobile=button('团队与评阅',navigation.onclick);mobile.dataset.view='teams';document.querySelector('.mobile-nav').append(mobile);
  const teamSelect=element('team-select'),teamDetail=element('team-detail'),teamInbox=element('team-inbox');
  const teamCreate=element('team-create-form'),teamRefresh=element('teams-refresh');
  const selectionError=element('team-selection-error'),selectionRetry=element('team-selection-retry');
  let current=null,record=null,prepared=null,updating=null,userId=null,dirty=false,displayedVersion=null;
  let reviewFilter='all';
  let selectionLoad=null,teamListLoad=null;
  const status=value=>{element('teams-status').textContent=value;};
  const mayReplace=async invoker=>!page.inert&&(!dirty||await confirmWorkspaceAction(page,'放弃未提交输入',
    '团队与评阅中有尚未提交的输入。确认后将放弃这些输入。',invoker))&&!page.inert;
  const run=workspaceAction(page,error=>{status(error.message);toast(error.message,true);});
  function markCurrentSubmission(){
    for(const card of element('team-submissions').querySelectorAll('[data-submission-id]')){
      const control=card.querySelector('button');
      if(card.dataset.submissionId===record?.id)control.setAttribute('aria-current','true');
      else control.removeAttribute('aria-current');
    }
  }
  function clearPrepared(){prepared=null;element('team-consent').checked=false;element('team-publish').disabled=true;element('team-preview-content').replaceChildren();}
  function renderText(target,snapshot){
    target.replaceChildren();if(!snapshot){target.append(node('p','已撤回：不再显示提交正文或历史版本。团队内已复制的内容无法远程收回。'));return;}
    target.append(node('p',snapshot.notice,'cloud-warning'),node('p',`私人原件版本 ${snapshot.source_revision} · 提交于 ${snapshot.submitted_at}`));
    for(const [key,value] of Object.entries(snapshot.data)){
      if(value===''||value===null||value===undefined)continue;
      target.append(node('h3',fieldNames[key]??key),node('pre',key==='template_fields'?value.map(field=>`${field.label}${field.unit?'（'+field.unit+'）':''}：${String(field.value)}`).join('\n'):Array.isArray(value)?value.join('、'):String(value)));
    }
  }
  function renderSubmissions(){
    const target=element('team-submissions'),projectId=element('team-project-filter').value;
    const projects=new Map(current.projects.map(project=>[project.id,project]));
    const items=current.submissions.filter(item=>!projectId||item.project_id===projectId);
    const filtered=items.filter(item=>reviewFilter==='all'||item.status===reviewFilter);
    element('team-project-description-view').textContent=projects.get(projectId)?.description||'';
    element('team-review-count').textContent=`显示 ${filtered.length} 份提交，共 ${items.length} 份。`;
    const filters=element('team-review-filters');filters.replaceChildren();
    for(const [key,title] of Object.entries({all:'全部',...statusNames})){
      const count=key==='all'?items.length:items.filter(item=>item.status===key).length;
      const control=button(title+' '+count,()=>{
        reviewFilter=key;renderSubmissions();filters.querySelector('[aria-pressed=true]').focus();
      });
      control.setAttribute('aria-pressed',String(reviewFilter===key));filters.append(control);
    }
    target.replaceChildren();
    for(const item of filtered){
      const article=node('article',undefined,'team-submission');article.dataset.submissionId=item.id;
      const label=node('span',statusNames[item.status],'team-review-badge');label.dataset.status=item.status;
      const summary=node('div');
      summary.append(node('h4',item.title),node('small',`${projects.get(item.project_id)?.title??'项目'} · ${memberName(item.owner)} · v${item.version}`));
      const canReview=['owner','reviewer'].includes(current.role)&&item.owner!==userId&&item.status==='pending';
      const open=button(canReview?'查看并评阅':'在线查看',async event=>{if(await mayReplace(event.currentTarget))run(()=>loadRecord(item.id),element('team-record-title'));});
      article.append(label,summary,open);
      target.append(article);
    }
    if(!filtered.length){
      const empty=node('div',undefined,'empty-result team-empty-queue');
      empty.append(node('p',items.length?'没有符合此状态的提交。':'此项目还没有提交。'));
      if(items.length)empty.append(button('查看全部状态',()=>{
        reviewFilter='all';renderSubmissions();filters.querySelector('[aria-pressed=true]').focus();
      }));
      target.append(empty);
    }
    markCurrentSubmission();
  }
  function memberName(id){return (current.members.find(member=>member.id===id)?.name??'已移除成员')+' · '+id.slice(0,8);}
  async function loadTeam(id,signal){
    status('正在读取团队与评阅…');
    const finishLoading=startListLoad(element('team-submissions'));
    let result;
    try {
      result=await request('/api/teams/detail',{team_id:id},{signal});
      signal?.throwIfAborted();
    } finally {
      finishLoading();
    }
    if(current?.id!==result.id)reviewFilter='all';
    current=result;record=null;dirty=false;clearPrepared();element('team-detail').hidden=false;element('team-record').hidden=true;element('team-submit-form').hidden=true;element('team-select').value=id;renderTeam();status('团队资料已读取；只包含主动提交的文字。');
  }
  function finishSelection(){
    selectionLoad=null;
    teamSelect.value=current?.id??'';
    teamDetail.hidden=!current;
    teamDetail.inert=teamCreate.inert=teamInbox.inert=teamRefresh.disabled=false;
  }
  function leave(){
    selectionError.hidden=true;
    if(!selectionLoad)return;
    selectionLoad.controller.abort();
    finishSelection();
  }
  async function selectTeam(id){
    selectionLoad?.controller.abort();
    const controller=new AbortController();
    selectionLoad={id,controller};
    teamSelect.value=id;
    teamDetail.hidden=current?.id!==id;
    teamDetail.inert=teamCreate.inert=teamInbox.inert=teamRefresh.disabled=true;
    selectionError.hidden=true;
    try {
      await loadTeam(id,controller.signal);
    } catch(error) {
      if(controller.signal.aborted)return;
      status('团队详情未能载入。');
      selectionError.querySelector('[role=alert]').textContent='未能读取团队详情。'+error.message;
      selectionRetry.onclick=()=>{
        const trigger=teamSelect.parentElement.querySelector('.spectral-select-trigger');
        (trigger??teamSelect).focus({preventScroll:true});
        void selectTeam(id);
      };
      selectionError.hidden=false;
    } finally {
      if(selectionLoad?.controller===controller)finishSelection();
    }
  }
  function renderTeam(){
    element('team-heading').textContent=current.name;element('team-role').textContent='我的角色：'+roleNames[current.role]+'。同名用户用独立账号编号区分，平台管理员并不自动获得团队访问权限。';
    const owner=current.role==='owner',editor=['owner','editor'].includes(current.role);element('team-invite-form').hidden=!owner;element('team-project-form').hidden=!editor;element('team-new-submission').hidden=!editor||!current.projects.length;
    const members=element('team-members');members.replaceChildren();
    for(const member of current.members){
      const row=node('div',undefined,'team-member');row.append(node('span',`${memberName(member.id)} · ${roleNames[member.role]}${member.disabled?' · 账号已停用':''}`));
      if(owner&&member.role!=='owner'){
        const select=roleSelect(member.role);select.setAttribute('aria-label','成员角色 '+member.id.slice(0,8));row.append(select,button('保存角色',()=>run(async()=>{await request('/api/teams/member',{team_id:current.id,user_id:member.id,role:select.value});await loadTeam(current.id);status('角色已更新，后续请求立即按新角色鉴权。');})),button('移除成员',()=>run(async()=>{const team=current;
        if(!await confirmWorkspaceAction(page,'移除成员','该成员将失去团队访问权限。对方已保存的副本仍由对方持有。')||current!==team)return;
        await request('/api/teams/member',{team_id:team.id,user_id:member.id,role:'remove'});await loadTeam(team.id);})));}
      members.append(row);
    }
    const pending=element('team-pending-invites');pending.replaceChildren();
    for(const invite of current.invites){const row=node('p',`${invite.email} · ${roleNames[invite.role]} · 到期 ${new Date(invite.expires*1000).toLocaleDateString()}`);row.append(button('取消邀请',()=>run(async()=>{await request('/api/teams/cancel',{team_id:current.id,invite_id:invite.id});await loadTeam(current.id);})));pending.append(row);}
    for(const id of ['team-project-filter','team-submit-project']){const select=element(id),old=select.value;select.replaceChildren();if(id==='team-project-filter')select.append(option('','全部项目'));for(const project of current.projects)select.append(option(project.id,project.title));if([...select.options].some(item=>item.value===old))select.value=old;}
    renderSubmissions();
  }
  async function open(signal){
    leave();
    const load={};
    teamListLoad=load;
    teamSelect.disabled=true;
    try {
      const result=await request('/api/teams',undefined,{signal});
      signal?.throwIfAborted();
      if(teamListLoad!==load)return;
      userId=result.user_id;
      teamSelect.replaceChildren(option('','请选择团队'));
      for(const team of result.items)teamSelect.append(option(team.id,team.name+' · '+roleNames[team.role]));
      if(current)teamSelect.value=current.id;
      teamInbox.replaceChildren();for(const invite of result.invites){const row=node('p',`团队邀请：${invite.name} · ${roleNames[invite.role]} · 7 天内接受`);row.append(button('接受邀请',async event=>{if(await mayReplace(event.currentTarget))run(async()=>{await request('/api/teams/accept',{invite_id:invite.id});dirty=false;await open();await loadTeam(invite.team_id);});}));teamInbox.append(row);}
      if(current&&!result.items.some(team=>team.id===current.id)){current=null;record=null;teamDetail.hidden=true;status('原团队已不可访问，页面中的团队内容已收起。');}
      else if(current&&!dirty)await loadTeam(current.id,signal);
      else status('选择团队，或创建新的实验室团队。团队邀请不会发送邮件。');
    } finally {
      if(teamListLoad===load)teamSelect.disabled=false;
    }
  }
  async function loadRecord(id,version){
    const value=await request('/api/teams/submission',{id,...version?{version}:{}});record=value;dirty=false;element('team-comment').value='';element('team-record').hidden=false;element('team-record-title').textContent=value.title;
    element('team-record-title').tabIndex=-1;
    markCurrentSubmission();
    const displayed=version??value.version,latest=displayed===value.version,active=value.status!=='withdrawn';displayedVersion=displayed;element('team-record-meta').textContent=`${statusNames[value.status]} · 当前提交 v${value.version} · 正在查看 v${displayed} · SHA-256 ${value.sha256??'已撤回'}`;
    const select=element('team-version');select.replaceChildren();for(const item of value.versions)select.append(option(item.version,'版本 '+item.version+' · '+item.created_at));select.value=String(displayed);element('team-version-label').hidden=!active;
    renderText(element('team-record-content'),value.snapshot);const own=value.owner===userId,owner=current.role==='owner',comment=['owner','editor','reviewer'].includes(current.role),review=['owner','reviewer'].includes(current.role)&&!own;
    element('team-comment-form').hidden=!active||!latest||!(comment||own);element('team-comment-send').hidden=!comment;element('team-review-changes').hidden=element('team-review-approve').hidden=!review;element('team-withdraw').hidden=!(own||owner);element('team-update').hidden=!own||!active||!latest||!['owner','editor'].includes(current.role);
    const timeline=node('ol',undefined,'review-timeline');
    for(const event of [...value.events].reverse()){
      const entry=node('li'),time=node('time',new Date(event.created_at).toLocaleString('zh-CN'));
      time.dateTime=event.created_at;
      entry.append(node('strong',`v${event.version} · ${statusNames[event.kind]??(event.kind==='submit'?'提交':'评论')}`),
        node('small',event.actor_name+' · '+event.owner.slice(0,8)),time,node('p',event.text));
      timeline.append(entry);
    }
    element('team-events').replaceChildren(timeline);
    element('team-record').scrollIntoView({block:'start'});status('正在查看团队文字副本；没有读取原附件或 AI。');
  }
  async function findNotes(){const result=await request('/api/notebook?'+new URLSearchParams({q:element('team-note-query').value,offset:'0'}));const select=element('team-submit-note');select.replaceChildren(option('','请选择笔记'));for(const entry of result.entries)select.append(option(entry.id,entry.data.title+' · 原件 v'+entry.revision));clearPrepared();status('读取了 '+result.entries.length+' / '+result.total+' 条符合条件的已保存笔记。');}
  async function beginSubmit(update=null){updating=update;clearPrepared();element('team-submit-form').hidden=false;element('team-submit-heading').textContent=update?'向同一项目发布新版本':'主动提交文字副本';element('team-note-picker').hidden=Boolean(update);element('team-submit-note').required=!update;element('team-submit-project').disabled=Boolean(update);if(update)element('team-submit-project').value=update.project_id;else{if(element('team-project-filter').value)element('team-submit-project').value=element('team-project-filter').value;await findNotes();}element('team-submit-form').scrollIntoView({block:'start'});}
  teamRefresh.onclick=async event=>{if(await mayReplace(event.currentTarget))run(async()=>{dirty=false;await open();});};
  teamSelect.onchange=async()=>{
    const id=teamSelect.value;
    teamSelect.value=selectionLoad?.id??current?.id??'';
    if(!await mayReplace(teamSelect)||page.hidden)return;
    if(id){await selectTeam(id);return;}
    leave();
    current=null;
    record=null;
    dirty=false;
    teamSelect.value='';
    teamDetail.hidden=true;
  };
  element('team-create-form').onsubmit=event=>run.submit(event,async()=>{const result=await request('/api/teams/create',{name:element('team-name').value});element('team-create-form').reset();dirty=false;await open();await loadTeam(result.id);});
  element('team-invite-form').onsubmit=event=>run.submit(event,async()=>{await request('/api/teams/invite',{team_id:current.id,email:element('team-invite-email').value,role:element('team-invite-role').value});element('team-invite-form').reset();await loadTeam(current.id);status('已创建团队内邀请；对方登录后进入“团队与评阅”接受，不会发送邮件。');});
  element('team-project-form').onsubmit=event=>run.submit(event,async()=>{const created=await request('/api/teams/project',{team_id:current.id,title:element('team-project-title').value,description:element('team-project-description').value});element('team-project-form').reset();await loadTeam(current.id);element('team-project-filter').value=created.id;renderSubmissions();});
  element('team-project-filter').onchange=()=>{reviewFilter='all';renderSubmissions();};
  element('team-new-submission').onclick=async event=>{if(await mayReplace(event.currentTarget))run(()=>beginSubmit());};element('team-update').onclick=async event=>{if(await mayReplace(event.currentTarget))run(()=>beginSubmit(record));};
  element('team-find-notes').onclick=()=>run(findNotes);
  for(const id of ['team-submit-note','team-submit-project'])element(id).onchange=clearPrepared;
  element('team-preview').onclick=()=>run(async()=>{prepared=await request('/api/teams/preview',{project_id:element('team-submit-project').value,entry_id:updating?.source_id??element('team-submit-note').value});element('team-consent').checked=false;element('team-publish').disabled=true;renderText(element('team-preview-content'),prepared.snapshot);status('请核对预览文字，确认后再提交。');});
  element('team-consent').onchange=()=>{element('team-publish').disabled=!prepared||!element('team-consent').checked;};
  element('team-cancel-submit').onclick=async event=>{if(!await mayReplace(event.currentTarget))return;clearPrepared();updating=null;element('team-submit-form').hidden=true;dirty=false;};
  element('team-submit-form').onsubmit=event=>run.submit(event,async()=>{if(!prepared||!element('team-consent').checked)throw new Error('请先预览并确认本次提交。');const saved=await request('/api/teams/submit',{...updating?{id:updating.id,revision:updating.revision}:{},entry_id:prepared.entry_id,entry_revision:prepared.entry_revision,project_id:element('team-submit-project').value,consent:true});await loadTeam(current.id);await loadRecord(saved.id);status('文字副本已提交；私人笔记与原始文件保持私有。');});
  async function recordAction(action,decision){
    const submission=record,team=current,comment=element('team-comment').value;
    if(action==='withdraw'&&!await confirmWorkspaceAction(page,'撤回团队提交','团队将失去正文与历史版本的访问权限。已经复制的内容仍由持有人保留。'))return;
    if(record!==submission||current!==team)return;
    const result=await request('/api/teams/'+action,{id:submission.id,revision:submission.revision,text:comment,...decision?{status:decision}:{}});await loadTeam(team.id);await loadRecord(result.id);status(action==='withdraw'?'已撤回；私人原件未改变。':'已保存到提交 v'+result.version+' 的团队动态。');
  }
  const commentForm=element('team-comment-form');
  function reviewAction(action,decision){
    if(commentForm.reportValidity())run(()=>recordAction(action,decision),undefined,commentForm);
  }
  commentForm.onsubmit=event=>run.submit(event,()=>recordAction('comment'));
  element('team-review-changes').onclick=()=>reviewAction('review','changes_requested');
  element('team-review-approve').onclick=()=>reviewAction('review','approved');
  element('team-withdraw').onclick=()=>reviewAction('withdraw');
  element('team-record-refresh').onclick=async event=>{if(await mayReplace(event.currentTarget))run(()=>loadRecord(record.id));};element('team-version').onchange=async event=>{const select=event.currentTarget,version=Number(select.value);select.value=String(displayedVersion);if(await mayReplace(select))run(()=>loadRecord(record.id,version));};
  const exportButton=button('导出此提交 JSON',()=>run(async()=>{const archive=await request('/api/teams/archive',{id:record.id});saveBlob(new Blob([JSON.stringify(archive,null,2)],{type:'application/json'}),'ColorLens-team-submission-'+record.id+'.json');status('已主动导出此提交的文字版本与动态；不是全团队备份。');}));exportButton.id='team-record-export';element('team-record-refresh').after(exportButton);
  page.addEventListener('input',event=>{if(event.target.closest('form')&&event.target.id!=='team-note-query')dirty=true;});
  window.addEventListener('beforeunload',event=>{if(dirty||page.inert){event.preventDefault();event.returnValue='';}});
  return {open,leave};
}
