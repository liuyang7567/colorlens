const fs=require('node:fs'), path=require('node:path'),{spawn}=require('node:child_process'),{setTimeout:sleep}=require('node:timers/promises');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'), dev=process.env.CL_FLOW_DEV==='1', exe=dev?require('electron'):process.env.CL_EXE||path.join(root,'release-flow-p4/win-unpacked/ColorLens-Flow-P4.exe');
async function start(out,profile,{demo=false}={}){
  fs.mkdirSync(profile,{recursive:true});
  const cmd=spawn(exe,[...(dev?[root]:[]),'--user-data-dir='+profile,...(demo?['--colorlens-demo']:[]),'--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--lang=zh-CN'],{cwd:out,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let msg='';for(const log of [cmd.stderr,cmd.stdout])log.on('data',data=>{msg+=data.toString();});
  async function stop(){if(cmd.exitCode===null)cmd.kill();await sleep(320)}
  try{
    for(let i=0;i<100&&!msg.includes('DevTools listening')&&cmd.exitCode===null;i++)await sleep(100);
    const endpoint=msg.match(/ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f0-9-]+/)?.[0];
    if(!endpoint)throw Error('No desktop connection: '+msg.slice(-950));
    const browser=await chromium.connectOverCDP(endpoint,{timeout:8000});
    const ctx=browser.contexts()[0];const client=await browser.newBrowserCDPSession();await client.send('Browser.setDownloadBehavior',{behavior:'default'});let p;const errors=[],external=[],network=[];
    function setup(page){page.on('pageerror',e=>errors.push(String(e.stack||e).slice(0,440)));page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text().slice(0,220))});page.setDefaultTimeout(5500);}
    ctx.on('page',setup);for(const page of ctx.pages())setup(page);
    ctx.on('request',r=>{if(/^https?:|^wss?:/.test(r.url()))external.push(r.url());});
    ctx.on('response',r=>{if(r.url().includes('api/')||!r.ok())network.push([r.status(),r.url().slice(0,98)])});
    for(let i=0;i<100;i++){p=ctx.pages().find(q=>q.url().startsWith('colorlens:'));if(p)break;await sleep(130)}
    if(!p)throw Error('Page failed: '+msg.slice(-980));
    await p.waitForLoadState('domcontentloaded');await sleep(1200);
    if(!fs.existsSync(path.join(profile,'Lab/workspace.sqlite')))throw Error('Isolated workspace not created');
    async function info(){console.log('UI',await p.evaluate(()=>({url:location.href,local:!!window.desktopLab,secure:isSecureContext,view:document.documentElement.dataset.workspaceView,session:!!window.COLORLENS?.user,roi:typeof state==='undefined'?null:state.result?.results?.length,width:innerWidth,height:innerHeight,text:document.body.innerText.slice(-145)})));console.log('Errors',errors.slice(0,5),'API',network.slice(-8),'external',external);}
    async function close(){
      if(!p.isClosed())await p.close({runBeforeUnload:true}).catch(()=>{});
      for(let i=0;i<25&&cmd.exitCode===null;i++)await sleep(100);
      await browser.close().catch(()=>{});
      if(cmd.exitCode===null){await stop();return false;}return cmd.exitCode===0;
    }
    return {p,ctx,cmd,info,client,close,errors,external,network,logs:()=>msg};
  }catch(e){console.error(msg.replace(/ws:\S+/,'local').slice(-945));await stop();throw e;}
}
module.exports={start,root,exe,sleep};
if(require.main===module)(async()=>{const out=fs.mkdtempSync(path.join(__dirname,'trial-'));console.log(out);const a=await start(out,path.join(out,'profile')); try{await a.info();await a.p.screenshot({path:path.join(out,'landing.png')});console.log(a.logs().replace(/ws:\S+/,'local').slice(-440));}finally{await a.close();}})().catch(e=>{console.error(e);process.exitCode=1;});

