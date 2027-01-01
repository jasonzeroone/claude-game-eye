import {readJSON} from '../context.mjs';
import {artifact,issue,rounded} from '../evidence.mjs';
import {identifier,integer} from '../play/contract.mjs';
import {analyze as compareTiming} from '../devices/index.mjs';

const number=(n,a,b)=>Number.isFinite(n)&&n>=a&&n<=b;
const unique=rows=>rows.every(r=>identifier(r.id))&&new Set(rows.map(r=>r.id)).size===rows.length;
const thresholds={targetHz:[15,1000],maxBatteryC:[-50,150],maxDrainPctHour:[0,6000],
  maxChangedPct:[0,100],channelTolerance:[0,255],minMinutes:[0,1440]};
const operations=['touch','rotate','resume','screen','controller','endurance','offline','reconnect','interruption','lowMemory'];

function validate(input){
  if(Object.keys(input).some(k=>!['files','requirePhysical',...Object.keys(thresholds)].includes(k)))
    throw Error('Unexpected mobile report option');
  for(const [k,range] of Object.entries(thresholds))if(input[k]!==undefined&&!number(input[k],...range))
    throw Error('Invalid mobile threshold');
  if(input.requirePhysical!==undefined&&typeof input.requirePhysical!=='boolean'||
      !Array.isArray(input.files)||!integer(input.files.length,1,32))
    throw Error('Expected 1–32 local device evidence files');
}
function read(row){
  const {build,label,scenario,kind,platform,checks,planned,screens,samples,frameMs,frameSource='import'}=row;
  if(row.schema!==1||![build,label,scenario].every(identifier)||!['android','ios'].includes(platform)||
    !['physical','simulated'].includes(kind)||!Array.isArray(checks)||!integer(planned,1,200)||
    !integer(checks.length,1,planned)||!unique(checks)||checks.some(c=>!operations.includes(c.op)||
      ![true,false,null].includes(c.passed)||!['touch','multi-touch','session','observed','mapped','app-hook'].includes(c.source))||
    !Array.isArray(samples)||samples.length>1200||!Array.isArray(frameMs)||frameMs.length>100000||
    !['engine','gfxinfo','import'].includes(frameSource)||!Array.isArray(screens)||screens.length>200||!unique(screens))
    throw Error('Invalid mobile evidence');
  for(const [i,r] of samples.entries()){
    if(!identifier(r.id)||!number(r.ms,0,86400000)||i&&r.ms<=samples[i-1].ms||
       r.batteryPct!==undefined&&!number(r.batteryPct,0,100)||r.batteryC!==undefined&&!number(r.batteryC,-50,150)||
       r.charging!==undefined&&typeof r.charging!=='boolean')throw Error('Invalid mobile endurance sample');
  }
  for(const s of screens){
    if(!integer(s.width,1,4096)||!integer(s.height,1,4096)||typeof s.grid!=='string'||
      !/^[a-z0-9+/]{4096}$/i.test(s.grid)||!checks.some(c=>c.id===s.id&&c.op==='screen'))
      throw Error('Invalid device checkpoint');
  }
  return {build,label,scenario,kind,platform,planned,checks:checks.map(({id,op,source,passed})=>({id,op,source,passed})),
    samples,screens,frameMs,frameSource};
}

function changed(first,other,tolerance){
  const a=Buffer.from(first.grid,'base64'),b=Buffer.from(other.grid,'base64');
  let different=0;
  for(let pos=0;pos<a.length;pos+=3){
    if(Math.max(...[0,1,2].map(i=>Math.abs(a[pos+i]-b[pos+i])))>tolerance)different++;
  }
  return rounded(100*different/1024);
}

