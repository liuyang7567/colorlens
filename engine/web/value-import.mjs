import {parseCsv} from '../src/instrument-input.mjs';
// The local, non-executing XML reader was adapted from the ColorLens Prism value importer.
// No demo state, workbook macros, formulas or network requests are used.
const MAX=4*1024*1024;
function assert(condition,message){if(!condition)throw Error(message)}
 const column=s=>[...s].reduce((x,c)=>x*26+c.charCodeAt(0)-64,0)-1;
 const elements=(xml,key)=>Array.from(xml.getElementsByTagNameNS('*',key));
 async function book(file){
  assert(file.size<=MAX,'请选择 4 MB 以内的单板工作簿。');
  const buf=await file.arrayBuffer(),bytes=new Uint8Array(buf),v=new DataView(buf),decoder=new TextDecoder('utf-8',{fatal:true});
  const u16=n=>v.getUint16(n,true),u32=n=>v.getUint32(n,true);
  let tail=bytes.length-22;
  while(tail>=0&&u32(tail)!==0x06054b50)tail--;
  assert(tail>=0&&u16(tail+10)<=512,'无法解析此工作簿，请另存为普通 XLSX 或 CSV。');
  const directory=new Map();let pos=u32(tail+16);
  for(let j=0;j<u16(tail+10);j++){
   assert(u32(pos)===0x02014b50,'目录损坏');
   const len=u16(pos+28),path=decoder.decode(bytes.slice(pos+46,pos+46+len));
   assert(!directory.has(path),'工作簿存在重复项目。');directory.set(path,pos);
   pos+=46+len+u16(pos+30)+u16(pos+32);
  }
  async function xml(path){
   const k=directory.get(path);assert(k!=null,'找不到工作表文件。');
   const off=u32(k+42),size=u32(k+24),method=u16(k+10),compressed=u32(k+20);
   assert(size<=MAX&&compressed<=MAX&&u32(off)===0x04034b50&&!(u16(k+8)&1)&&[0,8].includes(method),'不支持大表或加密表。');
   const begin=off+30+u16(off+26)+u16(off+28);
   let data=bytes.slice(begin,begin+compressed);
   if(method){
    const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    data=new Uint8Array(size);let n=0;
    for(;;){
     const {value,done}=await reader.read();if(done)break;
     if(n+value.length>size){await reader.cancel();throw Error('工作簿大小异常。')}
     data.set(value,n);n+=value.length;
    }
    assert(n===size,'工作表数据不完整。');
   }
   let crc=-1;
   for(const b of data){crc^=b;for(let c=0;c<8;c++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}
   assert((~crc>>>0)===u32(k+16),'工作表校验失败，请重新导出。');
   const txt=decoder.decode(data);assert(!/<!DOCTYPE|<!ENTITY/i.test(txt),'不支持该类 XML。');
   const doc=new DOMParser().parseFromString(txt,'application/xml');assert(!doc.querySelector('parsererror'),'工作表解析失败。');
   return doc;
  }
  const rel=elements(await xml('xl/_rels/workbook.xml.rels'),'Relationship');
  const strings=directory.has('xl/sharedStrings.xml')?elements(await xml('xl/sharedStrings.xml'),'si').map(x=>x.textContent.trim()):[];
  const sheets=elements(await xml('xl/workbook.xml'),'sheet').map(x=>{
   const r=rel.find(y=>y.getAttribute('Id')===x.getAttribute('r:id'));
   const target=r?.getAttribute('Target')||'';
   return {name:x.getAttribute('name'),path:target.startsWith('/')?target.slice(1):'xl/'+target};
  }).filter(s=>/^xl\/worksheets\/[\w.-]+\.xml$/.test(s.path));
  assert(sheets.length,'没有普通工作表。');
  return {sheets,async load(j){
   const data=await xml(sheets[j].path),rows=[];
   assert(!elements(data,'mergeCell').length,'工作表包含合并单元格，请先拆分。');
   assert(!elements(data,'f').length,'本表包含公式。为避免误读缓存，请复制原始数值或导出纯值表。');
   for(const el of elements(data,'c')){
    const [,x,y]=/^([A-Z]+)(\d+)$/.exec(el.getAttribute('r'))||[];
    assert(x&&column(x)<128&&y>0&&y<=2500,'请裁出单板数据，不要合并单元格。');
    const raw=elements(el,'v')[0]?.textContent??'',kind=el.getAttribute('t');
    assert(kind!=='e'&&kind!=='b'&&kind!=='d','表内含错误、逻辑值或日期，请仅导出读数。');
    if(kind==='s')assert(/^\d+$/.test(raw),'缺少字符串索引。');
    const val=kind==='s'?strings[+raw]:kind==='inlineStr'?el.textContent:raw;
    assert(val!=null,'文字索引无效。');
    const row=rows[+y-1]??=[];assert(!(column(x) in row),'重复的单元格坐标。');row[column(x)]=val.trim();
   }
   return Array.from(rows,r=>Array.from(r||[],x=>x||''));
  }};
 }


// Turn a rectangular plain-value sheet into the same text accepted by the old calculators.
export function sheetCsv(sheet){
 const rows=sheet.filter(r=>r.some(x=>x.trim()!==''));
 const width=rows[0]?.length;
 assert(width>0&&width<=128,'未找到表头。');
 assert(rows[0].every(x=>x.trim()),'表头不能留空。');
 return rows.map(row=>{
   assert(row.length<=width,'存在未命名的列，请补齐表头。');
   return Array.from({length:width},(_,i)=>{
     const value=row[i]??'';
     assert(!value.includes('\t'),'单元格含制表符，请另存为 CSV 再试。');
     return /[",\n\r]/.test(value)?'"'+value.replaceAll('"','""')+'"':value;
   }).join(',');
 }).join('\n');
}
export function inspectValues(raw,method){
 const max=method==='OD'?2000000:200000;
 assert(new TextEncoder().encode(raw).length<=max,'所选数据过大，请只保留本次测量。');
 const header=raw.replace(/^\uFEFF/,'').split(/\r?\n/,1)[0].split(/[,\t]/).map(x=>x.trim().replace(/^"|"$/g,''));
 const keys=method==='qPCR'?['sample_id','group',...(header.includes('ct_target')?['ct_target']:header.includes('gene')?['gene','ct']:['delta_ct'])]:
   ['sample_id','role','od',...(method==='ELISA'?['standard_concentration','dilution']:[])];
 const rows=parseCsv(raw,keys);
 assert(method==='OD'||rows.length<=512,'此方法最多读取 512 行，请分批导入。');
 return rows;
}

let inProgress=false;
export async function previewValues(file,method,apply){
 if(inProgress||!file)return;
 const note=()=>window.ColorLensNotebook.getEntry();
 const target=note(),hash=location.hash,assay=state.assayId;
 const field=document.getElementById(({OD:'instrument',ELISA:'elisa',qPCR:'qpcr'})[method]+'-csv');
 const previous=field.value;
 const current=()=>location.hash===hash && target===note() && document.documentElement.dataset.workspaceView==='analysis' &&
   state.path==='instrument' && state.assayId===assay && !state.busy && field.value===previous &&
   (method==='qPCR'?state.assayId==='qpcr':(method==='ELISA')===Boolean(window.ColorLensElisa?.active()));
 const dlg=document.createElement('dialog');
 dlg.className='value-import';dlg.setAttribute('aria-labelledby','value-import-title');
 dlg.innerHTML='<header><h2 id="value-import-title">核对仪器表格</h2><button type="button" class="flow-close" aria-label="取消导入">×</button></header><p class="value-owner"></p><label>工作表<select id="value-sheet" disabled></select></label><p id="value-status" role="status">正在读取…</p><div class="value-table"></div><p>确认后将替换当前方法的输入，计算结果需要重新核对。归档保留所选表的值，请另存原文件。</p><footer><label><input type="checkbox" id="value-simulated" checked> 模拟数据</label><button id="value-apply" type="button" class="button primary" disabled>确认填入</button></footer>';
 const find=s=>dlg.querySelector(s);
 const sheet=find('select'),status=find('#value-status'),confirm=find('#value-apply'),area=find('.value-table');
 find('.value-owner').textContent=[target?target.data.title+' · '+target.id.slice(0,8):'独立分析',method,file.name].join('  /  ');
 let serial=0,raw='',name='';
 const fail=e=>{status.textContent=e instanceof RangeError?'文件不完整，请重新导出。':e.message;status.dataset.error='true';confirm.disabled=true};
 const xlsx=/\.xlsx$/i.test(file.name);
 const close=()=>{serial++;inProgress=false;dlg.remove()};
 find('.flow-close').onclick=()=>dlg.close();dlg.addEventListener('close',close,{once:true});
 document.body.append(dlg);dlg.showModal();inProgress=true;
 async function preview(getText){
   const request=++serial;
   confirm.disabled=true;area.replaceChildren();status.dataset.error='false';status.textContent='正在读取…';
   try{
     const text=await getText();
     if(!dlg.open||request!==serial)return;
     const rows=inspectValues(text,method),table=document.createElement('table');
     for(const [i,values] of [Object.keys(rows[0]),...rows.slice(0,10).map(Object.values)].entries()){
       const tr=table.insertRow();
       for(const v of values){const cell=document.createElement(i?'td':'th');cell.textContent=v;tr.append(cell)}
     }
     area.append(table);status.textContent='共 '+rows.length+' 行读数，预览前 '+Math.min(10,rows.length)+' 行。请核对样本、单位和方法。';
     raw=text;name=xlsx?file.name.slice(0,-5)+'-'+sheet.selectedOptions[0].textContent+'.csv':file.name;
     confirm.disabled=false;
   }catch(e){if(request===serial)fail(e)}
 }
 confirm.onclick=()=>{
   if(!current()){fail(Error('实验或方法已变更，原输入已保留。请重新导入。'));return}
   try{apply(raw,name,find('#value-simulated').checked);dlg.close()}catch(e){fail(e)}
 };
 try{
   if(xlsx){
     const data=await book(file);if(!dlg.open)return;
     for(const [i,s] of data.sheets.entries())sheet.add(new Option(s.name,String(i)));
     sheet.disabled=false;sheet.onchange=()=>preview(async()=>sheetCsv(await data.load(Number(sheet.value))));
     await sheet.onchange();
   }else{
     assert(file.size<=2000000,'表格文件不能超过 2 MB。');
     sheet.add(new Option('文本表格','0'));
     await preview(async()=>{
       const bytes=await file.arrayBuffer();
       try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
       catch{return new TextDecoder('gb18030',{fatal:true}).decode(bytes)}
     });
   }
 }catch(e){if(dlg.open)fail(e)}
}
