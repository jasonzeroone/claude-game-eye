import { createRequire } from 'node:module';
import { basename, join, resolve } from 'node:path';
import { realpathSync } from 'node:fs';
import { origin, sandbox } from '../play/browser.mjs';
import { identifier, integer, testState, validate } from '../play/contract.mjs';
import { captureUI } from '../analysis/browser.mjs';

const presets={
  desktop:{width:1440,height:900},
  phone:{width:390,height:844,mobile:true},
  tablet:{width:1024,height:1366,mobile:true},
  ultrawide:{width:2560,height:1080},
  budget:{width:360,height:740,mobile:true,cpu:6},
  highRefresh:{width:1920,height:1080,targetHz:120},
};

function profile(value) {
  const row=typeof value==='string'?{profile:value}:value;
  if (!row || typeof row.profile!=='string' || !Object.hasOwn(presets,row.profile)) throw Error('Invalid device profile');
  const {label=row.profile,width,height,cpu=1,targetHz=60}=Object.assign({},presets[row.profile],row);
  if (!identifier(label) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(label) ||
      !integer(width,200,4096) || !integer(height,200,4096) ||
      !integer(cpu,1,20) || !integer(targetHz,15,240)) throw Error('Invalid device profile');
  return {label,width,height,cpu,targetHz,mobile:!!presets[row.profile].mobile};
}

const point=v=> Array.isArray(v) && v.length===2 && v.every(n=>Number.isFinite(n) && n>=0 && n<1);
function action(row) {
  const valid={
    key:()=>typeof row.key==='string' && /^(?:[a-zA-Z0-9]|Arrow(?:Up|Right|Down|Left)|Enter|Tab|Escape|Space|Backspace)$/.test(row.key),
    click:()=>point(row.at),
    tap:()=>point(row.at),
    swipe:()=>point(row.from) && point(row.to),
    pinch:()=>[row.from,row.to,row.secondFrom,row.secondTo].every(point),
    gamepad:()=>row.button!==undefined ? integer(row.button,0,16) && row.axis===undefined :
      integer(row.axis,0,3) && Number.isFinite(row.value) && Math.abs(row.value)<=1,
  };
  if (!identifier(row?.id) || typeof row.type!=='string' || !Object.hasOwn(valid,row.type) || !valid[row.type]()) throw Error('Invalid device input');
  if (row.expectFocus!==undefined && (!identifier(row.expectFocus)||row.expect!==undefined))
    throw Error('Invalid device focus expectation');
  const check=row.expect===undefined?null:validate({entry:'game.html',goals:[row.expect]}).goals[0];
  return {...row,check};
}

// The standard Gamepad API is polled by games. The simulated controller exists
// only in this page and never takes input from a machine's physical controller.
function controller() {
  const gamepad={index:0,id:'Game Eye Test Pad',connected:true,mapping:'standard',timestamp:0,
    axes:[0,0,0,0],buttons:Array.from({length:17},()=>({value:0,pressed:false,touched:false}))};
  Object.defineProperty(navigator,'getGamepads',{value:()=>[gamepad,null,null,null]});
  window.addEventListener('load',()=>{
    const event=new Event('gamepadconnected');
    Object.defineProperty(event,'gamepad',{value:gamepad});
    window.dispatchEvent(event);
  });
}

const settle=page=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
async function send(page,cdp,{width,height},input) {
  const {type,at,button,axis,value}=input;
  const xy=([x,y])=>[Math.floor(x*width),Math.floor(y*height)];
  if (type==='tap') await page.touchscreen.tap(...xy(at));
  if (type==='click') await page.mouse.click(...xy(at));
  if (type==='key') await page.keyboard.press(input.key);
  if (type==='gamepad') {
    const update=down=>page.evaluate(({button,axis,value,down})=>{
      const pad=navigator.getGamepads()[0];
      pad.timestamp=performance.now();
      if (button!==undefined) Object.assign(pad.buttons[button],{value:+down,pressed:down,touched:down});
      else pad.axes[axis]=down?value:0;
    },{button,axis,value,down});
    await update(true);
    await settle(page);
    await update(false);
  }
  if (type==='swipe' || type==='pinch') {
    const paths=[[xy(input.from),xy(input.to)]];
    if (type==='pinch') paths.push([xy(input.secondFrom),xy(input.secondTo)]);
    for (let step=0;step<=8;step++) {
      const touchPoints=paths.map(([[x,y],[u,v]],id)=>({id,x:x+(u-x)*step/8,y:y+(v-y)*step/8}));
      await cdp.send('Input.dispatchTouchEvent',{type:step?'touchMove':'touchStart',touchPoints});
    }
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  }
  await settle(page);
}

