import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {checkedSample,storageLocation,createSampleTrace} from '../engine/web/samples.mjs';
import {candidateList} from '../engine/src/plate-review.mjs';

// The desktop loads this file as a classic script. No document, browser or real API.
const script=readFileSync(new URL('../engine/web/plate-review.js',import.meta.url),'utf8');
const {createPlateReviewSession,plateWellLayout}=vm.runInNewContext(script+'\n({createPlateReviewSession,plateWellLayout})');
const A='a'.repeat(32), B='b'.repeat(32), R1='1'.repeat(32), R2='2'.repeat(32), R3='3'.repeat(32);
const S1='c'.repeat(32), S2='d'.repeat(32), BOX='e'.repeat(32);
const entry=(id,revision=4)=>({id,revision,deleted:false,data:{title:'虚构实验'+(id===A?'甲':'乙'),status:'draft'}});
const sample=(id=S1,note=A)=>({
  id,code:'同名',name:'虚构样本',origin:'这个文本没有关联作用',slot:'C8',box_id:BOX,
  box:{id:BOX,freezer:'虚构冰箱',rack:'第三层',name:'示例盒',rows:8,columns:10},
  linked_notes:[{id:note,title:'虚构实验',deleted:0}]
});
const board=(id=R1,entryId=A,revision=2)=>({
  id,entry_id:entryId,entry_revision:3,revision,plate_label:'虚构排板',
  candidate_wells:candidateList([{candidate_id:'a',well:'a1',sample_id:S1},{candidate_id:'p',well:'p24',sample_id:S2}]),
  confirmed_wells:[{candidate_id:'a',status:'confirmed'}]
});
const target=(sampleId=S1,entryId=A)=>({sampleId,entryId,current:()=>true});
const deferred=()=>Promise.withResolvers();

function fixture({override,enter,confirmDiscard}={}){
  const calls=[],renders=[],messages=[];
  const boards=[board(),board(R2),board(R3,B)];
  async function api(path,body){
    calls.push([path,body]);
    const custom=override?.(path,body);
    if(custom!==undefined)return custom;
    if(path==='/api/notebook?trash=false')return {entries:[entry(A)],total:42};
    if(path==='/api/notebook/entry/'+B)return entry(B);
    if(path.startsWith('/api/plate-review?entry_id=')){
      const id=path.split('=').at(-1);
      return {entry_id:id,entry_revision:4,items:boards.filter(item=>item.entry_id===id)};
    }
    if(path.startsWith('/api/plate-review/detail/'))return {review:boards.find(row=>row.id===path.split('/').at(-1))};
    if(path==='/api/samples/for-note')return {samples:[sample(S1,body.entry_id),sample(S2,body.entry_id)]};
    if(path==='/api/plate-review/save')return {review:{...board(body.id,body.entry_id,body.revision+1),entry_revision:body.entry_revision}};
    throw new Error('意外请求 '+path);
  }
  const session=createPlateReviewSession({
    api,enter:enter??(async()=>true),linkedEntry:()=>entry(A),confirmDiscard:confirmDiscard??(async()=>false),
    render:preserve=>renders.push(preserve),report:(text,error)=>messages.push({text,error})
  });
  return {...session,calls,renders,messages};
}

test('导航取消不读取排板，只有明确同意才切页',async()=>{
  for(const response of [undefined,false,null]){
    const f=fixture({enter:async()=>response});
    assert.equal(await f.open({entryId:A}),false);
    assert.equal(f.state.opened,false);
    assert.equal(f.calls.length,0);
  }
});

test('显式实验优先于当前和笔记，支持前四十条之外的实验及非首板',async()=>{
  const f=fixture();
  assert.equal(await f.open({entryId:A,reviewId:R2}),true);
  assert.equal(f.state.review.id,R2);
  assert.equal(f.state.entryRevision,4);
  assert.equal(f.state.review.entry_revision,3);
  assert.equal(await f.open({entryId:B}),true);
  assert.equal(f.state.entryId,B);
  assert.equal(f.state.review.id,R3);
  assert.equal(f.state.entries[0].data.title,'虚构实验乙');
  assert.ok(f.calls.some(([path])=>path==='/api/notebook/entry/'+B));
});

test('无效和跨实验的目标都不能回退到第一块板',async()=>{
  const f=fixture();
  await f.open({entryId:A,reviewId:R2});
  const before=f.state.review;
  for(const options of [{entryId:'里面有空格 '},{entryId:''},{entryId:A,reviewId:R3},{entryId:A,reviewId:'8'.repeat(32)},{reviewId:R2}]){
    assert.equal(await f.open(options),false);
    assert.equal(f.state.review,before);
    assert.equal(f.state.entryId,A);
    assert.equal(f.renders.length,1);
    assert.equal(f.messages.at(-1).error,true);
  }
});

