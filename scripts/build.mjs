import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
const root=path.resolve(import.meta.dirname,'..');
function run(args,env=process.env){
  const result=spawnSync(process.execPath,args,{cwd:root,stdio:'inherit',windowsHide:true,env});
  if(result.error) throw result.error;
  if(result.status!==0) process.exit(result.status??1);
}
run(['engine/scripts/build.mjs']);
const env={...process.env,CSC_IDENTITY_AUTO_DISCOVERY:'false'};
const tools=env.COLORLENS_TOOL_CACHE;
if(tools){
  const nsis=path.join(tools,'nsis-1.2.1'),zip=path.join(tools,'7zip-1.0.0/bin/7za.exe');
  if(!existsSync(path.join(nsis,'makensis.cmd'))||!existsSync(zip))throw Error('NSIS / 7zip 缓存不完整');
  Object.assign(env,{ELECTRON_BUILDER_CACHE:tools,ELECTRON_BUILDER_NSIS_DIR:nsis,ELECTRON_BUILDER_NSIS_RESOURCES_DIR:nsis,ELECTRON_BUILDER_7ZIP_PATH:zip});
}
run(['node_modules/electron-builder/cli.js','--win',process.argv.includes('--dir')?'--dir':'nsis','--x64','--publish','never'],env);
