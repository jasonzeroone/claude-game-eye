import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {deflateSync} from 'node:zlib';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {chunk} from '../plugins/game-eye/skills/game-eye/qa/images.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
import {run} from '../plugins/game-eye/skills/game-eye/studio/mobile5/run.mjs';

function image(level){
  const header=Buffer.alloc(13);
  header.writeUInt32BE(32);header.writeUInt32BE(32,4);header[8]=8;header[9]=2;
  const data=Buffer.alloc(97*32,level);
  for(let i=0;i<32;i++)data[i*97]=0;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(data)),chunk('IEND',Buffer.alloc(0))]).toString('base64');
}
function lab(t){
 const root=mkdtempSync(join(tmpdir(),'mobile5-'));
 t.after(()=>rmSync(root,{force:true,recursive:true,maxRetries:3}));
 return {out:root,...workspaceContext(root)};
}
const app='org.game.eye.test',session='onlyForTest';
async function device(t,platform='android'){
 const ctx=lab(t);
 const data={orientation:'PORTRAIT',focus:true,log:[],color:130,present:false};
 const server=createServer(async(req,res)=>{
   let raw='';
   for await(const item of req)raw+=item;
   const body=JSON.parse(raw||'{}');
   const action=body.script??req.url.slice(('/session/'+session).length);
   data.log.push({action,body,method:req.method});
   let value=null;
   switch(action){
    case 'mobile: getCurrentPackage':value=data.focus?app:'launcher';break;
    case 'mobile: queryAppState':value=data.focus?4:3;break;
    case 'mobile: activeAppInfo':value={bundleId:data.focus?app:'launcher'};break;
    case 'mobile: pressButton':
    case 'mobile: pressKey':
      if(body.args[0].name==='home'||body.args[0].keycode===3)data.focus=false;
      else data.present=true;
      break;
    case 'mobile: activateApp':data.focus=true;data.present=true;break;
    case 'mobile: batteryInfo':value={level:0.75,state:1,advanced:{Temperature:32.5}};break;
    case '/window/rect':value={x:0,y:0,width:400,height:800};break;
    case '/actions':if(req.method==='POST')data.present=true;break;
    case '/orientation':
      if(body.orientation){data.orientation=body.orientation;data.present=true;}
      value=data.orientation;break;
    case '/elements':
      value=data.present||body.value.startsWith('GameEye.Emit.')?[{'element-6066-11e4-a52e-4f735466cecf':'test-control'}]:[];
      break;
    case '/element/test-control/click':data.present=true;break;
    case '/screenshot':value=image(data.color);break;
    default:res.statusCode=404;
   }
   res.end(JSON.stringify({value}));
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
 const args=[platform,'--root',ctx.root,'--plan','course.json','--app',app,'--label','phone',
   '--session',session,'--simulator','--port',String(server.address().port),'--offline-test-device','--allow-play'];
 const save=steps=>writeFileSync(join(ctx.root,'course.json'),JSON.stringify({build:'r3',scenario:'tour',steps}));
 return {ctx,data,args,save};
}

test('only explicit actions in an existing foreground local session can drive gameplay',async t=>{
 const {ctx,args,save,data}=await device(t);
 save([{id:'open',op:'touch',fingers:[[.25,.75]],expect:'Opened'}]);
 await assert.rejects(run(args.slice(0,-1)),/allow-play/);
 await assert.rejects(run([...args,'--host','remote']),/host/);
 save([{id:'open',op:'touch',fingers:[[.25,.75]]},{id:'wrong',op:'shell'}]);
 await assert.rejects(run(args),/step|action/);
 assert.equal(data.log.length,0);
 save([{id:'zoom',op:'touch',fingers:[[.25,.4,.4,.4],[.75,.4,.6,.4]],expect:'Zoomed'}]);
 data.focus=false;
 await assert.rejects(run(args),/foreground/);
 assert.ok(!data.log.some(e=>e.action==='/actions'));
 data.focus=true;
 const {file}=await run(args);
 const result=JSON.parse(readFileSync(ctx.resolveFile(file)));
 const pointers=data.log.find(e=>e.action==='/actions').body.actions;
 assert.equal(pointers.length,2);
 assert.equal(pointers[1].actions[0].x,299);
 assert.ok(pointers.every(p=>p.parameters.pointerType==='touch'&&p.actions[1].type==='pointerDown'));
 assert.equal(result.checks[0].passed,true);
 assert.equal(result.kind,'simulated');
 assert.doesNotMatch(JSON.stringify(result),/onlyForTest|127\.0\.0\.1|org\.game\.eye\.test/);
});


test('iOS lifecycle and project-only failure drills recheck focus and restore orientation',async t=>{
 const {ctx,data,args,save}=await device(t,'ios');
 save([{id:'turn',op:'rotate',orientation:'LANDSCAPE',expect:'Wide'},
   {id:'resume',op:'resume',ms:100,expect:'Loaded'},
   ...['interruption','lowMemory','offline','reconnect'].map(op=>({id:op,op,expect:op+'Done'})),
   {id:'control',op:'controller',expect:'ButtonA',ms:100}]);
 const {file}=await run(args);
 const result=JSON.parse(readFileSync(ctx.resolveFile(file)));
 assert.equal(result.checks.length,7);
 assert.equal(data.orientation,'PORTRAIT');
 assert.ok(data.log.some(e=>e.action==='mobile: pressButton'&&e.body.args[0].name==='home'));
 assert.ok(data.log.some(e=>e.action==='mobile: activateApp'&&e.body.args[0].bundleId===app));
 assert.equal(data.log.filter(e=>e.action==='/element/test-control/click').length,4);
 assert.equal(result.checks[2].source,'app-hook');
 assert.equal(result.checks[6].source,'observed');
 assert.equal(result.checks[6].passed,null);
 assert.ok(!data.log.some(e=>e.action==='mobile: pressKey'));
});

test('Android gamepad mapping, idle endurance and checkpoint retain only reduced pixels and data',async t=>{
 const {ctx,data,args,save}=await device(t);
 save([{id:'jump',op:'controller',button:'A',expect:'Jumped'},{id:'pause',op:'endurance',count:2,ms:100},
    {id:'hall',op:'screen'}]);
 const {file}=await run(args);
 const result=JSON.parse(readFileSync(ctx.resolveFile(file)));
 assert.equal(result.samples.length,2);
 assert.ok(result.samples[1].ms-result.samples[0].ms>=85);
 assert.equal(result.samples[0].batteryPct,75);
 assert.equal(result.screens[0].width,32);
 assert.equal(Buffer.from(result.screens[0].grid,'base64').length,32*32*3);
 assert.equal(result.checks[0].source,'mapped');
 assert.ok(data.log.some(e=>e.action==='mobile: pressKey'&&e.body.args[0].keycode===96));
 assert.ok(!JSON.stringify(result).includes(image(data.color)));
});


test('side-by-side reports separate simulated runs and detect performance, thermal, battery and visual regressions',async t=>{
 const {analyze}=await import('../plugins/game-eye/skills/game-eye/studio/mobile5/index.mjs');
 const {ctx,args,data,save}=await device(t);
 save([{id:'hall',op:'screen'}]);
 const result=await run(args);
 const first=JSON.parse(readFileSync(ctx.resolveFile(result.file)));
 const record={...first,kind:'physical',frameSource:'engine',frameMs:[16,15,14,15],
  samples:[{id:'loop',ms:0,batteryPct:90,batteryC:25,charging:false},{id:'loop',ms:3600000,batteryPct:82,batteryC:30,charging:false}]};
 data.color=30;
 const second=JSON.parse(readFileSync(ctx.resolveFile((await run(args)).file)));
 const next={...record,label:'pad',platform:'ios',frameMs:[16,22,36],screens:second.screens,
   samples:record.samples.map((s,i)=>i?{...s,batteryC:47,batteryPct:61}:s)};
 const write=(name,obj)=>writeFileSync(join(ctx.root,name),JSON.stringify(obj));
 write('phone.json',record);write('pad.json',next);
 const config={files:['phone.json','pad.json'],targetHz:60,maxBatteryC:43,maxDrainPctHour:12,maxChangedPct:10,requirePhysical:true};
 const r=await analyze(config,ctx);
 assert.equal(r.summary.physical,2);
 assert.equal(r.comparisons[0].changedPct,100);
 assert.equal(r.comparisons[0].p95DeltaMs,20);
 assert.equal(r.devices[1].drainPctHour,29);
 for(const id of ['thermal','drain','frames','render'])assert.ok(r.findings.some(f=>f.id.startsWith(id+'.')),id);
 assert.equal(r.summary.measured,2);
 assert.ok(r.artifacts.some(a=>a.path==='mobile-comparison.json'));
 write('pad.json',{...next,kind:'simulated',samples:next.samples.map(s=>({...s,charging:true}))});
 ctx.out=mkdtempSync(join(ctx.root,'result-'));
 const mixed=await analyze(config,ctx);
 assert.equal(mixed.comparisons.length,0);
 assert.equal(mixed.devices[1].drainPctHour,undefined);
 assert.ok(mixed.findings.some(f=>f.id.startsWith('unverified.')));
 assert.ok(mixed.findings.some(f=>f.id.startsWith('physical.')));
});

test('incomplete evidence never passes as tested, and the analysis stage refuses active session data',async t=>{
 const {analyze}=await import('../plugins/game-eye/skills/game-eye/studio/mobile5/index.mjs');
 const {ctx,args,save}=await device(t);
 save([{id:'touch',op:'touch',fingers:[[.5,.7]]}]);
 const {file}=await run(args);
 const report=await analyze({files:[file],maxBatteryC:44},ctx);
 assert.ok(report.findings.some(f=>f.id.startsWith('unverified.thermal')));
 assert.ok(report.findings.some(f=>f.id.startsWith('unverified.touch')));
 await assert.rejects(analyze({files:[file],session:'do-not-contact'},ctx),/option/);
 await assert.rejects(analyze({files:[file],maxBatteryC:'aa'},ctx),/threshold/);
});


test('Apple advanced battery telemetry captures °C and no other diagnostics',async t=>{
 const {ctx,args,save}=await device(t,'ios');
 save([{id:'loop',op:'endurance',count:2,ms:100}]);
 const result=JSON.parse(readFileSync(ctx.resolveFile((await run(args)).file)));
 assert.equal(result.samples[1].batteryC,32.5);
 assert.equal(result.samples[0].charging,false);
 assert.equal(result.samples[0].advanced,undefined);
});
test('Android Home and activate target the same approved offline app',async t=>{
 const {ctx,args,save,data}=await device(t);
 save([{id:'resume',op:'resume',ms:100,expect:'Back'}]);
 const result=JSON.parse(readFileSync(ctx.resolveFile((await run(args)).file)));
 assert.equal(result.checks[0].passed,true);
 assert.ok(data.log.some(e=>e.action==='mobile: pressKey'&&e.body.args[0].keycode===3));
 assert.ok(data.log.some(e=>e.action==='mobile: activateApp'&&e.body.args[0].appId===app));
});
