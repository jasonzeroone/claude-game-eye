import {artifact,issue,series,rounded} from './evidence.mjs';
import {identifier} from './play/contract.mjs';
import {readJSON} from './context.mjs';

const types=['walk','door','stairs','bridge','elevator','portal','jump'];
const distance=(a,b)=>Math.hypot(...a.map((n,i)=>n-b[i]));
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);

function shortest(start,next){
  const costs=new Map([[start,0]]),previous=new Map(),open=new Set([start]);
  while(open.size){
    let node;
    for(const id of open)if(node===undefined||costs.get(id)<costs.get(node))node=id;
    open.delete(node);
    for(const {to,cost} of next.get(node)){
      const candidate=costs.get(node)+cost;
      if(candidate<(costs.get(to)??Infinity)){
        costs.set(to,candidate);previous.set(to,node);open.add(to);
      }
    }
  }
  return {costs,previous};
}

export function analyze(input,ctx) {
  const {nodes,links,trace,fairnessRatio=1.5}=input.file?readJSON(ctx.resolveFile(input.file)):input;
  if(!Array.isArray(nodes)||!nodes.length||nodes.length>1500||!Array.isArray(links)||links.length>15000||
      !Number.isFinite(fairnessRatio)||fairnessRatio<1)throw Error('Supply up to 1500 nodes and 15000 links');
  const graph=new Map(),reverse=new Map(),lookup=new Map(),spawns=[],safe=new Set();
  const findings=[],verified=[],marked=new Set(),steps=new Set(),checked=[],resources=new Map();
  for(const n of nodes){
    if(!identifier(n.id)||!vector(n.pos)||lookup.has(n.id)||n.resource!=null&&!identifier(n.resource))throw Error('Invalid or duplicate location');
    graph.set(n.id,[]);reverse.set(n.id,[]);lookup.set(n.id,n);
    if(n.spawn)spawns.push(n.id);
    if(n.spawn||n.exit)safe.add(n.id);
    if(n.resource){
      if(!resources.has(n.resource))resources.set(n.resource,[]);
      resources.get(n.resource).push(n.id);
    }
  }
  if(!spawns.length||spawns.length>16)throw Error('Use 1–16 spawn points');
  if(trace){
    const frames=series(ctx,trace);
    for(const [i,f] of frames.entries()){
      const parent=f.parent??i-1;
      if(f.action!=='reset'&&f.action!=='restore'&&Number.isInteger(parent)&&parent>=0&&parent<i)
        steps.add(JSON.stringify([frames[parent].area,f.action,f.area]));
    }
  }
  const flag=(id,title,detail,node,level='warning')=>{
    findings.push(issue(id,title,detail,level));marked.add(node);
  };
  const edge=(a,b,cost)=>{graph.get(a).push({to:b,cost});reverse.get(b).push(a)};
  for(const link of links){
    const {from,to,type='walk',action,oneWay=false}=link;
    if(!lookup.has(from)||!lookup.has(to)||!types.includes(type)||typeof oneWay!=='boolean'||action!=null&&!identifier(action))
      throw Error('Invalid traversal from '+from);
    const cost=link.cost??Math.max(.01,distance(lookup.get(from).pos,lookup.get(to).pos));
    if(!Number.isFinite(cost)||cost<=0)throw Error('Route cost must be positive');
    const observed=(a,b)=>steps.has(JSON.stringify([a,action,b]));
    const passed=trace&&action?observed(from,to)&&(oneWay||observed(to,from))||null:link.passed??null;
    const id='link.'+type+'.'+from+'.'+to;
    checked.push({from,to,type,passed,oneWay,cost});
    if(passed===true){
      edge(from,to,cost);
      if(!oneWay)edge(to,from,cost);
      verified.push(id,'unverified.'+id);
    }else if(passed===false)flag(id,'Failed '+type,from+' to '+to+'. Check collision, route and interaction state.',to,'error');
    else flag('unverified.'+id,'Untested '+type,from+' to '+to+'. Record the complete traversal.',to);
  }
  for(const id of safe)for(const src of reverse.get(id))safe.add(src);
  const searches=spawns.map(start=>shortest(start,graph));
  const routes=Object.create(null),reached=new Set();
  let total=0;
  for(const [i,{costs,previous}] of searches.entries()){
    const paths=routes[spawns[i]]=Object.create(null);
    for(const id of costs.keys()){
      reached.add(id);
      if(total>=200000)continue;
      const path=[];
      for(let p=id;p;p=previous.get(p))path.push(p);
      total+=path.length;paths[id]=path.reverse();
    }
  }
  for(const n of nodes){
    if(!reached.has(n.id))flag('unverified.access.'+n.id,'No proven route',n.id+' is unreachable on the observed links.',n.id);
    else if(!safe.has(n.id))flag('trap.'+n.id,'Potential trap',n.id+' has no verified path back to a spawn or exit.',n.id,'error');
    if(n.hole||n.ground===false)flag('hole.'+n.id,'Missing ground',n.id+' failed a terrain probe.',n.id,'error');
    if(n.requireCollision!=null&&typeof n.requireCollision!=='boolean'||n.collision!=null&&typeof n.collision!=='boolean')
      throw Error('Invalid collision probe at '+n.id);
    if(n.requireCollision){
      const key='collision.'+n.id;
      if(n.collision===true)verified.push(key,'unverified.'+key);
      else if(n.collision===false)flag(key,'Missing collision','Confirm a collider at '+n.id,n.id,'error');
      else flag('unverified.'+key,'Missing collision evidence','Record a collision probe at '+n.id,n.id);
    }
  }
  const fairness=[];
  for(const [item,locations] of resources){
    const costs=searches.map(s=>Math.min(...locations.map(id=>s.costs.get(id)??Infinity)));
    fairness.push({item,bySpawn:Object.fromEntries(spawns.map((id,i)=>[id,Number.isFinite(costs[i])?rounded(costs[i]):null]))});
    if(!costs.every(Number.isFinite)||Math.max(...costs)>fairnessRatio*Math.min(...costs))
      flag('fairness.'+item,'Uneven spawn access',item+' access differs across player starts. Check route costs.',locations[0]);
  }
  const objects=nodes.map(n=>({id:n.id,center:n.pos,size:vector(n.size)&&n.size.every(v=>v>0)?n.size:[1,1,1],flagged:marked.has(n.id)}));
  const artifacts=[artifact(ctx,'world.json','3D problem map',{engine:'Game Eye',objects,links:checked})];
  return {summary:{locations:nodes.length,reached:reached.size,spawns:spawns.length,links:links.length,
    verifiedLinks:checked.filter(l=>l.passed===true).length},routes,fairness,findings,artifacts,verified,
    limitations:['Shortest paths cover supplied traversal evidence. Check alternate routes and intentional one-way travel inside the game.',
      ...(total>=200000?['Path previews limited to 200000 points.']:[])]};
}
