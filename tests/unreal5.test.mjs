import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,mkdirSync} from 'node:fs';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/unreal5/index.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';

function project(t,extra={}){
  const root=mkdtempSync(join(tmpdir(),'eye-ue5-'));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:3}));
  const ctx={...workspaceContext(root),out:join(root,'out')};
  mkdirSync(ctx.out);
  const capture={deepVersion:1,engine:'Unreal',map:'Harbor',mode:'Game',actors:[{id:'Harbor.Dock',name:'Dock',class:'Actor',components:[]}],
    nullRhi:false,network:{standalone:true},frames:[],blueprints:[],behaviorTrees:[],...extra};
  writeFileSync(join(root,'capture.json'),JSON.stringify(capture));
  return {ctx,run:options=>analyze({capture:'capture.json',...options},ctx)};
}
test('Blueprint execution flow follows entry pins, separates dead islands from pure nodes and marks sampled native calls',async t=>{
 const asset='/Game/Player.Player';
 const bp={asset,dependencies:['/Game/Inventory'],flowGraphs:[{name:'Equip',nodes:[
   {id:'start',kind:'Event',entry:true,next:['buy']},
   {id:'buy',kind:'CallFunction',exec:true,next:[],native:'/Script/Game.Shop:Buy'},
   {id:'pure',kind:'Math',next:[]},
   {id:'orphan',kind:'Branch',exec:true,next:['exit']},
   {id:'exit',kind:'Return',exec:true,next:[]}
 ]}]};
 const {ctx,run}=project(t,{blueprints:[bp],events:[{frame:2,blueprint:asset,graph:'Equip',guid:'buy',function:'ExecuteUbergraph_Player'}]});
 const r=await run();
 assert.equal(r.summary.unreachable,2);
 assert.equal(r.summary.observedCalls,1);
 assert.deepEqual(r.flow.dependencies,[{asset,target:'/Game/Inventory'}]);
 assert.equal(r.flow.events[0].native,'/Script/Game.Shop:Buy');
 assert.ok(r.findings.some(f=>f.title.includes('Unreachable')&&f.detail.includes('orphan')));
 const svg=readFileSync(join(ctx.out,'blueprint-flow.svg'),'utf8');
 assert.match(svg,/Equip/);assert.match(svg,/Buy/);
});

test('generate a read-only Unreal Automation test with explicit map and class assertions, rejecting source injection',async t=>{
 const {ctx,run}=project(t);
 for (const bad of [{name:'A#bad'},{map:'/Game/../../No'},{classes:{'Actor()':2}},{classes:{Actor:-1}},{map:'/Game/Other'}])
   await assert.rejects(()=>run({automation:{name:'Dock',map:'/Game/Harbor',classes:{Actor:1},...bad}}),/Automation/);
 const r=await run({automation:{name:'Dock',map:'/Game/Harbor',classes:{Actor:1}}});
 assert.ok(r.artifacts.some(a=>a.path==='GameEyeDock.cpp'));
 const text=readFileSync(join(ctx.out,'GameEyeDock.cpp'),'utf8');
 assert.match(text,/GameEye.Generated.Dock/);assert.match(text,/\/Game\/Harbor/);
 assert.match(text,/Actor/);assert.doesNotMatch(text,/LoadMap|SavePackage|ExecCmd/);
});

