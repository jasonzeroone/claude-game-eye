// Manual local benchmark. Run node tests/benchmark-mneme.mjs from the repository root.
import assert from 'node:assert/strict';
import {mkdtempSync,statSync,writeFileSync} from 'node:fs';
import {join,relative} from 'node:path';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
import {createSpatial,sampleShared} from '../plugins/game-eye/skills/game-eye/studio/sight/spatial.mjs';
import {openRecent} from '../plugins/game-eye/skills/game-eye/studio/sight/recent.mjs';
import {openKnowledge} from '../plugins/game-eye/skills/game-eye/studio/sight/knowledge.mjs';

const width=1280,height=720,objects=24,warmup=20,timed=120;
function scene(frame){
  const observed=[],inferred=[];
  for(let i=0;i<objects;i++){
    const a=frame/20+i,x=(i%6+.5)*width/6+28*Math.sin(a),y=(Math.floor(i/6)+.5)*height/4+18*Math.cos(a);
    const o={id:'mover'+i,label:'unit',x,y,w:48,h:64,vx:84*Math.cos(a),vy:-54*Math.sin(a),
      depth:5+i,world:[(x-width/2)/24,0,(y-height/2)/24],worldSize:[2,2,2]};
    const phase=frame%30;
    if(i%4===0&&phase>=10&&phase<=12)inferred.push({...o,status:'occluded'});
    else observed.push(i%4===0&&(phase===9||phase===13)?{...o,w:24,x:x+12}:o);
  }
  return {width,height,t:frame/60,observed,inferred,action:{dt:1/60,dx:1}};
}
const stream=Array.from({length:warmup+timed},(_,i)=>scene(i));
function latency(samples){
  const sorted=samples.slice().sort((a,b)=>a-b),n=sorted.length;
  return {samples:n,medianMs:(sorted[Math.floor((n-1)/2)]+sorted[Math.floor(n/2)])/2,p95Ms:sorted[Math.ceil(n*.95)-1]};
}

function spatial(resolution){
  const grid=createSpatial({resolution,shared:true}),view=structuredClone(grid.sharedView());
  assert.ok(view.control.buffer instanceof SharedArrayBuffer);
  const times=[];
  let result,recalls=0,hidden=0;
  for(const [i,frame] of stream.entries()){
    const start=performance.now();
    result=grid.update(frame);
    const elapsed=performance.now()-start;
    if(i<warmup)continue;
    times.push(elapsed);
    recalls+=result.recalled;
    hidden+=frame.inferred.length;
    for(const o of [...frame.observed,...frame.inferred]){
      const col=Math.floor(o.x*resolution/width),row=Math.floor(o.y*resolution/height);
      const sample=sampleShared(view,'screen',col,row);
      assert.equal(sample?.visibility,o.status==='occluded'?'hidden':'observed');
      const local=grid.sample('screen',col,row);
      assert.equal(local?.id,o.id);
      assert.equal(sample.identity,local.identity);
    }
    assert.equal(result.remembered,objects);
  }
  assert.equal(recalls,24);
  assert.equal(hidden,72);
  const {bytesPerGrid,workingBytes,metadataBytes,totalBytes}=result;
  assert.equal(bytesPerGrid,resolution**2*20);
  for(const planes of Object.values(view.grids)){
    const {stamp,...payload}=planes;
    assert.ok(stamp.buffer instanceof SharedArrayBuffer);
    assert.ok(Object.values(payload).every(p=>p.buffer instanceof SharedArrayBuffer));
    assert.equal(Object.values(payload).reduce((sum,p)=>sum+p.byteLength,0),bytesPerGrid);
  }
  const sharedBytes=view.control.byteLength+Object.values(view.grids).reduce((sum,g)=>sum+g.stamp.byteLength+bytesPerGrid,0);
  assert.equal(sharedBytes+2*resolution**2*Uint32Array.BYTES_PER_ELEMENT,totalBytes);
  assert.equal(workingBytes+metadataBytes,totalBytes);
  return {resolution,update:latency(times),recalls,hidden,bytesPerGrid,workingBytes,metadataBytes,totalBytes,sharedBytes,
    rssBytes:process.memoryUsage.rss()};
}

async function recent(ctx){
  const settings={profile:'bench',capacity:128,mapped:true};
  const ring=await openRecent(ctx,settings),writes=[],reads=[];
  const {mode,capacity,bytes}=ring;
  try{
    for(const [frame,scene] of stream.entries()){
      const start=performance.now();
      await ring.append({frame,...scene});
      const saved=performance.now();
      const [row]=await ring.read(1);
      const read=performance.now();
      assert.equal(row.frame,frame);
      assert.equal(row.observed.length+row.inferred.length,objects);
      if(frame>=warmup){
        writes.push(saved-start);
        reads.push(read-saved);
      }
    }
  }finally{await ring.close()}
  const reopened=await openRecent(ctx,settings);
  try{
    const rows=await reopened.read(capacity);
    assert.deepEqual(rows.map(r=>r.frame),stream.slice(-capacity).map((_,i)=>stream.length-capacity+i));
  }finally{await reopened.close()}
  return {mode,capacity,bytes,append:latency(writes),readLatest:latency(reads)};
}

function knowledge(ctx){
  const writes=[],reads=[];
  let store=openKnowledge(ctx,'bench');
  for(let i=1;i<=32;i++){
    const start=performance.now();
    store.record({interactions:[{label:'gate',affordance:'blocking',success:true}]});
    store.commit();
    const saved=performance.now();
    store=openKnowledge(ctx,'bench');
    const snapshot=store.recall();
    const read=performance.now();
    assert.equal(snapshot.outcomes[0].yes,i);
    writes.push(saved-start);
    reads.push(read-saved);
  }
  const bytes=statSync(ctx.resolveFile('.eye/sight/knowledge/profile-bench.sqlite')).size;
  return {bytes,recordAndCommit:latency(writes),reopenAndRecall:latency(reads)};
}

const base=workspaceContext(process.cwd()).directory('.eye/benchmark59',true);
const ctx=workspaceContext(mkdtempSync(join(base,'run-')));
const output=join(ctx.root,'measurements.json');
const report={
  node:process.version,platform:process.platform,arch:process.arch,time:new Date().toISOString(),
  output:relative(process.cwd(),output),scene:{width,height,objects,warmup,timed,simulatedHz:60,shared:true},
  rssBeforeBytes:process.memoryUsage.rss(),
  spatial:[64,128,256,512,1024].map(spatial),
  recent:await recent(ctx),
  sqlite:knowledge(ctx),
  rssAfterBytes:process.memoryUsage.rss(),peakRssBytes:process.resourceUsage().maxRSS*1024,
  limits:[
    'Synthetic observations. Timings exclude detection, rendering, worker messaging and verification.',
    'Grid byte counts include both payloads and grid metadata. RSS covers the Node process across runs, including runtime and caches. It excludes the mapping helper.',
    'Recent timings include local I/O and any helper communication. SQLite measures one cumulative interaction including the first commit. Filesystem caching and machine load affect both.'
  ]
};
const json=JSON.stringify(report,null,2);
writeFileSync(output,json+'\n',{flag:'wx'});
console.log(json);
