import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,unlinkSync,rmdirSync,readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openWorkspace} from '../shell/workspace.mjs';
import {localDatabase} from '../engine/scripts/local-db.mjs';
import {now,uid,sha} from '../engine/src/common.mjs';
import {create,detail,save} from '../engine/src/notebook.mjs';
import {analysisRoute} from '../engine/src/analyses.mjs';
import {equipmentRoute} from '../engine/src/equipment.mjs';
import {assayNotesRoute} from '../engine/src/assay-notes.mjs';

async function fixture(t,file=':memory:'){
  const env={DB:localDatabase(file)};
  t.after(()=>env.DB.close());
  function person(){
    const u={id:uid(),username:'SIM-'+uid().slice(0,8)};
    env.DB.raw.prepare('INSERT INTO users(id,username,password,created_at) VALUES(?,?,?,?)').run(u.id,u.username,'',now());
    return u;
  }
  const user=person(),other=person();
  const a=await create(env,user,{title:'合成 · 甲'}),b=await create(env,user,{title:'合成 · 乙'});
  async function request(route,input,who=user){
    const url=new URL('colorlens://local/api/assay-notes/'+route);
    return (await assayNotesRoute(env,who,url.pathname,input,url)).json();
  }
  const equipment=async(route,input,who=user)=>(await equipmentRoute(env,who,'/api/equipment/'+route,input)).json();
  const base={entry_id:a.id,entry_revision:a.revision,method:'od'};
  const read=(id,entry=a.id)=>request('detail/'+id+'?entry='+entry);
  return {env,user,other,a,b,request,base,equipment,read};
}

