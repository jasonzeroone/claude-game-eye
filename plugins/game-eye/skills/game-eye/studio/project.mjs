import {analyze as assets} from './assets.mjs';
import {artifact,issue,textFile} from './evidence.mjs';
import {posix} from 'node:path';
import {readFileSync} from 'node:fs';
import {digest} from './context.mjs';

export function analyze({folder='.',changed=[],links={},standards={}},ctx,includeGraph=false){
  const {required=[],maxLines=800,blockedDependencies=[],references=[]}=standards;
  if(![changed,required,references,blockedDependencies].every(Array.isArray)||!Number.isInteger(maxLines)||maxLines<1)
    throw Error('Invalid project standards');
  const {graph,limitations,summary}=assets({folder,links},ctx);
  const files=new Map(graph.map(r=>[r.path,r]));
  const code=graph.filter(r=>/\.(?:cs|cpp|hpp|h|ts|tsx|jsx|mjs|js|gd|lua|gml|luau)$/i.test(r.path));
  const findings=[],symbols=new Map(),verified=[],edges=new Map(),tags=new Map();
  const file=p=>posix.join(folder,p);
  const check=(fails,id,title,detail,path,line,severity='warning')=>{
    if(fails)findings.push({...issue(id,title,detail,severity),source:path&&file(path),line});
    else verified.push(id);
  };
  let bytes=0;
  for(const row of code){
    if((bytes+=row.bytes)>64000000||row.bytes>2e6||code.length>5000)throw Error('Choose a smaller source directory');
    const text=textFile(ctx,file(row.path));
    for(const [,name] of text.matchAll(/\b(?:class|interface|struct|enum|class_name)\s+([A-Za-z_]\w*)/g))
      symbols.set(name,symbols.has(name)?null:row.path);
    const lines=text.split(/\r?\n/);
    check(lines.length>maxLines,'size.'+row.path,'Source exceeds project standard',lines.length+' lines, limit '+maxLines,row.path);
    const gap=lines.findIndex(l=>/\b(TODO|FIXME|NotImplementedException|IMPLEMENT_ME)\b/i.test(l));
    check(gap>=0,'unfinished.'+row.path,'Unfinished implementation','Review the development marker at this line.',row.path,gap+1);
    const hints=new Set();
    for(const m of text.matchAll(/\b(?:Health|Inventory|Resource|Combat|Quest|Dialogue|Movement|Weapon|Ability|Craft|Spawn|Score|Save|Tutorial|Camera|Network)\w*/gi))
      hints.add(m[0].slice(0,40));
    if(hints.size)tags.set(row.path,[...hints].slice(0,20));
  }
  let edgeCount=0;
  for(const row of graph){
    const refs=new Set(row.refs);
    if(/\.(?:cs|cpp|hpp|h|ts|tsx|jsx|mjs|js|gd|lua|gml|luau)$/i.test(row.path)){
      const text=textFile(ctx,file(row.path));
      for(const [word] of text.matchAll(/\b[A-Za-z_]\w*/g)){
        const other=symbols.get(word);
        if(other&&other!==row.path)refs.add(other);
      }
      for(const [,target] of text.matchAll(/(?:from\s*|import\s*|require\(\s*|#include\s*)["'](\.[^"'\r\n]{1,250})["']/g)){
        const ref=posix.join(posix.dirname(row.path),target);
        const dest=['','.js','.ts','.tsx','.mjs','/index.js'].map(e=>ref+e).find(k=>files.has(k));
        if(dest)refs.add(dest);
      }
    }
    for(const dep of refs){
      if(++edgeCount>150000)throw Error('Graph too dense. Inspect a feature folder.');
      if(!edges.has(dep))edges.set(dep,new Set());
      edges.get(dep).add(row.path);
    }
  }
  for(const path of required)check(!files.has(path),'required.'+path,'Missing project requirement','Expected '+path,path,undefined,'error');
  for(const {from,to} of blockedDependencies)
    check(edges.get(to)?.has(from),'coupling.'+from+'.'+to,'Forbidden dependency',from+' references '+to,from,undefined,'error');
  for(const {path,sha256} of references){
    if(!/^[a-f0-9]{64}$/.test(sha256))throw Error('Expected a baseline SHA-256');
    const exists=files.get(path);
    check(!exists||exists.bytes>64000000||digest(readFileSync(ctx.resolveFile(file(path))))!==sha256,
      'reference.'+path,'Approved reference changed','Confirm the updated reference with the art owner.',path);
  }
  const affected=new Set(changed);
  for(const item of affected)for(const dependent of edges.get(item)??[])affected.add(dependent);
  const recurring=findings.filter(f=>ctx.baseline?.findings?.some(p=>p.id===f.id)).map(f=>f.id);
  const relationships=[...edges].map(([target,sources])=>({target,sources:[...sources]}));
  const risk=[...affected].sort((a,b)=>(edges.get(b)?.size??0)-(edges.get(a)?.size??0)).map(source=>({
    source,dependents:edges.get(source)?.size??0,areas:tags.get(source)??[]}));
  const artifacts=[artifact(ctx,'dependencies.json','Dependency graph',{relationships,risk,standards})];
  return {...(includeGraph&&{graph,relationships}),summary:{files:graph.length,sourceFiles:code.length,skipped:summary.skipped,dependencies:edgeCount,affected:affected.size,
    recurring:recurring.length},affected:[...affected],risk,mechanics:Object.fromEntries(tags),standards,recurring,findings,verified,artifacts,
    limitations:[...limitations,'Symbol matches are candidate relationships. Confirm affected paths with the engine and targeted tests.']};
}
