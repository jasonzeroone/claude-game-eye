import {createPhysics} from './physics.mjs';
import {validLandmark} from './spatial.mjs';
const kinds=new Set(['blocking','solid','climbable','grabbable','moving hazard','light source','hazard','walkable','passable','collectible','pushable','unknown']);
export const validAffordance=value=>value!=='unknown'&&kinds.has(value);
function interactions({interactions=[],detections}){
 if(!Array.isArray(interactions)||interactions.length>64)throw Error('Invalid interaction list');
 const used=new Set();
 for(const event of interactions){
   const key=event?.label+':'+event?.affordance;
   if(!event||typeof event.success!=='boolean'||!validAffordance(event.affordance)||used.has(key)||
      ['unknown','patch'].includes(event.label)||detections.filter(d=>d.label===event.label).length!==1)
      throw Error('An interaction requires one uniquely visible target and a tested outcome');
   used.add(key);
 }
 return interactions;
}
const bounded=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
function validate(input,action,previous){
 const {t,width,height,camera,detections}=input;
 if(!bounded(t,0,1e10)||previous&&t-previous.t<1e-6)throw Error('Use strictly increasing frame times in seconds');
 if(![width,height].every(x=>Number.isInteger(x)&&bounded(x,1,8192))||
    previous&&(previous.width!==width||previous.height!==height||previous.fx!==camera?.fx)||
    camera!=null&&(!bounded(camera.x,-1e7,1e7)||!bounded(camera.fx,.1,1e6)))
   throw Error('Invalid or changed camera optics. Begin a separate sequence.');
 if(!Array.isArray(detections)||detections.length>64||detections.some(d=>
   !d||typeof d.label!=='string'||!d.label.trim()||d.label.length>64||/[\x00-\x1f]/.test(d.label)||
   !bounded(d.x,0,width)||!bounded(d.y,0,height)||!bounded(d.w,.01,width)||!bounded(d.h,.01,height)||
   d.flow&&(!bounded(d.flow.x,-width,width)||!bounded(d.flow.y,-height,height))))throw Error('Invalid visible detection');
 const ids=new Set();
 for(const {worldId,label,world,worldSize} of detections){
   if(worldId===undefined)continue;
   if(ids.has(worldId)||!validLandmark({worldId,label,world,worldSize}))throw Error('Invalid or duplicate worldId');
   ids.add(worldId);
 }
 if(action!==undefined&&(!action||!bounded(action.dx,-1,1)||!bounded(action.dt,.001,60)||
    (action.dx&&!camera)||Object.keys(action).some(k=>!['dx','dt','stop','recorded'].includes(k))||
    (action.stop!==undefined&&typeof action.stop!=='boolean')||(action.recorded!==undefined&&typeof action.recorded!=='boolean')))throw Error('Invalid camera action');
 return ids;
}
const round=x=>Math.round(x*100)/100;
const vector=(x,y)=>'('+round(x)+', '+round(y)+')';
const bounds=({x,y,w,h})=>vector(x,y)+' '+round(w)+'×'+round(h)+' px';
const list=items=>items.length?items.join(' · '):'None';
const hint=dx=>dx>0?'left':dx<0?'right':'steady';
function describe({observed,inferred,predictions,calibration,action,flow,camera}){
 const features=observed[0]?.label==='patch';
 const named=observed.some(o=>o.label!=='unknown');
 const detail=rows=>features?rows.slice(0,6):(named?rows.filter(o=>!o.id.startsWith('unknown:')):rows).slice(0,8);
 const corrections=calibration.filter(note=>!named||!note.includes('unknown:')).slice(0,3);
 if(calibration.length>corrections.length)corrections.push('Additional corrections in the frame data ('+(calibration.length-corrections.length)+')');
 const visible=detail(observed).map(o=>o.id+(['model','example','tentative'].includes(o.source)?' candidate ':' ')+bounds(o)+(o.world?' reported world ('+o.world.join(', ')+')':'')+(o.partial?' partial':'')+(o.vx==null?'':' v='+vector(o.vx,o.vy)+' px/s')+
   Object.entries(o.tested).map(([k,v])=>' tested '+k+'='+v).join(''));
 if(!features&&detail(observed).length<observed.length)visible.push('More visible regions in frame data');
 if(features&&observed.length>6)visible.push('+'+(observed.length-6)+' more patches in the frame data');
 if(flow)visible.unshift('Optical flow '+vector(flow.x,flow.y)+' px from '+flow.samples+' matches');
 const ideas=detail(observed).map(o=>o.id+' '+(o.source!=='unknown'&&o.score!=null?o.source+' score '+round(o.score)+', ':'')+(o.position?o.layer+' XYZ=('+o.position.join(', ')+') size='+o.size.join('×'):'depth unknown')+
   ' '+(o.moving&&!o.affordances.includes('moving hazard')?(camera?'moving, ':'screen motion, '):'')+(o.affordances.join(', ')||'interaction unknown')+'?');
 for(const o of detail(inferred))ideas.push(o.id+' '+o.status+(o.by?' behind '+o.by:'')+' near '+bounds(o));
 const prior=predictions.find(p=>p.parallaxPrior)?.parallaxPrior;
 if(prior)ideas.push('Moving target parallax prior '+prior+' px/unit from stationary landmarks');
 const expected=detail(predictions).map(p=>p.id+' '+(p.x==null?'if stationary, '+hint(action.dx):vector(p.x,p.y)+' '+p.status));
 return ['[OBSERVED]: '+list(visible),'[INFERRED]: '+list(ideas),'[PREDICTION]: '+(action.stop?'End of sequence':list(expected)),
   '[CALIBRATION]: '+list(corrections),'[ACTION]: '+(action.stop?'Stop capture':(action.recorded?'Replay · ':'')+(action.dx?'Camera Δx='+action.dx:'Hold')+' for '+action.dt+' s'+(action.reason?' · '+action.reason:''))];
}

