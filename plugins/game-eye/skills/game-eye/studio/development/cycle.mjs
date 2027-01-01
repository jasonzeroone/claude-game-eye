import {basename,join,dirname,posix} from 'node:path';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,copyFileSync,constants,rmSync,realpathSync} from 'node:fs';
import {workspaceContext,readJSON,digest} from '../context.mjs';
import {manifest} from '../readiness.mjs';
import {identifier} from '../play/contract.mjs';
import {preview} from '../repair.mjs';
import {exercise,analyze} from './reliability.mjs';
import {browserGame} from './browser.mjs';
import {preflight} from './preflight.mjs';
import {routeOf} from './route.mjs';
import {textFile} from '../evidence.mjs';

function numericPatches(ctx,targets,routes){
 const candidates=[];
 for(const {file,symbol,path,id} of targets){
  if(!identifier(id)||typeof symbol!=='string'||!/^[A-Za-z_]\w{0,63}$/.test(symbol)||!/\.(?:m?js|html?)$/i.test(file))throw Error('Use a named assignment in a disposable browser build');
  const code=textFile(ctx,file);
  const re=new RegExp('\\b'+symbol+'\\s*=\\s*(-?\\d+(?:\\.\\d+)?|true|false)(?=\\s*[,;}])','g');
  const matches=[...code.matchAll(re)];
  const expectation=routes.flatMap(r=>r.steps).filter(s=>s.id===id).flatMap(s=>s.expect).find(e=>e.path===path);
  if(matches.length!==1||!expectation)throw Error('Map the failed action to a unique constant assignment and expected field');
  const [find,old]=matches[0],value=expectation.value;
  const options=typeof value==='boolean'?[value]:typeof value==='number'?[value,value+(expectation.op==='lte'?-1:1)]:[];
  for(const option of new Set(options)){
    if(String(option)===old)continue;
    const replace=find.slice(0,-old.length)+String(option);
    candidates.push({file,find,replace});
  }
 }
 return candidates;
}
function outcome(evidence){
 if(evidence.runs.some(r=>r.outcome==='unverified'||r.failure&&r.failure.code!=='assertion'))return 'unverified';
 const results=new Map();
 for(const r of evidence.runs){
  if(results.has(r.route)&&results.get(r.route)!==r.outcome)return 'unverified';
  results.set(r.route,r.outcome);
 }
 return [...results.values()].every(v=>v==='passed')?'passed':'failed';
}

