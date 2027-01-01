#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {workspaceContext,readJSON,redact} from '../context.mjs';
import {command,explore,readLive} from './index.mjs';

const string={type:'string'},bool={type:'boolean'};
try{
  const {values,positionals}=parseArgs({allowPositionals:true,options:{root:string,id:string,
    x:string,z:string,frames:string,jump:bool,plan:string,'allow-control':bool,session:string}});
  if(positionals.length!==1)throw Error('Use status, select, capture, overlayOn, overlayOff, arm, disarm, pause, resume, step or explore');
  const [op]=positionals;
  const ctx=workspaceContext(values.root??'.');
  const options={allowControl:values['allow-control'],session:values.session};
  let output;
  if(op==='status')output=readLive(ctx.root);
  else if(op==='explore'){
    const controller=new AbortController();
    process.once('SIGINT',()=>controller.abort());
    const plan=readJSON(ctx.resolveFile(values.plan));
    const r=await explore(ctx.root,plan,{...options,signal:controller.signal});
    output={recording:r.recording,stop:r.stop,steps:r.steps.length,goalsReached:r.reached,cells:r.cells.length};
    if(r.stop!=='complete')process.exitCode=1;
  }else output=await command(ctx.root,{op,id:values.id,x:Number(values.x),z:Number(values.z),
    frames:Number(values.frames),jump:values.jump},options);
  console.log(JSON.stringify(output,null,2));
}catch(e){ console.error(redact(e.message));process.exitCode=2; }
