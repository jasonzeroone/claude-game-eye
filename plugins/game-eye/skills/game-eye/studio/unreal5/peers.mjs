import {digest} from '../context.mjs';
import {issue,rounded} from '../evidence.mjs';
const normalized=v=>v.replace(/\bUEDPIE_\d+_/g,'');
const point=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
function indexed(actors){
  const out=new Map();
  for(const a of actors){
    if(!a.id||out.has(normalized(a.id)))throw Error('Need unique actor paths in each peer');
    out.set(normalized(a.id),a);
  }
  return out;
}
export function peers(server,client,r,driftCm=25){
  if(client?.engine!=='Unreal'||client.deepVersion!==1||!client.actors?.length||
     ![1,2].includes(server.network?.mode)||client.network?.mode!==3||
     client.network.standalone!==false||server.network.standalone!==false||
     normalized(server.map)!==normalized(client.map))
    throw Error('Pair server and client captures from the same map');
  const remote=indexed(client.actors);
  r.peers=[];
  for(const [actor,a] of indexed(server.actors)){
    if(!a.net?.replicates||!a.net.movement)continue;
    const b=remote.get(actor),id=digest(actor).slice(0,14);
    const comparable=b&&a.class===b.class&&a.net.role===3&&[1,2].includes(b.net?.role)&&point(a.position)&&point(b.position);
    if(!comparable){
      r.findings.push(issue('unverified.relevance.'+id,'Unmatched replicated actor',actor+' · check role, relevancy, path and sample timing.'));
    }else{
      const distance=Math.hypot(...a.position.map((v,i)=>v-b.position[i]));
      r.peers.push({actor,distanceCm:rounded(distance)});
      if(distance>driftCm)r.findings.push(issue('drift.'+id,'Peer pose difference',actor+' · '+rounded(distance)+' cm apart, threshold '+driftCm+' cm. Review prediction and timing.'));
    }
    if(r.findings.length>=1200){
      r.findings.push(issue('unverified.peerLimit','Peer comparison truncated','Compare smaller maps.'));
      break;
    }
  }
  if(!r.peers.length)r.findings.push(issue('unverified.peers','No comparable actors','Check authority and replicated movement.'));
  r.limitations.push('Peer snapshots use paths with PIE prefixes removed. Source timing, relevance and prediction are not independently verified.');
}
