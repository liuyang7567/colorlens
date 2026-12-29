import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openWorkspace} from '../shell/workspace.mjs';

const request=(path,payload)=>new Request('colorlens://local'+path,payload===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});

async function call(workspace,path,payload){
  const response=await workspace.handle(request(path,payload));
  const body=await response.json();
  return {status:response.status,body};
}

async function api(workspace,path,payload){
  const result=await call(workspace,path,payload);
  assert.equal(result.status,200,`${path}: ${JSON.stringify(result.body)}`);
  return result.body;
}

async function expectStatus(workspace,path,payload,status){
  const result=await call(workspace,path,payload);
  assert.equal(result.status,status,`${path}: ${JSON.stringify(result.body)}`);
  return result.body;
}

test('非眼镜跨页面联动保持同一对象归属并可重启回读',async()=>{
  const root=mkdtempSync(join(tmpdir(),'colorlens-cross-page-'));
  const filename=join(root,'isolated.sqlite');
  let workspace=openWorkspace(filename);
  let entryA,entryB,projectId,projectRevision,individualId,eventId,reviewId,analysisId;
  try{
    entryA=await api(workspace,'/api/notebook/create',{data:{title:'跨页面模拟实验甲',date:'2026-12-23',kind:'research',tags:['模拟数据'],body:'仅用于隔离回归'}});
    entryB=await api(workspace,'/api/notebook/create',{data:{title:'跨页面模拟实验乙',date:'2026-12-23',kind:'research',tags:['模拟数据'],body:'同名对象边界'}});
    const created=await api(workspace,'/api/project-workbench/project/create',{title:'跨页面模拟课题',objective:'验证对象链',plan:'隔离回归',stage:'active',tags:['模拟数据']});
    projectId=created.project.id;
    projectRevision=created.project.revision;
    const staleProjectRevision=projectRevision;

    let linked=await api(workspace,'/api/project-workbench/project/link-entry',{project_id:projectId,revision:projectRevision,entry_id:entryA.id,action:'link'});
    assert.equal(linked.project.id,projectId);
    assert.equal(linked.project.revision,projectRevision+1);
    assert.deepEqual(linked.entries.map(item=>item.entry_id),[entryA.id]);
    projectRevision=linked.project.revision;

    const analysis=await api(workspace,'/api/instrument/export',{
      entry_id:entryA.id,
      entry_revision:entryA.revision,
      assay_id:'il6',
      wavelength:450,
      reference_wavelength:null,
      unit:'OD',
      subtract_blank:false,
      simulated:true,
      filename:'isolated-simulated.csv',
      csv:'sample_id,role,well,od,reference_od,standard_concentration\nBlank,blank,A1,0,,\nS1,sample,A2,0.5,,' ,
      mode:'research',
      experiment:{name:'跨页面模拟实验甲',notes:'本机隔离'}
    });
    analysisId=analysis.id;
    assert.equal(analysis.entry_id,entryA.id);
    const records=await api(workspace,'/api/records');
    const savedRecord=records.find(item=>item.id===analysisId);
    assert.equal(savedRecord.entry_id,entryA.id);
    assert.equal(savedRecord.entry_title,'跨页面模拟实验甲');
    assert.equal(savedRecord.simulated,true);
    const restored=await api(workspace,'/api/restore',{id:analysisId});
    assert.equal(restored.entry_id,entryA.id);
    assert.equal(restored.result.simulated,true);

    const detail=await api(workspace,'/api/project-workbench/project/detail',{id:projectId});
    const individualResponse=await api(workspace,'/api/project-workbench/individual/create',{
      project_id:projectId,
      project_revision:detail.project.revision,
      label:'模拟个体一',species:'模拟物种',group_name:'模拟组',sample_id:'SIM-A-01',metadata:{source:'isolated'}
    });
    individualId=individualResponse.individuals.at(-1)?.id||individualResponse.detail?.individual?.id;
    assert.ok(individualId,'未返回新个体 ID');
    const afterIndividual=individualResponse.project||individualResponse.detail?.project;
    assert.equal(afterIndividual.id,projectId);
    const eventResponse=await api(workspace,'/api/project-workbench/event/create',{
      project_id:projectId,
      project_revision:afterIndividual.revision,
      individual_id:individualId,
      kind:'observation',
      actual_at:'2026-12-23',
      sample_id:'SIM-A-01',
      data:{value:1,unit:'a.u.'}
    });
    eventId=eventResponse.events.at(-1)?.id||eventResponse.detail?.events?.at(-1)?.id;
    assert.ok(eventId,'未返回新事件 ID');

    const latestProject=await api(workspace,'/api/project-workbench/project/detail',{id:projectId});
    const preview=await api(workspace,'/api/project-workbench/review/preview',{
      project_id:projectId,
      project_revision:latestProject.project.revision,
      entry_ids:[entryA.id],
      individual_ids:[individualId],
      event_ids:[eventId]
    });
    assert.equal(preview.preview.project.project_id,projectId);
    assert.deepEqual(preview.preview.experiments.map(item=>item.entry_id),[entryA.id]);
    assert.deepEqual(preview.preview.individuals.map(item=>item.individual_id),[individualId]);
    assert.deepEqual(preview.preview.events.map(item=>item.event_id),[eventId]);
    assert.equal(preview.preview.uploadable,false);
    assert.equal(preview.preview.mode,'offline-local');

    const saved=await api(workspace,'/api/project-workbench/review/save',{
      sources:preview.sources,
      project_id:projectId,
      project_revision:latestProject.project.revision,
      entry_ids:[entryA.id],
      individual_ids:[individualId],
      event_ids:[eventId]
    });
    reviewId=saved.review.id;
    assert.equal(saved.review.project_id,projectId);
    assert.equal(saved.review.entry_id,entryA.id);
    assert.equal(saved.review.preview.project.project_id,projectId);

    await expectStatus(workspace,'/api/project-workbench/project/link-entry',{
      project_id:projectId,revision:staleProjectRevision,entry_id:entryB.id,action:'link'
    },409);
    const unchanged=await api(workspace,'/api/project-workbench/project/detail',{id:projectId});
    assert.deepEqual(unchanged.entries.map(item=>item.entry_id),[entryA.id]);
    await expectStatus(workspace,'/api/project-workbench/review/save',{
      id:reviewId,revision:saved.review.revision,project_id:projectId,project_revision:latestProject.project.revision,
      entry_ids:[entryB.id],individual_ids:[individualId],event_ids:[eventId]
    },409);
  }finally{
    await workspace.close();
  }

  workspace=openWorkspace(filename);
  try{
    const detail=await api(workspace,'/api/project-workbench/project/detail',{id:projectId});
    assert.deepEqual(detail.entries.map(item=>item.entry_id),[entryA.id]);
    assert.equal(detail.individuals.some(item=>item.id===individualId),true);
    assert.equal(detail.events.some(item=>item.id===eventId),true);
    const review=await api(workspace,'/api/project-workbench/review/detail',{id:reviewId});
    assert.equal(review.review.project_id,projectId);
    assert.deepEqual(review.review.selection.entry_ids,[entryA.id]);
    assert.deepEqual((await api(workspace,'/api/restore',{id:analysisId})).entry_id,entryA.id);
  }finally{
    await workspace.close();
    rmSync(root,{recursive:true,force:true});
  }
});
