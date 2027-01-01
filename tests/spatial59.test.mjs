import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSpatial} from '../plugins/game-eye/skills/game-eye/studio/sight/spatial.mjs';
const view=(t,observed=[],inferred=[])=>({t,width:256,height:256,observed,inferred});
const marker=(id,extra={})=>({id,label:'marker',x:128,y:128,w:8,h:8,...extra});
test('nine zeroed planes fit exactly 20 bytes per cell in each supported grid size',()=>{
 for(const resolution of [64,128,256,512,1024]){
   const grid=createSpatial({resolution});
   const summary=grid.update(view(0));
   assert.equal(summary.bytesPerGrid,20*resolution*resolution);
   assert.equal(summary.workingBytes,40*resolution*resolution);
   assert.equal(summary.screen,0);assert.equal(summary.world,0);
   assert.equal(grid.sample('screen',0,0),null);
   assert.equal(grid.sample('world',resolution-1,resolution-1),null);
 }
 assert.throws(()=>createSpatial({resolution:2048}),/resolution/);
 assert.throws(()=>createSpatial({resolution:127}),/resolution/);
});

test('overlapping silhouettes use the nearer visible surface, store motion and retain symbolic identity in the next generation',()=>{
 const g=createSpatial();
 const gem=marker('gem:1',{label:'gem',depth:1.25,score:.8,vx:12.5,vy:-4});
 const s=g.update(view(2,[gem,marker('back',{depth:3})]));
 assert.equal(s.screen,64);
 const cell=g.sample('screen',128,128);
 assert.deepEqual([cell.id,cell.label,cell.vx,cell.vy,cell.vz,cell.depth,cell.confidence,cell.lastObservation,cell.visibility],
   ['gem:1','gem',12.5,-4,null,1.25,.8,2,'observed']);
 assert.equal(cell.symbol,'A');
 assert.equal(g.legend().A.id,cell.id);
 assert.equal(g.preview('screen')[16*32+16],1);
 assert.equal(g.sample('world',128,128),null);
 g.update(view(2.5,[],[{...gem,status:'occluded',x:164}]));
 assert.equal(g.sample('screen',128,128),null);
 const hidden=g.sample('screen',164,128);
 assert.equal(hidden.visibility,'hidden');
 assert.equal(hidden.symbol,cell.symbol);
 assert.ok(hidden.confidence<cell.confidence);
 assert.equal(hidden.lastObservation,2);
 assert.throws(()=>g.sample('screen',-1,0));
});

test('off-grid world landmarks are sparse and camera-relative evidence never becomes persistent geometry',()=>{
 const g=createSpatial({resolution:64,memory:2});
 const tower=marker('tower:1',{worldId:'Tower 9',world:[600,0,2],worldSize:[2,6,2]});
 const distant=marker('arrow:2',{position:[1,3,4],size:[.5,1],depth:4});
 const a=g.update(view(0,[tower,distant]));
 assert.equal(a.remembered,2);
 assert.equal(g.sampleWorld(600,2).worldId,'Tower 9');
 assert.equal(g.sample('world',33,36).visibility,'inferred');
 assert.equal(g.snapshot().length,1);
 const b=g.update({...view(.1),worldOrigin:[600,0]});
 assert.equal(b.world,4);
 const hidden=g.sample('world',32,34);
 assert.equal(hidden.visibility,'inferred');assert.equal(hidden.lastObservation,0);
 const c=g.update(view(.2,[{...tower,id:'tower:4',world:[602,0,2]}]));
 assert.equal(c.recalled,1);assert.equal(g.sample('world',32,34),null);
 assert.equal(g.sample('world',34,34).identity,hidden.identity);
 const store=structuredClone(g.snapshot());
 const next=createSpatial({resolution:64,origin:[600,0],landmarks:store});
 next.update(view(0));
 assert.equal(next.sample('world',34,34).visibility,'inferred');
 assert.equal(next.sample('world',34,34).lastObservation,null);
 assert.throws(()=>createSpatial({landmarks:[{...store[0],world:[NaN,0,0]}]}));
 assert.equal(next.update(view(.1,[tower])).recalled,1);
 g.update(view(.3));g.update(view(.4));
 assert.ok(g.update(view(.5)).recycled);
 assert.equal(g.sampleWorld(602,2),null);
});

