const {start,sleep,exe,root}=require('./window.cjs');
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {zipSync,strToU8}=require(path.join(root,'engine/node_modules/fflate'));
const out=fs.mkdtempSync(path.join(__dirname,'flow-values-'));console.log(out);
const profile=path.join(out,'profile');
const log={mode:'offline synthetic',steps:[],ok:false};
function step(s){log.steps.push(s);console.log(s)}
function makeTable(){
 const data={},xml=(key,text)=>{data[key]=strToU8(text)};
 const sheets=[
   ['公式拦截',[['sample_id','role','od'],['X','sample','FORMULA']]],
   ['OD 读数',[['sample_id','role','well','od'],['Blank','blank','A1','0'],['SIM-1','sample','A2','0.45'],['SIM-1','sample','A3','0.47']]],
   ['ELISA',['sample_id,role,od,standard_concentration,dilution'.split(','),['SIM-2','sample','0.67','','1']]],
   ['qPCR',[['sample_id','group','delta_ct'],['SIM-3','组甲','0'],['SIM-4','组乙','2']]]
 ];
 xml('xl/workbook.xml','<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'+sheets.map(([name],i)=>'<sheet name="'+name+'" r:id="s'+i+'"/>').join('')+'</sheets></workbook>');
 xml('xl/_rels/workbook.xml.rels','<Relationships>'+sheets.map((_,i)=>'<Relationship Id="s'+i+'" Target="worksheets/sheet'+i+'.xml"/>').join('')+'</Relationships>');
 for(const [i,[,rows]] of sheets.entries()){
  xml('xl/worksheets/sheet'+i+'.xml','<worksheet><sheetData>'+rows.map((r,y)=>'<row>'+r.map((v,x)=>'<c r="'+String.fromCharCode(65+x)+(y+1)+'" '+(v==='FORMULA'? 't="n"><f>2+2</f><v>4</v>': 't="inlineStr"><is><t>'+v+'</t></is>')+'</c>').join('')+'</row>').join('')+'</sheetData></worksheet>');
 }
 return {name:'虚构数据.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(zipSync(data))};
}
async function run(){
 const app=await start(out,profile),p=app.p;
 const click=s=>p.locator(s).first().click(),shot=async file=>{await sleep(200);await p.screenshot({path:path.join(out,file+'.png'),scale:'css'})};
 if(process.env.CL_FLOW_DEV!=='1')log.asar=crypto.createHash('sha256').update(fs.readFileSync(path.join(path.dirname(exe),'resources/app.asar'))).digest('hex');
 try{
  await app.ctx.setOffline(true);await p.setViewportSize({width:1440,height:900});await click('#nav-instrument');
  await p.waitForSelector('#instrument-csv');
  const choose=async(id,sheet)=>{
    await p.setInputFiles('#'+id+'-file',makeTable());
    await p.waitForFunction(()=>document.getElementById('value-status')?.textContent.includes('公式'));
    assert(await p.isDisabled('#value-apply'));
    await p.selectOption('#value-sheet',String(sheet));
    await p.waitForFunction(()=>document.querySelector('#value-apply:enabled'));
    assert.equal(await p.isChecked('#value-simulated'),true);
  };
  await p.fill('#instrument-csv','原输入');await choose('instrument',1);await p.keyboard.press('Escape');
  assert.equal(await p.inputValue('#instrument-csv'),'原输入');step('Formula blocked; cancel preserves prior text');
  await choose('instrument',1);await shot('OD-preview');await click('#value-apply');
  assert.match(await p.inputValue('#instrument-csv'),/Blank,blank,A1,0/);
  assert(await p.isChecked('#instrument-simulated'));
  await click('#instrument-analyze');await p.waitForFunction(()=>state.instrumentResult?.simulated===true);
  step('OD preview and actual local computation, simulation flag preserved');
  await p.selectOption('#elisa-mode','curve');await p.waitForSelector('#elisa-csv');
  await choose('elisa',2);await click('#value-apply');
  assert.match(await p.inputValue('#elisa-csv'),/SIM-2,sample,0.67,,1/);step('ELISA sheet to ELISA input');
  await p.selectOption('#assay-select','qpcr');
  if(await p.locator('#note-action-confirm').isVisible())await click('#note-action-confirm');
  await p.waitForSelector('#qpcr-entrymode');await p.selectOption('#qpcr-entrymode','batch');await choose('qpcr',3);await click('#value-apply');
  assert.match(await p.inputValue('#qpcr-csv'),/SIM-3,组甲,0/);step('qPCR sheet to qPCR input');
  const tsv={name:'simulation.tsv',mimeType:'text/tab-separated-values',buffer:Buffer.from('sample_id\tgroup\tdelta_ct\nSIM-5\tG\t3')};
  await p.setInputFiles('#qpcr-file',tsv);await click('#value-apply');
  assert.match(await p.inputValue('#qpcr-csv'),/SIM-5\tG\t3/);
  step('TSV imports with the correct delimiter');
  assert.deepEqual(app.errors,[]);assert.deepEqual(app.external,[]);assert.deepEqual(app.network.filter(([s])=>s>=400),[]);log.ok=true;
 }catch(error){log.failure=String(error);await app.info();await shot('failure');console.error(error);process.exitCode=1}
 finally{log.errors=app.errors;log.external=app.external;log.closed=await app.close();if(!log.closed){log.ok=false;process.exitCode=1}fs.writeFileSync(path.join(out,'values.json'),JSON.stringify(log,null,2))}
}
run().catch(e=>{console.error(e);process.exitCode=1});
