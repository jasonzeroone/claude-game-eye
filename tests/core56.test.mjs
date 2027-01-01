import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame} from '../plugins/game-eye/skills/game-eye/studio/engineering/starter/src/core/game.mjs';

const advance=(game,x,y,seconds,fps=60)=>{
  for(let i=0;i<Math.round(seconds*fps);i++)game.step(1/fps,{moveVector:{x,y}});
  return game.snapshot();
};

test('30, 60 and 240 Hz inputs trace the same clear path around the tower and stop at the spawn',()=>{
  const paths=[30,60,240].map(fps=>{
    const game=createGame({seed:7});
    const path=[[1,0,1.2],[0,-1,.8],[-1,0,1.2],[0,1,.8],[0,0,.4]].map(args=>advance(game,...args,fps));
    assert.ok(path[0].player.x>2&&path[0].player.y>1.8);
    assert.ok(path[1].player.x>2&&path[1].player.y< -1.5);
    assert.ok(path[2].player.x< -2&&path[2].player.y< -1.5);
    assert.ok(Math.abs(path[4].player.x+3)<.05&&Math.abs(path[4].player.y-2)<.05);
    return path;
  });
  assert.deepEqual(paths[0],paths[1]);
  assert.deepEqual(paths[0],paths[2]);
});

test('spikes cannot move through solids or exceed the safety budget, and swept bolts stop on thin walls',async()=>{
  const game=createGame({seed:0});
  const blocked=advance(game,0,-1,.4);
  assert.ok(Math.abs(blocked.player.y)<.4);
  for(let n=0;n<5;n++)game.step(5,{moveVector:{x:1,y:NaN}});
  const state=game.step(NaN,{moveVector:{x:Infinity}});
  assert.equal(state.tick,198);
  assert.ok(state.player.x<=-1-state.player.radius&&state.player.x> -1.42);
  const {sweep}=await import('../plugins/game-eye/skills/game-eye/studio/engineering/starter/src/core/world.mjs');
  assert.ok(sweep({x:-7,y:0},{x:7,y:0},.1,[{x:1,y:0,w:.02,h:.1}])<.58);
  assert.equal(sweep({x:-7,y:2},{x:7,y:2},.1,state.obstacles),Infinity);
});

test('each seed emits a connected area and reproducible objectives with movement clearance',async()=>{
  const {makeLevel,route,checkMetrics}=await import('../plugins/game-eye/skills/game-eye/studio/engineering/starter/src/core/world.mjs');
  const a=makeLevel(1);
  assert.deepEqual(a,makeLevel(1));
  assert.notDeepEqual(a.obstacles,makeLevel(2).obstacles);
  assert.deepEqual(checkMetrics({door:.8,ledge:1.25,gap:3.1}),['door','ledge','gap']);
  assert.deepEqual(checkMetrics({door:.91,ledge:1,gap:2.9}),[]);
  assert.equal(route({x:0,y:0},{x:2,y:1},[{x:0,y:0,w:4,h:4}]),null);
  for(let seed=0;seed<100;seed++){
    const level=makeLevel(seed);
    for(const target of [level.exit,...level.pickups,...level.enemies]){
      const path=route(level.spawn,target,level.obstacles);
      assert.ok(path?.length);
      assert.deepEqual(path.at(-1),{x:target.x,y:target.y});
    }
  }
  const game=createGame({seed:1});
  assert.deepEqual(game.snapshot().obstacles,a.obstacles);
  assert.throws(()=>game.reset(Infinity),/seed/);
});

test('pickups signal quest progress, honor pause, reset every gameplay timer, and preserve event lifetimes',()=>{
  const game=createGame({seed:9});
  const events=[];
  const off=game.on('pickup',e=>events.push(e.id));
  const initial=game.snapshot();
  game.setTraits({speedMultiplier:999,attackPower:999,hitboxScale:999,critChance:999});
  assert.equal(game.snapshot().player.speed,6.25);
  assert.equal(game.snapshot().player.attackPower,25);
  assert.equal(advance(game,-1,0,.5).score,1);
  assert.deepEqual(events,['shard0']);
  const frozen=game.pause(true);
  assert.deepEqual(game.step(.2,{jumpPressed:true}),frozen);
  game.pause(false);
  const save=game.save();
  assert.equal(save.schemaVersion,1);
  off();
  assert.deepEqual(game.reset(),initial);
  advance(game,-1,0,.6);
  assert.deepEqual(events,['shard0']);
  assert.equal(game.load(save).score,1);
  assert.equal(game.load({}).score,0);
  assert.throws(()=>game.load({schemaVersion:2}),/version/i);
});

