import {count,list,strict,random,prob} from '../sandbox5/common.mjs';
import {geometry,read} from './geometry.mjs';
import {distances,supplies} from './navigation.mjs';

const seedId=n=>count(n,0,4294967295,'world seed');

function layouts(spec,base,generate){
  if(spec.cases!==undefined&&!generate){
    strict(spec,['cases']);
    const seeds=new Set(),cases=list(spec.cases,50000);
    for(const item of cases){
      strict(item,['seed','grid','locations','heights']);
      if(seeds.has(seedId(item.seed)))throw Error('Duplicate world seed');
      seeds.add(item.seed);
    }
    return {model:'supplied layouts',seeds:[...seeds],layout:(seed,i)=>cases[i]};
  }
  strict(spec,generate?['first','count']:['first','count','wallChance']);
  const first=seedId(spec.first??0),total=count(spec.count,1,50000,'seed count');
  seedId(first+total-1);
  const seeds=Array.from({length:total},(_,i)=>first+i);
  if(generate)return {model:'trusted generator',seeds,layout:seed=>strict(generate(seed),['grid','locations','heights'])};
  const chance=prob(spec.wallChance),fixed=new Set(base.locations.map(p=>p.at));
  const layout=seed=>{
    const roll=random(Math.imul(seed,0x9e3779b1)>>>0);
    const mask=base.mask.slice();
    for(let k=0;k<base.n;k++)if(!fixed.has(k)&&roll()<chance)mask[k]=1;
    return {mask};
  };
  return {model:'synthetic obstacles',seeds,layout};
}

function variant(base,row,plan){
  if(row.mask)return {...base,mask:row.mask};
  if(typeof row.grid==='string'||typeof row.heights==='string')throw Error('Each seed needs inline grid data');
  const m=geometry({grid:row.grid,locations:row.locations??plan.locations,heights:row.heights,
    maxStep:base.maxStep,cellSize:base.cellSize,origin:base.origin});
  if(m.w!==base.w||m.h!==base.h)throw Error('Generated map dimensions differ from the base grid');
  for(let i=0;i<m.n;i++)m.mask[i]|=base.mask[i];
  if(!row.heights)m.floor=base.floor;
  return m;
}

// The same routing and resource rules apply to generated and supplied grids.
// Keep failure seeds and aggregate counts instead of storing thousands of maps.
export function evaluate(plan,base,ctx,report,warn,generate){
  const {model,seeds,layout}=layouts(read(plan.sweep,ctx),base,generate);
  if(seeds.length*base.n>2e7)throw Error('Reduce seed count or map size');
  let work=0,longest=0,worstSeed=null;
  const failedSeeds=[],reasons={},firstFailures=[];
  for(const [index,seed] of seeds.entries()){
    const m=variant(base,layout(seed,index),plan);
    work+=(m.n+m.locations.length)*m.starts.length;
    if(work>4e7)throw Error('Reduce seeds, starts or locations');
    const flags=new Set();
    const graphs=m.starts.map(s=>distances(m,s.at));
    for(const {dist} of graphs){
      for(const p of m.locations){
        if(dist[p.at]===-1){flags.add('unreachable');continue}
        const path=dist[p.at]*m.cellSize;
        if(path>longest){longest=path;worstSeed=seed}
        if(path>plan.maxTravel)flags.add('overBudget');
      }
    }
    for(let k=0;k<m.n;k++){
      if(!m.mask[k]&&graphs.every(g=>g.dist[k]<0)){flags.add('disconnected');break}
    }
    const resources=supplies(m,graphs,plan.resourceRadius??10,plan.fairnessRatio??1.5);
    if(resources.some(r=>r.uneven))flags.add('unfair');
    if(flags.size){
      for(const key of flags)reasons[key]=(reasons[key]??0)+1;
      failedSeeds.push(seed);
      if(firstFailures.length<12)firstFailures.push({seed,flags:[...flags]});
    }
  }
  report.sweep={model,total:seeds.length,failed:failedSeeds.length,failedSeeds,reasons,firstFailures,longest,worstSeed};
  report.summary.seeds=seeds.length;report.summary.failedSeeds=failedSeeds.length;
  report.limitations.push(model+' · Seed tests overlay cells on the base map. Counts refer to seeds, and one seed can fail multiple checks.');
  if(model==='synthetic obstacles')report.limitations.push('The built-in sweep adds deterministic random obstacles. Use a trusted generator or exported cases to test actual procedural layouts.');
  for(const [key,value] of Object.entries(reasons))
    warn('world.seeds.'+key,'Generated layout issue · '+key,value+' of '+seeds.length+' seeds. See the recorded seed list and first failures.');
}
