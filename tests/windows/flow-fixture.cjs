'use strict';
const {existsSync}=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
// Only create a new empty demonstration file. Never merge or replace a profile.
async function fixture(file){
  assert(file && path.isAbsolute(file) && !existsSync(file),'请指定尚不存在的模拟库绝对路径');
  const {openWorkspace}=await import('../../shell/workspace.mjs');
  const ws=openWorkspace(file);
  const api=async(route,data)=>{
    const res=await ws.handle(new Request('colorlens://local/api/'+route,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{}));
    const body=await res.json();
    assert.equal(res.status,200,route+' '+body.error);
    return body;
  };
  const day=days=>{const d=new Date();d.setDate(d.getDate()-days);return new Date(+d-60000*d.getTimezoneOffset()).toISOString().slice(0,10)};
  try{
    const project=async title=>(await api('project-workbench/project/create',{title,stage:'active',objective:'全程使用虚构编号和隔离模拟数据。',tags:['模拟']})).project;
    const refs=[await project('模拟 · 显色一致性评估'),await project('模拟 · 组织留样追踪'),await project('模拟 · 活动节律与表型观察')];
    const box=await api('samples/box-create',{freezer:'F-01 冰箱',rack:'第 2 层',name:'BX-01',rows:8,columns:8,storage_condition:'仅模拟'});
    const topics=[['od','仪器读数核对'],['image','图像颜色对照'],['blot','图像来源登记'],['qpcr','qPCR 读数复核'],['flow','流式文件整理'],['elisa','血清显色记录']];
    const slots='A1 A2 A3 A5 A7 A8 B2 B5 B8 C1 C2 C4 C5 C6 C7 D1 D3 D4 D5 D7 D8 E2 E3 E5 E7 D6'.split(' ');
    const counts=[1,2,1,3,2,1,4,3,2,1,3,4,2,3],links=[1,2,0,1,2,0,2,3,2,1,2,4,2,4];
    let k=0,s=0;
    for(let i=0;i<14;i++){
      let entry;
      for(let j=0;j<counts[i];j++){
        const p=refs[i>10?2:k%3];
        const [method,label]=topics[k%topics.length];
        const title=['第 4 周 · 表型随访与留样','血清留样与入盒','午间表型观察','读板结果复核'][31-k]||label+' · '+String(k+1).padStart(2,'0');
        const date=day(13-i);
        entry=await api('flow/create',{template_ref:{id:'builtin-'+(k===31?'other':method),revision:1},title,date,project_id:p.id,project_revision:p.revision});
        p.revision++;
        if(k%4===0||k===31)await api('assay-notes/save',{entry_id:entry.id,entry_revision:entry.revision,method:k===31?'od':method,title:'模拟 · '+(k===31?'读数复核':label),notes:'虚构示例，尚未关联结果。'});
        k++;
      }
      for(let n=0;n<links[i];n++){
        const kind=[2,12,14,19,21].includes(s)?'蛋白':[3,7,13,20].includes(s)?'组织':'血清/血浆';
        const item=await api('samples/create',{code:'S'+String(s+1).padStart(3,'0'),unit:'µL',quantity:String(150+10*(s%8)),kind,name:'模拟样本 M'+String(s+1).padStart(2,'0'),origin:'虚构示例',batch:'SIM-01',box_id:box.id,slot:slots[s++],collected_on:day(13-i)});
        await api('samples/link',{id:item.id,revision:item.revision,entry_id:entry.id,active:true});
      }
    }
    const result=await api('flow/board');
    assert.equal(result.entries.length,32);assert.equal(result.samples.length,26);
    console.log('Synthetic fixture',result.entries[0].title,result.entries.length,result.samples.length,result.notes.length);
  }finally{await ws.close()}
}
module.exports=fixture;
if(require.main===module)fixture(process.argv[2]).catch(e=>{console.error(e);process.exitCode=1});
