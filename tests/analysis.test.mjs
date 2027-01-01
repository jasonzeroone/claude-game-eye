import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { analyze } from '../plugins/game-eye/skills/game-eye/studio/analysis/index.mjs';

function context(t) {
  const root = mkdtempSync(join(tmpdir(),'eye-analysis-'));
  const out = join(root,'out');
  mkdirSync(out);
  t.after(()=>rmSync(root,{force:true,recursive:true}));
  return {root,out,resolveFile: name=>join(root,name)};
}

const hits = report=>report.findings.map(row=>row.id);

test('profiling identifies missed GPU budgets, timing spikes and sustained memory growth',async t=>{
  const ctx=context(t);
  const frames=Array.from({length:48},(_,i)=>({frameMs:i===15?85:20, gpuMs:18, cpuMs:7, allocatedMB:500+2*i,
    x:i,z:4,drawCalls:380,triangles:-1,shaderMs:i===15?60:0}));
  const report=await analyze({frames,budgets:{frameMs:17,drawCalls:350}},ctx);
  const perf=report.measurements.performance;
  assert.equal(perf.frameMs.p95,20);
  assert.equal(perf.frameMs.max,85);
  assert.equal(perf.triangles,undefined);
  assert.equal(perf.bottleneck,'GPU');
  for (const id of ['performance.frameMs','performance.drawCalls','performance.memory-growth','performance.shaderMs','performance.hitch'])
    assert.ok(hits(report).includes(id),id);
  assert.ok(report.artifacts.some(a=>a.path.endsWith('.svg')));
  assert.match(readFileSync(join(ctx.out,report.artifacts[0].path),'utf8'),/<svg/);
});

test('accessibility covers contrast, focus reachability, controller paths, scaling, localization and safe areas',async t=>{
  const report=await analyze({ui:{width:360,height:640,safe:[24,0,0,0],start:'go',
    settings:{motion:true},expected:{motion:false},textScale:1.3,
    controls:[{id:'go',rect:[10,10,60,40],fg:'#777777',bg:'#888888',fontSize:12,tabIndex:0,
      controllerLinks:['lost'],localeWidths:{es:87},textWidth:51},
    {id:'back',rect:[80,90,60,40],fg:'#000000',bg:'#ffffff',labelled:false,tabIndex:-1,
      textHeight:66,controllerLinks:[]}] }},context(t));
  assert.equal(report.measurements.ui.contrast.back,21);
  for (const id of ['ui.contrast.go','ui.tab.back','ui.unlabelled.back','ui.controller.back','ui.locale.go.es',
    'ui.safe.go','ui.overflow.back','ui.scale.go','ui.setting.motion']) assert.ok(hits(report).includes(id),id);
});

import { createRequire } from 'node:module';

const project=process.env.GAME_EYE_TEST_PROJECT;
test('DOM measurement examines local controls without exposing text or input values', {skip:!project},async t=>{
  const {captureUI}=await import('../plugins/game-eye/skills/game-eye/studio/analysis/browser.mjs');
  const {chromium}=createRequire(join(project,'package.json'))('playwright');
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await assert.rejects(captureUI(page),/local/);
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:
    '<button id="go" style="width:24px;overflow:hidden;color:#888;background:#777">secret-message</button>'+
    '<input id="pass" value="private-password">'}));
  await page.goto('http://127.0.0.1:31762/');
  const ui=await captureUI(page);
  assert.equal(ui.controls[0].id,'go');
  assert.equal(ui.controls[0].fg,'#888888');
  assert.equal(ui.controls[0].truncated,true);
  assert.doesNotMatch(JSON.stringify(ui),/secret-message|private-password/);
  assert.ok(hits(await analyze({ui},context(t))).includes('ui.contrast.go'));
});

test('navigation finds isolated exits, hidden walls, cliff seams, road breaks and level escapes',async t=>{
  const ctx=context(t);
  const state=await analyze({world:{navigation:{
    rows:['S.!#E','...##','...##','R.#R#'],heights:[[0,2,0,2,2],[0,0,0,0,0],[0,0,0,0,0],[0,0,0,0,0]],
    collisions:[{cell:[1,1],visible:false}],maxStep:.5,
  }}},ctx);
  assert.equal(state.measurements.world.navigation.reachable,9);
  for (const id of ['world.escape','world.seam','world.wall','world.exit','world.road'])
    assert.ok(hits(state).includes(id),id);
  assert.ok(state.artifacts.some(a=>a.path.endsWith('.svg')));
});

