import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { workspace } from '../plugins/game-eye/skills/game-eye/studio/app/workspace.mjs';

function project(t,name='Pier') {
  const root=mkdtempSync(join(tmpdir(),'game-eye-desktop-'));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}));
  writeFileSync(join(root,'game-eye.json'),JSON.stringify({name,modules:{
    analysis:{world:{objects:[{id:'Lantern',center:[-4,4,0],size:[1,1,1],groundY:0}]},
      frames:[{frameMs:11},{frameMs:21}]}
  }}));
  return root;
}

test('the launch list pins workspace identities and discovers engines without executing game code', async t=>{
  const pier=project(t),grove=project(t,'Grove');
  mkdirSync(join(pier,'ProjectSettings'));
  writeFileSync(join(grove,'Dock.uproject'),'{}');
  const app=workspace([pier,grove]);
  t.after(()=>app.close());
  const {projects}=await app.request({type:'list'});
  assert.deepEqual(projects.map(p=>p.name),['Pier','Grove']);
  assert.deepEqual(projects.map(p=>p.engines),[['Unity'],['Unreal']]);
  const view=await app.request({type:'view',project:0});
  assert.equal(view.scene.objects[0].id,'Lantern');
  assert.deepEqual(view.scene.frames.map(f=>f.frameMs),[11,21]);
  assert.equal(view.report,null);
  await assert.rejects(app.request({type:'view',project:'../'}),/project/);
  await assert.rejects(app.request({type:'shell',project:0}),/action/);
  assert.equal(existsSync(join(pier,'.eye')),false);
});

async function finish(app) {
  for(let tick=0;tick<150;tick++){
    const status=await app.request({type:'status',project:0});
    if(!status.running)return status;
    await sleep(40);
  }
  throw Error('No completion');
}

test('start runs an inspection in the identified project and stop cancels a pending worker',async t=>{
  const root=project(t);
  const app=workspace([root]);
  t.after(()=>app.close());
  const {plan}=await app.request({type:'view',project:0});
  const request={type:'start',project:0,planId:plan.planId};
  await assert.rejects(app.request({...request,planId:'old'}),/changed/);
  assert.equal((await app.request(request)).running,true);
  await assert.rejects(app.request(request),/running/);
  const first=await finish(app);
  assert.ok(first.completed);
  const {report}=await app.request({type:'view',project:0});
  assert.equal(report.id,first.completed);
  assert.ok(report.findings.some(f=>f.title==='Above terrain'));
  await app.request(request);
  await app.request({type:'stop',project:0});
  assert.equal((await finish(app)).state,'Stopped');
  assert.equal((await app.request({type:'view',project:0})).history.length,1);
});

test('finite schedules execute once, cancel, and stop when a plan changes',async t=>{
  const root=project(t);
  const app=workspace([root]);
  t.after(()=>app.close());
  const {plan}=await app.request({type:'view',project:0});
  const later=()=>app.request({type:'schedule',project:0,planId:plan.planId,at:Date.now()+200,count:1});
  assert.ok((await later()).next);
  await sleep(240);
  assert.ok((await finish(app)).completed);
  await later();
  await app.request({type:'stop',project:0});
  await sleep(225);
  assert.equal((await app.request({type:'status',project:0})).next,null);
  await later();
  writeFileSync(join(root,'game-eye.json'),JSON.stringify({modules:{play:{entry:'game.html'}}}));
  await sleep(280);
  const end=await app.request({type:'status',project:0});
  assert.equal(end.next,null);
  assert.match(end.state,/changed/);
  const latest=await app.request({type:'view',project:0});
  assert.equal(latest.history.length,1);
  const start={type:'start',project:0,planId:latest.plan.planId,play:true};
  await assert.rejects(app.request(start),/--allow-play/);
  const second=workspace([root],{allowPlay:true});
  t.after(()=>second.close());
  await assert.rejects(second.request({...start,play:false}),/confirmation/);
});

test('native preview expires and editor controls require opt-in and the current session',async t=>{
  const root=project(t);
  const dir=join(root,'.eye/live');
  mkdirSync(dir,{recursive:true});
  const frame={engine:'Unity',session:'a'.repeat(32),playing:true,paused:false,frame:32,objects:[],updated:Date.now(),disposable:true};
  const write=()=>writeFileSync(join(dir,'state.json'),JSON.stringify(frame));
  write();
  const app=workspace([root]);
  t.after(()=>app.close());
  assert.equal((await app.request({type:'poll',project:0})).live.frame,32);
  const action={project:0,type:'control',op:'pause',session:frame.session};
  await assert.rejects(app.request(action),/control/);
  const owner=workspace([root],{allowControl:true});
  t.after(()=>owner.close());
  await assert.rejects(owner.request({...action,session:'b'.repeat(32)}),/session/);
  await assert.rejects(owner.request({...action,op:'step'}),/control/);
  assert.equal(existsSync(join(dir,'command.json')),false);
  frame.updated-=10000;
  write();
  const pending=await app.request({type:'poll',project:0});
  assert.equal(pending.live,null);
  assert.match(pending.message,/stale/i);
});

