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
const eng=join(studio,'engineering');
const tool=join(eng,'run.mjs');
test('both hosts invoke all 30 engineering rules for game code tasks, with a matching audit checklist',async t=>{
 const skill=readFileSync(join(studio,'../SKILL.md'),'utf8');
 assert.match(skill,/studio\/engineering\/rules.md/);
 const {rules}=await import('../plugins/game-eye/skills/game-eye/studio/engineering/rules.mjs');
 assert.deepEqual(rules.map(r=>r.id),Array.from({length:30},(_,i)=>i+1));
 assert.equal(rules[5].criteria.length,5);
 assert.ok(rules.every(r=>r.criteria.length>0));
 assert.match(rules[29].criteria.join(' '),/CheckpointVerifier/);
 assert.match(rules[12].criteria.join(' '),/0.85/);
 const {ctx,put,root}=fixture(t);
 put('src/a.js','class Player {}');
 put('web/index.html','<canvas></canvas>');
 const {prepare}=await import('../plugins/game-eye/skills/game-eye/studio/engineering/index.mjs');
 const review=prepare(ctx,{source:'src',folder:'web'});
 assert.equal(review.rows.length,rules.flatMap(r=>r.criteria).length);
 assert.ok(review.rows.every(row=>row.status==='unverified'));
 const r=await inspect(root,{modules:{engineering:{source:'src',folder:'web'}},gate:{maxErrors:999}});
 assert.equal(r.results.engineering.summary.rules,30);
 assert.equal(r.gate.pass,false);
});


test('a review binds evidence to each criterion, the exact code and the delivered build, including mandatory checks',async t=>{
 const {ctx,put,root}=fixture(t);
 put('src/game.ts','class Player {}');put('web/game.js','class Player {}');
 put('evidence.txt','Outcome of a disposable run');
 const {prepare}=await import('../plugins/game-eye/skills/game-eye/studio/engineering/index.mjs');
 const options={source:'src',folder:'web',review:'review.json'};
 const report=prepare(ctx,options);
 const testRun=async()=>{
   put('review.json',report);
   return inspect(root,{modules:{engineering:options},gate:{maxErrors:999}});
 };
 for(const r of report.rows)Object.assign(r,{status:'verified',evidence:'evidence.txt',note:'Reviewed against recorded fixture'});
 let r=await testRun();
 assert.equal(r.gate.pass,false);
 assert.ok(r.findings.some(f=>f.id==='smoke'));
 assert.equal(r.results.engineering.summary.verified,64);
 report.rows[0].status='excluded';
 report.rows[0].note='';
 report.rows.find(row=>row.id==='6.1').status='excluded';
 r=await testRun();
 assert.ok(r.findings.some(f=>f.id==='criterion.1.1'));
 assert.ok(r.findings.some(f=>f.id==='criterion.6.1'));
 put('src/game.ts','class Player { dead = true }');
 r=await testRun();
 assert.equal(r.results.engineering.error,true);
 assert.match(r.findings[0].detail,/stale/i);
});


test('the builder emits a fresh offline package, strips browser types, preserves private server code outside web and rejects syntax errors',t=>{
 const {root,put,read}=fixture(t);
 put('src/index.html','<script type="module" src="main.mjs"></script>');
 put('src/main.mjs',"import {x} from './blockchain/Client.ts';");
 put('src/blockchain/Client.ts','export const x:number=1');
 put('src/blockchain/CheckpointVerifier.ts','export const privateVerifier=true;');
 const run=(...args)=>spawnSync(process.execPath,[tool,'build','--root',root,...args],{encoding:'utf8'});
 const a=run('--2d-only');
 assert.equal(a.status,0,a.stderr);
 const pack=JSON.parse(a.stdout);
 assert.ok(!existsSync(join(root,pack.folder,'blockchain/CheckpointVerifier.js')));
 assert.match(readFileSync(join(root,pack.folder,'main.mjs'),'utf8'),/Client\.js/);
 assert.doesNotMatch(readFileSync(join(root,pack.folder,'blockchain/Client.js'),'utf8'),/:number/);
 assert.match(pack.build,/^[a-f0-9]{64}$/);
 put('src/main.mjs','broken parse ???');
 const broken=run('--2d-only');
 assert.notEqual(broken.status,0);
 assert.match(broken.stderr,/syntax|parse/i);
 assert.ok(existsSync(join(root,pack.folder,'index.html')));
});


test('unavailable assets, exceptions, rejected promises and nonfinite positions fail a real 60-frame smoke run',{skip:!process.env.GAME_EYE_LIBS},async t=>{
 const {ctx,put,read}=fixture(t);
 put('web/index.html',`<canvas></canvas><img src="gone.png"><script>
 let frame=0;function loop(){frame++;requestAnimationFrame(loop)}loop();
 window.__gameEyeVision=()=>({mode:'2d',frame,player:{x:NaN,y:1},entities:[]});
 Promise.reject(Error("sample"));setTimeout(()=>{throw Error("oops")},20);
 </script>`);
 const {smoke}=await import('../plugins/game-eye/skills/game-eye/studio/engineering/smoke.mjs');
 await assert.rejects(smoke(ctx,{folder:'web'}),/allow-play/);
 const outcome=await smoke(ctx,{folder:'web',flat:true,allowPlay:true,cleanBuild:true});
 const evidence=read(outcome.file);
 assert.equal(outcome.pass,false);
 const r=evidence.runs[0];
 for(const key of ['runtimeErrors','rejections','invalidCoordinates','missingAssets'])assert.ok(r[key]>0,key);
 assert.ok(r.frames>=60);
 assert.doesNotMatch(JSON.stringify(evidence),/oops/);
});

