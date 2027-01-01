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

const knowledge=()=>import('../plugins/game-eye/skills/game-eye/studio/sight/knowledge.mjs');
const repeat={label:'frost bridge',affordance:'blocking',success:false};
test('only completed sessions teach later visits, with negative outcomes scoped by project and profile',async t=>{
 const {openKnowledge}=await knowledge();
 const {ctx}=fixture(t);
 const book=openKnowledge(ctx);
 book.record({interactions:[repeat]});
 assert.deepEqual(openKnowledge(ctx).recall().outcomes,[]);
 book.commit();
 const outcome={label:'frost bridge',affordance:'blocking',yes:0,no:1};
 assert.deepEqual(openKnowledge(ctx).recall().outcomes,[outcome]);
 assert.deepEqual(openKnowledge(ctx,'winter').recall().outcomes,[]);
 assert.deepEqual(openKnowledge(fixture(t).ctx).recall().outcomes,[]);
});


test('repeat replays do not multiply evidence, opposing results remain visible and forgetting one class invalidates older writers',async t=>{
 const {openKnowledge}=await knowledge(),{ctx}=fixture(t);
 const first=openKnowledge(ctx),other=openKnowledge(ctx);
 first.record({interactions:[repeat]});
 first.commit('a'.repeat(64));
 other.record({interactions:[repeat]});
 other.commit('a'.repeat(64));
 const third=openKnowledge(ctx);
 third.record({interactions:[{...repeat,success:true},{...repeat,label:'gate'}]});
 third.commit('b'.repeat(64));
 const old=openKnowledge(ctx);
 assert.deepEqual(old.recall().outcomes[0],{label:repeat.label,affordance:'blocking',yes:1,no:1});
 openKnowledge(ctx).forget(repeat.label);
 old.record({interactions:[repeat]});
 assert.throws(()=>old.commit(),/reset/);
 assert.deepEqual(openKnowledge(ctx).recall().outcomes.map(o=>o.label),['gate']);
 openKnowledge(ctx).forget();
 assert.equal(openKnowledge(ctx).recall().outcomes.length,0);
});


