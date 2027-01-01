import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { analyze } from '../plugins/game-eye/skills/game-eye/studio/devices/index.mjs';
import { workspaceContext } from '../plugins/game-eye/skills/game-eye/studio/devices/../context.mjs';

function project(t) {
  const dir = mkdtempSync(join(tmpdir(),'eye-devices-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  mkdirSync(join(dir,'build'));
  return workspaceContext(dir);
}

test('imported measurements separate physical, simulated and missing timing data',async t=>{
  const context=project(t);
  const results=[
    {label:'Phone',platform:'android',kind:'physical',frameMs:[8,9,12,15,22],targetHz:60,serial:'private'},
    {label:'Wide',platform:'chromium',kind:'simulated',frameMs:[7,8,7,8],targetHz:120,
      checks:[{id:'swipe',passed:false},{id:'click',passed:null}]},
    {label:'Touch',platform:'ios',kind:'physical',batteryPct:80},
  ];
  writeFileSync(join(context.root,'capture.json'),JSON.stringify({results}));
  const report=await analyze({file:'capture.json'},context);
  assert.equal(report.summary.physical,2);
  assert.equal(report.summary.simulated,1);
  assert.equal(report.summary.measured,2);
  assert.equal(report.devices[0].p95Ms,22);
  assert.equal(report.devices[0].overBudgetPct,20);
  assert.deepEqual(report.findings.map(f=>f.id),['frames.Phone','input.Wide.swipe','unverified.Wide.click','unmeasured.Touch']);
  assert.ok(!JSON.stringify(report).includes('private'));
});

test('rejects impossible timing, identity and hardware claims',async()=>{
  const base={label:'Laptop',kind:'physical',platform:'windows',frameMs:[4,5,6]};
  for (const row of [{frameMs:[-5]}, {frameMs:[NaN]}, {kind:'guessed'}, {batteryPct:120},
    {targetHz:0}, {kind:'physical',platform:'chromium'}, {label:'../keys'}, {checks:[{id:'one',passed:'yes'}]}])
    await assert.rejects(analyze({results:[{...base,...row}]},{}),/Invalid device/);
  await assert.rejects(analyze({results:[base,base]},{}),/duplicate/i);
});


test('Android capture pins the foreground app and reads only approved aggregate metrics',async()=>{
  const {captureAndroid}=await import('../plugins/game-eye/skills/game-eye/studio/devices/native.mjs');
  const options={offlineTestDevice:true,serial:'XYZ098',app:'dev.eye.demo',label:'Lab',adb:join(tmpdir(),'adb.exe')};
  const focus='mCurrentFocus=Window{11ae u0 dev.eye.demo/.Game}';
  const script=[
    focus,
    ['---PROFILEDATA---','Flags,IntendedVsync,Vsync,FrameCompleted,GpuCompleted,',
      '0,120,120,15000120,17000120,','1,9,9,16,17,','0,1000,1000,20001000,21001000,','---PROFILEDATA---'].join('\n'),
    'level: 64\nscale: 100\ntemperature: 312',
    'Physical size: 1080x1920\nOverride size: 721x1280',
    focus
  ];
  const calls=[];
  const read=async(bin,args)=>{assert.equal(bin,options.adb);calls.push(args);return script[calls.length-1]};
  const row=await captureAndroid(options,read);
  assert.deepEqual(row.frameMs,[15,20]);
  assert.equal(row.batteryPct,64);
  assert.equal(row.batteryC,31.2);
  assert.equal(row.width,721);
  assert.equal(row.height,1280);
  assert.ok(!JSON.stringify(row).includes('XYZ098'));
  const command=args=>{
    assert.deepEqual(args.slice(0,7),['-H','127.0.0.1','-P','5037','-s','XYZ098','shell']);
    return args.slice(7).join(' ');
  };
  assert.deepEqual(calls.map(command),['dumpsys window displays','dumpsys gfxinfo dev.eye.demo framestats','dumpsys battery','wm size','dumpsys window displays']);
  for (const input of [{serial:'10.0.0.1:5555'},{app:'app.demo;ls'},{offlineTestDevice:false},{serial:'-e'},{adb:'adb'}]) {
    await assert.rejects(captureAndroid({...options,...input},()=>assert.fail()),/offline|Android/);
  }
  let reads=0;
  await assert.rejects(captureAndroid(options,async()=>{reads++;return 'mCurrentFocus=Window{12 u0 dev.eye.demo.live/.Game}'}),/foreground/);
  assert.equal(reads,1);
  script[4]='mCurrentFocus=null';
  calls.length=0;
  await assert.rejects(captureAndroid(options,read),/foreground/);
});


test('Apple reads use only an existing local session and refuse redirects or another app', async t=>{
  const {createServer}=await import('node:http');
  const {captureIOS}=await import('../plugins/game-eye/skills/game-eye/studio/devices/native.mjs');
  let bundleId='dev.eye.demo', redirect=false;
  const requests=[];
  const server=createServer(async (req,res)=>{
    let text='';
    for await (const chunk of req) text+=chunk;
    const script=text?JSON.parse(text).script:null;
    requests.push([req.method,req.url,script]);
    if (redirect) {res.writeHead(307,{Location:'/outside'});res.end();return;}
    const value=script==='mobile: activeAppInfo'?{bundleId,pid:'private'}:script==='mobile: batteryInfo'?{level:0.78}:{width:432,height:800};
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({value}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const opts={session:'existing-test',app:'dev.eye.demo',label:'Phone',offlineTestDevice:true,port:server.address().port};
  for (const invalid of [{port:80},{offlineTestDevice:false},{session:'../other'}])
    await assert.rejects(captureIOS({...opts,...invalid}),/offline|session/);
  assert.equal(requests.length,0);
  const measurement=await captureIOS(opts);
  assert.equal(measurement.width,432);
  assert.equal(measurement.height,800);
  assert.equal(measurement.batteryPct,78);
  assert.ok(!JSON.stringify(measurement).includes('private'));
  const execute='/session/existing-test/execute/sync';
  assert.deepEqual(requests,[['POST',execute,'mobile: activeAppInfo'],['GET','/session/existing-test/window/rect',null],
    ['POST',execute,'mobile: batteryInfo'],['POST',execute,'mobile: activeAppInfo']]);
  bundleId='other.live';
  await assert.rejects(captureIOS(opts),/foreground/);
  redirect=true;
  await assert.rejects(captureIOS(opts),/Appium/);
  assert.equal(requests.length,6);
});


const dependencyRoot=process.env.GAME_EYE_TEST_PROJECT;
const live={skip:!dependencyRoot};
const demo=`
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{touch-action:none;min-height:100vh;margin:0}</style>
<button id="go">Ready</button>
<script>
let state;
window.__gameEyePlay={
  disposable:true,
  reset(){state={keyboard:false,mouse:false,tap:false,swipe:false,pinch:false,pad:false,axis:false,ticks:0}},
  observe(){return {state}},
  advance(dt){if(dt>8 && dt<8.4) state.ticks++;}
};
addEventListener('keydown',e=>{state.keyAtTick=state.ticks;if(e.code==='Space') state.keyboard=true});
addEventListener('mousedown',()=>state.mouse=true);
addEventListener('touchstart',e=>{state.tap=true;if(e.touches.length===2) state.pinch=true});
addEventListener('touchmove',()=>state.swipe=true);
function poll(){
  const pad=navigator.getGamepads()[0];
  if(state && pad?.buttons[0].pressed) state.pad=true;
  if(state && pad?.axes[0]>.5) state.axis=true;
  requestAnimationFrame(poll);
}
requestAnimationFrame(poll);
</script>
`;

test('Chromium exercises touch, mouse, keyboard and controller in a throttled disposable build',live,async t=>{
  const {simulate}=await import('../plugins/game-eye/skills/game-eye/studio/devices/browser.mjs');
  const context=project(t);
  writeFileSync(join(context.root,'build','index.html'),demo);
  const out=context.directory('reports',true);
  const plan={entry:'build/index.html',profiles:[{profile:'phone',targetHz:120,cpu:4}],ticks:10,samples:6,inputs:[
    {id:'clock',type:'key',key:'ArrowRight',expect:{path:'keyAtTick',value:10}},
    {id:'jump',type:'key',key:'Space',expect:'keyboard'},
    {id:'menu',type:'click',at:[0.5,0.5],expect:'mouse'},
    {id:'hit',type:'tap',at:[0.5,0.5],expect:'tap'},
    {id:'look',type:'swipe',from:[0.3,0.3],to:[0.8,0.8],expect:'swipe'},
    {id:'zoom',type:'pinch',from:[0.5,0.45],to:[0.5,0.2],secondFrom:[0.5,0.55],secondTo:[0.5,0.8],expect:'pinch'},
    {id:'attack',type:'gamepad',button:0,expect:'pad'},
    {id:'move',type:'gamepad',axis:0,value:0.8,expect:'axis'},
    {id:'unused',type:'key',key:'Escape',expect:'missing'},
  ]};
  const {results}=await simulate(plan,{...context,out,root:dependencyRoot});
  const row=results[0];
  assert.equal(row.frameMs.length,6);
  assert.equal(row.width,390);
  assert.equal(row.height,844);
  assert.equal(row.simulation.cpu,4);
  assert.equal(row.simulation.ticks,10);
  assert.deepEqual(row.checks.map(check=>check.passed),[true,true,true,true,true,true,true,true,null]);
  assert.equal(row.kind,'simulated');
  assert.equal(row.targetHz,120);
  assert.equal(row.frameSource,'raf');
  assert.equal(readFileSync(join(out,'phone.png')).subarray(1,4).toString(),'PNG');
  const report=await analyze({results},{});
  assert.equal(report.summary.measured,1);
});

test('browser refuses unsafe inputs and oversized sweeps before launching',async()=>{
  const {simulate}=await import('../plugins/game-eye/skills/game-eye/studio/devices/browser.mjs');
  for(const invalid of [{samples:0},{profiles:['outside']},{profiles:Array(17).fill('phone')},
    {profiles:[{profile:'desktop',cpu:100}]},{inputs:[{id:'leak',type:'key',key:'Ctrl+V'}]},
    {inputs:[{id:'bad',type:'tap',at:[1.1,0]}]},{inputs:[{id:'unsafe',type:'script',run:'unknown'}]}])
    await assert.rejects(simulate({entry:'build/index.html',...invalid},{}),/Invalid device/);
});


test('CLI blocks both browser and physical-device commands until explicit opt-in',async t=>{
  const {run}=await import('../plugins/game-eye/skills/game-eye/studio/devices/run.mjs');
  const {root}=project(t);
  await assert.rejects(run(['browser','--root',root,'--plan','no.json']),/--allow-play/);
  for (const kind of ['android','ios']) {
    await assert.rejects(run([kind,'--root',root]),/--offline-test-device/);
    await assert.rejects(run([kind,'--root',root,'--allow-play']),/--allow-play/);
  }
  await assert.rejects(run(['browser','--root',root,'--plan','no.json','--allow-play','--host','remote']),/--host/);
});

test('CLI emits a playable sample matrix and reusable measurement file',live,async t=>{
  const {createRequire}=await import('node:module');
  const {run}=await import('../plugins/game-eye/skills/game-eye/studio/devices/run.mjs');
  const context=project(t);
  const {root}=context;
  const installed=createRequire(join(dependencyRoot,'package.json')).resolve('playwright');
  const dir=context.directory('node_modules/playwright',true);
  writeFileSync(join(dir,'index.js'),'module.exports=require('+JSON.stringify(installed)+')');
  writeFileSync(join(root,'build','index.html'),demo);
  const plan={entry:'build/index.html',samples:4,profiles:['desktop','ultrawide','tablet','budget','highRefresh']};
  writeFileSync(join(root,'device-plan.json'),JSON.stringify(plan));
  const {file,report}=await run(['browser','--root',root,'--plan','device-plan.json','--allow-play']);
  assert.match(file,/^\.eye\/devices\/run-\w+\/measurements\.json$/);
  assert.equal(report.summary.devices,5);
  assert.equal(report.summary.physical,0);
  assert.deepEqual(report.devices.map(d=>d.width),[1440,2560,1024,360,1920]);
  assert.equal(report.devices[4].targetHz,120);
  const actual=await analyze({file},context);
  assert.deepEqual(report,actual);
});

test('keyboard navigation verifies actual focus after tabbing and flags incorrect order', live,async t=>{
  const {simulate}=await import('../plugins/game-eye/skills/game-eye/studio/devices/browser.mjs');
  const context=project(t);
  const page=readFileSync(new URL('../plugins/game-eye/skills/game-eye/studio/play/demo/index.html',import.meta.url));
  writeFileSync(join(context.root,'build','index.html'),page);
  const {results}=await simulate({entry:'build/index.html',profiles:['phone'],samples:3,inputs:[
    {id:'first',type:'key',key:'Tab',expectFocus:'reset'},
    {id:'second',type:'key',key:'Tab',expectFocus:'wrong'},
    {id:'learn',type:'key',key:'Enter',expect:'tutorial.done'}
  ]},{...context,root:dependencyRoot,out:context.directory('reports',true)});
  assert.deepEqual(results[0].checks.map(c=>c.passed),[true,false,true]);
});
