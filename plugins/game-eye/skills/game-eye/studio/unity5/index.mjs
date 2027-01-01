import {digest,readJSON,privateFile} from '../context.mjs';
import {generate} from './generate.mjs';
import {artifact,issue} from '../evidence.mjs';

function list(items,max=50000){
  if(!Array.isArray(items)||items.length>max)throw Error('Missing or oversized Unity list');
  return items;
}
function label(text){
  if(typeof text!=='string'||!text.trim()||text.length>1024||/[\x00-\x1f]/.test(text))throw Error('Invalid Unity label');
  return text;
}
function asset(text){
  if(!/^(Assets|Packages)\//.test(label(text))||/[\\:"<>|?*]/.test(text)||
    text.split('/').some(p=>!p||p.startsWith('.')||privateFile.test(p)||/[. ]$/.test(p)))
    throw Error('Expected a project asset path');
  return text;
}
function counter(value){
  if(!Number.isSafeInteger(value)||value<0)throw Error('Invalid Unity counter');
  return value;
}
function survey(ctx,file){
  const r=readJSON(ctx.resolveFile(file));
  if(r?.schema!==1||!list(r.assets).length)throw Error('Expected Game Eye Unity export schema 1 with assets');
  label(r.unity);label(r.platform);list(r.issues);list(r.omissions,1000);
  return r;
}