function endurance(row,options,device,warn){
  const s=row.samples,temperatures=s.flatMap(r=>r.batteryC??[]);
  const duration=s.length>1?s.at(-1).ms-s[0].ms:0;
  device.sampleMinutes=rounded(duration/60000);
  if(duration<(options.minMinutes??0)*60000)warn('unverified.duration','Endurance window too short');
  if(temperatures.length){
    device.peakBatteryC=Math.max(...temperatures);
    if(device.peakBatteryC>options.maxBatteryC)warn('thermal','Battery temperature exceeded '+options.maxBatteryC+' °C','error');
  }
  if(options.maxBatteryC!=null&&(temperatures.length<2||temperatures.length!==s.length))
    warn('unverified.thermal','Missing battery temperature readings');
  if(duration>=60000&&s.every(r=>r.charging===false&&r.batteryPct!==undefined)&&s.at(-1).batteryPct<=s[0].batteryPct){
    const drain=(s[0].batteryPct-s.at(-1).batteryPct)*3600000/duration;
    device.drainPctHour=rounded(drain);
    if(drain>options.maxDrainPctHour)warn('drain','Battery drain exceeded '+options.maxDrainPctHour+' points/hour','error');
  }else if(options.maxDrainPctHour!=null)
    warn('unverified.drain','Need one minute of uncharged measurements with valid levels');
}

// Studio imports only device.json. It has no path to the session driver or ADB.
export async function analyze(input,ctx){
  validate(input);
  const rows=input.files.map(f=>read(readJSON(ctx.resolveFile(f))));
  const timings=await compareTiming({results:rows.map(row=>({
    label:row.label,platform:row.platform,kind:row.kind,frameMs:row.frameMs,targetHz:input.targetHz??60,
    frameSource:row.frameSource==='gfxinfo'?'gfxinfo':'import',checks:row.checks.filter(c=>c.passed!==null)
  }))});
  const {findings,devices}=timings;
  const comparisons=[],bases=new Map();
  let skipped=0;
  for(const [i,row] of rows.entries()){
    const {label,build,scenario,kind,planned,checks,frameSource}=row;
    const device=devices[i];
    Object.assign(device,{build,scenario,checks,frameSource,planned});
    const warn=(key,title,severity='warning')=>findings.push(issue(key+'.'+label,title,label+' · '+scenario,severity));
    if(input.requirePhysical&&kind!=='physical')warn('physical','Physical device capture required','error');
    skipped+=planned-checks.length;
    if(planned!==checks.length)warn('unverified.skipped','Route stopped before all actions were tested');
    for(const c of checks.filter(c=>c.passed===null))warn('unverified.'+c.op+'.'+c.id,'No fresh '+c.op+' outcome marker');
    endurance(row,input,device,warn);
    const key=JSON.stringify([build,scenario,kind]);
    const prior=bases.get(key);
    if(!prior){bases.set(key,{row,device});continue;}
    const comparable=frameSource===prior.row.frameSource&&device.samples>0&&prior.device.samples>0;
    const pair={reference:prior.row.label,label};
    if(comparable)pair.p95DeltaMs=rounded(device.p95Ms-prior.device.p95Ms);
    else warn('unverified.frames','A frame source or sample window is unavailable for a matched comparison');
    for(const s of prior.row.screens){
      const target=row.screens.find(other=>other.id===s.id);
      if(!target){warn('unverified.screen.'+s.id,'Missing screen checkpoint '+s.id);continue;}
      const delta=changed(s,target,input.channelTolerance??16);
      comparisons.push({...pair,checkpoint:s.id,changedPct:delta,
        from:[s.width,s.height],to:[target.width,target.height]});
      if(delta>input.maxChangedPct)warn('render.'+s.id,s.id+' changed in '+delta+'% of screen regions','error');
    }
    if(!prior.row.screens.length)comparisons.push(pair);
  }
  if(input.maxChangedPct!=null&&!comparisons.some(p=>p.checkpoint))
    findings.push(issue('unverified.render','No matching rendering checkpoints','Use the same build, scenario, device kind and checkpoint IDs.'));
  const summary={...timings.summary,skipped,comparisons:comparisons.length,
    checks:rows.reduce((n,r)=>n+r.checks.length,0)};
  const artifacts=[artifact(ctx,'mobile-comparison.json','Mobile device comparisons',{devices,comparisons})];
  return {summary,findings,devices,comparisons,artifacts,verified:[],limitations:[
    'The operator identifies physical devices. App hooks exercise test-build paths. Mapped controller events do not verify attached hardware.',
    'Screen comparisons sample 32 × 32 normalized regions. Different aspect ratios may change composition.',
    'Battery readings measure charge levels and battery temperature. Frame sources and sample windows affect comparability.'
  ]};
}