test('the starter CLI exercises the tower, reset, Vision and safe areas, ties smoke to source and blocks unfinished reviews',{skip:!process.env.GAME_EYE_LIBS,timeout:70000},t=>{
 const {root}=fixture(t);
 const cmd=(op,dir,...args)=>spawnSync(process.execPath,[tool,op,'--root',dir,...args],{encoding:'utf8',timeout:50000});
 const created=cmd('create',root,'--2d-only');
 assert.equal(created.status,0,created.stderr);
 const project=join(root,readdirSync(root).find(p=>p.startsWith('game-eye-')));
 assert.equal(cmd('smoke',project).status,1);
 const prepared=cmd('prepare',project);
 assert.equal(prepared.status,0,prepared.stderr);
 const {file}=JSON.parse(prepared.stdout);
 const check=cmd('smoke',project,'--allow-play');
 assert.equal(check.status,0,check.stderr+check.stdout);
 const result=JSON.parse(check.stdout);
 assert.equal(result.runs.length,1);
 for(const label of ['play','vision','behind','front','phone','wide'])assert.ok(result.runs[0].images.includes('2d-'+label+'.png'));
 const verify=cmd('verify',project,'--review',file,'--smoke',result.file);
 assert.equal(verify.status,2,verify.stderr);
 assert.equal(JSON.parse(verify.stdout).summary.verified,2);
 writeFileSync(join(project,'src/style.css'),'/* changed */');
 assert.match(cmd('smoke',project,'--allow-play').stderr,/stale/i);
});

test('the shipping scan rejects each remaining engineering development hook independently',async t=>{
 const {root,put}=fixture(t);
 for(const hook of ['__gameEyeVision','__gameEyeCheckpoint','__eyeSmoke']){
   put('web/index.html','<script>window.'+hook+'=()=>({})</script>');
   const protection={packages:{web:'web'},revision:'2'.repeat(40),approvers:['lead'],required:['smoke']};
   const r=await inspect(root,{modules:{protection}});
   assert.ok(r.findings.some(f=>f.id.includes('probe')),hook);
 }
});

test('runtime evidence cannot erase a recorded defect, omit the second view, interrupt, or outlive its source',async t=>{
 const {ctx,root,put}=fixture(t);
 put('src/art.js','player');put('web-abc/index.html','mock');put('evidence.txt','observed');
 const {prepare}=await import('../plugins/game-eye/skills/game-eye/studio/engineering/index.mjs');
 const input={source:'src',folder:'web-abc',review:'check.json',smoke:'runtime.json'};
 const report=prepare(ctx,input);
 for(const row of report.rows)Object.assign(row,{status:'verified',note:'scoped observation',evidence:'evidence.txt'});
 const run={frames:100,runtimeErrors:0,invalidCoordinates:0,missingAssets:0,rejections:0};
 const {source,build}=report;
 put('.eye/builds/web-abc.json',{source,build,three:'0.187.0',folder:input.folder});
 const measurement={source,build,kind:'browser',cleanBuild:true,runs:[{...run,mode:'2d'},{...run,mode:'3d'}]};
 async function pass(){
   put(input.review,report);put(input.smoke,measurement);
   const r=await inspect(root,{modules:{engineering:input},gate:{maxErrors:999}});
   return r.gate.pass;
 }
 assert.equal(await pass(),true);
 const row=report.rows.find(r=>r.id==='17.1');
 row.status='failed';assert.equal(await pass(),false);
 row.status='unverified';measurement.runs[1].interrupted=true;assert.equal(await pass(),false);
 delete measurement.runs[1].interrupted;
 const other=measurement.runs.pop();assert.equal(await pass(),false);
 measurement.runs.push(other);measurement.source='a'.repeat(64);assert.equal(await pass(),false);
 measurement.source=source;
 put('src/art.js','new source');report.source=prepare(ctx,input).source;
 assert.equal(await pass(),false);
});

test('the game cannot replace capture filenames or output markup in smoke galleries',{skip:!process.env.GAME_EYE_LIBS},async t=>{
 const {ctx,put,root}=fixture(t);
 put('web/index.html',`<script>
 let frame=0;function loop(){frame++;requestAnimationFrame(loop)}loop();
 window.__gameEyeVision=()=>({mode:'2d',frame,player:{x:0,y:1},entities:[]});
 window.__eyeSmoke=()=>({frames:{'2d':200},runtimeErrors:0,invalidCoordinates:0,missingAssets:0,rejections:0,
  mode:'<em>fake</em>',images:['<b>fake</b>']});
 </script>`);
 const {smoke}=await import('../plugins/game-eye/skills/game-eye/studio/engineering/smoke.mjs');
 const r=await smoke(ctx,{folder:'web',flat:true,allowPlay:true,cleanBuild:true});
 assert.equal(r.runs[0].mode,'2d');
 assert.deepEqual(r.runs[0].images,['2d-play.png']);
 assert.doesNotMatch(readFileSync(join(root,r.gallery),'utf8'),/fake/i);
});