test('triage persists independently from release checks and recordings stay in the declared run',async t=>{
  const root=project(t);
  const app=workspace([root]);
  t.after(()=>app.close());
  const {plan}=await app.request({type:'view',project:0});
  await app.request({type:'start',project:0,planId:plan.planId});
  const {completed:run}=await finish(app);
  const query={type:'view',project:0,run};
  const {report}=await app.request(query);
  const key=report.findings[0].key;
  await app.request({...query,type:'triage',key,stage:'Review'});
  await assert.rejects(app.request({...query,type:'triage',key:'../arbitrary',stage:'Review'}));
  const fresh=workspace([root]);
  t.after(()=>fresh.close());
  const next=await fresh.request(query);
  assert.equal(next.triage[key],'Review');
  assert.deepEqual(next.report.gate,report.gate);
  const dir=join(root,'.eye/studio',run);
  mkdirSync(join(dir,'play/play-ABC123'),{recursive:true});
  writeFileSync(join(dir,'play/play-ABC123/play.webm'),'sample');
  assert.throws(()=>app.media(0,run));
  const raw=JSON.parse(readFileSync(join(dir,'report.json')));
  raw.results.play={artifacts:[{path:'play-ABC123/play.webm'}]};
  writeFileSync(join(dir,'report.json'),JSON.stringify(raw));
  assert.equal(readFileSync(app.media(0,run),'utf8'),'sample');
  assert.throws(()=>app.media(0,'../../outside'));
  raw.results.play.artifacts[0].path='../play.webm';
  writeFileSync(join(dir,'report.json'),JSON.stringify(raw));
  assert.throws(()=>app.media(0,run));
});

const libs=process.env.GAME_EYE_LIBS;
test('offline window inspects a second project, rotates its 3D map, tracks tasks, and schedules a run',{skip:!libs},async t=>{
  const {open}=await import('../plugins/game-eye/skills/game-eye/studio/app/run.mjs');
  const {createRequire}=await import('node:module');
  const {chromium}=createRequire(join(libs,'..','package.json'))('playwright');
  const root=project(t,'<b>Untrusted</b>'),second=project(t,'West Docks');
  const app=await open({roots:[root,second],headless:true,chromium});
  t.after(()=>app.close());
  const {page}=app;
  page.setDefaultTimeout(6000);
  await page.waitForSelector('#project option:nth-child(2)',{state:'attached'});
  assert.equal(await page.locator('#project option').first().textContent(),'<b>Untrusted</b>');
  await page.selectOption('#project','1');
  await page.locator('#start').click();
  await page.getByText('Above terrain',{exact:true}).first().waitFor();
  assert.match(await page.locator('#details').textContent(),/-4  \/  4  \/  0/);
  assert.ok(!(await page.locator('#headline').textContent()).includes('1 errors'));
  assert.equal(existsSync(join(root,'.eye')),false);
  const canvas=page.locator('#scene');
  const before=await canvas.screenshot();
  await canvas.press('ArrowRight');
  await sleep(120);
  assert.notDeepEqual(before,await canvas.screenshot());
  await page.locator('[data-tab=tasks]').click();
  await page.locator('#rows select').first().selectOption('Working');
  await page.waitForFunction(()=>document.querySelector('#rows select')?.value==='Working');
  await page.locator('#schedule').click();
  await page.locator('#queue').click();
  await page.locator('#stop').waitFor();
  await page.locator('#stop').click();
  await page.locator('#start').waitFor();
  assert.equal(await page.evaluate(()=>fetch('https://example.com').then(()=>true,()=>false)),false);
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.body.scrollWidth),390);
});

test('the training demo inspects geometry and automatically displays a run-specific world graph',async t=>{
  const {demo}=await import('../plugins/game-eye/skills/game-eye/studio/app/demo.mjs');
  const root=await demo();
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}));
  const app=workspace([root]);
  t.after(()=>app.close());
  const inspect=()=>app.request({type:'view',project:0});
  const initial=await inspect();
  assert.ok(initial.scene.objects.length>15);
  assert.ok(initial.report.findings.length);
  const folder=join(root,'.eye/studio',initial.report.id,'world');
  mkdirSync(folder);
  writeFileSync(join(folder,'world.json'),JSON.stringify({
    engine:'Game Eye',objects:[{id:'Dock',center:[0,0,0],size:[1,1,1],flagged:true},{id:'Hill',center:[1,0,1],size:[1,1,1]}],
    links:[{from:'Dock',to:'Hill',passed:false,oneWay:true}]
  }));
  const current=await inspect();
  assert.equal(current.scene.objects[0].id,'Dock');
  assert.equal(current.scene.objects[0].flagged,true);
  assert.equal(current.scene.links[0].to,'Hill');
  assert.equal(current.scene.run,initial.report.id);
});

