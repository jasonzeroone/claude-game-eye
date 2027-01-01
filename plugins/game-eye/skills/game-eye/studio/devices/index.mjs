import { readJSON } from '../context.mjs';
import { identifier, integer } from '../play/contract.mjs';

const platforms = ['android','ios','ipadOS','linux','windows','macos','chromium'];
const round = value=>Math.round(value*100)/100;
const number = (v,min,max)=>Number.isFinite(v) && v>=min && v<=max;

function measure(row,findings) {
  const {label,platform,kind,targetHz=60,frameMs=[],checks=[],frameSource='import',
    width,height,batteryPct,batteryC,simulation}=row;
  if (!identifier(label) || !platforms.includes(platform) || !['physical','simulated'].includes(kind) ||
      (platform==='chromium' && kind!=='simulated') || !number(targetHz,15,1000) ||
      !['import','gfxinfo','raf'].includes(frameSource) ||
      !Array.isArray(frameMs) || frameMs.length>1000000 || !frameMs.every(ms=>number(ms,0.001,3600000)) ||
      (batteryPct!==undefined && !number(batteryPct,0,100)) ||
      (batteryC!==undefined && !number(batteryC,-50,150)) ||
      ((width!==undefined || height!==undefined) && !(integer(width,1,65536) && integer(height,1,65536))) ||
      !Array.isArray(checks) || checks.length>100 || new Set(checks.map(c=>c?.id)).size!==checks.length ||
      checks.some(c=>!identifier(c?.id) || ![true,false,null].includes(c.passed)))
    throw Error('Invalid device measurement');
  const device={label,platform,kind,targetHz,frameSource,width,height,batteryPct,batteryC,
    samples:frameMs.length,checks:checks.map(({id,passed})=>({id,passed}))};
  if (simulation!==undefined) {
    const {cpu,ticks,stepMs}=simulation;
    if (kind!=='simulated' || !integer(cpu,1,20) || !integer(ticks,0,3600) || !number(stepMs,1,100))
      throw Error('Invalid device simulation');
    device.simulation={cpu,ticks,stepMs};
  }
  if (frameMs.length) {
    const sorted=frameMs.toSorted((a,b)=>a-b);
    const p95=sorted[Math.ceil(sorted.length*0.95)-1],budget=1000/targetHz;
    const missed=sorted.filter(ms=>ms>budget+0.25).length;
    Object.assign(device,{p95Ms:round(p95),maxMs:round(sorted.at(-1)),budgetMs:round(budget),
      overBudgetPct:round(100*missed/sorted.length)});
    if (p95>budget+0.25) findings.push({id:'frames.'+label,title:'Frame budget exceeded',severity:'warning',
      detail:label+' · p95 '+device.p95Ms+' ms vs '+device.budgetMs+' ms at '+targetHz+' Hz.'});
  } else findings.push({id:'unmeasured.'+label,title:'No frame measurements',severity:'info',
    detail:label+' has no timing samples. Import measured frames for a performance comparison.'});
  for (const {id,passed} of checks) {
    if (passed===false) findings.push({id:'input.'+label+'.'+id,title:'Input check failed',severity:'error',
      detail:label+' did not reach the state expected after '+id+'.'});
    if (passed===null) findings.push({id:'unverified.'+label+'.'+id,title:'Input unverified',severity:'warning',
      detail:label+' could not verify the expected state after '+id+'.'});
  }
  return device;
}

// Studio plans import telemetry only. A separate, explicit command collects it.
export async function analyze(input,context) {
  const {results}=input.file===undefined ? input : readJSON(context.resolveFile(input.file));
  if (!Array.isArray(results) || results.length<1 || results.length>256 || results.some(row=>!row || typeof row!=='object'))
    throw Error('Invalid device results');
  if (new Set(results.map(row=>row.label)).size!==results.length) throw Error('Duplicate device label');
  const findings=[];
  const devices=results.map(row=>measure(row,findings));
  const simulated=devices.filter(row=>row.kind==='simulated').length;
  const verified=[];
  for(const row of devices) {
    const prior=context?.baseline?.devices?.find(p=>p.label===row.label);
    if(!prior || !['platform','kind','frameSource','targetHz','width','height','simulation']
      .every(k=>JSON.stringify(row[k])===JSON.stringify(prior[k])))continue;
    if(row.samples && row.samples>=prior.samples)verified.push('frames.'+row.label,'unmeasured.'+row.label);
    for(const check of row.checks)if(check.passed===true){
      verified.push('input.'+row.label+'.'+check.id,'unverified.'+row.label+'.'+check.id);
    }
  }
  return {summary:{devices:devices.length,physical:devices.length-simulated,simulated,
    measured:devices.filter(row=>row.samples>0).length},findings,devices,verified,limitations:[
      'Physical device labels are supplied by the operator. Timings depend on the capture method and sample window.',
      'Browser simulation cannot establish native device performance or physical display refresh rate.',
    ]};
}
