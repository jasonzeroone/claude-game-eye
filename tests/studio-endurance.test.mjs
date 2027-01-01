import assert from 'node:assert/strict';
import {test} from 'node:test';
import {join,resolve,dirname} from 'node:path';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const studio=fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/',import.meta.url));
function workspace(t) {
  const dir=mkdtempSync(join(tmpdir(),'game-eye-studio-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  return dir;
}
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/endurance/index.mjs';
test('soak evidence flags steady heap growth, deteriorating cadence, memory pressure and lost coverage',()=>{
 const samples=Array.from({length:60},(_,i)=>({ms:i*1000,heapMB:20+i*2,frameMs:10+i*.3,area:i%2?'A':'B',entities:20+i,inventory:200+i,batteryPct:83-i/10,batteryC:35+i/5}));
 const r=analyze({samples,expectedSeconds:3600,crash:'out-of-memory'});
 assert.equal(r.summary.elapsedSeconds,59);
 assert.equal(r.summary.transitions,59);
 assert.ok(r.summary.batteryDrop>5);
 for(const id of ['memory','degradation','unverified.duration','crash'])assert.ok(r.findings.some(f=>f.id===id));
 assert.throws(()=>analyze({samples:[{ms:1},{ms:0}]}));
});

test('collector gates gameplay and records two cooperating policies, transitions and live telemetry', {skip:!process.env.GAME_EYE_LIBS},async t=>{
 const {collect}=await import('../plugins/game-eye/skills/game-eye/studio/endurance/collect.mjs');
 const root=workspace(t),ctx=(await import('../plugins/game-eye/skills/game-eye/studio/context.mjs')).workspaceContext(root);
 writeFileSync(join(root,'index.html'),readFileSync(join(studio,'play/demo/index.html')));
 const plan={entry:'index.html',players:['beginner','competitive'],seconds:1,intervalMs:80,goals:['tutorial.done']};
 await assert.rejects(collect(plan,ctx,{}),/allow-play/);
 const {createRequire}=await import('node:module');
 const {chromium}=createRequire(join(process.env.GAME_EYE_LIBS,'test.cjs'))('playwright');
 const result=await collect(plan,ctx,{allowPlay:true,chromium});
 assert.ok(result.samples.length>=4);
 assert.ok(result.samples.at(-1).ms>=1000);
 assert.ok(result.coverage.areas.Dock>0);
 assert.ok(result.coverage.episodes>=1);
 assert.equal(result.policy.length,2);
 assert.ok(result.samples[0].heapMB>0);
 assert.ok(existsSync(join(root,result.file)));
});

test('device CLI takes a real bounded adapter series and reports aggregate evidence',{skip:!process.env.GAME_EYE_GPU},t=>{
 const root=workspace(t);
 writeFileSync(join(root,'gpu.json'),JSON.stringify({mode:'gpu',seconds:2,intervalMs:500}));
 const r=spawnSync(process.execPath,[join(studio,'endurance/run.mjs'),'--root',root,'--plan','gpu.json'],{encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);
 const result=JSON.parse(r.stdout);
 assert.ok(result.metrics.temperatureC.count>=2);
});

test('coverage map correlates state changes to suspect shortcuts, repeated rewards and untested areas',async t=>{
 const root=workspace(t);
 const {inspect}=await import('../plugins/game-eye/skills/game-eye/studio/inspect.mjs');
 const samples=[{ms:0,heapMB:10,area:'Home'},{ms:1000,heapMB:11,area:'Exit'}];
 const r=await inspect(root,{modules:{endurance:{samples,coverage:{areas:{Home:1,Exit:1},actions:{'Home/jump':1},
   goals:['won'],deadEnds:0},expectedAreas:['Home','Exit','Tower'],events:[
   {id:'gift',kind:'reward',grant:'reward1'},{id:'gift',kind:'reward',grant:'reward1'},
   {id:'finish',kind:'goal',steps:1,expectedSteps:4}]}}});
 const result=r.results.endurance;
 assert.ok(result.artifacts[0].path.endsWith('.svg'));
 assert.ok(result.findings.some(f=>f.id.startsWith('duplicate')));
 assert.ok(result.findings.some(f=>f.id.startsWith('shortcut')));
 assert.ok(result.findings.some(f=>f.id.startsWith('unverified.area')));
});

test('short or interrupted series publish finite sample windows and deltas',()=>{
 for(const n of [1,2,3]){
   const {metrics}=analyze({samples:Array.from({length:n},(_,i)=>({ms:i*1000,heapMB:i+1}))});
   assert.ok(metrics.heapMB.windows.every(Number.isFinite));
   assert.equal(metrics.heapMB.delta,n-1);
 }
});

test('device plans cannot supply an executable or select a hardware session',async t=>{
 const {collect}=await import('../plugins/game-eye/skills/game-eye/studio/endurance/collect.mjs');
 const ctx=(await import('../plugins/game-eye/skills/game-eye/studio/context.mjs')).workspaceContext(workspace(t));
 for(const device of [{adb:'project-adb'},{session:'project-session'},{port:1234},{serial:'project-serial'}])
    await assert.rejects(collect({mode:'android',device,seconds:1,intervalMs:2000},ctx,{offlineTestDevice:true}),/command line/);
});

test('long runs reassemble bounded sample files for passive review and detect missing or replaced parts',async t=>{
 const root=workspace(t);
 const {workspaceContext}=await import('../plugins/game-eye/skills/game-eye/studio/context.mjs');
 const {saveMeasurements}=await import('../plugins/game-eye/skills/game-eye/studio/endurance/measurements.mjs');
 const ctx=workspaceContext(root);
 const samples=Array.from({length:86401},(_,i)=>({ms:i*1000,heapMB:50+(i%5)}));
 saveMeasurements(root,{expectedSeconds:86400,samples});
 const file='measurements.json';
 const index=JSON.parse(readFileSync(join(root,file)));
 assert.ok(index.parts.length>1);
 const evidence=analyze({file},ctx);
 assert.equal(evidence.summary.elapsedSeconds,86400);
 assert.equal(evidence.metrics.heapMB.count,86401);
 writeFileSync(join(root,index.parts[0].name),'[]');
 assert.throws(()=>analyze({file},ctx),/sample part/);
});
test('an unvisited goal and an unconfirmed load remain visible in a finished session',async t=>{
 const result=analyze({samples:[{ms:0,heapMB:1,entities:2},{ms:1000,heapMB:2,entities:1}],
   coverage:{goals:['quest.one']},expectedGoals:['quest.one','quest.two'],load:{entities:2,inventory:500}});
 assert.deepEqual(result.findings.map(f=>f.id).sort(),['unverified.goal.quest.two','unverified.load.entities','unverified.load.inventory']);
});