test('the desktop decodes a local camera frame, hides it on disconnect and rejects requests for unlisted files',{skip:!libs},async t=>{
  const {open}=await import('../plugins/game-eye/skills/game-eye/studio/app/run.mjs');
  const {createRequire}=await import('node:module');
  const {chromium}=createRequire(join(libs,'..','package.json'))('playwright');
  const root=project(t),dir=join(root,'.eye/live');
  mkdirSync(dir,{recursive:true});
  const app=await open({roots:[root],headless:true,chromium});
  t.after(()=>app.close());
  const {page}=app;
  page.setDefaultTimeout(6000);
  const state={engine:'Unity',frame:104,updated:Date.now(),session:'f'.repeat(32),playing:true,paused:false,disposable:true,
    objects:[{id:'1',name:'Bridge',center:[-1,2,3],size:[1,1,1]}]};
  writeFileSync(join(dir,'preview.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64'));
  writeFileSync(join(dir,'state.json'),JSON.stringify(state));
  await page.locator('[data-mode=preview]').click();
  await page.waitForFunction(()=>document.querySelector('#camera').naturalWidth===1);
  assert.equal(await page.locator('#native').isVisible(),false);
  // A different editor can reuse local object IDs. Never link a past issue to a new session.
  const log=join(root,'.eye/studio/run-Rr2i2T');
  mkdirSync(log,{recursive:true});
  const stamp=new Date().toISOString();
  writeFileSync(join(log,'report.json'),JSON.stringify({
    id:'run-Rr2i2T',name:'Pier',created:stamp,schema:1,history:[{created:stamp}],
    gate:{pass:false,errors:1,warnings:0},results:{live:{measurements:{session:'a'.repeat(32)}}},
    findings:[{id:'native.1.0',key:'live:native.1.0',title:'Previous session',module:'live',severity:'warning'}]
  }));
  await page.locator('#refresh').click();
  await page.getByText('Previous session',{exact:true}).waitFor();
  assert.equal(await page.locator('#rows button').first().textContent(),'Details');
  assert.equal(await page.evaluate(()=>new Promise(done=>{
    const image=new Image();
    image.onload=()=>done(true);
    image.onerror=()=>done(false);
    image.src='/media/0/game-eye.json';
  })),false);
  writeFileSync(join(dir,'state.json'),JSON.stringify({...state,updated:Date.now()-15000}));
  await page.getByText('Stale or invalid editor capture').waitFor();
  assert.equal(await page.locator('#camera').isVisible(),false);
  assert.equal(await page.locator('#camera').getAttribute('src'),null);
});

test('a malformed plan stays disabled without blocking other projects or requiring relaunch after repair',async t=>{
  const root=project(t),other=project(t,'Harbor');
  const file=join(root,'game-eye.json');
  const saved=readFileSync(file);
  writeFileSync(file,'{"modules":');
  writeFileSync(join(other,'package.json'),'unfinished');
  const app=workspace([root,other]);
  t.after(()=>app.close());
  const {projects}=await app.request({type:'list'});
  assert.equal(projects[0].planId,null);
  assert.match(projects[0].error,/game-eye.json/);
  assert.equal(projects[1].name,'Harbor');
  const view=await app.request({type:'view',project:0});
  assert.equal(view.plan.planId,null);
  writeFileSync(file,saved);
  assert.ok((await app.request({type:'view',project:0})).plan.planId);
});

test('a historical 3D map shows frame intervals captured with that run even after the plan changes',async t=>{
  const root=project(t);
  const {inspect}=await import('../plugins/game-eye/skills/game-eye/studio/inspect.mjs');
  const map={nodes:[{id:'Dock',pos:[0,0,0],spawn:true}],links:[]};
  const samples=Array.from({length:401},(_,i)=>({ms:i*1000,frameMs:i%3+10}));
  const report=await inspect(root,{name:'Harbor',modules:{world:map,endurance:{samples}}});
  const app=workspace([root]);
  t.after(()=>app.close());
  const {scene}=await app.request({type:'view',project:0,run:report.id});
  assert.equal(scene.run,report.id);
  assert.equal(scene.frameSource,'endurance');
  assert.equal(scene.frames.length,300);
  assert.equal(scene.frames.at(-1).frameMs,samples.at(-1).frameMs);
});
