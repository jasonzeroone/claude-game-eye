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
test('a shipping approval binds the exact two builds, full revision, platforms and verified test outcomes',async t=>{
 const {root,ctx,put}=fixture(t);
 const {manifest}=await import('../plugins/game-eye/skills/game-eye/studio/readiness.mjs');
 const revision='1'.repeat(40),packages={linux:'linux',windows:'win'};
 const receipts={};
 for(const [platform,folder] of Object.entries(packages)){
   put(folder+'/common.json',{x:1});
   put(folder+'/game.bin',platform);
   put(platform+'.json',{platform,revision,build:manifest(ctx,folder).build,checks:{smoke:true},kind:'engine'});
   receipts[platform]=platform+'.json';
 }
 const config={packages,receipts,revision,required:['smoke'],shared:['common.json'],approvers:['lead']};
 const run=()=>inspect(root,{modules:{protection:config}});
 const before=await run();
 assert.equal(before.gate.pass,false);
 assert.equal(before.results.protection.summary.verified,2);
 const {approve}=await import('../plugins/game-eye/skills/game-eye/studio/development/protection.mjs');
 approve(ctx,config,'lead',before.results.protection.summary.review);
 assert.equal((await run()).gate.pass,true);
 put('win/common.json',{x:2});
 let result=await run();
 assert.equal(result.gate.pass,false);
 assert.ok(result.findings.some(f=>f.id==='drift.common.json'));
 assert.ok(result.findings.some(f=>f.id==='receipt.windows'));
});

test('unsafe production configuration blocks browser activation before launch without reporting values',async t=>{
 const {root,put}=fixture(t);
 put('demo/index.html','<script src="main.js"></script>');
 put('demo/main.js','const settings={environment:"production",apiKey:"never-share-real-values"}; wallet.connect();');
 const r=await inspect(root,{modules:{play:{entry:'demo/index.html'}}},{allowPlay:true});
 assert.match(r.findings[0].detail,/Unsafe test environment/);
 assert.doesNotMatch(JSON.stringify(r),/never-share/);
 const {preflight}=await import('../plugins/game-eye/skills/game-eye/studio/development/preflight.mjs');
 put('demo/main.js','const settings={environment:"test"};');
 put('demo/.env','secret');
 assert.throws(()=>preflight(join(root,'demo/index.html')),/Unsafe test environment/);
});


test('shipping blockers stay closed regardless of error budgets and surface leftover development components',async t=>{
 const {root,put}=fixture(t);
 put('web/index.html','<script>window.__gameEyeRecording = true;</script>');
 put('web/settings.json',{environment:'production',apiKey:'test-fixture-only'});
 const protection={packages:{web:'web'},revision:'2'.repeat(40),approvers:['lead'],required:['smoke']};
 const r=await inspect(root,{modules:{protection},gate:{maxErrors:999}});
 assert.equal(r.gate.pass,false);
 assert.ok(r.findings.some(f=>f.id==='sensitive.web'));
 assert.ok(r.findings.some(f=>f.id.includes('probe')));
 assert.ok(!JSON.stringify(r).includes('test-fixture-only'));
});


test('matching release receipts cannot approve packaged credential fields even with legitimate production mode',async t=>{
 const {root,ctx,put}=fixture(t);
 const {manifest}=await import('../plugins/game-eye/skills/game-eye/studio/readiness.mjs');
 const {approve}=await import('../plugins/game-eye/skills/game-eye/studio/development/protection.mjs');
 const revision='3'.repeat(40);
 const protection={packages:{web:'web'},receipts:{web:'evidence.json'},revision,approvers:['lead'],required:['smoke']};
 for(const key of ['privateKey','private_key','seedPhrase','seed-phrase','mnemonic']){
  put('web/settings.json',{mode:'production',[key]:'placeholder-example'});
  put('evidence.json',{platform:'web',revision,kind:'engine',checks:{smoke:true},build:manifest(ctx,'web').build});
  const r=await inspect(root,{modules:{protection}});
  assert.equal(r.results.protection.summary.verified,1);
  assert.throws(()=>approve(ctx,protection,'lead',r.results.protection.summary.review),/passing/);
  assert.ok(r.findings.some(f=>f.id==='sensitive.web'));
  assert.ok(!JSON.stringify(r).includes('placeholder-example'));
 }
});
