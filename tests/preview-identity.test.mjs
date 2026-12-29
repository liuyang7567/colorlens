import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
test('Flow 预览 4 使用独立版本、用户数据目录、构建输出与发布元数据',()=>{
  const pkg=JSON.parse(read('package.json'));
  const lock=JSON.parse(read('package-lock.json'));
  assert.equal(pkg.version,'3.0.0-preview.4');
  assert.equal(pkg.build.productName,pkg.productName);
  assert.match(pkg.productName,/Flow 预览 4/);
  assert.equal(pkg.build.appId,'cn.colorlens.desktop.flowpreview4');
  assert.equal(pkg.build.directories.output,'release-flow-p4');
  assert.equal(pkg.build.win.executableName,'ColorLens-Flow-P4');
  assert.equal(lock.version,pkg.version);
  assert.equal(lock.packages[''].version,pkg.version);
  const main=read('shell/main.cjs');
  assert.match(main,/app\.setName\('ColorLensFlowP4'\)/);
  assert.match(main,/app\.setAppUserModelId\('cn\.colorlens\.desktop\.flowpreview4'\)/);
  assert.match(main,/ColorLensFlowPreview3-P4/);
  assert.match(main,/Flow 隔离预览 4/);
  assert.match(read('engine/scripts/build.mjs'),/Windows Desktop 3\.0\.0-preview\.4/);
  assert.doesNotMatch(read('engine/web/index.html'),/预览 2/);
  assert.match(read('engine/web/index.html'),/Windows 3\.0 预览 4/);
  assert.match(read('.gitignore'),/^evidence\/$/m);
  assert.match(read('.gitignore'),/^release-flow-p4\/$/m);
});

test('Flow 预览 4 工作台加载同版界面资源，短屏布局及主题规则在公共样式之后',()=>{
  const html=read('engine/web/index.html');
  const styles=Array.from(html.matchAll(/<link rel="stylesheet" href="\/([^"]+)"/g),m=>m[1]);
  const layers=['studio-flow.css','flow-finish.css','flow-frame.css','plate-studio.css',
    'equipment-gallery.css','equipment-schedule.css','flow-compact.css','flow-contrast.css'];
  assert.deepEqual(styles.filter(s=>layers.includes(s)),layers);
  for(const file of [...layers,'sample-batch.css','plate-review.js','index.html','flow-wave.svg']){
    assert.equal(read('bundle/'+file),read('engine/web/'+file),'请重新构建界面资源 '+file);
  }
  assert.match(read('engine/web/sample-batch.mjs'),/href='\/sample-batch\.css'/);
  const rule=read('engine/web/sample-batch.css').match(/#sample-batch-dialog input::placeholder\s*\{([^}]+)\}/);
  assert.match(rule?.[1]||'',/opacity:\s*1\s*[;}]/);
  const rgb=read('engine/web/studio-flow.css').match(/html\[data-workbench-theme=light\]\{[^}]*--muted:#([0-9a-f]{6})\b/i);
  const luminance=hex=>hex.match(/../g).reduce((total,part,i)=>{
    const channel=parseInt(part,16)/255;
    return total+[0.2126,0.7152,0.0722][i]*(channel<=.04045?channel/12.92:((channel+.055)/1.055)**2.4);
  },0);
  // Reference field background sampled in the 1024 and 1280 light-theme captures.
  assert.ok((luminance('f5f9fc')+.05)/(luminance(rgb[1])+.05)>=4.5);
});
