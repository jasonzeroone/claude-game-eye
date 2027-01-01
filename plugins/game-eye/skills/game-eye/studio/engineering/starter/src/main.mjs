import {createGame} from './core/game.mjs';
import {TICK} from './core/config.mjs';
import {createInput} from './core/input.mjs';
import {createView} from './art/view.mjs';
import {createAudio} from './art/audio.mjs';
import {summarize} from './blockchain/MatchLog.ts';
import {workshop} from './workshop.mjs';

const $=id=>document.getElementById(id),events=new AbortController(),{signal}=events;
const listen=(target,type,fn)=>target.addEventListener(type,fn,{signal});
const game=createGame({seed:347}),audio=createAudio();
let state=game.snapshot(),mode,view,debug=false,frame=0,drawInfo={},changing=false;
let accumulator=0,fps=60,seed=state.seed,kit,equipped,log=[],lastInput={},eligible=true;
let animation,zone='keep';
const total=state.pickups.length;
function reset(next=seed){
 seed=next;
 state=game.reset(seed);
 if(kit)state=game.setTraits(kit.stats);
 pendingJump=pendingAttack=false;
 input.clear();audio.mute(false);
 log=[];lastInput={};eligible=true;accumulator=0;
}
function pause(value){
 state=game.pause(value);
 pendingJump=pendingAttack=false;
 input.clear();audio.mute(state.paused);
}
function vision(){
 debug=!debug;
 $('debug').setAttribute('aria-pressed',String(debug));
}
const input=createInput(window,{attackSurface:'#arena',onDebug:vision,onReset:()=>reset(),onPause:pause,onMute:value=>audio.mute(value)});
const subscriptions=['jump','hit','damage','pickup','attack','defeat','windup'].map(name=>
 game.on(name,source=>audio.play(({damage:'hit',attack:'click',defeat:'explosion',windup:'warning'})[name]??name,source,state.camera)));
const unlock=()=>audio.unlock().catch(()=>{});
listen(window,'pointerdown',unlock);listen(window,'keydown',unlock);
function enter(area){
 if(zone===area)return;
 zone=area;
 reset(area==='dunes'?872:347);
 $('arena').focus({preventScroll:true});
}
const shop=workshop({signal,enter,click:()=>audio.play('click'),onChange(next,id){
 if(state.tick>0)eligible=false;
 kit=next;equipped=id;
 state=game.setTraits(kit.stats);
}});
async function changeMode(next){
 if(changing||next===mode)return;
 changing=true;
 try{
  const THREE=next==='3d'?await import('./vendor/three.module.js'):undefined;
  if(signal.aborted)return;
  const canvas=$('arena').cloneNode(false);
  const fresh=createView(canvas,next,THREE);
  view?.dispose();view=fresh;mode=next;
  $('arena').replaceWith(canvas);
  for(const id of ['2','3'])$('mode'+id).setAttribute('aria-pressed',String(next===id+'d'));
  canvas.focus({preventScroll:true});
 }finally{changing=false}
}
listen($('mode2'),'click',()=>changeMode('2d'));
const flat=document.documentElement.dataset.views==='2d';
$('mode3').hidden=flat;
if(!flat)listen($('mode3'),'click',()=>changeMode('3d'));
listen($('debug'),'click',vision);
listen($('pause'),'click',()=>pause(!state.paused));
listen($('reset'),'click',()=>reset());

