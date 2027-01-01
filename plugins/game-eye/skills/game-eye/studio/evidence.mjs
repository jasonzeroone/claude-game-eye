import {statSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {readJSON,redact} from './context.mjs';

export function textFile(ctx,name,max=2e6) {
  const file=ctx.resolveFile(name);
  if(statSync(file).size>max)throw Error('Split the input into smaller files');
  return readFileSync(file,'utf8').replace(/^\uFEFF/,'');
}
export function series(ctx,source) {
  const rows=typeof source==='string' ? source.endsWith('.jsonl')
    ? textFile(ctx,source,64*1024*1024).trim().split(/\r?\n/).map(line=>JSON.parse(line))
    : readJSON(ctx.resolveFile(source)) : source;
  if(!Array.isArray(rows)||!rows.length||rows.length>100000||
    rows.some((v,i)=>!v||typeof v!=='object'||Array.isArray(v)||v.ms!=null&&(!Number.isFinite(v.ms)||v.ms<0||v.ms<rows[i-1]?.ms)))
    throw Error('Expected 1–100000 chronological observations');
  return rows;
}
export function artifact(ctx,path,label,data){
  if(!/^[a-z0-9-]+\.json$/.test(path))throw Error('Use a fixed output name');
  writeFileSync(join(ctx.out,path),JSON.stringify(redact(data),null,2)+'\n',{flag:'wx'});
  return {path,label};
}
export const issue=(id,title,detail,severity='warning')=>({id,title,detail,severity});
export const rounded=n=>Math.round(n*1000)/1000;

export function recentTimings(samples=[]){
  return samples.slice(-300).filter(f=>Number.isFinite(f.frameMs)&&f.frameMs>0)
    .map(({frameMs,cpuMs,gpuMs})=>({frameMs,cpuMs,gpuMs}));
}