test('world objects get independent placement, scale, overlap, cost and texture checks across sections',async t=>{
  const objects=[
    {id:'hall',center:[0,3,0],size:[4,4,4],groundY:0,expectedSize:[4,2,4],triangles:50000,lodCount:1,visibleDistance:120},
    {id:'tower',center:[1,1,0],size:[2,4,1],groundY:0,materialMissing:true,source:'main.lua',line:7},
    {id:'tunnel',center:[90,-5,1],size:[2,1,2],groundY:0,uvStretch:4}];
  const r=await analyze({world:{objects},budgets:{objectTriangles:20000}},context(t));
  assert.equal(r.measurements.world.sections.length,2);
  for (const id of ['gap.hall','scale.hall','overlap.hall.tower','terrain.tower','buried.tunnel','material.tower','uv.tunnel','lod.hall'])
    assert.ok(hits(r).includes('world.'+id),id);
  assert.equal(r.findings.find(f=>f.id==='world.material.tower').line,7);
  assert.ok(r.artifacts.some(a=>a.path==='placements.svg'));
});

test('Native Unity and Unreal reports import measured units, skipped geometry and memory counters',async t=>{
  const unity=context(t),unreal=context(t);
  writeFileSync(join(unity.root,'editor.json'),JSON.stringify({summary:{scene:'Village'},objects:[
    {path:'Tower',active:true,mesh:'Turret',boundsCenter:{x:0,y:3,z:0},boundsSize:{x:1,y:2,z:1},clearance:2,hasTerrainSample:true},
    {path:'Camera',active:true}],findings:[{id:'missing-script/Fog',title:'Missing',detail:'Fog',severity:'error'}],
    frames:[{frameMs:44,gcBytes:-1,allocatedMB:18}]}));
  const a=await analyze({editor:'editor.json'},unity);
  assert.equal(a.summary.objects,1);
  assert.ok(hits(a).includes('world.gap.Tower'));
  assert.ok(hits(a).includes('editor.missing-script/Fog'));
  assert.equal(a.measurements.performance.gcBytes,undefined);
  writeFileSync(join(unreal.root,'actor.json'),JSON.stringify({engine:'Unreal',units:'cm',actors:[
    {id:'Cart',center:[0,9500,0],size:[100,300,120],hidden:false}],frames:[{frameMs:26,usedMB:1200}]}));
  const b=await analyze({unreal:'actor.json'},unreal);
  assert.deepEqual(b.measurements.world.sections[0].cell,[0,1]);
  assert.equal(b.measurements.performance.allocatedMB.max,1200);
  await assert.rejects(analyze({editor:'../private.json'},unity),/relative/);
});

test('motion checks distinguish planted feet from airborne motion and detect rig, equipment and timing faults',async t=>{
  const actor={id:'Scout',height:1.8,expectedHeight:2.2,bones:[{from:'hip',to:'knee',length:.5}],samples:[
    {timeMs:0,position:[0,0,0],state:'idle',feet:[{id:'left',point:[0,0,0],groundY:0,planted:true}]},
    {timeMs:100,position:[1,0,0],state:'run',speed:1,rootDelta:[0,0,0],feet:[
      {id:'left',point:[1,.2,0],groundY:0,planted:true,normal:[0,1,0],up:[1,0,0]},
      {id:'right',point:[1,1,0],groundY:0,planted:false}],
      bones:{hip:[0,1,0],knee:[0,0,0]}, grounded:true,
      contacts:[{id:'sword',kind:'equipment',depth:.07},{id:'arm',kind:'limb',depth:.08}],
      ragdoll:true,angularSpeed:45,interaction:[0,0,0],target:[.5,0,0],
      speechMs:70,visemeMs:230,transitionMs:0}]};
  const report=await analyze({characters:[actor]},context(t));
  for (const key of ['height','slide.left','float','alignment.left','deformation.knee','speed','transition','root','ragdoll',
    'equipment.sword','limb.arm','interaction','lip-sync'])
    assert.ok(hits(report).includes('motion.Scout.'+key),key);
  assert.equal(report.measurements.characters[0].samples,2);
  assert.equal(hits(report).some(id=>id.includes('right')),false);
});

