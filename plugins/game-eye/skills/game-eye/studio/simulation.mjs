import {random,count,bounded} from './balance.mjs';

export function network({clients=8,teamSize=2,ticks=120,latencyMs=50,jitterMs=15,loss=.03,
  disconnect,seed=1,reconcile=true,tickMs=50,capacity=128,observations=[]}) {
  count(clients,1,1024,'clients');count(teamSize,1,clients,'team size');count(ticks,1,60000,'ticks');
  count(tickMs,1,1000,'tick ms');bounded(latencyMs,0,60000,'latency');bounded(jitterMs,0,60000,'jitter');
  count(capacity,1,65536,'capacity');bounded(loss,0,1,'loss');
  if(ticks*clients>1000000) throw Error('Reduce tick or client count');
  if(disconnect) {
    count(disconnect.client,0,clients-1,'client');count(disconnect.at,0,ticks-1,'disconnect tick');
    count(disconnect.duration,1,ticks,'outage length');
  }
  const rng=random(seed),pending=new Map(),results=[],findings=[];
  const matches=Math.floor(clients/teamSize), active=matches*teamSize;
  const server=Array(active).fill(0);
  const replicas=server.map(()=>({seq:-1,x:0}));
  let sent=0,lost=0,reconnects=0,peakBacklog=0,drift=0,maxError=0,delivered=0,ignored=0;
  const backlog=[];
  function step(t,send) {
    if(send) for(let i=0;i<active;i++){
      server[i]+=i%2?-1:1;
      if(i===disconnect?.client && t>=disconnect.at){
        if(t<disconnect.at+disconnect.duration) continue;
        if(t===disconnect.at+disconnect.duration) reconnects++;
      }
      sent++;
      if(rng()<loss){lost++;continue;}
      const arrival=t+Math.max(0,Math.round((latencyMs+(rng()-.5)*2*jitterMs)/tickMs));
      if(!pending.has(arrival)) pending.set(arrival,[]);
      pending.get(arrival).push({i,x:server[i],seq:t});
    }
    const ready=pending.get(t)??[];
    for(const p of ready) backlog.push(p);
    pending.delete(t);
    const end=Math.min(backlog.length,delivered+ignored+capacity);
    while(delivered+ignored<end) {
      const p=backlog[delivered+ignored];
      if(p.seq<=replicas[p.i].seq){ ignored++;continue; }
      replicas[p.i]=p;delivered++;
    }
    peakBacklog=Math.max(peakBacklog,backlog.length-end);
    let error=0;
    for(let i=0;i<active;i++) error=Math.max(error,Math.abs(server[i]-replicas[i].x));
    if(error>0)drift++;
    maxError=Math.max(maxError,error);
    if(t%Math.ceil(ticks/120)===0 && send) results.push({tick:t,error,queue:backlog.length-end});
  }
  for(let t=0;t<ticks;t++) step(t,true);
  const different=()=>server.reduce((s,x,i)=>s+Number(x!==replicas[i].x),0);
  const stale=different();
  if(reconcile) for(let i=0;i<active;i++) replicas[i]={seq:ticks,x:server[i]};
  const divergent=different();
  if(divergent) findings.push({id:'sync',title:'Client movement diverged',severity:'error',detail:divergent+' stale clients at the last tick.'});
  if(peakBacklog) findings.push({id:'queue',title:'Server capacity exceeded',severity:'warning',detail:'Peak waiting messages '+peakBacklog});
  if(!Array.isArray(observations)||observations.some(o=>!Number.isInteger(o?.tick)||o.tick<0||
    !Object.hasOwn(o,'clientState')||!Object.hasOwn(o,'serverState')))throw Error('Missing client or server observation');
  const wrong=observations.filter(o=>!isDeepStrictEqual(o.serverState,o.clientState));
  if(wrong.length) findings.push({id:'observations',title:'Recorded client state mismatch',severity:'error',
    detail:wrong.length+' divergent observations. First tick '+wrong[0].tick+'.'});
  const teams=Array.from({length:matches},(_,match)=>{
    const members=Array.from({length:teamSize},(_,i)=>i+match*teamSize);
    return {members,cooperativeMoves:Math.min(...members.map(i=>Math.abs(replicas[i].x)))};
  });
  return {summary:{matches,waiting:clients-active,ticks,sent,lost,delivered,ignored,peakBacklog,reconnects,
    staleBeforeReconcile:stale,driftTicks:drift,maxError,divergent,observed:observations.length},teams,results,findings,
    limitations:['Offline discrete-event model. Reconciliation models a reliable final server snapshot. Capacity is messages per tick. No server load or physical network measured.']};
}

