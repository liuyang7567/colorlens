// Input compatibility belongs here. The archived payload and the pinned V2.5.0 engines stay intact.
import {check} from './common.mjs';
import {parseCsv as parseTable,analyzeInstrument as computeOD} from './instrument.mjs';

const odColumns=['sample_id','role','od'];
function decode(raw,required,delimiter){
  const header=typeof raw==='string'?raw.split(/\r?\n/,1)[0]:'';
  const tab=(header.match(/\t/g)||[]).length>(header.match(/,/g)||[]).length;
  const separator=delimiter??(tab?'\t':',');
  const records=parseTable(raw,[],separator);
  const names=Object.keys(records[0]), keys=names.map(key=>key.trim());
  check(required.every(k=>keys.includes(k))&&new Set(keys).size===keys.length,
    'CSV 至少需要 '+required.join('、')+' 列，列名不能重复。');
  const trimmed=keys.some((key,i)=>key!==names[i]);
  const rows=trimmed?records.map(row=>Object.fromEntries(keys.map((key,i)=>[key,row[names[i]]]))):records;
  return {rows,keys,trimmed,separator};
}
export function parseCsv(raw,required=odColumns,delimiter){
  return decode(raw,required,delimiter).rows;
}
function encode({keys,rows}){
  const escape=value=>/[,"\n\r]/.test(value)?'"'+value.replaceAll('"','""')+'"':value;
  return [keys,...rows.map(row=>keys.map(k=>row[k]))].map(cells=>cells.map(escape).join(',')).join('\n');
}
function prepareReadings(raw){
  const table=decode(raw,odColumns);
  const wells=new Set();
  for(const row of table.rows){
    const well=(row.well||'').trim().slice(0,30).toUpperCase();
    check(!well||!wells.has(well),'孔位重复，请分开不同板次导入。');
    if(well)wells.add(well);
  }
  return table.separator===','&&!table.trimmed?raw:encode(table);
}
export function analyzeInstrument(payload,assays){
  return computeOD({...payload,csv:prepareReadings(payload.csv)},assays);
}
export function prepareElisa(payload){
  check(typeof payload.csv==='string'&&payload.csv.length<=200000,'ELISA 数据需在 200000 字符以内。');
  return {...payload,csv:prepareReadings(payload.csv)};
}
export function prepareQpcr(payload){
  const input={...payload};
  for(const key of ['csv','reference_genes_csv','standards_csv']){
    if(!input[key]||typeof input[key]!=='string')continue;
    if(key==='reference_genes_csv'&&input.input_type!=='multi_ct')continue;
    if(key==='standards_csv'&&input.method!=='standard')continue;
    const table=decode(input[key],[]);
    if(table.trimmed)input[key]=encode(table);
  }
  return input;
}
