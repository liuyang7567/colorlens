export const guideCommands = ['repeat','advance','pause','resume'];
export const recordingId = value => typeof value==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
export function videoPosition(value) {
  return value && recordingId(value.id) && Number.isFinite(value.seconds) && value.seconds>=0 && value.seconds<=7200
    ? {id:value.id,seconds:Math.round(value.seconds*10)/10} : null;
}

export function auditProtocol(raw, protocol) {
  if (!Array.isArray(protocol.steps) || !protocol.steps.length) return ['请至少填写一个步骤。'];
  const declared = raw.trimStart().startsWith('{')
    ? protocol.steps.map(step=>step?.number ?? null)
    : raw.split(/\r?\n/).filter(line=>line.trim()).map(line=>Number(line.match(/^\s*(\d+)[.)、]/)?.[1])||null);
  const issues=[], titles=new Map();
  for (const [index, step] of protocol.steps.entries()) {
    const number=index+1;
    if(!step || typeof step!=='object'){issues.push(`第 ${number} 步格式无效。`);continue;}
    if(declared[index]!==null && declared[index]!==number) issues.push(`第 ${number} 行标为第 ${declared[index]} 步，请核对是否跳号、重复或顺序颠倒。`);
    const title=String(step.title||'').trim();
    if(titles.has(title))issues.push(`第 ${number} 步标题与第 ${titles.get(title)} 步相同，请区分。`);
    titles.set(title,number);
    if(!String(step.instruction||'').trim())issues.push(`第 ${number} 步需要操作说明。`);
    if(!String(step.evidence||'').trim())issues.push(`第 ${number} 步缺少可核对的完成条件。`);
    for(const match of String(step.instruction||'').matchAll(/完成第\s*(\d+)\s*步后/g)){
      if(Number(match[1])>=number||Number(match[1])<1)issues.push(`第 ${number} 步引用了尚未完成或不存在的第 ${match[1]} 步。`);
    }
    if(step.timer_seconds!==undefined && (!Number.isInteger(step.timer_seconds)||step.timer_seconds<0||step.timer_seconds>86400))issues.push(`第 ${number} 步的计时应为 0–86400 的整数秒。`);
  }
  return issues;
}

export function stepElapsed(stepStartedAt, accumulated, now=Date.now()) {
  const start=Date.parse(stepStartedAt);
  return (accumulated||0)+(Number.isFinite(start)?Math.max(0,now-start):0);
}

export function nearlyBlack(rgba) {
  let dark=0;
  const pixels=rgba.length/4;
  for(let i=0;i<rgba.length;i+=4){
    const light=(rgba[i]*54+rgba[i+1]*183+rgba[i+2]*19)/256;
    if(light<26)dark++;
  }
  return pixels>0&&dark/pixels>=0.94;
}
