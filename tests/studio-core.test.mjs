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
import {workspaceContext,redact} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
test('project inputs stay local, omit credentials and keep reports separate', t=>{
  const root=workspace(t);
  writeFileSync(join(root,'frame.json'),'{}');
  const c=workspaceContext(root);
  assert.equal(c.resolveFile('frame.json'),join(c.root,'frame.json'));
  for (const path of ['../frame.json','C:/Windows','//host/share','.git/config','token.env','../.env']) assert.throws(()=>c.resolveFile(path));
  const s=JSON.stringify(redact({password:'oops',note:'Bearer ABCDEF.123 token=hunter2',authToken:'tokenxyz',fps:50}));
  assert.doesNotMatch(s,/oops|hunter2|ABCDEF|tokenxyz/);
  assert.match(s,/50/);
});

test('an inspection persists only measured results, records history, enforces release checks and never implicitly plays',async t=>{
 const {inspect}=await import('../plugins/game-eye/skills/game-eye/studio/inspect.mjs');
 const root=workspace(t);
 writeFileSync(join(root,'game.js'),'window.__gameEyePlay = {};');
 const plan={name:'Harbor',modules:{assets:{release:true},network:{clients:8}},gate:{required:['assets','network'],maxErrors:0}};
 const first=await inspect(root,plan);
 assert.equal(first.gate.pass,false);
 assert.equal(first.findings[0].status,'observed');
 assert.ok(existsSync(join(root,'.eye/studio',first.id,'report.json')));
 writeFileSync(join(root,'game.js'),'let a=1;');
 const second=await inspect(root,plan);
 assert.equal(second.gate.pass,true);
 assert.equal(second.findings[0].status,'resolved');
 assert.equal(second.history.length,2);
 assert.equal((await inspect(root,{...plan,modules:{play:{entry:'remote.html'}}})).gate.pass,false);
 await assert.rejects(()=>inspect(root,{modules:{unknown:{}}}));
});

test('strict gates fail on incomplete device evidence and shipped development hooks',async t=>{
 const {inspect}=await import('../plugins/game-eye/skills/game-eye/studio/inspect.mjs');
 const root=workspace(t);
 writeFileSync(join(root,'release.js'),'window.__eye = attachEye();');
 const r=await inspect(root,{modules:{devices:{results:[{label:'Mobile',kind:'simulated',platform:'chromium',
   checks:[{id:'tap',passed:null}]}]},assets:{release:true}},gate:{blockUnverified:true}});
 assert.equal(r.findings.find(x=>x.module==='devices').status,'unverified');
 assert.equal(r.gate.errors,1);
 assert.ok(!r.gate.checks.at(-1).pass);
});

test('Unreal game thread counter is visible to CPU budgets',async t=>{
 const {inspect}=await import('../plugins/game-eye/skills/game-eye/studio/inspect.mjs');
 const root=workspace(t);
 writeFileSync(join(root,'scene.json'),JSON.stringify({engine:'Unreal',units:'cm',actors:[],frames:[{frameMs:20,gameMs:18}]}));
 const r=await inspect(root,{modules:{analysis:{unreal:'scene.json',budgets:{cpuMs:10}}}});
 assert.ok(r.findings.some(f=>f.id==='performance.cpuMs'));
});

test('sensitively named fields are suppressed even with quotes and spaces',()=>{
 const text=redact('{"password": "two words here", "authToken":"key123"}\nsecret=trailing words here\nAuthorization: Bearer hello');
 assert.doesNotMatch(text,/words|key123|hello/);
});

test('changed device result clears the same exercised input but never credits a different target',async t=>{
 const {inspect}=await import('../plugins/game-eye/skills/game-eye/studio/inspect.mjs');
 const root=workspace(t);
 const check=(passed,targetHz=60)=>{
  writeFileSync(join(root,'devices.json'),JSON.stringify({results:[{label:'Lab',platform:'chromium',kind:'simulated',
    targetHz,frameMs:[14,15],checks:[{id:'start',passed}]}]}));
  return inspect(root,{modules:{devices:{file:'devices.json'}}});
 };
 const initial=await check(false);
 const next=await check(true,120);
 assert.equal(next.findings.find(f=>f.key==='devices:input.Lab.start').status,'unverified');
 await check(false);
 const fixed=await check(true);
 assert.equal(fixed.findings.find(f=>f.key==='devices:input.Lab.start').status,'resolved');
});

test('strict checks flag missing requested counters and reject misspelled gate settings',async t=>{
 const {inspect}=await import('../plugins/game-eye/skills/game-eye/studio/inspect.mjs');
 const root=workspace(t);
 const modules={analysis:{frames:[{frameMs:10}],budgets:{gpuMs:12}}};
 const r=await inspect(root,{modules,gate:{blockUnverified:true}});
 assert.equal(r.gate.pass,false);
 assert.ok(r.findings.find(f=>f.status==='unverified'&&f.id.includes('gpuMs')));
 await assert.rejects(inspect(root,{modules,gate:{maxError:0}}),/criteria/);
});
