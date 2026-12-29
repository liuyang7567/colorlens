const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('desktopLab',Object.freeze({
  demo:process.argv.includes('--colorlens-demo-lab'),
  onCommand:(fn)=>ipcRenderer.on('lab:command',(_event,command)=>fn(command)),
  onNotice:(fn)=>ipcRenderer.on('lab:notice',(_event,message)=>fn(message)),
  optics:(action,arg)=>ipcRenderer.invoke('lab:optics',action,arg),
  backup:()=>ipcRenderer.invoke('lab:backup')
}));
