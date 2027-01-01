import {WORLD_EDGE,PLAYER_RADIUS,MAX_JUMP_DISTANCE,MAX_JUMP_HEIGHT,tower} from './config.mjs';

// Segment vs radius-expanded boxes. A tangent contact can move along the wall.
export function sweep(from,to,radius,solids){
  let earliest=Infinity;
  for(const box of solids){
    let enter=-Infinity,leave=Infinity;
    for(const key of ['x','y']){
      const start=from[key]-box[key],delta=to[key]-from[key];
      const half=(key==='x'?box.w:box.h)/2+radius;
      if(!delta){
        if(Math.abs(start)>=half){leave=-Infinity;break}
        continue;
      }
      const a=(-half-start)/delta,b=(half-start)/delta;
      enter=Math.max(enter,Math.min(a,b));
      leave=Math.min(leave,Math.max(a,b));
    }
    if(enter<=1&&leave>0&&enter<leave)earliest=Math.min(earliest,Math.max(0,enter));
  }
  return earliest;
}

export function move(body,solids,dt){
  const limit=WORLD_EDGE-body.radius;
  for(const key of ['x','y']){
    const velocity='v'+key;
    const delta=body[velocity]*dt;
    if(!delta)continue;
    const to={x:body.x,y:body.y};
    to[key]+=delta;
    const hit=sweep(body,to,body.radius,solids);
    body[key]+=delta*Math.min(1,Math.max(0,hit-1e-8));
    if(hit<=1||Math.abs(body[key])>limit)body[velocity]=0;
    body[key]=Math.min(limit,Math.max(-limit,body[key]));
  }
}


export function checkMetrics({door,ledge,gap}){
  const invalid=[];
  if(!Number.isFinite(door)||door<PLAYER_RADIUS*2.5)invalid.push('door');
  if(!Number.isFinite(ledge)||ledge<0||ledge>MAX_JUMP_HEIGHT*.8)invalid.push('ledge');
  if(!Number.isFinite(gap)||gap<0||gap>MAX_JUMP_DISTANCE*.85)invalid.push('gap');
  return invalid;
}

export function randomFor(seed){
  if(!Number.isInteger(seed)||seed<0||seed>4294967295)throw Error('Expected unsigned 32-bit seed');
  return ()=>{
    seed=(seed+0x6D2B79F5)>>>0;
    let t=Math.imul(seed^seed>>>15,1|seed);
    t^=t+Math.imul(t^t>>>7,61|t);
    return ((t^t>>>14)>>>0)/4294967296;
  };
}

const lattice=({x,y})=>({x:Math.round(x),y:Math.round(y)});
const pointKey=p=>p.x+','+p.y;
const inside=p=>Math.abs(p.x)<WORLD_EDGE&&Math.abs(p.y)<WORLD_EDGE;
const directions=[[1,0],[0,1],[-1,0],[0,-1]];
// Flood-fill the same expanded solids used by the fixed-tick controller.
export function route(from,to,solids,radius=PLAYER_RADIUS){
  const a=lattice(from),b=lattice(to);
  if(!inside(a)||!inside(b)||sweep(from,a,radius,solids)<=1||sweep(to,b,radius,solids)<=1)return null;
  const queue=[a],parents=new Map([[pointKey(a),null]]);
  for(let head=0;head<queue.length;head++){
    const current=queue[head];
    if(current.x===b.x&&current.y===b.y){
      const path=[];
      for(let p=current;p;p=parents.get(pointKey(p)))path.push(p);
      return path.reverse();
    }
    for(const [dx,dy] of directions){
      const next={x:current.x+dx,y:current.y+dy},key=pointKey(next);
      if(!inside(next)||parents.has(key)||sweep(current,next,radius,solids)<=1)continue;
      parents.set(key,current);
      queue.push(next);
    }
  }
  return null;
}

export function makeLevel(seed){
  const random=randomFor(seed);
  const spawn={x:-3,y:2},exit={x:8,y:-7};
  const pickups=[[-6,2],[7,-4]].map(([x,y],i)=>({id:'shard'+i,x,y,z:0,radius:.24}));
  const enemies=[[-7,-7],[7,7]].map(([x,y],i)=>({id:'guard'+i,x,y}));
  const goals=[exit,...pickups,...enemies];
  for(let attempt=0;attempt<=8;attempt++){
    const obstacles=[{...tower}];
    for(let i=0;i<60&&attempt<8&&obstacles.length<13;i++){
      const x=Math.floor(random()*17)-8,y=Math.floor(random()*17)-8;
      if(Math.abs(x)<=4&&Math.abs(y)<=4||goals.some(p=>Math.hypot(p.x-x,p.y-y)<2)||
        obstacles.some(p=>Math.hypot(p.x-x,p.y-y)<2))continue;
      obstacles.push({id:'stone'+obstacles.length,x,y,w:1,h:1,height:.8+random()*.8});
    }
    if(goals.every(target=>route(spawn,target,obstacles)))return {seed,attempt,spawn,exit,pickups,enemies,obstacles};
  }
  throw Error('Unreachable training objectives');
}