// Fit displacement = independent image velocity × elapsed time − disparity × camera travel.
// A stationary look separates the two terms. The model assumes a rectified camera moving along X.
function associate(tracks,{width,height,detections}){
 const pairs=[],used=new Set(),assigned=new Map();
 for(const d of detections)for(const track of tracks){
   if(track.label!==d.label)continue;
   // Stable world IDs take precedence over screen proximity, even after a large move.
   if(track.worldId||d.worldId){
     if(track.worldId===d.worldId)assigned.set(d,track);
     continue;
   }
   const s=track.sample,p=track.projection;
   const tracked=d.flow&&!track.missing&&!track.partial;
   const x=tracked?s.x+d.flow.x:p.x??s.x,y=tracked?s.y+d.flow.y:p.y??s.y;
   const error=Math.hypot(x-d.x,y-d.y);
   const gate=d.label==='patch'?(tracked?2:9):Math.max(2*s.w,Math.hypot(width,height)*.22);
   if(error>gate)continue;
   pairs.push({d,track,cost:error+(tracked?0:3)+track.missing*2+Math.abs(d.h-s.h)*.2});
 }
 for(const {d,track} of pairs.sort((a,b)=>a.cost-b.cost)){
   if(!assigned.has(d)&&!used.has(track)){assigned.set(d,track);used.add(track)}
 }
 return assigned;
}

