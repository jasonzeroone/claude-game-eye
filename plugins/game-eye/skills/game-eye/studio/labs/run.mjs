#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {basename,join} from 'node:path';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {workspaceContext,redact} from '../context.mjs';
import {collect} from './network.mjs';
import {analyze} from './index.mjs';

try {
  const s={type:'string'};
  const {values:v,positionals}=parseArgs({allowPositionals:true,options:{
    root:s,'allow-local':{type:'boolean'},stages:s,rounds:s,'latency-ms':s,port:s,session:s,
    'min-players':s,'max-p95-ms':s
  }});
  if(positionals.length!==1||positionals[0]!=='multiplayer')throw Error('Use multiplayer --allow-local');
  const ctx=workspaceContext(v.root??'.');
  const value=text=>text===undefined?undefined:Number(text);
  const data=await collect({allowLocal:v['allow-local'],stages:v.stages?.split(',').map(Number),rounds:value(v.rounds),
    port:value(v.port),session:v.session,latencyMs:value(v['latency-ms'])});
  const out=mkdtempSync(join(ctx.directory('.eye/labs',true),'match-'));
  const file='.eye/labs/'+basename(out)+'/measurements.json';
  writeFileSync(join(out,'measurements.json'),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
  const report=analyze({multiplayer:file,minPlayers:value(v['min-players']),maxP95Ms:value(v['max-p95-ms'])},ctx);
  console.log(JSON.stringify({file,...report.summary,findings:report.findings},null,2));
  if(report.findings.length)process.exitCode=1;
}catch(error){
  console.error(redact(error.message));
  process.exitCode=2;
}
