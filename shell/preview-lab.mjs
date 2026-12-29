import {lstatSync,readFileSync,mkdirSync,mkdtempSync,writeFileSync,renameSync,existsSync} from 'node:fs';
import {join,isAbsolute} from 'node:path';
import assert from 'node:assert/strict';
import {openWorkspace,verifySnapshot} from './workspace.mjs';

// Generate a new fictional lab only. Do not add example rows to any existing file.
export async function makeSyntheticLab(file,tour=false){
  assert(file && isAbsolute(file) && !existsSync(file),'请指定尚不存在的模拟库绝对路径');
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
    if(tour)await addTour(api,result);
  }finally{await ws.close()}
}

// Use the same public local routes as a user. The database has no stored login,
// remote endpoint, real device, or data imported from a previous preview.
async function addTour(api,board){
  const entry=board.entries[0];
  const samples=board.links.filter(l=>l.entry_id===entry.id).map(l=>l.sample_id);
  const wells='A1 A2 A3 A4 A5 A6 A7 A8 B1 B2 B3 B4 B5 B6 B7 B8 C1 C2 C3 C4 C5 C6 D1 D2 D3 D4 D5 D6 E1 E2 E3 E4'.split(' ');
  const candidate_wells=wells.map((well,i)=>{
    const value=(0.19+((i*37)%64)/100).toFixed(2);
    return {candidate_id:'preview-'+well,well,sample_id:samples[i%samples.length]||'',raw_value:value,parsed_value:Number(value)};
  });
  await api('plate-review/save',{
    entry_id:entry.id,entry_revision:entry.revision,plate_label:'PL-01 · 模拟读数复核',
    source_kind:'manual',source_label:'虚构读数，仅供试用',raw_input:{simulated:true},
    candidate_wells,confirmed_wells:candidate_wells.map(({candidate_id},i)=>({
      candidate_id,status:[5,16].includes(i)?'rejected':i<22?'confirmed':'pending',
      note:[5,16].includes(i)?'模拟示例，已排除':''
    })),manual_corrections:[],reason:'首次建立模拟板次'
  });
  const base=new Date();
  const dateAt=(offset,h=12,m=0)=>new Date(base.getFullYear(),base.getMonth(),base.getDate()+offset,h,m);
  const catalog=[
    ['CM-05','台式色差仪','主实验楼 A204','色差分析 · 显色复核',[]],
    ['IM-04','倒置荧光显微镜','成像实验区 B302','显微成像 · 细胞观察',[[3,9,0,120],[5,14,30,90],[11,9,30,60]]],
    ['QP-02','实时荧光定量 PCR 仪','分子实验区 B205','qPCR · 基因表达',[[1,13,30,90],[2,10,30,60],[5,11,0,120],[8,9,30,120]]],
    ['LC-01','标准光源箱','主实验楼 A203','显色观察 · 成像复核',[[1,9,0,60],[2,13,0,90],[4,10,0,60],[9,11,0,90]]],
    ['MR-03','酶标仪','分析实验区 B301','ELISA · 吸光度 OD · 荧光检测',[[1,10,0,90],[1,15,0,60],[2,9,0,120],[3,13,30,90],[4,11,0,60],[5,10,0,60],[6,14,0,90],[8,10,30,90],[9,14,0,60],[12,9,0,60]]]
  ];
  for(const [code,name,location,features,blocks] of catalog){
    let device=await api('equipment/create',{code,name,location,model:'Flow '+code,serial:'SIM-'+code,notes:features+' · 模拟设备'});
    const reserve=async(start,minutes,purpose,link=false)=>{
      device=await api('equipment/book',{id:device.id,revision:device.revision,start:start.toISOString(),
        end:new Date(+start+minutes*60000).toISOString(),purpose:'模拟 · '+purpose,
        ...(link?{entry_id:entry.id,entry_revision:entry.revision}:{})});
    };
    if(code==='CM-05')await api('equipment/action',{id:device.id,revision:device.revision,action:'maintenance',reason:'模拟校准维护，暂不可预约'});
    if(code==='MR-03')await reserve(new Date(+base-60000),61,'预约与归还体验',true);
    for(const [day,h,m,length] of blocks)await reserve(dateAt(day,h,m),length,name+'时段示例',code==='MR-03'&&day===1&&h===10);
  }
  await api('inventory/create',{code:'INV-SIM-01',name:'模拟耗材 · 标记贴',lot:'DEMO-01',quantity:'28',unit:'包',minimum:'10',storage:'模拟柜 A01'});
}

const signature='ColorLens Flow P4 · simulated workspace v1';
const blankSignature='ColorLens Flow P4 · blank workspace v1';
// Validate the profile and mode before a writable connection can migrate any data.
// A legacy shortcut supplying a different profile must never adopt an existing Lab.
export async function preparePreview(profile,demo=true){
  if(!isAbsolute(profile))throw Error('体验目录必须为绝对路径。');
  const target=join(profile,'Lab');
  const marker=demo?'.colorlens-flow-demo':'.colorlens-flow-blank';
  const other=demo?'.colorlens-flow-blank':'.colorlens-flow-demo';
  const identity=demo?signature:blankSignature;
  const db='workspace.sqlite';
  const stat=p=>lstatSync(p,{throwIfNoEntry:false});
  if(stat(profile)&&!stat(profile).isDirectory())throw Error('预览目录无效，不能使用重定向目录。');
  const exists=stat(target);
  if(exists){
    const file=join(target,db);
    const validFile=p=>{const info=stat(p);return info?.isFile()&&info.nlink===1&&info.size>0};
    if(!exists.isDirectory()||stat(join(target,other))||!validFile(join(target,marker))||
      readFileSync(join(target,marker),'utf8')!==identity||!validFile(file))
      throw Error('此目录属于其他版本、模式不符或实验库不完整。未更改任何记录，请使用预览 4 的独立入口。');
    verifySnapshot(file);
    return false;
  }
  mkdirSync(profile,{recursive:true});
  // Publish a complete directory only after the data has closed and passed verification.
  const stage=mkdtempSync(join(profile,'.flow-init-'));
  const file=join(stage,db);
  if(demo)await makeSyntheticLab(file,true);
  else await openWorkspace(file).close();
  verifySnapshot(file);
  writeFileSync(join(stage,marker),identity,{flag:'wx'});
  if(stat(target))throw Error('目标目录已存在，已保留两份资料。');
  renameSync(stage,target);
  return true;
}
