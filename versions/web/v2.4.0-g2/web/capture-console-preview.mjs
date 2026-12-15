import {captureNonce,captureProtocol} from './capture-bridge.mjs';

export function mountCapturePreview({page,button,status,getSession,onFrame}) {
  let enabled=false, pending=null, timer, url=null, generation=0;

  function ready() {
    const session=getSession();
    return !page.hidden && !document.hidden && session?.phase==='live' && !session.source.closed;
  }

  function clearFrame() {
    if (url) URL.revokeObjectURL(url);
    url=null;
    onFrame(null);
  }

  function render() {
    button.disabled=!ready();
    button.textContent=enabled?'关闭网页预览':'打开网页预览';
    button.setAttribute('aria-pressed',String(enabled));
  }

  function stop(message='网页预览已关闭。') {
    const wasEnabled=enabled;
    generation++;
    enabled=false;
    clearTimeout(timer);
    pending=null;
    page.removeAttribute('data-preview-waiting');
    clearFrame();
    if (wasEnabled) status.textContent=message;
    render();
  }

  function requestPreview() {
    if (!enabled || !ready()) return stop('网页预览已暂停。');
    const session=getSession(), id=captureNonce().slice(0,32);
    pending={id,session,generation};
    page.toggleAttribute('data-preview-waiting',url===null);
    session.source.postMessage({protocol:captureProtocol,nonce:session.nonce,type:'request-preview',requestId:id},session.origin);
    timer=setTimeout(()=>stop('网页预览暂未收到画面。仍可在电脑助手查看直播。'),4500);
  }

  button.onclick=()=>{
    if (enabled) return stop();
    if (!ready()) return;
    enabled=true;
    status.textContent='正在读取直播画面…';
    render();
    requestPreview();
  };

  function update() {
    if (enabled && !ready()) stop('网页预览已暂停。');
    else render();
  }

  document.addEventListener('visibilitychange',update);
  new MutationObserver(update).observe(page,{attributes:true,attributeFilter:['hidden']});
  window.addEventListener('pagehide',()=>stop());
  render();

  async function receive(message,session) {
    if (!['preview-frame','preview-unavailable'].includes(message.type)) return false;
    if (pending?.id!==message.requestId || pending.session!==session || !enabled) return true;
    const request=pending;
    pending=null;
    clearTimeout(timer);
    page.removeAttribute('data-preview-waiting');
    if (!ready()) {stop('网页预览已暂停。');return true;}
    if (message.type==='preview-unavailable') {
      clearFrame();
      status.textContent=message.reason;
    } else {
      try {
        const blob=new Blob([message.image],{type:'image/jpeg'}), bitmap=await createImageBitmap(blob);
        const valid=bitmap.width===message.width && bitmap.height===message.height;
        bitmap.close();
        if (request.generation!==generation || !enabled || !ready() || getSession()!==request.session) return true;
        if (!valid) throw new Error('网页预览画面尺寸异常，等待下一帧。');
        const next=URL.createObjectURL(blob);
        if (url) URL.revokeObjectURL(url);
        url=next;
        onFrame({url});
        status.textContent='低帧率实时预览 · 仅在当前浏览器显示。';
      } catch(error) {
        if (request.generation!==generation || !enabled || !ready() || getSession()!==request.session) return true;
        clearFrame();
        status.textContent=error.message;
      }
    }
    timer=setTimeout(requestPreview,1100);
    return true;
  }

  return {receive,update,stop};
}
