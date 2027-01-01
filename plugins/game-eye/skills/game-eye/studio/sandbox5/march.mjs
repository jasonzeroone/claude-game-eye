import {count,id,list,strict,flag} from './common.mjs';

const cell=(map,index)=>[index%map.w,Math.floor(index/map.w)];
const distance=(p,q)=>Math.abs(p[0]-q[0])+Math.abs(p[1]-q[1]);
const pair=(a,b)=>a<b?a+'/'+b:b+'/'+a;
const friend=(world,a,b)=>a===b||world.allies.has(pair(a,b));

export function prepareFront(plan,world,ticks){
  const probes=Array.from({length:ticks},()=>[]);
  for(const [i,p] of list(plan.visibility??[],5000,0).entries()){
    strict(p,['tick','city','cell','visible']);
    const tick=count(p.tick,0,ticks-1,'observation tick');
    if(!world.cities.has(id(p.city))||typeof p.visible!=='boolean')throw Error('Invalid fog observation');
    probes[tick].push({id:i,tick,city:p.city,cell:world.map.cell(p.cell),visible:flag(p.visible)});
  }
  return {probes,visibility:[],alliances:[],allies:new Set(),offers:new Set(),territory:new Map(),
    armies:new Map(),troops:0,traffic:new Map(),sieges:[],flows:new Map(),flowWork:0,
    positions:new Set(),ticks};
}

function neighbors(map,index){
  const result=[];
  if(index%map.w<map.w-1)result.push(index+1);
  if(index+map.w<map.w*map.h)result.push(index+map.w);
  if(index%map.w)result.push(index-1);
  if(index>=map.w)result.push(index-map.w);
  return result;
}

// One reverse breadth-first search per destination, shared by the army.
// New construction invalidates affected routes before the next movement.
function field(world,target){
  const {map,flows}=world;
  if(flows.has(target))return flows.get(target);
  world.flowWork+=map.w*map.h;
  if(world.flowWork>5e6)throw Error('Route budget exceeded. Reduce map size or moving groups.');
  const values=new Int32Array(map.w*map.h).fill(-1);
  const queue=[];
  if(!map.occupied.has(target)){values[target]=0;queue.push(target)}
  for(let i=0;i<queue.length;i++){
    const pos=queue[i];
    for(const n of neighbors(map,pos)){
      if(values[n]!==-1||map.occupied.has(n))continue;
      values[n]=values[pos]+1;queue.push(n);
    }
  }
  flows.set(target,values);
  return values;
}

function deploy(world,city,order,tick){
  const {map,positions}=world;
  const unit=id(order.id),army=id(order.army);
  const amount=count(order.count,1,40000,'deployment size');
  if(!['line','column','box'].includes(order.formation))throw Error('Choose a line, column or box');
  if(world.armies.has(army))return 'Army already deployed';
  if((city.reserve[unit]??0)<amount)return 'Insufficient reserve';
  if(world.armies.size>=100||(world.troops+amount)*world.ticks>8e6)throw Error('Deployment budget exceeded');
  const [x,y]=map.cell(order.from),to=map.cell(order.to),target=map.index(to);
  const width=order.formation==='line'?amount:order.formation==='column'?1:Math.ceil(Math.sqrt(amount));
  const flow=field(world,target),units=[];
  for(let i=0;i<amount;i++){
    const start=[x+i%width,y+Math.floor(i/width)],at=map.index(start);
    if(!map.inside(start)||map.occupied.has(at)||positions.has(at)||target===at)return 'Formation overlaps a blocked location';
    if(flow[at]===-1)return 'No path to destination';
    units.push(at);
  }
  city.reserve[unit]-=amount;
  units.forEach(k=>positions.add(k));
  world.troops+=amount;
  world.armies.set(army,{id:army,city:city.id,unit,count:amount,deployed:amount,formation:order.formation,
    from:[x,y],to,units,target,arrived:0,waits:0,moves:0,departed:tick,damageTaken:0});
  return null;
}

