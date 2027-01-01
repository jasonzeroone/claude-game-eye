#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';
import {basename,join} from 'node:path';
import {spawn} from 'node:child_process';
import {existsSync,mkdtempSync,openSync,closeSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {inspect} from '../inspect.mjs';
import {render} from '../dashboard.mjs';
import {redact,readJSON,workspaceContext,digest} from '../context.mjs';
import {integer} from '../play/contract.mjs';
import {setup} from './scenarios.mjs';
import {generate,replay,record} from './replay.mjs';
import {daily,draft,send} from './oversight.mjs';
import {cycle} from './cycle.mjs';
import {approve} from './protection.mjs';

const help=`Game Eye 5.5 · node studio/development/run.mjs COMMAND --root PROJECT
 init                         create a new game-eye.json
 generate --config FILE       write impacted scenarios to .eye/generated
 record --config FILE         play a demonstration and press F8
 replay --config FILE         repeat, minimize, grade and trace scenarios
 cycle --config FILE          compare proposed fixes in disposable copies
 daily [--run ID]             rank tasks and write project notes
 watch [--config FILE] [--count 8] [--minutes 60] [--background]
 draft --kind issue --key KEY | --kind pr --base REF --head REF
       --repo OWNER/NAME [--run ID]     write a local review packet
 send --file DRAFT --repo OWNER/NAME --approve DIGEST
 approve --config FILE --person NAME --approve REVIEW_ID

Active tests require --allow-play on a reviewed offline build.
Add --select to replay or cycle for changed-file selection.
Use --cycle with watch for repeated repair trials. Otherwise watch inspects a Studio plan.
No automatic source edits, Git operations or deployment. See README.md.`;
const flag={type:'boolean'},str={type:'string'};
async function main(){
 const {positionals,values:v}=parseArgs({allowPositionals:true,options:{
   root:str,config:str,run:str,help:flag,select:flag,cycle:flag,'allow-play':flag,
   count:str,minutes:str,background:flag,kind:str,key:str,base:str,head:str,repo:str,file:str,approve:str,person:str
 }});
 if(v.help){console.log(help);return}
 if(!v.root||positionals.length!==1)throw Error(help);
 const task=positionals[0],ctx=workspaceContext(v.root);
 const load=()=>readJSON(ctx.resolveFile(v.config??'game-eye.json'));
 const options={allowPlay:!!v['allow-play']};
 if((['record','replay','cycle'].includes(task)||task==='watch'&&v.cycle)&&!options.allowPlay)throw Error('Use --allow-play only on an offline disposable build');
 const check=result=>{if(result.pass===false||result.candidates&&!result.best&&result.before.confidence==='limited')process.exitCode=2;return result};
 const select=data=>{const suite=v.select?generate(ctx,data):data;if(suite.selection?.missing?.length)throw Error('Missing affected tests');return suite};
 switch(task){
  case 'init':return setup(ctx,true);
  case 'record':return record(ctx,load(),options);
  case 'generate':{
   const s=generate(ctx,load());
   return check({...s.selection,routes:s.routes.length,pass:!s.selection.missing.length&&!!s.routes.length});
  }
  case 'replay':return check(await replay(ctx,select(load()),options));
  case 'cycle':return check(await cycle(ctx,select(load()),options));
  case 'approve':{
   if(!v.approve||!v.person)throw Error('Explicit review ID and named person required');
   const config=load();
   return approve(ctx,config.modules?.protection??config,v.person,v.approve);
  }
  case 'daily':{
   const {tasks,...report}=daily(ctx,v.run);
   return check({...report,tasks:tasks.length});
  }
  case 'draft':return draft(ctx,v);
  case 'send':return send(ctx,v);
  case 'watch':{
    const count=Number(v.count??8),minutes=Number(v.minutes??60);
    if(!integer(count,1,96)||!integer(minutes,1,1440))throw Error('Choose 1–96 runs and 1–1440 minutes');
    const plan=load(),hash=digest(JSON.stringify(plan));
    if(plan.modules?.play&&!options.allowPlay)throw Error('Play requires --allow-play');
    if(v.background){
     const dir=mkdtempSync(join(ctx.directory('.eye/service',true),'watch-'));
     const fd=openSync(join(dir,'worker.log'),'wx',0o600);
     try{
      const args=[fileURLToPath(import.meta.url),'watch','--root',ctx.root,'--count',String(count),'--minutes',String(minutes)];
      if(v.config)args.push('--config',v.config);
      for(const f of ['cycle','select','allow-play'])if(v[f])args.push('--'+f);
      const child=spawn(process.execPath,args,{detached:true,stdio:['ignore',fd,fd],windowsHide:true,
        env:{...process.env,GAME_EYE_PLAN_DIGEST:hash,GH_TOKEN:''}});
      await new Promise((ok,fail)=>{child.once('error',fail);child.once('spawn',ok)});
      child.unref();
      return {pid:child.pid,log:'.eye/service/'+basename(dir)+'/worker.log',stop:'.eye/STOP'};
     }finally{closeSync(fd)}
    }
    const completed=[],stop=()=>existsSync(join(ctx.root,'.eye/STOP'));
    if(process.env.GAME_EYE_PLAN_DIGEST&&process.env.GAME_EYE_PLAN_DIGEST!==hash)throw Error('Worker plan changed');
    for(let i=0;i<count&&!stop();i++){
     if(digest(JSON.stringify(load()))!==hash)throw Error('Plan changed. Review it before restarting');
     if(v.cycle){
       const result=check(await cycle(ctx,select(plan),options));
       completed.push({folder:result.folder,decision:result.decision});
     }else{
       const result=await inspect(ctx.root,plan,{...options,render});
       const {tasks,...report}=daily(ctx,result.id);
       completed.push(check({...report,tasks:tasks.length}));
     }
     const next=Date.now()+minutes*60000;
     while(i<count-1&&Date.now()<next&&!stop())await delay(Math.min(2000,next-Date.now()));
    }
    return {completed,stopped:stop()};
  }
  default:throw Error(help);
 }
}
try{const data=await main();if(data)console.log(JSON.stringify(redact(data),null,2))}
catch(error){console.error(redact(String(error.message)));process.exitCode=1}
