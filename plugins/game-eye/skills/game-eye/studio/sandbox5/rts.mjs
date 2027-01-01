import {count,id,list,strict,unique,num} from './common.mjs';

import {prepareFront,strategic,move,frontReport} from './march.mjs';
import {tournament} from './tournament.mjs';

const entries=Object.entries;
const dictionary=(rows,validate)=>new Map(unique(rows??[],70,0).map(row=>[row.id,validate(row)]));
function resources(table={}){
  if(!table||typeof table!=='object'||Array.isArray(table))throw Error('Expected resource amounts');
  const values=Object.create(null);
  for(const [key,n] of list(entries(table),12,0))values[id(key)]=count(n,0,100000,'resource amount');
  return values;
}
function afford(stock,cost,quantity=1){
  return entries(cost).every(([k,n])=>(stock[k]??0)>=n*quantity);
}
function apply(stock,changes,factor=1){
  for(const [key,amount] of entries(changes)){
    const next=(stock[key]??0)+amount*factor;
    if(Math.abs(next)>Number.MAX_SAFE_INTEGER)throw Error('Resource scale exceeds integer range');
    stock[key]=next;
  }
}
function building(b){
  strict(b,['id','size','cost','ticks','output','upkeep','tech','defense']);
  return {id:b.id,size:list(b.size??[1,1],2,2).map(n=>count(n,1,20,'size')),
    ticks:count(b.ticks??1,1,1000,'construction time'),cost:resources(b.cost),output:resources(b.output),
    upkeep:resources(b.upkeep),tech:b.tech===undefined?null:id(b.tech),defense:num(b.defense??0)};
}
function research(t){
  strict(t,['id','requires','cost','power']);
  return {id:t.id,cost:resources(t.cost),requires:list(t.requires??[],30,0).map(id),power:num(t.power??0)};
}
function training(u){
  strict(u,['id','building','tech','hp','damage','range','armor','cost','upkeep']);
  return {id:u.id,building:u.building===undefined?null:id(u.building),tech:u.tech===undefined?null:id(u.tech),
    hp:num(u.hp,1),damage:num(u.damage),armor:num(u.armor??0),range:num(u.range??1,0,100),
    cost:resources(u.cost),upkeep:resources(u.upkeep)};
}
function technologyTree(tech,warn){
  const open=new Set(),done=new Set();
  function visit(key){
    if(done.has(key))return;
    if(!tech.has(key))throw Error('Unknown required technology '+key);
    if(open.has(key)){
      warn('rts.cycle.'+key,'Circular research dependency',key+' cannot be researched.','error');return;
    }
    open.add(key);
    for(const req of tech.get(key).requires)visit(req);
    open.delete(key);done.add(key);
  }
  for(const key of tech.keys())visit(key);
}

function grid(config){
  strict(config,['width','height','blocked']);
  const w=count(config.width,2,200,'width'),h=count(config.height,2,200,'height');
  const index=([x,y])=>y*w+x;
  const inside=([x,y])=>x>=0&&x<w&&y>=0&&y<h;
  const cell=pair=>{
    const pos=list(pair,2,2).map(n=>count(n,0,199,'position'));
    if(!inside(pos))throw Error('Position outside the map');
    return pos;
  };
  const blocked=new Set(list(config.blocked??[],w*h,0).map(p=>index(cell(p))));
  return {w,h,index,inside,cell,blocked,occupied:new Set(blocked)};
}

function cityState(plan,warn){
  const map=grid(plan.map);
  const buildings=dictionary(plan.buildings,building),tech=dictionary(plan.tech,research),units=dictionary(plan.units,training);
  technologyTree(tech,warn);
  for(const rule of [...buildings.values(),...units.values()]){
    if(rule.tech&&!tech.has(rule.tech)||rule.building&&!buildings.has(rule.building))throw Error('Unknown technology or building');
  }
  const cities=new Map();
  for(const c of unique(plan.cities,16)){
    strict(c,['id','home','stock','vision','hp','defense']);
    const home=map.cell(c.home),pos=map.index(home);
    if(map.occupied.has(pos))throw Error('Blocked or duplicate city');
    map.occupied.add(pos);
    cities.set(c.id,{id:c.id,home,vision:count(c.vision??3,0,200,'vision'),hp:num(c.hp??100,1),
      defense:num(c.defense??1),stock:resources(c.stock),reserve:Object.create(null),tech:new Set(),power:0});
  }
  return {map,cities,buildings,tech,units,construction:[],warn};
}