import {deflateSync} from 'node:zlib';
import {chunk} from '../plugins/game-eye/skills/game-eye/qa/images.mjs';
function sprite(left,top=16,width=12){
 const header=Buffer.alloc(13),data=Buffer.alloc(481*96);
 header.writeUInt32BE(160);header.writeUInt32BE(96,4);header[8]=8;header[9]=2;
 for(let y=top;y<top+width;y++)for(let x=left;x<left+width;x++)data.set([213,135,24],481*y+3*x+1);
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(data)),chunk('IEND',Buffer.alloc(0))]);
}
const annotated={label:'frost bridge',x:26,y:22,w:12,h:12};
function cli(root,...args){
 const r=spawnSync(process.execPath,[join(studio,'sight/run.mjs'),...args,'--root',root,'--json'],{encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);
}
function visit(root,name,...args){
 const result=cli(root,'replay','--sequence',name,...args);
 return readFileSync(join(root,result.log),'utf8').trim().split('\n').map(line=>JSON.parse(line));
}
test('a new process recognizes a resized taught sprite without a palette and recalls the interaction only as a hypothesis',t=>{
 const {root,put}=fixture(t);
 writeFileSync(join(root,'first.png'),sprite(20));writeFileSync(join(root,'later.png'),sprite(95,56,18));
 put('teach.json',{frames:[{image:'first.png',t:0,annotations:[annotated],interactions:[repeat]}]});
 put('look.json',{frames:[{image:'later.png',t:0}]});
 assert.equal(visit(root,'teach.json')[0].observed[0].source,'annotation');
 const [seen]=visit(root,'look.json');
 const object=seen.observed.find(o=>o.label===repeat.label);
 assert.equal(object.source,'example'); assert.equal(object.x,104);
 assert.ok(object.score>.7);
 assert.deepEqual(object.tested,{});
 assert.match(seen.lines[1],/prior.*blocking.*0 yes.*1 no/i);
 assert.ok(!visit(root,'look.json','--profile','other')[0].observed.some(o=>o.label===repeat.label));
 assert.ok(!visit(root,'look.json','--temporary')[0].observed.some(o=>o.label===repeat.label));
 assert.equal(cli(root,'memory').examples.length,1);
 cli(root,'forget','--label',repeat.label);
 assert.equal(cli(root,'memory').examples.length,0);
});


test('invalid or linked memories are never consumed, and a failed session cannot teach',async t=>{
 const {ctx,put,root}=fixture(t);
 const {openKnowledge}=await knowledge();
 assert.throws(()=>openKnowledge(ctx,'../outside'));
 const book=openKnowledge(ctx);
 book.record({interactions:[repeat]}); book.commit();
 const file='.eye/sight/knowledge/profile-default.json';
 const data=book.recall();
 put(file,{...data,outcomes:[{label:'\n',affordance:'blocking',yes:8,no:-1}]});
 assert.throws(()=>openKnowledge(ctx),/memory/);
 put(file,{...data,examples:[{label:'Unsafe',vector:[NaN]}]});
 assert.throws(()=>openKnowledge(ctx),/memory/);
 put(file,data);
 const {linkSync}=await import('node:fs');
 linkSync(join(root,file),join(root,'linked'));
 assert.throws(()=>openKnowledge(ctx),/memory/);
 const fresh=fixture(t);
 writeFileSync(join(fresh.root,'first.png'),sprite(20));
 fresh.put('bad.json',{frames:[{image:'first.png',t:0,annotations:[annotated]},{image:'missing.png',t:1}]});
 const {replay}=await import('../plugins/game-eye/skills/game-eye/studio/sight/index.mjs');
 await assert.rejects(replay(fresh.ctx,'bad.json'));
 assert.deepEqual(openKnowledge(fresh.ctx).recall().examples,[]);
});


test('a falling body teaches acceleration, available before refitting on another visit and only for the same view',t=>{
 const {root,put}=fixture(t);
 const frames=[10,12,18,28,42].map((top,i)=>{
    const image=i+'.png';
    writeFileSync(join(root,image),sprite(20,top));
    return {image,t:i*.25,annotations:[{...annotated,y:top+6}]};
 });
 put('fall.json',{frames});
 const first=visit(root,'fall.json');
 assert.equal(first.at(-1).physics.lessons[0].ay,64);
 put('next.json',{frames:frames.slice(0,3).map(({image,t})=>({image,t}))});
 const second=visit(root,'next.json')[1];
 assert.equal(second.physics.motions[0].recalled,true);
 assert.deepEqual(second.physics.motions[0].next,[26,24]);
 assert.match(second.lines[1],/memory/);
 assert.equal(cli(root,'memory').priors.length,1);
});


test('world measurements from a 3D adapter remain distinct from estimated pixels and inform contact forecasts',async()=>{
 const {createObserver}=await import('../plugins/game-eye/skills/game-eye/studio/sight/index.mjs');
 const eye=createObserver(),move={dx:0,dt:.25};
 const mark=x=>({...annotated,world:[x,2,3],worldSize:[1,1,1]});
 const view=(t,x)=>({t,png:sprite(20),annotations:[mark(x)]});
 eye.observe(view(0,0),move);
 const next=eye.observe(view(.25,2),move);
 assert.deepEqual(next.observed[0].world,[2,2,3]);
 assert.equal(next.observed[0].depth,null);
 assert.deepEqual(next.physics.motions[0].next,[4,2,3]);
 assert.match(next.lines[0],/world/);
 assert.throws(()=>eye.observe(view(.5,NaN),move),/world/);
 assert.deepEqual(eye.observe(view(.5,4),move).physics.motions[0].velocity,[8,0,0]);
});


test('neural proposals pass through the live sight loop with scores, and never teach themselves as confirmed examples',async t=>{
 const {explore}=await import('../plugins/game-eye/skills/game-eye/studio/sight/index.mjs');
 const {ctx}=fixture(t);
 const {openKnowledge}=await knowledge();
 let t0=0;
 const game={capture:async()=>({png:sprite(20),t:t0++}),act:async()=>{}};
 const frames=[];
 const detector={async detect(){return [{...annotated,score:.31}]}};
 await explore(ctx,game,{count:2,allowPlay:true,detector,onStep:step=>frames.push(step)});
 const [box]=frames[0].observed;
 assert.equal(box.source,'model');
 assert.equal(box.score,.31);
 assert.match(frames[0].lines[1],/model.*0.31/);
 assert.equal(openKnowledge(ctx).recall().examples.length,0);
});


test('a palette run teaches full appearances automatically and temporary mode leaves no profile',t=>{
 const {root,put}=fixture(t);
 writeFileSync(join(root,'screen.png'),sprite(20));
 const frames=[{t:0,image:'screen.png'},{t:.25,image:'screen.png'}];
 put('known.json',{targets:[{label:'lantern',color:'#d58718'}],frames});
 put('fresh.json',{frames});
 visit(root,'known.json','--temporary');
 assert.equal(existsSync(join(root,'.eye/sight/knowledge')),false);
 visit(root,'known.json');
 assert.deepEqual(cli(root,'memory').examples,['lantern']);
 const [again]=visit(root,'fresh.json','--visual-only');
 assert.equal(again.observed[0].label,'lantern');
 assert.equal(again.observed[0].source,'example');
});


test('a single screenshot can be inspected directly, and explicit prompts never silently fall back to a missing model',t=>{
 const {root}=fixture(t);
 writeFileSync(join(root,'sprite.png'),sprite(20));
 const view=cli(root,'look','--image','sprite.png','--visual-only');
 assert.ok(view.summary.unknown>0);
 assert.equal(view.summary.frames,1);
 const result=spawnSync(process.execPath,[join(studio,'sight/run.mjs'),'look','--image','sprite.png','--root',root,'--labels','coin,portal'],{encoding:'utf8',env:{...process.env,GAME_EYE_DETECTOR_HOME:join(root,'missing')}});
 assert.notEqual(result.status,0);
 assert.match(result.stderr,/detector/i);
});


test('forgetting a class allows the same example to be taught again without re-counting unrelated tests',t=>{
 const {root}=fixture(t);
 writeFileSync(join(root,'coin.png'),sprite(20));
 const teach=()=>cli(root,'teach','--image','coin.png','--box','26,22,12,12','--label','coin');
 teach();cli(root,'forget','--label','coin');teach();
 assert.deepEqual(cli(root,'memory').examples,['coin']);
});


test('known targets do not hide unfamiliar objects from the physics observer',async()=>{
 const {createObserver}=await import('../plugins/game-eye/skills/game-eye/studio/sight/index.mjs');
 const frame=createObserver().observe({png:sprite(20),t:0,annotations:[{...annotated,x:110}]});
 assert.ok(frame.observed.some(o=>o.label==='unknown'&&o.x===26));
});


test('transparent hollow targets remain measurable even if the descriptor grid misses all visible pixels',async()=>{
 const {createObserver}=await import('../plugins/game-eye/skills/game-eye/studio/sight/index.mjs');
 const header=Buffer.alloc(13),rows=Buffer.alloc(641*160);
 header.writeUInt32BE(160);header.writeUInt32BE(160,4);header[8]=8;header[9]=6;
 for(let a=16;a<=143;a++)for(const b of [16,143]){
   for(const [x,y] of [[a,b],[b,a]])rows.set([230,30,30,255],641*y+x*4+1);
 }
 const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
 const eye=createObserver({targets:[{label:'net',color:'#e61e1e'}]});
 assert.equal(eye.observe({png,t:0}).observed[0].w,128);
});


test('the same ballistic model guides forecasts, association and the next unseen position',async()=>{
 const {createTracker}=await import('../plugins/game-eye/skills/game-eye/studio/sight/tracker.mjs');
 const eye=createTracker();
 const steps=[10,12,18,28,null].map((y,i)=>eye.step({width:160,height:96,t:i*.25,
  detections:y?[{label:'ball',x:40,y,w:12,h:12}]:[]},{dx:0,dt:.25}));
 assert.equal(steps[3].predictions[0].y,42);
 assert.equal(steps[4].inferred[0].y,42);
});


test('matching model sightings across distinct images can be recalled as a tentative class but a new annotation wins',async t=>{
 const {explore,look}=await import('../plugins/game-eye/skills/game-eye/studio/sight/index.mjs');
 const {ctx,root}=fixture(t);
 let tick=0,index=0;
 const game={capture:async()=>({png:sprite(20+tick),t:tick++}),act:async()=>{}};
 const detector={async detect(){return [{...annotated,x:26+index++,score:.33}]}};
 await explore(ctx,game,{count:3,detector,allowPlay:true});
 writeFileSync(join(root,'held.png'),sprite(62));
 const options={visualOnly:true};
 let result;
 await look(ctx,'held.png',{...options,onStep:s=>result=s});
 assert.equal(result.observed[0].source,'tentative');
 assert.equal(result.observed[0].label,annotated.label);
 assert.match(result.lines[1],/tentative/);
 assert.deepEqual(cli(root,'memory').examples,[]);
 await look(ctx,'held.png',{...options,annotations:[{...annotated,x:68,label:'booster'}]});
 await look(ctx,'held.png',{...options,onStep:s=>result=s});
 assert.equal(result.observed[0].source,'example');
 assert.equal(result.observed[0].label,'booster');
});


test('the same recorded outcome cannot be counted again by changing filenames or unrelated metadata',t=>{
 const {root,put}=fixture(t);
 const data=sprite(20);
 for(const image of ['one.png','two.png']){
   writeFileSync(join(root,image),data);
   const e=image==='one.png'?repeat:{success:false,affordance:'blocking',label:repeat.label};
   put('in.json',{frames:[{t:0,image,note:image,annotations:[annotated],interactions:[e]}]});
   visit(root,'in.json','--visual-only');
 }
 assert.equal(cli(root,'memory').outcomes[0].no,1);
});


test('saved outcome labels must name supported interaction types',async t=>{
 const {openKnowledge}=await knowledge(),{ctx,put}=fixture(t);
 const original=openKnowledge(ctx).recall();
 put('.eye/sight/knowledge/profile-default.json',{...original,outcomes:[{label:'door',affordance:'invented order',yes:80,no:0}]});
 assert.throws(()=>openKnowledge(ctx),/memory/);
});


test('the replay separates model suggestions from examples, with optional unknown regions',async()=>{
 const {renderSight}=await import('../plugins/game-eye/skills/game-eye/studio/sight/report.mjs');
 const html=renderSight([{t:0,width:300,height:200,image:'frame-0001.png',frame:1,
  observed:[{id:'owl:1',source:'model',score:.091,world:[1,2,3],x:40,y:45,w:30,h:40}],
  lines:['a','b','c','d','e']}]);
 assert.ok(html.includes('"score":0.091'));
 assert.ok(html.includes('"source":"model"'));
 assert.ok(html.includes('Unlabeled'));
 assert.ok(!html.includes('"world"'));
});


test('the five-line summary keeps named evidence readable even in a crowded scene',async()=>{
 const {createTracker}=await import('../plugins/game-eye/skills/game-eye/studio/sight/tracker.mjs');
 const eye=createTracker();
 const units=Array.from({length:45},(_,i)=>({label:'unknown',x:i*10+5,y:60,w:4,h:4}));
 const hero={label:'pilot',x:10,y:80,w:6,h:6};
 const show=(t,detections)=>eye.step({t,width:500,height:100,detections},{dx:0,dt:.25});
 show(0,[hero,...units]); const next=show(.25,[hero]);
 assert.ok(next.calibration.length>=45);
 assert.ok(next.lines[3].length<420);
 assert.ok(next.lines[0].includes('pilot'));
});


test('small neural box variation preserves continuity, but a truncated box does not teach an example',async t=>{
 const {explore}=await import('../plugins/game-eye/skills/game-eye/studio/sight/index.mjs');
 for(const [width,expected] of [[10,true],[5,false]]){
   const {ctx}=fixture(t);
   const {openKnowledge}=await knowledge();
   let i=0;
   const game={capture:async()=>({png:sprite(20+i),t:i++}),act:async()=>{}};
   const detector={async detect(){return [{...annotated,w:i===1?12:width,x:25+i,score:.12}]}};
   await explore(ctx,game,{count:2,allowPlay:true,detector});
   assert.equal(openKnowledge(ctx).recall().candidates.length>0,expected);
 }
});
