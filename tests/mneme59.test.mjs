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

import {DatabaseSync} from 'node:sqlite';
import {openKnowledge} from '../plugins/game-eye/skills/game-eye/studio/sight/knowledge.mjs';
const hit={label:'oak door',affordance:'blocking',success:true};
const dir='.eye/sight/knowledge';
test('Mneme imports a 5.8 profile into a real SQLite database on first change without losing the original',t=>{
 const {ctx,root,put,read}=fixture(t),old={version:1,profile:'main',epoch:0,replays:[],examples:[],outcomes:[{label:'oak door',affordance:'blocking',yes:1,no:0}],priors:[],candidates:[]};
 const path=dir+'/profile-main.json';
 put(path,old);
 const k=openKnowledge(ctx,'main');
 k.record({interactions:[hit]}); k.commit();
 assert.deepEqual(read(path),old);
 const db=new DatabaseSync(join(root,dir,'profile-main.sqlite'),{readOnly:true});
 try{assert.equal(db.prepare('SELECT label FROM entries WHERE kind=?').get('outcomes').label,'oak door')}finally{db.close()}
 assert.equal(openKnowledge(ctx,'main').recall().outcomes[0].yes,2);
});


test('instructions persist until superseded, defects need documentation to resolve, corrections are searchable',t=>{
 const {ctx}=fixture(t);
 const book=openKnowledge(ctx);
 book.remember({kind:'instruction',label:'Fog',text:'Keep horizon visible.'});
 book.remember({kind:'instruction',label:'Fog',text:'Emphasize silhouettes.'});
 book.remember({kind:'defect',label:'Arch',text:'Camera clips through arch.'});
 assert.throws(()=>book.resolve('Arch',''));
 const current=()=>openKnowledge(ctx).recall().experiences;
 assert.equal(current().filter(e=>e.kind==='instruction').length,1);
 assert.ok(current().some(e=>e.kind==='defect'&&!e.resolution));
 book.resolve('Arch','Verified with an orbit in build 5.');
 assert.match(current().find(e=>e.kind==='defect').resolution,/orbit/);
 assert.throws(()=>book.remember({kind:'correction',label:'jump',text:'token=xyz'}));
 book.remember({kind:'correction',label:'jump',text:'Foot no longer slides on landing.'});
 assert.equal(current().find(e=>e.label==='jump').lifetime,'persistent');
 assert.ok(current().every(e=>e.priority>=0&&e.priority<=1));
});


test('lasting identity and transient location expire independently, without reviving old snapshots',t=>{
 const {ctx}=fixture(t);
 const get=()=>openKnowledge(ctx);
 const gate={worldId:'gate-1',label:'oak door',world:[3,2,6]};
 const end=get();
 end.record({interactions:[hit],landmarks:[gate]});end.commit();
 assert.deepEqual(get().recall().landmarks,[gate]);
 get().forgetLocation('oak door');
 assert.equal(get().recall().landmarks.length,0);
 assert.equal(get().recall().outcomes[0].yes,1);
 for(const kind of ['encounter','mission','npc'])get().remember({kind,label:kind,text:'Recorded near crossing.'});
 get().finishScope('encounter');
 assert.deepEqual(get().recall().experiences.map(r=>r.kind),['mission','npc']);
 get().finishScope('mission');
 assert.deepEqual(get().recall().experiences.map(r=>r.kind),['npc']);
});


test('retention weighs all eight signals, routes routine details to short recall and preserves user decisions',async()=>{
 const {scoreMemory,createRetention}=await import('../plugins/game-eye/skills/game-eye/studio/sight/retention.mjs');
 const keys=['recency','frequency','novelty','relevance','confidence','surprise','consequence','importance'];
 for(const name of keys)assert.ok(scoreMemory({[name]:1})>scoreMemory({}));
 const rate=createRetention({experiences:[{label:'Jason flag',priority:1,kind:'instruction',lifetime:'pinned'}]});
 const item=(label,role)=>({id:label,label,role,tested:{},source:'annotation'});
 const frame={t:2,observed:[item('floor','terrain'),item('guard','enemy'),item('box','treasure'),item('merchant','npc'),item('Jason flag')],errors:[]};
 rate(frame);
 assert.deepEqual(frame.observed.map(o=>o.retention.lifetime),['seconds','encounter','mission','persistent','pinned']);
 assert.ok(frame.observed[4].retention.score>frame.observed[0].retention.score);
 assert.deepEqual(Object.keys(frame.observed[0].retention.signals).sort(),keys.sort());
});


