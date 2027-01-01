import {join,basename} from 'node:path';
import {readFileSync,statSync,mkdtempSync,appendFileSync,renameSync,existsSync,unlinkSync,writeFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {workspaceContext,redact,readJSON} from '../context.mjs';

const vector=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const hex=id=>typeof id==='string'&&/^[a-f0-9]{32}$/i.test(id);
const label=v=>typeof v==='string'?redact(v.slice(0,160)):'';
const scalar=v=>Number.isFinite(v)?v:null;
function snapshot(raw){
  if(!['Unity','Unreal'].includes(raw?.engine)||!hex(raw.session)||!Number.isSafeInteger(raw.frame)||raw.frame<0||
     !Number.isSafeInteger(raw.updated)||!Array.isArray(raw.objects)||raw.objects.length>512||
     typeof raw.playing!=='boolean'||typeof raw.paused!=='boolean')throw Error('Invalid native capture');
  const ids=new Set();
  const objects=raw.objects.map(o=>{
    if(!o||typeof o.id!=='string'||!/^-?[\d]{1,20}$/.test(o.id)||ids.has(o.id)||
        !vector(o.center)||!vector(o.size)||o.size.some(v=>v<0))throw Error('Invalid native object');
    ids.add(o.id);
    const variables=(o.variables??[]).slice(0,32).filter(v=>
      typeof v.name==='string'&&!/key|pass|token|auth|secret|cookie|seed|wallet|credential/i.test(v.name)&&
      (Number.isFinite(v.value)||typeof v.value==='boolean')).map(v=>({name:label(v.name),value:v.value}));
    return {id:o.id,name:label(o.name),kind:label(o.kind),parent:label(o.parent),center:o.center,size:o.size,
      variables,issues:(o.issues??[]).slice(0,12).map(label)};
  });
  return {engine:raw.engine,session:raw.session,updated:raw.updated,frame:raw.frame,scene:label(raw.scene),
    frameMs:scalar(raw.frameMs),cpuMs:scalar(raw.cpuMs),gpuMs:scalar(raw.gpuMs),memoryMB:scalar(raw.memoryMB),
    playing:raw.playing,paused:raw.paused,armed:raw.armed===true,overlay:raw.overlay===true,disposable:raw.disposable===true,
    truncated:raw.truncated===true,selected:label(raw.selected),fault:label(raw.fault),faultFrame:scalar(raw.faultFrame),
    player:vector(raw.player)?raw.player:null,objects,lastRequest:label(raw.lastRequest),error:label(raw.error)};
}

export function readLive(root){
  const file=workspaceContext(root).resolveFile('.eye/live/state.json');
  if(statSync(file).size>8*1024*1024)throw Error('Native capture exceeds 8 MiB');
  const data=snapshot(JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,'')));
  const age=Date.now()-data.updated;
  if(age>5000||age< -1000)throw Error('Stale editor capture. Reconnect Game Eye.');
  return data;
}

export function analyze(input,ctx){
  if(input.recording!==undefined)return reviewRecording(readJSON(ctx.resolveFile(input.recording)),ctx.out);
  const state=readLive(ctx.root);
  const findings=[];
  if(state.fault)findings.push({id:'runtime',title:'Native runtime fault',severity:'error',
    detail:state.fault+' at frame '+state.faultFrame});
  if(state.truncated)findings.push({id:'unverified.scene',severity:'warning',title:'Partial object list',
    detail:'More than 512 objects. Isolate a smaller test scene.'});
  for(const o of state.objects)for(const [i,issue] of o.issues.entries())findings.push({
    id:'native.'+o.id+'.'+i,title:'Inspect '+o.name,severity:'warning',detail:issue
  });
  const {engine,scene,frame,frameMs,playing,paused}=state;
  return {summary:{engine,scene,frame,frameMs,playing,paused,objects:state.objects.length},findings,
    measurements:state,limitations:['One live editor observation. Negative or absent counters are unavailable. Object IDs are session-local.']};
}

