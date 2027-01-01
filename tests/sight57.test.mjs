import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,mkdirSync,readdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {inspect} from '../plugins/game-eye/skills/game-eye/studio/inspect.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
const studio=fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/',import.meta.url));
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'eye5-'));
 t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:6}));
 const put=(name,data)=>{const f=join(root,name);mkdirSync(dirname(f),{recursive:true});writeFileSync(f,typeof data==='string'?data:JSON.stringify(data))};
 return {root,ctx:workspaceContext(root),put,read:name=>JSON.parse(readFileSync(join(root,name),'utf8'))};
}
const sight=()=>import('../plugins/game-eye/skills/game-eye/studio/sight/tracker.mjs');
const box=(label,x,y=80,w=18,h=22)=>({label,x,y,w,h,area:w*h});
function frame(t,x,...detections){return {t,width:400,height:200,camera:{x,fx:200},detections}}
const move=dx=>({dx,dt:.25});

test('a first observation gives pixel bounds, defers depth and publishes five ordered lines before the next observation',async()=>{
 const {createTracker}=await sight();
 const eye=createTracker({targets:[{label:'stone',affordances:['blocking']}]});
 const step=eye.step(frame(0,0,box('stone',210)),move(.5));
 assert.deepEqual(step.lines.map(s=>s.split(':')[0]),['[OBSERVED]','[INFERRED]','[PREDICTION]','[CALIBRATION]','[ACTION]']);
 assert.match(step.lines[0],/210/);
 assert.match(step.lines[1],/blocking/);
 assert.doesNotMatch(step.lines[0],/blocking|depth=/);
 assert.equal(step.observed[0].layer,'unknown');
 assert.equal(step.observed[0].depth,null);
 assert.equal(step.predictions[0].x,null);
 assert.match(step.lines[2],/left/i);
 assert.equal(step.lines[3],'[CALIBRATION]: None');
 assert.deepEqual(step.action,move(.5));
});

test('calibrated translation infers camera-space position, extent and layer order and predicts parallax without future pixels',async()=>{
 const eye=(await sight()).createTracker();
 const scene=(t,x)=>frame(t,x,box('wall',170-50*x,80,40,60),box('vase',110-25*x),box('lamp',260-10*x));
 eye.step(scene(0,0),move(0));
 const first=eye.step(scene(.25,0),move(.5));
 const step=eye.step(scene(.5,.5),move(.5));
 const near=step.observed.find(o=>o.label==='wall');
 assert.equal(near.id,first.observed[0].id);
 assert.equal(near.depth,4);
 assert.deepEqual(near.position,[-.6,.4,4]);
 assert.deepEqual(near.size,[.8,1.2]);
 assert.equal(near.layer,'foreground');
 assert.equal(step.observed.find(o=>o.label==='lamp').layer,'background');
 assert.equal(step.observed.find(o=>o.label==='vase').layer,'midground');
 const p=step.predictions.find(p=>p.id===near.id);
 assert.equal(p.x,120);
 const was=JSON.stringify(step);
 const next=eye.step(scene(.75,1),move(-.5));
 assert.equal(next.errors.find(e=>e.id===near.id).pixels,0);
 assert.equal(next.predictions.find(p=>p.id===near.id).x,145);
 assert.equal(JSON.stringify(step),was);
 assert.match(step.lines[1],/foreground/);
});

