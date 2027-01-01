import {openSync,readSync,closeSync,readdirSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {digest,readJSON,privateFile} from './context.mjs';
import {analyze as scan} from './assets.mjs';
import {issue,artifact} from './evidence.mjs';

export function manifest(ctx,folder){
  const entries=[],buffer=Buffer.allocUnsafe(1024*1024);
  let bytes=0;
  function visit(relative,dir){
    for(const item of readdirSync(dir,{withFileTypes:true})){
      if(item.isSymbolicLink()||item.name.startsWith('.')||privateFile.test(item.name)||/^(?:node_modules|saved|saves)$/i.test(item.name))
        throw Error('Package contains a hidden, private, linked or development directory');
      const file=join(dir,item.name),path=relative+item.name;
      if(item.isDirectory()){visit(path+'/',file);continue}
      if(!item.isFile()||entries.length>=50000||(bytes+=statSync(file).size)>2e9)throw Error('Unsupported package');
      const fd=openSync(file,'r'),hash=createHash('sha256');
      try{
        let n;
        while((n=readSync(fd,buffer,0,buffer.length,null))>0)hash.update(buffer.subarray(0,n));
      }finally{closeSync(fd)}
      entries.push([path,hash.digest('hex')]);
    }
  }
  if(folder==='.'||!folder)throw Error('Choose a dedicated build subdirectory');
  visit('',ctx.directory(folder));
  if(!entries.length)throw Error('Empty package');
  entries.sort(([a],[b])=>a<b?-1:a>b?1:0);
  return {entries,bytes,build:digest(JSON.stringify(entries))};
}

const kinds=['install','update','offline','save','uninstall','nativeInstaller'];
export function analyze({folder,required=[],receipt,checks=['install','update','offline','save','uninstall'],unsupported=[]},ctx){
  const {entries,bytes,build}=manifest(ctx,folder);
  if(!Array.isArray(required)||!Array.isArray(checks)||!checks.length||!Array.isArray(unsupported)||
    [...checks,...unsupported].some(n=>!kinds.includes(n)))throw Error('Invalid release checks');
  const report=scan({folder,release:true},ctx);
  const names=new Set(entries.map(([p])=>p));
  const missing=required.filter(path=>!names.has(path));
  const result=receipt?readJSON(ctx.resolveFile(receipt)):null;
  const status={files:missing.length?'failed':'passed',
    package:report.findings.some(f=>f.severity==='error'||f.id.startsWith('missing:'))?'failed':report.summary.skipped?'untested':'passed'};
  for(const key of new Set([...checks,...unsupported])){
    const value=result?.build===build?result.checks?.[key]:null;
    status[key]=unsupported.includes(key)?'unsupported':value===true?'passed':value===false?'failed':'untested';
  }
  const findings=report.findings.slice(),verified=[];
  const summary={files:entries.length,bytes,build,passed:0,failed:0,untested:0,unsupported:0};
  for(const [name,state] of Object.entries(status)){
    summary[state]++;
    if(state==='passed')verified.push(name);
    else findings.push(issue(name,'Release check '+state,name==='files'?missing.join(', '):name+' · '+state+
      (result&&result.build!==build?' (build changed)':''),'error'));
  }
  const artifacts=[artifact(ctx,'readiness.json','Release checklist',{summary,status,missing})];
  return {summary,status,findings,artifacts,verified,limitations:[...report.limitations,
    'Receipts must match the complete current package digest. They are local observations, not signed certification. Unsupported required checks block release.']};
}
