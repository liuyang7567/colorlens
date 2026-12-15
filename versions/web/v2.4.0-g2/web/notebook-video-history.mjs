import { request } from './transport.mjs';
import { captureMessage, captureNonce, captureProtocol } from './capture-bridge.mjs';

export function mountNotebookVideoHistory({getEntry,getAccount,getOrigin,getAppearance,onStatus}) {
  const toolbar=document.querySelector('.note-toolbar');
  const button=document.createElement('button');
  button.type='button';
  button.id='note-local-videos';
  button.className='button secondary';
  button.textContent='回看本机录像';
  toolbar.prepend(button);
  const status=document.createElement('p');
  status.className='cloud-status';
  status.setAttribute('role','status');
  status.hidden=true;
  toolbar.closest('.editor-heading').after(status);
  const report=text=>{status.hidden=!text;status.textContent=text;onStatus?.(text);};
  let viewer=null;
  function close() {
    const previous=viewer;
    viewer=null;
    if(!previous)return;
    clearTimeout(previous.startup);
    clearInterval(previous.renewal);
    clearInterval(previous.watch);
    if(!previous.source.closed)previous.source.close();
  }
  const current=active=>viewer===active&&!active.source.closed&&getAccount()===active.account;
  const send=(active,data)=>active.source.postMessage({protocol:captureProtocol,nonce:active.nonce,...data},active.origin);
  async function authorise(active){
    try{
      const issued=await request('/api/capture/ticket',{id:active.entryId,nonce:active.nonce,purpose:'history'},{signal:AbortSignal.timeout(8000)});
      if(!current(active))return;
      if(issued.purpose!=='history'||issued.user_id!==active.account||issued.entry_id!==active.entryId)throw new Error('录像授权与当前账号或实验不匹配。');
      active.expiresAt=issued.expires_at;
      send(active,{type:'authorise',ticket:issued.ticket});
    }catch(error){
      if(!current(active))return;
      clearInterval(active.renewal);
      active.disconnected=true;
      const message=String(error.message||'请稍后重试。').slice(0,300);
      send(active,{type:'authorise-error',message});
      report(message);
    }
  }
  function open(preferred) {
    try{
      const entry=preferred||getEntry(),account=getAccount();
      if(!entry||!account)throw new Error('请先打开自己的实验笔记。');
      if(entry.deleted)throw new Error('请先恢复已移入回收站的实验。');
      const origin=getOrigin();
      if(viewer&&current(viewer)&&!viewer.disconnected&&viewer.entryId===entry.id&&viewer.origin===origin){
        viewer.source.focus();return;
      }
      close();
      const source=window.open('about:blank','_blank','popup,width=1040,height=850');
      if(!source)throw new Error('打开录像需要允许镜析弹出本机窗口。');
      const active={source,origin,account,entryId:entry.id,nonce:captureNonce(),expiresAt:Date.now()+600000};
      viewer=active;
      const target=new URL('/video-history.html',origin);
      target.searchParams.set('parent',location.origin);
      target.searchParams.set('appearance',getAppearance());
      target.hash=active.nonce;
      report('正在打开本机录像…');
      source.location=target.href;
      active.startup=setTimeout(()=>{
        if(!current(active))return;
        close();report('未连接 Windows 助手。请启动支持录像回看的助手后重试。');
      },8500);
      active.watch=setInterval(()=>{if(viewer===active&&(!current(active)||Date.now()>=active.expiresAt))close();},1000);
    }catch(error){report(error.message);}
  }
  button.onclick=()=>open();
  window.addEventListener('message',event=>{
    const active=viewer;
    if(!active||!current(active)||!['ready','connection-status'].includes(event.data?.type))return;
    const message=captureMessage(event,active);
    if(message?.type==='ready'&&!active.ready){
      active.ready=true;
      clearTimeout(active.startup);
      report('');
      void authorise(active);
      active.renewal=setInterval(()=>{if(current(active)&&!active.disconnected)void authorise(active);},240000);
    }
    if(message?.type==='connection-status'&&message.phase==='disconnected'){
      active.disconnected=true;clearInterval(active.renewal);
    }
  });
  window.addEventListener('pagehide',close);
  return {open,close,shareAppearance(){if(viewer&&current(viewer)&&viewer.ready)send(viewer,{type:'appearance',theme:getAppearance()});}};
}
