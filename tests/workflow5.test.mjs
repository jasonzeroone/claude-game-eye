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
import {workspace} from '../plugins/game-eye/skills/game-eye/studio/app/workspace.mjs';
test('onboarding and no-code editor save validated immutable scenarios, require explicit consent and never overwrite a plan',async t=>{
 const {root,put,read}=fixture(t);
 put('web/index.html','<canvas></canvas>');
 const desktop=workspace([root]);
 t.after(()=>desktop.close());
 const send=(type,input)=>desktop.request({type,project:0,...input});
 const a=await send('routes');
 assert.equal(a.entry,'web/index.html');
 assert.equal(a.canSetup,true);
 await assert.rejects(send('setup'),/confirm/i);
 await send('setup',{confirm:true});
 assert.equal(read('game-eye.json').modules.knowledge.folder,'.');
 await assert.rejects(send('setup',{confirm:true}),/exists/i);
 const route={name:'coins',steps:[{kind:'action',id:'buy',mechanic:'store',expect:[{path:'coins',value:4}]}]};
 const saved=await send('saveRoute',{route});
 assert.equal((await send('routes')).routes[0].file,saved.file);
 assert.equal((await send('loadRoute',saved)).steps[0].expect[0].op,'eq');
 await assert.rejects(send('loadRoute',{file:'game-eye.json'}),/scenario/);
 await assert.rejects(send('saveRoute',{route:{name:'x',steps:[{kind:'eval'}]}}),/input/);
 await assert.rejects(send('replay',{entry:a.entry,play:true,route}),/allow-play/);
});


test('change analysis generates runnable boundary checks and replays only impacted tests with a hashed build and timeline',{skip:!process.env.GAME_EYE_LIBS},async t=>{
 const {root,ctx,put,read}=fixture(t);
 put('web/index.html','<script>let n=0;window.__gameEyePlay={disposable:true,reset(){n=0},act(){n=5},observe(){return {state:{gold:n}}}}</script>');
 put('code/Shop.cs','class Shop {}');
 put('code/UI.cs','class Button {}');
 put('code/data.ge.json',{systems:[
  {id:'shop',files:['Shop.cs'],action:'buy',rules:[{path:'gold',min:1,max:5}]},
  {id:'ui',files:['UI.cs'],tests:['menu']}]});
 const {replay,generate}=await import('../plugins/game-eye/skills/game-eye/studio/development/replay.mjs');
 const config={entry:'web/index.html',knowledge:{folder:'code',changed:['Shop.cs']},routes:[{name:'menu',steps:[{kind:'wait'}]}]};
 const selected=await generate(ctx,config);
 assert.equal(selected.routes.length,1);
 assert.equal(selected.routes[0].steps[0].expect.length,2);
 assert.equal(selected.routes[0].steps[0].mechanic,'shop');
 const result=await replay(ctx,selected,{allowPlay:true});
 assert.equal(result.pass,true);
 assert.equal(result.summary.runs,2);
 const report=read('.eye/studio/'+result.id+'/report.json');
 assert.ok(report.results.trace.summary.events>0);
 assert.equal(result.summary.coveragePct,100);
 assert.ok(existsSync(join(root,result.folder,'measurements.json')));
 assert.equal((await generate(ctx,{...config,knowledge:{folder:'code',changed:['new.cs']}})).routes.length,2);
});


test('daily oversight prioritizes repeated defects, writes local docs, binds optional GitHub action to reviewed bytes and destination',async t=>{
 const {root,ctx,put}=fixture(t);
 put('code/UI.js','// TODO fix');
 const {daily,draft,send}=await import('../plugins/game-eye/skills/game-eye/studio/development/oversight.mjs');
 const plan={modules:{knowledge:{folder:'code'}}};
 await inspect(root,plan);
 const latest=await inspect(root,plan);
 const report=daily(ctx,latest.id);
 assert.ok(report.tasks.some(task=>task.occurrences===2&&task.effort));
 assert.match(readFileSync(join(root,report.document),'utf8'),/UI.js/);
 const preview=draft(ctx,{repo:'Studio/Eye',kind:'issue',run:latest.id,key:report.tasks[0].key});
 const outbound=[];
 const transmit=async spec=>outbound.push(spec);
 await assert.rejects(send(ctx,{file:preview.file,approve:'wrong',repo:'Studio/Eye'},transmit),/approval/);
 await assert.rejects(send(ctx,{file:preview.file,approve:preview.approval,repo:'Studio/Another'},transmit),/approval/);
 assert.equal(outbound.length,0);
 await send(ctx,{file:preview.file,approve:preview.approval,repo:'Studio/Eye'},transmit);
 assert.equal(outbound[0].kind,'issue');
 const pr=draft(ctx,{repo:'Studio/Eye',kind:'pr',run:latest.id,head:'feature-demo',base:'main'});
 assert.notEqual(preview.approval,pr.approval);
 await send(ctx,{file:pr.file,approve:pr.approval,repo:'Studio/Eye'},transmit);
 assert.equal(outbound[1].head,'feature-demo');
});


test('standalone service checks finite overnight plans, stops on hold, and never activates gameplay without operator authority',t=>{
 const {root,put,read}=fixture(t);
 put('game-eye.json',{modules:{knowledge:{folder:'code'}}});
 put('code/item.js','class Item {}');
 const run=(...args)=>spawnSync(process.execPath,[join(studio,'development/run.mjs'),...args,'--root',root],{encoding:'utf8'});
 const outcome=run('watch','--count','1');
 assert.equal(outcome.status,0,outcome.stderr);
 const receipt=JSON.parse(outcome.stdout);
 assert.equal(receipt.completed.length,1);
 assert.ok(existsSync(join(root,receipt.completed[0].folder,'index.html')));
 put('.eye/STOP','');
 assert.equal(JSON.parse(run('watch','--count','2').stdout).completed.length,0);
 assert.match(run('replay','--config','game-eye.json').stderr,/allow-play/);
 assert.match(run('approve','--config','game-eye.json').stderr,/review/);
});