test('only a nearer known silhouette supports inferred occlusion, with hidden motion, reappearance, exit and expiry',async()=>{
 const eye=(await sight()).createTracker({memory:2});
 const view=(t,x,show=true)=>frame(t,x,box('post',260-80*x,80,40,55),...(show?[box('key',205-25*x)]:[]));
 eye.step(view(0,0),move(.5));
 const b=eye.step(view(.25,.5),move(.5));
 const id=b.observed.find(o=>o.label==='key').id;
 assert.equal(b.predictions.find(p=>p.id===id).status,'occluded');
 const hidden=eye.step(view(.5,1,false),move(.5));
 assert.equal(hidden.observed.length,1);
 assert.equal(hidden.inferred[0].id,id);
 assert.equal(hidden.inferred[0].status,'occluded');
 assert.equal(hidden.inferred[0].x,180);
 assert.match(hidden.lines[1],/occluded.*post/);
 assert.doesNotMatch(hidden.lines[0],/key/);
 const reveal=eye.step(view(.75,1.5),move(.5));
 assert.ok(reveal.observed.some(o=>o.id===id&&o.reacquired));
 assert.equal(reveal.inferred.length,0);
 assert.equal(eye.step(frame(1,2),move(.5)).inferred.find(o=>o.id===id).status,'unseen');
 eye.step(frame(1.25,2.5),move(.5));
 assert.equal(eye.step(frame(1.5,3),move(.5)).inferred.length,0);
 const edge=(await sight()).createTracker();
 edge.step(frame(0,0,box('orb',25)),move(.5));
 edge.step(frame(.25,.5,box('orb',5)),move(.5));
 assert.equal(edge.step(frame(.5,1),move(0)).inferred[0].status,'out-of-frame');
});

test('a moving hazard turning without camera motion teaches the next forecast, without claiming a false depth',async()=>{
 const eye=(await sight()).createTracker();
 const at=(i,x)=>eye.step(frame(i*.25,0,box('rock',55),box('bird',x)),move(0));
 const a=at(0,90);
 const b=at(1,110);
 assert.equal(b.observed[0].label,'bird');
 assert.equal(b.observed[0].vx,80);
 assert.equal(b.predictions.find(p=>p.id===b.observed[0].id).x,130);
 assert.match(b.lines[1],/moving/);
 const c=at(2,90);
 assert.equal(c.observed[0].depth,null);
 assert.match(c.lines[3],/Visual Calibration Rule.*bird.*40/);
 assert.equal(c.predictions.find(p=>p.id===c.observed[0].id).x,70);
 const d=at(3,70);
 assert.equal(d.lines[3],'[CALIBRATION]: None');
 assert.equal(a.observed[0].vx,null);
});

test('flow disambiguates repeated marks after the order flips, hidden state never counts as a velocity sample, and clipping keeps the full extent',async()=>{
 const eye=(await sight()).createTracker();
 const start=eye.step(frame(0,0,box('gem',80),box('gem',110)),move(0));
 const next=eye.step(frame(.25,0,{...box('gem',94),flow:{x:-16,y:0}},{...box('gem',96),flow:{x:16,y:0}}),move(0));
 assert.equal(next.observed.find(o=>o.x===94).id,start.observed[1].id);
 assert.equal(next.observed.find(o=>o.x===96).id,start.observed[0].id);
 const wall=(await sight()).createTracker();
 wall.step(frame(0,0,box('coin',180)),move(.5));
 wall.step(frame(.25,.5,box('coin',160)),move(.5));
 const clipped=wall.step(frame(.5,1,box('coin',146,80,6)),move(.5));
 assert.equal(clipped.observed[0].partial,true);
 assert.equal(clipped.observed[0].w,6);
 assert.equal(clipped.predictions[0].w,18);
 assert.equal(clipped.predictions[0].x,120);
 assert.equal(wall.step(frame(.75,1.5),move(.5)).observed.length,0);
 const again=wall.step(frame(1,2,box('coin',100)),move(.5));
 assert.equal(again.observed[0].depth,5);
 assert.equal(again.observed[0].vx,null);
});

test('a stationary probe measures motion, a partial view preserves the learned camera model, and lost targets trigger a recovery move',async()=>{
 const eye=(await sight()).createTracker();
 const view=(t,x,dx,width=48)=>frame(t,x,box('parcel',dx,80,width,52),box('fly',70+60*t,30));
 assert.equal(eye.step(view(0,0,200)).action.dx,0);
 assert.equal(eye.step(view(.25,0,200)).action.dx,.5);
 const turn=eye.step(view(.5,.5,166,44));
 assert.equal(turn.observed.find(o=>o.label==='parcel').partial,true);
 assert.equal(turn.predictions.find(p=>p.id.startsWith('parcel')).w,48);
 assert.equal(turn.predictions.find(p=>p.id.startsWith('fly')).x,115);
 const look=eye.step(view(.75,1,120,16));
 assert.equal(look.predictions.find(p=>p.id.startsWith('parcel')).x,104);
 const lost=eye.step(frame(1,1.5));
 assert.equal(lost.action.dx,-.5);
});

