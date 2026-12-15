import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const require=createRequire(import.meta.url),a=require('@electron/asar');
const root=path.join(import.meta.dirname,'..');
const file=path.resolve(process.argv[2]||path.join(root,'release/win-unpacked/resources/app.asar'));
const all=a.listPackage(file).map(name=>name.slice(1)).filter(k=>!a.statFile(file,k).files);
const manifest={};
for(const name of all){
  const bytes=a.extractFile(file,name);
  if(name==='package.json'){
    const metadata=JSON.parse(bytes),pkg=JSON.parse(fs.readFileSync(path.join(root,name)));
    if(['name','version','main'].some(key=>metadata[key]!==pkg[key]))throw Error('package.json metadata changed');
  }else if(!bytes.equals(fs.readFileSync(path.join(root,name))))throw Error('File changed: '+name);
  manifest[name.replaceAll('\\','/')]=createHash('sha256').update(bytes).digest('hex');
}
console.log(JSON.stringify({fileCount:all.length,metadata:'package.json name, version and main checked',sha256:manifest},null,2));
