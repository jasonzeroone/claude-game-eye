import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const skill = fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/unreal/',import.meta.url));
const cli = join(skill,'inspect.mjs');
function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'EyeUE-'));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}));
  const dir=join(root,'Demo'), out=join(root,'output');
  mkdirSync(join(dir,'Content'),{recursive:true});
  mkdirSync(join(dir,'Saved'));
  writeFileSync(join(dir,'Saved','private.sav'),'must not copy');
  const project=join(dir,'Demo.uproject');
  writeFileSync(project,'{"FileVersion":3,"EngineAssociation":"5.9"}');
  const invoke=(...args)=>spawnSync(process.execPath,[cli,'--project',project,'--out',out,...args],{
    encoding:'utf8',timeout:900000,windowsHide:true,maxBuffer:1024*1024*8});
  return { root,project,out,invoke };
}

test('prepare adds a development-only Unreal plugin to a fresh copy and leaves saves behind',t=>{
  const {project,out,invoke,root}=fixture(t);
  mkdirSync(join(root,'Demo/Build'));
  writeFileSync(join(root,'Demo/Build/test.keystore'),'not a key');
  const r=invoke('--prepare');
  assert.equal(r.status,0,r.stderr);
  const copy=join(out,'Project');
  assert.ok(!existsSync(join(copy,'Saved')));
  assert.ok(!existsSync(join(copy,'Build/test.keystore')));
  assert.ok(!JSON.parse(readFileSync(project)).Plugins);
  assert.equal(JSON.parse(readFileSync(join(copy,'Demo.uproject'))).Plugins[0].Name,'GameEye');
  const descriptor=JSON.parse(readFileSync(join(copy,'Plugins/GameEye/GameEye.uplugin')));
  assert.deepEqual(descriptor.Modules[0].TargetConfigurationDenyList,['Shipping','Test']);
  assert.notEqual(invoke('--prepare').status,0);
});

test('an offline development project captures a real Unreal player map and advancing frame numbers', {
  skip:!process.env.GAME_EYE_UE_NATIVE,
},t=>{
  const {out,root,invoke}=fixture(t);
  const scenario=join(root,'steps.json');
  writeFileSync(scenario,JSON.stringify([{frames:30,forward:1},{frames:5}]));
  const result=invoke('--engine',process.env.GAME_EYE_UE_NATIVE,'--trusted-offline','--mode','game','--scenario',scenario,'--trace',
    '--map','/Engine/Maps/Templates/Template_Default');
  assert.equal(result.status,0,result.stderr);
  const capture=JSON.parse(readFileSync(join(out,'capture.json')));
  assert.equal(capture.engine,'Unreal');
  assert.equal(capture.mode,'Game');
  assert.match(capture.map,/Template_Default/);
  assert.ok(capture.actors.some(actor=>actor.components.some(c=>c.class==='StaticMeshComponent')));
  assert.equal(capture.frames.length,35);
  assert.ok(capture.frames[34].frame>capture.frames[0].frame);
  assert.equal(capture.frames[3].input.forward,1);
  assert.notDeepEqual(capture.frames[34].player,capture.frames[0].player);
  assert.equal(capture.frames[34].afterPlayer.length,3);
  assert.match(readFileSync(join(out,'timers.csv'),'utf8'),/Name,Count,C.Avg,Incl/);
  assertNative(capture);
});

function assertNative(capture) {
  assert.equal(capture.nullRhi,true);
  for (const key of ['streaming','widgets','blueprints','events']) assert.ok(Array.isArray(capture[key]),key);
  assert.equal(typeof capture.navigation,'boolean');
  assert.ok(capture.actors.every(a=>a.classPath && a.level));
  assert.equal(typeof capture.rendering['r.DynamicGlobalIlluminationMethod'],'number');
}

test('previous native capture meets the engine contract', {
  skip:!process.env.GAME_EYE_UE_CAPTURE,
},()=>{
  assertNative(JSON.parse(readFileSync(process.env.GAME_EYE_UE_CAPTURE)));
});