test('find unresolved streaming, Blackboard, GAS, emitter and replication problems with links to the affected actors',async t=>{
 const {run}=project(t,{
   partitioned:true,partitionStreamingComplete:false,
   streaming:[{asset:'/Game/Cell',requested:true,loaded:false}],frames:[{partitionReady:false,pendingLevels:1},{partitionReady:false,pendingLevels:2}],
   network:{mode:2,standalone:false,inLost:4,outLost:0,clients:1},
   actors:[{id:'Harbor.Dock',class:'Actor',net:{replicates:false},components:[
      {name:'Dust',class:'NiagaraComponent',effect:'/Game/Dust',enabledEmitters:9,active:true},
      {name:'Power',abilitySystem:true,replicates:true,abilities:[{ability:'',level:0}]},
      {name:'AI',behaviorTree:'/Game/Guard',activeTask:'Chase'}]}],
   behaviorTrees:[{asset:'/Game/Guard',root:true,blackboard:'/Game/Memory',keys:[{name:'Patrol',type:'Vector'}],nodes:[{name:'Chase',reads:['Enemy']}]}]
 });
 const r=await run({budget:{streamingFrames:1,emitters:4}});
 for(const id of ['streaming','blackboard','ability','emitters','replication','packet'])assert.ok(r.findings.some(f=>f.id.startsWith(id+'.')),id);
 assert.equal(r.streaming.tailFrames,2);
 assert.equal(r.ai.running[0].activeTask,'Chase');
 assert.equal(r.niagara[0].actor,'Harbor.Dock');
 assert.equal(r.abilities[0].specs.length,1);
 assert.equal(r.network.clients,1);
});

test('Unreal Insights groups actual render timers by family, checks means without summing overlaps and exposes missing timings',async t=>{
 const {ctx,run}=project(t);
 writeFileSync(join(ctx.root,'timers.csv'),'Name,Count,Incl,Excl\nNanite::Cull,2,0.006,0.001\nLumenReflections,1,0.004,0.002\nVirtual Shadow Maps,1,0.002,0.001\nNiagara Tick,1,0.0004,0.0002\n');
 const r=await run({insights:'timers.csv',budget:{naniteMs:2,lumenMs:8,niagaraMs:1,vsmMs:1}});
 assert.equal(r.profile.nanite[0].meanMs,3);
 assert.equal(r.profile.vsm.length,1);
 assert.equal(r.profile.lumen.length,1);
 assert.equal(r.profile.niagara.length,1);
 assert.deepEqual(r.findings.map(f=>f.id).sort(),['profile.nanite','profile.vsm']);
 const noRender=project(t,{nullRhi:true});
 const deficit=await noRender.run({budget:{vsmMs:1}});
 assert.ok(deficit.findings.some(f=>f.id==='unverified.profile.vsm'));
 assert.ok(deficit.limitations.some(s=>s.includes('NullRHI')));
});

test('independently paired peer snapshots distinguish actor drift from missing relevance evidence',async t=>{
 const actor={id:'/Game/UEDPIE_2_Harbor.Dock',class:'Dock',position:[2,1,0],net:{replicates:true,movement:true,role:3}};
 const {run,ctx}=project(t,{network:{standalone:false,mode:2,clients:1},actors:[actor,{...actor,id:'Harbor.Lift'}]});
 const peer={deepVersion:1,engine:'Unreal',map:'UEDPIE_1_Harbor',network:{mode:3,standalone:false},actors:[{...actor,id:'/Game/UEDPIE_1_Harbor.Dock',position:[8,9,0],net:{role:1}}]};
 writeFileSync(join(ctx.root,'client.json'),JSON.stringify(peer));
 const r=await run({peer:'client.json',budget:{driftCm:5}});
 assert.equal(r.peers[0].distanceCm,10);
 assert.ok(r.findings.some(f=>f.id.startsWith('drift.')));
 assert.ok(r.findings.some(f=>f.id.startsWith('unverified.relevance.')));
 await assert.rejects(run({peer:'capture.json'}),/client/);
});
test('a graph with a missing execution edge cannot establish unreachable nodes',async t=>{
 const {run}=project(t,{blueprints:[{asset:'/Game/B',flowGraphs:[{name:'Input',nodes:[
   {kind:'Entry',id:'e',entry:true,next:['missing']},{kind:'Target',id:'t',exec:true,next:[]}]}]}]});
 const r=await run();
 assert.equal(r.summary.unreachable,0);
 assert.ok(r.findings.some(f=>f.id.startsWith('unverified.graph.')));
});
