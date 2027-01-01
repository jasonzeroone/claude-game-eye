import {loadMeasurements} from './measurements.mjs';
import {recentTimings} from '../evidence.mjs';
import {identifier} from '../play/contract.mjs';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';

const round=v=>+v.toFixed(3);
const avg=a=>a.reduce((s,n)=>s+n,0)/a.length;
function trend(values) {
  const n=values.length, window=Math.max(1,Math.floor(n/4));
  const means=Array.from({length:Math.min(4,n)},(_,i)=>avg(values.slice(i*window,i===3?n:(i+1)*window)));
  const delta=means.at(-1)-means[0];
  return {count:n,first:round(values[0]),last:round(values.at(-1)),max:round(values.reduce((a,b)=>Math.max(a,b))),
    delta:round(delta),windows:means.map(round),rising:n>=8&&means.slice(1).every((v,i)=>v>means[i])};
}
export function analyze(input,ctx) {
  const data=input.file?loadMeasurements(ctx,input.file):input;
  const {samples,crash,stopped}=data;
  const expectedSeconds=input.expectedSeconds??data.expectedSeconds??0;
  if(!Array.isArray(samples)||samples.length>100000||!samples.length||!Number.isFinite(expectedSeconds)||expectedSeconds<0)
    throw Error('Expected 1–100000 chronological samples and a nonnegative duration');
  let transitions=0;
  const findings=[],metrics={},issue=(id,title,detail,severity='warning')=>findings.push({id,title,detail,severity});
  for(const [i,row] of samples.entries()){
    if(!Number.isFinite(row.ms)||row.ms<0||i&&row.ms<=samples[i-1].ms)throw Error('Invalid sample time');
    if(i&&row.area&&samples[i-1].area&&row.area!==samples[i-1].area)transitions++;
  }
  for(const key of ['frameMs','heapMB','gpuMs','usedMB','temperatureC','batteryC','batteryPct','gpuPct','powerW','clockMHz','entities','inventory','drawCalls']){
    const values=samples.map(r=>r[key]).filter(v=>v!=null);
    if(values.some(v=>!Number.isFinite(v)||v<0&&key!=='temperatureC'&&key!=='batteryC'||key.endsWith('Pct')&&v>100))
      throw Error('Invalid counter '+key);
    if(values.length)metrics[key]=trend(values);
  }
  const elapsedSeconds=round((samples.at(-1).ms-samples[0].ms)/1000);
  if(stopped||elapsedSeconds<expectedSeconds)issue('unverified.duration','Incomplete duration',elapsedSeconds+' s measured of '+expectedSeconds+' requested.');
  if(crash)issue('crash','Run interrupted',crash==='out-of-memory'?'Memory exhaustion reported. Check retained objects and allocations.':'Inspect the last complete sample and the local crash log.','error');
  for(const key of ['heapMB','usedMB']){
    const m=metrics[key];
    if(m?.rising&&m.delta>Math.max(8,m.first*.15))issue(key==='heapMB'?'memory':'vram','Sustained '+key+' growth',
      'Last quarter rose by '+m.delta+' MiB. Compare the same scene after cleanup and inspect retained allocations.');
  }
  const f=metrics.frameMs;
  if(f?.rising&&f.delta>Math.max(2,f.first*.15))issue('degradation','Frame delivery deteriorated','Mean interval increased '+f.delta+' ms over the run.');
  const t=metrics.temperatureC??metrics.batteryC;
  if(t?.delta>5&&((metrics.clockMHz?.delta??0)<-100||f?.rising))issue('thermal','Check for throttling','Temperature rose while frame cadence or clock speed fell. Verify load and power limits.');
  if(!Object.keys(metrics).length)issue('unverified.metrics','No measured counters','Check that the collector is enabled.');
  const summary={samples:samples.length,elapsedSeconds,transitions,expectedSeconds,
    ...(metrics.batteryPct&&{batteryDrop:round(metrics.batteryPct.first-metrics.batteryPct.last)}),
    ...(metrics.frameMs&&{peakFrameMs:metrics.frameMs.max}),...(metrics.heapMB&&{peakHeapMB:metrics.heapMB.max})};
  const artifacts=[],grants=new Set(),reported=new Set();
  for(const e of data.events??[]){
    if(!identifier(e.id))throw Error('Expected event ID');
    if(e.kind==='reward'){
      if(!identifier(e.grant))throw Error('Expected stable grant ID');
      if(grants.has(e.grant)&&!reported.has(e.id)){
        issue('duplicate.'+e.id,'Repeated reward grant','The same grant ID occurred twice for '+e.id+'. Inspect replay and retry logic.','error');
        reported.add(e.id);
      }
      grants.add(e.grant);
    }
    if(e.kind==='goal'&&Number.isInteger(e.steps)&&e.steps<e.expectedSteps&&!reported.has('goal.'+e.id)){
      issue('shortcut.'+e.id,'Unexpected shortcut',e.id+' reached in '+e.steps+' steps. Check sequence guards.');
      reported.add('goal.'+e.id);
    }
  }
  const visits=new Map(Object.entries(data.coverage?.areas??{}));
  for(const goal of new Set(input.expectedGoals??data.expectedGoals??[])){
    if(typeof goal!=='string'||goal.length>128||!goal.split('.').every(identifier))throw Error('Invalid expected goal');
    if(!data.coverage?.goals?.includes(goal))issue('unverified.goal.'+goal,'Unobserved goal','No transition reached '+goal+'.');
  }
  for(const [key,n] of Object.entries(input.load??data.load??{})){
    if(!['entities','inventory'].includes(key)||!Number.isInteger(n)||n<=0)throw Error('Invalid expected load');
    const missing=samples.filter(row=>!(row.players??[row]).every(p=>Number.isInteger(p[key])&&p[key]>=n));
    if(missing.length)issue('unverified.load.'+key,'Load target unconfirmed',missing.length+' samples lacked at least '+n+' '+key+' for every player.');
  }
  for(const area of input.expectedAreas??data.expectedAreas??[]){
    if(!identifier(area))throw Error('Invalid expected area');
    if(!visits.get(area)){issue('unverified.area.'+area,'Missing area','No visits to '+area);visits.set(area,0)}
  }
  if(data.coverage?.deadEnds>0)issue('deadEnd','Players ran out of actions',data.coverage.deadEnds+' nonterminal stops. Replay the last transitions.','error');
  if(visits.size&&ctx?.out){
    const rows=[...visits].slice(0,200);
    const peak=Math.max(1,...rows.map(([,v])=>v));
    const marks=rows.map(([id,n],i)=>{
      if(!identifier(id)||!Number.isSafeInteger(n)||n<0)throw Error('Invalid area coverage');
      const y=20+24*i;
      return '<text x="8" y="'+y+'">'+id+'</text><rect x="460" y="'+(y-13)+'" width="'+(n?300*n/peak:4)+'" height="15" fill="'+(n?'#63d6bf':'#ff937d')+'"/><text x="775" y="'+y+'">'+n+'</text>';
    });
    const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 870 '+(rows.length*24+8)+'"><rect width="100%" height="100%" fill="#142237"/><g fill="#eef" font-family="monospace" font-size="11">'+marks.join('')+'</g></svg>';
    writeFileSync(join(ctx.out,'coverage.svg'),svg,{flag:'wx'});
    artifacts.push({path:'coverage.svg',label:'Area visits · first 200'});
    summary.areas=visits.size;
  }
  return {summary,metrics,findings,artifacts,coverage:data.coverage,policy:data.policy,recentTimings:recentTimings(samples),
    limitations:['Window trends are leads. Validate a leak with retained allocations and throttling with hardware counters.',
      'GPU telemetry covers the entire selected adapter. Browser heap excludes native and GPU allocations.']};
}
