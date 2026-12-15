const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('desktopLab',Object.freeze({
  onCommand:(fn)=>ipcRenderer.on('lab:command',(_event,command)=>fn(command)),
  onNotice:(fn)=>ipcRenderer.on('lab:notice',(_event,message)=>fn(message)),
  backup:()=>ipcRenderer.invoke('lab:backup')
}));
