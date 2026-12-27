import {check,first,rows,query,json,text,sha,now,unbase64} from './common.mjs';

const keys={OD:['od','reference_od'],ELISA:['od','reference_od'],qPCR:['ct','delta_ct','ct_target','ct_reference']};
const mismatch='原图、核对记录或目标表格不一致。请重新核对。';
const wellPosition=well=>'ABCDEFGH'.indexOf(well[0])*12+Number(well.slice(1))-1;
const orderedCorners=points=>points.every((point,index)=>{
  const next=points[(index+1)%4],after=points[(index+2)%4];
  return (next.x-point.x)*(after.y-point.y)-(next.y-point.y)*(after.x-point.x)>10;
});

export async function reviewInsert(env,user,file,raw) {
  check(raw&&raw.entry_id===file.entry_id&&/\.(jpe?g|png|webp)$/i.test(file.filename),mismatch,409);
  const {method,column,assay,simulated,hand,width,height,points,rotation,rows:heightCells,cols,table_sha256,items}=raw;
  check(Object.hasOwn(keys,method)&&(column==='sample_id'||keys[method].includes(column)),'读数列与仪器类型不匹配。');
  check(typeof simulated==='boolean'&&typeof hand==='boolean'&&typeof table_sha256==='string'&&/^[a-f0-9]{64}$/.test(table_sha256),'缺少模拟标识或表格摘要。');
  check([width,height,heightCells,cols,rotation].every(Number.isSafeInteger)&&heightCells>=1&&heightCells<=8&&cols>=1&&cols<=12&&
    width>0&&width<=2400&&height>0&&height<=2400&&rotation>=0&&rotation<4&&Array.isArray(points)&&points.length===4&&
    points.every(p=>p&&Number.isFinite(p.x)&&p.x>=0&&p.x<=width&&Number.isFinite(p.y)&&p.y>=0&&p.y<=height)&&orderedCorners(points),'原图定位无效。');
  check(Array.isArray(items)&&items.length===heightCells*cols&&items.some(i=>i?.skip===false),'复核格数不完整。');
  const wells=new Set(),used=new Set();
  const cells=items.map(i=>{
    check(i&&typeof i.well==='string'&&/^[A-H](?:[1-9]|1[0-2])$/.test(i.well)&&!wells.has(i.well),'识别孔号重复或无效。');
    wells.add(i.well);
    const {well,skip,reviewed}=i;
    const candidate=text(i.candidate??'',100,'候选值'),value=text(i.value??'',80,'写入值'),flag=text(i.flag??'',120,'疑点');
    check(typeof skip==='boolean'&&typeof reviewed==='boolean','核对状态无效。');
    if(!skip){
      check(value.trim()&&((!hand&&!flag&&value===candidate)||reviewed),'存在未核对的更正或疑点。');
      check(Number.isSafeInteger(i.row)&&i.row>0&&i.row<=100000&&!used.has(i.row),'目标行无效或重复。');
      used.add(i.row);
    }
    return {well,skip,reviewed,flag,candidate,value:skip?'':value,row:skip?null:i.row,
      previous:text(i.previous??'',500,'原值'),sample:text(i.sample??'',200,'样本编号')};
  });
  const start=wellPosition(cells[0].well);
  check(start%12+cols<=12&&Math.floor(start/12)+heightCells<=8,'复核网格越过 H12。');
  cells.forEach((cell,index)=>check(wellPosition(cell.well)===start+Math.floor(index/cols)*12+index%cols,'复核孔号与行列数不一致。'));
  const content=JSON.stringify({method,column,assay:text(assay,60,'方法',true),simulated,hand,width,height,rotation,
    points:points.map(({x,y})=>({x,y})),rows:heightCells,cols,table_sha256,items:cells,file_sha256:file.sha256});
  return query(env,'INSERT INTO reading_reviews VALUES(?,?,?,?,?,?)',file.id,user.id,file.entry_id,content,await sha(content),now());
}

