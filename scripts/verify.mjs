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
  'engine/src/reading-reviews.mjs','engine/migrations/0018_reading_reviews.sql'];
const missing=required.filter(name=>!(name in manifest));
if(missing.length)throw Error('Required packaged files missing: '+missing.join(', '));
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
  sha256:manifest
},null,2));