test('CSV and Chrome timing events distinguish expensive objects, pacing and profile regressions',async t=>{
  const ctx=context(t), second=context(t);
  writeFileSync(join(ctx.root,'trace.csv'),'Frame,FrameTimeMs,"GPU (ms)",GameThreadMs,Object,DrawCalls\n1,10,6,5,"Rock, big",14\n2,9,5,5,Cart,11\n');
  const a=await analyze({trace:'trace.csv'},ctx);
  assert.equal(a.measurements.performance.gpuMs.max,6);
  assert.equal(a.measurements.performance.expensive[0].id,'Rock, big');
  second.baseline=a;
  writeFileSync(join(second.root,'trace.json'),JSON.stringify({traceEvents:[
    {name:'GameThread',ph:'X',ts:1100,dur:12000},
    {name:'Frame',ph:'X',ts:1000,dur:14000},
    {name:'Frame',ph:'X',ts:15000,dur:15000},
    {name:'GameThread',ph:'X',ts:16000,dur:9000}]}));
  const b=await analyze({trace:'trace.json'},second);
  assert.equal(b.measurements.performance.cpuMs.max,12);
  assert.equal(b.measurements.performance.delta.frameMs,5);
  assert.ok(hits(b).includes('performance.regression.frameMs'));
});

import { deflateSync } from 'node:zlib';
import { chunk,decode } from '../plugins/game-eye/skills/game-eye/qa/images.mjs';

function png(color,width=16,height=16) {
  const header=Buffer.alloc(13);
  header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
  const rows=Buffer.alloc((1+width*3)*height);
  for(let y=0;y<height;y++) for(let x=0;x<width;x++) rows.set(color(x,y),y*(1+width*3)+1+x*3);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}

test('PNG analysis compares multiple reference sizes and exports simulated color vision frames',async t=>{
  const ctx=context(t);
  writeFileSync(join(ctx.root,'before.png'),png((x,y)=>(x+y)%2?[0,0,0]:[255,255,255],32,32));
  writeFileSync(join(ctx.root,'after.png'),png(()=>[255,0,255]));
  const r=await analyze({visual:{image:'after.png',reference:'before.png',
    references:[{name:'Studio',image:'after.png'}]}},ctx);
  assert.equal(r.measurements.visual.width,16);
  assert.equal(r.measurements.visual.references[1].paletteDistance,0);
  assert.equal(r.measurements.visual.magentaPercent,100);
  assert.ok(hits(r).includes('visual.palette.0'));
  assert.ok(hits(r).includes('visual.detail.0'));
  assert.ok(hits(r).includes('visual.magenta'));
  for (const name of ['protan','deutan','tritan']) {
    const image=decode(readFileSync(join(ctx.out,name+'.png')));
    assert.equal(image.width,16);
    assert.notDeepEqual([...image.rows.subarray(1,4)],[255,0,255]);
  }
});

function syntheticPcm(samples) {
  const b=Buffer.alloc(44+samples.length*2);
  b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);
  b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);
  b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(samples.length*2,40);
  samples.forEach((v,i)=>b.writeInt16LE(v,44+2*i));
  return b;
}
test('WAV checks flag saturation, discontinuous loops, missing cues, overlaps, drift and spatial errors',async t=>{
  const ctx=context(t);
  writeFileSync(join(ctx.root,'hot.wav'),syntheticPcm([32767,32767,32767,...Array(796).fill(0),-32768]));
  writeFileSync(join(ctx.root,'quiet.wav'),syntheticPcm(Array(800).fill(0)));
  const audio={clips:[{id:'hot',file:'hot.wav',loop:true},{id:'quiet',file:'quiet.wav'}],
    events:[{clip:'hot',startMs:0,sourcePosition:[3,2,1],actorPosition:[0,0,0]},
      {clip:'hot',startMs:5,expectedMs:305},{clip:'missing',startMs:200}]};
  const r=await analyze({audio},ctx);
  assert.equal(r.measurements.audio.clips[0].durationMs,100);
  assert.equal(r.measurements.audio.peakVoices,2);
  for (const id of ['clip.hot','loop.hot','silent.quiet','overlap.hot','missing.missing','sync.1','spatial.0'])
    assert.ok(hits(r).includes('audio.'+id),id);
  writeFileSync(join(ctx.root,'empty.wav'),Buffer.alloc(24));
  await assert.rejects(analyze({audio:{clips:[{id:'bad',file:'empty.wav'}]}},ctx),/WAV/);
});

