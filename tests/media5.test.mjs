import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,mkdirSync} from 'node:fs';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/media5/index.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';

function setup(t){
 const root=mkdtempSync(join(tmpdir(),'eye-media-'));
 t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:3}));
 const ctx={...workspaceContext(root),out:join(root,'out')};
 mkdirSync(ctx.out);
 return {ctx,run:(sequences,budget)=>analyze({sequences,budget},ctx)};
}
const found=(r,key)=>r.findings.some(f=>f.id.startsWith(key+'.'));
const camera={position:[0,1,0],subject:[.5,.5],occluded:false};
const actor={id:'Mage',position:[1,0,2],state:'Idle',weights:{Idle:1},pose:{hand:[1,1,1]},
 feet:{right:{planted:true,position:[0,0,0],groundY:0}}};
const first={ms:0,camera,actors:[actor]};
test('scan whole sequences with cut-aware camera and pose deltas, grounded feet, overlaps and blend errors',t=>{
 const {run,ctx}=setup(t);
 const end={ms:80,camera:{position:[20,0,0],subject:[1.1,.7],occluded:true},actors:[
   {...actor,position:[5,0,3],state:'Jump',weights:{Jump:.3},pose:{hand:[1,3,1]},intersections:[{part:'Boot',depthM:.1}],
   feet:{right:{planted:true,position:[.3,-.1,0],groundY:0}}}]};
 const r=run([{id:'A',durationMs:80,frames:[first,end]},{id:'B',durationMs:80,frames:[first,{...end,cut:true}]}]);
 for(const key of ['cameraMotion','framing','occlusion','movement','pose','blend','transition','clipping','sliding','penetration'])assert.ok(found(r,key),key);
 assert.equal(r.summary.sequences,2);
 assert.equal(r.summary.frames,4);
 assert.equal(r.sequences[0].distanceM,Math.hypot(20,1));
 assert.equal(r.sequences[1].distanceM,0);
 assert.equal(r.findings.filter(f=>f.id.startsWith('movement.')).length,1);
 const events=JSON.parse(readFileSync(join(ctx.out,'media-review.json'),'utf8'));
 assert.ok(events[0].issues.some(e=>e.ms===80&&e.type==='pose'));
});

test('correlate individual gameplay, animation and sound events, lifetimes, 3D sources, repetitions and scene boundaries',t=>{
 const {run}=setup(t);
 const r=run([{id:'Play',durationMs:2000,
  markers:[{id:'step',ms:80,animationMs:300,clip:'Foot',actor:'Mage'},{id:'attack',ms:500,clip:'Slash'},{id:'hit',ms:900,clip:'Clang'}],
  objects:[{id:'Mage',despawnMs:600}],scenes:[{id:'Vault',ms:0},{id:'Garden',ms:700}],
  voices:[{id:'s1',clip:'Foot',trigger:'step',actor:'Mage',startMs:500,endMs:1100,source:[3,0,0],origin:[0,0,0]},
   {id:'s2',clip:'Foot',trigger:'attack',actor:'Mage',startMs:550,endMs:850},
   {id:'s3',clip:'Foot',trigger:'step',actor:'Mage',startMs:600,endMs:730}]}],{maxRepeats:2});
 for(const key of ['animationSync','cueMissing','cueWrong','cueDuplicate','audioSync','repeat','overlap','spatial','orphan','sceneLeak'])assert.ok(found(r,key),key);
 assert.equal(r.sequences[0].peakVoices,3);
 assert.equal(r.sequences[0].matched,1);
});
test('allow scene-persistent buses, deliberate overlaps and nonoverlapping voices on exact boundaries',t=>{
 const {run}=setup(t);
 const r=run([{id:'Maps',durationMs:500,scenes:[{id:'Arrival',ms:200}],
   markers:[{id:'tag',ms:0,animationMs:10,clip:'Beep'}],
   voices:[{id:'cue',clip:'Beep',trigger:'tag',startMs:5,endMs:200},{id:'cue2',clip:'Beep',startMs:200,endMs:400},
   {id:'cue3',clip:'Air',startMs:0,endMs:500,persistent:true}]}]);
 assert.deepEqual(r.findings,[]);
 assert.equal(r.sequences[0].peakVoices,2);
});