const pad=$('pad');
function move(e){
 if(!pad.hasPointerCapture(e.pointerId))return;
 const rect=pad.getBoundingClientRect(),x=e.clientX-rect.left-rect.width/2,y=e.clientY-rect.top-rect.height/2;
 const size=Math.max(Math.hypot(x,y),22);
 pad.firstElementChild.style.transform='translate('+x/size*19+'px,'+y/size*19+'px)';
 input.setMove(x/size,y/size);
}
listen(pad,'pointerdown',e=>{pad.setPointerCapture(e.pointerId);move(e)});
listen(pad,'pointermove',move);
listen(pad,'lostpointercapture',()=>{pad.firstElementChild.style.transform='';input.setMove(0,0)});
for(const action of ['jump','attack']){
 listen($(action),'pointerdown',e=>{$(action).setPointerCapture(e.pointerId);input.setAction(action,true)});
 listen($(action),'lostpointercapture',()=>input.setAction(action,false));
}
function record(tick,action,value,pulse=false){
 if(!eligible)return;
 if(tick>=7200||log.length>=100000){eligible=false;return}
 if(pulse?!value:lastInput[action]===value)return;
 lastInput[action]=value;
 log.push({tick,action,value});
}
let pendingJump=false,pendingAttack=false;
function simulate(dt){
 const a=input.sample();
 if(a.pauseTriggered)pause(!state.paused);
 if(state.paused){pendingJump=pendingAttack=false;return}
 pendingJump||=a.jumpPressed;pendingAttack||=a.attackJustPressed;
 accumulator+=Math.min(.1,dt);
 while(accumulator>=TICK-1e-12){
   record(state.tick,'x',a.moveVector.x);record(state.tick,'y',a.moveVector.y);
   record(state.tick,'held',Number(a.jumpHeld));
   record(state.tick,'jump',Number(pendingJump),true);
   record(state.tick,'attack',Number(pendingAttack),true);
   state=game.step(TICK,{moveVector:a.moveVector,jumpPressed:pendingJump,jumpHeld:a.jumpHeld,attackJustPressed:pendingAttack});
   pendingAttack=pendingJump=false;
   accumulator-=TICK;
 }
}
const draw=(dt)=>{
 drawInfo=view.draw(state,{dt,fps,debug,visual:kit?.visual});
 frame++;
 $('hp').textContent='HP　'+state.player.hp+' / '+state.player.maxHp;
 $('life').max=state.player.maxHp;$('life').value=state.player.hp;
 $('quest').textContent='◆　'+state.score+' / '+total;
 $('seed').textContent=(zone==='dunes'?'Dunes':'Keep')+' · Seed '+seed;
 $('center').textContent=state.paused?'Paused':state.completed?'Beacon lit':state.player.hp<=0?'Defeated · Reset':'';
 $('center').hidden=!$('center').textContent;
 $('pause').textContent=state.paused?'Resume':'Pause';
 if(frame===1||!(frame%15))$('perf').textContent=mode.toUpperCase()+'　 /　 '+Math.round(fps)+' FPS';
};
const visionState=()=>({frame,mode,zone,debug:drawInfo.debug,order:drawInfo.order,paused:state.paused,player:state.player,tick:state.tick,
  entities:[...state.enemies,...state.obstacles,...state.pickups,...state.projectiles,...state.particles,state.camera,state.exit],
  score:state.score,pools:state.pools,drawCalls:drawInfo.drawCalls,gear:shop.observe()});
window.__gameEyeVision=visionState;
window.__gameEyeCheckpoint=async(matchId,build)=>{
 if(!shop.practiceReady())throw Error('Practice loadout must be guest or the original scout');
 if(state.tick>7200)throw Error('Reset to begin a new 60-second practice round');
 if(!eligible||!state.tick||!log.length)throw Error('Reset the practice round after changing gear');
 const inputs=structuredClone(log);
 const summary=await summarize({owner:'guest',chain:'mock',network:'local',matchId,build,seed,
   equippedAssetIds:equipped?[equipped]:[],durationSec:state.tick/120},inputs);
 return {inputs,summary};
};
window.__gameEyePlay={disposable:true,reset:next=>reset(next),
 observe:()=>({area:zone,state:{hp:state.player.hp,debug,score:state.score,paused:state.paused,gear:shop.observe()},
  actions:[{id:'jump'},{id:'attack'},{id:'vision'},{id:'pause'}]}),
 act(id){
  if(id==='vision')vision();
  else if(id==='pause')pause(!state.paused);
  else if(id==='jump'||id==='attack'){input.setAction(id,true);input.setAction(id,false)}
  else throw Error('Unknown training action');
 }};
let before=performance.now();
function loop(now){
 const dt=Math.max(0,(now-before)/1000);before=now;
 if(dt>0)fps+=(1/dt-fps)*(1-Math.exp(-5*dt));
 simulate(dt);draw(dt);
 animation=requestAnimationFrame(loop);
}
listen(window,'pagehide',()=>{
 cancelAnimationFrame(animation);events.abort();subscriptions.forEach(off=>off());input.dispose();audio.dispose();view?.dispose();
});
await changeMode(!flat&&location.hash==='#3d'?'3d':'2d');
draw(0);
before=performance.now();animation=requestAnimationFrame(loop);
