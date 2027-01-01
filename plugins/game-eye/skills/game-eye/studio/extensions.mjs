import {series,issue} from './evidence.mjs';
import {identifier,ruleOf,testState} from './play/contract.mjs';
import {readJSON,redact} from './context.mjs';

function only(object,keys){
  if(!object||typeof object!=='object'||Object.keys(object).some(k=>!keys.includes(k)))throw Error('Unsupported inspection pack field');
}
export function definePack(pack){
  only(pack,['version','name','engines','checks']);
  if(pack.version!==1||!identifier(pack.name)||!Array.isArray(pack.checks)||!pack.checks.length||pack.checks.length>100)
    throw Error('Use a version 1 pack with a name and 1–100 checks');
  for(const [key,versions] of Object.entries(pack.engines??{}))
    if(!identifier(key)||!Array.isArray(versions)||versions.some(v=>typeof v!=='string'||!/^\d+(?:\.\d+){0,3}$/.test(v)))
      throw Error('Expected engine names with numeric version prefixes');
  const checked=new Set();
  for(const rule of pack.checks){
    only(rule,['id','title','path','op','value','when','severity','mode']);
    if(rule.when!==undefined)only(rule.when,['path','op','value']);
    ruleOf(rule);
    if(checked.has(rule.id)||typeof rule.title!=='string'||!rule.title||!['all','any'].includes(rule.mode??'all')||
       !['error','warning','info'].includes(rule.severity??'error'))throw Error('Invalid extension rule');
    checked.add(rule.id);
  }
  return structuredClone(pack);
}

export function analyze({packs,engine,version,observations},ctx){
  if(!Array.isArray(packs)||packs.length<1||packs.length>32||!identifier(engine)||typeof version!=='string'||!version)
    throw Error('Choose 1–32 packs, engine and version');
  const frames=series(ctx,observations);
  const findings=[],verified=[],results=[],names=new Set();
  let unsupported=0,work=0;
  for(const file of packs){
    const pack=definePack(typeof file==='string'?readJSON(ctx.resolveFile(file)):file);
    if(names.has(pack.name))throw Error('Duplicate extension pack');
    names.add(pack.name);
    const versions=pack.engines&&Object.hasOwn(pack.engines,engine)&&pack.engines[engine];
    if(pack.engines&&(!versions||!versions.some(v=>version===v||version.startsWith(v+'.')))){
      unsupported++;
      findings.push(issue('unverified.compatibility.'+pack.name,'Unsupported engine version',pack.name+' does not declare compatibility with '+engine+' '+version));
      continue;
    }
    for(const spec of pack.checks){
      if((work+=frames.length)>2000000)throw Error('Reduce sample or rule count');
      const id=pack.name+'.'+spec.id;
      const rule=ruleOf(spec);
      let passed=0,failed=0,missing=0,first;
      for(const [i,f] of frames.entries()){
        const applicable=rule.when?testState(f.state,rule.when):true;
        if(applicable===false)continue;
        const ok=applicable===null?null:testState(f.state,rule);
        if(ok===true)passed++;
        else if(ok===false){failed++;first??=i}
        else missing++;
      }
      const any=spec.mode==='any';
      const status=(any?passed:failed)?(any?'passed':'failed'):
        missing||!passed&&!failed?'untested':any?'failed':'passed';
      results.push({id,status,passed,failed,missing,first});
      if(status==='passed')verified.push(id,'unverified.'+id);
      else findings.push(issue(status==='untested'?'unverified.'+id:id,spec.title,
        status==='untested'?'Required values were unavailable.':failed+' failed observations. First sample '+first+'.',
        status==='untested'?'warning':spec.severity??'error'));
    }
  }
  return {summary:{packs:packs.length,checks:results.length,unsupported,observations:frames.length},results,findings,verified};
}

// Direct integration for trusted JavaScript tools. No module is loaded from a plan.
export async function inspectWith(adapter,pack){
  const {engine,version,observations}=await adapter.capture();
  return redact(analyze({engine,version,observations,packs:[definePack(pack)]}));
}
