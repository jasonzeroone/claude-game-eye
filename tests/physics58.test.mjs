import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPhysics} from '../plugins/game-eye/skills/game-eye/studio/sight/physics.mjs';

const box=(label,x,y,extra={})=>({label,id:label+':1',x,y,w:10,h:10,...extra});
const step=(t,observed,extra={})=>({t,observed,width:800,height:600,action:{dx:0,dt:.1},...extra});

test('irregular samples constrain an apparent ballistic arc without claiming gravity from a sprite',()=>{
  const physics=createPhysics();
  let result;
  for(const [t,y] of [[0,100],[.1,101],[.3,109],[.5,125]]){
    const sample=step(t,[box('ball',100+30*t,y)]);
    const before=structuredClone(sample);
    result=physics.observe(sample);
    assert.deepEqual(sample,before);
    if(t<.5)assert.deepEqual(result.lessons,[]);
  }
  const ball=result.motions[0];
  assert.deepEqual(ball.velocity,[30,100]);
  assert.deepEqual(ball.acceleration,[0,200]);
  assert.deepEqual(ball.next,[118,136]);
  assert.match(result.inferences.join(' '),/screen.*ballistic/i);
  assert.deepEqual(result.lessons,[{label:'ball',space:'screen',ay:200,width:800,height:600}]);
  assert.equal(result.predictions.length,1);
});

test('only independent world coordinates survive a moving camera, using Y up and all three axes',()=>{
  const physics=createPhysics();
  for(let t=0;t<=.75;t+=.25){
    const result=physics.observe(step(t,[
      box('thrown',110-t*80,130,{world:[t,5-5*t*t,20+t*8]}),
      box('post',140-t*50,130,{depth:12,position:[1,0,12]})
    ],{camera:{x:t,fx:600},action:{dx:.25,dt:.25}}));
    if(t!==.75)continue;
    assert.equal(result.motions.length,1);
    const [thrown]=result.motions;
    assert.deepEqual(thrown.velocity,[1,-7.5,8]);
    assert.deepEqual(thrown.next,[1,0,28]);
    assert.equal(thrown.space,'world');
    assert.deepEqual(result.lessons,[{label:'thrown',space:'world',ay:-10,width:0,height:0}]);
  }
});

test('recall uses only matching priors, retires contradicted lessons, and never relearns from a prediction',()=>{
  const prior={label:'ball',space:'screen',ay:200,width:800,height:600};
  function recall(priors){
    const model=createPhysics({priors});
    model.observe(step(0,[box('ball',40,50)]));
    const sample=model.observe(step(.2,[box('ball',40,54)]));
    assert.deepEqual(sample.lessons,[]);
    return [model,sample.motions[0]];
  }
  const [model,early]=recall([prior]);
  assert.equal(early.recalled,true);
  assert.deepEqual(early.next,[40,59]);
  for(const other of [{width:900},{label:'other'},{space:'world'},{ay:Infinity}]){
    assert.equal(recall([{...prior,...other}])[1].recalled,false);
  }
  const wrong=model.observe(step(.3,[box('ball',40,45)]));
  assert.match(wrong.calibration.join(' '),/missed.*14.*px/);
  assert.equal(wrong.motions[0].recalled,false);
  assert.deepEqual(wrong.motions[0].next,[40,36]);
  assert.deepEqual(wrong.lessons,[]);
});

test('a thin barrier crossed between frames produces a projected contact forecast and a pass-through hypothesis',()=>{
  const physics=createPhysics();
  const scene=(t,x,y=80)=>step(t,[box('shot',x,y),box('gate',100,80,{w:2,h:60})]);
  physics.observe(scene(0,10));
  const before=physics.observe(scene(.1,70));
  const hit=before.contacts[0];
  assert.deepEqual(hit.ids,['shot:1','gate:1']);
  assert.equal(hit.kind,'approach');
  assert.equal(hit.space,'screen');
  assert.equal(hit.seconds,.04);
  assert.match(before.predictions.join(' '),/projected/i);
  const after=physics.observe(scene(.2,130));
  assert.equal(after.contacts[0].kind,'crossing');
  assert.match(after.inferences.join(' '),/pass-through/i);
  assert.equal(after.lessons.length,0);
  const miss=createPhysics();
  miss.observe(scene(0,10,20));
  assert.deepEqual(miss.observe(scene(.1,70,20)).contacts,[]);
});

test('accelerating world bounds reach a floor at the predicted time, unless separated in Z or missing extents',()=>{
  function drop(z,worldSize){
    const model=createPhysics();
    let result;
    for(const t of [0,.25,.5,.75])result=model.observe(step(t,[
      box('drop',100,20,{world:[0,5-4*t*t,2],worldSize:[1,1,1]}),
      box('floor',100,80,{world:[0,0,z],worldSize})
    ],{action:{dt:.25,dx:0}}));
    return result.contacts;
  }
  assert.deepEqual(drop(2,[6,1,1]),[{ids:['drop:1','floor:1'],space:'world',kind:'approach',seconds:.25}]);
  assert.deepEqual(drop(4,[6,1,1]),[]);
  assert.deepEqual(drop(2),[]);
  assert.deepEqual(drop(2,[6,1,Infinity]),[]);
});