test('readers on a second thread see one generation and the grid stays within its preallocated budget',async()=>{
 const {Worker}=await import('node:worker_threads');
 const {once}=await import('node:events');
 const grid=createSpatial({resolution:1024,shared:true});
 const s=grid.update(view(1,[marker('gem')]));
 assert.ok(s.totalBytes<=64*1024*1024);
 const viewData=grid.sharedView();
 const url=new URL('../plugins/game-eye/skills/game-eye/studio/sight/spatial.mjs',import.meta.url);
 const worker=new Worker(`
 const {workerData,parentPort}=require('node:worker_threads');
 import(workerData.url).then(({sampleShared})=>{
   parentPort.postMessage(sampleShared(workerData.view,'screen',512,512));
 });
 `,{eval:true,workerData:{url:url.href,view:viewData}});
 const [result]=await once(worker,'message');
 await worker.terminate();
 assert.equal(result.symbol,'A');
 assert.equal(result.visibility,'observed');
 const {sampleShared}=await import(url);
 grid.update(view(2));
 assert.equal(sampleShared(viewData,'screen',512,512),null);
});

test('generation wrap invalidates obsolete cells and recycled class codes cannot alias a still-active type',()=>{
 const g=createSpatial({resolution:64,memory:1});
 const first=marker('first',{label:'thistle',x:24}),second=marker('second',{label:'pine',x:80});
 g.update(view(0,[first,second]));
 g.update(view(1,[second]));
 g.update(view(2,[second]));
 g.update(view(3,[second,marker('third',{label:'oak',x:172})]));
 assert.notEqual(g.sample('screen',20,32).classification,g.sample('screen',43,32).classification);
 for(let i=4;i<65535;i++)g.update(view(i));
 const rolled=g.update(view(65535));
 assert.equal(rolled.generation,1);
 assert.equal(g.sample('screen',6,32),null);
 assert.deepEqual(g.legend(),{});
});

test('sensory evidence stays local to the current frame, and restored landmarks can be recalled immediately',()=>{
 const a={worldId:'north gate',label:'marker',world:[4,5,9]};
 const g=createSpatial({landmarks:[a]});
 const sample={...view(0,[marker('new',a)]),action:{dx:.5,dt:.25,gameState:'private'},raw:'private'};
 const info=g.update(sample);
 assert.equal(info.recalled,1);
 assert.equal(info.sensoryCount,1);
 const snap=g.sensory();
 assert.equal(snap.observed[0].label,'marker');
 assert.deepEqual(snap.action,{dx:.5,dt:.25});
 assert.ok(!JSON.stringify(snap).includes('private'));
 snap.observed[0].label='other';
 assert.equal(g.sensory().observed[0].label,'marker');
 g.update(view(.1,[],[marker('new',{status:'occluded'})]));
 assert.deepEqual(g.sensory().observed,[]);
 assert.equal(g.sample('world',132,137).visibility,'hidden');
 assert.equal(g.sample('world',132,137).depth,null);
});

test('host XYZ velocities preserve sign and unavailable world depth is never guessed from Z',()=>{
 const g=createSpatial(),o=marker('hero',{world:[3,5,-6],worldId:'Pilot'});
 const physics={motions:[{id:'hero',space:'world',velocity:[1.75,-2.5,-3.25]}]};
 g.update({...view(0,[o]),physics});
 const now=g.sample('world',131,122);
 assert.deepEqual([now.vx,now.vy,now.vz,now.depth],[1.75,-2.5,-3.25,null]);
 g.update(view(.1,[],[marker('hero',{status:'occluded'})]));
 const spot=g.sampleWorld(3,-6);
 assert.equal(spot.visibility,'hidden');
 assert.equal(g.sample('world',131,122).vx,null);
});