test('七种字段分别入库，跨重启回查，不改旧实验和模板',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'assay-synthetic-')),file=join(dir,'notes.sqlite');
  const {env,user,request,a,base,read}=await fixture(t,file);
  t.after(()=>{unlinkSync(file);rmdirSync(dir)});
  const {templates,bookings,snapshots}=await request('options?entry='+a.id);
  assert.deepEqual(Object.keys(templates),['od','qpcr','elisa','image','blot','flow','other']);
  assert.deepEqual(bookings,[]);assert.deepEqual(snapshots,[]);
  const notes=[];
  for(const [method,template] of Object.entries(templates)){
    const fields=Object.fromEntries(Object.keys(template.fields).map(key=>[key,'模拟-'+key]));
    const {note}=await request('save',{...base,method,fields,notes:'<模拟>',operator:'合成记录人',actual_at:'2020-02-29T10:20:00+08:00'});
    assert.equal(note.actual_at,'2020-02-29T02:20:00.000Z');
    assert.deepEqual(note.fields,fields);assert.equal(note.revision,1);
    notes.push(note);
  }
  env.DB.close();env.DB=localDatabase(file);
  const {items}=await request('list?entry='+a.id);
  assert.equal(items.length,7);
  for(const note of notes)assert.deepEqual((await read(note.id)).note,note);
  assert.deepEqual(await detail(env,user,a.id),a);
  assert.equal(env.DB.raw.prepare("SELECT count(*) n FROM document_usage WHERE key LIKE 'assay-note:%'").get().n,7);
  assert.deepEqual(env.DB.raw.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('拒绝跨人、跨实验、未知模板字段、过期版本、未来时间和锁定写入，修订保留原文',async t=>{
  const {env,user,other,request,a,b,base,read}=await fixture(t);
  await assert.rejects(request('save',base,other),{status:404});
  await assert.rejects(request('list?entry='+a.id,{}),{status:405});
  await assert.rejects(request('save'),{status:405});
  for(const change of [{method:'__proto__'},{fields:{target:'不匹配'}},{fields:{kit:'0'.repeat(81)}},
    {actual_at:'2021-02-29T01:30:00Z'},{actual_at:'2999-01-01T01:30:00Z'},{actual_at:'2020-01-01T00:00'}]){
    await assert.rejects(request('save',{...base,...change}),{status:400});
  }
  const {note}=await request('save',{...base,title:'首版'});
  const edit={...base,note_id:note.id,revision:1,title:'修正',reason:'更正标题'};
  await assert.rejects(request('save',{...edit,entry_id:b.id}),{status:404});
  await assert.rejects(read(note.id,b.id),{status:404});
  await assert.rejects(request('save',{...edit,entry_revision:0}),{status:409});
  await request('save',edit);
  await assert.rejects(request('save',edit),{status:409});
  assert.deepEqual((await request('revision/'+note.id+'/1?entry='+a.id)).note,note);
  assert.equal((await read(note.id)).versions[0].reason,'更正标题');
  a.data.status='complete';
  await save(env,user,a,'模拟锁定',1);
  await assert.rejects(request('save',{...base,entry_revision:2}),{status:409});
  assert.equal((await read(note.id)).note.title,'修正');
  a.deleted=1;
  await save(env,user,a,'模拟移除',2);
  await assert.rejects(read(note.id),{status:404});
});

test('预约仅限本人、未分配或同实验，取消后保留旧引用且不能新绑',async t=>{
  const {request,base,a,b,other,equipment,read}=await fixture(t);
  async function reserve(entry,who){
    const device=await equipment('create',{name:'合成读板仪',code:'SIM-'+uid().slice(0,8),location:'模拟位置'},who);
    const slot=await equipment('book',{id:device.id,revision:1,entry_id:entry?.id,entry_revision:entry?.revision,
      start:new Date(Date.now()+600000).toISOString(),end:new Date(Date.now()+1200000).toISOString()},who);
    return slot.bookings[0];
  }
  const free=await reserve(),owned=await reserve(a),wrong=await reserve(b),foreign=await reserve(null,other);
  const options=()=>request('options?entry='+a.id);
  assert.deepEqual((await options()).bookings.map(s=>s.id).sort(),[free.id,owned.id].sort());
  const input={...base,booking_id:owned.id,booking_revision:1};
  for(const slot of [wrong,foreign])await assert.rejects(request('save',{...input,booking_id:slot.id}),{status:409});
  await assert.rejects(request('save',{...input,booking_revision:2}),{status:409});
  const {note}=await request('save',input);
  assert.equal(note.actual_at,'');assert.equal(note.booking_ref.actual_start,null);
  await equipment('booking-action',{id:owned.device_id,revision:2,booking_id:owned.id,booking_revision:1,action:'cancel',reason:'模拟取消'});
  assert.deepEqual((await options()).bookings.map(s=>s.id),[free.id]);
  await assert.rejects(request('save',{...input,booking_revision:2}),{status:409});
  assert.equal((await read(note.id)).booking.status,'cancelled');
  assert.equal((await read(note.id)).note.booking_ref.status,'confirmed');
  assert.equal((await request('sources?booking_id='+owned.id)).items[0].id,note.id);
  assert.deepEqual((await request('sources?booking_id='+owned.id,undefined,other)).items,[]);
  await request('save',{...input,note_id:note.id,revision:1,booking_revision:2});
  await request('save',{...base,note_id:note.id,revision:2,booking_id:null});
  assert.deepEqual((await request('sources?booking_id='+owned.id)).items,[]);
});

test('本机仪器归档推进实验版本，按原补记版本绑定并反查，拒绝覆盖与损坏的快照',async t=>{
  const {request,env,user,a,b,base,read}=await fixture(t);
  const {note}=await request('save',base);
  const shot=await (await analysisRoute(env,user,'/api/instrument/export',{
    ...base,assay_id:'il6',wavelength:450,reference_wavelength:null,unit:'OD',subtract_blank:false,simulated:true,
    filename:'simulated.csv',csv:'sample_id,role,well,od,reference_od,standard_concentration\nBlank,blank,A1,0,,\nSIM-1,sample,A2,0.5,,',
    experiment:{name:'合成 OD'}
  })).json();
  const bind={entry_id:a.id,entry_revision:2,note_id:note.id,revision:1,snapshot_id:shot.id};
  await assert.rejects(request('bind',{...bind,entry_revision:1}),{status:409});
  await assert.rejects(request('bind',{...bind,revision:2}),{status:409});
  await assert.rejects(request('save',{...base,entry_id:b.id,snapshot_id:shot.id}),{status:409});
  await assert.rejects(request('save',{...base,entry_revision:2,method:'elisa',snapshot_id:shot.id}),{status:409});
  const linked=(await request('bind',bind)).note;
  assert.equal(linked.snapshot_ref.name,'合成 OD');assert.equal(linked.revision,2);
  await assert.rejects(request('bind',{...bind,revision:2}),{status:409});
  assert.equal((await request('sources?snapshot_id='+shot.id)).items[0].id,note.id);
  assert.equal((await read(note.id)).snapshot.method,'od');
  assert.equal((await detail(env,user,a.id)).analyses.length,1);
  env.DB.raw.prepare("UPDATE analyses SET data='{}' WHERE id=?").run(shot.id);
  await assert.rejects(request('save',{...base,entry_revision:2,snapshot_id:shot.id}),{status:409});
});

test('照片、qPCR 和 ELISA 快照按方法筛选，不纳入其他实验与用户',async t=>{
  const {request,env,user,other,a,b,base}=await fixture(t);
  async function shot(type,measurement,entry=a,owner=user){
    const id=uid(),data=JSON.stringify({id,analysis_type:type,result:{measurement,simulated:true},experiment:{name:'模拟快照'}});
    env.DB.raw.prepare('INSERT INTO analyses VALUES(?,?,?,?,?,?)').run(id,owner.id,entry.id,data,await sha(data),now());
    return id;
  }
  const byMethod={image:await shot('photo'),qpcr:await shot('instrument','qpcr'),elisa:await shot('instrument','elisa')};
  await shot('instrument','unknown');await shot('photo',null,b);
  const foreign=await shot('photo',null,a,other);
  const {snapshots}=await request('options?entry='+a.id);
  assert.deepEqual(Object.fromEntries(snapshots.map(s=>[s.method,s.id])),byMethod);
  await assert.rejects(request('save',{...base,method:'image',snapshot_id:foreign}),{status:409});
  for(const [method,snapshot_id] of Object.entries(byMethod)){
    const {note}=await request('save',{...base,method,snapshot_id});
    assert.equal(note.snapshot_id,snapshot_id);
  }
});

test('桌面本机协议经共享路由保存，冲突请求不改历史，备份打开仍能回查',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'assay-backup-')),file=join(dir,'backup.sqlite');
  let ws=openWorkspace(':memory:');
  t.after(async()=>{await ws.close();unlinkSync(file);rmdirSync(dir)});
  async function api(route,payload,status=200){
    const response=await ws.handle(new Request('colorlens://local/api/'+route,payload===undefined ? {} :
      {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}));
    const value=await response.json();
    assert.equal(response.status,status,value.error||route);
    return value;
  }
  const entry=await api('notebook/create',{data:{title:'模拟备份实验'}});
  const base={entry_id:entry.id,entry_revision:entry.revision,method:'qpcr',fields:{target:'模拟目标'}};
  const {note}=await api('assay-notes/save',base);
  const update={...base,note_id:note.id,revision:1};
  const results=await Promise.all([api('assay-notes/save',{...update,notes:'保留'}),
    api('assay-notes/save',{...update,notes:'过期'},409)]);
  assert.equal(results[0].note.revision,2);
  await api('assay-notes/save',undefined,405);
  await api('assay-notes/save',{...base,team_id:uid()},403);
  await api('assay-notes/invalid',undefined,404);
  await ws.copyTo(file);
  await ws.close();ws=openWorkspace(file);
  const saved=await api('assay-notes/detail/'+note.id+'?entry='+entry.id);
  assert.equal(saved.note.notes,'保留');
  assert.deepEqual(saved.versions.map(v=>v.revision),[2,1]);
  assert.equal((await api('assay-notes/list?entry='+entry.id)).items.length,1);
});

