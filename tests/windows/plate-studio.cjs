'use strict';
// Isolated Flow preview UI regression. No personal records, OS dialogs or external services.
const {start,root,exe,sleep}=require('./window.cjs');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const parent=path.resolve(root,'..','evidence','p4-plate');
fs.mkdirSync(parent,{recursive:true});
const out=fs.mkdtempSync(path.join(parent,'run-'));
console.log(out);
const profile=path.join(out,'profile');
const report={dev:process.env.CL_FLOW_DEV==='1',exe,tests:[],layouts:[],external:[],errors:[],ok:false};
const step=s=>{console.log(s);report.tests.push(s)};
async function run(){
  let plateId,entryId,first,app;
  try{
    for(let pass=0;pass<2;pass++){
      app=await start(out,profile,{demo:true});
      const {p}=app;
      await app.ctx.setOffline(true);
      const cdp=await app.ctx.newCDPSession(p);
      const size=(width,height)=>cdp.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      const wait=fn=>p.waitForFunction(fn,undefined,{timeout:11500});
      const snap=async name=>{await sleep(350);await p.screenshot({path:path.join(out,name+'.png'),scale:'css',timeout:22000})};
      if(!pass)await wait(()=>document.querySelector('#studio-home[data-ready] #st-continue'));
      else await wait(()=>document.querySelector('#notebook-editor:not([hidden]) [data-links=plates]'));
      assert.equal(await p.evaluate(()=>window.desktopLab.demo),true);
      assert.match(await p.title(),/模拟体验/);
      await size(1440,900);
      if(!pass){
        await snap('home');
        await p.locator('#studio-home .st-quick').getByRole('button',{name:'排板与复核'}).click();
      }else{
        assert.equal(await p.getAttribute('#flow-select','data-entry-id'),entryId);
        await p.click('[data-links=plates]');
        await p.click('[data-object-id="'+plateId+'"]');
      }
      await wait(()=>document.querySelectorAll('#plate-well-grid .plate-well').length===32);
      const context=await p.evaluate(()=>window.ColorLensPlateReview.context());
      if(pass===1){
        assert.equal(context.entryId,entryId);assert.equal(context.reviewId,plateId);
        assert.equal(await p.getAttribute('[data-well=A1]','data-status'),'rejected');
        assert.equal(await p.inputValue('#plate-review-candidate-rows [data-plate-field=raw_value] >> nth=0'),'0.75');
        assert.equal(await p.textContent('#plate-history-count'),'2');
        step('重启回读同一实验与排板，修订和历史保留');
        // A manual edit that crosses the 96-well boundary must stay with the same plate.
        await p.click('[data-position=H12]');
        const added=p.locator('#plate-review-candidate-rows [data-plate-field=well]').last();
        assert.equal(await added.inputValue(),'H12');
        await added.fill('P24');
        await wait(()=>document.getElementById('plate-well-grid').dataset.capacity==='384');
        assert.equal(await p.locator('#plate-well-grid [data-position]').count(),384);
        assert.equal(await p.textContent('#plate-well-current'),'P24');
        assert.equal(await p.textContent('#plate-count-missing'),'1');
        for(const [width,height] of [[2560,1318],[2048,1054],[1440,900],[1280,760],[1024,680]]){
          await size(width,height);
          const target=p.locator('[data-well=P24]');
          await target.scrollIntoViewIfNeeded();
          await target.click();
          await sleep(210);
          const geometry=await p.evaluate(()=>{
            const grid=document.querySelector('#plate-well-grid'), last=grid.querySelector('[data-well=P24]');
            const r=last.getBoundingClientRect();
            return {width:innerWidth,scale:grid.dataset.capacity,visible:last.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),
              overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,innerOverflow:grid.scrollWidth-grid.clientWidth};
          });
          report.largePlate??=[];report.largePlate.push(geometry);
          assert(geometry.visible);assert.equal(geometry.overflow,0);
          if(width>=1440)assert.equal(geometry.innerOverflow,0,'384-well plate should fit larger screens');
          await snap('large-plate-'+width);
        }
        const marker=p.locator('#plate-review-candidate-rows [data-plate-field=sample_id]').last();
        await marker.fill('S-01');
        assert.match(await p.textContent('#plate-well-hint'),/S-01.*未关联/);
        assert(await p.isDisabled('#plate-open-sample'));
        assert.equal(await p.textContent('#plate-unbind-sample'),'清除原表标记');
        await p.click('#plate-unbind-sample');
        assert.equal(await marker.inputValue(),'');
        assert.equal(await p.textContent('#plate-well-current'),'P24');
        await p.click('#plate-review-new');
        await p.waitForSelector('#note-action-dialog[open]');
        await p.click('#note-action-cancel');
        await wait(()=>!document.querySelector('#note-action-dialog[open]')&&window.ColorLensPlateReview.context().dirty);
        assert.equal(await added.inputValue(),'P24');
        assert.equal(await p.getAttribute('#flow-status','data-phase'),'pending');
        assert.equal((await p.evaluate(()=>window.ColorLensPlateReview.context())).reviewId,plateId);
        await p.click('#plate-review-refresh');
        await p.click('#note-action-confirm');
        await wait(()=>!window.ColorLensPlateReview.context().dirty&&document.getElementById('plate-well-grid').dataset.capacity==='96');
        assert.equal(await p.textContent('#plate-history-count'),'2');
        assert.equal(await p.locator('[data-well=P24]').count(),0);
        assert.equal(await p.getAttribute('[data-well=A1]','data-status'),'rejected');
        step('384 孔盘末格可达，缺读数标记，取消新建保留草稿，确认刷新仅恢复已存版本');
      }else{
        entryId=context.entryId;plateId=context.reviewId;assert(plateId&&entryId);
        first=await p.textContent('#plate-count-reviewed');
        assert.equal(first,'22 / 32');
        assert.equal(await p.locator('#plate-well-grid .plate-vacant').count(),64);
        assert.equal(await p.locator('#plate-well-grid .plate-well:enabled').count(),32);
        assert.equal(await p.textContent('#plate-count-missing'),'0');
        step('32 个示例孔、64 个空孔与整板进度一致');
        for(const [width,height] of [[2560,1318],[2048,1054],[1440,900],[1280,760],[1024,680]]){
          await size(width,height);
          for(const theme of ['light','dark']){
            if((await p.getAttribute('html','data-workbench-theme'))!==theme)await p.click('#flow-theme');
            await p.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
            await snap('plate-'+width+'-'+theme);
            const layout=await p.evaluate(()=>{
              const box=n=>document.querySelector(n).getBoundingClientRect();
              const a=box('[data-well=A1]'),b=box('[data-well=A2]'),c=box('[data-well=B1]');
              const tray=document.getElementById('plate-well-grid');
              const headers=[...document.querySelectorAll('#plate-review-page .plate-review-card>.panel-header')].map(n=>getComputedStyle(n));
              const last=tray.querySelector('button:last-child').getBoundingClientRect();
              const cover=document.elementFromPoint(last.x+last.width/2,last.y+last.height/2);
              const visible=node=>{
                const r=node.getBoundingClientRect();
                return r.width>0&&r.height>0&&r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth&&
                  node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
              };
              // Native clicks avoid Playwright scrolling the target into view before the check.
              const inspect=well=>{
                const cell=tray.querySelector('[data-well="'+well+'"]');
                cell.click();
                const current=document.getElementById('plate-well-current');
                const buttons=[...document.querySelectorAll('.plate-decisions button')];
                const readings=['raw_value','parsed_value'].every(key=>{
                  const label=document.getElementById('plate-display-'+key);
                  const input=document.querySelector('#plate-review-candidate-rows [aria-current=true] [data-plate-field="'+key+'"]');
                  return visible(label)&&label.textContent===input.value;
                });
                return {well,ok:scrollY===0&&visible(cell)&&cell.getAttribute('aria-pressed')==='true'&&
                  current.textContent===well&&visible(current)&&readings&&buttons.length===3&&buttons.every(b=>!b.disabled&&visible(b))};
              };
              const inspections=[inspect('A1'),inspect('A2')];
              tray.querySelector('[data-well=A1]').click();
              const progress=document.getElementById('plate-reviewed-inline');
              return {width:innerWidth,height:innerHeight,theme:document.documentElement.dataset.workbenchTheme,
                inspections,inlineProgress:visible(progress)?progress.textContent:'',
                overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
                overscroll:tray.scrollWidth-tray.clientWidth,lastBottom:last.bottom,lastVisible:tray.contains(cover),headers:headers.map(h=>[parseFloat(h.paddingInlineStart),parseFloat(h.marginBottom)]),pitch:[b.x-a.x,c.y-a.y],wellSize:[a.width,a.height],
                beyond:[...document.querySelectorAll('#plate-review-page .plate-review-card,#plate-review-page .plate-probe,#plate-review-page .plate-decisions button')].filter(n=>n.getBoundingClientRect().right>innerWidth+1).map(n=>n.className)};
            });
            report.layouts.push(layout);
            assert.equal(layout.overflow,0);assert.equal(layout.overscroll,0);assert.deepEqual(layout.beyond,[]);
            assert(layout.headers.length>=3&&layout.headers.every(([pad,margin])=>pad>=14&&!margin),'card title inset');
            assert(layout.lastVisible,'last row must not be hidden at '+width+'x'+height);
            for(const check of layout.inspections)assert(check.ok,check.well+' readings and decisions must fit at '+width+'x'+height+' '+theme);
            if(width===1280)assert.equal(layout.inlineProgress,'已复核 '+first);
            assert(Math.abs(layout.pitch[0]-layout.pitch[1])<1);
            assert(Math.abs(layout.wellSize[0]-layout.wellSize[1])<1);
          }
        }
        step('5 种窗口宽度 × 浅暗，96 孔间距一致，无横向溢出，A1、A2 读数与判定均在首屏');
        await size(1440,900);
        await p.click('#flow-theme');
        await p.click('[data-well=A1]');
        const pending=p.locator('#plate-well-grid [data-status=pending]:enabled');
        const next=await pending.first().getAttribute('data-well');
        await p.click('#plate-next');
        assert.equal(await p.textContent('#plate-well-current'),next);
        assert.equal(await p.textContent('#plate-count-reviewed'),first);
        assert.equal((await p.evaluate(()=>window.ColorLensPlateReview.context())).dirty,false);
        await p.click('[data-well=A1]');
        await p.keyboard.press('ArrowRight');await p.keyboard.press('Enter');
        assert.equal(await p.textContent('#plate-well-current'),'A2');
        await p.selectOption('#plate-well-filter','pending');
        assert.equal(await p.textContent('#plate-count-reviewed'),first);
        assert.equal(await p.locator('#plate-well-grid .plate-well:enabled').count(),10);
        await p.selectOption('#plate-well-filter','');
        await p.click('[data-well=A1]');
        await p.click('#plate-locate');
        const raw=p.locator('#plate-review-candidate-rows [data-plate-field=raw_value]').first();
        assert(await raw.evaluate(el=>el===document.activeElement));
        await raw.fill('0.75');
        assert.equal(await p.getAttribute('[data-well=A1]','data-status'),'pending');
        assert.equal(await p.textContent('#plate-display-raw_value'),'0.75');
        assert.equal(await p.textContent('#plate-count-reviewed'),'21 / 32');
        await p.click('[data-decision=rejected]');
        assert.equal(await p.getAttribute('[data-well=A1]','data-status'),'rejected');
        assert.equal(await p.textContent('#plate-count-reviewed'),first);
        assert.equal(await p.getAttribute('#flow-status','data-phase'),'pending');
        await p.click('#plate-review-jump');
        assert(await p.locator('#plate-review-reason').evaluate(n=>n===document.activeElement));
        await p.fill('#plate-review-reason','模拟读数更正');
        await p.click('#plate-review-save');
        await wait(()=>document.getElementById('plate-history-count').textContent==='2'&&!window.ColorLensPlateReview.context().dirty);
        step('键盘移孔与筛选、改数撤销确认、复核决定和保存修订');
      }
      report.external.push(...app.external);
      report.errors.push(...app.errors,...app.network.filter(([code])=>code>=400));
      assert(await app.close());app=null;
    }
    assert.deepEqual(report.external,[]);assert.deepEqual(report.errors,[]);report.ok=true;
  }catch(err){
    report.failure=String(err.stack);
    if(app){console.log('pageErrors',app.errors.slice(0,4));await app.p.screenshot({path:path.join(out,'failed.png'),timeout:12000}).catch(()=>{});}
    throw err;
  }finally{
    fs.writeFileSync(path.join(out,'plate-studio.json'),JSON.stringify(report,null,2));
    if(app){
      // Only the disposable failed fixture may still be dirty.
      if(app.cmd.exitCode===null)app.cmd.kill();
      await sleep(350);
    }
  }
}
run().catch(err=>{console.error(err);process.exitCode=1;});