export function strategic(world,order,city,tick){
  const basic=['tick','city','action','expect'];
  const {action}=order;
  if(action==='deploy'){
    strict(order,[...basic,'army','count','id','from','to','formation']);
    return deploy(world,city,order,tick);
  }
  if(action==='claim'||action==='siege'){
    strict(order,[...basic,'army',...(action==='siege'?['target']:[])]);
    const a=world.armies.get(id(order.army));
    if(!a||a.city!==city.id||!a.count||a.arrived<a.deployed)return 'No arrived army';
    if(action==='claim'){
      const owner=world.territory.get(a.target);
      if(owner&&friend(world,owner,city.id))return 'Friendly territory';
      world.territory.set(a.target,city.id);
      return null;
    }
    const target=world.cities.get(id(order.target));
    if(!target||target.capturedBy||target===city)return 'Unavailable siege target';
    if(friend(world,city.id,target.id))return 'Allied city';
    const unit=world.units.get(a.unit);
    if(distance(a.to,target.home)>unit.range)return 'Outside siege range';
    const fort=world.construction.filter(b=>b.city===target.id&&b.ready<=tick)
      .reduce((n,b)=>n+world.buildings.get(b.id).defense,target.defense);
    const damage=Math.max(0,a.count*(unit.damage+city.power)-fort);
    const retaliation=Math.max(0,fort-unit.armor);
    target.hp=Math.max(0,target.hp-damage);
    if(target.hp===0)target.capturedBy=city.id;
    a.damageTaken+=retaliation;
    a.count=Math.max(0,a.deployed-Math.floor(a.damageTaken/unit.hp));
    world.sieges.push({army:a.id,city:city.id,target:target.id,damage,retaliation,tick,remaining:a.count,captured:!target.hp});
    return null;
  }
  if(action==='ally'||action==='break'){
    strict(order,[...basic,'target']);
    const target=id(order.target),key=pair(city.id,target);
    if(!world.cities.has(target)||target===city.id||world.cities.get(target).capturedBy)return 'Unavailable diplomatic target';
    let status;
    if(action==='ally'){
      if(world.allies.has(key))return 'Already allied';
      if(world.offers.has(target+'/'+city.id)){
        world.offers.delete(target+'/'+city.id);world.allies.add(key);status='allied';
      }else{
        world.offers.add(city.id+'/'+target);status='offered';
      }
    }else{
      if(!world.allies.delete(key))return 'No alliance';
      status='broken';
    }
    world.alliances.push({tick,city:city.id,target,status});
    return null;
  }
  throw Error('Unknown city action');
}

function sees(world,probe){
  for(const c of world.cities.values()){
    if(!c.capturedBy&&friend(world,probe.city,c.id)&&distance(c.home,probe.cell)<=c.vision)return true;
  }
  for(const a of world.armies.values()){
    const c=world.cities.get(a.city);
    if(!a.count||c.capturedBy||!friend(world,probe.city,c.id))continue;
    if(a.units.some(n=>distance(cell(world.map,n),probe.cell)<=c.vision))return true;
  }
  return false;
}
export function move(world,tick){
  const entrants=new Set();
  for(const army of world.armies.values()){
    if(army.arrived===army.deployed)continue;
    const costs=field(world,army.target);
    for(const [i,n] of army.units.entries()){
      if(n===army.target)continue;
      const choices=neighbors(world.map,n).filter(k=>costs[k]>=0&&costs[k]===costs[n]-1);
      const next=choices.find(k=>!entrants.has(k)&&!world.positions.has(k));
      if(next===undefined){army.waits++;continue}
      army.moves++;entrants.add(next);world.positions.delete(n);
      if(next!==army.target)world.positions.add(next);
      army.units[i]=next;
      world.traffic.set(next,(world.traffic.get(next)??0)+1);
    }
    army.arrived=army.units.filter(n=>n===army.target).length;
    if(army.arrived===army.deployed)army.arrival=tick;
  }
  if(world.troops*world.probes[tick].length>1e6)throw Error('Too many simultaneous fog observations');
  for(const p of world.probes[tick]){
    const expected=sees(world,p);
    world.visibility.push({...p,expected});
    if(expected!==p.visible)world.warn('rts.visibility.'+p.id,'Fog of war differs from the vision model',
      p.city+' · '+p.cell.join(', ')+' · tick '+tick,'error');
  }
}

export function frontReport(world,report){
  const armies=[...world.armies.values()].map(({units,target,...a})=>a);
  for(const a of armies)if(a.arrived!==a.deployed)
    world.warn('unverified.rts.route.'+a.id,'Formation did not finish',a.id+' · '+a.waits+' waits. Check traffic and simulated duration.');
  const traffic=[...world.traffic].map(([k,visits])=>({cell:cell(world.map,k),visits})).sort((a,b)=>b.visits-a.visits);
  const territory=[...world.territory].map(([k,owner])=>({cell:cell(world.map,k),owner}));
  report.summary.troops=world.troops;
  report.summary.blockedMoves=armies.reduce((n,a)=>n+a.waits,0);
  if(world.visibility.length)report.kind='simulation and supplied observations';
  report.limitations.push('Deployment uses a four-neighbor grid and one entrant per cell per tick. Arrivals group at the goal. Allied vision uses Manhattan distance without terrain occlusion.');
  return {armies,traffic,territory,alliances:world.alliances,visibility:world.visibility,sieges:world.sieges};
}
