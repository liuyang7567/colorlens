import {build} from 'esbuild';
import {mkdir,copyFile,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {buildGlass} from './liquid-glass-build.mjs';
const root=path.resolve(import.meta.dirname,'..'),output=path.join(root,'dist','pages');
await mkdir(output,{recursive:true});
for(const name of await readdir(path.join(root,'web')))if(/\.(html|css|svg|js|webp)$/.test(name))await copyFile(path.join(root,'web',name),path.join(output,name));
await copyFile(path.join(root,'web','third-party-notices.txt'),path.join(output,'third-party-notices.txt'));
await build({entryPoints:[path.join(root,'web','icc-worker.mjs')],outfile:path.join(output,'icc-worker.js'),bundle:true,format:'esm',platform:'browser',target:'es2022',external:['node:*','fs','path','url','module']});
await copyFile(path.join(root,'node_modules/lcms-wasm/dist/lcms.wasm'),path.join(output,'lcms.wasm'));
for(const [name,file] of [['lcms-wasm','LICENSE.md'],['lucide','LICENSE']])await copyFile(path.join(root,'node_modules',name,file),path.join(output,name+'-license.txt'));
await mkdir(path.join(output,'samples'),{recursive:true});
await copyFile(path.join(root,'samples','simulated_tubes_5.png'),path.join(output,'samples','simulated_tubes_5.png'));
for(const name of ['cloud','share','report','download','offline','photo-analysis-worker'])await build({entryPoints:[path.join(root,'web',name+'.mjs')],outfile:path.join(output,name+'.js'),bundle:true,format:'iife',platform:'browser',target:'es2022',legalComments:'none'});
await build({stdin:{contents:"export {toCanvas} from 'qrcode'",resolveDir:root},outfile:path.join(output,'bridge-qr.js'),bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'inline',banner:{js:await readFile(path.join(root,'node_modules','qrcode','license'),'utf8').then(license=>'/*\n'+license+'\n*/')}});
// Keep the offline shell self-contained in its existing versioned cache.
const offlineStyles = await Promise.all(['offline.css', 'optical-controls.css', 'spectral-material.css'].map(name => readFile(path.join(root, 'web', name), 'utf8')));
await writeFile(path.join(output, 'offline.css'), offlineStyles.join('\n'));
await build({entryPoints:[path.join(root,'src','worker.mjs')],outfile:path.join(output,'_worker.js'),bundle:true,format:'esm',platform:'browser',target:'es2022',legalComments:'none'});
await writeFile(path.join(output,'_routes.json'),JSON.stringify({version:1,include:['/*'],exclude:[]}));
await buildGlass({entry:'web/liquid-spectral/application.tsx',output,styles:'liquid-glass-utilities.css',application:true});
const offlineHash=createHash('sha256');
for(const name of ['offline.html','offline.css','offline.js','liquid-glass.js','liquid-glass-utilities.css']) {
  offlineHash.update(await readFile(path.join(output,name)));
}
await writeFile(path.join(output,'offline-worker.js'),(await readFile(path.join(root,'web','offline-worker.js'),'utf8')).replace('__COLORLENS_OFFLINE_VERSION__',offlineHash.digest('hex').slice(0,16)));
await copyFile(path.join(root,'web/components/liquid-glass/LICENSE'),path.join(output,'liquid-glass-license.txt'));
console.log('Built ColorLens '+JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version);