function preview(ctx,after){
  try{
    const file=ctx.resolveFile('.eye/live/preview.png');
    const {mtimeMs,size}=statSync(file);
    if(after===undefined)return mtimeMs;
    if(mtimeMs<=after||size<45)return false;
    if(size>64*1024*1024)throw Error('Native preview exceeds 64 MiB');
    const png=readFileSync(file);
    return png.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&
      png.subarray(-12).toString('hex')==='0000000049454e44ae426082';
  }catch(e){
    if(['ENOENT','EBUSY','EACCES'].includes(e.code))return after===undefined?-1:false;
    throw e;
  }
}

function operation(spec,state) {
  const {op,id,x,z,frames,jump=false}=spec;
  if(op==='select'&&state.objects.some(o=>o.id===id))return {op,id};
  if(['pause','resume','arm','disarm','capture','overlayOn','overlayOff'].includes(op))return {op};
  if(op==='step'&&[x,z].every(v=>Number.isFinite(v)&&Math.abs(v)<=1)&&typeof jump==='boolean'&&
    Number.isInteger(frames)&&frames>=1&&frames<=60&&state.player&&state.playing&&!state.paused)return {op,x,z,frames,jump};
  throw Error('Invalid live command or unavailable object / player');
}

export async function command(root,spec,{allowControl=false,session}={}) {
  if(!allowControl)throw Error('Requires --allow-control and a trusted disposable game');
  const before=readLive(root);
  if(session&&session!==before.session)throw Error('Different live session');
  if(!before.disposable)throw Error('Native session is read-only');
  const ctx=workspaceContext(root);
  const op=operation(spec,before);
  const previous=op.op==='capture'?preview(ctx):undefined;
  // A viewport can consume a screenshot request without producing an image.
  // Only a confirmed capture may be retried. Never replay game input.
  const attempts=before.engine==='Unreal'&&op.op==='capture'?3:1;
  for(let i=0;i<attempts;i++){
    const result=await sendOnce(ctx,op,before.session,previous,i+1<attempts);
    if(result)return result;
  }
  throw Error('No fresh completed preview. Check rendered Play Mode and the session.');
}

async function sendOnce(ctx,op,session,previous,retry){
  const {root}=ctx,dir=ctx.directory('.eye/live');
  const request=randomBytes(16).toString('hex');
  const payload={...op,session,request,expires:Date.now()+4000};
  const file=join(dir,'command.staging');
  writeFileSync(file,JSON.stringify(payload),{flag:'wx',mode:0o600});
  // Publish one complete request or fail if another controller owns the inbox.
  try {
    const target=join(dir,'command.json');
    if(existsSync(target))throw Error('Native command already pending');
    renameSync(file,target);
  }catch(e){unlinkSync(file);throw e}
  let acknowledgedAt;
  while(Date.now()<payload.expires+3000){
    await wait(30);
    let next;
    try{next=readLive(root)}
    catch(e){if(['ENOENT','EBUSY','EACCES'].includes(e.code))continue;throw e}
    if(next.session!==session||!next.disposable)throw Error('Lost live session');
    if(next.lastRequest!==request){
      if(acknowledgedAt!==undefined)throw Error('Another editor request replaced the capture');
      continue;
    }
    if(next.error)throw Error('Editor refused command. '+next.error);
    if(op.op==='capture'&&!preview(ctx,previous)){
      acknowledgedAt??=Date.now();
      if(retry&&Date.now()-acknowledgedAt>=2500)return null;
      continue;
    }
    return next;
  }
  if(acknowledgedAt!==undefined)return null;
  throw Error('No acknowledgement from editor. Check editor state before retrying.');
}

