import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync,unlinkSync} from 'node:fs';
import {readLive,analyze} from '../plugins/game-eye/skills/game-eye/studio/live/index.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';

function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'eye-live-'));
  t.after(()=>rmSync(root,{force:true,recursive:true,maxRetries:6}));
  const dir=join(root,'.eye/live');
  mkdirSync(dir,{recursive:true});
  const state={engine:'Unity',session:'f'.repeat(32),updated:Date.now(),frame:500,frameMs:18,cpuMs:10,gpuMs:-1,
    scene:'Town',memoryMB:450,playing:true,paused:false,disposable:true,player:[0,0,0],
    objects:[{id:'2',name:'Gate',kind:'Mesh',center:[0,0,0],size:[1,2,3],issues:['missing material'],
      variables:[{name:'hp',value:10},{name:'password',value:2451}]}]};
  const publish=()=>writeFileSync(join(dir,'state.json'),JSON.stringify(state));
  publish();
  return {root,dir,state,publish};
}

test('live inspection shows object problems and numeric variables and refuses stale or invalid snapshots',async t=>{
  const {root,state,publish}=fixture(t);
  const r=await analyze({},workspaceContext(root));
  assert.equal(r.summary.engine,'Unity');
  assert.equal(r.summary.objects,1);
  assert.ok(r.findings.some(f=>f.detail.includes('missing material')));
  assert.equal(readLive(root).objects[0].variables[0].value,10);
  assert.doesNotMatch(JSON.stringify(r),/2451/);
  state.updated-=9000;publish();
  assert.throws(()=>readLive(root),/stale/i);
  state.updated=Date.now();state.objects[0].size=[1];publish();
  assert.throws(()=>readLive(root),/object/i);
});

import {command} from '../plugins/game-eye/skills/game-eye/studio/live/index.mjs';
function connect(t,fixture,receive){
  const {dir,state,publish}=fixture;
  const file=join(dir,'command.json');
  const timer=setInterval(()=>{
    if(!existsSync(file))return;
    const req=JSON.parse(readFileSync(file,'utf8'));
    unlinkSync(file);
    state.lastRequest=req.request;
    state.updated=Date.now();
    receive(req,state);publish();
  },10);
  t.after(()=>clearInterval(timer));
}
test('only explicit controls reach a live disposable session and replies must match that session',async t=>{
  const local=fixture(t);
  const {root,dir}=local;
  await assert.rejects(command(root,{op:'select',id:'2'}),/allow-control/);
  const opts={allowControl:true};
  await assert.rejects(command(root,{op:'eval'},opts),/command/);
  await assert.rejects(command(root,{op:'step',x:25,z:0,frames:4},opts),/command/);
  assert.ok(!existsSync(join(dir,'command.json')));
  connect(t,local,(req,state)=>{
    if(req.op==='select')state.selected=req.id;
    else state.session='1'.repeat(32);
  });
  assert.equal((await command(root,{op:'select',id:'2'},opts)).selected,'2');
  await assert.rejects(command(root,{op:'pause'},opts),/session/);
});

import {explore} from '../plugins/game-eye/skills/game-eye/studio/live/index.mjs';
test('a goal-driven native pilot navigates around a blocked path, saves coverage and reuses successful decisions',async t=>{
  const local=fixture(t);
  const {root,state,publish}=local;
  connect(t,local,(req,s)=>{
    const [x,y,z]=s.player;
    if(!(x===0&&z===0&&req.x>0))s.player=[x+req.x,y,z+req.z];
    s.frame+=req.frames;
  });
  const plan={goals:[{id:'Door',to:[2,0,0],radius:.1}],profile:'experienced',budget:20,frames:4};
  const result=await explore(root,plan,{allowControl:true});
  assert.equal(result.reached,1);
  assert.ok(result.cells.length>=4);
  const report=analyze({recording:result.recording},workspaceContext(root));
  assert.equal(report.summary.goalsReached,1);
  assert.ok(!report.findings.some(x=>x.severity==='error'));
  state.player=[0,0,0];publish();
  const next=await explore(root,{...plan,learnFrom:result.recording},{allowControl:true});
  assert.ok(next.steps.length<result.steps.length);
  assert.equal(next.reached,1);
});

