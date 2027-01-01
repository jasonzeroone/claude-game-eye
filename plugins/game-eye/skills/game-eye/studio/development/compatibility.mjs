import {isDeepStrictEqual} from 'node:util';
import {readJSON,redact,digest} from '../context.mjs';
import {issue,artifact} from '../evidence.mjs';
import {identifier} from '../play/contract.mjs';

function safe(data){
 if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Use an object for saved fields');
 const text=JSON.stringify(data);
 if(text.length>1e6||JSON.stringify(redact(data))!==text||/"(?:__proto__|constructor|prototype|wallet|address|playerId|account|email|userId|profile)"\s*:/i.test(text))
   throw Error('Use small synthetic, anonymous fixtures');
 return data;
}
function transition(data,release,reverse){
 const output=structuredClone(data);
 const fields=Object.entries(release.rename??{}).map(pair=>reverse?pair.reverse():pair);
 if(reverse)for(const k of Object.keys(release.defaults??{}))delete output[k];
 for(const [from,to] of fields){
   if(!identifier(from)||!identifier(to)||!Object.hasOwn(output,from)||Object.hasOwn(output,to))throw Error('Invalid or destructive migration');
   output[to]=output[from];delete output[from];
 }
 if(!reverse)for(const [k,v] of Object.entries(safe(release.defaults??{}))){
   if(!identifier(k)||Object.hasOwn(output,k))throw Error('Default would overwrite a field');
   output[k]=v;
 }
 return safe(output);
}

// Simulate the atomic commit protocol in an isolated key/value store.
function reference({kind,saved,release,from,to}){
 const prior=JSON.stringify({version:from,data:saved});
 const next=kind==='rollback'?transition(saved,release,true):transition(saved,release,false);
 const store=new Map([['active',prior]]);
 const staged=JSON.stringify({version:to,data:next});
 store.set('pending',kind==='truncated-write'?staged.slice(0,-1):staged);
 if(kind==='update-interrupt'||kind==='truncated-write'){
  store.delete('pending');
 }else{
  store.set('active',store.get('pending'));store.delete('pending');
 }
 if(kind==='cloud-conflict'){
  const commit=(etag,body)=>{
   if(etag!==digest(store.get('active')))return false;
   store.set('active',body);return true;
  };
  const accepted=commit(digest(prior),prior);
  return {...JSON.parse(store.get('active')),staleWriteRejected:!accepted};
 }
 const restarted=new Map(store);
 return JSON.parse(restarted.get('active'));
}

export async function exerciseSaves(config,ctx,adapter){
 const {fixtures,releases,protected:keys,observed}=config;
 if(!Array.isArray(fixtures)||!fixtures.length||fixtures.length>100||!Array.isArray(releases)||releases.length<2||releases.length>50||
   !Array.isArray(keys)||!keys.length||!keys.every(identifier)||releases.some((r,i)=>!Number.isInteger(r.version)||r.version<0||i&&r.version<=releases[i-1].version))
  throw Error('Expected synthetic saves, protected fields and ordered releases');
 const imported=observed===undefined?null:readJSON(ctx.resolveFile(observed));
 if(observed!==undefined&&(!imported||typeof imported!=='object'||Array.isArray(imported)))throw Error('Expected observed save checks by case ID');
 const findings=[],cases=[],summary={fixtures:fixtures.length,migrations:0,backwards:0,checks:0,staleWritesRejected:0};
 const kind=adapter?'adapter':imported?'imported save checks':'simulation';
 const run=async(spec,expected,version)=>{
  const id=spec.id+'-'+spec.from+'-'+spec.to+'-'+spec.kind;
  const fingerprint=digest(JSON.stringify(spec));
  cases.push({id,kind:spec.kind,from:spec.from,to:spec.to,fingerprint,fixture:spec.id});
  summary.checks++;
  const record=imported?.[id];
  const result=adapter?await adapter.run(structuredClone({...spec,fingerprint})):imported?
    record?.fingerprint===fingerprint?record.result:null:reference(spec);
  if(!result){findings.push(issue('unverified.'+id,'Missing save evidence','Repeat '+id,'error'));return}
  if(result.version!==version)findings.push(issue('version.'+id,'Wrong save version',id,'error'));
  if(spec.kind==='cloud-conflict'){
   if(result.staleWriteRejected===true)summary.staleWritesRejected++;
   else findings.push(issue('conflict.'+id,'Stale write accepted',id,'error'));
  }
  const lost=Object.keys(expected).filter(k=>!Object.hasOwn(result.data??{},k)||!isDeepStrictEqual(result.data[k],expected[k]));
  if(lost.length)findings.push(issue('lost.'+id,'Saved data changed',id+' · '+lost.join(', '),'error'));
 };
 const covered=new Set();
 let bytes=0;
 for(const [i,file] of fixtures.entries()){
  const save=typeof file==='string'?readJSON(ctx.resolveFile(file)):file;
  const start=releases.findIndex(r=>r.version===save.version);
  if(save.synthetic!==true||start<0||start===releases.length-1)throw Error('Supply a synthetic older release save');
  let data=safe(save.data);
  if(keys.some(k=>!Object.hasOwn(data,k)))throw Error('Missing protected field');
  for(let j=start+1;j<releases.length;j++){
   const release=releases[j],from=releases[j-1].version,to=release.version;
   const spec={id:'fixture'+i,saved:data,from,to,release};
   if((bytes+=JSON.stringify(spec).length)>32e6)throw Error('Split save test matrix');
   const next=transition(data,release,false);
   covered.add(from);
   for(const kind of ['update-interrupt','truncated-write'])await run({...spec,kind},data,from);
   for(const kind of ['upgrade','restart','cloud-conflict'])await run({...spec,kind},next,to);
   summary.migrations++;
   if(release.rollback!==false){
    await run({...spec,from:to,to:from,saved:next,kind:'rollback'},data,from);
    summary.backwards++;
   }else findings.push(issue('unverified.rollback.'+i+'.'+to,'Rollback unsupported','No downgrade test for '+to));
   data=next;
  }
 }
 for(const {version} of releases.slice(0,-1))if(!covered.has(version))
  findings.push(issue('unverified.version.'+version,'Missing source fixture','Version '+version));
 return {kind,summary,findings,cases,artifacts:ctx.out?[artifact(ctx,'cases.json','Migration test matrix',{cases})]:[],
   limitations:['Reference checks exercise a simulated local store. Run the adapter or import matching results to verify your game serializer. No player save directory is opened.']};
}
export const analyze=(input,ctx)=>exerciseSaves(input,ctx);