test('Animation samples from a Unity profile map contact and position vectors to motion findings',async t=>{
  const ctx=context(t);
  const poses=[0,.1].map((x,i)=>({timeMs:i*20,position:{x,y:0,z:1},state:42,
    feet:[{id:'left',point:{x,y:0,z:1},groundY:0,normal:{x:0,y:1,z:0},up:{x:0,y:1,z:0},planted:true}]}));
  writeFileSync(join(ctx.root,'profile.json'),JSON.stringify({summary:{},objects:[],animations:[{path:'Hero',poses}]}));
  const result=await analyze({editor:'profile.json'},ctx);
  assert.ok(hits(result).includes('motion.Hero.slide.left'));
  assert.equal(result.measurements.characters[0].distance,.1);
});


test('a standalone navigation run gives Studio a summary even when the spawn is blocked',async t=>{
  const report=await analyze({world:{navigation:{rows:['S.'],collisions:[{cell:[0,0]}]}}},context(t));
  assert.equal(report.summary.reachableCells,0);
  assert.ok(hits(report).includes('world.spawn'));
});


test('art references isolate a named style group, model fit, setting drift and screen regions',async t=>{
  const ctx=context(t);
  writeFileSync(join(ctx.root,'after.png'),png(x=>x<8?[255,0,0]:[0,0,255]));
  writeFileSync(join(ctx.root,'ref.png'),png(x=>x<8?[255,0,0]:[0,255,0]));
  writeFileSync(join(ctx.root,'library.json'),JSON.stringify({references:[
    {name:'Early',group:'harbor',image:'ref.png',settings:{shadows:'high',resolution:1}},
    {name:'Preview',group:'forest',image:'missing-file.png'}]}));
  const visual={image:'after.png',library:'library.json',group:'harbor',settings:{resolution:.6},
    regions:[{name:'ship',rect:[.5,0,.5,1]}],previews:false};
  const r=await analyze({visual},ctx);
  assert.equal(r.summary.visualReferences,1);
  const ref=r.measurements.visual.references[0];
  assert.equal(ref.paletteDistance,.5);
  assert.equal(ref.regions[0].paletteDistance,1);
  assert.equal(ref.regions[0].name,'ship');
  assert.equal(ref.settings.resolution,'different');
  assert.equal(ref.settings.shadows,'unmeasured');
  assert.ok(hits(r).includes('visual.region.0.0'));
  assert.ok(hits(r).includes('visual.settings.0'));
  await assert.rejects(analyze({visual:{...visual,group:'unknown'}},ctx),/reference group/i);
});


test('Unreal actor cost uses visible meshes and excludes debug and decorative colliders from overlaps',async t=>{
  const ctx=context(t);
  const actor={id:'Sky',collision:true,center:[1,2,3],size:[10000,10000,10000]};
  const c={class:'StaticMeshComponent',mesh:'Roof',triangles:24000,collision:0,lods:2,visible:true};
  const actors=[{...actor,components:[c]},
    {...actor,id:'House',size:[100,200,300],components:[{...c,collision:3,materials:[null]},{...c,visible:false}]},
    {...actor,id:'Debug',components:[{class:'InputComponent'}]}];
  writeFileSync(join(ctx.root,'ue.json'),JSON.stringify({engine:'Unreal',units:'cm',actors,nullRhi:true,frames:[{frameMs:15}]}));
  const report=await analyze({unreal:'ue.json'},ctx);
  assert.equal(report.measurements.world.overlaps,0);
  assert.equal(report.summary.omittedObjects,1);
  assert.equal(report.measurements.world.sections[0].triangles,48000);
  assert.ok(hits(report).includes('world.material.House'));
  assert.ok(report.limitations.some(text=>/rendering disabled/i.test(text)));
});


test('audio pairs required cues with independent observed events exactly once',async t=>{
  const ctx=context(t);
  const events=[{clip:'step',startMs:60,external:true},{clip:'step',startMs:510,external:true},
    {clip:'score',startMs:2,durationMs:100,external:true}];
  const required=[{id:'start',clip:'step',timeMs:0},{id:'second',clip:'step',timeMs:65},
    {id:'end',clip:'step',timeMs:500},{id:'door',clip:'open',timeMs:400}];
  const result=await analyze({audio:{events,required}},ctx);
  assert.equal(result.measurements.audio.expected,4);
  assert.equal(result.measurements.audio.matched,2);
  assert.equal(result.measurements.audio.unknownDuration,2);
  assert.ok(hits(result).includes('audio.unheard.door'));
  assert.ok(hits(result).includes('audio.unheard.second'));
  assert.ok(!hits(result).includes('audio.unheard.end'));
});


