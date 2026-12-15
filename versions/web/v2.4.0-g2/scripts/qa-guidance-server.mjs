import {createServer} from 'node:http';
import {readFileSync,existsSync} from 'node:fs';
import {Readable} from 'node:stream';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {localDatabase} from './local-db.mjs';
import {hashPassword} from '../src/auth.mjs';
import {uid,now} from '../src/common.mjs';
import {create} from '../src/notebook.mjs';
import {reportSections} from '../src/ai-photo.mjs';

const root=path.resolve(import.meta.dirname,'..'),port=Number(process.env.COLORLENS_QA_GUIDANCE_PORT || 49147),origin='http://127.0.0.1:'+port,calls=[],aiCalls=[];
const preview=process.argv.includes('--preview');
const packageRoot=preview?null:process.env.COLORLENS_QA_PACKAGE;
const pageAssets=path.resolve(packageRoot || root,'dist/pages');
// Exercise the self-contained, shipped Worker without needing a developer install.
const workerFile=preview?path.join(pageAssets,'_worker.js'):path.resolve(packageRoot||root,'src/worker.mjs');
const {default:qaWorker}=await import(pathToFileURL(workerFile).href);
let mode='normal';
const env={DB:localDatabase(),AUTH_PEPPER:'v06-browser-only-fixture-pepper-123456789',BOOTSTRAP_KEY:'local-fixture',DEEPSEEK_API_KEY:'local-synthetic-mock',GUIDANCE_FETCH:async(url,options)=>{
  const payload=JSON.parse(options.body),images=payload.messages[1].content.slice(1),input=JSON.parse(payload.messages[1].content[0].text);calls.push({input,imageIncluded:images.every(image=>image.image_url.url.startsWith('data:image/jpeg;base64,')),imageCount:images.length});
  if(mode==='slow')await new Promise(resolve=>setTimeout(resolve,2500));
  const clear=mode==='mismatch';
  return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({visibility:clear?'clear':'unclear',observation:'SIMULATED · 人工图案验证，不能据此判断真实操作是否完成。',visible_evidence:[clear?'SIMULATED · 第 2 张有编号 B':'SIMULATED · 当前人工图案'],uncertainties:clear?[]:['SIMULATED · 未见完整操作过程'],suspected_deviations:[clear?'第 2 张显示 B，当前参考步骤要求 A（模拟回复）。':'疑似标记不清，请人工核对（模拟回复）。'],questions:['请核对当前步骤与原始观察。'],readings:[{label:'SIMULATED 显示',value_text:'25',unit:'°C'}],complete:true,next_step:99})}}]}));
}};
env.AI_FETCH=async(url,options)=>{
  if(url!=='https://api.deepseek.com/chat/completions')throw new Error('Unexpected mock provider URL');
  const context=JSON.parse(options.body).messages[1].content;
  aiCalls.push({context});
  const item={summary:'SIMULATED · 仅验证 AI 入口、授权和独立草稿保存。',evidence:['SIMULATED · 独立测试记录'],issues:[],hypotheses:[],next_steps:['人工核对模拟资料'],report_draft:'',missing_info:[]};
  if(typeof context==='string'&&JSON.parse(context).task==='实验报告草稿')item.report_sections=Object.fromEntries(reportSections.map(key=>[key,'SIMULATED · 本地契约测试，无真实报告内容。']));
  return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(item)}}],usage:{prompt_tokens:12,completion_tokens:8,total_tokens:20}}));
};
if(preview){
  delete env.DEEPSEEK_API_KEY;
  delete env.GUIDANCE_FETCH;
  delete env.AI_FETCH;
  env.AUTH_PEPPER=uid()+uid();
  env.BOOTSTRAP_KEY=uid();
}
const emails=preview?['demo@example.test']:['capture-a@example.test','capture-b@example.test'];
for(const [index,email] of emails.entries()){
  const user={id:uid()};await env.DB.prepare('INSERT INTO users(id,username,password,role,created_at,display_name,email,email_verified_at) VALUES(?,?,?,?,?,?,?,?)').bind(user.id,uid(),await hashPassword(preview?'ColorLens-G2-Demo!':'ColorLens-Test-2026!',env.AUTH_PEPPER),preview||index?'member':'admin',now(),preview?'本地模拟 · 不持久保存':'同名模拟用户',email,now()).run();
  await create(env,user,{title:preview?'SIMULATED · 五管显色演示':'SIMULATED · V0.6 browser '+index,body:'SIMULATED · 未经确认不得写入原始实验正文。',tags:['模拟数据']});
}
const types={'.html':'text/html;charset=utf-8','.js':'application/javascript;charset=utf-8','.css':'text/css;charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.wasm':'application/wasm'};
env.ASSETS={async fetch(request){
  let relative=new URL(request.url).pathname;
  if(relative==='/')relative='/index.html';
  if(['/report','/share','/download','/offline'].includes(relative))relative+='.html';
  const filename=path.resolve(pageAssets,'.'+relative);
  if(!filename.startsWith(pageAssets+path.sep)||relative.includes('_worker')||!existsSync(filename))return new Response('Not found',{status:404});
  return new Response(readFileSync(filename),{headers:{'Content-Type':types[path.extname(filename)]||'application/octet-stream'}});
}};
const server=createServer(async(incoming,outgoing)=>{
  try{
    outgoing.setHeader('Cache-Control','no-store');
    if(incoming.headers.host!==new URL(origin).host||incoming.socket.remoteAddress!=='127.0.0.1'){outgoing.writeHead(421);outgoing.end();return;}
    if(preview&&incoming.url.startsWith('/__qa/')){outgoing.writeHead(404);outgoing.end();return;}
    if(incoming.url==='/__qa/state'){outgoing.setHeader('Content-Type','application/json');outgoing.end(JSON.stringify({calls,aiCalls,mode}));return;}
    if(incoming.url==='/__qa/reset'){calls.length=0;aiCalls.length=0;mode='normal';outgoing.end('{}');return;}
    if(incoming.url==='/__qa/slow'){mode='slow';outgoing.end('{}');return;}
    if(incoming.url==='/__qa/mismatch'){mode='mismatch';outgoing.end('{}');return;}
    const chunks=[];for await(const chunk of incoming)chunks.push(chunk);const request=new Request(origin+incoming.url,{method:incoming.method,headers:incoming.headers,...['GET','HEAD'].includes(incoming.method)?{}:{body:Buffer.concat(chunks)}});const response=await qaWorker.fetch(request,env);outgoing.writeHead(response.status,Object.fromEntries(response.headers));if(response.body)Readable.fromWeb(response.body).pipe(outgoing);else outgoing.end();
  }catch{outgoing.writeHead(500);outgoing.end('isolated QA failure');}
});
server.listen(port,'127.0.0.1',()=>console.log(preview?
  `ColorLens G2 ${origin}/#analysis | SIMULATED, memory only, AI off | demo@example.test / ColorLens-G2-Demo!`:
  'V0.6 synthetic guidance QA '+origin+'; no real AI provider or private data.'));
process.on('SIGTERM',()=>server.close(()=>{env.DB.close();process.exit(0);}));
