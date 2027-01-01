#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {execFileSync} from 'node:child_process';
import {readJSON} from './context.mjs';
import {redact,workspaceContext} from './context.mjs';
import {analyze} from './divergence.mjs';

function history(ctx,{start,end,trace}) {
  if(![start,end].every(ref=>typeof ref==='string'&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(ref))||
     !/^[\w./ -]+\.jsonl?$/.test(trace)||trace.startsWith('/')||trace.split('/').some(s=>!s||s.startsWith('.')))
    throw Error('Use full local commit IDs and a relative trace file');
  ctx.resolveFile(trace);
  const git=(...args)=>execFileSync('git',['--no-replace-objects','--no-pager','-c','core.fsmonitor=false',...args],{
    cwd:ctx.root,timeout:15000,stdio:['ignore','pipe','pipe'],windowsHide:true,encoding:'utf8',
    env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0',GIT_ALLOW_PROTOCOL:''},maxBuffer:4*1024*1024}).trim();
  if(git('rev-parse','--show-prefix')!=='')throw Error('Choose the repository root');
  const path=git('rev-list','--first-parent','-n','101',end).split('\n');
  const index=path.indexOf(start);
  if(index<1||index>100)throw Error('Start must be a first-parent ancestor within 100 revisions');
  const read=rev=>{
    const text=git('cat-file','blob',rev+':'+trace);
    return trace.endsWith('.jsonl')?text.split(/\r?\n/).map(s=>JSON.parse(s)):JSON.parse(text);
  };
  const before=read(start);
  let previous=start;
  for(const revision of path.slice(0,index).reverse()){
    let after;
    try{after=read(revision)}catch{return {unverified:revision,previous,reason:'Missing trace'};}
    const result=analyze({before,after},ctx);
    if(result.findings.length){
      const range=git('diff','--no-ext-diff','--no-textconv','--name-only','--no-renames',previous,revision,'--');
      const candidates=range.split('\n').filter(p=>/\.(?:cs|cpp|h|mjs|js|ts|gd|unity|umap|uasset|prefab)$/i.test(p)).slice(0,100);
      return {previous,...(result.findings[0].id==='first'?{firstBad:revision}:{unverified:revision}),
        candidates,...result.summary,changes:result.changes};
    }
    previous=revision;
  }
  return {firstBad:null,checked:index};
}

try{
  const string={type:'string'};
  const {positionals:[command],values:v}=parseArgs({allowPositionals:true,options:{
    root:string,trace:string,start:string,end:string,config:string,'allow-play':{type:'boolean'}
  }});
  const ctx=workspaceContext(v.root??'.');
  if(!['history','trial'].includes(command))throw Error('Choose history or trial');
  const result=command==='history'?history(ctx,v):
    await (await import('./trials.mjs')).trial(readJSON(ctx.resolveFile(v.config)),ctx,v['allow-play']);
  console.log(JSON.stringify(redact(result),null,2));
  if(result.unverified)process.exitCode=1;
}catch(error){console.error(error.status!==undefined?'Unable to read the selected local history':redact(error.message));process.exitCode=2}
