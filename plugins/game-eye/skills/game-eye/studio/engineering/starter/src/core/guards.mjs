import {guard,playerStats} from './config.mjs';
import {route,sweep,move} from './world.mjs';
import {machine} from './motion.mjs';

function steering(enemy,group,player,level){
  let target,remaining=0;
  return dt=>{
    remaining-=dt;
    if(!target||remaining<=0){
      remaining=.15;
      target=player;
      if(sweep(enemy,player,enemy.radius,level.obstacles)<=1){
        const path=route(enemy,player,level.obstacles,enemy.radius);
        // Move to the farthest reachable waypoint that preserves clearance.
        target=path?.findLast(p=>sweep(enemy,p,enemy.radius,level.obstacles)>1)??enemy;
      }
    }
    let x=target.x-enemy.x,y=target.y-enemy.y;
    const d=Math.hypot(x,y)||1;
    x/=d;y/=d;
    for(const peer of group){
      if(enemy===peer||peer.hp<=0)continue;
      const dx=enemy.x-peer.x,dy=enemy.y-peer.y;
      const gap=Math.hypot(dx,dy);
      if(gap>1.2)continue;
      if(gap===0){x+=peer.id<enemy.id?1:-1;continue}
      x+=2*(1.2-gap)*dx/gap;y+=2*(1.2-gap)*dy/gap;
    }
    const length=Math.max(1,Math.hypot(x,y));
    const alpha=-Math.expm1(-20*dt);
    enemy.vx+=(guard.speed*x/length-enemy.vx)*alpha;
    enemy.vy+=(guard.speed*y/length-enemy.vy)*alpha;
    move(enemy,level.obstacles,dt);
  };
}

export function guardBrain(enemy,group,player,level,emit,hurt){
  const distance=()=>Math.hypot(enemy.x-player.x,enemy.y-player.y);
  const inRange=(hurt=playerStats.hurtRadius)=>distance()<=guard.attackRadius+hurt&&sweep(enemy,player,0,level.obstacles)>1;
  const stop=()=>{enemy.vx=enemy.vy=0};
  const look=()=>{
    const d=distance();
    if(d>.01){
      enemy.fx=(player.x-enemy.x)/d;
      enemy.fy=(player.y-enemy.y)/d;
    }
  };
  const awake=()=>distance()<=guard.aggro?'chase':'idle';
  const fsm=machine(enemy,{
    idle:{enter:stop,update:awake},
    chase:{
      update(){look();return inRange()?'windup':awake()},
      physicsUpdate:steering(enemy,group,player,level)
    },
    windup:{
      enter(){stop();emit('windup',enemy)},
      update:(dt,elapsed)=>elapsed>=guard.windup?'active':null
    },
    active:{
      enter(){
        const facing=(player.x-enemy.x)*enemy.fx+(player.y-enemy.y)*enemy.fy;
        if(inRange(player.hurtRadius)&&facing>=0&&player.z<.65)hurt(player,guard.damage);
      },
      update:(dt,elapsed)=>elapsed>=guard.active?'recovery':null
    },
    recovery:{update:(dt,elapsed)=>elapsed>=guard.recovery?awake():null},
    defeated:{enter:stop}
  },'idle');
  return dt=>enemy.hp>0&&player.hp>0?fsm.step(dt):fsm.enter(enemy.hp<=0?'defeated':'idle');
}