test('删除标记检查实验顶层，拒绝详情串板、错实验和过期版本',async()=>{
  const cases=[
    ['/api/notebook/entry/'+B,{...entry(B),deleted:true}],
    ['/api/notebook/entry/'+B,entry(A)],
    ['/api/plate-review?entry_id='+B,{entry_id:A,entry_revision:4,items:[]}],
    ['/api/plate-review?entry_id='+B,{entry_id:B,entry_revision:4,items:[board()]}],
    ['/api/plate-review/detail/'+R3,{review:board(R3,A)}],
    ['/api/plate-review/detail/'+R3,{review:board(R1,B)}],
    ['/api/plate-review/detail/'+R3,{review:board(R3,B,1)}]
  ];
  for(const [badPath,badResponse] of cases){
    const f=fixture({override:path=>path===badPath?badResponse:undefined});
    await f.open({entryId:A,reviewId:R2});
    assert.equal(await f.open({entryId:B,reviewId:R3}),false);
    assert.equal(f.state.review.id,R2);
    assert.equal(f.state.entryId,A);
    assert.equal(f.renders.length,1);
  }
});

test('回到原板保留未保存编辑、孔和筛选，异页目标不能改绑草稿',async()=>{
  let prompts=0;
  const f=fixture({confirmDiscard:async()=>{prompts++;return false;}});
  await f.open({entryId:A,reviewId:R2});
  f.state.selected='p';
  f.edit();
  const draft=f.state.candidates;
  const origin=f.traceTicket({candidateId:'p',valid:true,well:'P24',sampleId:S2});
  assert.equal(origin.current(),true);
  f.leave();
  assert.equal(origin.current(),false);
  assert.equal(origin.canReturn(),true);
  assert.equal(await f.open({entryId:B}),false);
  assert.equal(await f.open({entryId:A,reviewId:R1}),false);
  assert.equal(prompts,0);
  assert.equal(await f.open({entryId:A,reviewId:R2}),true);
  assert.equal(f.state.candidates,draft);
  assert.equal(f.state.dirty,true);
  assert.equal(f.state.selected,'p');
  assert.equal(f.state.review.id,R2);
  assert.equal(f.renders.at(-1),true);
  for(const action of [{refresh:true},{create:true},{entryId:B},{entryId:A,reviewId:R1}])assert.equal(await f.load(action),false);
  assert.equal(prompts,4);
  assert.equal(f.state.candidates,draft);
  assert.equal(f.renders.length,2);
});

test('无已保存板次的新草稿返回时不会跳到首板',async()=>{
  const f=fixture();
  await f.open({entryId:A});
  await f.load({create:true});
  f.state.selected='added';
  f.edit();
  f.leave();
  assert.equal(await f.open({entryId:A}),true);
  assert.equal(f.state.review,null);
  assert.equal(f.state.selected,'added');
  assert.equal(f.renders.at(-1),true);
});

test('新选择、编辑和离开分别使迟到的读取或错误失效',async()=>{
  for(const action of ['switch','edit','leave']){
    const gate=deferred(),waiting=deferred();
    const f=fixture({override:path=>{
      if(path==='/api/plate-review/detail/'+R2){waiting.resolve();return gate.promise;}
    }});
    await f.open({entryId:A});
    const pending=f.load({entryId:A,reviewId:R2});
    await waiting.promise;
    if(action==='switch')await f.open({entryId:B});
    if(action==='edit')f.edit();
    if(action==='leave')f.leave();
    const previous=f.messages.at(-1);
    if(action==='leave')gate.reject(new Error('迟到错误'));
    else gate.resolve({review:board(R2)});
    assert.equal(await pending,false);
    assert.equal(f.state.review.id,action==='switch'?R3:R1);
    assert.equal(f.messages.at(-1),previous);
  }
});

test('筛选不改变孔坐标，重复孔即使有一行被隐藏也不能定位',()=>{
  const rows=[
    {candidateId:'a',well:'A1',status:'confirmed'},
    {candidateId:'p',well:'P24',status:'pending'}
  ];
  const selected=plateWellLayout(rows,'p','pending');
  assert.equal(selected.current.well,'P24');
  assert.equal(selected.current.valid,true);
  assert.equal(selected.items[0].visible,false);
  assert.equal(plateWellLayout(rows,'p','rejected').current,undefined);
  for(const bad of ['A1','A0','Q1','P25','A01','']){
    assert.equal(plateWellLayout([rows[0],{...rows[1],well:bad}],'p','pending').current.valid,false);
  }
});

