export function mountActionDialog() {
  const dialog = document.createElement('dialog');
  dialog.id = 'note-action-dialog';
  dialog.setAttribute('aria-labelledby', 'note-action-title');
  dialog.setAttribute('aria-describedby', 'note-action-description');
  dialog.innerHTML = `
    <form method="dialog">
      <div class="dialog-header"><h2 id="note-action-title"></h2></div>
      <p id="note-action-description" class="dialog-description"></p>
      <label id="note-action-reason-field"><span>修订原因</span>
        <input id="note-action-reason" type="text" maxlength="1000" required>
      </label>
      <div class="cloud-actions">
        <button class="button secondary" id="note-action-cancel" type="button" autofocus>取消</button>
        <button class="button primary" id="note-action-confirm" type="submit" value="confirmed"></button>
      </div>
    </form>`;
  document.body.append(dialog);
  const reason = dialog.querySelector('#note-action-reason');
  const reasonField = dialog.querySelector('#note-action-reason-field');
  dialog.querySelector('#note-action-cancel').onclick = () => dialog.close();
  let pending = false;

  return (title, description, {collectReason = false, reasonLabel = '修订原因', minimumReasonLength = 1, invoker, tone = 'default'} = {}) => {
    if (pending) return Promise.resolve(null);
    dialog.querySelector('#note-action-title').textContent = title;
    dialog.querySelector('#note-action-description').textContent = description;
    const destructive = /移入回收站|清空|删除|丢弃|放弃|替换当前孔位|归档模板/.test(title);
    const confirm = dialog.querySelector('#note-action-confirm');
    confirm.textContent = title;
    confirm.className = 'button ' + (tone === 'danger' || (tone === 'default' && destructive) ? 'danger' : 'primary');
    reasonField.hidden = !collectReason;
    reasonField.querySelector('span').textContent = reasonLabel;
    reason.disabled = !collectReason;
    reason.value = '';
    reason.pattern = '\\s*\\S(?:.*\\S){' + (minimumReasonLength - 1) + ',}\\s*';
    dialog.returnValue = '';
    dialog.showModal();
    pending = true;
    if (collectReason) reason.focus();
    return new Promise(resolve => {
      dialog.addEventListener('close', () => {
        pending = false;
        if (dialog.returnValue !== 'confirmed') {
          invoker?.focus({preventScroll: true});
          resolve(null);
          return;
        }
        resolve(collectReason ? reason.value.trim() : true);
      }, {once: true});
    });
  };
}