export async function cycle(ctx,config,{allowPlay=false,build,chromium,signal}={}){
 if(!allowPlay)throw Error('Use --allow-play on a reviewed disposable test package');
 const {folder,entry,mechanics,targets=[],patches=[],faults=[],repeat=2}=config;
 const source=workspaceContext(ctx.directory(folder));
 let routes=config.routes.map(r=>routeOf(typeof r==='string'?readJSON(ctx.resolveFile(r)):r));
 const initial=manifest(ctx,folder);
 if(initial.bytes>256e6||initial.entries.length>5000||targets.length>6||faults.length>12)throw Error('Choose a smaller test package');
 preflight(source.resolveFile(entry));
 const dir=mkdtempSync(join(ctx.directory('.eye/cycles',true),'cycle-'));
 const rel='.eye/cycles/'+basename(dir);
 const save=(name,value)=>{writeFileSync(join(dir,name),JSON.stringify(value,null,2),{flag:'wx',mode:0o600});return rel+'/'+name};
 const scratch=join(dir,'scratch');
 const proposed=[...patches,...numericPatches(source,targets,routes)];
 if(proposed.length>12)throw Error('Choose at most 12 candidates');
 for(const p of [...proposed,...faults])preview(p,source);
 async function run(name,patch,mutation,reduce=false){
   if(signal?.aborted)throw Error('Interrupted');
   mkdirSync(scratch);
   let game;
   try{
    for(const [path] of initial.entries){
     const file=join(scratch,path);
     mkdirSync(dirname(file),{recursive:true});
     copyFileSync(source.resolveFile(path),file,constants.COPYFILE_EXCL);
    }
    if(manifest(workspaceContext(dir),'scratch').build!==initial.build)throw Error('Build changed while staging');
    const work=workspaceContext(scratch);
    for(const p of [patch,mutation].filter(Boolean)){
     preview(p,work);
     writeFileSync(work.resolveFile(p.file),textFile(work,p.file).replace(p.find,()=>p.replace));
    }
    if(build)await build(work);
    const packed=manifest(workspaceContext(dir),'scratch');
    game=await browserGame(work,{entry},{allowPlay,chromium});
    const result=await exercise(game,{routes,repeat,reduce,kind:'browser',build:packed.build,signal});
    save(name+'.json',result);
    return result;
   }finally{
    try{await game?.close()}finally{
     if(realpathSync(scratch)!==join(realpathSync(dir),'scratch'))throw Error('Unexpected trial path');
     rmSync(scratch,{recursive:true,maxRetries:4});
    }
   }
 }
 const baseline=await run('before',null,null,true);
 const grade=(data,faults=[])=>analyze({...data,mechanics,faults},{...ctx,out:mkdtempSync(join(dir,'review-'))});
 const before=grade(baseline).summary;
 const regressions=baseline.regressions.map((r,i)=>save('regression-'+i+'.json',r));
 const distinct=new Map([...routes,...baseline.regressions].map(route=>[JSON.stringify(route),route]));
 routes=[...distinct.values()];
 const candidates=[];
 async function probes(clean,patch,index){
   const checks=[];
   if(outcome(clean)!=='passed')return checks;
   const inject=[...faults];
   if(patch)inject.push(null); // Withdraw the fix in a fresh copy, even for a deletion.
   for(const [i,f] of inject.entries()){
    let mutant='unverified';
    try{mutant=outcome(await run('variant-'+index+'-fault-'+i,f?patch:null,f))}catch{if(signal?.aborted)throw Error('Stopped')}
    checks.push({id:'fault-'+i,baseline:'passed',mutant});
   }
   return checks;
 }
 const tested=await probes(baseline,null,0);
 if(outcome(baseline)==='failed'&&regressions.length){
  for(const [i,patch] of proposed.entries()){
   const id=i+1;
   try{
    const fresh=await run('candidate-'+id,patch);
    const checks=await probes(fresh,patch,id);
    const review=grade(fresh,checks);
    const acceptable=review.findings.length===0&&outcome(fresh)==='passed'&&review.summary.killed>0;
    let start=0,a=patch.find.length,b=patch.replace.length;
    while(start<a&&start<b&&patch.find[start]===patch.replace[start])start++;
    while(a>start&&b>start&&patch.find[a-1]===patch.replace[b-1]){a--;b--}
    candidates.push({id,after:review.summary,acceptable,problems:review.findings.length,changedChars:Math.max(a,b)-start});
   }catch(err){
    if(signal?.aborted)throw err;
    candidates.push({id,acceptable:false,problems:Infinity,reason:'Build or verification did not complete'});
   }
  }
 }
 candidates.sort((a,b)=>Number(b.acceptable)-Number(a.acceptable)||a.problems-b.problems||a.changedChars-b.changedChars||a.id-b.id);
 const best=candidates.find(c=>c.acceptable);
 const result={folder:rel,before:tested.length?grade(baseline,tested).summary:before,candidates,best,regressions,regression:regressions[0],
  faults:tested,original:initial.build};
 if(best){
   const patch=proposed[best.id-1];
   if(manifest(ctx,folder).build!==initial.build)throw Error('Original changed during verification');
   const change={file:posix.join(folder,patch.file),find:patch.find,replace:patch.replace};
   result.approval=preview(change,ctx).approval;
   result.proposal=save('proposal.json',change);
 }
 result.decision=best?'human review required':candidates.length?'no verified fix':'no reproducible repair target';
 save('review.json',result);
 return result;
}
