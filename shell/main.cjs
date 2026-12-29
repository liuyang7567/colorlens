'use strict';
const {app, BrowserWindow, Menu, protocol, session, screen, ipcMain, dialog, shell} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const root=path.join(__dirname,'..');
const address='colorlens://local/';
const icon=path.join(root,'assets','icon.ico');
// Chromium uses this identifier in request headers. Keep it ASCII for the local protocol.
app.setName('ColorLensFlowP4');
app.setAppUserModelId('cn.colorlens.desktop.flowpreview4');
// A normal launch of this preview opens its own synthetic lab. Never seed an arbitrary supplied profile by default.
const supplied=app.commandLine.hasSwitch('user-data-dir');
const demo=!app.commandLine.hasSwitch('blank-lab')&&(!supplied||app.commandLine.hasSwitch('colorlens-demo'));
if(!supplied)app.setPath('userData',path.join(app.getPath('appData'),demo?'ColorLensFlowPreview3-P4-Demo':'ColorLensFlowPreview3-P4'));
const profile=app.getPath('userData');
const workspaceDirectory=path.join(profile,'Lab');
const database=path.join(workspaceDirectory,'workspace.sqlite');
const boundsFile=path.join(profile,'window.json');
app.enableSandbox();
protocol.registerSchemesAsPrivileged([{scheme:'colorlens',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true,corsEnabled:true}}]);
const preferences={sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,allowRunningInsecureContent:false,spellcheck:false,webviewTag:false};
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml','.wasm':'application/wasm','.txt':'text/plain; charset=utf-8'};
let optics,main,storage,backingUp=false,leaving=false;
const headers={
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src blob:; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
  'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Referrer-Policy':'no-referrer',
  'Permissions-Policy':'camera=(),microphone=(),geolocation=()'
};
function local(url){try{const u=new URL(url);return u.protocol==='colorlens:'&&u.host==='local'&&!u.username&&!u.password;}catch{return false;}}
function configureTransport(){
  const ses=session.defaultSession;
  ses.setPermissionCheckHandler(()=>false);
  ses.setPermissionRequestHandler((_web,_perm,respond)=>respond(false));
  ses.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*','file://*/*']},(_details,reply)=>reply({cancel:true}));
  const manifest=new Map();
  const folder=path.join(root,'bundle');
  for(const file of fs.readdirSync(folder,{withFileTypes:true})){
    if(file.isFile()&&types[path.extname(file.name)])manifest.set('/'+file.name,path.join(folder,file.name));
  }
  manifest.set('/',manifest.get('/index.html'));
  manifest.set('/samples/simulated_tubes_5.png',path.join(folder,'samples/simulated_tubes_5.png'));
  protocol.handle('colorlens',async request=>{
    try{
      const url=new URL(request.url),name=url.pathname;
      if(!local(url))return new Response(null,{status:403});
      if(name.startsWith('/api/')){
        const response=await storage.handle(request);
        for(const [key,value] of Object.entries(headers))response.headers.set(key,value);
        return response;
      }
      const file=manifest.get(name);
      if(!file||request.method!=='GET')return new Response(null,{status:404});
      const data=await fs.promises.readFile(file);
      const extra={'Content-Type':types[path.extname(file)],'Content-Length':String(data.byteLength)};
      if(name==='/icc-worker.js')extra['Content-Security-Policy']="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'";
      return new Response(data,{headers:{...headers,...extra}});
    }catch{return Response.json({error:'读取本机资源失败，请检查安装目录。'},{status:500});}
  });
  ses.on('will-download',(event,item,web)=>{
    const parent=BrowserWindow.fromWebContents(web);
    if(!parent||!local(web.getURL())){event.preventDefault();return;}
    const url=item.getURL();
    if(!url.startsWith('blob:'+address)&&!url.startsWith(address+'api/notebook/attachment/')){event.preventDefault();return;}
    let filename=path.basename(item.getFilename()).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').trim();
    if(!/\.(?:zip|eln|txt|json|csv|tsv|png|jpe?g|webp|svg|html|pdf|docx?|xlsx?|md)$/i.test(filename)) filename+='.bin';
    const file=dialog.showSaveDialogSync(parent,{title:'另存为本机文件',defaultPath:path.join(app.getPath('downloads'),filename)});
    if(!file||insideLibrary(file)){event.preventDefault();if(file)notify('请将导出文件保存到实验库以外。',true);return;}
    item.setSavePath(file);
    item.once('done',(_event,state)=>notify(state==='completed'?'已保存 '+path.basename(file):'文件未写入，请重新导出。',state!=='completed'));
  });
}
function insideLibrary(file){const rel=path.relative(workspaceDirectory,path.resolve(file));return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);}
function notify(message,error=false){if(main&&!main.isDestroyed())main.webContents.send('lab:notice',{message,error});}
function command(action){return ()=>{if(main&&!main.isDestroyed()){main.focus();main.webContents.send('lab:command',action);}};}
async function backup(){
  if(backingUp)return;
  backingUp=true;
  try{
    const date=new Date();const stamp=new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,19).replaceAll(':','-');
    const result=await dialog.showSaveDialog(main,{title:'备份已保存的实验库（未加密）',defaultPath:path.join(app.getPath('documents'),`ColorLens-${stamp}.sqlite`),filters:[{name:'镜析本机实验库',extensions:['sqlite']}]});
    if(result.canceled)return;
    if(insideLibrary(result.filePath)||fs.existsSync(result.filePath)){notify('请在实验库目录以外选择新文件名，旧备份将保留。',true);return;}
    notify('正在复制并校验实验库…');
    const summary=await storage.copyTo(result.filePath);
    await dialog.showMessageBox(main,{title:'镜析 · 数据备份',type:'info',message:'本机实验库备份已校验',detail:`${summary.entries} 条实验，${summary.analyses} 份快照，${summary.attachments} 个附件。\n${result.filePath}\n文件未加密，请妥善保管。`});
  }catch{notify('备份未完成。请检查文件名、目标位置和剩余空间。',true);}finally{backingUp=false;}
}
function installMenu(){
  const action=(label,key,accelerator)=>({label,click:command(key),accelerator});
  const sep={type:'separator'};
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:'文件(&F)',submenu:[action('导入照片…','open','Ctrl+O'),action('新建实验笔记','new','Ctrl+N'),action('保存快照或笔记','save','Ctrl+S'),sep,action('备份本机实验库…','backup','Ctrl+Shift+B'),action('数据与备份','backup-page'),{label:'打开实验库文件夹',click:()=>shell.openPath(workspaceDirectory)},sep,{label:'退出镜析',role:'quit',accelerator:'Alt+F4'}]},
    {label:'编辑(&E)',submenu:[{label:'撤销',role:'undo'},{label:'重做',role:'redo'},sep,{label:'剪切',role:'cut'},{label:'复制',role:'copy'},{label:'粘贴',role:'paste'},{label:'全选',role:'selectAll'}]},
    {label:'实验(&L)',submenu:[action('图像显色分析','workbench','Ctrl+1'),action('我的实验','notebook','Ctrl+2'),action('分析快照','archive','Ctrl+3'),sep,action('开始图像分析','measure','Ctrl+Enter')]},
    {label:'视图(&V)',submenu:[{label:'放大界面',role:'zoomIn'},{label:'缩小界面',role:'zoomOut'},{label:'恢复原始大小',role:'resetZoom'},{label:'切换全屏',role:'togglefullscreen'},sep,action('系统设置','settings')]},
    {label:'帮助(&H)',submenu:[action('使用指南','guide','F1'),{label:'打开独立网页版…',click:async()=>{
      const choice=await dialog.showMessageBox(main,{type:'question',buttons:['打开浏览器','取消'],defaultId:0,cancelId:1,message:'在默认浏览器中打开镜析网页版？',detail:'网页版使用独立账号。此操作不会传送本机实验、照片或笔记。'});
      if(choice.response===0)await shell.openExternal('https://ly070326.cn/#analysis');
    }},{label:'第三方许可',click:()=>showReport(address+'notices.txt')}, {label:'关于镜析',click:()=>dialog.showMessageBox(main,{icon,title:'关于镜析',message:'镜析 ColorLens · Windows 桌面版 V'+app.getVersion(),detail:'图像显色分析、眼镜采集与科研实验工作台\n本机独立实验库 · 不自动同步 · 非临床用途\n\n请定期备份本机实验库，并单独导出眼镜录像。'})}]}
  ]));
}
function guard(window){
  window.webContents.on('will-navigate',event=>event.preventDefault());
  window.webContents.on('will-attach-webview',event=>event.preventDefault());
  window.webContents.setWindowOpenHandler(({url})=>{
    if(window===main&&/^colorlens:\/\/local\/report\.html#[a-f0-9]{32}$/.test(url))showReport(url);
    return {action:'deny'};
  });
}
function showReport(url){
  const win=new BrowserWindow({parent:main,width:900,height:780,show:false,icon,title:'镜析 · 实验报告',webPreferences:preferences});
  guard(win);win.setMenu(null);win.once('ready-to-show',()=>win.show());
  win.webContents.on('before-input-event',(e,input)=>{if(input.control&&input.key.toLowerCase()==='p'&&input.type==='keyDown'){e.preventDefault();win.webContents.print();}});
  win.loadURL(url);
}
function windowState(){
  const primary=screen.getPrimaryDisplay().workArea;
  let saved={};try{saved=JSON.parse(fs.readFileSync(boundsFile,'utf8'));}catch{}
  const usable=saved&&['x','y','width','height'].every(key=>Number.isSafeInteger(saved[key]))&&saved.width>=900&&saved.height>=600&&screen.getAllDisplays().some(({workArea:r})=>saved.x>=r.x&&saved.y>=r.y&&saved.x+saved.width<=r.x+r.width&&saved.y+saved.height<=r.y+r.height);
  return usable?saved:{width:Math.min(primary.width,1490),height:Math.min(primary.height,984),maximized:true};
}
async function start(){
  const {preparePreview}=await import('./preview-lab.mjs');
  await preparePreview(profile,demo);
  const {openWorkspace}=await import('./workspace.mjs');storage=openWorkspace(database);
  const {LensStation}=await import('./station.mjs');
  optics=new LensStation({state:path.join(profile,'Glasses'),runtime:path.join(app.isPackaged?process.resourcesPath:root,'runtime'),
    clipboard:require('electron').clipboard,choose:file=>dialog.showSaveDialog(main,{title:'保存录像副本',defaultPath:path.join(app.getPath('downloads'),file),filters:[{name:'MP4',extensions:['mp4']}]}),insideLibrary,play:file=>shell.openPath(file)});
  ipcMain.handle('lab:optics',async(event,action,arg)=>{
    if(event.sender!==main?.webContents||event.senderFrame!==main.webContents.mainFrame||!local(event.senderFrame.url))throw Error('工作区已关闭');
    try{return await optics.handle(action,arg);}catch(e){return {errorMessage:e.code?'本机组件或文件不可用，请检查安装与存储空间。':e.message};}
  });
  configureTransport();installMenu();
  ipcMain.handle('lab:backup',event=>{if(event.sender===main.webContents&&event.senderFrame===main.webContents.mainFrame&&local(event.senderFrame.url))return backup();});
  const {maximized,...bounds}=windowState();
  main=new BrowserWindow({...bounds,minWidth:900,minHeight:600,show:false,icon,backgroundColor:'#f5f8fa',title:'镜析 ColorLens 3 · Flow 隔离预览 4',webPreferences:{...preferences,additionalArguments:demo?['--colorlens-demo-lab']:[],preload:path.join(__dirname,'preload.cjs')}});
  guard(main);
  main.once('ready-to-show',()=>{if(maximized)main.maximize();main.show();});
  main.on('close',event=>{
    if(optics?.exporting){event.preventDefault();notify('录像导出完成后即可关闭。');return;}
    if(optics?.active()&&!leaving&&dialog.showMessageBoxSync(main,{type:'warning',title:'结束接收',message:'关闭将结束眼镜接收并保存已写入的录像。未归档的冻结帧会丢失。',detail:'请在小米眼镜 App 中另行停播。',buttons:['返回','结束并关闭'],defaultId:0,cancelId:0})===0){event.preventDefault();return;}
    if(backingUp){event.preventDefault();notify('备份完成后即可关闭。');return;}
    try{fs.writeFileSync(boundsFile,JSON.stringify({...main.getNormalBounds(),maximized:main.isMaximized()}));}catch{}
  });
  main.webContents.on('will-prevent-unload',event=>{
    const answer=dialog.showMessageBoxSync(main,{type:'warning',buttons:['返回工作台','放弃并关闭'],defaultId:0,cancelId:0,title:'未保存内容',message:'有操作尚未完成或内容尚未保存。',detail:'请先保存实验、冻结帧和曲线。继续关闭会丢失未保存的输入。'});
    if(answer===1)event.preventDefault();
  });
  main.on('closed',()=>{for(const win of BrowserWindow.getAllWindows())win.destroy();});
  await main.loadURL(address);
}
if(!app.requestSingleInstanceLock())app.quit();
else{
  app.on('second-instance',()=>{if(main&&!main.isDestroyed()){if(main.isMinimized())main.restore();main.focus();}});
  app.on('window-all-closed',async()=>{if(!leaving){leaving=true;await optics?.close();await storage?.close();app.quit();}});
  app.whenReady().then(start).catch(error=>{console.error(error);dialog.showErrorBox('镜析无法启动','请检查程序是否完整、数据目录是否可写。请保留原实验库和备份。\n'+error.message);app.quit();});
}
