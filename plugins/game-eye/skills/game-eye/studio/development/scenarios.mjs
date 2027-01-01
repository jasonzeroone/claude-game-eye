import {basename,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {existsSync,writeFileSync,readdirSync,statSync} from 'node:fs';
import {readJSON,redact} from '../context.mjs';
import {detect} from '../adapters/index.mjs';
import {routeOf} from './route.mjs';

const base='.eye/scenarios/';
const valid=file=>typeof file==='string'&&/^\.eye\/scenarios\/[a-f0-9-]{36}\.json$/.test(file);
function entryOf(ctx){
 if(existsSync(join(ctx.root,'game-eye.json'))){
  const p=readJSON(ctx.resolveFile('game-eye.json'));
  const entry=p.modules?.play?.entry??p.development?.entry;
  if(typeof entry==='string'&&entry.includes('/'))return entry;
 }
 const paths=['web','dist','build','Build','public','game','demo'].map(d=>d+'/index.html');
 return paths.find(p=>existsSync(join(ctx.root,p))&&ctx.resolveFile(p))??null;
}
export function setup(ctx,confirm){
 if(confirm!==true)throw Error('Confirm creation of game-eye.json');
 const engines=detect(ctx.root),entry=entryOf(ctx);
 const folder=engines.includes('Unity')&&existsSync(join(ctx.root,'Assets'))?'Assets':'.';
 const plan={name:redact(basename(ctx.root)),modules:{knowledge:{folder}},gate:{required:['knowledge']},
  development:{engines:entry?[...new Set([...engines,'Browser'])]:engines,entry}};
 writeFileSync(join(ctx.root,'game-eye.json'),JSON.stringify(plan,null,2)+'\n',{flag:'wx',mode:0o600});
 return plan;
}
export function loadRoute(ctx,file){
 if(!valid(file))throw Error('Choose a saved scenario');
 const path=ctx.resolveFile(file),info=statSync(path);
 if(info.nlink!==1||info.size>2e6)throw Error('Invalid scenario');
 return routeOf(readJSON(path));
}
export function saveRoute(ctx,input){
 const route=routeOf(input),file=base+randomUUID()+'.json';
 const data=JSON.stringify(route);
 if(Buffer.byteLength(data)>2e6||data!==JSON.stringify(redact(route)))throw Error('Large or sensitive scenario');
 writeFileSync(join(ctx.directory('.eye/scenarios',true),basename(file)),data,{flag:'wx',mode:0o600});
 return {name:route.name,file,steps:route.steps.length};
}
export function routes(ctx){
 const routes=[];
 let skipped=0;
 if(existsSync(join(ctx.root,base))){
  const folder=ctx.directory('.eye/scenarios');
  let bytes=0;
  for(const name of readdirSync(folder)){
   const file=base+name;
   if(!valid(file))continue;
   try{
    if(routes.length>=500||(bytes+=statSync(ctx.resolveFile(file)).size)>32e6){skipped++;continue}
    const route=loadRoute(ctx,file);
    routes.push({name:route.name,file,steps:route.steps.length});
   }catch{skipped++}
  }
 }
 return {routes,entry:entryOf(ctx),skipped,canSetup:!existsSync(join(ctx.root,'game-eye.json'))};
}