test('历史写入失败回滚主记录，快照携带的预约不得被其他时段替换',async t=>{
  const {request,env,user,a,base,equipment,read}=await fixture(t);
  const device=await equipment('create',{name:'模拟设备',code:'SIM-BOOK'});
  const time=n=>new Date(Date.now()+n*60000).toISOString();
  const x=await equipment('book',{id:device.id,revision:1,start:time(5),end:time(10)});
  const y=await equipment('book',{id:device.id,revision:2,start:time(15),end:time(20)});
  const id=uid(),data=JSON.stringify({id,analysis_type:'instrument',result:{simulated:true},experiment:{booking_id:x.bookings[0].id}});
  env.DB.raw.prepare('INSERT INTO analyses VALUES(?,?,?,?,?,?)').run(id,user.id,a.id,data,await sha(data),now());
  const form={...base,snapshot_id:id,booking_revision:1};
  await assert.rejects(request('save',{...form,booking_id:y.bookings[0].id}),{status:409});
  const {note}=await request('save',{...form,booking_id:x.bookings[0].id});
  env.DB.raw.exec("CREATE TEMP TRIGGER deny_revision BEFORE INSERT ON assay_note_versions BEGIN SELECT RAISE(ABORT,'SIMULATED_FAILURE'); END");
  await assert.rejects(request('save',{...base,note_id:note.id,revision:1,booking_id:null,snapshot_id:null,title:'不能写入'}),/SIMULATED_FAILURE/);
  const unchanged=await read(note.id);
  assert.deepEqual(unchanged.note,note);assert.equal(unchanged.versions.length,1);
});