test('separating at the touched face suggests rebound, consecutive resting samples suggest support, overlap alone proves neither',()=>{
  function scene(series){
    const model=createPhysics();
    return series.map((y,i)=>model.observe(step(i*.1,[box('ball',100,y),box('floor',100,100)])));
  }
  const impact=scene([70,90,80]);
  assert.equal(impact[2].contacts[0].kind,'rebound');
  assert.equal(impact[2].contacts[0].speedRatio,.5);
  assert.equal(scene([70,90,90,90]).at(-1).contacts[0].kind,'support');
  assert.deepEqual(scene([70,80,70]).at(-1).contacts,[]);
  assert.deepEqual(scene([70,99,99,99]).at(-1).contacts,[]);
});

test('missing, partial, reacquired, unstable and anonymous features cannot carry physical lessons forward',()=>{
  for(const row of [null,{partial:true},{reacquired:true},{w:22},{label:'patch'},{label:'unknown'}]){
    const model=createPhysics();
    model.observe(step(0,[box('ball',40,50)]));
    const middle=model.observe(step(.1,row?[box('ball',40,51,row)]:[]));
    assert.deepEqual(middle.motions,[]);
    const after=model.observe(step(.2,[box('ball',40,54)]));
    assert.deepEqual(after.motions,[]);
    const end=model.observe(step(.3,[box('ball',40,59)],{action:{stop:true,dt:.1}}));
    assert.deepEqual(end.lessons,[]);
    assert.equal(end.motions[0].next,null);
    assert.deepEqual(end.predictions,[]);
  }
});

test('different measured planes or sustained coherent image drift block projected physics inference',()=>{
  const model=createPhysics();
  model.observe(step(0,[box('ball',10,80,{depth:2}),box('wall',100,80,{depth:8})]));
  const result=model.observe(step(.1,[box('ball',70,80,{depth:2}),box('wall',100,80,{depth:8})]));
  assert.deepEqual(result.contacts,[]);
  const scrolling=createPhysics();
  for(const t of [0,.1,.2,.3]) {
    const r=scrolling.observe(step(t,[box('foe',70,80+100*t*t)],{flow:{x:3,y:4,samples:30}}));
    assert.deepEqual(r.lessons,[]);
    assert.deepEqual(r.motions,[]);
  }
});

test('rejects impossible timing without advancing and bounds dense scene reports',()=>{
  const model=createPhysics();
  const scene=t=>step(t,[box('player',10,100+t*10)]);
  model.observe(scene(0));
  assert.throws(()=>model.observe(scene(0)),/time/i);
  assert.throws(()=>model.observe({...scene(.1),action:{dt:Infinity}}),/time/i);
  assert.deepEqual(model.observe(scene(.1)).motions[0].velocity,[0,10]);
  const mass=createPhysics();
  const group=(t,d)=>step(t,Array.from({length:64},(_,i)=>box('moving'+i,i%2?100-d:100+d,100)));
  mass.observe(group(0,40));
  const report=mass.observe(group(.1,20));
  assert.ok(report.contacts.length>0&&report.contacts.length<=64);
  assert.ok(report.predictions.length<=8);
  assert.equal(report.truncated,true);
  assert.deepEqual(JSON.parse(JSON.stringify(report)),report);
});

test('conflicting falls have no preferred lesson, and concurrent same-label instances stay local',()=>{
  const row={label:'ball',space:'screen',ay:200,width:800,height:600};
  const model=createPhysics({priors:[row,{...row,ay:500}]});
  model.observe(step(0,[box('ball',20,40)]));
  const second=model.observe(step(.1,[box('ball',20,41)]));
  assert.equal(second.motions[0].recalled,false);
  assert.deepEqual(second.motions[0].next,[20,42]);
  const ambiguous=createPhysics({priors:[row]});
  for(const t of [0,.1,.2,.3]){
    const sample=ambiguous.observe(step(t,[box('ball',20,40+100*t*t),box('ball',100,40+300*t*t,{id:'ball:2'})]));
    assert.equal(sample.motions.some(m=>m.recalled),false);
    assert.deepEqual(sample.lessons,[]);
  }
});

test('a long gap, pose jump or scale cut cannot create a trajectory or a false impact',()=>{
  const model=createPhysics();
  model.observe(step(0,[box('ball',40,50)]));
  const later=model.observe(step(120,[box('ball',40,54)]));
  assert.deepEqual(later.motions,[]);
  const camera=model.observe(step(120.1,[box('ball',40,50)],{camera:{x:0,fx:600}}));
  assert.deepEqual(camera.motions,[]);
  const changed=model.observe(step(120.2,[box('ball',80,54)],{camera:{x:0,fx:300}}));
  assert.deepEqual(changed.motions,[]);
  const resized=model.observe(step(120.3,[box('ball',80,60)],{height:300,camera:{x:0,fx:300}}));
  assert.deepEqual(resized.motions,[]);
});
