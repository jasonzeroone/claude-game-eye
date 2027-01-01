import {num,rounded,list,strict} from '../sandbox5/common.mjs';
import {read} from './geometry.mjs';

function neighbor(m,v,direction){
  const w=m.w;
  const to=direction===0?(v%w===w-1?-1:v+1):direction===1?v+w:direction===2?(v%w?v-1:-1):v-w;
  return to<0||to>=m.n||m.mask[to]||Math.abs(m.floor[to]-m.floor[v])>m.maxStep?-1:to;
}

export function distances(m,start){
  const dist=new Int32Array(m.n).fill(-1),via=new Int32Array(m.n).fill(-1),queue=new Int32Array(m.n);
  if(m.mask[start])return {dist,via};
  let tail=1;
  queue[0]=start;dist[start]=0;
  for(let i=0;i<tail;i++){
    const v=queue[i];
    for(let direction=0;direction<4;direction++){
      const to=neighbor(m,v,direction);
      if(to<0||dist[to]!==-1)continue;
      dist[to]=dist[v]+1;via[to]=v;queue[tail++]=to;
    }
  }
  return {dist,via};
}

// Non-recursive low-link search handles long corridors without overflowing
// the JS stack. Cut vertices are structural, independent of sampled traffic.
function bottlenecks(m){
  const time=new Int32Array(m.n),low=new Int32Array(m.n),parent=new Int32Array(m.n).fill(-1);
  const next=new Uint8Array(m.n),children=new Uint8Array(m.n),cut=new Uint8Array(m.n);
  let step=0;
  for(let i=0;i<m.n;i++){
    if(time[i]||m.mask[i])continue;
    let v=i;
    time[i]=low[i]=++step;
    while(v!==-1){
      const p=parent[v];
      if(next[v]===4){
        if(p===-1)cut[v]=Number(children[v]>1);
        else{
          low[p]=Math.min(low[p],low[v]);
          if(parent[p]!==-1&&low[v]>=time[p])cut[p]=1;
        }
        v=p;continue;
      }
      const to=neighbor(m,v,next[v]++);
      if(to===-1||to===p)continue;
      if(time[to]){
        low[v]=Math.min(low[v],time[to]);continue;
      }
      children[v]++;parent[to]=v;
      time[to]=low[to]=++step;v=to;
    }
  }
  return Array.from(cut);
}

function occupancy(m){
  const squares=new Int32Array(m.n);
  let best=0,corner=null,filled=0;
  for(let i=0;i<m.n;i++){
    if(m.density[i])filled++;
    if(m.mask[i]||m.density[i])continue;
    squares[i]=!(i%m.w)||i<m.w?1:1+Math.min(squares[i-1],squares[i-m.w],squares[i-m.w-1]);
    if(squares[i]>best){best=squares[i];corner=m.xy(i).map(v=>v-best+1)}
  }
  return {emptyWidth:rounded(best*m.cellSize),emptyCorner:corner,occupiedFraction:rounded(filled/m.n)};
}

export function supplies(m,graphs,radius,ratio){
  const groups=new Map();
  for(const point of m.locations)if(point.kind==='resource'){
    if(!groups.has(point.resource))groups.set(point.resource,[]);
    groups.get(point.resource).push(point);
  }
  return [...groups].map(([resource,sites])=>{
    const quadrants=[0,0,0,0];
    for(const p of sites){
      const [x,y]=p.cell;
      quadrants[(x>=m.w/2?1:0)+(y>=m.h/2?2:0)]+=p.amount;
    }
    const starts=graphs.map(({dist},i)=>{
      let nearest=null,nearby=0,reachable=0;
      for(const p of sites){
        if(dist[p.at]<0)continue;
        const d=dist[p.at]*m.cellSize;
        nearest=Math.min(nearest??Infinity,d);reachable+=p.amount;
        if(d<=radius)nearby+=p.amount;
      }
      return {spawn:m.starts[i].id,nearest,nearby,reachable};
    });
    const spread=key=>{
      const values=starts.map(p=>p[key]);
      return Math.max(...values)>ratio*Math.min(...values);
    };
    const uneven=starts.length>1&&['nearest','nearby','reachable'].some(spread);
    return {resource,total:quadrants.reduce((a,b)=>a+b,0),quadrants,starts,uneven};
  });
}