const profiles=['beginner','experienced','competitive','experimental'];
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const id=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,50}$/.test(v);
const validGoal=g=>id(g.id)&&vector(g.to)&&Number.isFinite(g.radius)&&g.radius>0&&g.radius<=100;
const within=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
const cell=v=>v.map(x=>Math.round(x*4)).join(',');
function samples(positions){
  const counts=new Map();
  for(const p of positions)counts.set(cell(p),(counts.get(cell(p))??0)+1);
  return [...counts].map(([key,visits])=>({center:key.split(',').map(n=>Number(n)/4),visits}));
}
function coverageMap(cells,goals,steps,start){
  const path=[start,...steps.map(s=>s.to)];
  const positions=[...path,...goals.map(g=>g.to)];
  const axis=i=>positions.map(p=>p[i]);
  const x=Math.min(...axis(0)),z=Math.min(...axis(2));
  const scale=Math.min(748/Math.max(.25,Math.max(...axis(0))-x),428/Math.max(.25,Math.max(...axis(2))-z));
  const project=p=>[26+scale*(p[0]-x),454-scale*(p[2]-z)].map(n=>Number(n.toFixed(2)));
  const dot=(p,color,r,text)=>{
    const [cx,cy]=project(p);
    return '<circle cx="'+cx+'" cy="'+cy+'" r="'+r+'" fill="'+color+'"><title>'+text+'</title></circle>';
  };
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 520"><rect width="800" height="520" fill="#102335"/>'+
    cells.map(c=>dot(c.center,'#346387',Math.min(12,3+c.visits),c.visits+' visits')).join('')+
    '<polyline points="'+path.map(p=>project(p).join(',')).join(' ')+'" stroke="#81d3ff" fill="none" stroke-width="2"/>'+
    goals.map(g=>dot(g.to,'#eab466',7,g.id)).join('')+dot(start,'#efeff1',5,'Start')+dot(path.at(-1),'#65e0bd',4,'Last position')+
    '<text x="20" y="497" font-size="15" fill="white" font-family="sans-serif">World X/Z · white start · blue visits · gold goals · green last position</text></svg>';
}
function reviewRecording(data,out){
  const {version,engine,scene,profile,goals,steps,start,stop,cells}=data;
  if(version!==1||!profiles.includes(profile)||!['Unity','Unreal'].includes(engine)||
     !Array.isArray(goals)||!within(goals.length,1,100)||!goals.every(validGoal)||!vector(start)||
     !Array.isArray(cells)||cells.length>10001||cells.some(c=>!vector(c.center)||!within(c.visits,1,10001))||
     !Array.isArray(steps)||steps.length>10000)throw Error('Invalid native recording');
  const findings=[];
  let reached=0,frame=-1,pos=start,travel=0;
  function check(){
    while(reached<goals.length&&distance(pos,goals[reached].to)<=goals[reached].radius)reached++;
  }
  check();
  for(const row of steps){
    if(!vector(row.to)||!vector(row.from)||distance(row.from,pos)>1e-6||row.goal!==goals[reached]?.id||
      row.action?.op!=='step'||!Number.isFinite(row.moved)||Math.abs(row.moved-distance(row.from,row.to))>1e-6||
      !Number.isSafeInteger(row.frame)||row.frame<=frame||!within(row.action?.frames,1,60)||
      ![row.action.x,row.action.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=1))throw Error('Invalid native observation');
    frame=row.frame;travel+=distance(row.to,row.from);pos=row.to;check();
  }
  if(reached!==data.reached||!['complete','blocked','budget','interrupted','fault'].includes(stop)||
     ((stop==='complete')!==(reached===goals.length)))throw Error('Native outcome does not match observations');
  const observed=samples([start,...steps.map(row=>row.to)]);
  if(observed.length!==cells.length||observed.some((c,i)=>c.visits!==cells[i].visits||
     distance(c.center,cells[i].center)>1e-6))throw Error('Native coverage does not match observations');
  if(stop==='interrupted'||stop==='fault')findings.push({id:'native.'+stop,severity:'error',
    title:'Native run '+stop,detail:'Inspect the last completed input and reconnect before rerunning.'});
  if(reached<goals.length)findings.push({id:'unverified.goal.'+goals[reached].id,severity:'warning',
    title:'Native route incomplete',detail:'Stopped at '+goals[reached].id+' ('+stop+'). A failed search cannot prove an inaccessible goal.'});
  const artifacts=[];
  if(out){
    writeFileSync(join(out,'native-route.svg'),coverageMap(cells,goals,steps,start),{flag:'wx'});
    artifacts.push({label:'Native coverage',path:'native-route.svg'});
  }
  return {artifacts,summary:{engine,scene,profile,goalsReached:reached,goals:goals.length,steps:steps.length,
    visitedCells:cells.length,metres:Math.round(travel*100)/100,stop},findings,
    measurements:{cells,steps,goals},limitations:['Recorded samples use world metres and Y up. Coverage includes observed positions only. Movement depends on the offline player controller.']};
}

