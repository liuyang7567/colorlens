import {build} from 'esbuild';
import {mkdir,copyFile,readdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {buildGlass} from './liquid-glass-build.mjs';
const root=path.resolve(import.meta.dirname,'..'),output=path.join(root,'../bundle');
await mkdir(path.join(output,'samples'),{recursive:true});
const copy=(source,name)=>copyFile(path.join(root,source),path.join(output,name));
for(const name of await readdir(path.join(root,'web'))){
  if(/^(?:preview-|glasses\.|guidance\.|offline|share\.|download\.)/.test(name))continue;
  if(/\.(html|css|svg|js|webp)$/.test(name))await copy('web/'+name,name);
}
await copy('samples/simulated_tubes_5.png','samples/simulated_tubes_5.png');
await copy('node_modules/lcms-wasm/dist/lcms.wasm','lcms.wasm');
for(const name of ['optics','cloud','report','photo-analysis-worker','icc-worker']){
  const module=name==='icc-worker';
  await build({entryPoints:[path.join(root,'web',name+'.mjs')],outfile:path.join(output,name+'.js'),bundle:true,format:module?'esm':'iife',platform:'browser',target:'es2022',external:module?['node:*','fs','path','url','module']:[],legalComments:'inline'});
}
await buildGlass({entry:'web/liquid-spectral/application.tsx',output,styles:'liquid-glass-utilities.css',application:true});
let notices='Mirror / ColorLens · Windows Desktop 3.0.0-preview.2\n';
for(const [name,file] of Object.entries({'ColorLens workbench':'web/third-party-notices.txt','Reading Photo':'web/reading-photo-notice.txt','Liquid Glass':'web/components/liquid-glass/LICENSE',...Object.fromEntries(['fflate','lcms-wasm','lucide','react','react-dom','scheduler','@ui-sdk/react','@ui-sdk/core'].map(name=>[name,'node_modules/'+name+'/'+(name==='lcms-wasm'?'LICENSE.md':'LICENSE')]))})){
  notices+='\n--- '+name+' ---\n'+await readFile(path.join(root,file),'utf8')+'\n';
}
await writeFile(path.join(output,'notices.txt'),notices);
for(const name of ['qrcode','dijkstrajs'])await import('node:fs/promises').then(async f=>f.appendFile(path.join(output,'notices.txt'),'\n'+name+'\n'+await readFile(path.join(root,'third-party',name+'-license.txt'),'utf8')));
