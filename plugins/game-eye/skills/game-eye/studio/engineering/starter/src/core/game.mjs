import {playerStats,TICK} from './config.mjs';
import {move,makeLevel} from './world.mjs';
import {createJump,machine} from './motion.mjs';
import {createCombat} from './combat.mjs';

const clamp=(v,a,b)=>Number.isFinite(v)?Math.min(b,Math.max(a,v)):a;
const approach=(a,b,rate,dt)=>a+(b-a)*(-Math.expm1(-rate*dt));
const axis=v=>Number.isFinite(v)?clamp(v,-1,1):0;
const actor=(id,x,y,stats)=>({id,x,y,z:0,vx:0,vy:0,fx:1,fy:0,flash:0,hp:stats.maxHp,state:'idle',...stats});

export function createGame({seed=1}={}){
  let player,tick,accumulator,camera,level,score,paused,completed;
  const events=new Map();
  let jump,pendingJump,motion,combat,pendingAttack;
  function on(type,fn){
    if(typeof fn!=='function')throw Error('Expected an event handler');
    if(!events.has(type))events.set(type,new Set());
    const listeners=events.get(type);
    listeners.add(fn);
    return ()=>listeners.delete(fn);
  }
  function emit(type,subject,extra){
    const event=Object.freeze({type,tick,id:subject.id,x:subject.x,y:subject.y,...extra});
    for(const handler of events.get(type)??[])handler(event);
  }
  function setTraits(traits={}){
    player.speedMultiplier=clamp(traits.speedMultiplier??1,.8,1.25);
    player.speed=playerStats.speed*player.speedMultiplier;
    player.attackPower=clamp(traits.attackPower??10,1,25);
    player.hitboxScale=clamp(traits.hitboxScale??1,.9,1.1);
    player.hurtRadius=playerStats.hurtRadius*player.hitboxScale;
    player.critChance=clamp(traits.critChance??.05,0,.35);
    player.element=['neutral','wind','fire','ice','earth','water'].includes(traits.element)?traits.element:'neutral';
    player.trailParticles=Math.floor(clamp(traits.trailParticles,0,12));
    return snapshot();
  }
  function pause(value=true){
    if(paused!==!!value){
      paused=!!value;
      emit('pause',player,{paused});
    }
    return snapshot();
  }
  function save(){
    return {schemaVersion:1,seed,remaining:level.pickups.map(p=>p.id),hp:player.hp};
  }
  function load(data={}){
    if(data?.schemaVersion!==undefined&&data.schemaVersion!==1)throw Error('Unsupported save version');
    reset(data?.seed??seed);
    if(Array.isArray(data?.remaining)&&data.remaining.every(id=>level.pickups.some(p=>p.id===id))){
      score=level.pickups.length-data.remaining.length;
      if(new Set(data.remaining).size!==data.remaining.length)score=0;
      else level.pickups=level.pickups.filter(p=>data.remaining.includes(p.id));
    }
    if(Number.isFinite(data?.hp))player.hp=clamp(data.hp,1,player.maxHp);
    return snapshot();
  }
  function reset(next=seed){
    level=makeLevel(next);
    seed=next;
    tick=accumulator=score=0;
    paused=completed=false;
    player=actor('player',level.spawn.x,level.spawn.y,playerStats);
    camera={x:player.x,y:player.y,shake:0};
    pendingJump=pendingAttack=false;
    combat=createCombat({player,camera,level,emit});
    jump=createJump();
    const update=()=>player.z>0?'jump':Math.hypot(player.vx,player.vy)>.02?'move':'idle';
    const physicsUpdate=dt=>move(player,level.obstacles,dt);
    const takeoff=()=>{
      combat.feedback(player,.12);
      emit('jump',player);
    };
    motion=machine(player,{idle:{update,physicsUpdate},move:{update,physicsUpdate},jump:{update,physicsUpdate,enter:takeoff}},'idle');
    setTraits();
    emit('reset',player,{seed});
    return snapshot();
  }
  function update(input){
    tick++;
    if(combat.frozen(TICK))return;
    if(player.hp<=0){combat.step(TICK,false);return}
    const x=axis(input.moveVector?.x),y=axis(input.moveVector?.y);
    const length=Math.hypot(x,y),scale=Math.max(1,length);
    if(length>0){player.fx=x/length;player.fy=y/length}
    const rate=length>0?player.acceleration:player.brake;
    player.vx=approach(player.vx,x*player.speed/scale,rate,TICK);
    player.vy=approach(player.vy,y*player.speed/scale,rate,TICK);
    const vz=jump.step(TICK,{grounded:player.z<=0,jumpPressed:pendingJump,jumpHeld:input.jumpHeld});
    pendingJump=false;
    player.z=Math.max(0,player.z+vz*TICK);
    motion.step(TICK);
    combat.step(TICK,pendingAttack);
    pendingAttack=false;
    for(let i=level.pickups.length-1;i>=0;i--){
      const p=level.pickups[i];
      if(Math.hypot(player.x-p.x,player.y-p.y)>player.radius+p.radius)continue;
      level.pickups.splice(i,1);
      score++;
      combat.feedback(p,.08);
      emit('pickup',p,{score});
      emit('quest',p,{remaining:level.pickups.length});
    }
    if(!completed&&!level.pickups.length&&Math.hypot(player.x-level.exit.x,player.y-level.exit.y)<.75){
      completed=true;
      emit('quest',player,{completed:true});
    }
    for(const key of ['x','y']){
      const delta=player[key]+player['v'+key]*.15-camera[key];
      const target=player[key]+player['v'+key]*.15-clamp(delta,-.25,.25);
      camera[key]=approach(camera[key],target,7,TICK);
    }
  }
  function snapshot(){
    const {obstacles,pickups,exit}=level;
    return {seed,tick,time:tick*TICK,player:{...player},camera:{...camera},obstacles:obstacles.map(o=>({...o})),
      pickups:pickups.map(o=>({...o})),exit:{...exit},score,paused,completed,...combat.snapshot()};
  }
  function step(dt,input={}){
    if(input.resetTriggered)return reset();
    if(input.pauseTriggered)return pause(!paused);
    if(paused)return snapshot();
    if(input.jumpPressed)pendingJump=true;
    if(input.attackJustPressed)pendingAttack=true;
    accumulator+=clamp(dt,0,.25);
    while(accumulator>=TICK-1e-12){
      accumulator-=TICK;
      update(input);
    }
    return snapshot();
  }
  reset();
  return {step,reset,snapshot,setTraits,pause,on,save,load};
}
