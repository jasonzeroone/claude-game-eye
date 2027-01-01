import {testState,ruleOf,identifier,integer} from '../play/contract.mjs';
import {digest,redact} from '../context.mjs';
import {setTimeout as wait} from 'node:timers/promises';

const bounded=n=>Number.isFinite(n)&&n>=0&&n<=1;
const key=/^(?:Key[A-Z]|Digit[0-9]|Arrow(?:Up|Down|Left|Right)|Space|Enter|Escape|Tab|ShiftLeft|ShiftRight|ControlLeft|Backspace)$/;
export function routeOf({name,seed=1,steps}){
 if(!identifier(name)||!integer(seed,0,0xffffffff)||!Array.isArray(steps)||!steps.length||steps.length>2000)throw Error('Invalid route');
 let time=0;
 const valid=steps.map(s=>{
   const {kind,delay=0,expect=[]}=s;
   if(!integer(delay,0,30000)||(time+=delay)>3600000||!Array.isArray(expect)||expect.length>32)throw Error('Invalid route budget');
   const item={kind,delay,expect:expect.map(e=>{const {path,op,value}=ruleOf({...e,id:'check'});return {path,op,value}})};
   if(kind==='action'&&identifier(s.id))item.id=s.id;
   else if(kind==='key'&&key.test(s.code)&&['down','up','press'].includes(s.phase??'press'))Object.assign(item,{code:s.code,phase:s.phase??'press'});
   else if(['click','pointer','touch'].includes(kind)&&bounded(s.x)&&bounded(s.y)&&['down','move','up','tap'].includes(s.phase??'tap')&&integer(s.finger??0,0,9)&&['left','right','middle'].includes(s.button??'left'))
    Object.assign(item,{x:s.x,y:s.y,phase:s.phase??'tap',button:s.button??'left',finger:s.finger??0});
   else if(kind==='pad'&&integer(s.index,0,63)&&['button','axis'].includes(s.control)&&Number.isFinite(s.value)&&Math.abs(s.value)<=1)
    Object.assign(item,{index:s.index,control:s.control,value:s.value});
   else if(kind!=='wait')throw Error('Invalid or unsupported input');
   if(s.mechanic!==undefined){if(!identifier(s.mechanic))throw Error('Invalid mechanic');item.mechanic=s.mechanic}
   return item;
 });
 return {name,seed,steps:valid};
}
export async function timed(fn,ms=8000){
 let id;
 try{return await Promise.race([Promise.resolve().then(fn),new Promise((_,reject)=>{id=setTimeout(()=>reject(Error('timeout')),ms)})])}
 finally{clearTimeout(id)}
}
export async function execute(adapter,route,{timeout=8000,signal}={}){
 const plan=routeOf(route);
 if(!integer(timeout,20,120000))throw Error('Invalid timeout');
 const events=[],covered=new Set();
 const start=performance.now();
 let checks=0,step=-1;
 const finish=(outcome,failure)=>({name:plan.name,seed:plan.seed,route:digest(JSON.stringify(plan)),outcome,checks,
  events,covered:[...covered],failure});
 const event=(kind,id,extra={})=>events.push({ms:Math.round(performance.now()-start),kind,id,flow:plan.name,...extra});
 try{
  await timed(()=>adapter.reset(plan.seed),timeout);
  for(const item of plan.steps){
   step++;
   if(signal?.aborted)return finish('unverified',{step,code:'stopped'});
   if(item.delay)await wait(item.delay,undefined,{signal});
   const id=item.id??item.code??item.kind;
   event('input',id);
   const result=await timed(()=>adapter.input(item),timeout);
   if(!result||typeof result!=='object')return finish('unverified',{step,code:'missing-observation'});
   event('render',id,{stateHash:digest(JSON.stringify(redact(result)))});
   for(const rule of item.expect){
    const ok=testState(result,rule);
    event('assert',id,{failed:ok===false,missing:ok===null,code:rule.path});
    if(ok!==true)return finish(ok===false?'failed':'unverified',{step,code:ok===false?'assertion':'missing-value',id,...rule});
    checks++;
   }
   if(item.expect.length&&item.mechanic)covered.add(item.mechanic);
  }
  return finish(checks?'passed':'unverified',checks?undefined:{code:'no-assertion'});
 }catch(error){
   if(signal?.aborted)return finish('unverified',{step,code:'stopped'});
   const code=error.message==='timeout'?'freeze':error.code==='GAME_CRASH'?'crash':'interrupted';
   event(code==='interrupted'?'log':code,code,{failed:true});
   return finish(code==='interrupted'?'unverified':'failed',{step,code});
 }
}

export async function minimize(adapter,route,{budget=32,...options}={}){
 if(!integer(budget,2,100))throw Error('Invalid reduction budget');
 const base=await execute(adapter,route,options);
 const target=base.failure;
 if(base.outcome!=='failed'||target.code!=='assertion')return {reproduced:false,base};
 const same=r=>r.outcome==='failed'&&['code','path','op','value','id'].every(k=>r.failure[k]===target[k]);
 let steps=route.steps.slice(0,target.step+1),attempts=1;
 for(let n=Math.max(1,Math.floor(steps.length/2));n>0&&attempts<budget-1;n=Math.floor(n/2)){
  for(let i=0;i+n<steps.length&&attempts<budget-1;){
   const candidate=steps.slice(0,i).concat(steps.slice(i+n));
   const result=await execute(adapter,{...route,steps:candidate},options);
   attempts++;
   if(same(result)&&result.failure.step===candidate.length-1)steps=candidate;
   else i+=n;
  }
 }
 const minimal={...route,steps};
 const final=await execute(adapter,minimal,options);
 return {reproduced:same(final)&&final.failure.step===steps.length-1,route:minimal,attempts:attempts+1,base};
}

export function variations(route,{seeds=[route.seed??1],delays=[0]}={}){
 if(!seeds.length||!delays.length||seeds.length*delays.length>64||!delays.every(d=>integer(d,0,5000)))throw Error('Invalid variations');
 return seeds.flatMap(seed=>delays.map(ms=>routeOf({...route,seed,steps:route.steps.map(s=>({...s,delay:(s.delay??0)+ms}))})));
}