test('compiler-free Unreal commandlet exports actor and mesh inventories from an isolated map', {
  skip:!process.env.GAME_EYE_UE,
},t=>{
  const {out,invoke}=fixture(t);
  const result=invoke('--engine',process.env.GAME_EYE_UE,'--trusted-offline','--mode','commandlet',
    '--map','/Engine/Maps/Templates/Template_Default');
  assert.equal(result.status,0,result.stderr);
  const capture=JSON.parse(readFileSync(join(out,'capture.json')));
  assert.equal(capture.mode,'Editor');
  assert.equal(capture.engine,'Unreal');
  assert.match(capture.map,/Template_Default/);
  assert.equal(capture.frames.length,0);
  const meshes=capture.actors.flatMap(a=>a.components.filter(c=>c.class==='StaticMeshComponent' && c.mesh));
  assert.ok(meshes.some(c=>c.triangles>0 && c.materials.length && typeof c.nanite==='boolean'));
  assert.ok(capture.actors.some(a=>a.components.some(c=>c.class==='DirectionalLightComponent' && c.intensity>0)));
  assert.ok(Array.isArray(capture.streaming));
  assert.equal(typeof capture.partitioned,'boolean');
});

async function analyze(t,files,input) {
  const {root}=fixture(t);
  for (const [key,value] of Object.entries(files))
    writeFileSync(join(root,key),typeof value==='string'? value:JSON.stringify(value));
  return (await import('../plugins/game-eye/skills/game-eye/studio/unreal/index.mjs'))
    .analyze(input,{root,resolveFile:file=>join(root,file)});
}

test('offline Unreal import reports material, Nanite, pathfinding and runtime costs independently', async t=>{
  const capture = {engine:'Unreal',version:'5.9',mode:'PIE',map:'Test',units:'cm',
    actors:[{id:'Room.Crate',name:'Crate',class:'StaticMeshActor',position:[1,2,3],onNavMesh:false,
      components:[{class:'StaticMeshComponent',name:'Mesh',mesh:'/Game/Crate',triangles:300000,nanite:false,
        materials:[{asset:'/Game/Stone'},null]}]}],
    frames:[{frame:200,frameMs:10,usedMB:800},{frame:201,frameMs:47,usedMB:840}]};
  const report=await analyze(t,{'scene.json':capture},{capture:'scene.json',budget:{frameMs:35}});
  assert.equal(report.summary.p95FrameMs,47);
  assert.equal(report.summary.triangles,300000);
  assert.equal(report.summary.actors,1);
  for (const category of ['material','nanite','navigation','frame'])
    assert.ok(report.findings.some(f=>f.id.startsWith(category)),category);
});

test('Unreal C++ and Blueprint diagnostics link to source without copying arbitrary log text',async t=>{
  const log=String.raw`C:\Local\SecretProject\Source\Demo\Private\Pawn.cpp(42,21): error C2039: my-private-note
LogBlueprint: Error: [AssetLog] D:/SecretProject/Content/AI/Bot.uasset: [Compiler] missing my-private-note
LogScript: Warning: Accessed None trying to read property my-private-note
LogTemp: Display: ignore me
D:/SecretProject/Source/Demo/X.cpp:84:5: warning: my-private-note
LogWindows: Error: Fatal error: my-private-note`;
  const report=await analyze(t,{'build.log':log},{logs:['build.log']});
  assert.equal(report.findings.length,5);
  assert.ok(report.findings.some(f=>f.source==='Source/Demo/Private/Pawn.cpp' && f.line===42 && f.title.includes('C2039')));
  assert.ok(report.findings.some(f=>f.source==='Content/AI/Bot.uasset'));
  assert.ok(report.findings.some(f=>f.source==='Source/Demo/X.cpp' && f.line===84 && f.severity==='warning'));
  assert.ok(report.findings.some(f=>f.title.includes('Accessed None')));
  assert.ok(report.findings.some(f=>f.title.includes('Fatal error')));
  assert.doesNotMatch(JSON.stringify(report),/SecretProject|my-private-note/);
});

test('Unreal Insights timer export ranks exclusive cost and reports slow inclusive calls',async t=>{
  const trace='Name,Count,C.Avg,Incl,I.Max,Excl\n"Render, Mesh",2,1,0.066,0.041,0.022\nAI,100,50,0.200,0.002,0.080\n';
  const report=await analyze(t,{'timers.csv':trace},{insights:'timers.csv',budget:{timerMs:30}});
  assert.equal(report.summary.timers,2);
  assert.equal(report.measurements.timers[0].name,'AI');
  assert.equal(report.measurements.timers[0].exclusiveMs,80);
  assert.equal(report.measurements.timers[1].meanMs,33);
  assert.ok(report.findings.some(f=>f.id.includes('timer') && f.title.includes('Render, Mesh')));
  await assert.rejects(analyze(t,{'raw.utrace':'tracedata'},{insights:'raw.utrace'}),/ExportTimerStatistics/);
});

