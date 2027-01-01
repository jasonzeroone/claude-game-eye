#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {join} from 'node:path';
import {writeFileSync} from 'node:fs';
import {readJSON,workspaceContext,redact} from './context.mjs';
import {inspect,reports,available} from './inspect.mjs';
import {render} from './dashboard.mjs';
import {apply,preview,rollback} from './repair.mjs';

const usage='Game Eye Studio 5.9 · Node 22+\n'+
  'node studio/run.mjs <command> [--root <local project>]\n'+
  '  inspect [--plan game-eye.json] [--baseline run-xxxxxx] [--allow-play]\n'+
  '  desktop [--run run-xxxxxx] [--pdf]\n'+
  '  history\n'+
  '  preview --patch edit.json\n'+
  '  apply --patch edit.json --approve <reviewed ID> [--plan game-eye.json] [--allow-play]\n'+
  '  rollback --backup recovery-xxxxxx --approve <restore ID>\n'+
  'Separate commands in studio/: sight/run.mjs, app/run.mjs, live/run.mjs, labs/run.mjs, endurance/run.mjs, isolate.mjs, portable.mjs, lessons.mjs\n'+
  'Checks: '+available.join(', ');

function emit(value){console.log(JSON.stringify(value,null,2))}
async function main() {
  const string={type:'string'},bool={type:'boolean'};
  const {values:v,positionals}=parseArgs({allowPositionals:true,options:{
    help:bool,root:string,plan:string,baseline:string,'allow-play':bool,run:string,pdf:bool,
    patch:string,approve:string,backup:string
  }});
  if(v.help){console.log(usage);return}
  const [command]=positionals;
  if(positionals.length!==1)throw Error(usage);
  const ctx=workspaceContext(v.root??process.cwd());
  const json=key=>readJSON(ctx.resolveFile(key));
  if(command==='history')return emit(reports(ctx).map(r=>({name:r.name,...r.history[0]})));
  if(command==='desktop'){
    const selected=reports(ctx).find(r=>!v.run||r.id===v.run);
    if(!selected)throw Error('Run an inspection first');
    const {openReport}=await import('./desktop.mjs');
    return emit(await openReport(ctx,selected,!!v.pdf));
  }
  if(command==='preview')return emit(preview(json(v.patch),ctx));
  if(command==='rollback')return emit(rollback(v.backup,v.approve,ctx));
  if(!['inspect','apply'].includes(command))throw Error(usage);
  const plan=json(v.plan??'game-eye.json');
  const run=baseline=>inspect(ctx.root,plan,{baseline,allowPlay:v['allow-play'],render});
  let repair,baseline=v.baseline;
  if(command==='apply'){
    const patch=json(v.patch);
    if(preview(patch,ctx).approval!==v.approve)throw Error('Review preview and supply its exact approval ID');
    const before=await run();
    if(Object.values(before.results).some(x=>x.error))throw Error('Incomplete baseline '+before.id+'. No edit made.');
    baseline=before.id;
    repair=apply(patch,v.approve,ctx);
    console.error(JSON.stringify({repair}));
  }
  const r=await run(baseline);
  if(repair){
    const cleared=r.findings.filter(f=>f.status==='resolved').map(f=>f.key);
    const outcome=!r.gate.pass||r.history[0].new?'failed':
      cleared.length&&!r.findings.some(f=>f.status==='unverified')?'verified':'inconclusive';
    writeFileSync(join(ctx.directory('.eye/repairs/'+repair.backup),'verification.json'),
      JSON.stringify({before:r.baseline,after:r.id,outcome,cleared}),{flag:'wx'});
    repair.outcome=outcome;
  }
  const folder=join(ctx.root,'.eye','studio',r.id);
  emit({folder,dashboard:join(folder,'index.html'),name:r.name,baseline:r.baseline,...r.history[0],
    unverified:r.findings.filter(f=>f.status==='unverified').length,repair,
    failedChecks:r.gate.checks.filter(c=>!c.pass).map(c=>c.label)});
  if(!r.gate.pass)process.exitCode=1;
}
main().catch(e=>{console.error(redact(e.message));process.exitCode=2});