async function read(env,user,entryId,fileId){
  const row=await first(env,'SELECT r.data,r.sha256,f.sha256 image,f.size,f.chunks FROM reading_reviews r JOIN files f ON f.id=r.file_id AND f.owner=r.owner AND f.entry_id=r.entry_id AND f.ready=1 WHERE r.owner=? AND r.entry_id=? AND r.file_id=?',user.id,entryId,fileId);
  check(row&&await sha(row.data)===row.sha256,mismatch,409);
  let data;
  try {data=JSON.parse(row.data);}catch{check(false,mismatch,409);}
  check(data&&typeof data==='object'&&data.file_sha256===row.image,mismatch,409);
  const stored=await rows(env,'SELECT data FROM file_chunks WHERE file_id=? ORDER BY position',fileId);
  check(stored.length===row.chunks,mismatch,409);
  try {
    const bytes=new Uint8Array(row.size);
    let offset=0;
    for(const chunk of stored){
      const part=unbase64(chunk.data);
      check(offset+part.length<=bytes.length,mismatch,409);
      bytes.set(part,offset);offset+=part.length;
    }
    check(offset===bytes.length&&await sha(bytes)===row.image,mismatch,409);
  }catch{check(false,mismatch,409);}
  return data;
}

export async function readingReference(env,user,entryId,fileId,input,result){
  const review=await read(env,user,entryId,fileId);
  const method=result.measurement==='qpcr'?'qPCR':result.measurement==='elisa'?'ELISA':'OD';
  check(review.method===method&&input.assay_id===review.assay&&review.simulated===Boolean(result.simulated)&&
    typeof input.csv==='string'&&await sha(input.csv)===review.table_sha256,mismatch,409);
  return fileId;
}

export async function readingList(env,user,entryId,fileId){
  const row=await first(env,"SELECT id FROM entries WHERE id=? AND owner=? AND NOT coalesce(json_extract(doc,'$.deleted'),0)",entryId,user.id);
  check(row,'请重新选择实验。',404);
  if(fileId)return json(await read(env,user,entryId,fileId));
  const stored=await rows(env,'SELECT r.file_id,r.created_at,r.data,r.sha256,f.owner file_owner,f.entry_id file_entry,f.sha256 file_sha256,f.ready FROM reading_reviews r LEFT JOIN files f ON f.id=r.file_id WHERE r.owner=? AND r.entry_id=? ORDER BY r.created_at DESC',user.id,entryId);
  const items=[];
  for(const row of stored){
    try{
      check(await sha(row.data)===row.sha256,mismatch,409);
      const data=JSON.parse(row.data);
      check(data&&typeof data==='object'&&Array.isArray(data.items)&&row.file_owner===user.id&&row.file_entry===entryId&&
        row.ready===1&&row.file_sha256===data.file_sha256,mismatch,409);
      const verified=await read(env,user,entryId,row.file_id);
      check(verified.file_sha256===data.file_sha256,mismatch,409);
      items.push({file_id:row.file_id,created_at:row.created_at,method:String(data.method||''),col:String(data.column||''),simulated:Boolean(data.simulated),cells:data.items.length,damaged:false});
    }catch{items.push({file_id:row.file_id,created_at:row.created_at,method:'记录损坏',col:'—',simulated:false,cells:0,damaged:true});}
  }
  const storedRefs=await rows(env,"SELECT id,data,sha256 FROM analyses WHERE owner=? AND entry_id=? AND json_valid(data) AND json_extract(data,'$.reading_review_id') IS NOT NULL ORDER BY created_at DESC",user.id,entryId);
  const refs=[];
  for(const candidate of storedRefs){try{if(await sha(candidate.data)!==candidate.sha256)continue;const snapshot=JSON.parse(candidate.data);if(typeof snapshot.reading_review_id==='string')refs.push({id:candidate.id,file_id:snapshot.reading_review_id});}catch{}}
  return json({items:items.map(i=>({...i,shots:refs.filter(r=>r.file_id===i.file_id).map(r=>r.id)}))});
}
