import {surface,floorMap,gear,pose,shape,circle,glow,clamp,palette as P,outline,TAU,entries,telemetry} from './surfaces.mjs';
import {debugOverlay} from './overlay.mjs';

// Pixel art is drawn at a shared 64 px per unit. Actor sockets move around the foot pivot.
function actor(g,a,time,visual,enemy){
  const p=pose(a,time),kit=gear(visual,enemy),cloth=kit.tint,metal=enemy?'#a97a60':'#c4dfd9';
  const side=a.fx<0?-1:1;
  g.save();
  g.translate(0,-p.rise*64);
  g.scale(side,1);
  g.transform(1,0,-p.lean*side,1,0,0);
  g.scale(1/p.scale,p.scale);
  const shadow=enemy?'#582e39':'#1a5261';
  function cape(){
    const end=-25-p.stride*5;
    shape(g,outline,-15,-50,12,-48,17,-11,end,0);
    shape(g,kit.back==='pack'?'#995d47':cloth,-13,-48,10,-47,13,-14,end+4,-5);
    shape(g,shadow,-8,-42,1,-39,-5,-11,end+4,-5);
    shape(g,'#e3b678',end+2,-9,13,-17,14,-14,end+3,-6);
  }
  if(!p.north)cape();
  // Boots, chest plate, belt and right-hand grip.
  for(const i of [-1,1]){
    const x=i*(10+p.stride*6),y=-5-Math.max(0,i*p.stride)*8;
    circle(g,x,y,9,6,outline);circle(g,x+1,y-2,7,4,'#445263');
    shape(g,outline,4*i,-29,14*i,-25,x+6*i,y-2,x-7*i,y-1);
  }
  g.translate(0,-p.bob*64);
  shape(g,outline,-19,-53,16,-56,22,-37,12,-16,-13,-16,-21,-36);
  shape(g,metal,-16,-49,13,-51,17,-38,2,-25,-15,-35);
  shape(g,'#496575',-14,-42,2,-34,14,-46,10,-24,-10,-23);
  g.fillStyle='#784a39';g.fillRect(-13,-26,27,6);
  g.fillStyle='#e0af68';g.fillRect(0,-27,7,7);
  circle(g,-16,-38,10,13,outline);circle(g,-16,-39,8,9,metal);
  circle(g,-15,-42,5,4,'#edf1d6');
  if(p.north)cape();
  // A dark visor, warm trim and a bright neck scarf keep the silhouette readable.
  circle(g,0,-48,20,7,cloth);
  shape(g,cloth,-16,-51,-35,-44-p.stride*4,-26,-41,-32,-36,-11,-43);
  const dome=kit.head==='hood'?cloth:metal;
  circle(g,1,-64,23,22,outline);
  circle(g,1,-64,20,19,dome);
  shape(g,'#284657',-16,-65,16,-73,19,-55,10,-47,-9,-48);
  shape(g,dome,-17,-60,-11,-54,-6,-47,-16,-50);
  shape(g,'#f6c778',-6,-81,-2,-90,4,-83,5,-64,1,-58,-3,-69);
  if(!p.north){
    const yaw=a.fx===0?0:5;
    circle(g,yaw,-61,15,10,'#0d2232');
    for(const i of [-1,1])circle(g,yaw+6*i,-62,2.5,4.4,enemy?P.amber:P.cyan);
    shape(g,P.amber,1,-63,5,-63,4,-55);
  }
  // Weapon drawn from hand socket.
  g.save();g.translate(21,-32);
  g.rotate(a.state==='active'?1.28:a.state==='windup'?-.65:.2+p.stride*.14);
  const length=kit.weapon==='spear'?52:33;
  g.fillStyle='#35222b';g.fillRect(-3,-length,6,length+19);
  g.fillStyle=P.amber;g.fillRect(-1.8,-length,3,length+18);
  if(kit.weapon==='staff')circle(g,0,-length-4,8,9,P.cyan);
  else{
    shape(g,'#f7eed0',-6,-length,0,-length-17,7,-length,0,-length+8);
    shape(g,'#80aeac',0,-length-17,7,-length,0,-length+8);
    if(kit.weapon==='sword'){g.fillStyle=metal;g.fillRect(-4,-length,8,length-9);g.fillStyle=P.amber;g.fillRect(-10,-12,20,4)}
  }
  circle(g,0,0,6,7,outline);circle(g,0,-1,4,5,metal);
  g.restore();
  if(p.flash){g.globalAlpha=.84;circle(g,1,-61,20,21,'#ffffff');circle(g,0,-34,17,18,'#ffffff')}
  g.restore();
  if(enemy&&a.maxHp>0){
    g.fillStyle=outline;g.fillRect(-22,-104,44,6);
    g.fillStyle=P.red;g.fillRect(-21,-103,42*clamp(a.hp/a.maxHp,0,1),4);
  }
}
function stone(g,o,time){
  const w=o.w*64,h=o.h*48,H=o.height*64,tower=o.id==='tower';
  g.save();g.translate(-w/2,h/2);
  for(const [base,width,height,ink] of [[0,w,12,'#162d37'],[-10,w*.93,H-15,'#345765'],[-H+6,w,9,'#547583']]){
    const x=(w-width)/2;
    g.fillStyle=outline;g.fillRect(x-1,base-height-1,width+2,height+2);
    g.fillStyle=ink;g.fillRect(x,base-height,width,height);
    g.fillStyle='#233e50';g.fillRect(x+width*.72,base-height,width*.28,height);
    g.fillStyle=tower?'#d1ab6f':'#628697';g.fillRect(x,base-height,width,2.5);
  }
  g.fillStyle='#16313f';g.fillRect(w*.24,-H+16,w*.49,H-37);
  g.fillStyle='#426371';g.fillRect(w*.27,-H+20,w*.43,H-44);
  g.save();g.translate(w*.5,-H*.52);
  shape(g,'#1a333f',-w*.18,0,0,-H*.26,w*.18,0,0,H*.26);
  shape(g,tower?P.amber:'#aab69e',-w*.15,0,0,-H*.23,w*.15,0,0,H*.23);
  shape(g,'#213845',-w*.12,0,0,-H*.17,w*.12,0,0,H*.17);
  if(tower){
    glow(g,0,0,57,'#4deada68');
    shape(g,P.cyan,-9,0,0,-24,9,0,0,24);
    shape(g,P.moon,0,-24,8,0,0,7);
  }
  g.restore();
  g.translate(0,-H-3);
  g.fillStyle='#688997';g.fillRect(0,-h,w,h);
  g.fillStyle='#416777';g.fillRect(5,-h+5,w-10,h-10);
  g.strokeStyle='#b1aa82';g.lineWidth=2;g.strokeRect(8,8-h,w-16,h-16);
  if(tower){
    g.translate(w/2,-h*.5);
    circle(g,0,0,40,25,'#273e49');circle(g,0,0,32,20,'#ae9465');circle(g,0,0,28,16,'#284352');
    glow(g,0,-23,69,'#76ffd390');
    g.translate(0,-25-4*Math.sin(time*2));
    shape(g,'#12afa8',-16,0,0,-33,16,0,0,26);
    shape(g,'#92ffea',-16,0,0,-33,0,26);
    shape(g,'#d2fff9',-16,0,0,-33,-6,-2);
    shape(g,'#5ae7ea',0,26,16,0,0,-3);
  }
  g.restore();
}
function ring(g,r,color){
  g.beginPath();g.ellipse(0,0,r,r*.75,0,0,TAU);g.lineWidth=2.6;g.strokeStyle=color;g.stroke();
}
export function flatView(canvas){
  const g=canvas.getContext('2d'),floor=floorMap();
  // One reusable atlas for the training level's static masonry. The beacon animates in slot zero.
  const atlas=surface(1000,1536),tiles=atlas.getContext('2d'),cells=new Map();
  function scenery(a,time){
    if(a.w>2.6||a.height>3||a.h>2.3){stone(g,a,time);return}
    const key=[a.w,a.h,a.height].join('/');
    if(cells.size>=19&&!cells.has(key))cells.clear();
    const index=a.id==='tower'?0:cells.get(key)??cells.size+1;
    const x=index%5*200,y=Math.floor(index/5)*384;
    if(!index||!cells.has(key)){
      if(index)cells.set(key,index);
      tiles.clearRect(x,y,200,384);
      tiles.save();
      tiles.translate(x+100,y+312);stone(tiles,a,time);
      tiles.restore();
    }
    g.drawImage(atlas,x,y,200,384,-100,-312,200,384);
  }
  let scale,cx,cy;
  const project=(x,y,z=0)=>({x:cx+x*64*scale,y:cy+(y*48-z*64)*scale});
  function draw(frame,options={}){
    const {width:w,height:h}=canvas;
    scale=Math.max(w/1024,h/830);
    const time=frame.time;
    const xEdge=10.72-w/(128*scale);
    const top=10+(112+(frame.player.z??0)*64-h*.55/scale)/48;
    const bottom=10+(38-h*.45/scale)/48;
    const camera={x:clamp(frame.camera.x,-xEdge,xEdge),y:clamp(frame.camera.y,-top,bottom)};
    g.fillStyle='#091a25';g.fillRect(0,0,w,h);
    const shake=frame.camera.shake??0;
    cx=w/2-camera.x*64*scale+shake*Math.sin(time*91)*8;
    cy=h*.55-camera.y*48*scale+shake*Math.cos(time*73)*8;
    const order=entries(frame),occluded=[];
    g.save();g.translate(cx,cy);g.scale(scale,scale);
    g.drawImage(floor,-640,-480,1280,960);
    let calls=1;
    function at(a,fn){
      const screen=project(a.x,a.y);
      if(screen.x< -150||screen.x>w+150||screen.y< -90||screen.y>h+320)return;
      g.save();g.translate(a.x*64,a.y*48);fn();g.restore();calls++;
    }
    if(frame.exit)at(frame.exit,()=>{
      glow(g,0,0,64,'#46f8ba9a');ring(g,46,P.cyan);ring(g,37,'#52b8ab');
      g.scale(1,.75);g.rotate(time*.7);
      for(let i=0;i<4;i++){g.rotate(Math.PI/2);shape(g,P.cyan,-8,-22,0,-35,8,-22,0,-27)}
    });
    for(const {object:a,type} of order)at(a,()=>{
      if(type==='stone'){
        g.fillStyle='#05192673';g.fillRect(-a.w*33+6,-a.h*23+12,a.w*66,a.h*46);
      }else{
        const size=(a.radius??.2)*96;
        g.scale(1,.44);glow(g,0,0,size*1.45,'#020719ed');
      }
    });
    for(const {object:a,type} of order)at(a,()=>{
      if(type==='stone'){
        const player=frame.player;
        const behind=player.y<a.y+a.h/2;
        const overlaps=Math.abs(player.x-a.x)<a.w/2+player.radius;
        const under=(a.y-a.h/2-player.y)*48<64*(a.height-player.z);
        if(behind&&overlaps&&under){occluded.push(a.id);g.globalAlpha=.38}
        scenery(a,time);
      }
      else if(type==='pickup'||type==='shot'){
        g.translate(0,-(a.z??0)*64-(type==='pickup'?15+5*Math.sin(time*3):0));
        if(type==='shot'){
          const r=a.visualRadius??a.radius*.86;
          g.scale(r*64/11,r*48/19);
        }
        glow(g,0,0,33,'#ffca54a8');
        shape(g,'#ffae49',-11,0,0,-19,11,0,0,19);
        shape(g,'#fff2b3',-11,0,0,-19,0,8);
      }else if(a.state!=='defeated'){
        if(a.state==='windup'||a.state==='active')ring(g,a.attackRadius*64,a.state==='windup'?P.amber:P.red);
        actor(g,a,time,options.visual,type==='enemy');
      }
    });
    for(const p of frame.particles)at(p,()=>{g.globalAlpha=clamp((p.life??.25)*5,0,1);circle(g,0,-(p.z??0)*64,4,4,P.amber)});
    g.restore();
    if(options.debug)debugOverlay(g,frame,options,project);
    return {mode:'2d',occluded,...telemetry(frame,options,order,project,camera,calls)};
  }
  return {draw,project,dispose(){floor.width=0;atlas.width=0;cells.clear()}};
}