function manage(world,order,city,tick){
  const {map,construction,buildings,tech,units}=world;
  const basic=['tick','city','action','id','expect'];
  switch(order.action){
    case 'build':{
      strict(order,[...basic,'cell']);
      const rule=buildings.get(id(order.id));
      if(!rule)return 'Unknown building';
      if(rule.tech&&!city.tech.has(rule.tech))return 'Research required';
      if(!afford(city.stock,rule.cost))return 'Insufficient building resources';
      const [x,y]=map.cell(order.cell),footprint=[];
      for(let a=0;a<rule.size[0];a++)for(let b=0;b<rule.size[1];b++){
        const point=[x+a,y+b],index=map.index(point);
        if(!map.inside(point)||map.occupied.has(index)||world.positions.has(index)||
          [...world.armies.values()].some(a=>a.target===index&&a.count>0))return 'Blocked building footprint';
        footprint.push(index);
      }
      apply(city.stock,rule.cost,-1);
      footprint.forEach(point=>map.occupied.add(point));
      world.flows.clear();
      construction.push({city:city.id,id:rule.id,cell:[x,y],ready:tick+rule.ticks});
      return null;
    }
    case 'research':{
      strict(order,basic);
      const rule=tech.get(id(order.id));
      if(!rule||city.tech.has(rule.id)||rule.requires.some(k=>!city.tech.has(k)))return 'Research prerequisites';
      if(!afford(city.stock,rule.cost))return 'Insufficient research resources';
      apply(city.stock,rule.cost,-1);
      city.tech.add(rule.id);city.power+=rule.power;
      return null;
    }
    case 'recruit':{
      strict(order,[...basic,'count']);
      const rule=units.get(id(order.id)),n=count(order.count,1,100000,'recruits');
      if(!rule||rule.tech&&!city.tech.has(rule.tech))return 'Unknown or locked troop';
      if(rule.building&&!construction.some(b=>b.city===city.id&&b.id===rule.building&&b.ready<=tick))
        return 'Building is missing or incomplete';
      if(!afford(city.stock,rule.cost,n))return 'Insufficient training resources';
      if((city.reserve[rule.id]??0)+n>1000000)throw Error('Excessive reserve');
      apply(city.stock,rule.cost,-n);
      city.reserve[rule.id]=(city.reserve[rule.id]??0)+n;
      return null;
    }
    default:return strategic(world,order,city,tick);
  }
}

function supply(world,tick){
  const {cities,units,buildings,construction,warn}=world;
  for(const site of construction){
    if(site.ready>tick)continue;
    const building=buildings.get(site.id),city=cities.get(site.city);
    apply(city.stock,building.output);
    apply(city.stock,building.upkeep,-1);
  }
  for(const army of world.armies.values())apply(cities.get(army.city).stock,units.get(army.unit).upkeep,-army.count);
  for(const c of cities.values()){
    for(const [key,n] of entries(c.reserve))apply(c.stock,units.get(key).upkeep,-n);
    for(const [resource,n] of entries(c.stock))if(n<0){
      warn('rts.shortage.'+c.id+'.'+resource,'Shortage in '+c.id,resource+' exhausted on tick '+tick+'.');
      c.stock[resource]=0;
    }
  }
}

export function rts(plan,report,warn){
  strict(plan,['map','cities','ticks','buildings','units','tech','orders','visibility','tournament']);
  const ticks=count(plan.ticks,1,3000,'ticks');
  const world=cityState(plan,warn),orders=[];
  Object.assign(world,prepareFront(plan,world,ticks));
  const agenda=Array.from({length:ticks},()=>[]);
  for(const order of list(plan.orders,1000,0)){
    const when=count(order.tick,0,ticks-1,'order tick');
    if(!world.cities.has(id(order.city))||!['accept','reject'].includes(order.expect??'accept'))throw Error('Invalid city order');
    agenda[when].push(order);
  }
  for(let tick=0;tick<ticks;tick++){
    for(const order of agenda[tick]){
      const city=world.cities.get(order.city);
      const reason=city.capturedBy?'City captured':manage(world,order,city,tick),accepted=reason===null;
      const expected=order.expect!=='reject';
      if(accepted!==expected)
        warn('rts.order.'+orders.length,'Unexpected order result',city.id+' '+order.action+' · '+(reason??'unexpected acceptance'),'error');
      orders.push({tick,city:city.id,action:order.action,accepted,expected,reason});
    }
    supply(world,tick);
    move(world,tick);
  }
  const cities=[...world.cities.values()].map(c=>({...c,tech:[...c.tech]}));
  report.summary.cityOrders=orders.length;
  report.summary.cities=cities.length;
  report.limitations.push('City ticks execute orders before production. Orders and resource flows use the supplied test model.');
  const result={cities,construction:world.construction,orders,...frontReport(world,report)};
  if(plan.tournament!==undefined)result.tournament=tournament(plan.tournament,world.units,report,warn);
  return result;
}