test('input normalizes devices, filters HUD clicks, pauses on focus loss and fully detaches',async()=>{
  const {createInput}=await import('../plugins/game-eye/skills/game-eye/studio/engineering/starter/src/core/input.mjs');
  const screen=new EventTarget(),document=new EventTarget(),pad={buttons:[],axes:[0,0]};
  Object.assign(screen,{document,navigator:{getGamepads:()=>[pad]}});
  const send=(name,init={})=>screen.dispatchEvent(Object.assign(new Event(name),init));
  const received=[];
  const input=createInput(screen,{onPause:flag=>received.push(flag),onMute:flag=>received.push(flag),onDebug:()=>received.push('debug'),onReset:()=>received.push('reset')});
  send('keydown',{code:'KeyD'});
  send('keydown',{code:'KeyW'});
  assert.ok(Math.abs(input.sample().moveVector.x-.7071)<.001);
  send('keydown',{code:'Space'});
  assert.equal(input.sample().jumpPressed,true);
  assert.equal(input.sample().jumpPressed,false);
  send('keydown',{code:'F1'});send('keydown',{code:'KeyR'});
  screen.closest=()=>true;
  send('pointerdown',{button:0});
  assert.equal(input.sample().attackJustPressed,false);
  screen.closest=()=>null;
  send('pointerdown',{button:0});
  assert.equal(input.sample().attackJustPressed,true);
  send('blur');
  assert.deepEqual(input.sample().moveVector,{x:0,y:0});
  assert.deepEqual(received,['debug','reset',true,true]);
  send('focus');
  input.setMove(-1,0);
  assert.equal(input.sample().moveVector.x,-1);
  input.setMove(0,0);
  pad.axes=[1,0];pad.buttons[0]={pressed:true};
  assert.equal(input.sample().jumpPressed,true);
  assert.equal(input.sample().moveVector.x,1);
  input.dispose();
  send('keydown',{code:'KeyR'});
  assert.equal(received.filter(v=>v==='reset').length,1);
});

test('pointer attacks can be limited to the arena across view switches',async()=>{
  const {createInput}=await import('../plugins/game-eye/skills/game-eye/studio/engineering/starter/src/core/input.mjs');
  const screen=Object.assign(new EventTarget(),{document:new EventTarget()});
  const input=createInput(screen,{attackSurface:'#arena'});
  const click=id=>{
    screen.closest=selector=>selector===id?screen:null;
    screen.dispatchEvent(Object.assign(new Event('pointerdown'),{button:0,pointerType:'mouse'}));
    screen.dispatchEvent(new Event('pointerup'));
    return input.sample().attackJustPressed;
  };
  assert.equal(click('#pad'),false);
  assert.equal(click('#arena'),true);
  assert.equal(click('#status'),false);
  assert.equal(click('#arena'),true);
  input.dispose();
});

test('a denied gamepad permission leaves keyboard and touch responsive',async()=>{
  const {createInput}=await import('../plugins/game-eye/skills/game-eye/studio/engineering/starter/src/core/input.mjs');
  const navigator={getGamepads(){throw new DOMException('Gamepad permissions disabled','SecurityError')}};
  const screen=Object.assign(new EventTarget(),{document:new EventTarget(),navigator});
  const input=createInput(screen);
  screen.dispatchEvent(Object.assign(new Event('keydown'),{code:'KeyA'}));
  assert.equal(input.sample().moveVector.x,-1);
  input.setAction('jump',true);
  assert.equal(input.sample().jumpPressed,true);
  input.dispose();
});

test('clearing input at pause or reset requires gamepad buttons to be released before triggering again',async()=>{
  const {createInput}=await import('../plugins/game-eye/skills/game-eye/studio/engineering/starter/src/core/input.mjs');
  const button={pressed:true},pad={buttons:{0:button,2:button,9:button}};
  const screen=Object.assign(new EventTarget(),{document:new EventTarget(),navigator:{getGamepads:()=>[pad]}});
  const input=createInput(screen);
  const paused=[];
  let value=false;
  for(let i=0;i<4;i++){
    const actions=input.sample();
    if(actions.pauseTriggered){value=!value;input.clear()}
    paused.push(value);
  }
  assert.deepEqual(paused,[true,true,true,true]);
  screen.dispatchEvent(new Event('blur'));
  input.sample();
  screen.dispatchEvent(new Event('focus'));
  const afterFocus=input.sample();
  assert.equal(afterFocus.pauseTriggered||afterFocus.attackJustPressed||afterFocus.jumpPressed||afterFocus.jumpHeld,false);
  button.pressed=false;
  assert.equal(input.sample().pauseTriggered,false);
  button.pressed=true;
  const again=input.sample();
  assert.ok(again.pauseTriggered&&again.attackJustPressed&&again.jumpPressed&&again.jumpHeld);
  input.dispose();
});

