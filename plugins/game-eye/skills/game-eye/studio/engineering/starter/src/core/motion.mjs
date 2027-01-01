import {MAX_JUMP_DISTANCE,MAX_JUMP_HEIGHT,playerStats} from './config.mjs';
const flight=MAX_JUMP_DISTANCE/playerStats.speed;
const gravity=8*MAX_JUMP_HEIGHT/(flight*flight);
const launch=4*MAX_JUMP_HEIGHT/flight;

// Pass a true grounded contact only after landing. Airborne starts have no grace.
export function createJump(){
  let coyote=0,buffer=0,velocity=0,cut=false;
  return {step(dt,{grounded,jumpPressed,jumpHeld}){
    if(!Number.isFinite(dt)||dt<0)throw Error('Expected elapsed seconds');
    if(grounded){velocity=0;coyote=.12;cut=false}
    else coyote=Math.max(0,coyote-dt);
    buffer=jumpPressed ? .125 : Math.max(0,buffer-dt);
    if(coyote>0&&buffer>0){
      velocity=launch;
      coyote=buffer=0;
    }
    if(!jumpHeld&&!cut&&velocity>0){velocity*=.45;cut=true}
    if(!grounded||velocity>0)velocity-=gravity*dt;
    return velocity;
  }};
}

export function machine(actor,states,initial){
  let elapsed=-1;
  const enter=next=>{
    if(actor.state===next&&elapsed>=0)return;
    if(elapsed>=0)states[actor.state]?.exit?.();
    elapsed=0;
    actor.state=next;
    states[next].enter?.();
  };
  enter(initial);
  return {enter,step(dt){
    elapsed+=dt;
    const next=states[actor.state].update?.(dt,elapsed);
    if(next)enter(next);
    states[actor.state].physicsUpdate?.(dt);
  }};
}
