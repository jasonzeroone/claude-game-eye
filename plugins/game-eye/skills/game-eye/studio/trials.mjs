import {mkdtempSync,statSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {workspaceContext,digest} from './context.mjs';
import {inspect} from './inspect.mjs';
import {preview} from './repair.mjs';
import {render} from './dashboard.mjs';

export async function trial({files,plan,candidates},ctx,allowPlay=false) {
  if(!Array.isArray(candidates)||!candidates.length||candidates.length>8||!Array.isArray(files)||
    !files.length||files.length>500||!Object.keys(plan.modules).every(n=>['assets','play','project'].includes(n)))
    throw Error('Select 1–8 edits, up to 500 files and fresh play, project or asset checks');
  if(plan.modules.play&&!allowPlay)throw Error('Review the disposable browser project and use --allow-play');
  const sources=new Map();
  let size=0;
  for(const name of files){
    if(typeof name!=='string'||name.includes('\\')||name.split('/').some(p=>p.startsWith('.')||p==='node_modules')||
       !/\.(?:cpp|cs|c|h|hpp|js|mjs|css|html|gd|gml|json|png|webp|wasm|ts|tsx|jsx|lua|luau|glb|gltf)$/i.test(name))
      throw Error('Use only explicitly named development files');
    const file=ctx.resolveFile(name);
    if((size+=statSync(file).size)>64000000)throw Error('Trial fixture exceeds 64 MB');
    sources.set(name,readFileSync(file));
  }
  const dir=mkdtempSync(join(ctx.directory('.eye/trials',true),'trial-'));
  const ranked=[];
  for(const [i,patch] of candidates.entries()){
    if(!sources.has(patch.file))throw Error('Include the editable file in the trial');
    const root=mkdtempSync(join(dir,'candidate-'));
    for(const [name,buffer] of sources){
      const path=join(root,name);
      mkdirSync(dirname(path),{recursive:true});
      writeFileSync(path,buffer,{flag:'wx',mode:0o600});
    }
    const scratch=workspaceContext(root);
    const run=()=>inspect(root,plan,{render,allowPlay});
    const before=await run();
    if(Object.values(before.results).some(m=>m.error))throw Error('Incomplete baseline in trial '+(i+1));
    const {find,replace,next}=preview(patch,scratch);
    const value=sources.get(patch.file).toString('utf8').replace(find,()=>replace);
    if(digest(value)!==next)throw Error('Candidate changed during trial');
    // The only write here is to the newly created, private fixture copy.
    writeFileSync(scratch.resolveFile(patch.file),value);
    const after=await run();
    const cleared=after.findings.filter(f=>f.status==='resolved').length;
    const introduced=after.findings.filter(f=>f.status==='new').length;
    const pass=after.gate.pass&&!after.findings.some(f=>f.status==='unverified')&&after.results.play?.summary.exhaustive!==false;
    ranked.push({candidate:i+1,folder:basename(root),before:before.id,after:after.id,pass,cleared,introduced,
      errors:after.gate.errors,warnings:after.gate.warnings,elapsedMs:after.elapsedMs,digest:next});
  }
  ranked.sort((a,b)=>Number(b.pass)-Number(a.pass)||a.errors-b.errors||a.introduced-b.introduced||
    b.cleared-a.cleared||a.warnings-b.warnings||a.elapsedMs-b.elapsedMs);
  const result={trial:basename(dir),ranked,limitation:'Elapsed time includes inspection overhead. Verify performance on matched hardware. Original files are unchanged.'};
  writeFileSync(join(dir,'results.json'),JSON.stringify(result,null,2),{flag:'wx'});
  return result;
}