test('脚本交接使用已核对的补记版本，占用时不替换编辑内容，取消不发写请求',async t=>{
  const {request,base,a,b}=await fixture(t);
  const {note}=await request('save',{...base,method:'qpcr',fields:{target:'模拟基因'}});
  // In-memory event doubles only. No Electron window, renderer or network.
  function node(tag){
    return {tagName:tag.toUpperCase(),children:[],classList:{add(){},remove(){},contains(){return false}},
      setAttribute(){},focus(){},setCustomValidity(){},
      showModal(){this.open=true},close(){this.open=false},
      append(...nodes){for(const n of nodes){this.children.push(n);n.parentElement=this}},
      add(option){this.append(option)},replaceChildren(...nodes){this.children=[];this.append(...nodes)}};
  }
  const document={body:node('body'),documentElement:{dataset:{workspaceView:'notebook'}},
    createElement:node,readyState:'complete',addEventListener(){}};
  const find=(root,predicate)=>predicate(root) ? root : root.children.map(child=>find(child,predicate)).find(Boolean);
  const action=label=>find(document.body,n=>n.textContent===label);
  let handedOff,accept=false,writes=0;
  const window={
    ColorLensNotebook:{getEntry:()=>a,confirmAction:async()=>true},
    ColorLensCloud:{api:(route,data)=>{if(data)writes++;return request(route.slice('/api/assay-notes/'.length),data)}},
    ColorLensBridge:{continueAssay:async args=>{handedOff={...args};return accept}}
  };
  const source=readFileSync(new URL('../engine/web/assay-notes.js',import.meta.url),'utf8');
  runInNewContext(source,{window,document,Option:function(){return node('option')}});
  const api=window.ColorLensAssayNotes;
  await api.open(a.id,note.id);
  const dialog=document.body.children[0];
  await action('继续导入').onclick();
  assert.deepEqual(handedOff,{entryId:a.id,noteId:note.id,method:'qpcr',revision:1});
  assert.equal(dialog.open,true);
  await action('修订记录').onclick();
  const field=find(dialog,n=>n.name==='target');
  field.value='尚未保存的填写';
  find(dialog,n=>n.tagName==='FORM').oninput();
  assert.equal(await api.open(b.id),false);
  await assert.rejects(api.bind({entryId:a.id,noteId:note.id,revision:1,entryRevision:1,snapshotId:uid()}),/正在修订/);
  assert.equal(find(dialog,n=>n.name==='target').value,'尚未保存的填写');
  await action('取消').onclick();
  assert.equal(writes,0);assert.equal(dialog.open,false);
  await api.open(a.id,note.id);
  await request('save',{...base,method:'qpcr',note_id:note.id,revision:1});
  handedOff=null;accept=true;
  await action('继续导入').onclick();
  assert.equal(handedOff,null);
  await action('关闭').onclick();
  await api.open(a.id,note.id);
  await action('继续导入').onclick();
  assert.equal(handedOff.revision,2);assert.equal(dialog.open,false);
});
