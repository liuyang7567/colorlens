import {request} from './transport.mjs';

export async function confirmWorkspaceAction(page, title, description, invoker) {
  const route = location.hash;
  const wasHidden = page.hidden;
  const confirmed = await window.ColorLensNotebook.confirmAction(title, description, {invoker});
  return Boolean(confirmed && location.hash === route && page.hidden === wasHidden);
}

export function workspaceAction(page, reportError) {
  const clearError = form => form?.querySelector(':scope > .spectral-form-error')?.remove();
  page.addEventListener('reset', event => clearError(event.target));

  async function run(operation, focusAfter, form) {
    if (page.inert) return;
    let focus = document.activeElement;
    let notice;
    clearError(form);
    page.inert = true;
    try {
      await operation();
      if (focusAfter) focus = focusAfter;
    } catch (error) {
      reportError(error);
      if (form && !page.hidden && !form.closest('[hidden]')) {
        notice = document.createElement('p');
        notice.className = 'spectral-form-error';
        notice.setAttribute('role','alert');
        notice.tabIndex = -1;
        notice.textContent = error.message;
        form.append(notice);
      }
    } finally {
      page.inert = false;
      if (!page.hidden && document.activeElement === document.body) {
        if (notice) notice.focus();
        else if (focus instanceof HTMLElement && page.contains(focus)) focus.focus({preventScroll:true});
      }
    }
  }
  run.submit = (event, operation) => {
    event.preventDefault();
    return run(operation, undefined, event.currentTarget);
  };
  return run;
}

const listLoads = new WeakMap();

export function startListLoad(list) {
  const load = {};
  listLoads.set(list, load);
  list.setAttribute('aria-busy','true');
  if (!list.childElementCount) {
    list.append(document.getElementById('workspace-loading-rows').content.cloneNode(true));
  }
  return () => {
    if (listLoads.get(list) !== load) return;
    listLoads.delete(list);
    list.removeAttribute('aria-busy');
    list.querySelector(':scope > .workspace-loading-rows')?.remove();
  };
}

