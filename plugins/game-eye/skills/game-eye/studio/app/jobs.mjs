import { fork } from 'node:child_process';
import { digest, readJSON } from '../context.mjs';

import {available} from '../inspect.mjs';

const passive=new Set(available.filter(key=>key!=='play'));

export function jobs(ctx,{allowPlay=false}={}) {
  let child,completed=null,state='Idle';
  let next=null,timer,scheduleInfo;
  const status=()=>({running:!!child,state,completed,next,remaining:scheduleInfo?.count??0});
  function queue(at){
    next=at;
    timer=setTimeout(()=>{
      next=null;
      const input=scheduleInfo;
      if(--scheduleInfo.count===0)scheduleInfo=null;
      try{start(input,true)}
      catch{scheduleInfo=null;state='Plan changed or unavailable. Schedule stopped.'}
    },Math.max(0,at-Date.now()));
  }
  function schedule(input){
    const {at,count,minutes}=input;
    if(next||child)throw Error('Stop the current run or schedule first');
    if(!Number.isSafeInteger(at)||at<=Date.now()||at>Date.now()+604800000||
      !Number.isInteger(count)||count<1||count>96||
      (count>1&&(!Number.isInteger(minutes)||minutes<1||minutes>1440)))throw Error('Invalid schedule');
    validate(input);
    scheduleInfo={...input};
    queue(at);
    state='Scheduled';
    return status();
  }
  function validate({planId,play}) {
    const plan=readJSON(ctx.resolveFile('game-eye.json'));
    if(planId!==digest(JSON.stringify(plan)))throw Error('Plan changed. Reload the workspace.');
    const keys=Object.keys(plan.modules??{});
    if(!keys.length||keys.some(k=>k!=='play'&&!passive.has(k)))throw Error('Unsupported inspection plan');
    if(keys.includes('play')&&(!allowPlay||play!==true))
      throw Error('Gameplay needs --allow-play and confirmation for a trusted offline game.');
    return plan;
  }
  function start(input,scheduled=false) {
    if(!scheduled&&next)throw Error('Stop the current schedule first');
    if(child)throw Error('Inspection already running');
    const plan=validate(input);
    const worker=fork(new URL('./job.mjs',import.meta.url),[],{
      windowsHide:true,execArgv:[],stdio:['ignore','ignore','ignore','ipc']
    });
    let result;
    child=worker;
    state='Running';
    worker.on('message',data=>{result=data});
    worker.on('error',()=>{state='Inspection failed'});
    worker.on('close',code=>{
      if(child!==worker)return;
      child=null;
      if(state==='Stopping'){state='Stopped';return}
      if(code!==0||!result?.completed){scheduleInfo=null;state='Inspection failed';return}
      completed=result.completed;
      state=result.pass?'Checks passed':'Review needed';
      if(scheduleInfo)queue(Date.now()+scheduleInfo.minutes*60000);
    });
    worker.send({root:ctx.root,plan,allowPlay:allowPlay&&input.play===true});
    return status();
  }
  function stop() {
    clearTimeout(timer);
    if(next)state='Stopped';
    next=null;scheduleInfo=null;
    if(child){state='Stopping';child.kill()}
    return status();
  }
  return {start,stop,status,schedule};
}
