// Only fixed desktop commands cross the renderer boundary. The workbench never
// receives the database path, a native file handle, a Node module or a shell.
export function mountDesktop(){
  const id=key=>document.getElementById(key), ui=window.desktopLab;
  const text=(selector,copy)=>{const item=document.querySelector(selector);if(item)item.textContent=copy;};
  text('.privacy-label','实验数据保存在本机');
  text('.workspace-label span','LOCAL');
  text('.tiny-label','本机实验库');
  text('.notebook-footer span:last-child','Windows V2.5.0 · 本机保存 · 非临床用途');
  text('#notebook-guide-dialog .guide-warning','仅在此 Windows 用户下保存。实验库和导出文件未加密，请妥善保管。请定期备份至其他磁盘。历史与哈希不能替代电子签名。');
  text('#note-backup-import','导入镜析 ZIP 为新副本');
  text('#export-dialog .saved-path-label > span','本机记录位置');
  text('#records-dialog .dialog-description','从本机实验库读取快照。可在查看后载入原图复核，或导出包含原始资料的 ZIP。');
  id('note-import-legacy').hidden=true;
  const backup=id('note-backup-dialog');
  const desc=backup.querySelectorAll('.dialog-description');
  desc[0].textContent='导出个人实验、原始附件和相关历史。恢复时请选择个人实验备份 ZIP。单个分析快照的 ZIP 仅供查看和复核。';
  desc[1].textContent='导入会创建新副本。原始历史作为来源资料保留。ZIP 最大 128 MB，解压后最多 256 MB。重复导入会生成多个副本。';
  desc[2].textContent='本机附件上限 4 GB，文字与历史上限 512 MB。实际占用还需计入索引等数据。';
  const panel=document.createElement('section');panel.className='backup-panel desktop-panel';
  panel.innerHTML='<div><h2>本机实验库</h2><p>将已保存的实验、快照、原图和台账复制为一个 SQLite 文件。眼镜录像请在录像库另行导出。备份未经加密，请妥善保存。</p></div><button type="button" class="button primary" data-desktop-backup>备份整个实验库</button>';
  backup.querySelector('.dialog-header').after(panel);
  const local=document.createElement('button');local.id='desktop-db';local.type='button';local.title='进入数据与备份 · Ctrl+Shift+B 备份全库';
  local.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="5.5" rx="8" ry="3.3"/><path d="M4 5.5v13c0 4.4 16 4.4 16 0v-13M4 12c0 4.4 16 4.4 16 0"/></svg>本机实验库';
  local.onclick=()=>id('nav-backup').click();id('workspace-network').after(local);
  const message=(v,flag=false)=>window.toast(v,flag);
  async function execute(action){
    if(document.querySelector('dialog[open]'))return message('请先完成当前对话框中的操作。');
    if(state.busy)return message('请等待当前操作完成。');
    const book=window.ColorLensNotebook;
    try{
      if(action==='backup'){
        await book.flush();await ui.backup();return;
      }
      if(action==='new'){id('note-new').click();return;}
      if(action==='open'){
        if(window.ColorLensLesson?.active)return message('请先返回科研模式。');
        if(id('analysis-view').hidden||state.path!=='photo')await book.openAnalysisPath('photo');
        if(!id('analysis-view').hidden&&state.path==='photo')id('file-input').click();return;
      }
      if(action==='save'&&!id('notebook-view').hidden&&!id('notebook-editor').hidden){await book.flush();message('实验笔记已保存到本机。');return;}
      if(action==='save'||action==='measure'){
        if(id('analysis-view').hidden||state.path!=='photo')return message('请打开图像显色分析页，或使用本页的保存按钮。');
        if(action==='save'&&window.ColorLensLesson?.active)return message('教学练习不会写入科研记录。');
        id(action==='measure'?'analyze-button':'photo-save-result').click();return;
      }
      if(['notebook','archive','backup-page','guide','workbench','settings'].includes(action))id('nav-'+(action==='backup-page'?'backup':action)).click();
    }catch(e){message(e.message,true);}
  }
  ui.onCommand(execute);
  ui.onNotice(({message:copy,error})=>message(copy,error));
  document.querySelectorAll('[data-desktop-backup]').forEach(button=>button.onclick=()=>execute('backup'));
  // Protect an unsaved measurement when closing by Alt+F4 or the title bar.
  window.addEventListener('beforeunload',event=>{
    if(state.busy||(!window.ColorLensLesson?.active&&state.asset&&!state.asset.simulated&&!state.savedId&&state.rois.length)){
      event.preventDefault();event.returnValue='';
    }
  });
}