test('同名样本只按真实编号开详情，冻存盒位与检测孔独立，返回凭据仅交付一次',async()=>{
  const opened=[],reads=[];
  let origin;
  const bridge=createSampleTrace(async(path,{id})=>{
    reads.push([path,id]);
    return sample(id);
  },{
    openPage:async(name,id)=>{
      opened.push([name,id]);
      origin=bridge.consume(id);
    }
  });
  const f=fixture();
  await f.open({entryId:A,reviewId:R2});
  f.state.selected='p';
  const link=f.traceTicket({candidateId:'p',valid:true,well:'P24',sampleId:S2});
  assert.equal(await bridge.follow(link,'samples'),true);
  assert.deepEqual(reads,[['/api/samples/detail',S2]]);
  assert.deepEqual(opened,[['samples',S2]]);
  assert.equal(origin,link);
  assert.equal(origin.well,'P24');
  assert.equal(bridge.consume(S2),null);
  const detail=checkedSample(sample(S2),origin.sampleId,origin.entryId);
  assert.equal(storageLocation(detail),'虚构冰箱 / 第三层 / 示例盒 / C8');
  assert.match(storageLocation({...detail,box_id:S1}),/不一致/);
  assert.match(storageLocation({...detail,slot:'A18'}),/不一致/);
  assert.match(storageLocation({...detail,box_id:null,box:null,slot:null}),/未指定/);
  f.state.selected='a';
  assert.equal(link.canReturn(),false);
});

test('不按样本名称、编号文本、来源文本或其他实验猜测',async()=>{
  const f=fixture();
  await f.open({entryId:A});
  f.state.selected='a';
  for(const sampleId of ['同名','S-01','','f'.repeat(32)]){
    assert.throws(()=>f.traceTicket({candidateId:'a',well:'A1',valid:true,sampleId}),/请选择|指定/);
  }
  let opened=0;
  const router={openPage:()=>++opened,openEntry:()=>++opened};
  for(const bad of [sample(S2),sample(S1,B),{...sample(),linked_notes:[]},{...sample(),linked_notes:[{id:A,deleted:1}]}]){
    const bridge=createSampleTrace(async()=>bad,router);
    await assert.rejects(bridge.follow(target(),'samples'),/不符|解除/);
    await assert.rejects(bridge.follow(target(),'note'),/不符|解除/);
    assert.throws(()=>checkedSample(bad,S1,A),/不符|解除/);
  }
  let reads=0;
  const bridge=createSampleTrace(async()=>{reads++;throw Object.assign(new Error(),{status:404});},router);
  await assert.rejects(bridge.follow(target('S-01'),'samples'),/无效/);
  assert.equal(reads,0);
  await assert.rejects(bridge.follow(target(),'samples'),/不存在/);
  assert.equal(opened,0);
});

test('从多个真实关联中打开选中的笔记，已删除和已解除的关联不可用',async()=>{
  const opened=[];
  const data={...sample(),linked_notes:[{id:A,title:'同名',deleted:0},{id:B,title:'同名',deleted:0}]};
  const bridge=createSampleTrace(async()=>data,{openEntry:async id=>opened.push(id)});
  await bridge.follow(target(S1,B),'note');
  data.linked_notes[1].deleted=1;
  await assert.rejects(bridge.follow(target(S1,B),'note'),/回收站/);
  data.linked_notes.pop();
  await assert.rejects(bridge.follow(target(S1,B),'note'),/解除/);
  assert.deepEqual(opened,[B]);
});

test('切孔、离页、迟到的旧关联检查均不得触发导航',async()=>{
  const f=fixture();
  await f.open({entryId:A});
  f.state.selected='a';
  const opened=[];
  const gate=deferred();
  const bridge=createSampleTrace(async(_path,{id})=>id===S1?gate.promise:sample(S2,B),{
    openPage:(name,id)=>opened.push(id),openEntry:id=>opened.push(id)
  });
  const old=f.traceTicket({candidateId:'a',valid:true,well:'A1',sampleId:S1});
  const first=bridge.follow(old,'samples');
  f.state.selected='p';
  await bridge.follow(target(S2,B),'note');
  gate.reject(new Error('迟到错误'));
  assert.equal(await first,false);
  assert.deepEqual(opened,[B]);
  f.leave();
  assert.equal(await bridge.follow(old,'samples'),false);
});

test('同板不同版本的历史响应不能串页或倒序覆盖',async()=>{
  const gate=deferred();
  const result=revision=>({entry_id:A,review_id:R1,revision,snapshot:board(R1,A,revision)});
  const f=fixture({override:path=>{
    if(path.endsWith('/'+R1+'/1'))return gate.promise;
    if(path.endsWith('/'+R1+'/2'))return result(2);
    if(path.endsWith('/'+R1+'/3'))return {...result(3),snapshot:board(R2,A,3)};
  }});
  await f.open({entryId:A});
  const old=f.history(1);
  assert.equal((await f.history(2)).revision,2);
  gate.resolve(result(1));
  assert.equal(await old,undefined);
  assert.equal(await f.history(3),undefined);
  assert.equal(f.messages.at(-1).error,true);
});

