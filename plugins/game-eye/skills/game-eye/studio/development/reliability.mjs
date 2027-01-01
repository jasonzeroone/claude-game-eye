import {execute,routeOf,minimize} from './route.mjs';
import {identifier,integer} from '../play/contract.mjs';
import {readJSON,digest} from '../context.mjs';
import {issue,artifact} from '../evidence.mjs';

const types=['physical','browser','engine','simulation'];
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export async function exercise(adapter,{routes,repeat=2,kind,build,reduce=true,timeout,signal}){
 if(!Array.isArray(routes)||!routes.length||routes.length>100||!integer(repeat,1,20)||!types.includes(kind)||!hash(build))
   throw Error('Use a known build, source, bounded routes and repeat count');
 const runs=[],regressions=[],traces=[],unique=new Set();
 let total=0;
 for(const source of routes){
  const route=routeOf(source);
  const identity=digest(JSON.stringify(route));
  if(unique.has(identity))throw Error('Duplicate scenario. Use repeat for independent attempts.');
  unique.add(identity);
  if((total+=route.steps.length*(repeat+2))>50000)throw Error('Choose fewer input steps');
  let failed=false,attempts=repeat;
  for(let i=0;i<attempts;i++){
   const {events,...run}=await execute(adapter,route,{timeout,signal});
   if(!i||run.outcome!=='passed'&&!failed)traces.push({name:run.name,attempt:i+1,events});
   runs.push({...run,kind,build,attempt:i+1});
   if(run.outcome!=='passed'){
    attempts=repeat+2;
    if(reduce&&!failed&&run.failure?.code==='assertion'){
      const r=await minimize(adapter,route,{timeout,signal});
      if(r.reproduced)regressions.push(r.route);
    }
    failed=true;
   }
   if(signal?.aborted)break;
  }
  if(signal?.aborted)break;
 }
 return {runs,regressions,traces,build,expected:routes.map(r=>digest(JSON.stringify(routeOf(r))))};
}

export function analyze(input,ctx){
 const data=input.file?readJSON(ctx.resolveFile(input.file)):input;
 const {runs,faults=[],expected:claimed=[],build}=data;
 const required=input.expected??[];
 if(![claimed,required].every(a=>Array.isArray(a)&&a.length<=10000&&a.every(hash)))throw Error('Expected route digests');
 const expected=new Set([...claimed,...required]);
 const mechanics=input.mechanics??data.mechanics;
 if(!Array.isArray(runs)||!runs.length||runs.length>10000||!Array.isArray(mechanics)||!mechanics.length||!mechanics.every(identifier)||
    !Array.isArray(faults)||!hash(build))throw Error('Provide run evidence, a build digest and named mechanics');
 const findings=[],groups=new Map(),sources=new Set(),covered=new Set(),details=[];
 let unstable=0,failed=0,survived=0,killed=0;
 for(const r of runs){
  if(!types.includes(r.kind)||!identifier(r.name)||!hash(r.route)||!['passed','failed','unverified'].includes(r.outcome)||
   !integer(r.attempt,1,10000)||!Array.isArray(r.covered)||!r.covered.every(identifier)||!Number.isSafeInteger(r.checks)||r.checks<0)throw Error('Invalid run');
  if(r.build!==build||input.build&&input.build!==build)throw Error('Stale or mismatched build evidence');
  sources.add(r.kind);
  const key=r.kind+'-'+r.route;
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(r);
 }
 for(const [key,rows] of groups){
   const name=rows[0].name;
   if(new Set(rows.map(r=>r.attempt)).size!==rows.length)throw Error('Duplicate attempt for '+name);
   const statuses=new Set(rows.map(r=>r.outcome));
   const id=key.slice(0,24);
   if(statuses.size>1){unstable++;findings.push(issue('unstable.'+id,'Inconsistent replay',name+' produced '+[...statuses].join(', '),'error'))}
   if(statuses.has('failed')){failed++;findings.push(issue('failed.'+id,'Check failed',name,'error'))}
   if(statuses.has('unverified')||rows.some(r=>!r.checks&&r.outcome==='passed'))findings.push(issue('incomplete.'+id,'Replay needs evidence',name,'error'));
   const stable=rows.length>=2&&statuses.size===1&&statuses.has('passed')&&rows.every(r=>r.checks>0);
   const hits=stable?rows[0].covered.filter(h=>rows.every(r=>r.covered.includes(h))):[];
   hits.forEach(h=>covered.add(h));
   details.push({name,source:rows[0].kind,runs:rows.length,stable,mechanics:hits});
   if(rows.length<2)findings.push(issue('unverified.repeat.'+id,'Unrepeated scenario',name));
 }
 for(const route of expected)if(!runs.some(r=>r.route===route))findings.push(issue('absent.'+route,'Missing scenario','Run cancelled or interrupted','error'));
 for(const f of faults){
   if(!identifier(f.id))throw Error('Expected fault ID');
   if(f.baseline!=='passed'||!['failed','passed'].includes(f.mutant))findings.push(issue('fault.'+f.id,'Fault test inconclusive','Inspect '+f.id+' and the clean baseline.','error'));
   else if(f.mutant==='passed'){survived++;findings.push(issue('survived.'+f.id,'Undetected fault',f.id+' passed after fault injection. Add an independent check.','error'))}
   else killed++;
 }
 const missing=[...new Set(mechanics)].filter(id=>!covered.has(id));
 if(missing.length)findings.push(issue('coverage','Untested mechanics',missing.slice(0,20).join(', '),'error'));
 const total=new Set(mechanics).size;
 const confidence=findings.length?'limited':!faults.length||sources.has('simulation')?'partial':'repeated and fault-tested';
 return {kind:'test evidence',sources:[...sources],summary:{build,runs:runs.length,scenarios:groups.size,unstable,failed,survived,killed,
   missing:missing.length,coveragePct:+(100*(total-missing.length)/total).toFixed(2),confidence},
   findings,artifacts:[artifact(ctx,'coverage.json','Coverage by source',{missing,details,faults})],
   limitations:['Coverage counts declared mechanics with passing checks. Sources are adapter declarations. This is not executable line coverage or a statistical likelihood.']};
}