export function mountWorkspacePages(){
  const main=document.querySelector('main');
  function convert(id,title){
    const original=document.getElementById(id),page=document.createElement('section');
    page.id=id;page.className='workspace-page';page.hidden=true;page.tabIndex=-1;
    page.append(...original.childNodes);original.replaceWith(page);main.append(page);
    const heading=page.querySelector('.dialog-header h2'),replacement=document.createElement('h1');
    replacement.id=id+'-heading';replacement.textContent=title;heading.replaceWith(replacement);page.setAttribute('aria-labelledby',replacement.id);
    const back=document.createElement('a');back.href='#notebook';back.className='button secondary';back.textContent='返回我的实验';page.querySelector('.close-dialog').replaceWith(back);
    return page;
  }
  convert('records-dialog','分析快照');
  const backup=convert('note-backup-dialog','数据与备份');
  const [backupIntro,importExplanation,quotaExplanation]=backup.querySelectorAll('.dialog-description');
  const dataPath=backup.querySelector('label'),actions=backup.querySelector('.backup-actions');
  const storage=document.createElement('section');storage.className='backup-panel';
  storage.innerHTML=`
    <h2 tabindex="-1">本机用量</h2>
    <p class="cloud-status" id="storage-status" role="status"></p>
    <div class="cloud-storage-summary">
      <section><h3>原始附件</h3><p id="storage-files-used">—</p><meter id="storage-files-meter" min="0" max="4294967296" value="0" aria-label="本机附件用量" hidden></meter></section>
      <section><h3>文字与历史</h3><p id="storage-documents-used">—</p><meter id="storage-documents-meter" min="0" max="536870912" value="0" aria-label="本机文字与历史用量" hidden></meter></section>
    </div>
    <button type="button" class="button secondary" id="storage-retry" hidden data-optic="sync">重新读取用量</button>`;
  dataPath.before(storage);storage.append(dataPath,quotaExplanation);
  const storageStatus=storage.querySelector('#storage-status');
  const storageRetry=storage.querySelector('#storage-retry');
  const usage=storage.querySelector('.cloud-storage-summary');
  const pathInput=dataPath.querySelector('input');
  const usageRows=[
    {key:'file_bytes',text:storage.querySelector('#storage-files-used'),meter:storage.querySelector('#storage-files-meter')},
    {key:'doc_bytes',text:storage.querySelector('#storage-documents-used'),meter:storage.querySelector('#storage-documents-meter')},
  ];
  let storageRequest=0;
  async function loadStorage() {
    const ticket=++storageRequest;
    usage.setAttribute('aria-busy','true');
    storageStatus.textContent='正在读取本机用量…';
    storageRetry.setAttribute('aria-disabled','true');
    dataPath.hidden=true;
    for (const {text,meter} of usageRows) {
      text.textContent='—';
      meter.hidden=true;
    }
    try {
      await window.ColorLensCloud.ready;
      const info=await request('/api/notebook/info');
      if(ticket!==storageRequest)return;
      for (const {key,text,meter} of usageRows) {
        text.textContent=`已用 ${(info[key]/1048576).toFixed(2)} / ${meter.max/1048576} MB`;
        meter.value=Math.min(info[key],meter.max);
        meter.hidden=false;
      }
      pathInput.value=info.data_directory;
      dataPath.hidden=false;
      storageStatus.textContent=storageRetry.hidden?'':'已更新本机用量。';
      if(document.activeElement===storageRetry) storage.querySelector('h2').focus({preventScroll:true});
      storageRetry.hidden=true;
    } catch (error) {
      if(ticket!==storageRequest)return;
      for (const {text} of usageRows) text.textContent='暂时无法读取';
      storageStatus.textContent='读取用量失败。'+error.message;
      storageRetry.hidden=false;
    } finally {
      if(ticket===storageRequest){
        usage.removeAttribute('aria-busy');
        storageRetry.removeAttribute('aria-disabled');
      }
    }
  }
  storageRetry.onclick=()=>{
    if(!usage.hasAttribute('aria-busy')) void loadStorage();
  };
  const zip=document.createElement('section');zip.className='backup-panel';
  zip.innerHTML='<h2>个人实验备份 ZIP</h2>';
  actions.before(zip);
  zip.append(backupIntro,actions,importExplanation,backup.querySelector('#note-backup-status'));
  const guide=convert('notebook-guide-dialog','使用指南'),analysis=document.getElementById('guide-dialog'),chapter=document.createElement('section');
  chapter.id='guide-dialog';chapter.className='guide-chapter';chapter.append(...analysis.childNodes);analysis.replaceWith(chapter);chapter.querySelector('.close-dialog').remove();guide.append(chapter);
  chapter.querySelector('.guide-steps li:last-child p').textContent='保存快照后，在分析快照列表中查看。载入工具复核可打开原图。';
  const desktop=document.createElement('section');desktop.className='guide-chapter';
  desktop.innerHTML='<h2>Windows 快捷键与备份</h2><p>在图像分析页面按 Ctrl+O 选择图片，Ctrl+Enter 分析，Ctrl+S 保存快照。在实验笔记中按 Ctrl+S 保存正文。教学模式下不保存科研快照。</p><p>快捷键 Ctrl+Shift+B 可将已保存的实验库备份到另一块磁盘。备份为未加密 SQLite 文件，包含附件。可在“数据与备份”中单独交换实验。</p><h3>本机台账</h3><p>样本、库存和设备按本机工作区登记。无团队共享和跨端预约。请在本机台账内核对编号与变化记录。</p>';
  guide.append(desktop);
  const templates=document.createElement('section');templates.className='guide-chapter';
  templates.innerHTML='<h2>实验模板与版本来源</h2><p>在“实验模板”查看原创 qPCR、ELISA、BCA 记录框架，或新建自己的模板。可编辑五个记录栏目、文本/数值/日期/下拉/勾选字段与检查单。内置模板只能另存个人副本，不替代实际试剂盒说明书。</p><p>点击“使用模板新建”后，记录保存当时的模板版本；以后修改模板不会更改旧实验。草稿允许必填项留空，完成记录前必须补齐；再次实验保留模板版本，但清空原字段值与勾选。个人模板仅自己可见，模板编辑需主动保存。</p><p>单个模板可主动导出/导入 JSON。已使用的模板定义、字段和检查状态随实验 ZIP 保存，导入建立标记来源的新副本，不覆盖原记录。实验 ZIP 不包含未使用的模板库及其全部历史。检查单不是电子签名或外部认证。</p>';
  guide.append(templates);
  const qpcr=document.createElement('section');qpcr.className='guide-chapter';
  qpcr.innerHTML='<h2>qPCR / RT-qPCR 表达量分析</h2><ol class="guide-steps"><li><h3>选择输入版本与方法</h3><p>在“分析工具”的方法选择中选 qPCR。快捷版适合少量样本；批量版可导入 CSV / TSV 或粘贴带英文表头的 Excel 表格。选择已有 ΔCt 或原始 Ct，ΔCt 定义为目标 Ct−内参 Ct。切换数值类型会清空旧数值，避免误算。</p></li><li><h3>根据实验前提选择公式</h3><p>无对照时用 2^(-ΔCt)，仅为内参归一化相对量；有对照时用 2^(-ΔΔCt)。等效率校正需要目标与内参具有相同、已验证的效率；不同效率用 Pfaffl，必须提供两种原始 Ct 和各自效率。标准曲线法需要至少三个不同的已知正数量标准品及 Ct，输出与标准品同单位的模板量，不能只靠 ΔCt 推算绝对拷贝数。</p></li><li><h3>正确区分样本与技术孔</h3><p>批量 ΔCt 必需表头为 sample_id,group,delta_ct；原始 Ct 为 sample_id,group,ct_target,ct_reference，标准曲线未知样本不需 ct_reference。可加 target 列；配对分析加 pair_id。相同 target + sample_id 先平均技术行，再按样本 ID 等权统计。独立样本使用不同 ID；仅技术重复不要声明为生物重复。效率校正 / Pfaffl 本版请逐个目标基因分析。</p></li><li><h3>计算、保存与复核</h3><p>填写内参、对照或标准品，确认方法前提后计算。结果包括 ΔCt、适用时的 ΔΔCt、表达倍数、log₂FC 和分组描述统计；不产生 p 值或显著性。标准曲线显示拟合参数、效率与外推提示。保存后在“分析快照”本机查看，只有主动导出才下载 ZIP。需要 DeepSeek 解读时，先在实验记录中选择快照、预览发送内容并授权。</p></li></ol><p class="cloud-warning">基数 2 需要目标和内参扩增效率接近 100% 且相近。未扩增、Undetermined、空白或 Ct=0 不能填作有效 Ct。软件不检查原始扩增 / 熔解曲线、NTC、内参稳定性及检出限；输出不是临床结论。</p>';
  guide.append(qpcr);
  const chart=document.createElement('p');chart.textContent='结果图按目标基因切换，每点为合并技术行后的一个样本 ID，横线为算术均值，误差线为样本 SD；n<2 不显示 SD。不是 SEM、置信区间或显著性检验。SVG / PNG 仅在主动点击图形导出时下载，查看记录不会自动下载。';qpcr.append(chart);
  const elisa=document.createElement('section');elisa.className='guide-chapter';
  elisa.innerHTML='<h2>ELISA 标准曲线与浓度</h2><p>在“分析工具”选择 IL-6、IL-10、TNF-α、IL-1β 或 IFN-γ，再把“ELISA 分析方式”切换为本批次标准曲线定量。原有“仅整理 OD”仍保留。输入实际标准品、样本读数、浓度单位及稀释倍数；未稀释填 1。</p><p>4PL 至少 6 个不同浓度、5PL 至少 8 个，其中至多一个为零标准；blank 不自动算零标准。参考 OD 须全填或全留空；只有未在仪器端扣过空白时才勾选软件扣除，防止重复校正。各浓度均值等权拟合，样本先平均技术孔 OD，再反算上板浓度并乘稀释倍数。</p><p>范围外或无法反算的浓度留空，不填零、不外推。曲线可主动导出 SVG；保存后能本机查看、载入工具复核、导出含原读数和参数的 ZIP。可主动把已保存摘要追加到原实验结果，保留快照编号；不会覆盖原文字或绕过完成锁定。DeepSeek 仍需预览并授权，不替你计算浓度。</p><p class="cloud-warning">标准区间不等于经过验证的定量限。R²、残差或回收率不自动判定实验合格，OD 技术重复的 SD 不是浓度不确定度；软件未验证真实试剂盒或临床用途。</p>';
  guide.append(elisa);
  const multi=document.createElement('section');multi.className='guide-chapter';
  multi.innerHTML='<h2>qPCR 多内参原始 Ct 长表</h2><p>在 qPCR 的输入类型选择“多内参原始 Ct”。仅使用批量版；填写 2–5 个已验证内参及各自效率，原始表头为 sample_id,group,gene,ct，可选 pair_id,plate_id,well。每个样本必须有全部目标及所选内参，缺失/未扩增不自动插补。基因名区分大小写。</p><p>先按样本和基因分别平均技术孔 Ct，再对各内参的相对量等权取几何均值；不是对 Ct 本身取几何均值，也不按内参孔数加权。普通 ΔCt/ΔΔCt 使用模型效率 100%；等效率法的每个内参与目标效率相同；不同效率选择 Pfaffl 形式的多内参推广并逐个目标分析。该模式不把传统 ΔCt/ΔΔCt 或单一内参效率用于不同效率结果。</p><p>内参配置、逐基因技术孔数和 Ct 均值可在结果与本机快照核对，主动 ZIP 包含原始长表、配置和汇总。图形每点仍是一个样本 ID，不因内参数量增加 n。可填写板次/孔位作追溯，但不自动做跨板校准、内参稳定性评估、效率误差传播或显著性检验。</p>';
  guide.append(multi);
  const helpIndex=document.createElement('div');helpIndex.className='guide-index';
  helpIndex.innerHTML='<label>查找使用说明<input type="search" maxlength="120" placeholder="例如 qPCR、冻存、离线"></label><nav aria-label="使用指南目录"></nav><p class="cloud-status" role="status"></p>';
  const guideSearch=helpIndex.querySelector('input'),guideLinks=helpIndex.querySelector('nav'),guideStatus=helpIndex.querySelector('p');
  const general=document.createElement('section');general.className='guide-chapter guide-start';
  general.innerHTML='<h2>记录一次实验</h2>';
  const steps=guide.querySelector(':scope > .guide-steps'),warning=guide.querySelector(':scope > .guide-warning');
  steps.before(helpIndex,general);general.append(steps,warning,guide.querySelector('#note-analysis-guide'));
  const topics=[...guide.querySelectorAll(':scope > .guide-chapter')].map(section=>{
    const title=section.querySelector('h2');
    title.tabIndex=-1;
    const control=document.createElement('button');control.type='button';control.className='button secondary';control.textContent=title.textContent;
    const visit=()=>{section.scrollIntoView({block:'start'});title.focus({preventScroll:true});};
    control.onclick=visit;guideLinks.append(control);
    return {section,control,visit,text:section.textContent.toLocaleLowerCase()};
  });
  const filterGuide=()=>{
    const terms=guideSearch.value.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    let matched=0;
    for(const {section,control,text} of topics){
      const visible=terms.every(term=>text.includes(term));
      section.hidden=control.hidden=!visible;
      if(visible)matched++;
    }
    guideStatus.textContent=terms.length ? matched+' 个相关主题。' : '';
  };
  guideSearch.oninput=filterGuide;
  document.getElementById('note-analysis-guide').addEventListener('click',()=>{
    guideSearch.value='';filterGuide();topics.find(({section})=>section===chapter).visit();
  });
  return loadStorage;
}