import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
test('CLI exposes local passive status, refuses uncontrolled commands and reports partial pilot results',t=>{
  const {root}=fixture(t);
  const cli=fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/live/run.mjs',import.meta.url));
  const run=(...args)=>spawnSync(process.execPath,[cli,...args,'--root',root],{encoding:'utf8'});
  const status=run('status');
  assert.equal(status.status,0,status.stderr);
  assert.equal(JSON.parse(status.stdout).engine,'Unity');
  assert.match(run('pause').stderr,/allow-control/);
  assert.equal(run('explore','--allow-control','--plan','../bad.json').status,2);
});

test('incomplete movement cannot pass an offline route review and its coverage map remains inspectable',async t=>{
  const local=fixture(t);
  const {root,dir}=local;
  connect(t,local,(req,state)=>{state.frame+=req.frames});
  const opts={allowControl:true};
  const pilot=await explore(root,{goals:[{id:'Exit',to:[5,0,0],radius:.2}],budget:9},opts);
  assert.equal(pilot.stop,'blocked');
  const ctx={...workspaceContext(root),out:dir};
  const result=analyze({recording:pilot.recording},ctx);
  assert.ok(result.findings.some(f=>f.id==='unverified.goal.Exit'));
  assert.match(readFileSync(join(dir,result.artifacts[0].path),'utf8'),/<svg/);
  pilot.reached=1;pilot.stop='complete';
  writeFileSync(join(root,'invalid.json'),JSON.stringify(pilot));
  assert.throws(()=>analyze({recording:'invalid.json'},ctx),/outcome/);
});

test('capture waits for a newly written complete frame, even if a previous preview exists',async t=>{
  const local=fixture(t),png=join(local.dir,'preview.png');
  const magic=Buffer.from('89504e470d0a1a0a','hex');
  const tail=Buffer.from('0000000049454e44ae426082','hex');
  const frame=n=>Buffer.concat([magic,Buffer.alloc(40,n),tail]);
  writeFileSync(png,frame(1));
  let ready=false;
  connect(t,local,()=>{
    const start=setTimeout(()=>writeFileSync(png,magic),75);
    const finish=setTimeout(()=>{writeFileSync(png,frame(2));ready=true},160);
    t.after(()=>{clearTimeout(start);clearTimeout(finish)});
  });
  await command(local.root,{op:'capture'},{allowControl:true,session:local.state.session});
  assert.equal(ready,true);
});

test('route coverage must agree with sampled positions and visits',async t=>{
  const local=fixture(t);
  const {root}=local;
  const pilot=await explore(root,{goals:[{id:'Start',to:[0,0,0],radius:.5}]},{allowControl:true});
  pilot.cells[0].visits=900;
  writeFileSync(join(root,'contradiction.json'),JSON.stringify(pilot));
  assert.throws(()=>analyze({recording:'contradiction.json'},workspaceContext(root)),/coverage/);
});

test('a dropped Unreal screenshot can be retried only after acknowledgement within the same live session',async t=>{
  const local=fixture(t);
  local.state.engine='Unreal';
  local.publish();
  const image=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(40,2),Buffer.from('0000000049454e44ae426082','hex')]);
  const requests=[];
  connect(t,local,(req,state)=>{
    state.frame++;
    requests.push(req);
    // A renderer can consume a request before its viewport has actually drawn.
    if(requests.length===2)writeFileSync(join(local.dir,'preview.png'),image);
  });
  const pulse=setInterval(()=>{local.state.updated=Date.now();local.publish()},250);
  t.after(()=>clearInterval(pulse));
  const result=await command(local.root,{op:'capture'},{allowControl:true,session:local.state.session});
  assert.equal(result.frame,502);
  assert.equal(requests.length,2);
  assert.notEqual(requests[0].request,requests[1].request);
  assert.ok(requests.every(req=>req.session===local.state.session&&req.op==='capture'));
});
