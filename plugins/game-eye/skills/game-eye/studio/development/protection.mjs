import {existsSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {preflight} from './preflight.mjs';
import {manifest} from '../readiness.mjs';
import {analyze as scan} from '../assets.mjs';
import {readJSON,digest} from '../context.mjs';
import {issue,artifact} from '../evidence.mjs';
import {identifier} from '../play/contract.mjs';

function list(a) {
 if(!Array.isArray(a)||!a.length||a.length>100||!a.every(identifier)||new Set(a).size!==a.length)
  throw Error('Expected unique named checks, reviewers or platforms');
 return a;
}
function review(ctx,{packages,revision,required,receipts={},shared=[],approvers,accept=['engine','physical']}){
 const platforms=list(Object.keys(packages));
 list(required);list(approvers);list(accept);
 if(accept.some(a=>!['engine','physical','browser'].includes(a))||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision)||
    typeof revision!=='string'||!Array.isArray(shared)||shared.some(x=>typeof x!=='string')||shared.length>5000)
    throw Error('Use a complete revision ID, permitted evidence and explicit shared files');
 const builds=[],findings=[],verified=[],content=new Map();
 let checked=0;
 const check=(ok,key,title,detail)=>ok?verified.push(key):findings.push(issue(key,title,detail,'error'));
 for(const platform of platforms){
  const folder=packages[platform];
  const {entries,build,bytes}=manifest(ctx,folder);
  const files=new Map(entries);
  let safe=true;
  try{preflight(join(ctx.directory(folder),'index.html'),{release:true})}catch{safe=false}
  check(safe,'sensitive.'+platform,'Incomplete credential scan or embedded secret',platform+' needs review before approval.');
  const report=scan({folder,release:true},ctx);
  const errors=report.findings.filter(f=>f.severity==='error'||f.id.startsWith('missing:'));
  check(!errors.length&&!report.summary.skipped,'package.'+platform,'Package needs review',platform+' · '+errors.length+' packaging errors, '+report.summary.skipped+' skipped files');
  findings.push(...errors.slice(0,100).map(e=>({...e,id:platform+'.'+e.id})));
  const receipt=receipts[platform]?readJSON(ctx.resolveFile(receipts[platform])):null;
  const ok=receipt?.build===build&&receipt.revision===revision&&receipt.platform===platform&&accept.includes(receipt.kind)&&
    required.every(key=>receipt.checks?.[key]===true)&&Object.values(receipt.checks).every(v=>v===true);
  check(ok,'receipt.'+platform,'Missing, failing or stale evidence',platform+' needs '+required.join(', ')+' on this exact build and revision.');
  if(ok)checked++;
  builds.push({platform,build,revision,bytes,files:entries.length,receipt:digest(JSON.stringify(receipt)),kind:ok?receipt.kind:'unverified'});
  for(const path of shared){
   if(!content.has(path))content.set(path,new Set());
   content.get(path).add(files.get(path));
  }
 }
 for(const [path,versions] of content)
  check(versions.size===1&&!versions.has(undefined),'drift.'+path,'Shared content mismatch',path+' differs or is missing across platforms.');
 const id=digest(JSON.stringify({builds,required,approvers,shared,accept}));
 return {id,builds,findings,verified,checked};
}

export function approve(ctx,config,person,id){
 const current=review(ctx,config);
 if(current.id!==id||current.findings.length||!config.approvers.includes(person))throw Error('Review the current passing build evidence and named approver first');
 const path=join(ctx.directory('.eye/approvals/'+id,true),person+'.json');
 writeFileSync(path,JSON.stringify({id,person,reviewed:new Date().toISOString()}),{flag:'wx',mode:0o600});
 return {id,person};
}

export function analyze(input,ctx){
 const {id,builds,findings,verified,checked}=review(ctx,input);
 const pending=input.approvers.filter(person=>{
  const name='.eye/approvals/'+id+'/'+person+'.json';
  if(!existsSync(join(ctx.root,name)))return true;
  const data=readJSON(ctx.resolveFile(name));
  return data.id!==id||data.person!==person;
 });
 if(pending.length)findings.push(issue('approval','Human review required',pending.join(', ')+' must review '+id,'error'));
 else verified.push('approval');
 return {summary:{review:id,platforms:builds.length,verified:checked,pending:pending.length},findings,verified,
   artifacts:[artifact(ctx,'review.json','Release evidence',{id,builds,pending,checks:input.required,blocked:!!findings.length})],
   limitations:['Revision and check results come from the supplied build job. Local approval files record a decision, not an authenticated signature. This module never publishes.']};
}
