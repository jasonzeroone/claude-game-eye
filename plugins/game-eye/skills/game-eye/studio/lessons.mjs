#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {basename,join} from 'node:path';
import {writeFileSync,existsSync,readdirSync,mkdtempSync} from 'node:fs';
import {reports,available} from './inspect.mjs';
import {workspaceContext,readJSON,redact} from './context.mjs';

const guidance={
  assets:'Scan the final package for missing references, debug hooks and private files.',
  play:'Keep regression routes and the exact seed. Check reset and checkpoint equivalence.',
  analysis:'Capture equivalent scenes and hardware counters before comparing changes.',
  world:'Test return routes as well as inbound traversal.',
  devices:'Check focus, input response and timing at each target resolution.',
  endurance:'Compare warm-up and steady state separately on the same workload.',
  quality:'Record matched render settings, workload and frame samples.',
  labs:'Replay interruptions and check state after reconnect and restart.',
  design:'Give each design requirement an observable and a stable ID.'
};
function validate(data){
  if(data.version!==1||!Array.isArray(data.modules)||!data.modules.every(x=>available.includes(x)))throw Error('Invalid lesson pack');
  return {version:1,modules:[...new Set(data.modules)].sort()};
}
const recommendations=data=>data.modules.map(module=>({module,advice:guidance[module]??'Recheck '+module+' on a fixed workload after each change.'}));
function summaries(ctx,project){
  const all=reports(ctx);
  const name=project??all[0]?.name;
  const rows=all.filter(r=>r.name===name).reverse();
  const counts=new Map();
  for(const r of rows)for(const f of r.findings){
    const issue=counts.get(f.key)??{key:f.key,module:f.module,observations:0,resolutions:0,recurrences:0};
    if(f.status==='resolved')issue.resolutions++;
    else if(f.status!=='unverified'){
      issue.observations++;
      if(issue.last==='resolved')issue.recurrences++;
    }
    issue.last=f.status;issue.lastRun=r.id;
    counts.set(f.key,issue);
  }
  const issues=[...counts.values()].sort((a,b)=>b.observations-a.observations);
  const shared=new Set();
  if(existsSync(join(ctx.root,'.eye/lessons'))){
    for(const dir of readdirSync(ctx.directory('.eye/lessons')).filter(x=>/^import-[a-z0-9]{6}$/i.test(x))){
      const pack=validate(readJSON(ctx.resolveFile('.eye/lessons/'+dir+'/pack.json')));
      pack.modules.forEach(m=>shared.add(m));
    }
  }
  const repairs=[];
  if(existsSync(join(ctx.root,'.eye/repairs'))){
    for(const dir of readdirSync(ctx.directory('.eye/repairs')).filter(x=>/^recovery-[a-z0-9]{6}$/i.test(x))){
      const dirName='.eye/repairs/'+dir;
      if(!existsSync(join(ctx.root,dirName,'verification.json')))continue;
      const record=readJSON(ctx.resolveFile(dirName+'/verification.json'));
      if(rows.some(r=>r.id===record.after))repairs.push({...record,backup:dir,
        rolledBack:existsSync(join(ctx.root,dirName,'restored.json'))});
    }
  }
  return {name,history:rows.map(r=>r.history[0]),standards:rows.findLast(r=>r.results.project?.standards)?.results.project.standards,
    issues,repairs,imported:recommendations({modules:[...shared]})};
}
try{
  const string={type:'string'};
  const {values:v,positionals:[command]}=parseArgs({allowPositionals:true,options:{root:string,project:string,file:string,'allow-sharing':{type:'boolean'}}});
  const ctx=workspaceContext(v.root??'.');
  if(command==='review')console.log(JSON.stringify(redact(summaries(ctx,v.project)),null,2));
  else{
    if(!['import','export'].includes(command)||!v['allow-sharing'])throw Error('Review the transfer and supply --allow-sharing after approval');
    const pack=validate(command==='import'?readJSON(ctx.resolveFile(v.file)):
      {version:1,modules:summaries(ctx,v.project).issues.filter(x=>x.observations>=2).map(x=>x.module)});
    const dir=mkdtempSync(join(ctx.directory('.eye/lessons',true),command+'-'));
    writeFileSync(join(dir,'pack.json'),JSON.stringify({...pack,lessons:recommendations(pack)},null,2),{flag:'wx'});
    console.log(JSON.stringify({file:'.eye/lessons/'+basename(dir)+'/pack.json',modules:pack.modules}));
  }
}catch(e){console.error(redact(e.message));process.exitCode=2}