import {deflateSync} from 'node:zlib';
import {chunk} from '../plugins/game-eye/skills/game-eye/qa/images.mjs';
import {look,explore,createObserver} from '../plugins/game-eye/skills/game-eye/studio/sight/index.mjs';
function png(){
 const header=Buffer.alloc(13),rows=Buffer.alloc(241*60);
 header.writeUInt32BE(80);header.writeUInt32BE(60,4);header[8]=8;header[9]=2;
 for(let y=15;y<27;y++)for(let x=24;x<36;x++)rows.set([105,40,210],y*241+3*x+1);
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}
const gate={label:'oak door',worldId:'door-10',world:[3,2,6],worldSize:[2,4,1],x:30,y:21,w:12,h:12,role:'treasure'};
test('Mneme uses two spatial grids without retaining an unseen landmark as a current observation',()=>{
 const eye=createObserver({resolution:64});
 const s=eye.observe({png:png(),t:0,annotations:[gate]});
 assert.equal(s.spatial.resolution,64);
 assert.equal(s.observed[0].retention.lifetime,'mission');
 assert.equal(eye.spatial.sample('screen',24,22).label,'oak door');
 assert.equal(eye.spatial.sampleWorld(3,6).visibility,'observed');
 assert.throws(()=>eye.observe({png:png(),t:1,annotations:[gate,gate]}),/worldId/);
 const missing=eye.observe({png:png(),t:1,worldOrigin:[10,10]});
 assert.ok(missing.spatial.remembered>0);
 assert.notEqual(eye.spatial.sampleWorld(3,6).visibility,'observed');
});


test('assistant memory reads never create a folder or write into an existing project',async t=>{
 const {readKnowledge}=await import('../plugins/game-eye/skills/game-eye/studio/sight/knowledge.mjs');
 const {ctx,root}=fixture(t);
 assert.deepEqual(readKnowledge(ctx).experiences,[]);
 assert.ok(!existsSync(join(root,'.eye')));
 openKnowledge(ctx).remember({kind:'npc',label:'pilot',text:'Met near ruins.'});
 assert.equal(readKnowledge(ctx).experiences[0].label,'pilot');
 assert.throws(()=>readKnowledge(ctx,'../escape'));
});


test('the experimental 272 MiB budget includes actual grids and caches repeated detector work under pressure',async t=>{
 const {ctx}=fixture(t),steps=[];
 let calls=0,clock=0;
 const result=await explore(ctx,{capture:async()=>({png:png(),annotations:[gate],t:clock++}),act:async()=>{}},
   {count:3,allowPlay:true,temporary:true,detector:{async detect(){calls++;return []}},onStep:s=>steps.push(s)});
 assert.equal(calls,1);
 assert.equal(result.memory.budget.ram,272*1024**2);
 assert.equal(result.memory.budget.shortTerm,1024**3);
 assert.equal(result.memory.budget.database,4*1024**3);
 assert.ok(result.memory.used.spatial>=2*256*256*20);
 assert.ok(result.memory.used.sensory>0&&result.memory.used.history>0&&result.memory.used.recognition>0);
 assert.equal(steps[0].spatial.screenPreview.length,1024);
 assert.match(steps[0].spatial.symbols[0].symbol,/^A$/);
 assert.ok(!existsSync(join(ctx.root,'.eye/sight/knowledge')));
});


test('a completed session routes priority history to disk, locations to SQLite and replay to a compressed archive',async t=>{
 const {ctx,root}=fixture(t);
 const {openRecent}=await import('../plugins/game-eye/skills/game-eye/studio/sight/recent.mjs');
 const {restoreRun}=await import('../plugins/game-eye/skills/game-eye/studio/sight/archive.mjs');
 writeFileSync(join(root,'gate.png'),png());
 const run=await look(ctx,'gate.png',{visualOnly:true,annotations:[gate],resolution:128});
 assert.equal(run.memory.used.spatial>=128*128*40,true);
 assert.equal(run.memory.used.spatial<256*256*40,true);
 assert.ok(['mmap','file'].includes(run.memory.recent.mode));
 const disk=await openRecent(ctx,{readOnly:true});
 try{
  const [row]=await disk.read(1);
  assert.equal(row.objects[0].lifetime,'mission');
 }finally{await disk.close()}
 assert.equal(openKnowledge(ctx).recall().landmarks[0].worldId,'door-10');
 const restored=restoreRun(ctx,{id:run.archive.id});
 assert.deepEqual(readFileSync(join(root,restored.path,'frame-0001.png')),png());
 let seen;
 await look(ctx,'gate.png',{visualOnly:true,onStep:s=>seen=s});
 assert.ok(seen.spatial.remembered>=1);
 assert.ok(seen.spatial.worldPreview.some(n=>n===2));
 assert.equal(seen.observed[0].world,undefined);
});


test('priority promotes an NPC and a mission landmark while a routine tile stays transient',async t=>{
 const {ctx,root}=fixture(t);
 writeFileSync(join(root,'map.png'),png());
 const annotations=[gate,{...gate,x:48,worldId:'merchant-2',world:[12,1,2],label:'guide',role:'npc'},
   {...gate,x:65,worldId:'tile-4',world:[13,1,3],label:'tile',role:'terrain'}];
 await look(ctx,'map.png',{visualOnly:true,annotations});
 const info=()=>openKnowledge(ctx).recall();
 assert.deepEqual(info().experiences.map(e=>e.kind).sort(),['mission','npc']);
 assert.equal(info().landmarks.length,2);
 openKnowledge(ctx).finishScope('mission');
 assert.deepEqual(info().landmarks.map(e=>e.label),['guide']);
 assert.ok(info().examples.some(e=>e.label==='oak door'));
});


