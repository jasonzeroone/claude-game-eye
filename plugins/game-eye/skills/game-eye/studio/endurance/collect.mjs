import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {setTimeout as sleep} from 'node:timers/promises';
import {mkdtempSync,appendFileSync,existsSync} from 'node:fs';
import {saveMeasurements} from './measurements.mjs';
import {join,basename} from 'node:path';
import {createRequire} from 'node:module';
import {readJSON} from '../context.mjs';
import {sandbox,origin} from '../play/browser.mjs';
import {identifier,validate,testState} from '../play/contract.mjs';
import {captureAndroid,captureIOS} from '../devices/native.mjs';

const jobs={beginner:['tutorial','heal'],experienced:['quest','equipment'],competitive:['combat','attack'],experimental:['explore','move']};
const require=createRequire(import.meta.url);
const exec=promisify(execFile);
export async function hardware(index=0) {
  if(!Number.isInteger(index)||index<0||index>15)throw Error('Invalid GPU index');
  const file=process.platform==='win32'?join(process.env.SystemRoot,'System32','nvidia-smi.exe'):'/usr/bin/nvidia-smi';
  const {stdout}=await exec(file,['-i',String(index),'--query-gpu=name,temperature.gpu,utilization.gpu,power.draw,memory.used,clocks.gr',
    '--format=csv,noheader,nounits'],{windowsHide:true,timeout:5000});
  const [adapter,...values]=stdout.trim().split(/,\s*/);
  const sample={adapter};
  for(const [i,k] of ['temperatureC','gpuPct','powerW','usedMB','clockMHz'].entries())
    if(Number.isFinite(Number(values[i])))sample[k]=Number(values[i]);
  return sample;
}
function deadline(task) {
  let timer;
  return Promise.race([task,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Unresponsive game')),12000)})])
    .finally(()=>clearTimeout(timer));
}
function decide(stage,player,policy,turn,taken){
  const actions=stage.actions;
  if(!identifier(stage.area)||!Array.isArray(actions)||actions.length>64||actions.some(a=>!identifier(a.id)))throw Error('Invalid actions');
  const ranked=actions.map(({id,tags=[]},index)=>{
    const key=stage.area+'/'+id;
    const past=policy.get(key)??{attempts:0,reward:0};
    const prior=tags.some(t=>jobs[player].includes(t))?1:0;
    const learn=past.reward/(1+past.attempts);
    const explore=(player==='experimental'?6:2)/Math.sqrt(1+past.attempts);
    const score=learn+prior+explore-(taken.has(key)?4:0)+((index+turn)%actions.length)*.03;
    return {id,key,score};
  });
  return ranked.sort((a,b)=>b.score-a.score)[0];
}
async function openPlayer(browser,entry,seed,profile,learned,load) {
  const scope=await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
  await sandbox(scope,entry);
  const page=await scope.newPage();
  page.on('popup',p=>p.close().catch(()=>{}));
  const session=await scope.newCDPSession(page);
  await session.send('Performance.enable');
  await page.goto(origin+'/'+encodeURIComponent(basename(entry)),{waitUntil:'domcontentloaded',timeout:15000});
  const act=(method,arg)=>deadline(page.evaluate(async ([method,arg])=>{
    const g=window.__gameEyePlay;
    if(g?.disposable!==true||typeof g[method]!=='function')throw Error('Expected disposable build with requested method');
    await g[method](arg);
    return g.observe();
  },[method,arg]));
  let state=await act('reset',seed);
  if(load)state=await act('stress',load);
  return {profile,act,state,session,page,table:new Map(learned),trail:[],wins:0};
}
async function monitor(player) {
  const {metrics}=await player.session.send('Performance.getMetrics');
  const heapMB=metrics.find(m=>m.name==='JSHeapUsedSize')?.value/1048576;
  const frameMs=await deadline(player.page.evaluate(()=>new Promise(resolve=>
    requestAnimationFrame(t=>requestAnimationFrame(end=>resolve(end-t))))));
  const {state}=player;
  const inventory=state.state?.inventory;
  return {frameMs,heapMB,area:state.area,entities:state.entities?.length,
    inventory:Array.isArray(inventory)?inventory.length:inventory&&typeof inventory==='object'?Object.keys(inventory).length:undefined};
}

export async function collect(plan,ctx,{allowPlay=false,offlineTestDevice=false,signal,chromium,deviceTarget}={}){
  const {entry,seconds,players=['experimental'],intervalMs=1000,seed=3,load,mode='browser',gpuIndex}=plan;
  if(!Number.isInteger(seconds)||seconds<1||seconds>86400||!Number.isInteger(intervalMs)||intervalMs<50||
     intervalMs>60000||seconds*1000/intervalMs>99000)throw Error('Choose 1–86400 seconds with at most 99000 intervals');
  if(!['browser','gpu','android','ios'].includes(mode))throw Error('Invalid capture mode');
  if(mode==='browser'&&!allowPlay)throw Error('Use --allow-play on a disposable build');
  if(['ios','android'].includes(mode)&&(!offlineTestDevice||intervalMs<2000))throw Error('Supply --offline-test-device and intervalMs of at least 2000');
  if(!Array.isArray(players)||!players.length||players.length>4||players.some(p=>!Object.hasOwn(jobs,p)))throw Error('Choose 1–4 player profiles');
  if(load&&Object.entries(load).some(([k,n])=>!['entities','inventory'].includes(k)||!Number.isInteger(n)||n<1||n>10000))
    throw Error('Invalid synthetic load');
  if(plan.device!==undefined)throw Error('Provide all device options on the command line, outside the plan');
  if(['android','ios'].includes(mode)&&!deviceTarget)throw Error('Choose the test device on the command line');
  const prior=plan.learnFrom?readJSON(ctx.resolveFile(plan.learnFrom)).policy:[];
  const options=mode==='browser'?validate({...plan,seconds}):null;
  const folder=mkdtempSync(join(ctx.directory('.eye/endurance',true),'run-'));
  const file='.eye/endurance/'+basename(folder)+'/measurements.json';
  const samples=[],coverage={areas:Object.create(null),actions:Object.create(null),episodes:0,goals:[],deadEnds:0},actors=[];
  const output={mode,file,expectedSeconds:seconds,samples,coverage,load,
    expectedGoals:options?.goals.map(goal=>goal.path),expectedAreas:options?.expectedAreas};
  const count=(obj,key)=>obj[key]=(obj[key]??0)+1;
  let browser;
  try{
    if(options){
      const path=ctx.resolveFile(entry);
      browser=await (chromium??require('playwright').chromium).launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
      for(const [i,p] of players.entries()){
        const inherited=prior?.find(x=>x.profile===p)?.actions??[];
        if(!Array.isArray(inherited)||inherited.length>5000||inherited.some(([k,v])=>typeof k!=='string'||!Number.isFinite(v.reward)||!Number.isSafeInteger(v.attempts)))
          throw Error('Invalid prior policy');
        actors.push(await openPlayer(browser,path,seed,p,inherited,load));
      }
    }
    const start=performance.now();
    let tick=0;
    do {
      const ms=Math.round(performance.now()-start);
      const sample={ms};
      if(mode==='gpu'||gpuIndex!==undefined)Object.assign(sample,await hardware(gpuIndex));
      if(mode==='android'||mode==='ios'){
        const device=await (mode==='android'?captureAndroid:captureIOS)({...deviceTarget,offlineTestDevice});
        output.device={platform:device.platform,kind:device.kind,label:device.label};
        const {batteryPct,batteryC,frameMs}=device;
        Object.assign(sample,{batteryPct,batteryC,frameMs:frameMs?.at(-1)});
      }
      if(options){
        const taken=new Set();
        const readings=await Promise.all(actors.map(monitor));
        Object.assign(sample,readings[0],{players:readings});
        for(const [i,p] of actors.entries()){
          const stage=p.state;
          const choice=decide(stage,p.profile,p.table,tick,taken);
          count(coverage.areas,stage.area);
          if(!choice||stage.terminal){
            if(!stage.terminal)coverage.deadEnds++;
            coverage.episodes++;
            p.state=await p.act('reset',seed);
            if(load)p.state=await p.act('stress',load);
            p.trail=[];
            continue;
          }
          taken.add(choice.key);
          count(coverage.actions,choice.key);
          const next=await p.act('act',choice.id);
          p.trail.push(choice.key);
          if(p.trail.length>64)p.trail.shift();
          const fresh=options.goals.filter(g=>testState(next.state,g)===true&&testState(stage.state,g)!==true);
          for(const g of fresh)if(!coverage.goals.includes(g.path))coverage.goals.push(g.path);
          const record=p.table.get(choice.key)??{attempts:0,reward:0};
          record.attempts++;
          p.table.set(choice.key,record);
          if(p.table.size>5000)throw Error('Too many distinct actions');
          if(fresh.length){
            p.wins++;
            for(const [depth,key] of p.trail.slice().reverse().entries())p.table.get(key).reward+=.8**depth;
          }
          p.state=next;
          sample.players[i].input=choice.id;
        }
      }
      samples.push(sample);
      appendFileSync(join(folder,'samples.jsonl'),JSON.stringify(sample)+'\n');
      if(ms>=seconds*1000)break;
      if(signal?.aborted||existsSync(join(folder,'STOP'))){output.stopped=true;break;}
      tick++;
      await sleep(Math.max(5,Math.min(seconds*1000,tick*intervalMs)-(performance.now()-start)));
    }while(samples.length<100000);
  }catch(e){
    if(!samples.length)throw e;
    output.crash=/out.of.memory/i.test(e.message)?'out-of-memory':'interrupted';
  }finally{await browser?.close().catch(()=>{})}
  output.policy=actors.map(p=>({profile:p.profile,wins:p.wins,actions:[...p.table]}));
  saveMeasurements(folder,output);
  return output;
}
