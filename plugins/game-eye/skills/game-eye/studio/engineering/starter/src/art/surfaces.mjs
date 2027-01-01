export const palette={base:'#152c38',edge:'#698593',amber:'#ffc768',cyan:'#69f6d2',red:'#ff775c',dark:'#0a1823',moon:'#e1f4ed'};
export const outline='#071725';
export const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
export const TAU=Math.PI*2;
export function surface(width,height=width){
  const canvas=document.createElement('canvas');
  canvas.width=width;
  canvas.height=height;
  return canvas;
}

export function circle(g,x,y,rx,ry,color){
  g.beginPath();
  g.ellipse(x,y,rx,ry,0,0,TAU);
  g.fillStyle=color;
  g.fill();
}
export function shape(g,color,...p){
  g.beginPath();
  g.moveTo(p[0],p[1]);
  for(let i=2;i<p.length;i+=2)g.lineTo(p[i],p[i+1]);
  g.closePath();
  g.fillStyle=color;
  g.fill();
}
export function glow(g,x,y,r,color){
  const a=g.createRadialGradient(x,y,0,x,y,r);
  a.addColorStop(0,color);
  a.addColorStop(1,color.slice(0,7)+'00');
  circle(g,x,y,r,r,a);
}

// One deterministic twenty-unit atlas. Both renderers sample the same grid.
export function floorMap(){
  const canvas=surface(1280),g=canvas.getContext('2d');
  let seed=179;
  function next(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
  g.fillStyle='#152734';g.fillRect(0,0,1280,1280);
  for(let y=0;y<20;y++)for(let x=0;x<20;x++){
    g.save();g.translate(64*x,64*y);
    const d=Math.min(x,y,19-y,19-x),edge=d===0;
    const tile=['#264451','#284854','#284955','#2b4957','#274451'][Math.floor(next()*5)];
    shape(g,edge?'#354856':tile,1,6,6,1,59,1,63,5,63,60,58,63,5,63,1,58);
    g.fillStyle='#86acba28';g.fillRect(6,1,51,1.8);g.fillRect(1,7,1.6,50);
    g.fillStyle='#09192a48';g.fillRect(6,61,51,2);
    if(edge||next()<.09){
      shape(g,edge?'#b6a473':'#63858d',32,22,42,32,32,42,22,32);
      shape(g,'#294554',32,25,39,32,32,39,25,32);
      circle(g,32,32,2,2,'#9cb6af');
    }
    for(let n=0;n<36;n++){
      g.fillStyle=next()>.5?'#92c0bd12':'#071a2028';g.fillRect(2+next()*58,3+next()*57,1+next()*4,1.5);
    }
    g.restore();
  }
  const grad=g.createRadialGradient(640,640,120,640,640,810);
  grad.addColorStop(0,'#64bab00f');grad.addColorStop(1,'#030e1ddb');
  g.fillStyle=grad;g.fillRect(0,0,1280,1280);
  for(const size of [17,20,48,52]){
    g.strokeStyle=size===20?'#cfbb89':'#648d92';g.lineWidth=1.8;
    g.strokeRect(size,size,1280-2*size,1280-2*size);
  }
  // Compass inlay around the tower, in world coordinates.
  g.translate(640,640);
  for(const radius of [144,151,178]){
    g.beginPath();g.arc(0,0,radius,0,TAU);g.lineWidth=2;
    g.strokeStyle=radius===144?'#6da09f':'#968e70';g.stroke();
  }
  for(let n=0;n<64;n++){
    const big=n%8===0;
    g.rotate(TAU/64);
    shape(g,big?'#d8bc78':'#729191',-1.6,154,1.6,154,big?6:1.6,163,0,big?182:167,big?-6:-1.6,163);
  }
  return canvas;
}

export function gear(visual,enemy){
  const s=visual?.sockets;
  return {
    tint:enemy?'#e56f55':/^#[0-9a-f]{6}$/i.test(visual?.color)?visual.color:'#55d7bd',
    weapon:enemy?'sword':s?.socket_hand_R??'spear',
    head:enemy?'hood':s?.socket_head??'helm',
    back:enemy?'cape':s?.socket_back??'cape'
  };
}
export function pose(a,time){
  const speed=Math.min(1,Math.hypot(a.vx??0,a.vy??0)/3.8);
  const phase=time*(9+speed*5),flash=a.flash??0;
  return {
    stride:Math.sin(phase)*speed,
    bob:Math.abs(Math.sin(phase))*.065*speed+.012*Math.sin(4*time),
    lean:clamp((a.vx??0)*.025,-.23,.23),
    scale:1+Math.sin(flash*48)*Math.min(.16,flash*1.9),
    north:a.fy<-.25,flash:flash>0,rise:a.z??0
  };
}

export function entries(frame){
  const entries=[];
  const add=(object,type,depth=object.y)=>entries.push({object,type,depth});
  add(frame.player,'player');
  for(const o of frame.obstacles)add(o,'stone',o.y+o.h/2);
  for(const a of frame.enemies)add(a,'enemy');
  for(const p of frame.pickups)add(p,'pickup');
  for(const p of frame.projectiles)add(p,'shot');
  return entries.sort((a,b)=>a.depth-b.depth);
}

export function telemetry(frame,options,order,project,camera,drawCalls){
  const player=frame.player;
  return {debug:!!options.debug,order:order.map(row=>row.object.id),camera,
    player:project(player.x,player.y,player.z??0),pools:frame.pools,drawCalls};
}
