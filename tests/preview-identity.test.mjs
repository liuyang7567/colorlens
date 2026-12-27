import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
test('Flow 预览 3 使用独立版本、用户数据目录、构建输出与发布元数据',()=>{
  const pkg=JSON.parse(read('package.json'));
  const lock=JSON.parse(read('package-lock.json'));
  assert.equal(pkg.version,'3.0.0-preview.3');
  assert.equal(pkg.build.productName,pkg.productName);
  assert.match(pkg.productName,/Flow 预览 3/);
  assert.equal(pkg.build.appId,'cn.colorlens.desktop.flowpreview3');
  assert.equal(pkg.build.directories.output,'release-flow-p3');
  assert.equal(pkg.build.win.executableName,'ColorLens-Flow-P3');
  assert.equal(lock.version,pkg.version);
  assert.equal(lock.packages[''].version,pkg.version);
  const main=read('shell/main.cjs');
  assert.match(main,/app\.setName\('ColorLensFlowP3'\)/);
  assert.match(main,/app\.setAppUserModelId\('cn\.colorlens\.desktop\.flowpreview3'\)/);
  assert.match(main,/ColorLensFlowPreview3-P3/);
  assert.match(main,/Flow 隔离预览 3/);
  assert.match(read('engine/scripts/build.mjs'),/Windows Desktop 3\.0\.0-preview\.3/);
  assert.doesNotMatch(read('engine/web/index.html'),/预览 2/);
  assert.match(read('engine/web/index.html'),/Windows 3\.0 预览 3/);
  assert.match(read('.gitignore'),/^evidence\/$/m);
  assert.match(read('.gitignore'),/^release-flow-p3\/$/m);
});