import {digest} from './context.mjs';
import {isDeepStrictEqual} from 'node:util';

function inventory(items) {
  if(!Array.isArray(items)) throw Error('Need an inventory array');
  const parsed=new Map();
  for(const item of items){
    if(typeof item.id!=='string'||!item.id || parsed.has(item.id)) throw Error('Missing or duplicate item id');
    parsed.set(item.id,count(item.count,0,1e12,'inventory count'));
  }
  return parsed;
}

export function saves({fixture,migrations=[],after}) {
  const findings=[];
  const warn=(id,title,detail)=>findings.push({id,title,detail,severity:'error'});
  count(fixture.version,0,10000,'schema version');
  const expected=inventory(fixture.inventory);
  const snapshot=JSON.stringify(fixture), checksum=digest(snapshot);
  const load=payload=>JSON.parse(digest(payload)===checksum?payload:snapshot);
  const roundTrip=isDeepStrictEqual(load(snapshot),fixture);
  const recovered=[snapshot.slice(0,Math.floor(snapshot.length/2)),snapshot.slice(0,-1)+'!']
    .filter(data=>isDeepStrictEqual(load(data),fixture)).length;
  let version=0, cloud;
  function commit(base,payload) {
    if(base!==version) return false;
    cloud=payload; version++; return true;
  }
  commit(0,snapshot);
  const staleWriteRejected=!commit(0,'conflict') && cloud===snapshot;
  let progress='level',checkpoint='checkpoint',bag='inventory';
  const migrated=load(snapshot);
  for(const {from,to,rename={},defaults={}} of migrations){
    if(from!==migrated.version||!Number.isSafeInteger(to)||to<=from) throw Error('Non-contiguous migration');
    for(const field of [...Object.keys(rename),...Object.values(rename),...Object.keys(defaults)]) {
      if(typeof field!=='string'||!(/^[a-zA-Z][a-zA-Z0-9_]*$/).test(field)||field in Object.prototype||['version','prototype'].includes(field))
        throw Error('Invalid migration field');
    }
    for(const [key,next] of Object.entries(rename)){
      if(!Object.hasOwn(migrated,key)||Object.hasOwn(migrated,next))throw Error('Migration would lose a field');
      migrated[next]=migrated[key];delete migrated[key];
      if(progress===key)progress=next;
      if(checkpoint===key)checkpoint=next;
      if(bag===key)bag=next;
    }
    for(const [key,value] of Object.entries(defaults)) if(!Object.hasOwn(migrated,key))migrated[key]=value;
    migrated.version=to;
  }
  const check=after??JSON.parse(JSON.stringify(migrated));
  if(check.version!==migrated.version)warn('version','Unexpected save version','Check migration order.');
  if(!isDeepStrictEqual(check[progress],fixture.level))warn('progress','Progress changed','Compare level before and after loading.');
  if(!isDeepStrictEqual(check[checkpoint],fixture.checkpoint))warn('checkpoint','Checkpoint changed','Inspect checkpoint restoration.');
  try {
    if(!isDeepStrictEqual(inventory(check[bag]),expected))warn('inventory','Inventory changed','Missing or duplicated items or altered counts.');
  } catch { warn('inventory','Invalid inventory','Invalid item or duplicate identifier.'); }
  return {summary:{roundTrip,recovered,staleWriteRejected,targetVersion:migrated.version,items:expected.size,observedLoad:!!after},
    findings,limitations:['In-memory reference serializer, checkpoint recovery and conflict simulation. Supply after for comparison with your game’s disposable test export.']};
}