test('edge buffering survives short frames and ledge grace while releasing early reduces jump height',async()=>{
  const game=createGame();
  const jump=held=>{
    game.reset();
    game.step(1/240,{jumpPressed:true,jumpHeld:true});
    let height=0;
    for(let i=0;i<50;i++)height=Math.max(height,game.step(1/60,{jumpHeld:held}).player.z);
    return height;
  };
  assert.ok(jump(true)>1.32);
  assert.ok(jump(false)<.75);
  const {createJump}=await import('../plugins/game-eye/skills/game-eye/studio/engineering/starter/src/core/motion.mjs');
  const grace=createJump();
  grace.step(.01,{grounded:true});
  grace.step(.09,{grounded:false});
  assert.ok(grace.step(.005,{grounded:false,jumpPressed:true,jumpHeld:true})>0);
  const buffered=createJump();
  buffered.step(.005,{grounded:false,jumpPressed:true,jumpHeld:true});
  assert.ok(buffered.step(.08,{grounded:true,jumpHeld:true})>0);
});

test('jump takeoff emits one burst with damped shake even when held across multiple frames',()=>{
  const game=createGame();
  const start=game.step(1/120,{jumpPressed:true,jumpHeld:true});
  assert.equal(start.player.state,'jump');
  assert.ok(start.pools.particles>0&&start.camera.shake>0);
  const later=game.step(.1,{jumpHeld:true});
  assert.equal(later.pools.particles,start.pools.particles);
  assert.ok(later.camera.shake<start.camera.shake);
  assert.ok(later.player.z>start.player.z);
});

test('pooled projectiles, particles and hit effects stop at solids and reset cleanly',()=>{
  const game=createGame({seed:12});
  const baseline=game.snapshot();
  advance(game,0,-1,.4);
  const launch=game.step(1/60,{moveVector:{x:1,y:0},attackJustPressed:true});
  assert.equal(launch.pools.projectiles,1);
  let impact;
  for(let i=0;i<24;i++){
    const frame=game.step(1/120);
    if(frame.pools.particles>0){impact=frame;break}
  }
  assert.ok(impact.particles.every(p=>p.x<0));
  assert.equal(impact.pools.projectiles,0);
  assert.ok(impact.camera.shake>0);
  assert.deepEqual(game.reset(),baseline);
});

test('guards move into range, telegraph before a hit, recover, and take a swept projectile',()=>{
  const game=createGame({seed:1});
  const frames=[];
  game.on('damage',e=>frames.push(e.tick));
  advance(game,1,0,2);
  advance(game,0,1,.72);
  const phases=[];
  let cue,damage;
  for(let i=0;i<240;i++){
    const state=game.step(1/120);
    const phase=state.enemies[1].state;
    if(phases.at(-1)!==phase)phases.push(phase);
    if(phase==='windup')cue??=state.tick;
    if(state.player.hp<state.player.maxHp)damage??=state.tick;
    if(phase==='recovery')break;
  }
  assert.ok(damage-cue>=50,JSON.stringify({phases,cue,damage}));
  assert.equal(frames.length,1);
  assert.ok(phases.includes('active')&&phases.includes('recovery'));
  game.setTraits({attackPower:25});
  const hit=game.step(1/60,{attackJustPressed:true,moveVector:{x:0,y:1}});
  assert.ok(hit.player.flash<=.08);
  const defeated=advance(game,0,0,.25);
  assert.equal(defeated.enemies[1].state,'defeated');
  assert.equal(defeated.enemies[1].hp,0);
});

test('a clamped loadout hurtbox changes a grazing strike without changing solid movement clearance',()=>{
  const duel=hitboxScale=>{
    const g=createGame({seed:1});
    g.setTraits({hitboxScale});
    advance(g,1,0,2);
    advance(g,0,1,37/60);
    return advance(g,0,0,.7);
  };
  const narrow=duel(.9),normal=duel(1);
  assert.equal(narrow.player.radius,normal.player.radius);
  assert.equal(normal.player.hp,10);
  assert.equal(narrow.player.hp,12);
});

test('movement and quick reset remain available after switching views, and focused UI retains activation keys',async()=>{
  const {createInput}=await import('../plugins/game-eye/skills/game-eye/studio/engineering/starter/src/core/input.mjs');
  const screen=new EventTarget();
  Object.assign(screen,{document:new EventTarget(),closest:selector=>selector.includes('button')});
  const key=code=>screen.dispatchEvent(Object.assign(new Event('keydown'),{code}));
  const input=createInput(screen);
  key('ArrowLeft');key('Space');
  const state=input.sample();
  assert.equal(state.moveVector.x,-1);
  assert.equal(state.jumpPressed,false);
  key('KeyR');
  assert.equal(input.sample().resetTriggered,true);
  input.dispose();
});

test('the visible bolt fits inside its forgiving attack volume',async()=>{
 const {createGame}=await import('../plugins/game-eye/skills/game-eye/studio/engineering/starter/src/core/game.mjs');
 const game=createGame({seed:347});
 const [bolt]=game.step(1/120,{attackJustPressed:true}).projectiles;
 assert.ok(bolt.visualRadius>0&&bolt.visualRadius<bolt.radius);
});
