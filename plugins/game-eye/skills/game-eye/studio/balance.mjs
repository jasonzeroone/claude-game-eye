// Deterministic model. Inputs describe a synthetic design, never player data.
export function bounded(value,min,max,label) {
  if(!Number.isFinite(value)||value<min||value>max) throw Error('Invalid '+label);
  return value;
}
export function count(value,min,max,label) {
  if(!Number.isInteger(value)) throw Error('Expected integer '+label);
  return bounded(value,min,max,label);
}
export function random(seed) {
  let x=count(seed,0,4294967295,'seed');
  return ()=> ((x=Math.imul(1664525,x)+1013904223>>>0)/4294967296);
}
const amount = n=>bounded(n,0,1e12,'amount');
const positive = n=>bounded(n,1e-6,1e12,'positive quantity');
function combatant(unit) {
  return {hp:positive(unit.hp),attack:positive(unit.attack)+(unit.weapon ? amount(unit.weapon.damage):0),
    armor:amount(unit.armor??0),crit:bounded(unit.crit??0,0,1,'critical chance')};
}
function fight(a,b,trials,rng) {
  const hit=(u,v)=>Math.max(1,u.attack*(rng()<u.crit?2:1)*(.9+rng()*.2)-v.armor);
  let wins=0,rounds=0,draws=0;
  for(let i=0;i<trials;i++){
    let hp=a.hp,other=b.hp;
    for(let n=0;n<200 && hp>0 && other>0;n++) {
      rounds++; other-=hit(a,b);
      if(other>0) hp-=hit(b,a);
    }
    if(other<=0) wins++;
    else if(hp>0) draws++;
  }
  return {winRate:wins/trials,meanRounds:rounds/trials,draws};
}

function crafting(recipes,issue) {
  const stock = new Map(), predecessor = new Map();
  for(const r of recipes) {
    if(typeof r.from!=='string'||typeof r.to!=='string') throw Error('Recipe needs named inputs');
    stock.set(r.from,0); stock.set(r.to,0);
    positive(r.cost); positive(r.yield);
  }
  // A cycle of positive log yields can mint materials with no net input.
  let last;
  for(let step=0;step<stock.size;step++){
    last=undefined;
    for(const r of recipes){
      const gain=stock.get(r.from)+Math.log(r.yield/r.cost);
      if(gain>stock.get(r.to)+1e-10) {
        last=r.to; stock.set(last,gain); predecessor.set(last,r.from);
      }
    }
    if(last===undefined) return;
  }
  if(last!==undefined) {
    for(let i=0;i<stock.size;i++) last=predecessor.get(last);
    const cycle=[last];
    do { cycle.push(predecessor.get(cycle.at(-1))); } while(cycle.at(-1)!==last && cycle.length<=stock.size);
    issue('loop:craft','Resource multiplication cycle',cycle.reverse().join(' → ')+'. Review yields, fees and limits.');
  }
}

export function analyze(input) {
  const {seed=1,trials=1000,days=90,units=[],enemies=[],loot=[],profiles=[],recipes=[]}=input;
  count(trials,1,50000,'trials'); count(days,1,3650,'days');
  for(const list of [units,enemies,loot,profiles,recipes])
    if(!Array.isArray(list)||list.length>256) throw Error('Expected at most 256 rows per table');
  if(units.length*enemies.length*trials>250000 || profiles.length*days>150000)
    throw Error('Simulation exceeds local work limit');
  if(!units.length && !loot.length && !profiles.length && !recipes.length) throw Error('Supply a design to simulate');
  if(!!units.length!==!!enemies.length) throw Error('Need both units and enemies');
  const rng=random(seed), findings=[],combat=[];
  const issue=(id,title,detail)=>findings.push({id,title,detail,severity:'warning'});
  for(const [j,enemy] of enemies.entries()){
    const matches=units.map(unit=>({unit:unit.name,weapon:unit.weapon?.name,enemy:enemy.name,
      ...fight(combatant(unit),combatant(enemy),trials,random((seed+j)>>>0))}));
    combat.push(...matches);
    const rates=matches.map(m=>m.winRate);
    if(Math.max(...rates)-Math.min(...rates)>.5 || Math.max(...rates)<.1 || Math.min(...rates)>.95)
      issue('balance:'+enemy.name,'Review difficulty against '+enemy.name,'Win rates span '+Math.round(100*Math.min(...rates))+'–'+Math.round(100*Math.max(...rates))+'%.');
  }
  const total = loot.reduce((sum,r)=>sum+amount(r.weight),0);
  if(loot.length && !total) throw Error('Loot needs positive combined weight');
  const drops=loot.map(item=>({name:item.name,probability:item.weight/total,count:0,value:amount(item.value??0)}));
  const draw=()=>{
    let pick=rng()*total;
    return drops.find((d,i)=>(pick-=loot[i].weight)<0)??drops.at(-1);
  };
  if(total) for(let i=0;i<trials;i++) draw().count++;
  loot.forEach((item,i)=>{
    const drop=drops[i];
    drop.observed=drop.count/trials;
    if(item.expected!=null && Math.abs(drop.probability-bounded(item.expected,0,1,'odds'))>1e-8)
      issue('loot:'+item.name,'Drop odds differ from design',item.name+' has probability '+drop.probability+' instead of '+item.expected+'.');
  });
  const paths=profiles.map(p=>{
    const income=amount(p.income),drain=amount(p.drain??0),prices=(p.upgrades??[]).map(positive);
    const rolls=count(p.rolls??0,0,100,'daily rewards');
    if(rolls && !total) throw Error('Expected a loot table');
    let cash=amount(p.start??0),rewards=0,shortfall=0;
    const timeline=[],unlocks=[];
    for(let day=1;day<=days;day++){
      cash+=income-drain;
      for(let j=0;j<rolls;j++){const value=draw().value;cash+=value;rewards+=value;}
      if(cash<0) shortfall++;
      while(cash>=prices[unlocks.length]) {cash-=prices[unlocks.length];unlocks.push(day);}
      timeline.push(cash);
    }
    if(unlocks.length!==prices.length) issue('progress:'+p.name,'Upgrade unreachable within run',p.name+' completed '+unlocks.length+' of '+prices.length+' in '+days+' days.');
    if(shortfall || cash>amount(p.cap??1e12)) issue('supply:'+p.name,'Review resource sustainability',p.name+' ends at '+cash+' with '+shortfall+' days in deficit.');
    return {name:p.name,completed:unlocks.length,unlocks,cash,rewards,shortfall,timeline};
  });
  crafting(recipes,issue);
  return {summary:{seed,battles:combat.length*trials,drops:total?trials:0,profiles:paths.length,days,recipes:recipes.length},
    combat,loot:drops,profiles:paths,findings,limitations:['Seeded design simulation. Attacker moves first, 10% damage variation, 200-round limit. Single-input recipes ignore inventory, time and fees.']};
}
