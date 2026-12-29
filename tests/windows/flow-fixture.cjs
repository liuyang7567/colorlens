'use strict';
// Same synthetic board as the packaged preview, without its equipment and plate tour.
async function fixture(file){
  const {makeSyntheticLab}=await import('../../shell/preview-lab.mjs');
  const path=require('node:path'), fs=require('node:fs');
  const dir=path.dirname(file);
  const profileFixture=path.basename(file)==='workspace.sqlite'&&path.basename(dir)==='Lab';
  if(profileFixture&&fs.readdirSync(dir).length)throw Error('请使用空白测试目录。');
  await makeSyntheticLab(file);
  if(profileFixture)fs.writeFileSync(path.join(dir,'.colorlens-flow-blank'),'ColorLens Flow P4 · blank workspace v1',{flag:'wx'});
}
module.exports=fixture;
if(require.main===module)fixture(process.argv[2]).catch(e=>{console.error(e);process.exitCode=1});
