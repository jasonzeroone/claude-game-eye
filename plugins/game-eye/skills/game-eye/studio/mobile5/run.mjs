#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {basename,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {readJSON,workspaceContext,redact} from '../context.mjs';
import {identifier,integer} from '../play/contract.mjs';
import {driver,buttons} from './driver.mjs';
import {setTimeout as wait} from 'node:timers/promises';
import {captureAndroid} from '../devices/native.mjs';

const hooks=['interruption','lowMemory','offline','reconnect'];

function validate({build,scenario,steps},platform){
  if(!identifier(build)||!identifier(scenario)||!Array.isArray(steps)||!integer(steps.length,1,200))
    throw Error('Expected build, scenario, and 1–200 mobile steps');
  const ids=new Set();
  let samples=0,duration=0;
  for(const step of steps){
    if(!identifier(step?.id)||ids.has(step.id)||step.expect!==undefined&&!identifier(step.expect))
      throw Error('Invalid step identifier or expected accessibility marker');
    ids.add(step.id);
    const {op,fingers,ms=op==='endurance'?1000:120}=step;
    if(op==='touch'&&Array.isArray(fingers)&&integer(fingers.length,1,5)&&integer(ms,10,5000)&&
      fingers.every(f=>Array.isArray(f)&&[2,4].includes(f.length)&&f.every(n=>Number.isFinite(n)&&n>=0&&n<=1)))continue;
    if(op==='screen')continue;
    if(op==='endurance'&&integer(step.count,2,1200)&&integer(ms,100,30000)&&
        (samples+=step.count)<=1200&&(duration+=ms*(step.count-1))<=7200000)continue;
    if(op==='rotate'&&['LANDSCAPE','PORTRAIT'].includes(step.orientation))continue;
    if(op==='resume'&&integer(ms,100,10000))continue;
    if(hooks.includes(op)&&step.expect)continue;
    if(op==='controller'&&step.expect&&integer(ms,100,30000)&&
        (step.button===undefined||platform==='android'&&Object.hasOwn(buttons,step.button)))continue;
    throw Error('Invalid mobile step');
  }
}

export async function run([platform,...args]){
  const text={type:'string'},flag={type:'boolean'};
  const {values:v}=parseArgs({args,options:{app:text,session:text,label:text,root:text,port:text,plan:text,
    simulator:flag,adb:text,serial:text,'allow-play':flag,'offline-test-device':flag}});
  if(!v['allow-play']||!v['offline-test-device'])throw Error('Requires --allow-play and --offline-test-device');
  if(!['android','ios'].includes(platform)||!identifier(v.label)||!v.plan)throw Error('Use android or ios, --label and --plan');
  const ctx=workspaceContext(v.root??'.');
  const plan=readJSON(ctx.resolveFile(v.plan));
  validate(plan,platform);
  const adb=v.adb!==undefined||v.serial!==undefined;
  if(adb&&(platform!=='android'||!v.adb||!v.serial))throw Error('ADB telemetry requires Android, --adb and --serial');
  const android=()=>captureAndroid({...v,offlineTestDevice:true});
  const device=driver({...v,platform,port:Number(v.port??4723)});
  const {scenario,build}=plan;
  const result={schema:1,platform,label:v.label,kind:v.simulator?'simulated':'physical',scenario,build,
    checks:[],screens:[],samples:[],frameMs:[],planned:plan.steps.length};
  const start=performance.now();
  await device.verify();
  if(adb)await android();
  let restore;
  try{
    for(const step of plan.steps){
      const {op,id,expect,ms}=step;
      await device.verify();
      const fresh=expect&&!await device.marker(expect,0);
      let source='session',ok=true;
      if(op==='touch'){
        source=step.fingers.length>1?'multi-touch':'touch';
        await device.touch(step);
      }else if(op==='resume')ok=await device.resume(ms??1200);
      else if(op==='rotate'){
        restore??=await device.orientation();
        ok=await device.rotate(step.orientation);
      }else if(hooks.includes(op)){
        source='app-hook';
        await device.hook(op);
      }else if(op==='controller'){
        if(step.button){source='mapped';await device.button(step.button);}
        else source='observed';
      }else if(op==='screen'){
        await device.verify();
        result.screens.push({id,...await device.screen()});
      }else if(op==='endurance'){
        for(let i=0;i<step.count;i++){
          if(i)await wait(ms??1000);
          await device.verify();
          const battery=await device.sample();
          const temperature=adb?(await android()).batteryC:battery.batteryC;
          result.samples.push({id,ms:Math.round(performance.now()-start),...battery,batteryC:temperature});
          await device.verify();
        }
      }
      await device.verify();
      const passed=!ok?false:fresh?await device.marker(expect,source==='observed'?ms??10000:1500):
        expect||!['screen','endurance','rotate','resume'].includes(op)?null:true;
      await device.verify();
      result.checks.push({id,op,source,passed});
      if(passed===false)break;
    }
  }finally{
    if(restore&&!await device.rotate(restore))throw Error('Could not restore test orientation');
  }
  if(adb){
    result.frameMs=(await android()).frameMs;
    result.frameSource='gfxinfo';
    await device.verify();
  }
  const out=mkdtempSync(join(ctx.directory('.eye/mobile5',true),'run-'));
  writeFileSync(join(out,'device.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  return {file:'.eye/mobile5/'+basename(out)+'/device.json',failed:result.checks.some(c=>c.passed===false)};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const result=await run(process.argv.slice(2));
    console.log(JSON.stringify(result));
    if(result.failed)process.exitCode=1;
  }catch(err){console.error(redact(err.message.split('\n')[0]));process.exitCode=2;}
}
