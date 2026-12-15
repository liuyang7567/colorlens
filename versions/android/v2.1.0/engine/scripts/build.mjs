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
for(const name of ['local','optics','cloud','report','photo-analysis-worker','icc-worker']){
  const module=name==='icc-worker';
  await build({entryPoints:[path.join(root,'web',name+'.mjs')],outfile:path.join(output,name+'.js'),bundle:true,format:module?'esm':'iife',platform:'browser',target:'es2022',external:module?['node:*','fs','path','url','module']:[],legalComments:'inline'});
}
await buildGlass({entry:'web/liquid-spectral/application.tsx',output,styles:'liquid-glass-utilities.css',application:true});
let notices='Mirror / ColorLens · Android 2.1.0\n';
for(const [name,file] of Object.entries({'ColorLens workbench':'web/third-party-notices.txt','Liquid Glass':'web/components/liquid-glass/LICENSE',...Object.fromEntries(['fflate','lcms-wasm','lucide','react','react-dom','scheduler','@ui-sdk/react','@ui-sdk/core'].map(name=>[name,'node_modules/'+name+'/'+(name==='lcms-wasm'?'LICENSE.md':'LICENSE')]))})){
  notices+='\n--- '+name+' ---\n'+await readFile(path.join(root,file),'utf8')+'\n';
}
await writeFile(path.join(output,'notices.txt'),notices);

// Split complete SQLite statements at build time. Keep trigger bodies intact.
const scripts=[];
for(const name of (await readdir(path.join(root,'migrations'))).filter(x=>x.endsWith('.sql')).sort()){
  const text=await readFile(path.join(root,'migrations',name),'utf8');
  const statements=[];
  let pending='';
  for(let line of text.split(/\r?\n/)){
    line=line.trim();if(!line||line.startsWith('--'))continue;
    pending+=(pending?' ':'')+line;
    if(!line.endsWith(';'))continue;
    if(/^CREATE TRIGGER/i.test(pending)&&!/^END;$/i.test(line))continue;
    if(!/^PRAGMA foreign_keys/i.test(pending))statements.push(pending);
    pending='';
  }
  if(pending)throw Error('Incomplete migration '+name);
  scripts.push({name,statements});
}
await writeFile(path.join(output,'schema.json'),JSON.stringify(scripts));
