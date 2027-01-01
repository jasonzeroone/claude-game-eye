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
import {exercise} from '../plugins/game-eye/skills/game-eye/studio/development/reliability.mjs';
const purchase={name:'buy',steps:[{kind:'action',id:'buy',mechanic:'store',expect:[{path:'coins',value:4}]}]};
test('inconsistent outcomes trigger repeat testing and surviving faults prevent a clean bill of health',async t=>{
 const {root}=fixture(t);
 let n=0;
 const adapter={reset(){},input(){return {coins:++n===2?3:4}}};
 const record=await exercise(adapter,{routes:[purchase],repeat:2,kind:'engine',build:'1'.repeat(64)});
 assert.equal(record.runs.length,4);
 const r=await inspect(root,{modules:{reliability:{...record,mechanics:['store','battle'],faults:[{id:'miss',baseline:'passed',mutant:'passed'}]}}});
 const result=r.results.reliability;
 assert.equal(result.summary.unstable,1);
 assert.equal(result.summary.survived,1);
 assert.equal(result.summary.missing,2);
 assert.deepEqual(result.sources,['engine']);
 assert.equal(r.gate.pass,false);
});

test('the repair cycle builds independent variants, verifies a demonstrated regression and detects a controlled broken rule', {skip:!process.env.GAME_EYE_LIBS},async t=>{
 const {root,put,ctx,read}=fixture(t);
 const {cycle}=await import('../plugins/game-eye/skills/game-eye/studio/development/cycle.mjs');
 const source='let coins = 3; window.__gameEyePlay={disposable:true,reset(){},act(){},observe:()=>({state:{coins}})};';
 put('web/index.html','<script src="main.js"></script>');
 put('web/main.js',source);
 const config={folder:'web',entry:'index.html',routes:[purchase],mechanics:['store'],
   patches:[{file:'main.js',find:'coins = 3;',replace:'coins = Math.max(4,3);'}],
   targets:[{id:'buy',path:'coins',file:'main.js',symbol:'coins'}]};
 await assert.rejects(cycle(ctx,config),/allow-play/);
 const r=await cycle(ctx,config,{allowPlay:true});
 assert.equal(r.before.failed,1);
 assert.equal(r.candidates.length,3);
 assert.equal(r.candidates.filter(c=>c.acceptable).length,2);
 assert.equal(r.best.id,2);
 assert.ok(r.best.changedChars<r.candidates.find(c=>c.id===1).changedChars);
 assert.equal(r.best.after.failed,0);
 assert.equal(r.best.after.killed,1);
 assert.equal(r.best.after.missing,0);
 assert.ok(r.candidates.some(c=>!c.acceptable));
 assert.equal(read(r.regression).steps[0].id,'buy');
 assert.equal(read(r.proposal).file,'web/main.js');
 assert.equal(readFileSync(join(root,'web/main.js'),'utf8'),source);
 assert.ok(!existsSync(join(root,r.folder,'scratch')));
});


test('a fix that hides a fault only after an unrelated step must fail the minimal regression', {skip:!process.env.GAME_EYE_LIBS},async t=>{
 const {ctx,put}=fixture(t);
 const {cycle}=await import('../plugins/game-eye/skills/game-eye/studio/development/cycle.mjs');
 put('web/index.html','<script src="main.js"></script>');
 put('web/main.js','let coins = 3; window.__gameEyePlay={disposable:true,reset(){},act(id){if(id==="look")coins=3;},observe:()=>({state:{coins}})};');
 const route={...purchase,steps:[{kind:'action',id:'look'},...purchase.steps]};
 const r=await cycle(ctx,{folder:'web',entry:'index.html',routes:[route],mechanics:['store'],
   patches:[{file:'main.js',find:'coins=3;',replace:'coins=4;'}]},{allowPlay:true});
 assert.equal(r.regressions.length,1);
 assert.ok(!r.best);
});


test('duplicate evidence cannot claim independent repetitions and a new session retries transient crashes',async t=>{
 const {root,put}=fixture(t);
 let attempts=0;
 const adapter={reset(){attempts++},input(){if(attempts===1)throw Object.assign(Error('crash'),{code:'GAME_CRASH'});return {coins:4}}};
 const record=await exercise(adapter,{routes:[purchase],repeat:2,kind:'engine',build:'a'.repeat(64)});
 assert.equal(attempts,4);
 const good=record.runs[1];
 put('runs.json',{...record,runs:[good,good],faults:[{id:'mutation',baseline:'passed',mutant:'failed'}]});
 const run=()=>inspect(root,{modules:{reliability:{file:'runs.json',mechanics:['store'],expected:['b'.repeat(64)]}}});
 assert.equal((await run()).gate.pass,false);
 put('runs.json',{...record,runs:record.runs.slice(1)});
 const r=await run();
 assert.ok(r.findings.some(f=>f.id.startsWith('absent.')));
});
