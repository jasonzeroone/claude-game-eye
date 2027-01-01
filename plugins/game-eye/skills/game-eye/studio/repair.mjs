import {readFileSync,writeFileSync,renameSync,statSync,mkdtempSync} from 'node:fs';
import {join,basename} from 'node:path';
import {randomUUID} from 'node:crypto';
import {redact,digest,readJSON} from './context.mjs';

function source(ctx,name) {
  if(typeof name!=='string'||/(?:^|[\\/])\./.test(name)||!/\.(?:c|cs|cpp|h|hpp|gd|gml|lua|luau|html|css|js|mjs|jsx|ts|tsx)$/i.test(name))
    throw Error('Choose a non-hidden source file');
  const file=ctx.resolveFile(name), stat=statSync(file);
  if(stat.size>2e6||stat.nlink!==1)throw Error('Use one regular source file up to 2 MB');
  const text=readFileSync(file,'utf8');
  if(/[\u0000\ufffd]/.test(text))throw Error('Expected UTF-8 text');
  return {file,text,mode:stat.mode};
}
function candidate({file,find,replace},ctx) {
  if(typeof find!=='string'||!find||typeof replace!=='string'||replace===find||find.length+replace.length>65536 ||
    redact(find)!==find || redact(replace)!==replace || replace.includes('\0'))throw Error('Review the exact text replacement');
  const data=source(ctx,file);
  const index=data.text.indexOf(find);
  if(index<0||index!==data.text.lastIndexOf(find))throw Error('Anchor must match exactly once');
  const changed=data.text.slice(0,index)+replace+data.text.slice(index+find.length);
  const prior=digest(data.text), next=digest(changed);
  const approval=digest(JSON.stringify(['apply',ctx.root,file,prior,next]));
  const summary={file,line:data.text.slice(0,index).split('\n').length,find,replace,prior,next,approval};
  return {...data,changed,summary};
}
export const preview=(patch,ctx)=>candidate(patch,ctx).summary;

function swap(data,changed) {
  const tmp=data.file+'.game-eye-'+randomUUID();
  writeFileSync(tmp,changed,{flag:'wx',mode:data.mode});
  if(readFileSync(data.file,'utf8')!==data.text)throw Error('File changed while preparing edit');
  renameSync(tmp,data.file);
}

export function apply(patch,approval,ctx) {
  const plan=candidate(patch,ctx);
  if(plan.summary.approval!==approval)throw Error('Review preview and supply its exact approval ID');
  const dir=mkdtempSync(join(ctx.directory('.eye/repairs',true),'recovery-'));
  const {file,prior,next}=plan.summary;
  const backup=basename(dir);
  const token=digest(JSON.stringify(['restore',ctx.root,backup,file,next,prior]));
  writeFileSync(join(dir,'source.txt'),plan.text,{flag:'wx',mode:0o600});
  writeFileSync(join(dir,'manifest.json'),JSON.stringify({file,prior,next,at:new Date().toISOString()}),{flag:'wx'});
  swap(plan,plan.changed);
  return {backup,file,rollback:token};
}
export function rollback(backup,approval,ctx) {
  if(!/^recovery-[A-Za-z0-9]{6}$/.test(backup))throw Error('Invalid recovery name');
  const resolve=name=>ctx.resolveFile('.eye/repairs/'+backup+'/'+name);
  const {file,prior,next}=readJSON(resolve('manifest.json'));
  const restored=readFileSync(resolve('source.txt'),'utf8');
  const current=source(ctx,file);
  if(approval!==digest(JSON.stringify(['restore',ctx.root,backup,file,next,prior]))||
    digest(restored)!==prior||digest(current.text)!==next)throw Error('Stale source, changed recovery point or missing approval');
  swap(current,restored);
  writeFileSync(join(ctx.directory('.eye/repairs/'+backup),'restored.json'),JSON.stringify({at:new Date().toISOString()}),{flag:'wx'});
  return {file,restored:true};
}