function command(root,...args){
 const r=spawnSync(process.execPath,[join(studio,'sight/run.mjs'),...args,'--root',root,'--json'],{encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);
}
test('CLI records project decisions, closes a documented issue and reconstructs its archived screen on request',t=>{
 const {root}=fixture(t);
 command(root,'note','--kind','defect','--label','Gate','--text','Glow covers latch');
 command(root,'resolve','--label','Gate','--text','Verified latch after moving glow');
 assert.match(command(root,'memory').experiences[0].resolution,/latch/);
 writeFileSync(join(root,'gate.png'),png());
 const run=command(root,'look','--image','gate.png','--visual-only','--resolution','64');
 const [archive]=command(root,'archives');
 assert.equal(archive.id,run.archive.id);
 const restored=command(root,'restore','--id',archive.id);
 assert.ok(existsSync(join(root,restored.replay)));
 assert.notEqual(run.replay,restored.replay);
 assert.equal(command(root,'memory').budgets.ram,272*1024**2);
});


test('locations expire by individual world ID even when one label has a pinned instruction',async t=>{
 const {ctx,root}=fixture(t);
 writeFileSync(join(root,'map.png'),png());
 openKnowledge(ctx).remember({label:gate.label,kind:'instruction',text:'Show a marker.'});
 const annotations=[gate,{...gate,x:48,worldId:'soldier',world:[12,1,2],role:'enemy'},
    {...gate,x:65,worldId:'friend',world:[13,1,3],role:'npc'}];
 await look(ctx,'map.png',{visualOnly:true,annotations});
 const ids=()=>openKnowledge(ctx).recall().landmarks.map(e=>e.worldId).sort();
 assert.equal(ids().length,3);
 openKnowledge(ctx).finishScope('encounter');
 assert.deepEqual(ids(),[gate.worldId,'friend']);
 openKnowledge(ctx).finishScope('mission');
 assert.deepEqual(ids(),['friend']);
 assert.ok(openKnowledge(ctx).recall().experiences.some(e=>e.kind==='instruction'));
});


import {digest} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
import {replay} from '../plugins/game-eye/skills/game-eye/studio/sight/index.mjs';
test('migrated annotated evidence and edits to retention preferences never multiply interaction votes',async t=>{
 const {root,ctx,put}=fixture(t);
 writeFileSync(join(root,'map.png'),png());
 const {worldId,role,...plain}=gate;
 const key=digest(JSON.stringify([[digest(png()),0,null,null,0,.25,[[gate.label,'blocking',true]],
   [[gate.label,30,21,12,12,gate.world,gate.worldSize]]]]));
 put(dir+'/profile-default.json',{version:1,profile:'default',epoch:0,replays:[{key,label:gate.label}],
    examples:[],outcomes:[{label:gate.label,affordance:'blocking',yes:1,no:0}],priors:[],candidates:[]});
 for(const a of [plain,gate,{...gate,importance:.8,role:'npc'}]){
   put('map.json',{frames:[{image:'map.png',t:0,annotations:[a],interactions:[hit]}]});
   await replay(ctx,'map.json',{visualOnly:true});
   assert.equal(openKnowledge(ctx).recall().outcomes[0].yes,1);
 }
});


test('an old capture cannot restore recent rows after a reset, even without pending lessons',async t=>{
 const {ctx,root}=fixture(t);
 writeFileSync(join(root,'map.png'),png());
 const {openRecent}=await import('../plugins/game-eye/skills/game-eye/studio/sight/recent.mjs');
 for(const annotations of [[gate],[]]){
   await assert.rejects(look(ctx,'map.png',{visualOnly:true,annotations,onStep:()=>command(root,'forget','--all')}),/reset/);
   const ring=await openRecent(ctx,{readOnly:true});
   try{assert.deepEqual(await ring.read(),[])}finally{await ring.close()}
 }
});


test('unavailable secondary storage reports a warning after learning without asking for a repeat trial',async t=>{
 for(const layer of ['archive','recent']){
   const {ctx,put,root}=fixture(t);
   writeFileSync(join(root,'map.png'),png());
   put(layer==='archive'?'.eye/sight/archives/profile-default/.writer':'.eye/sight/recent/profile-default.ring','busy');
   const run=await look(ctx,'map.png',{annotations:[gate],visualOnly:true});
   assert.ok(run.warnings.some(w=>w.layer===layer));
   assert.equal(openKnowledge(ctx).recall().examples.length,1);
   assert.ok(existsSync(join(root,run.path,'index.html')));
   if(layer==='archive')assert.ok(run.memory.recent);
   else assert.ok(run.archive.id);
 }
});