test('interaction outcomes calibrate only the observed instance and remain separate from visual hypotheses',async()=>{
 const {createTracker}=await sight();
 const eye=createTracker({targets:[{label:'silhouette',affordances:['blocking','climbable']}]});
 const see=(t)=>frame(t,0,box('silhouette',120));
 eye.step(see(0),move(0));
 const r=eye.step({...see(.25),interactions:[{label:'silhouette',affordance:'blocking',success:false}]},move(0));
 assert.match(r.lines[3],/Visual Calibration Rule.*blocking/);
 assert.deepEqual(r.observed[0].affordances,['climbable']);
 const next=eye.step(see(.5),move(0));
 assert.equal(next.observed[0].tested.blocking,false);
 assert.match(next.lines[0],/blocking=false/);
 assert.throws(()=>eye.step({...frame(.75,0),interactions:[{label:'silhouette',affordance:'blocking',success:true}]},move(0)),/visible/);
});

test('invalid time, optics and unsafe camera commands cannot advance state, and missed camera motion revises the next prediction',async()=>{
 const {createTracker}=await sight();
 const eye=createTracker();
 const first=frame(0,0,box('gem',160));
 eye.step(first,move(.5));
 assert.throws(()=>eye.step(first,move(0)),/time/);
 assert.throws(()=>eye.step({...first,t:.25,camera:{x:.5,fx:210}},move(0)),/optics/);
 assert.throws(()=>eye.step({...first,t:.25},move(20)),/action/);
 const actual=eye.step({...first,t:.25},move(0));
 assert.equal(actual.frame,2);
 assert.match(actual.lines[3],/camera/i);
 assert.equal(actual.observed[0].depth,null);
 assert.throws(()=>eye.step(frame(.5,0,box('bad',NaN)),move(0)),/detection/);
 assert.throws(()=>createTracker({memory:Infinity}),/memory/);
});

import {deflateSync} from 'node:zlib';
import {chunk} from '../plugins/game-eye/skills/game-eye/qa/images.mjs';
const pixelTargets=[{label:'parcel',color:'#ffaa11',affordances:['grabbable']}];
function png(left){
 const header=Buffer.alloc(13),data=Buffer.alloc(301*50);
 header.writeUInt32BE(100);header.writeUInt32BE(50,4);header[8]=8;header[9]=2;
 if(left!=null)for(let y=15;y<27;y++)for(let x=left;x<left+10;x++)data.set([255,170,17],301*y+3*x+1);
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(data)),chunk('IEND',Buffer.alloc(0))]);
}