test('UI maps mark controller traps, broken keyboard order and unsafe controls',async t=>{
  const ctx=context(t);
  const control=(id,tabIndex,controllerLinks,x=10)=>({id,tabIndex,controllerLinks,rect:[x,10,52,41]});
  const r=await analyze({ui:{width:390,height:844,returnTo:'back',start:'go',
    keyboardOrder:['go','back','bad<&>'],
    controls:[control('go',2,['back','bad<&>']),control('back',1,['go'],70),control('bad<&>',0,[],360)]}},ctx);
  assert.deepEqual(r.measurements.ui.keyboardOrder,['back','go','bad<&>']);
  assert.ok(hits(r).includes('ui.trap.bad<&>'));
  assert.ok(hits(r).includes('ui.order'));
  assert.ok(hits(r).includes('ui.safe.bad<&>'));
  const map=readFileSync(join(ctx.out,'controls.svg'),'utf8');
  assert.doesNotMatch(map,/bad<&>/);
  assert.match(map,/back/);
});


test('UI import reads device captures and a selected recorded browser frame without collecting other fields',async t=>{
  const ctx=context(t);
  const ui={width:360,height:600,controls:[{id:'go',rect:[10,0,50,40],tabIndex:0}]};
  writeFileSync(join(ctx.root,'portrait.ui.json'),JSON.stringify({ui}));
  const device=await analyze({ui:{capture:'portrait.ui.json',safe:[32,0,0,0]}},ctx);
  assert.ok(hits(device).includes('ui.safe.go'));
  writeFileSync(join(ctx.root,'timeline.jsonl'),[JSON.stringify({frame:1,area:'ignore-me',ui}),
    JSON.stringify({frame:2,ui:{...ui,controls:[]}})].join('\n'));
  const timeline=await analyze({ui:{capture:'timeline.jsonl',frame:2}},ctx);
  assert.equal(timeline.summary.controls,0);
  assert.doesNotMatch(JSON.stringify(timeline),/ignore-me/);
  await assert.rejects(analyze({ui:{capture:'timeline.jsonl',frame:3}},ctx),/UI frame/);
});


test('flat sprites use XY area checks and mixed planar scenery stays out of volumetric overlaps',async t=>{
  const {normalize}=await import('../plugins/game-eye/skills/game-eye/studio/adapters/index.mjs');
  const ground={id:'marker',center:[50,-50,0],size:[100,100,0]};
  const sprite={...ground,id:'flag',center:[70,-50,0]};
  const config=objects=>normalize({engine:'Phaser',unitsPerMeter:100,objects});
  const flat=await analyze(config([ground,sprite]),context(t));
  assert.equal(flat.measurements.world.plane,'XY');
  assert.equal(flat.measurements.world.overlaps,1);
  assert.match(flat.findings.find(f=>f.id.includes('.overlap.')).detail,/0.800 square/);
  const mixed=await analyze(config([ground,{...sprite,size:[100,100,10]}]),context(t));
  assert.equal(mixed.measurements.world.overlaps,0);
  assert.equal(mixed.measurements.world.skippedFlat,1);
});


test('the analysis quick-start plan renders through Studio and produces review maps',async t=>{
  const ctx=context(t);
  const {inspect}=await import('../plugins/game-eye/skills/game-eye/studio/inspect.mjs');
  const {render}=await import('../plugins/game-eye/skills/game-eye/studio/dashboard.mjs');
  const guide=readFileSync(new URL('../plugins/game-eye/skills/game-eye/studio/analysis/README.md',import.meta.url),'utf8');
  const plan=JSON.parse(guide.split('```json')[1].split('```')[0]);
  const report=await inspect(ctx.root,plan,{render});
  assert.equal(report.gate.pass,true);
  assert.ok(report.gate.warnings>0);
  const analysis=report.results.analysis;
  assert.equal(analysis.summary.profiledFrames,2);
  assert.deepEqual(analysis.artifacts.map(a=>a.path).sort(),['controls.svg','frame-times.svg','navigation.svg','placements.svg']);
  assert.ok(readFileSync(join(ctx.root,'.eye','studio',report.id,'index.html'),'utf8').length>400);
});
