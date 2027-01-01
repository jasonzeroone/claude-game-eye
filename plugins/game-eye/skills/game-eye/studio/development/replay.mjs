import {basename,join,posix} from 'node:path';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {readJSON,redact} from '../context.mjs';
import {manifest} from '../readiness.mjs';
import {inspect} from '../inspect.mjs';
import {render} from '../dashboard.mjs';
import {browserGame,demonstrate} from './browser.mjs';
import {saveRoute} from './scenarios.mjs';
import {routeOf,variations} from './route.mjs';
import {exercise} from './reliability.mjs';
import {analyze as knowledge} from './knowledge.mjs';

function bucket(ctx,name){
 const dir=mkdtempSync(join(ctx.directory('.eye/'+name,true),'run-'));
 const folder='.eye/'+name+'/'+basename(dir);
 return {dir,folder,save(file,value){
  writeFileSync(join(dir,file),JSON.stringify(redact(value),null,2),{flag:'wx',mode:0o600});
  return folder+'/'+file;
 }};
}
const resolve=(ctx,route)=>routeOf(typeof route==='string'?readJSON(ctx.resolveFile(route)):route);
export function generate(ctx,config){
 const {dir,folder,save}=bucket(ctx,'generated');
 const source=config.knowledge??{};
 const result=knowledge(source,{...ctx,out:dir});
 const {systems,impacted,selected,unknown}=readJSON(join(dir,'knowledge.json'));
 const all=!source.changed?.length||!!unknown.length||!!result.summary.skipped;
 const scripts=(config.routes??[]).map(r=>resolve(ctx,r));
 const routes=scripts.filter(r=>all||selected.includes(r.name));
 const required=new Set([...selected,...(all?systems.flatMap(s=>s.tests??[]):[])]);
 const missing=[...required].filter(id=>!scripts.some(r=>r.name===id));
 for(const system of systems){
  if(!all&&!impacted.includes(system.id))continue;
  const expect=[];
  for(const {path,min,max} of system.rules??[]){
   if(min!==undefined)expect.push({path,op:'gte',value:min});
   if(max!==undefined)expect.push({path,op:'lte',value:max});
  }
  if(system.action&&expect.length){
   routes.push(routeOf({name:system.id,steps:[{kind:'action',id:system.action,mechanic:system.id,expect}]}));
  }else if(!system.tests?.length)missing.push(system.id);
 }
 const suite={...config,routes,selection:{folder,impacted,missing,unknown,all}};
 save('suite.json',suite);
 return suite;
}

export async function record(ctx,config,options){
 const game=await browserGame(ctx,config,{...options,headless:false});
 try{return saveRoute(ctx,await demonstrate(game,config))}finally{await game.close()}
}
export async function replay(ctx,config,options={}){
 const {entry,repeat=2,variation={}}=config;
 const root=posix.dirname(entry);
 const routes=config.routes.map(r=>resolve(ctx,r)).flatMap(r=>variations(r,variation));
 const mechanics=config.mechanics??[...new Set(routes.flatMap(r=>r.steps.map(s=>s.mechanic).filter(Boolean)))];
 if(config.selection?.missing?.length)throw Error('No test for '+config.selection.missing.join(', '));
 if(!routes.length||!mechanics.length)throw Error('Choose scenarios and label the mechanics on their checkpoints');
 if(!options.allowPlay)throw Error('Use --allow-play for a reviewed disposable build');
 const {build}=manifest(ctx,root);
 const game=await browserGame(ctx,config,options);
 const {folder,save}=bucket(ctx,'replays');
 let evidence;
 try{evidence=await exercise(game,{routes,repeat,kind:'browser',build,signal:options.signal})}
 finally{await game.close()}
 if(options.signal?.aborted)return {stopped:true};
 if(manifest(ctx,root).build!==build)throw Error('Build changed during replay');
 const file=save('measurements.json',{...evidence,mechanics});
 const regressions=evidence.regressions.map((r,i)=>save('regression-'+i+'.json',r));
 const tracks=evidence.traces.filter(t=>t.events.length).map((t,i)=>({scenario:t.name,attempt:t.attempt,events:t.events.map(e=>({...e,flow:'run-'+i}))}));
 const modules={reliability:{file,mechanics,build}};
 if(tracks.length){
  const trace=save('timing.json',{tracks});
  modules.trace={file:trace};
 }
 const review=await inspect(ctx.root,{name:'Replay · '+routes[0].name,modules},{render});
 const {summary}=review.results.reliability;
 return {folder,regressions,id:review.id,pass:review.gate.pass,summary};
}