// Native sessions use real game movement and never assign world transforms.
// Try goal-directed moves first. Penalize visited cells and edges that stalled.
export async function explore(root,options,{allowControl=false,signal,session:expectedSession}={}){
  const {goals,budget=200,frames=12,profile='experienced',learnFrom,seed=1}=options;
  if(!allowControl)throw Error('Exploration requires --allow-control');
  if(!Array.isArray(goals)||!within(goals.length,1,100)||!goals.every(validGoal)||
    !within(frames,1,60)||!within(budget,1,10000)||!within(seed,0,0xffffffff)||
    !profiles.includes(profile))throw Error('Invalid native goals or exploration budget');
  let state=readLive(root);
  if(expectedSession&&expectedSession!==state.session)throw Error('Different live session');
  if(!state.disposable||!state.playing||state.paused||!state.player||state.fault)
    throw Error('Use a healthy, active, disposable local player');
  const {engine,scene,session,player:start}=state,ctx=workspaceContext(root);
  const remembered=new Map();
  if(learnFrom){
    const prior=readJSON(ctx.resolveFile(learnFrom));
    reviewRecording(prior);
    if(prior.scene!==scene||prior.engine!==engine||prior.stop!=='complete'||
      JSON.stringify(goals)!==JSON.stringify(prior.goals))throw Error('Expected successful recording of same engine, scene and goals');
    for(const step of prior.steps)if(step.moved>.001)remembered.set(step.goal+'@'+cell(step.from),step.action);
  }
  const folder=mkdtempSync(join(ctx.directory('.eye/live/runs',true),'pilot-'));
  const recording='.eye/live/runs/'+basename(folder)+'/recording.json';
  const history=new Map(),edges=new Map(),steps=[];
  let reached=0,stop='budget',idle=0,roll=seed,stride=1;
  const random=()=>((roll=(Math.imul(1664525,roll)+1013904223)>>>0)/4294967296);
  const moves=[[1,0],[0,1],[-1,0],[0,-1]];
  if(profile==='competitive')moves.push([.707,.707],[-.707,.707],[.707,-.707],[-.707,-.707]);
  const remember=p=>history.set(cell(p),(history.get(cell(p))??0)+1);
  const check=p=>{while(reached<goals.length&&distance(p,goals[reached].to)<=goals[reached].radius)reached++};
  remember(start);check(start);
  while(steps.length<budget&&reached<goals.length){
    if(signal?.aborted){stop='interrupted';break;}
    const from=state.player,goal=goals[reached],key=goal.id+'@'+cell(from);
    const prior=remembered.get(key);
    const scores=moves.map(([x,z])=>{
      const next=[from[0]+x*stride,from[1],from[2]+z*stride];
      const direction=key+'@'+x+','+z;
      const visited=cell(from)===cell(next)?0:(history.get(cell(next))??0);
      const score=distance(next,goal.to)+stride*(visited*1.7+
        (edges.get(direction)??0)*5+random()*(profile==='experimental'?2:profile==='beginner'?1:0)-
        (prior&&prior.x===x&&prior.z===z?3:0));
      return {x,z,score,direction};
    });
    const {x,z,direction}=scores.sort((a,b)=>a.score-b.score)[0];
    const action={op:'step',x,z,frames};
    let next;
    try{next=await command(root,action,{allowControl:true,session});}
    catch{stop='interrupted';break}
    if(next.fault){stop='fault';break}
    if(!next.player||next.frame<=state.frame||next.scene!==scene){stop='interrupted';break}
    const to=next.player,moved=distance(from,to);
    if(moved<.0001)idle++;else{idle=0;stride=Math.max(.001,moved);}
    if(distance(to,goal.to)>=distance(from,goal.to))edges.set(direction,(edges.get(direction)??0)+1);
    const step={frame:next.frame,action,goal:goal.id,from,to,moved,frameMs:next.frameMs,memoryMB:next.memoryMB};
    steps.push(step);
    appendFileSync(join(folder,'inputs.jsonl'),JSON.stringify(step)+'\n');
    state=next;remember(to);check(to);
    if(idle>=moves.length*2){stop='blocked';break}
  }
  if(reached===goals.length)stop='complete';
  const cells=samples([start,...steps.map(row=>row.to)]);
  const result={version:1,engine,scene,profile,seed,goals:goals.map(({id,to,radius})=>({id,to,radius})),
    start,steps,cells,reached,stop,recording};
  writeFileSync(join(folder,'recording.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  return result;
}
