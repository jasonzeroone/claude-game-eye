#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {workspaceContext,redact} from '../context.mjs';
import {explore,look,replay} from './index.mjs';
import {openKnowledge,readKnowledge} from './knowledge.mjs';
import {recall} from './recall.mjs';
import {budget} from './mneme.mjs';
import {listArchives,restoreRun} from './archive.mjs';
import {openRecent} from './recent.mjs';
import {openBench} from './bench.mjs';

const usage=`Game Eye Sight
node studio/sight/run.mjs look --root PROJECT --image frame.png [--labels "player,coin,bridge"]
node studio/sight/run.mjs teach --root PROJECT --image frame.png --label "coin" --box 120,80,16,16
node studio/sight/run.mjs replay --root PROJECT --sequence frames.json
node studio/sight/run.mjs bench --root PROJECT --allow-play [--count 11]
node studio/sight/run.mjs memory --root PROJECT
node studio/sight/run.mjs recall --root PROJECT [--query TEXT] [--kind KIND] [--limit N]
node studio/sight/run.mjs note --root PROJECT --kind KIND --label NAME --text TEXT [--priority 0.9]
node studio/sight/run.mjs resolve --root PROJECT --label NAME --text DOCUMENTATION
node studio/sight/run.mjs end --root PROJECT --scope mission|encounter
node studio/sight/run.mjs forget --root PROJECT (--label NAME [--location-only] | --all)
node studio/sight/run.mjs archives --root PROJECT
node studio/sight/run.mjs restore --root PROJECT --id ID
Options: --profile NAME --temporary --visual-only --threshold SCORE --resolution 256 --json
Boxes use center X, center Y, width and height in pixels.`;

async function main(){
 const flag={type:'boolean'},str={type:'string'};
 const {values:v,positionals:args}=parseArgs({allowPositionals:true,options:{
   help:flag,id:str,kind:str,priority:str,text:str,scope:str,'location-only':flag,
   limit:str,query:str,resolution:str,root:str,sequence:str,image:str,profile:str,temporary:flag,label:str,all:flag,box:str,
   'allow-play':flag,count:str,json:flag,'visual-only':flag,labels:str,threshold:str
 }});
 if(v.help){console.log(usage);return}
 const [cmd]=args;
 if(!v.root||args.length!==1||!['bench','look','teach','replay','memory','recall','note','resolve','end','archives','restore','forget'].includes(cmd))throw Error(usage);
 const ctx=workspaceContext(v.root);
 const {profile,temporary}=v;
 if(['memory','recall','note','resolve','end','archives','restore','forget'].includes(cmd)){
   if(temporary)throw Error('Choose a persistent profile');
   const print=value=>console.log(JSON.stringify(redact(value),null,2));
   if(cmd==='recall')return print(await recall(ctx,{profile,query:v.query,kind:v.kind,limit:v.limit===undefined?undefined:Number(v.limit)}));
   if(cmd==='archives')return print(listArchives(ctx,{profile}));
   if(cmd==='restore'){
     const {path,id,frames}=restoreRun(ctx,{profile,id:v.id});
     return print({id,frames,path,replay:path+'/index.html',log:path+'/steps.jsonl'});
   }
   if(cmd==='note')openKnowledge(ctx,profile).remember({label:v.label,kind:v.kind,text:v.text,priority:v.priority===undefined?1:Number(v.priority)});
   if(cmd==='resolve')openKnowledge(ctx,profile).resolve(v.label,v.text);
   if(cmd==='end')openKnowledge(ctx,profile).finishScope(v.scope);
   if(cmd==='forget'){
     if(!!v.all===!!v.label)throw Error('Choose one of --label or --all');
     if(v['location-only'])openKnowledge(ctx,profile).forgetLocation(v.label);
     else if(v.all){
       const ring=await openRecent(ctx,{profile});
       try{await openKnowledge(ctx,profile).forget(undefined,()=>ring.clear())}finally{await ring.close()}
     }else openKnowledge(ctx,profile).forget(v.label);
   }
   const {examples,outcomes,priors,candidates,landmarks,experiences}=readKnowledge(ctx,profile);
   return print({profile:profile??'default',budgets:budget,examples:examples.map(({label})=>label),
     tentative:candidates.map(({label})=>label),outcomes,priors,landmarks,experiences});
 }
 const onStep=v.json?undefined:s=>console.log('\nFrame '+s.frame+' · '+s.t+' s\n'+s.lines.join('\n'));
 const labels=v.labels?.split(',').map(s=>s.trim());
 const threshold=v.threshold===undefined?undefined:Number(v.threshold);
 const visualOnly=v['visual-only']||cmd==='teach';
 if(visualOnly&&(labels||threshold!==undefined))throw Error('Visual-only mode does not run the neural detector');
 const options={onStep,profile,temporary,labels,threshold,visualOnly,resolution:Number(v.resolution??256)};
 if(cmd==='teach'){
   const parts=v.box?.split(',').map(Number);
   if(!v.label||temporary||parts?.length!==4)throw Error(usage);
   const [x,y,w,h]=parts;
   options.annotations=[{label:v.label,x,y,w,h}];
 }
 if(cmd==='look'||cmd==='teach')return show(await look(ctx,v.image,options));
 if(cmd==='replay')return show(await replay(ctx,v.sequence,options));
 const allowPlay=v['allow-play']===true;
 const count=Number(v.count??11);
 if(!Number.isSafeInteger(count)||count<2||count>120)throw Error('Choose 2 to 120 observations');
 const game=await openBench(ctx,{allowPlay});
 show(await explore(ctx,game,{...options,allowPlay,count,profile:profile??'bench'}));
}
function show(result){
 console.log(JSON.stringify({...result,replay:result.path+'/index.html',log:result.path+'/steps.jsonl'},null,2));
}
try{await main()}catch(error){console.error(redact(String(error.message)));process.exitCode=1}