test('an active session saves the current forecast before applying any command and closes on an interrupted capture',async t=>{
 const {ctx,root}=fixture(t);
 const {explore}=await import('../plugins/game-eye/skills/game-eye/studio/sight/index.mjs');
 const order=[];
 let i=0,x=0,ready;
 const game={targets:pixelTargets,
  async capture(){order.push('see');return {png:png(60-x*10),camera:{x,fx:100},t:i++*.25,hidden:[{id:'invisible NPC'}]}},
  async act(a){assert.ok(ready);ready=false;order.push('act');x+=a.dx},
  async close(){order.push('close')}};
 await assert.rejects(explore(ctx,game,{count:3}),/allow-play/);
 const result=await explore(ctx,game,{allowPlay:true,count:4,onStep(r,path){
  assert.ok(existsSync(join(root,path,'steps.jsonl')));
  assert.ok(readFileSync(join(root,path,'steps.jsonl'),'utf8').includes(r.lines[2]));
  assert.ok(!JSON.stringify(r).includes('invisible NPC'));
  ready=true;order.push('predict');
 }});
 assert.equal(order.join(' '),'see predict act see predict act see predict act see predict close');
 const records=readFileSync(join(root,result.path,'steps.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line));
 assert.equal(records[2].predictions[0].x,55);
 assert.equal(records[3].action.stop,true);
 assert.ok(existsSync(join(root,result.path,'index.html')));
 await assert.rejects(explore(ctx,{...game,capture(){throw Error('test stop')}},{allowPlay:true,count:3}),/test stop/);
 assert.deepEqual(order.slice(-2),['close','close']);
});

const cli=join(studio,'sight/run.mjs');
test('a real 3D bench loses the parcel behind the pillar for three steps and recovers the same track using pixels', {skip:!process.env.GAME_EYE_LIBS,timeout:70000},t=>{
 const {root}=fixture(t);
 const run=(...args)=>spawnSync(process.execPath,[cli,'bench','--root',root,...args],{timeout:60000,encoding:'utf8'});
 assert.match(run().stderr,/allow-play/);
 const result=run('--allow-play','--json');
 assert.equal(result.status,0,result.stderr);
 const {path,summary}=JSON.parse(result.stdout);
 const steps=readFileSync(join(root,path,'steps.jsonl'),'utf8').trim().split('\n').map(v=>JSON.parse(v));
 assert.equal(summary.frames,11);
 assert.ok(summary.corrections>0&&summary.comparisons>0);
 const cache=steps[0].observed.find(o=>o.label==='cache');
 const occluded=steps.filter(s=>s.inferred.some(o=>o.id===cache.id&&o.status==='occluded'&&o.by?.startsWith('pillar:')));
 assert.equal(occluded.length,3);
 assert.ok(occluded.every(s=>!s.observed.some(o=>o.label==='cache')));
 assert.ok(steps.some(s=>s.observed.some(o=>o.id===cache.id&&o.reacquired)));
 assert.ok(steps.some(s=>s.calibration.some(rule=>rule.includes('drone'))));
 assert.ok(steps.some(s=>s.observed.some(o=>o.label==='pillar'&&Math.abs(o.depth-5)<.12)));
 assert.ok(steps.some(s=>s.observed.some(o=>o.label==='cache'&&Math.abs(o.depth-10)<.3)));
});

test('a Studio screenshot plan measures the stream without executing inputs or reading future camera poses',async t=>{
 const {root,put}=fixture(t);
 const frames=[0,1,2].map(i=>({image:'f'+i+'.png',t:.25*i,camera:{x:.5*i,fx:100}}));
 const source={targets:pixelTargets,frames};
 for(const [i,row] of frames.entries())writeFileSync(join(root,row.image),png(60-5*i));
 put('game.json',source);
 const report=await inspect(root,{modules:{sight:{sequence:'game.json'}}});
 assert.equal(report.gate.pass,true);
 assert.equal(report.results.sight.summary.tracks,1);
 const folder=join(root,'.eye/studio',report.id,'sight');
 const events=readFileSync(join(folder,'steps.jsonl'),'utf8').trim().split('\n').map(s=>JSON.parse(s));
 assert.equal(events[0].action.dx,0);
 assert.equal(events[0].predictions[0].x,65);
 assert.equal(events[1].errors[0].pixels,5);
 assert.ok(existsSync(join(folder,'index.html')));
 const result=spawnSync(process.execPath,[cli,'replay','--root',root,'--sequence','game.json'],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 assert.equal(result.stdout.match(/\[PREDICTION\]:/g).length,3);
 assert.match(result.stdout,/\[ACTION\]: Stop capture/);
 frames[0].image='../outside.png';put('game.json',source);
 const denied=await inspect(root,{modules:{sight:{sequence:'game.json'}}});
 assert.equal(denied.gate.pass,false);
});

test('screen flow learns cadence from past frames only, avoids ghost patches and distinguishes screen motion from 3D movement',async()=>{
 const {createTracker}=await sight();
 const eye=createTracker();
 const read=(t,list)=>eye.step({width:800,height:600,t,detections:list,flow:t?{x:-12,y:0,samples:13}:null});
 const patch=x=>({...box('patch',x,90,9,9),flow:{x:-12,y:0}});
 read(0,[patch(350)]);
 const b=read(.048,[patch(338),patch(500)]);
 assert.equal(b.action.dt,.048);
 assert.equal(b.predictions.find(p=>p.id===b.observed.find(o=>o.x===500).id).x,488);
 assert.match(b.lines[0],/flow.*-12/i);
 const c=read(.096,[patch(326)]);
 assert.equal(c.inferred.length,0);
 assert.equal(c.observed[0].depth,null);
 assert.equal(c.calibration.length,0);
});

test('unexpected movement invalidates a static parallax model and later acceleration improves the next prediction',async()=>{
 const eye=(await sight()).createTracker();
 const see=(t,x,p)=>eye.step(frame(t,x,box('orb',p)),move(0));
 eye.step(frame(0,0,box('orb',150)),move(.5));
 assert.equal(see(.25,.5,130).observed[0].depth,5);
 const moving=see(.5,.5,140);
 assert.equal(moving.observed[0].depth,null);
 assert.match(moving.lines[3],/depth/);
 const faster=see(.75,.5,155);
 assert.ok(faster.predictions[0].x>170&&faster.predictions[0].x<=175);
 assert.ok(see(1,.5,175).errors[0].pixels<5);
});

test('a blocked camera move cannot push an unseen object off screen or keep promising it will appear',async()=>{
 const eye=(await sight()).createTracker();
 eye.step(frame(0,0,box('parcel',80)),move(.5));
 const plan=eye.step(frame(.25,.5,box('parcel',40)),move(1));
 const now=eye.step(frame(.5,.5),move(0));
 assert.equal(plan.predictions[0].x,-40);
 assert.equal(now.inferred[0].x,40);
 assert.equal(now.inferred[0].status,'unseen');
 assert.equal(now.predictions[0].status,'unseen');
 assert.match(now.lines[3],/camera/);
});

test('rejecting a frame leaves visual flow on the previous accepted image',async()=>{
 const {createObserver}=await import('../plugins/game-eye/skills/game-eye/studio/sight/index.mjs');
 const eye=createObserver({targets:pixelTargets});
 eye.observe({png:png(40),t:0});
 assert.throws(()=>eye.observe({png:png(52),t:0}),/time/);
 const step=eye.observe({png:png(40),t:.25});
 assert.ok(step.flow?.samples>0);
 assert.equal(step.flow.x,0);
});

test('strict inspection requires multiple matching views and resolves the earlier motion warning',async t=>{
 const {root,put}=fixture(t);
 const plan={modules:{sight:{sequence:'seq.json'}},gate:{blockUnverified:true}};
 const frames=[{image:'first.png',t:0}];
 writeFileSync(join(root,'first.png'),png(30));
 put('seq.json',{targets:pixelTargets,frames});
 const one=await inspect(root,plan);
 assert.equal(one.gate.pass,false);
 frames.push({image:'second.png',t:.25});
 writeFileSync(join(root,'second.png'),png(33));
 put('seq.json',{targets:pixelTargets,frames});
 const two=await inspect(root,plan,{baseline:one.id});
 assert.equal(two.gate.pass,true);
 assert.equal(two.findings.find(f=>f.id==='unverified.motion')?.status,'resolved');
});

test('the sight log cannot attribute an invisible RGB color or animated PNG fallback to a visible target',async()=>{
 const {createObserver}=await import('../plugins/game-eye/skills/game-eye/studio/sight/index.mjs');
 const bytes=png(20);
 const key=Buffer.from([0,255,0,170,0,17]);
 for(const [name,data] of [['tRNS',key],['acTL',Buffer.from([0,0,0,2,0,0,0,0])]]){
   const altered=Buffer.concat([bytes.subarray(0,33),chunk(name,data),bytes.subarray(33)]);
   assert.throws(()=>createObserver({targets:pixelTargets}).observe({png:altered,t:0}),/static RGB/);
 }
});

test('reversing the camera uses measured stationary parallax as a motion prior without assigning depth to a mover',async()=>{
 const eye=(await sight()).createTracker();
 const see=(t,x,action)=>eye.step(frame(t,x,box('wall',170-40*x),box('mover',100+60*t-40*x,35)),move(action));
 see(0,0,0);
 see(.25,0,.5);
 const shift=see(.5,.5,-.5);
 const mover=shift.observed.find(o=>o.label==='mover');
 assert.equal(mover.depth,null);
 const p=shift.predictions.find(p=>p.id===mover.id);
 assert.equal(p.x,145);
 assert.match(shift.lines[1],/parallax prior/);
 const after=see(.75,0,-.5);
 assert.equal(after.errors.find(e=>e.id===mover.id).pixels,0);
});
