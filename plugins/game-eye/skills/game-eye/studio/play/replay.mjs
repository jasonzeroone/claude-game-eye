import { identifier, integer, ruleOf, testState, snapshotKey } from './contract.mjs';
import { readJSON } from '../context.mjs';

export function checkRule(stage,rule) {
  if (rule.when && !testState(stage.state,rule.when)) return null;
  return testState(stage.state,rule);
}

function route(frames,index) {
  if (!Array.isArray(frames) || !integer(index,0,frames.length-1)) throw Error('Invalid replay frame');
  const chain=[];
  for (let i=index; ; ) {
    const step=frames[i];
    if (!identifier(step?.action) || !/^[0-9a-f]{64}$/.test(step.key))
      throw Error('Invalid replay frame');
    if (step.action!=='restore') chain.push(step);
    if (step.action==='reset') break;
    if (!integer(step.parent,0,i-1) || chain.length>100000) throw Error('Invalid replay parent frame');
    i=step.parent;
  }
  chain.reverse();
  return {inputs:chain.slice(1).map(step=>step.action),expected:chain.map(step=>step.key)};
}

export function readCase(file,until) {
  return parseCase(readJSON(file),until);
}

function parseCase(data,until) {
  const {version,kind,area,seed,inputs,rule,frames}=data;
  if (version===1 && kind==='timeline' && integer(seed,0,0xffffffff))
    return {kind,seed,...route(frames,until ?? frames?.length-1)};
  if (version!==1 || !['softlock','rule'].includes(kind) || !identifier(area) ||
      !integer(seed,0,0xffffffff) || !Array.isArray(inputs) || inputs.length>100000 || !inputs.every(identifier))
    throw Error('Invalid playtest recording');
  return {kind,area,seed,inputs,rule:kind==='rule' ? ruleOf(rule) : undefined};
}

// A replay can only use the same exposed action, in the same test game.
// A different endpoint or an unavailable check cannot prove a fix.
async function attempt(game,spec,deadline,record=false) {
  let stage=await game.reset(spec.seed), frame, steps=0;
  if (record) frame=await game.mark(stage,'reset');
  if (spec.expected && snapshotKey(stage)!==spec.expected[0]) return {steps,pass:false};
  for (const id of spec.inputs) {
    if (Date.now()>=deadline || stage.terminal || !stage.actions?.some(a=>a.id===id)) return {steps,pass:null};
    stage=await game.act(id);
    steps++;
    if (record) frame=await game.mark(stage,id,frame);
    if (spec.expected && snapshotKey(stage)!==spec.expected[steps]) return {steps,pass:false};
  }
  if (spec.expected) return {steps,pass:true};
  if (stage.area!==spec.area) return {steps,pass:null};
  const pass=spec.kind==='rule' ? checkRule(stage,spec.rule) : !!(stage.terminal || stage.actions?.length);
  return {steps,pass};
}

export async function replay(game,spec,seconds) {
  const {steps,pass}=await attempt(game,spec,Date.now()+seconds*1000,true);
  const outcome=pass===null?'unverified':spec.expected?(pass?'matched':'diverged'):(pass?'resolved':'reproduced');
  const findings=pass===true ? [] : [{
    id:spec.kind+'.'+(spec.rule?.id ?? spec.area ?? 'branch'),title:'Regression '+outcome,
    detail:'Reached '+steps+' of '+spec.inputs.length+' inputs for '+(spec.area ?? 'recorded route')+'.',
    severity:pass===null?'warning':'error',
  }];
  return {summary:{seed:spec.seed,steps,outcome},findings};
}

export async function minimize(game,spec,deadline) {
  const result={version:1,...spec,originalSteps:spec.inputs.length,confirmed:false};
  if (Date.now()>=deadline || (await attempt(game,result,deadline)).pass!==false) return result;
  result.confirmed=true;
  let trials=0;
  for (let size=Math.ceil(result.inputs.length/2); size>=1; size=Math.floor(size/2)) {
    for (let index=0;index+size<=result.inputs.length;) {
      if (++trials>32 || Date.now()>=deadline) return result;
      const inputs=result.inputs.toSpliced(index,size);
      const {pass}=await attempt(game,{...result,inputs},deadline);
      if (pass===false) result.inputs=inputs;
      else index+=size;
    }
  }
  return result;
}


// A graph with a different route to the same room cannot by itself prove a fix.
// Require the previous case to succeed on the same endpoint and predicate.
export async function verifyPrevious(game,previous,options,deadline) {
  const verified=[];
  if (!Array.isArray(previous)) return verified;
  for (const row of previous.slice(0,100)) {
    if (Date.now()>=deadline) break;
    if (!row?.confirmed || row.seed!==options.seed || !['rule','softlock'].includes(row.kind)) continue;
    let spec;
    try { spec=parseCase(row); } catch {continue;}
    if (spec.kind==='rule' && !options.rules.some(rule=>JSON.stringify(rule)===JSON.stringify(spec.rule))) continue;
    if ((await attempt(game,spec,deadline)).pass===true)
      verified.push(spec.kind+'.'+(spec.rule?.id ?? spec.area));
  }
  return verified;
}
