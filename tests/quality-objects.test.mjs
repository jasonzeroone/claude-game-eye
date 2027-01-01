import assert from 'node:assert/strict';
import {test} from 'node:test';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/quality/index.mjs';

const setup={device:'Workstation',workload:'city-loop-v1',settings:'high',resolution:[1920,1080]};
const sample=n=>Array.from({length:40},()=>({frameMs:n,gpuMs:n*.5,drawCalls:n*100}));
test('matched captures identify the slowest object, projected texture resolution, LOD switch and measured improvements',async()=>{
 const current={...setup,samples:sample(16),objects:[
  {id:'Tree',gpuMs:2,textureSize:4096,maxPixels:350,triangles:200000,lodCount:1,diameterM:4},
  {id:'Gate',gpuMs:6,textureSize:1024,maxPixels:900,triangles:10000}
 ]};
 const before={...setup,samples:sample(20),objects:[{id:'Gate',gpuMs:8}]};
 const report=await analyze({optimization:{before,after:current,verticalFov:60}});
 const x=report.optimization;
 assert.equal(x.comparable,true);
 assert.equal(x.delta.frameMs.p95,-4);
 assert.equal(x.delta.frameMs.percent,-20);
 assert.equal(x.ranked[0].id,'Gate');
 assert.equal(x.ranked[0].deltaGpuMs,-2);
 assert.equal(x.ranked[1].textureTarget,512);
 assert.equal(x.ranked[1].lodSwitchM,17.32);
 assert.ok(report.findings.some(f=>f.id==='optimization.texture.Tree'));
 assert.equal(report.summary.p95FrameMs,16);
});

test('unmatched hardware, workload, resolution or short samples cannot show optimization gains',async()=>{
 const before={...setup,samples:sample(24)};
 for(const change of [{device:'Other'},{settings:'medium'},{workload:'sequel'},{resolution:[640,480]},{samples:[{frameMs:1}]}]){
   const report=await analyze({optimization:{before,after:{...setup,samples:sample(16),...change}}});
   assert.equal(report.optimization.comparable,false);
   assert.deepEqual(report.optimization.delta,{});
   assert.ok(report.findings.some(f=>f.id==='unverified.optimization.comparison'));
 }
 const few={...setup,samples:[{frameMs:1}]};
 assert.equal((await analyze({optimization:{before:few,after:few}})).optimization.comparable,false);
 const sparse={...setup,samples:[{frameMs:15},...sample(15).slice(1)]};
 const report=await analyze({optimization:{before,after:sparse}});
 assert.equal(report.optimization.delta.gpuMs,undefined);
 const invalid={...before,objects:[{id:'Gate',gpuMs:-1}]};
 await assert.rejects(analyze({optimization:{before:invalid,after:{...before,objects:[{id:'Gate',gpuMs:1}]}}}),/object counter/);
});

test('render and physics evidence separates instancing candidates, offscreen costs and regressions',async()=>{
 const objects=[
  {id:'FX',visible:false,gpuMs:4,particles:12000,shaderMs:3,physicsMs:3,drawCalls:7},
  {id:'BoxA',mesh:'Cube',material:'Stone',static:true,drawCalls:2},
  {id:'BoxB',mesh:'Cube',material:'Stone',static:true,drawCalls:3},
  {id:'Animated',mesh:'Cube',material:'Stone',static:false,drawCalls:4},
  {id:'Tile',uv:[{surfaceM:[1,2],texturePx:[512,64]}],materialMissing:true}
 ];
 const r=await analyze({optimization:{before:{...setup,samples:sample(16)},after:{...setup,samples:sample(25),objects}}});
 assert.deepEqual(r.optimization.batches[0].ids,['BoxA','BoxB']);
 assert.equal(r.optimization.batches[0].drawCalls,5);
 for(const id of ['physics.FX','shader.FX','particles.FX','culled.FX','material.Tile','stretch.Tile','regression.frameMs'])
   assert.ok(r.findings.some(item=>item.id==='optimization.'+id),id);
});

test('Studio history never substitutes an unrelated comparison for measured quality data',async()=>{
 const before={...setup,device:'Mobile',samples:sample(5)};
 const ctx={baseline:{measurements:{performance:{frameMs:{p95:5}}}}};
 const report=await analyze({optimization:{before,after:{...setup,samples:sample(12)}}},ctx);
 assert.equal(report.optimization.comparable,false);
 assert.equal(report.measurements.performance.delta,undefined);
 assert.ok(!report.findings.some(f=>f.id==='performance.regression.frameMs'));
});