function routes(m,graphs,maxTravel,warn){
  const checks=[],reached=new Uint8Array(m.n),traffic=new Uint32Array(m.n);
  let length=0;
  for(const [i,{dist,via}] of graphs.entries()){
    const spawn=m.starts[i],from=spawn.id,regions=new Map();
    if(m.mask[spawn.at])warn('world.spawn.'+from,'Blocked starting position',from,'error');
    for(let at=0;at<m.n;at++){
      if(dist[at]<0)continue;
      reached[at]=1;
      if(!dist[at])continue;
      const sector=Math.floor((at%m.w)*3/m.w)+3*Math.floor(Math.floor(at/m.w)*3/m.h);
      if(!regions.has(sector)||dist[regions.get(sector)]<dist[at])regions.set(sector,at);
    }
    function check(to,kind,at){
      const path=[],ok=dist[at]>=0;
      const distance=ok?rounded(dist[at]*m.cellSize):null;
      length+=dist[at]+1;
      if(length>500000)throw Error('Split route checks into smaller areas');
      if(ok)for(let v=at;v!==-1;v=via[v]){traffic[v]++;path.push(m.xy(v))}
      checks.push({from,to,kind,origin:spawn.cell,target:m.xy(at),distance,reachable:ok,path:path.reverse()});
      if(!ok)warn('world.'+kind+'.'+from+'.'+to,kind==='interior'?'Inaccessible interior':'Unreachable location',from+' to '+to,'error');
      else if(distance>maxTravel&&kind!=='explore')
        warn('world.distance.'+from+'.'+to,'Travel exceeds budget',from+' to '+to+' requires '+distance+' m.');
    }
    for(const p of m.locations)if(p!==spawn)check(p.id,p.kind,p.at);
    for(const [sector,at] of regions)check('sector-'+sector,'explore',at);
  }
  return {checks,reached,traffic};
}

function observations(m,source,report,warn){
  const traffic=new Uint32Array(m.n),deaths=new Uint32Array(m.n);
  let blocked=0;
  for(const e of list(source,100000)){
    strict(e,['kind','cell']);
    if(!['visit','death'].includes(e.kind))throw Error('Invalid observation kind');
    const index=m.at(e.cell);
    traffic[index]++;
    if(m.mask[index])blocked++;
    if(e.kind==='death')deaths[index]++;
  }
  if(blocked)warn('world.trace','Observed activity inside projected obstacles',blocked+' samples. Check collision and coordinate mapping.');
  const unexplored=Array.from(traffic,(value,i)=>Number(!m.mask[i]&&!value));
  report.summary.unexplored=unexplored.reduce((n,k)=>n+k,0);
  report.summary.events=source.length;
  Object.assign(report.map.layers,{traffic:Array.from(traffic),deaths:Array.from(deaths),unexplored});
  report.limitations.push('Observed traffic counts supplied visits and deaths. Unexplored means no sample on a passable cell in this trace.');
}

export function navigation(m,input,ctx,report,warn){
  const maxTravel=num(input.maxTravel??1e10,0,1e10),ratio=num(input.fairnessRatio??1.5,1);
  const radius=num(input.resourceRadius??10);
  const graphs=m.starts.map(s=>distances(m,s.at));
  const {checks,reached,traffic}=routes(m,graphs,maxTravel,warn);
  const cut=bottlenecks(m);
  const stranded=Array.from(m.mask,(v,k)=>Number(!v&&!reached[k]));
  const disconnected=stranded.reduce((n,k)=>n+k,0);
  Object.assign(report.map.layers,{routes:Array.from(traffic),bottlenecks:cut,disconnected:stranded});
  Object.assign(report.summary,occupancy(m),{disconnected,checks:checks.length,bottlenecks:cut.reduce((n,k)=>n+k,0)});
  if(input.maxEmpty!==undefined&&report.summary.emptyWidth>num(input.maxEmpty))
    warn('world.empty','Large open area','The largest empty square is '+report.summary.emptyWidth+' m across.');
  if(disconnected)warn('world.islands','Disconnected walking surface',disconnected+' cells cannot be reached from any spawn.');
  if(!checks.length)warn('unverified.world.routes','No routes to test','Add a reachable spawn and another walkable cell.');
  report.checks=checks;
  report.resources=supplies(m,graphs,radius,ratio);
  for(const row of report.resources)if(row.uneven)
    warn('world.access.'+row.resource,'Unequal starting access',row.resource+' differs across starts. Compare supply within '+radius+' m, nearest route and reachable totals.');
  if(input.events!==undefined)observations(m,read(input.events,ctx),report,warn);
  report.limitations.push('Generated paths use four-way horizontal distance and a maximum elevation step. Exploration selects farthest reachable cells in nine sectors per spawn. These are planned paths, independent of telemetry and engine replay.');
}