async function collect(scope,entry,row,plan,out) {
  const {label,width,height,cpu,targetHz}=row;
  const {seed,ticks,samples,inputs}=plan;
  await sandbox(scope,entry);
  await scope.addInitScript(controller);
  const page=await scope.newPage();
  page.on('popup',popup=>popup.close().catch(()=>{}));
  const cdp=await scope.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate',{rate:cpu});
  await page.goto(origin+'/'+encodeURIComponent(basename(entry)),{waitUntil:'domcontentloaded'});
  const stepMs=1000/targetHz;
  await page.evaluate(async ({seed,ticks,stepMs})=>{
    const game=window.__gameEyePlay;
    if (game?.disposable!==true || typeof game.reset!=='function' || typeof game.observe!=='function')
      throw Error('Use a disposable Game Eye test build');
    await game.reset(seed);
    if (ticks && typeof game.advance!=='function') throw Error('Simulated ticks require advance(dtMs)');
    for (let i=0;i<ticks;i++) await game.advance(stepMs);
  },{seed,ticks,stepMs});
  await settle(page);
  const state=()=>page.evaluate(async ()=>(await window.__gameEyePlay.observe()).state);
  const checks=[];
  for (const input of inputs) {
    const check=async()=>input.expectFocus
      ? page.evaluate(id=>document.activeElement?.id===id,input.expectFocus)
      : input.check && testState(await state(),input.check);
    const before=await check();
    await send(page,cdp,row,input);
    const after=await check();
    checks.push({id:input.id,passed:before===true && after===true ? null : after});
  }
  const frameMs=await page.evaluate(count=>new Promise(resolve=>{
    const intervals=[];
    let previous;
    function capture(now) {
      if (previous!==undefined && now>previous) intervals.push(now-previous);
      previous=now;
      if (intervals.length===count) resolve(intervals);
      else requestAnimationFrame(capture);
    }
    requestAnimationFrame(capture);
  }),samples);
  const ui=await captureUI(page);
  await page.screenshot({path:join(out,label+'.png')});
  return {ui,measurement:{label,platform:'chromium',kind:'simulated',width,height,targetHz,
    frameMs,frameSource:'raf',simulation:{cpu,ticks,stepMs},checks}};
}

export async function simulate(options,context) {
  const {entry,seed}=validate(options);
  const {profiles=['desktop','phone','tablet','ultrawide','budget','highRefresh'],ticks=0,inputs=[],samples=60}=options;
  if (!Array.isArray(profiles) || !integer(profiles.length,1,16) || !integer(ticks,0,3600) ||
      !integer(samples,1,600) || !Array.isArray(inputs) || inputs.length>100)
    throw Error('Invalid device sweep');
  const rows=profiles.map(profile), actions=inputs.map(action);
  if (new Set(rows.map(p=>p.label.toLowerCase())).size!==rows.length ||
      new Set(actions.map(a=>a.id)).size!==actions.length) throw Error('Invalid device sweep duplicate');
  const file=realpathSync(context.resolveFile(entry));
  const {chromium}=createRequire(resolve(context.root,'package.json'))('playwright');
  const browser=await chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  const results=[], layouts=[];
  try {
    for (const row of rows) {
      const {width,height,mobile}=row;
      const hasTouch=mobile || actions.some(a=>['tap','swipe','pinch'].includes(a.type));
      const scope=await browser.newContext({viewport:{width,height},hasTouch,isMobile:mobile,
        serviceWorkers:'block',acceptDownloads:false});
      let timer;
      try {
        const {ui,measurement}=await Promise.race([
          collect(scope,file,row,{seed,ticks,samples,inputs:actions},context.out),
          new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Device simulation timed out')),90000);}),
        ]);
        results.push(measurement);
        layouts.push({label:row.label,ui});
      } finally {
        clearTimeout(timer);
        await scope.close();
      }
    }
    return {results,layouts};
  } finally {await browser.close();}
}