function measure(track,d,frame){
 const {camera,t,width,height}=frame,prior=track.sample;
 const o={id:track.id,label:d.label,x:d.x,y:d.y,w:d.w,h:d.h,partial:!!d.partial,
   ...(d.source?{source:d.source,score:d.score}:{}),
   ...(d.world?{world:d.world,worldSize:d.worldSize,worldId:d.worldId}:{}),
   ...(d.role?{role:d.role}:{}),...(d.importance!=null?{importance:d.importance}:{}),
   layer:'unknown',depth:null,affordances:[...track.hints],vx:null,vy:null};
 // Model boxes fluctuate even around a fully visible sprite. Pixel masks are tighter.
 const fraction=d.source==='model'?.8:.94;
 const smaller=prior&&(d.w<prior.w*fraction||d.h<prior.h*fraction);
 const before=track.vx,wasMoving=track.dynamic;
 track.acceleration=0;
 const clipped=prior&&(d.partial||smaller&&(track.k||d.w<prior.w*.8||d.h<prior.h*.8));
 // On a first small truncation the leading edge gives a tentative full-width center.
 const shift=smaller&&camera&&prior.eye!==camera.x?Math.sign(camera.x-prior.eye)*(prior.w-d.w)/2:0;
 const center=d.x+shift;
 if(smaller)o.partial=true;
 if(clipped){
   o.partial=true;
   o.moving=!!track.dynamic;
   track.partial=true;
   const p=track.projection;
   track.sample={...prior,x:p.x??d.x,y:p.y??d.y,t,eye:camera?.x};
   return o;
 }
 if(prior&&!track.missing&&!track.partial){
   const dt=t-prior.t,dx=camera?camera.x-prior.eye:0;
   o.vx=round((d.x-prior.x)/dt);o.vy=round((d.y-prior.y)/dt);
   track.vy=o.vy;
   if(Math.abs(dx)<1e-6){
     track.vx=o.vx;
     track.dynamic=Math.hypot(o.vx,o.vy)*dt>1.5;
     if(track.dynamic)track.k=null;
   }else{
     const disparity=((track.vx??0)*dt-(center-prior.x))/dx;
     if(track.dynamic||Math.abs(o.vy*dt)>2||disparity<0||
        track.k&&Math.abs(track.k-disparity)*Math.abs(dx)>Math.max(3,Math.abs(dx)*track.k*.2)){
       track.dynamic=true;
       track.vx=o.vx;
       track.k=null;
     }else if(disparity>0&&disparity*Math.abs(dx)>=1){
       track.k=disparity;
     }
   }
 }
 if(prior&&track.dynamic&&wasMoving&&!track.partial&&!track.missing&&before*track.vx>0){
   const elapsed=t-prior.t;
   const currentPan=camera?(camera.x-prior.eye)/elapsed:0;
   if(Math.abs(currentPan-track.panSpeed)<.001){
     const cap=Math.abs(track.vx)*.8;
     track.acceleration=Math.max(-cap,Math.min(cap,track.vx-before))/elapsed;
   }
 }
 track.panSpeed=prior&&camera?(camera.x-prior.eye)/(t-prior.t):0;
 if(camera&&track.k){
   const z=camera.fx/track.k;
   o.depth=round(z);
   o.position=[camera.x+(center-width/2)/track.k,(height/2-d.y)/track.k,z].map(round);
   o.size=[(smaller?prior.w:d.w)/track.k,(smaller?prior.h:d.h)/track.k].map(round);
 }
 track.partial=!!d.partial;
 o.moving=!!track.dynamic;
 track.sample={x:center,y:d.y,w:smaller?prior.w:d.w,h:smaller?prior.h:d.h,eye:camera?.x,t};
 return o;
}
function layers(rows){
 const z=rows.map(o=>o.depth).filter(z=>z>0);
 const near=Math.min(...z),far=Math.max(...z);
 if(far<=near*1.1)return;
 for(const o of rows)if(o.depth){
   const rank=Math.log(o.depth/near)/Math.log(far/near);
   o.layer=rank<1/3?'foreground':rank>2/3?'background':'midground';
 }
}
function visibility(box,others,width,height){
 if(box.x==null)return {status:'unknown'};
 if(box.x+box.w/2<=0||box.x-box.w/2>=width||box.y+box.h/2<=0||box.y-box.h/2>=height)return {status:'out-of-frame'};
 const blocker=others.filter(o=>o.x!=null&&o.depth&&box.depth>o.depth*1.05&&
   Math.abs(o.x-box.x)<=o.w/2&&Math.abs(o.y-box.y)<=o.h/2).sort((a,b)=>a.depth-b.depth)[0];
 return blocker?{status:'occluded',by:blocker.id}:{status:'visible'};
}
function forecast(track,action){
 const {x,y,w,h}=track.sample;
 const accel=track.dynamic&&!track.missing&&Math.abs(track.panSpeed-action.dx/action.dt)<.001?track.acceleration:0;
 const panChange=(track.panSpeed??0)*action.dt-action.dx;
 if(track.arc&&!action.dx){
   const fit=track.arc,t=track.sample.t-fit.t+action.dt;
   const [cx,cy]=fit.origin.map((n,i)=>round(n+t*(fit.velocity[i]+fit.acceleration[i]*t/2)));
   return {id:track.id,parallaxPrior:null,depth:track.depth??null,w,h,x:cx,y:cy};
 }
 const prior=track.dynamic&&Math.abs(panChange)>.0001?track.sceneShift:null;
 const dx=action.dx&&!track.k&&!track.dynamic?null:((track.vx??0)+accel*action.dt)*action.dt
   -(track.k??0)*action.dx+(prior??0)*panChange;
 return {id:track.id,parallaxPrior:prior?round(prior):null,depth:track.depth??null,w,h,x:dx==null?null:round(x+dx),y:round(y+(track.vy??0)*action.dt)};
}
export function createTracker({targets=[],memory=8,dt=.25,stride=.5,priors=[]}={}){
 const physics=createPhysics({priors});
 const hints=new Map();
 for(const o of targets){
    const types=o.affordances??[];
    if(!Array.isArray(types)||types.length>12||types.some(type=>!kinds.has(type)))throw Error('Invalid physical affordance');
    hints.set(o.label,[...new Set(types)]);
 }
 if(!Number.isInteger(memory)||!bounded(memory,1,30)||!bounded(dt,.001,60)||!bounded(stride,.001,1))throw Error('Invalid memory, timestep or camera stride');
 let count=0,serial=0,tracks=[],dir=1,origin,previous;
 function step(input,action){
   const worldIds=validate(input,action,previous);
   const {width,height,t,detections}=input;
   const observed=[],errors=[],inferred=[];
   const old=new Set(tracks),calibration=[];
   const interval=previous?t-previous.t:null;
   const cadence=bounded(interval,.001,60)?Number(interval.toFixed(6)):dt;
   if(previous&&input.camera&&Math.abs(input.camera.x-previous.x-previous.action.dx)>.001)
     calibration.push('Visual Calibration Rule · camera travel differed from command. Use measured pose for parallax.');
   if(previous&&Math.abs(t-previous.t-previous.action.dt)>.002)
     calibration.push('Visual Calibration Rule · timing changed. Use observed seconds for velocity.');
   const outcomes=interactions(input);
   for(const track of tracks){
     track.projection=forecast(track,{dt:interval,dx:input.camera?input.camera.x-previous.x:0});
   }
   const assigned=associate(tracks,input);
   tracks=[];
   for(const d of detections){
     let track=assigned.get(d);
     if(!track)track={id:d.label+':'+(++serial),label:d.label,worldId:d.worldId,hints:hints.get(d.label)??[]};
     old.delete(track);
     const p=track.forecast;
     const item=measure(track,d,input);
     if(p?.depth&&item.moving&&!item.depth&&!item.partial)
       calibration.push('Visual Calibration Rule · '+track.id+' moved independently. Discard static depth.');
     if(p?.x!=null){
       const pixels=item.partial?null:round(Math.hypot(d.x-p.x,d.y-p.y));
       errors.push({id:track.id,pixels,expected:p.status,actual:'visible'});
       if(item.partial)calibration.push('Visual Calibration Rule · '+track.id+' partly visible. Keep the full extent instead of fitting the fragment.');
       else if(pixels>2)calibration.push('Visual Calibration Rule · '+track.id+' missed by '+pixels+' px. Update motion from '+vector(d.x-p.x,d.y-p.y)+' px residual.');
       else if(p.status!=='visible')calibration.push('Visual Calibration Rule · '+track.id+' remains visible. Revise the predicted '+p.status+' extent.');
     }
     if(d.label==='patch'&&!input.camera&&d.flow&&interval){
       item.vx=track.vx=round(d.flow.x/interval);
       item.vy=track.vy=round(d.flow.y/interval);
       item.moving=!!(d.flow.x||d.flow.y);
     }
     track.tested??={};
     for(const {label,affordance,success} of outcomes)if(d.label===label){
       if((track.tested[affordance]??track.hints.includes(affordance))!==success)
          calibration.push('Visual Calibration Rule · '+track.id+' tested '+affordance+'='+success+'. Prefer this outcome over appearance.');
       track.tested[affordance]=success;
     }
     item.tested={...track.tested};
     item.affordances=item.affordances.filter(a=>!Object.hasOwn(item.tested,a));
     item.reacquired=!!track.missing;
     track.missing=0;
     track.unsupported=false;
     if(!item.partial||item.depth!=null)track.depth=item.depth;
     observed.push(item);
     tracks.push(track);
   }
   observed.sort((a,b)=>Number(b.moving)-Number(a.moving)||Math.hypot(b.vx,b.vy)-Math.hypot(a.vx,a.vy));
   layers(observed);
   for(const s of old){
     // A relabeled world ID already has a new track with fresh interaction evidence.
     if(worldIds.has(s.worldId)||s.label==='patch'||++s.missing>memory||tracks.length>=128)continue;
     const {w,h,x,y}=s.sample,p=s.forecast;
     const box={id:s.id,label:s.label,w,h,x:s.projection.x??x,y:s.projection.y??y,depth:s.depth,missing:s.missing};
     const state=visibility(box,observed,width,height);
     if(state.status==='visible')state.status='unseen';
     if(p.status==='visible'){
       calibration.push('Visual Calibration Rule · '+s.id+' missing at forecast. Retain only a tentative location.');
       errors.push({id:s.id,pixels:null,expected:p.status,actual:'missing'});
     }
     s.unsupported=state.status==='unseen';
     inferred.push({...box,...state});
     s.sample={...s.sample,x:box.x,y:box.y,t,eye:input.camera?.x};
     tracks.push(s);
   }
   if(!action){
     const camera=input.camera;
     if(camera)origin??=camera.x;
     const empty=!observed.length;
     const missing=inferred.some(o=>o.status==='out-of-frame'&&o.missing===1);
     const seeking=inferred.some(o=>o.status==='occluded');
     if(camera&&Math.abs(camera.x-origin)>=stride*8)dir=Math.sign(origin-camera.x);
     else if(count&&!seeking&&(missing||empty&&tracks.length))dir*=-1;
     const probe=!count||!camera||empty&&!tracks.length;
     action={dx:probe?0:dir*stride,dt:camera?dt:cadence,reason:probe?'measure motion':seeking?'reveal occluded region':
       missing||empty?'recover tracks':'measure parallax'};
   }
   // A moving track has no reliable triangulated depth. Use the median scene disparity
   // only for the change in pan, since its velocity already includes the preceding pan.
   const scale=tracks.filter(s=>s.k&&!s.dynamic&&!s.missing&&!s.partial).map(s=>s.k).sort((a,b)=>a-b);
   const mid=Math.floor(scale.length/2);
   const prior=scale.length?(scale[mid]+scale[Math.floor((scale.length-1)/2)])/2:null;
   for(const s of tracks)s.sceneShift=prior;
   const physical=physics.observe({observed,t,width,height,action,flow:input.flow,camera:input.camera});
   calibration.push(...physical.calibration);
   for(const s of tracks){
     if(s.missing&&input.camera?.x===previous?.x)continue;
     const m=physical.motions.find(m=>m.id===s.id&&m.space==='screen');
     s.arc=m?.acceleration[1]?{...m,t,origin:[s.sample.x,s.sample.y]}:null;
   }
   const predictions=tracks.map(s=>s.forecast=forecast(s,action));
   previous={t,width,height,x:input.camera?.x,fx:input.camera?.fx,action:{...action}};
   const surfaces=predictions.filter((p,i)=>!tracks[i].missing);
   for(const [i,p] of predictions.entries()){
     Object.assign(p,visibility(p,surfaces,width,height));
     if(p.status==='visible'&&tracks[i].unsupported)p.status='unseen';
   }
   const result={frame:++count,t,width,height,flow:input.flow??null,
     camera:input.camera?{x:input.camera.x,fx:input.camera.fx}:null,
     observed,inferred,calibration,errors,action,predictions:action.stop?[]:predictions};
   const lines=describe(result);
   if(physical.inferences.length)lines[1]+=' · '+physical.inferences.join(' · ');
   if(physical.predictions.length)lines[2]+=' · '+physical.predictions.join(' · ');
   return structuredClone({...result,physics:physical,lines});
 }
 return {step};
}