test('保存使用当前实验版本和所选板次版本，错误响应不会清空草稿',async()=>{
  const f=fixture();
  await f.open({entryId:A,reviewId:R2});
  f.edit();
  const saving=f.save({entry_id:B,id:R1,entry_revision:10,revision:100});
  assert.equal(f.state.busy,true);
  assert.equal(await f.open({entryId:B}),false);
  assert.equal(await saving,true);
  const body=f.calls.at(-1)[1];
  assert.equal(body.entry_id,A);
  assert.equal(body.entry_revision,4);
  assert.equal(body.id,R2);
  assert.equal(body.revision,2);
  assert.equal(f.state.busy,false);
  assert.equal(f.state.dirty,false);
  assert.equal(f.state.review.revision,3);
  for(const change of [{id:R2},{entry_id:B},{entry_revision:3},{revision:1}]){
    const bad=fixture({override:path=>path==='/api/plate-review/save'?{review:{...board(R1,A,3),entry_revision:4,...change}}:undefined});
    await bad.open({entryId:A});
    bad.edit();
    assert.equal(await bad.save({}),false);
    assert.equal(bad.state.dirty,true);
    assert.equal(bad.state.busy,false);
    assert.equal(bad.state.review.revision,2);
  }
});

test('导航尚在等待时离开，晚到的准入结果不得加载已离开的页面',async()=>{
  const gate=deferred();
  const f=fixture({enter:()=>gate.promise});
  const pending=f.open({entryId:A});
  f.leave();
  gate.resolve(true);
  assert.equal(await pending,false);
  assert.equal(f.state.opened,false);
  assert.equal(f.calls.length,0);
});

test('返回时其他窗口已改版，保留原孔并提示核对，不能自动选中新板的第一个孔',async()=>{
  let advanced=false;
  const f=fixture({override:path=>{
    if(advanced&&path==='/api/plate-review?entry_id='+A){
      return {entry_id:A,entry_revision:5,items:[board(R1,A,3)]};
    }
  }});
  await f.open({entryId:A});
  f.select('p');
  const link=f.traceTicket({candidateId:'p',well:'P24',valid:true,sampleId:S2});
  f.leave();
  advanced=true;
  assert.equal(await f.open({entryId:A,reviewId:R1},true),true);
  assert.equal(f.state.review.revision,2);
  assert.equal(f.state.selected,'p');
  assert.equal(link.canReturn(),true);
  assert.equal(f.renders.at(-1),true);
  assert.match(f.messages.at(-1).text,/新版本/);
  assert.equal(f.messages.at(-1).error,true);
});

test('切到另一孔再切回，之前的同孔请求仍然作废',async()=>{
  const f=fixture(),gate=deferred();
  await f.open({entryId:A});
  f.select('p');
  const origin=f.traceTicket({candidateId:'p',well:'P24',valid:true,sampleId:S2});
  let calls=0;
  const bridge=createSampleTrace(()=>gate.promise,{openPage:()=>calls++});
  const pending=bridge.follow(origin,'samples');
  f.select('a');
  f.select('p');
  gate.resolve(sample(S2));
  assert.equal(await pending,false);
  assert.equal(calls,0);
});

test('进入样本页取消后清除返回凭据，笔记导航取消也原样返回',async()=>{
  const t=target();
  const bridge=createSampleTrace(async()=>sample(),{openPage:async()=>{},openEntry:async()=>false});
  assert.equal(await bridge.follow(t,'samples'),false);
  assert.equal(bridge.consume(S1),null);
  assert.equal(await bridge.follow(t,'note'),false);
});

test('样本列表读取失败时不沿用上个实验的关联，也不妨碍手工复核',async()=>{
  const f=fixture({override:(path,body)=>{
    if(path==='/api/samples/for-note'&&body.entry_id===B)throw new Error('虚构读取中断');
  }});
  await f.open({entryId:A});
  assert.equal(f.state.samples.length,2);
  assert.equal(await f.open({entryId:B}),true);
  assert.equal(f.state.review.id,R3);
  assert.equal(f.state.sampleError,true);
  assert.equal(f.state.samples.length,0);
  f.select('p');
  assert.throws(()=>f.traceTicket({candidateId:'p',sampleId:S2,well:'P24',valid:true}),/指定/);
});

test('确认放弃期间又发生编辑，旧的确认不能覆盖新输入',async()=>{
  const gate=deferred(),waiting=deferred();
  const f=fixture({confirmDiscard:()=>{waiting.resolve();return gate.promise;}});
  await f.open({entryId:A});
  f.edit();
  const change=f.load({entryId:B});
  await waiting.promise;
  f.edit();
  gate.resolve(true);
  assert.equal(await change,false);
  assert.equal(f.state.entryId,A);
  assert.equal(f.state.dirty,true);
  assert.equal(f.renders.length,1);
});