export function analyze(input,ctx){
  const capture=survey(ctx,input.capture);
  const summary={assets:capture.assets.length,scenes:0,prefabs:0,sourceBytes:0,skipped:capture.omissions.length};
  for(const name of ['objects','components','states','transitions','overrides'])
    if(capture[name]!=null)summary[name]=counter(capture[name]);
  summary.addressables=capture.addressables===true;
  const findings=[],artifacts=[],verified=[],seen=new Set();
  const graph={assets:[],scenes:[],affected:[]},dependents=new Map(),paths=new Set();
  const add=(code,title,detail,severity='warning',source,object,field)=>{
    const id=code+'.'+digest(JSON.stringify([source,object,field,title])).slice(0,16);
    if(seen.has(id))return;
    seen.add(id);
    findings.push({...issue(id,title,detail,severity),source,object,field});
  };
  for(const reason of capture.omissions)add('unverified.export',label(reason),'Supply the missing capture or narrow the scan.');
  let edges=0;
  for(const row of capture.assets){
    const path=asset(row.path);
    if(paths.has(path))throw Error('Duplicate asset in Unity export');
    paths.add(path);
    const refs=list(row.refs).map(asset);
    if((edges+=refs.length)>500000)throw Error('Inspect a smaller Unity project');
    graph.assets.push({path,refs,bytes:counter(row.bytes)});
    summary.sourceBytes+=row.bytes;
    if(path.endsWith('.unity'))summary.scenes++;
    if(path.endsWith('.prefab'))summary.prefabs++;
    for(const ref of refs){
      if(!dependents.has(ref))dependents.set(ref,new Set());
      dependents.get(ref).add(path);
      if(path.endsWith('.unity')&&ref.endsWith('.unity'))graph.scenes.push({from:path,to:ref});
    }
  }
  for(const row of capture.issues){
    const code=label(row.code);
    if(!/^[A-Za-z]\w{0,48}$/.test(code))throw Error('Invalid Unity issue code');
    const where=[row.object,row.field].filter(Boolean).map(label);
    add(code,label(row.description),where.join(' · ')||asset(row.path),row.warning===true?'warning':'error',
      asset(row.path),row.object||undefined,row.field||undefined);
  }
  const {budgets={}}=input;
  for(const [key,value] of Object.entries(budgets)){
    if(!['playerBytes','variants','growthBytes','bundleBytes'].includes(key))throw Error('Unknown Unity budget');
    counter(value);
  }
  const missing=(code,message)=>add('unverified.'+code,message,'Repeat the scan with the required data.');
  const build=capture.build;
  if(build?.result){
    if(build.result!=='Succeeded')add('build','Unity build did not succeed',label(build.result),'error');
    if(build.result==='Succeeded'&&build.platform===capture.platform){
      summary.playerBytes=counter(build.bytes);
      if(summary.playerBytes>budgets.playerBytes)add('build','Player size exceeds budget',summary.playerBytes+' bytes','error');
    }
  }
  if(budgets.playerBytes!=null&&summary.playerBytes===undefined)missing('build','No successful matching player build');
  const shaders=list(capture.shaders??[]);
  for(const shader of shaders){
    asset(shader.path);
    if(counter(shader.variants)>budgets.variants)add('variants','Shader collection exceeds budget',
      shader.variants+' variants','error',asset(shader.path));
  }
  summary.collections=shaders.length;
  if(shaders.length)summary.variants=shaders.reduce((s,r)=>s+r.variants,0);
  if(budgets.variants!=null&&!shaders.length)missing('variants','No shader collection measured');
  function memory(r){
    if(!r.memory?.workload)return null;
    const {allocated,reserved,managed,workload,mode}=r.memory;
    return {allocated:counter(allocated),reserved:counter(reserved),managed:counter(managed),
      workload:label(workload),mode:label(mode)};
  }
  const after=memory(capture);
  if(after)summary.allocatedBytes=after.allocated;
  if(input.before||budgets.growthBytes!=null){
    const prior=input.before&&survey(ctx,input.before),before=prior&&memory(prior);
    const distinct=prior&&(capture.sample||prior.sample?
      label(capture.sample)!==label(prior.sample):JSON.stringify(prior)!==JSON.stringify(capture));
    if(distinct&&before&&after&&prior.unity===capture.unity&&prior.platform===capture.platform&&
        before.workload===after.workload&&before.mode===after.mode&&ctx.resolveFile(input.before)!==ctx.resolveFile(input.capture)){
      summary.growthBytes=after.allocated-before.allocated;
      summary.reservedDelta=after.reserved-before.reserved;
      summary.managedDelta=after.managed-before.managed;
      if(summary.growthBytes>budgets.growthBytes)add('memory','Allocated memory growth exceeds budget',
        summary.growthBytes+' bytes between comparable snapshots. Check retained objects.','error');
    }else missing('memory','Memory captures absent or mismatched');
  }
  if(input.requireAddressables&&capture.addressables!==true)missing('address','Addressables settings unavailable');
  const addresses=new Map();
  for(const entry of list(capture.entries??[])){
    const name=label(entry.address),path=asset(entry.path);
    if(addresses.has(name))add('address','Duplicate Addressables key',name+' already used by '+addresses.get(name),'error',path,name);
    addresses.set(name,path);
  }
  summary.addresses=addresses.size;
  const bundles=list(capture.bundles??[],5000),byName=new Map();
  for(const b of bundles){
    if(byName.has(label(b.name)))throw Error('Duplicate bundle name');
    byName.set(b.name,b);
    if(b.bytes!==-1&&counter(b.bytes)>budgets.bundleBytes)add('bundle','Bundle source exceeds budget',b.bytes+' bytes','error',undefined,b.name);
    if(b.bytes<0&&budgets.bundleBytes!=null)missing('bundle','No source size for '+b.name);
  }
  summary.bundles=bundles.length;
  if(budgets.bundleBytes!=null&&!bundles.length)missing('bundle','No named bundles');
  const degree=new Map(bundles.map(b=>[b.name,0]));
  for(const b of bundles)for(const ref of list(b.refs,5000)){
    if(!byName.has(label(ref)))add('bundleMissing','Unknown bundle dependency',b.name+' loads '+ref,'error',undefined,b.name,ref);
    else degree.set(ref,degree.get(ref)+1);
  }
  const roots=bundles.filter(b=>!degree.get(b.name));
  for(const b of roots)for(const ref of b.refs){
    if(!degree.has(ref))continue;
    const pending=degree.get(ref)-1;
    degree.set(ref,pending);
    if(pending===0)roots.push(byName.get(ref));
  }
  if(roots.length!==bundles.length)add('bundleCycle','Bundle cycle detected','Inspect cycle and downstream bundles: '+
    bundles.filter(b=>degree.get(b.name)).slice(0,20).map(b=>b.name).join(', '),'error');
  function pair({a,b}){
    if(counter(a)>31||counter(b)>31)throw Error('Expected layer indices 0–31');
    return Math.min(a,b)+'-'+Math.max(a,b);
  }
  const matrix=new Map();
  for(const row of list(capture.layers??[],528)){
    const key=pair(row);
    if(matrix.has(key))throw Error('Duplicate collision pair');
    matrix.set(key,row);
  }
  summary.collisionPairs=matrix.size;
  for(const rule of list(input.collisions??[],1056)){
    if(!['2D','3D'].includes(rule.dimension)||typeof rule.collide!=='boolean')throw Error('Invalid collision rule');
    const key=pair(rule),name=rule.dimension+' layers '+key;
    const actual=matrix.get(key)?.['allow'+rule.dimension];
    if(typeof actual!=='boolean')missing('collision',name+' were not measured');
    else if(actual!==rule.collide)add('collision',name+' collision mismatch',rule.collide?'Expected interaction':'Expected isolation','error');
  }
  if(input.generateTests===true)summary.generatedTests=generate(ctx,paths,input.collisions??[],artifacts);
  const impacted=new Set(findings.map(f=>f.source).filter(Boolean));
  for(const path of impacted)for(const dep of dependents.get(path)??[])impacted.add(dep);
  graph.affected=[...impacted].filter(path=>path.endsWith('.unity'));
  summary.affectedScenes=graph.affected.length;
  artifacts.push(artifact(ctx,'unity-graph.json','Unity dependencies',graph));
  return {summary,findings,artifacts,verified,graph,limitations:[
    'Direct asset dependencies do not capture runtime string loads. Source bytes exclude imports and compression.',
    'Memory snapshots are Editor counters. Shader totals cover collections. Player size comes from the last matching build report.'
  ]};
}
