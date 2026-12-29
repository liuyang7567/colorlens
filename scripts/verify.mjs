import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

const require=createRequire(import.meta.url);
const asar=require('@electron/asar');
const root=path.join(import.meta.dirname,'..');
const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
const defaultOutput=pkg.build?.directories?.output||'release';
const file=path.resolve(process.argv[2]||path.join(root,defaultOutput,'win-unpacked/resources/app.asar'));
if(!fs.existsSync(file))throw Error('ASAR not found: '+file);
const entries=asar.listPackage(file).map(name=>name.slice(1)).filter(name=>!asar.statFile(file,name).files);
const escape=pattern=>pattern.replace(/[.+^${}()|[\]\\]/g,'\\$&');
const globToRegExp=pattern=>new RegExp('^'+escape(pattern).replace(/\*\*/g,'__STARSTAR__').replace(/\*/g,'[^/]*').replaceAll('__STARSTAR__','.*')+'$');
const allowed=(pkg.build?.files||[]).map(globToRegExp);
const forbidden=/(^|\/)(?:tests?|evidence|scratch|node_modules|\.git)(?:\/|$)|\.(?:sqlite(?:-wal|-shm)?|db|log|env|pem|key)$/i;
const manifest={};
let metadata=null;
for(const rawName of entries){
  const name=rawName.replaceAll("\\",'/');
  const bytes=asar.extractFile(file,rawName);
  if(name==='package.json'){
    const data=JSON.parse(bytes);
    if(['name','version','main'].some(key=>data[key]!==pkg[key]))throw Error('package.json metadata changed: '+name);
    if(data.productName && data.productName!==pkg.productName)throw Error('package.json productName changed');
    metadata={name:data.name,version:data.version,main:data.main,productName:data.productName||null};
  }else{
    if(forbidden.test(name))throw Error('Forbidden content in ASAR: '+name);
    if(!allowed.some(pattern=>pattern.test(name)))throw Error('File outside build whitelist: '+name);
    const disk=path.join(root,name);
    if(!fs.existsSync(disk)||!bytes.equals(fs.readFileSync(disk)))throw Error('File changed or missing in worktree: '+name);
  }
  manifest[name]=createHash('sha256').update(bytes).digest('hex');
}
if(!metadata)throw Error('package.json missing from ASAR');
const required=['package.json','shell/main.cjs','shell/preload.cjs','bundle/index.html','bundle/studio-flow.js','bundle/studio-flow.css',
  'bundle/reading-photo.js','bundle/reading-history.js','bundle/sample-batch.css','bundle/project-period.js',
  'shell/preview-lab.mjs','shell/workspace.mjs','shell/station.mjs','engine/scripts/local-db.mjs',
  'bundle/flow-compact.css','bundle/flow-contrast.css','bundle/flow-frame.css','bundle/flow-wave.svg','bundle/flow-finish.css',
  'bundle/plate-studio.css','bundle/plate-review.js','bundle/plate-studio-720.webp',
  'bundle/equipment-gallery.css','bundle/equipment-schedule.css','bundle/cloud.js',
  'engine/src/equipment.mjs','engine/src/project-workbench.mjs',
  'engine/src/reading-reviews.mjs','engine/migrations/0018_reading_reviews.sql'];
const missing=required.filter(name=>!(name in manifest));
if(missing.length)throw Error('Required packaged files missing: '+missing.join(', '));
// Cross-check every file from the packaged roots in both directions.
function filesIn(folder){
  return fs.readdirSync(folder,{withFileTypes:true,recursive:true}).flatMap(item=>{
    if(item.isSymbolicLink())throw Error('Unexpected linked resource: '+item.name);
    return item.isFile()?[path.relative(folder,path.join(item.parentPath,item.name)).replaceAll('\\','/')]:[];
  });
}
const diskFiles=['assets/icon.ico','engine/scripts/local-db.mjs','package.json'];
for(const dir of ['bundle','shell','engine/src','engine/migrations']){
  for(const asset of filesIn(path.join(root,dir))){
    const name=dir+'/'+asset;
    if(allowed.some(pattern=>pattern.test(name)))diskFiles.push(name);
  }
}
const omitted=diskFiles.filter(f=>!(f in manifest));
if(omitted.length)throw Error('Files missing from ASAR: '+omitted.join(', '));
if(Object.keys(manifest).length!==diskFiles.length)throw Error('Extra package entries');
const runtime={};
if(path.basename(file)==='app.asar'){
  const resourceDir=path.join(path.dirname(file),'runtime');
  const runtimeRules=pkg.build.extraResources.find(r=>r.to==='runtime').filter.map(globToRegExp);
  const originals=filesIn(path.join(root,'runtime')).filter(f=>runtimeRules.some(pattern=>pattern.test(f)));
  const copies=filesIn(resourceDir);
  if(originals.length!==copies.length||copies.some(f=>!originals.includes(f)))throw Error('Runtime file list mismatch');
  for(const f of copies){
    if(forbidden.test(f))throw Error('Disallowed runtime content: '+f);
    const src=fs.readFileSync(path.join(root,'runtime',f)), dst=fs.readFileSync(path.join(resourceDir,f));
    if(!src.equals(dst))throw Error('Runtime resource changed: '+f);
    runtime[f]=createHash('sha256').update(dst).digest('hex');
  }
}
const forbiddenMatches=entries.filter(name=>forbidden.test(name));
if(forbiddenMatches.length)throw Error('Forbidden packaged files: '+forbiddenMatches.join(', '));
console.log(JSON.stringify({
  file,
  fileCount:entries.length,
  metadata:'package.json name, version, main and productName checked against worktree',
  identity:{version:pkg.version,productName:pkg.productName,appId:pkg.build?.appId||null,outputDirectory:defaultOutput,executableName:pkg.build?.win?.executableName||null},
  whitelist:allowed.length===0?'not declared':`${allowed.length} build.files patterns checked for every ASAR entry`,
  forbiddenMatches,
  requiredChecked:required.length,
  workspaceFiles:diskFiles.length,
  runtime,
  sha256:manifest
},null,2));