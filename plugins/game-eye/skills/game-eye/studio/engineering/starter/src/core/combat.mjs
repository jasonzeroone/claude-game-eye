import {weapon,effects,WORLD_EDGE,guard} from './config.mjs';
import {guardBrain} from './guards.mjs';
import {sweep,randomFor} from './world.mjs';

function pool(name,count){
  const slots=Array.from({length:count},(_,i)=>({id:name+i,life:0}));
  return {
    get(){return slots.find(s=>s.life<=0)},
    each(fn){for(const s of slots)if(s.life>0)fn(s)},
    values(){return slots.filter(s=>s.life>0).map(s=>({...s}))}
  };
}
export function createCombat({player,camera,level,emit}){
  const shots=pool('bolt',weapon.capacity),dust=pool('spark',effects.capacity);
  const rolls=randomFor(level.seed),fx=randomFor((level.seed^0xa175)>>>0);
  let cooldown=0,freeze=0,trail=0;
  const enemies=level.enemies.map(p=>({...p,...guard,hp:guard.maxHp,state:'idle',vx:0,vy:0,z:0,fx:0,fy:1,flash:0}));
  const brains=enemies.map(e=>guardBrain(e,enemies,player,level,emit,hurt));
  function hurt(target,damage){
    target.hp=Math.max(0,target.hp-damage);
    target.flash=effects.flash;
    feedback(target,.65,true);
    emit(target===player?'damage':'hit',target,{hp:target.hp,damage});
    if(!target.hp){
      target.state='defeated';
      target.vx=target.vy=0;
      emit('defeat',target);
    }
  }
  function scatter(p,count,force){
    for(let i=0;i<count;i++){
      const dot=dust.get();
      if(!dot)break;
      const angle=fx()*Math.PI*2;
      dot.x=p.x;dot.y=p.y;dot.z=p.z??0;
      dot.vx=Math.cos(angle)*force;dot.vy=Math.sin(angle)*force;
      dot.life=.13+fx()*.2;dot.radius=.03+fx()*.035;
    }
  }
  function feedback(p,amount,stop=false){
    camera.shake=Math.min(1,camera.shake+amount);
    if(stop)freeze=effects.stop;
    scatter(p,effects.burst,amount*5);
  }
  function fire(){
    const shot=shots.get();
    if(!shot||cooldown>0)return;
    cooldown=weapon.cooldown;
    shot.x=player.x;shot.y=player.y;shot.z=.65+player.z;
    shot.vx=weapon.speed*player.fx;shot.vy=weapon.speed*player.fy;
    shot.life=weapon.life;shot.radius=weapon.radius;shot.visualRadius=weapon.visualRadius;
    shot.damage=player.attackPower*(rolls()<player.critChance?2:1);
    emit('attack',player);
  }
  function advance(shot,dt){
    const to={x:shot.x+shot.vx*dt,y:shot.y+shot.vy*dt};
    let scale=sweep(shot,to,shot.radius,level.obstacles),target;
    for(const enemy of enemies){
      if(!enemy.hp||shot.z>1.55)continue;
      const extent=enemy.hurtRadius*2;
      const end=sweep(shot,to,shot.radius,[{x:enemy.x,y:enemy.y,w:extent,h:extent}]);
      if(end<scale){scale=end;target=enemy}
    }
    shot.x+=shot.vx*dt*Math.min(1,scale);
    shot.y+=shot.vy*dt*Math.min(1,scale);
    shot.life-=dt;
    if(scale<=1){
      shot.life=0;
      if(target)hurt(target,shot.damage);
      else{feedback(shot,.18);emit('hit',shot)}
    }
    if(Math.max(Math.abs(shot.x),Math.abs(shot.y))>WORLD_EDGE)shot.life=0;
  }
  function step(dt,attack){
    for(const actor of [player,...enemies])actor.flash=Math.max(0,actor.flash-dt);
    for(const brain of brains)brain(dt);
    if(attack&&player.hp>0)fire();
    cooldown=Math.max(0,cooldown-dt);
    shots.each(s=>advance(s,dt));
    trail+=dt*player.trailParticles*Math.hypot(player.vx,player.vy);
    if(trail>=1){scatter(player,Math.floor(trail),.5);trail%=1}
    dust.each(p=>{p.x+=p.vx*dt;p.y+=p.vy*dt;p.life-=dt});
    camera.shake*=Math.exp(-10*dt);
  }
  function snapshot(){
    const projectiles=shots.values(),particles=dust.values();
    return {projectiles,particles,enemies:enemies.map(e=>({...e})),pools:{particles:particles.length,projectiles:projectiles.length}};
  }
  function frozen(dt){
    if(freeze<=0)return false;
    freeze-=dt;
    return true;
  }
  return {step,snapshot,frozen,feedback};
}