test('raw inputs, oversized movement or untrusted project scenarios fail before any engine launch',t=>{
  const {invoke,out,root}=fixture(t);
  const scenario=join(root,'route.json');
  const args=['--mode','game','--map','/Engine/Maps/Templates/Template_Default','--scenario',scenario];
  writeFileSync(scenario,'[{"frames":8,"exec":"quit"}]');
  assert.match(invoke(...args).stderr,/trusted-offline/);
  for (const step of [{frames:8,exec:'quit'},{frames:3601},{frames:1,forward:2},{jump:1,frames:8}]) {
    writeFileSync(scenario,JSON.stringify([step]));
    assert.match(invoke(...args,'--trusted-offline').stderr,/scenario/i);
    assert.ok(!existsSync(out));
  }
});

test('Unreal diagnostics preserve world, Blueprint, UMG and graphics evidence with limits',async t=>{
  const capture={engine:'Unreal',mode:'Game',map:'Desert',nullRhi:true,partitioned:true,navigation:true,
    rendering:{'r.DynamicGlobalIlluminationMethod':1,'r.Lumen.DiffuseIndirect.Allow':0},
    widgets:[{id:'HUD.Button',class:'Button',visible:true,width:0,height:0}],
    streaming:[{asset:'/Game/Sub',requested:true,loaded:false}],
    actors:[{id:'Guard',name:'Guard',pathToPlayer:false,components:[
      {class:'NiagaraComponent',name:'Torch',active:true,effect:'None'},
      {class:'SkeletalMeshComponent',name:'Knight',skeleton:'/Game/Knight',animationRate:0,
        rigNodes:['AnimNode_TwoBoneIK','AnimNode_ControlRig']},
      {class:'LandscapeComponent',name:'Landscape',quads:127},
      {class:'StaticMeshComponent',name:'Floor',materials:[{asset:'Stone',pixelInstructions:1337}],simulating:true,collision:0}
    ]}],
    blueprints:[{asset:'/Game/Guard.Guard',error:true,nodes:17,diagnostics:[{graph:'Tick',guid:'ABCD',orphans:1}]}],
    events:[{class:'Guard',function:'Attack',exception:'InfiniteLoop',frame:40}],
    frames:[{frame:10,frameMs:12,player:[0,0,0]},{frame:11,frameMs:20,player:[3,4,0]}]};
  const report=await analyze(t,{'scene.json':capture},{capture:'scene.json',budget:{pixelInstructions:500}});
  for (const kind of ['physics','shader','blueprint','script','animation','niagara','lumen','streaming','path'])
    assert.ok(report.findings.some(f=>f.id.startsWith(kind)),kind);
  assert.equal(report.summary.playerDistanceCm,5);
  assert.equal(report.summary.rigNodes,2);
  assert.equal(report.summary.landscapeComponents,1);
  assert.equal(report.measurements.widgets[0].id,'HUD.Button');
  assert.ok(report.limitations.some(s=>s.includes('NullRHI')));
  assert.ok(!report.findings.some(f=>f.id.startsWith('widget')));
});

test('component evidence distinguishes disabled emitters, unresolved rig bindings and collision load',async t=>{
  const scene={engine:'Unreal',mode:'PIE',map:'Demo',frames:[],partitionStreamingComplete:false,actors:[
    {id:'A',name:'Actor',components:[
      {name:'Smoke',class:'NiagaraComponent',effect:'/Game/Smoke',active:true,emitters:3,enabledEmitters:0},
      {name:'Foot',class:'ControlRigComponent',rig:'/Game/FootIK',mappings:5,unboundMappings:2},
      {name:'Trigger',class:'BoxComponent',profile:'Trigger',overlaps:24}]}]};
  const report=await analyze(t,{'scene.json':scene},{capture:'scene.json',budget:{overlaps:12}});
  for (const kind of ['niagara','rig','collision','partition']) assert.ok(report.findings.some(f=>f.id.startsWith(kind)),kind);
  assert.equal(report.summary.niagaraEmitters,3);
});

test('one movement tick uses its post-action observation and never guesses movement without that observation',async t=>{
  const input={forward:1,right:0,jump:false};
  const frame={frame:1,player:[0,0,0],input};
  const report=afterPlayer=>analyze(t,{'one.json':{engine:'Unreal',mode:'Game',map:'Demo',
    actors:[],frames:[{...frame,afterPlayer}]}},{capture:'one.json'});
  const moved=await report([3,4,0]);
  assert.equal(moved.summary.playerDistanceCm,5);
  assert.ok(!moved.findings.some(f=>f.id==='movement/stationary'));
  assert.ok(!(await report(undefined)).findings.some(f=>f.id==='movement/stationary'));
  assert.ok((await report([0,0,0])).findings.some(f=>f.id==='movement/stationary'));
});
