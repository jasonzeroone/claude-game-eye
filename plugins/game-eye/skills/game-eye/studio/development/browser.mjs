import {createRequire} from 'node:module';
import {basename} from 'node:path';
import {origin,sandbox} from '../play/browser.mjs';
import {preflight} from './preflight.mjs';
import {routeOf,timed} from './route.mjs';
import {ruleOf,integer} from '../play/contract.mjs';
import {redact} from '../context.mjs';

export async function browserGame(ctx,{entry,width=1280,height=720},{allowPlay=false,headless=true,chromium}={}){
 if(!allowPlay)throw Error('Use --allow-play for a trusted disposable test build');
 if(!/\.html?$/i.test(entry)||![width,height].every(n=>integer(n,100,4096)))throw Error('Invalid viewport or entry');
 const path=ctx.resolveFile(entry);
 preflight(path);
 const engine=chromium??createRequire(import.meta.url)('playwright').chromium;
 const browser=await engine.launch({headless,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
 let scope,page,cdp,crashed=false,errors=0;
 const touches=new Map();
 return {
  get page(){return page},
  async reset(seed){
   if(scope)await scope.close();
   scope=await browser.newContext({viewport:{width,height},hasTouch:true,serviceWorkers:'block',acceptDownloads:false});
   await sandbox(scope,path);
   page=await scope.newPage();
   page.setDefaultTimeout(6000);
   touches.clear();crashed=false;errors=0;
   cdp=await scope.newCDPSession(page);
   page.on('popup',p=>p.close().catch(()=>{}));
   page.on('crash',()=>{crashed=true});
   page.on('pageerror',()=>{errors++});
   await page.goto(origin+'/'+encodeURIComponent(basename(path)),{waitUntil:'load'});
   await page.evaluate(async seed=>{
    const g=window.__gameEyePlay;
    if(g?.disposable!==true||typeof g.observe!=='function')throw Error('Expected disposable play adapter');
    await g.reset(seed);
   },seed);
  },
  async input(s){
   try{
    const x=Math.min(width-1,Math.round(s.x*width)),y=Math.min(height-1,Math.round(s.y*height));
    if(s.kind==='key')await page.keyboard[s.phase](s.code);
    else if(s.kind==='pointer'||s.kind==='click'){
     if(s.phase==='tap')await page.mouse.click(x,y,{button:s.button});
     else {
      await page.mouse.move(x,y);
      if(s.phase!=='move')await page.mouse[s.phase]({button:s.button});
     }
    }else if(s.kind==='touch'){
     if(s.phase==='tap')await page.touchscreen.tap(x,y);
     else{
      if(s.phase==='up')touches.delete(s.finger);
      else touches.set(s.finger,{id:s.finger,x,y});
      await cdp.send('Input.dispatchTouchEvent',{type:{down:'touchStart',up:'touchEnd',move:'touchMove'}[s.phase],touchPoints:[...touches.values()]});
     }
    }else if(s.kind==='action'||s.kind==='pad')await page.evaluate(async s=>{
      const g=window.__gameEyePlay;
      if(s.kind==='action')await g.act(s.id);else await g.input(s);
    },s);
    const result=await page.evaluate(async()=>{await new Promise(requestAnimationFrame);return (await window.__gameEyePlay.observe()).state});
    if(errors)throw Object.assign(Error('Game exception'),{code:'GAME_CRASH'});
    if(JSON.stringify(result)?.length>1000000)throw Error('Limit observed state');
    return result;
   }catch(error){if(crashed)error.code='GAME_CRASH';throw error}
  },
  close:()=>browser.close()
 };
}

// Install only after opening a dedicated game window. There is no OS-wide input hook.
function recorder(){
 const steps=[],ids=new Map(),held=new Set(),pad=new Map();
 let last=performance.now(),lastMove=0,stop=false,overflow=false,finished;
 function add(item){
  if(stop)return;
  if(steps.length>=1999){overflow=true;stop=true;return}
  const now=performance.now();
  let ms=Math.round(now-last);
  while(ms>30000){
   if(steps.length>=1998){overflow=true;stop=true;return}
   steps.push({kind:'wait',delay:30000});ms-=30000;
  }
  steps.push({...item,delay:ms});last=now;
 }
 function focus(e){return e.target?.closest?.('input,textarea,select,[contenteditable]')||document.activeElement?.matches('input,textarea,select,[contenteditable]')}
 for(const kind of ['keydown','keyup'])addEventListener(kind,e=>{
  if(e.key==='F8'){e.preventDefault();finished??=performance.now();stop=true;return}
  if(focus(e)||e.repeat||! /^(Key[A-Z]|Digit[0-9]|Arrow(Up|Down|Left|Right)|Space|Enter|Escape|Tab|ShiftLeft|ShiftRight|ControlLeft|Backspace)$/.test(e.code))return;
  add({kind:'key',phase:e.type==='keydown'?'down':'up',code:e.code});
 },true);
 for(const kind of ['pointerdown','pointerup','pointermove','pointercancel'])addEventListener(kind,e=>{
  if(focus(e))return;
  const phase=e.type==='pointerdown'?'down':e.type==='pointermove'?'move':'up';
  if(phase==='move'&&(!held.has(e.pointerId)||performance.now()-lastMove<25))return;
  if(phase==='move')lastMove=performance.now();
  if(phase==='down'){
    held.add(e.pointerId);
    ids.set(e.pointerId,[0,1,2,3,4,5,6,7,8,9].find(n=>![...ids.values()].includes(n)));
  }
  if(!held.has(e.pointerId))return;
  const ratio=(a,b)=>Math.max(0,Math.min(1,a/b));
  add({kind:e.pointerType==='touch'?'touch':'pointer',phase,x:ratio(e.clientX,innerWidth),y:ratio(e.clientY,innerHeight),
   button:['left','middle','right'][e.button]??'left',finger:ids.get(e.pointerId)});
  if(phase==='up'){ids.delete(e.pointerId);held.delete(e.pointerId)}
 },true);
 function sample(){
  if(stop)return;
  const gamepad=Array.from(navigator.getGamepads?.()??[]).find(Boolean);
  function change(control,index,value){
   const id=control+index,old=pad.get(id)??0;
   if(Math.abs(old-value)<.1)return;
   pad.set(id,value);add({kind:'pad',index,control,value});
  }
  if(gamepad){
   gamepad.buttons.forEach((b,i)=>change('button',i,b.value));
   gamepad.axes.forEach((v,i)=>change('axis',i,v));
  }
  requestAnimationFrame(sample);
 }
 sample();
 window.__eyeRecording=()=>({steps,stop,overflow,elapsed:Math.round((finished??performance.now())-last)});
}

export async function demonstrate(game,{name,seed=1,watch},drive){
 if(!Array.isArray(watch)||!watch.length||watch.length>32)throw Error('Choose observable goals');
 for(const path of watch)ruleOf({id:'goal',path,value:true});
 await timed(()=>game.reset(seed));
 const page=game.page;
 await page.evaluate(recorder);
 if(drive)await drive(page);
 else await page.waitForFunction(()=>window.__eyeRecording().stop,undefined,{timeout:1800000});
 const {steps,overflow,elapsed}=await page.evaluate(()=>window.__eyeRecording());
 if(overflow||!steps.length)throw Error('Record 1–1999 inputs');
 const state=redact(await timed(()=>page.evaluate(async()=> (await window.__gameEyePlay.observe()).state)));
 const expect=watch.map(path=>{
  const value=path.split('.').reduce((v,k)=>v&&Object.hasOwn(v,k)?v[k]:undefined,state);
  if(value===undefined||value==='[hidden]')throw Error('Missing or sensitive checkpoint');
  return {path,value,op:'eq'};
 });
 let pause=Math.max(50,elapsed);
 while(pause>30000){steps.push({kind:'wait',delay:30000});pause-=30000}
 steps.push({kind:'wait',delay:pause,expect,mechanic:name});
 return routeOf({name,seed,steps});
}
