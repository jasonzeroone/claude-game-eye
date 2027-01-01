import {appendFileSync,mkdtempSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import {basename,join} from 'node:path';
import {openDetector,detectorAvailable} from './detector/index.mjs';
import {createSpatial} from './spatial.mjs';
import {createRetention} from './retention.mjs';
import {createMneme} from './mneme.mjs';
import {openKnowledge,readKnowledge} from './knowledge.mjs';
import {openRecent} from './recent.mjs';
import {archiveRun} from './archive.mjs';
import {perception} from './perception.mjs';
import {createSensor} from './pixels.mjs';
import {createTracker} from './tracker.mjs';
import {renderSight} from './report.mjs';
import {redact,digest,readJSON} from '../context.mjs';
import {issue} from '../evidence.mjs';

export function createObserver(options={}){
 const sensor=createSensor(options),tracker=createTracker({...options,priors:options.knowledge?.recall().priors??[]});
 const prior=options.knowledge?.recall();
 const inspect=perception(options),retain=createRetention(prior);
 const spatial=createSpatial({...options,landmarks:prior?.landmarks??options.landmarks});
 return {spatial,observe(sample,action){
   const {png,t,camera,interactions}=sample;
   const {worldOrigin}=sample;
   if(worldOrigin!==undefined&&(!Array.isArray(worldOrigin)||worldOrigin.length!==2||
      !worldOrigin.every(n=>Number.isFinite(n)&&Math.abs(n)<1e9)))throw Error('Invalid world origin');
   return sensor.read(png,(visible,frame)=>{
     const step=retain(inspect(frame,visible,sample,input=>tracker.step({...input,t,camera,interactions},action)));
     step.spatial=spatial.update({...step,worldOrigin});
     return step;
   });
 }};
}

function metrics(steps){
 const rows=steps.flatMap(s=>s.observed),missing=steps.flatMap(s=>s.inferred);
 const errors=steps.flatMap(s=>s.errors).map(e=>e.pixels).filter(Number.isFinite);
 const mean=errors.length?errors.reduce((a,b)=>a+b,0)/errors.length:null;
 return {frames:steps.length,tracks:new Set(rows.map(o=>o.id)).size,
   model:rows.filter(o=>o.source==='model').length,
   examples:rows.filter(o=>o.source==='example').length,
   unknown:rows.filter(o=>o.label==='unknown').length,
   priorOutcomes:rows.filter(o=>o.prior?.length).length,
   physicalForecasts:steps.reduce((n,s)=>n+s.physics.predictions.length,0),
   recalledMotion:steps.flatMap(s=>s.physics.motions).filter(m=>m.recalled).length,
   framesWithFlow:steps.filter(s=>s.flow?.samples>0).length,
   depthEstimates:rows.filter(o=>o.depth!=null).length,
   inferredOcclusions:missing.filter(o=>o.status==='occluded').length,
   reacquired:rows.filter(o=>o.reacquired).length,
   comparisons:errors.length,meanErrorPx:mean==null?null:Number(mean.toFixed(2)),
   corrections:steps.reduce((n,s)=>n+s.calibration.length,0)};
}

function replayDigest(steps,frames){
 return digest(JSON.stringify(steps.map(({sha256,t,camera,action},i)=>{
   const {interactions=[],annotations=[]}=frames[i];
   return [sha256,t,camera?.x,camera?.fx,action.dx,action.dt,
     interactions.map(({label,affordance,success})=>[label,affordance,success]).sort(),
     // Retention preferences and identity tags do not constitute new physical trials.
     annotations.map(({label,x,y,w,h,world,worldSize})=>[label,x,y,w,h,world,worldSize]).sort()];
 })));
}

function recorder(ctx,options){
 const {profile='default'}=options;
 const reference=ctx.out&&!options.temporary?readKnowledge(ctx,profile):null;
 const knowledge=options.temporary?null:reference?{recall:()=>reference,record(){}}:openKnowledge(ctx,profile);
 const observer=createObserver({...options,knowledge});
 const steps=[];
 let pixels=0,bytes=0;
 const path=ctx.out?'':'.eye/sight/'+basename(mkdtempSync(join(ctx.directory('.eye/sight',true),'run-')));
 const dir=ctx.out??ctx.directory(path);
 const log=join(dir,'steps.jsonl'),mneme=createMneme(basename(dir));
 writeFileSync(log,'',{flag:'wx'});
 return {
   async save(sample,action){
     const png=sample.png;
     if(!(png instanceof Uint8Array)||png.byteLength<32||(bytes+=png.byteLength)>192*1024*1024)
        throw Error('Expected a bounded PNG sequence');
     const header=Buffer.from(png.buffer,png.byteOffset,24);
     if((pixels+=header.readUInt32BE(16)*header.readUInt32BE(20))>128e6)throw Error('Split recordings above 128 megapixels');
     const {proposals,sha256}=await mneme.capture(png,options.detector);
     const step=redact(observer.observe({...sample,proposals},action));
     step.image='frame-'+String(step.frame).padStart(4,'0')+'.png';
     step.sha256=sha256;
     mneme.track(step,observer.spatial);
     writeFileSync(join(dir,step.image),png,{flag:'wx'});
     appendFileSync(log,JSON.stringify(step)+'\n');
     steps.push(step);
     if(options.onStep)await options.onStep(structuredClone(step),path);
     return {dx:step.action.dx,dt:step.action.dt};
   },
   async finish(){
     const result={path,summary:metrics(steps),memory:mneme.stats()};
     writeFileSync(join(dir,'index.html'),renderSight(steps),{flag:'wx'});
     if(ctx.out||!knowledge)return result;
     const world=new Set(),promoted=new Map();
     for(const step of steps)for(const o of step.observed){
       if(o.source!=='annotation')continue;
       const {score,lifetime}=o.retention;
       if(o.worldId&&(o.role!=='terrain'||lifetime!=='seconds'))world.add(o.worldId);
       const kind=o.role==='npc'?'npc':o.role==='treasure'?'mission':o.role==='enemy'?'encounter':
         score>=.7?'observation':null;
       const subject=kind+'|'+o.label;
       if(kind&&!(promoted.get(subject)?.priority>=score)){
         promoted.set(subject,{kind,label:o.label,priority:score,text:'Observed '+(o.role??'object')+' in a local playtest.'});
       }
     }
     knowledge.record({landmarks:observer.spatial.snapshot().filter(o=>world.has(o.worldId)),observations:[...promoted.values()]});
     const digestKey=options.frames&&replayDigest(steps,options.frames);
     await knowledge.commit(digestKey,async known=>{
       // Once the evidence is committed, a cache failure must never invite a second live trial.
       function warn(layer){
         (result.warnings??=[]).push({layer,message:'Recording saved. Check '+layer+' storage before the next run.'});
       }
       try{
         const ring=await openRecent(ctx,{profile});
         try{
           for(const row of mneme.history())await ring.append(row);
           result.memory.recent={mode:ring.mode,capacity:ring.capacity,bytes:ring.bytes};
         }finally{await ring.close()}
       }catch{warn('recent')}
       try{
         const labels=new Set(steps.flatMap(s=>s.observed.map(o=>o.label)));
         const references=Object.fromEntries(['examples','candidates','outcomes','priors','landmarks'].map(key=>
           [key,known[key].filter(o=>labels.has(o.label))]));
         result.archive=archiveRun(ctx,{profile,path,steps,reference:references});
       }catch{warn('archive')}
     });
     return result;
   }
 };
}

// Only a trusted caller provides a live adapter. No game actions are loaded from a project file.
export async function explore(ctx,adapter,options={}){
 const {allowPlay=false,count=11,dt=.25,stride=.5,memory=8,onStep,profile,temporary}=options;
 if(allowPlay!==true)throw Error('Use --allow-play only for an isolated local adapter');
 try{
   if(!Number.isInteger(count)||count<2||count>120)throw Error('Choose 2 to 120 observations');
   return await withDetector(options,adapter.targets,async detector=>{
     const session=recorder(ctx,{...options,targets:adapter.targets,dt,stride,memory,onStep,detector,profile,temporary,frames:undefined});
     for(let i=0;i<count;i++){
       const final=i===count-1;
       const action=await session.save(await adapter.capture(),final?{stop:true,dx:0,dt}:undefined);
       if(!final)await adapter.act(action);
     }
     return session.finish();
   });
 }finally{await adapter.close?.()}
}

function boundedFile(ctx,name,max){
 const file=ctx.resolveFile(name),stat=statSync(file);
 if(stat.nlink!==1||stat.size<1||stat.size>max)throw Error('Expected a bounded, unlinked file');
 return file;
}

const vocabulary=['person','cartoon character','monster','animal','vehicle','sword','shield','spear','coin','diamond','chest','box','key','door','ladder','bridge','platform','tree','rock','building','barrel','sign','button','health bar','torch','sun','drone'];
async function withDetector({detector,labels,threshold,visualOnly},targets,run){
 if(detector||visualOnly||(!labels&&targets?.length))return run(detector);
 if(!detectorAvailable()){
   if(labels)throw Error('Install the offline detector to use object prompts');
   return run();
 }
 const model=await openDetector({labels:labels??vocabulary,threshold:threshold??.08});
 try{return await run(model)}finally{await model.close()}
}

export function look(ctx,image,options={}){
 return inspectFrames(ctx,{frames:[{image,t:0,annotations:options.annotations}]},options);
}
export async function replay(ctx,sequence,options={}){
 if(typeof sequence!=='string'||!sequence.endsWith('.json'))throw Error('Provide a project-relative JSON sequence');
 return inspectFrames(ctx,readJSON(boundedFile(ctx,sequence,1024*1024)),options);
}
async function inspectFrames(ctx,{targets,frames,dt=.25,memory=8},options){
 const {onStep,profile,temporary=false}=options;
 if(!Array.isArray(frames)||frames.length<1||frames.length>120)throw Error('Provide 1 to 120 screenshot samples');
 return withDetector(options,targets,async detector=>{
   const session=recorder(ctx,{...options,targets,memory,dt,onStep,profile,temporary,detector,frames});
   let previous;
   for(const [i,row] of frames.entries()){
     if(typeof row?.image!=='string'||!row.image.toLowerCase().endsWith('.png'))throw Error('Expected a project-relative PNG');
     const png=readFileSync(boundedFile(ctx,row.image,32*1024*1024));
     // Only the command declared at this frame may influence its forecast.
     const final=i===frames.length-1;
     const duration=row.t-previous;
     const interval=duration>=.001&&duration<=60?Number(duration.toFixed(6)):dt;
     previous=row.t;
     const action=final?{stop:true,dx:0,dt}:{dx:row.action?.dx??0,dt:row.action?.dt??interval,recorded:true};
     await session.save({png,t:row.t,camera:row.camera,annotations:row.annotations,interactions:row.interactions,worldOrigin:row.worldOrigin},action);
   }
   return session.finish();
 });
}

export async function analyze({sequence,profile,visualOnly,labels,threshold},ctx){
 const {summary}=await replay(ctx,sequence,{profile,visualOnly,labels,threshold});
 const findings=[];
 if(summary.tracks===0)findings.push(issue('empty','No visible features','Check screenshot content and the target palette.','error'));
 else if(summary.frames===1||!summary.comparisons)findings.push(issue('unverified.motion','Motion unverified','Supply another matched view to check a prediction.'));
 const verified=summary.tracks?['empty']:[];
 if(summary.comparisons)verified.push('unverified.motion');
 return {kind:'visual tracking',summary,verified,findings,artifacts:[
   {path:'index.html',label:'Open sight replay'},{path:'steps.jsonl',label:'Frame observations and forecasts'}],
   limitations:['Only supplied images were analyzed. Depth, unseen tracks and suggested interactions are hypotheses.']};
}
