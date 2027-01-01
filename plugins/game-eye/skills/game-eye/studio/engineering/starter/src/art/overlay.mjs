import {TAU,clamp} from './surfaces.mjs';

export function debugOverlay(g,frame,{fps=0,dt=0},project){
  const {width:w,height:h}=g.canvas;
  const px=clamp(w/72,11,23);
  g.save();g.font='bold '+px+'px monospace';g.lineWidth=2;
  function line(points,color){
    g.beginPath();
    for(const [i,p] of points.entries())i?g.lineTo(p.x,p.y):g.moveTo(p.x,p.y);
    g.strokeStyle=color;g.stroke();
  }
  function ring(a,r,c,z=0){
    line(Array.from({length:33},(_,k)=>project(a.x+r*Math.cos(k*TAU/32),a.y+r*Math.sin(k*TAU/32),z)),c);
  }
  const blue='#4aaaff',green='#6eff80',red='#ff4155';
  for(const o of frame.obstacles){
    const corners=[[-1,-1],[1,-1],[1,1],[-1,1],[-1,-1]];
    const foot=corners.map(([i,j])=>project(o.x+i*o.w/2,o.y+j*o.h/2,0));
    const roof=corners.map(([i,j])=>project(o.x+i*o.w/2,o.y+j*o.h/2,o.height));
    line(foot,blue);line(roof,blue);
    for(let i=0;i<4;i++)line([foot[i],roof[i]],blue);
  }
  for(const a of [frame.player,...frame.enemies]){
    ring(a,a.radius,blue);
    ring(a,a.hurtRadius??a.radius*.85,green,(a.z??0)+.25);
    if(a.state==='active'||a.state==='windup')ring(a,a.attackRadius,red,.1);
    const pos=project(a.x,a.y,(a.z??0)+.5);
    const end=project(a.x+a.fx,a.y+a.fy,(a.z??0)+.5);
    const angle=Math.atan2(end.y-pos.y,end.x-pos.x);
    const arrow=dir=>({x:end.x-10*Math.cos(angle+dir*.45),y:end.y-10*Math.sin(angle+dir*.45)});
    line([pos,end,arrow(1),end,arrow(-1)],'#ffd979');
    const head=project(a.x,a.y,(a.z??0)+1.55);
    const width=g.measureText(a.state).width;
    g.fillStyle='#091623e6';g.fillRect(head.x-width/2-5,head.y-px-3,width+10,px+8);
    g.fillStyle='#f3fff5';g.fillText(a.state,head.x-width/2,head.y);
  }
  for(const a of frame.projectiles)ring(a,a.radius,red,a.z);
  const labels=[Math.round(fps)+' FPS   dt '+(dt*1000).toFixed(2)+' ms',
    'POOL   '+(frame.pools?.projectiles??0)+' shots   '+(frame.pools?.particles??0)+' motes'];
  g.fillStyle='#06141feb';g.fillRect(10,10,Math.max(...labels.map(l=>g.measureText(l).width))+20,px*3.4);
  g.fillStyle='#ddfff6';
  labels.forEach((l,i)=>g.fillText(l,20,10+px*(1.3+1.37*i)));
  g.restore();
}