function pulse(level){
 const b=Buffer.alloc(8044);
 b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);
 b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);
 b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(b.length-44,40);
 for(let i=44;i<b.length;i+=8){b.writeInt16LE(level,i);b.writeInt16LE(-level,i+2);}
 return b;
}
test('measure dialogue and mixer WAV stems, subtitle timing, expected visemes and visual speech timing',t=>{
 const {run,ctx}=setup(t);
 const clips=['voice','bed','quarter','zero'].map((id,i)=>{
   writeFileSync(join(ctx.root,id+'.wav'),pulse([4000,8000,1000,0][i]));
   return {id,file:id+'.wav'};
 });
 const seq={id:'Intro',durationMs:700,clips,
   voices:[{id:'line1',clip:'voice',startMs:0,endMs:500}],
   dialogue:[{id:'hello',voice:'line1',background:'bed',caption:{id:'wrong',startMs:150,endMs:660,characters:45},
      visemes:[{ms:100,mouthMs:220,expected:'A',shape:'B'}]}],
   mix:[{id:'VO',reference:'voice',output:'quarter',setting:.5,master:.5},
     {id:'Muted',reference:'voice',output:'zero',setting:0},
     {id:'Failed',reference:'voice',output:'bed',setting:0}]};
 const r=run([seq]);
 for(const key of ['masking','caption','reading','lip','viseme','mix'])assert.ok(found(r,key),key);
 const stats=r.sequences[0];
 assert.equal(stats.dialogue[0].marginDb,-6.021);
 assert.equal(stats.mix[0].pass,true);
 assert.equal(stats.mix[1].pass,true);
 assert.equal(stats.mix[2].pass,false);
 assert.equal(r.findings.filter(f=>f.id.startsWith('mix.')).length,1);
 assert.ok(!found(r,'audio.silent'));
});
test('malformed or inaccessible waveform and invalid time evidence never claim a pass',t=>{
 const {run,ctx}=setup(t);
 const base={id:'A',durationMs:800};
 writeFileSync(join(ctx.root,'bad.wav'),'not audio');
 for(const seq of [
   {clips:[{file:'../outside.wav',id:'after'}]},{clips:[{file:'bad.wav',id:'bad'}]},
   {frames:[first,first]},{voices:[{id:'one',clip:'x',startMs:20,endMs:10}]},
   {frames:[first,{ms:1001}]},{mix:[{id:'x',reference:'none',output:'none',setting:1}]}
 ])assert.throws(()=>run([{...base,...seq}]));
 const r=run([{...base,frames:[first,{ms:200,camera}]}]);
 assert.equal(r.summary.exhaustive,false);
 assert.ok(found(r,'unverified.gap')&&found(r,'unverified.tail'));
});

test('Studio reads local sequence files, holds uncertain coverage and emits timestamped evidence',async t=>{
 const {inspect}=await import('../plugins/game-eye/skills/game-eye/studio/inspect.mjs');
 const {ctx}=setup(t);
 writeFileSync(join(ctx.root,'frames.json'),JSON.stringify([first,{ms:500,camera:{...camera,occluded:true}}]));
 writeFileSync(join(ctx.root,'scenes.json'),JSON.stringify([{id:'Missing',durationMs:500,frames:'frames.json'}]));
 const r=await inspect(ctx.root,{modules:{media5:{sequences:'scenes.json'}},gate:{required:['media5'],blockUnverified:true}});
 assert.equal(r.gate.pass,false);
 assert.equal(r.results.media5.summary.frames,2);
 assert.equal(r.findings.some(f=>f.status==='unverified'),true);
 const path=join(ctx.root,'.eye/studio',r.id,'media5','media-review.json');
 assert.match(readFileSync(path,'utf8'),/occlusion/);
});

test('empty frames and missing spatial evidence cannot be treated as verified media',t=>{
 const {run}=setup(t);
 for(const seq of [{frames:[{ms:0},{ms:50}]},{frames:[first,{ms:50,camera,actors:[{...actor,hardCut:'false'}]}]}])
    assert.throws(()=>run([{id:'Empty',durationMs:50,...seq}]));
 const gap=run([{id:'Input',durationMs:100,voices:[{id:'S',clip:'step',startMs:0,endMs:100,source:[1,2,1]}]}]);
 assert.equal(gap.summary.exhaustive,false);
});
