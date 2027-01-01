import {posix} from 'node:path';
import {analyze as scan} from '../project.mjs';
import {readJSON} from '../context.mjs';
import {artifact,issue} from '../evidence.mjs';
import {identifier} from '../play/contract.mjs';
import {directory} from './report.mjs';

const list=(a,valid=identifier)=>{
 if(!Array.isArray(a)||a.length>5000||a.some(x=>!valid(x)))throw Error('Invalid list of mechanic identifiers');
 return a;
};
const add=(map,key,value)=>{if(!map.has(key))map.set(key,new Set());map.get(key).add(value)};
export function analyze(input,ctx){
 const {folder='.',systems=[],changed=[],always=[],resources=[]}=input;
 list(changed,p=>typeof p==='string'&&p.length>0&&p.length<=512);
 list(systems,s=>identifier(s?.id));
 const {graph,relationships,affected,mechanics,findings,summary,artifacts,limitations}=scan(input,ctx,true);
 const names=new Set(graph.map(f=>f.path));
 const all=[...systems];
 for(const file of names)if(file.endsWith('.ge.json')){
  const manifest=readJSON(ctx.resolveFile(posix.join(folder,file)));
  all.push(...list(manifest.systems,s=>identifier(s?.id)));
 }
 if(all.length>3000)throw Error('Split the system map');
 const known=new Set(all.map(s=>s.id));
 if(known.size!==all.length)throw Error('Duplicate system ID');
 const supplies=new Map(),uses=new Map(),neighbours=new Set(),changedFiles=new Set(affected);
 const impacted=new Set(),selected=new Set(list(always)),owners=new Map();
 const edges=[];
 function link(a,b,kind){
  if(edges.length>=150000)throw Error('Split the mechanic graph');
  edges.push({from:a,to:b,kind});add(uses,b,a);neighbours.add(a);neighbours.add(b);
 }
 for(const s of all){
  if(!identifier(s.id))throw Error('Invalid system');
  for(const file of list(s.files??[],p=>typeof p==='string'&&p.length<=512)){
   if(!names.has(file))findings.push(issue('missing.'+s.id+'.'+file,'Missing implementation',s.id+' expects '+file,'error'));
   if(changedFiles.has(file))impacted.add(s.id);
   add(owners,file,s.id);
  }
  for(const resource of list(s.provides??[]))add(supplies,resource,s.id);
  for(const r of list(s.recipes??[],r=>identifier(r?.item)&&r.cost&&typeof r.cost==='object'&&!Array.isArray(r.cost))){
    add(supplies,r.item,s.id);
    if(Object.entries(r.cost).some(([k,n])=>!identifier(k)||!Number.isFinite(n)||n<=0))throw Error('Invalid recipe');
  }
  if(s.implemented===false)findings.push(issue('unfinished.'+s.id,'Unfinished mechanic',s.id));
 }
 for(const {target,sources} of relationships)for(const source of sources)
  for(const a of owners.get(source)??[])for(const b of owners.get(target)??[])if(a!==b)link(a,b,'source');
 const available=new Set(list(resources));
 for(const s of all){
  for(const n of list(s.needs??[])){
    if(!known.has(n))findings.push(issue('missing.'+s.id+'.'+n,'Missing prerequisite',s.id+' needs '+n,'error'));
    else link(s.id,n,'requires');
  }
  for(const resource of new Set((s.recipes??[]).flatMap(r=>Object.keys(r.cost)))){
    const options=supplies.get(resource);
    if(!options&&!available.has(resource))findings.push(issue('unavailable.'+s.id+'.'+resource,'Recipe has no source',s.id+' requires '+resource,'error'));
    for(const n of options??[])if(s.id!==n)link(s.id,n,resource);
  }
 }
 const bounds=new Map(),unlocked=new Set(),recipes=[];
 for(const s of all){
   for(const rule of list(s.rules??[],r=>identifier(r?.path))){
    const {path,min=-Infinity,max=Infinity}=rule;
    if(rule.min!==undefined&&!Number.isFinite(min)||rule.max!==undefined&&!Number.isFinite(max)||rule.min===undefined&&rule.max===undefined)
      throw Error('Supply finite rule bounds');
    const b=bounds.get(path)??{min:-Infinity,max:Infinity,sources:[]};
    b.min=Math.max(min,b.min);b.max=Math.min(max,b.max);b.sources.push(s.id);bounds.set(path,b);
   }
   for(const r of s.recipes??[])recipes.push({item:r.item,system:s.id,inputs:Object.keys(r.cost)});
 }
 for(const [key,b] of bounds)if(b.min>b.max)
   findings.push(issue('conflict.'+key,'Contradictory global rules',key+' in '+b.sources.join(', ')+': '+b.min+' exceeds '+b.max,'error'));
 let advance=true,work=0;
 while(advance){
  advance=false;
  if((work+=all.length+recipes.length)>5000000)throw Error('Split long mechanic chains');
  for(const s of all)if(s.implemented!==false&&!unlocked.has(s.id)&&(s.needs??[]).every(x=>unlocked.has(x))){
    unlocked.add(s.id);advance=true;
    for(const r of s.provides??[])available.add(r);
  }
  for(const r of recipes)if(!available.has(r.item)&&unlocked.has(r.system)&&r.inputs.every(x=>available.has(x))){
    available.add(r.item);advance=true;
  }
 }
 for(const s of all)if(!unlocked.has(s.id)&&s.implemented!==false)findings.push(issue('locked.'+s.id,'Progression blocked',s.id+' has unmet prerequisites.','error'));
 for(const r of recipes)if(r.inputs.some(x=>!available.has(x)))
    findings.push(issue('locked.'+r.system+'.'+r.item,'Unreachable recipe',r.inputs.filter(x=>!available.has(x)).join(', ')+' unavailable for '+r.item,'error'));
 limitations.push('Rules describe global constraints. Resource reachability assumes repeatable supplies, without modeling quantities.');
 for(const id of impacted)for(const user of uses.get(id)??[])impacted.add(user);
 for(const s of all){
   if(!neighbours.has(s.id)&&all.length>1)findings.push(issue('disconnected.'+s.id,'Disconnected mechanic',s.id));
   for(const id of list(s.tests??[]))if(!changed.length||impacted.has(s.id))selected.add(id);
 }
 const unknown=changed.filter(p=>!names.has(p)||!owners.has(p));
 if(unknown.length)for(const s of all)for(const id of s.tests??[])selected.add(id);
 if(!all.length)findings.push(issue('unverified.systems','No declared mechanics','File graph only. Add a .ge.json system manifest.'));
 const files=graph.map(f=>({path:f.path,bytes:f.bytes,owners:[...(owners.get(f.path)??[])],tags:mechanics[f.path]??[]}));
 const data={systems:all,edges,files,relationships,impacted:[...impacted],selected:[...selected],unknown};
 artifacts.push(artifact(ctx,'knowledge.json','Project knowledge',data));
 const index=all.map(s=>[s.id,(s.files??[]).join(' · '),'Needs '+edges.filter(e=>e.from===s.id).map(e=>e.to+' ('+e.kind+')').join(', ')+' · Tests '+(s.tests??[]).join(', ')]);
 for(const f of files)index.push([f.path,f.tags.join(' · '),f.owners.join(', ')]);
 artifacts.push(directory(ctx,'search.html','Project knowledge',index));
 return {summary:{...summary,systems:all.length,connections:edges.length,impacted:impacted.size,selected:selected.size},
   findings,artifacts,impacted:data.impacted,selected:data.selected,unknown,limitations};
}
