import {random,bounded,count,analyze as simulateCombat} from '../balance.mjs';

const defaults={
  cohorts:[
    {id:'casual',players:100,activity:.25,actions:2},
    {id:'regular',players:60,activity:.7,actions:4},
    {id:'expert',players:15,activity:.95,actions:8}
  ],
  designs:[
    {id:'current',income:6,upkeep:3,harvest:3,consume:2,upgrades:[{price:60,goods:20},{price:450,goods:120}]},
    {id:'proposal',income:5,upkeep:3,harvest:4,consume:2,upgrades:[{price:50,goods:20},{price:320,goods:160}]}
  ]
};
function table(rows,max) {
  if(!Array.isArray(rows)||rows.length<1||rows.length>max||
    rows.some(r=>typeof r?.id!=='string'||!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(r.id))||
    new Set(rows.map(r=>r.id)).size!==rows.length)throw Error('Expected a bounded table with unique IDs');
}
function amount(n) {return count(n,0,1000000,'whole resource amount')}
const sum=(items,key)=>items.reduce((v,row)=>v+row[key],0);
const percentile=(list,p)=>list[Math.ceil(list.length*p)-1]??null;
function runDesign(design,cohorts,days,seed) {
  const {id,income,upkeep,harvest,consume,upgrades=[]}=design;
  for(const n of [income,upkeep,harvest,consume])amount(n);
  if(!Array.isArray(upgrades)||upgrades.length>24)throw Error('Expected up to 24 upgrades');
  for(const u of upgrades){amount(u.price);amount(u.goods)}
  const months=Array.from({length:Math.ceil(days/30)},(_,i)=>({day:Math.min(days,(i+1)*30),coins:0,goods:0}));
  const rng=random(seed);
  const results=cohorts.map(group=>{
    const milestones=upgrades.map(()=>[]);
    let actions=0,shortDays=0,completed=0,closingCoins=0,closingGoods=0;
    for(let p=0;p<group.players;p++){
      let coins=0,goods=0,tier=0;
      for(let day=1;day<=days;day++){
        if(rng()<group.activity) {
          const n=group.actions;
          actions+=n;
          coins+=income*n;
          goods+=harvest*n;
          if(coins<upkeep*n||goods<consume*n)shortDays++;
          coins=Math.max(0,coins-upkeep*n);
          goods=Math.max(0,goods-consume*n);
          while(tier<upgrades.length&&coins>=upgrades[tier].price&&goods>=upgrades[tier].goods) {
            coins-=upgrades[tier].price; goods-=upgrades[tier].goods;
            milestones[tier++].push(day);
          }
        }
        if(day%30===0||day===days){
          const month=months[Math.floor((day-1)/30)];
          month.coins+=coins; month.goods+=goods;
        }
      }
      if(tier===upgrades.length)completed++;
      closingCoins+=coins;
      closingGoods+=goods;
    }
    return {id:group.id,players:group.players,coins:closingCoins,goods:closingGoods,actions,shortDays,completed,
      milestones:milestones.map(dates=>{
        dates.sort((a,b)=>a-b);
        return {reached:dates.length,medianDay:percentile(dates,.5),p95Day:percentile(dates,.95)};
      })};
  });
  const players=sum(cohorts,'players');
  const ratio=m=>(m.coins+players)/(m.goods+players);
  for(const month of months)month.priceIndex=Number((100*ratio(month)/ratio(months[0])).toFixed(3));
  const strategies=[];
  if(design.combat){
    const {trials=500,units,enemies}=design.combat;
    for(const group of [units,enemies]){
      if(!Array.isArray(group)||!group.length)throw Error('Provide both combatants and enemies');
      table(group.map(s=>({id:s.name})),32);
    }
    if(units.length*enemies.length*trials>50000)throw Error('Limit each design to 50,000 battles');
    const {combat}=simulateCombat({trials,seed,units,enemies});
    for(const unit of units){
      const battles=combat.filter(b=>b.unit===unit.name);
      strategies.push({unit:unit.name,weapon:unit.weapon?.name,meanWinRate:sum(battles,'winRate')/battles.length,
        battles});
    }
    strategies.sort((a,b)=>b.meanWinRate-a.meanWinRate);
  }
  return {id,cohorts:results,months,strategies,coins:sum(results,'coins'),goods:sum(results,'goods'),
    actions:sum(results,'actions'),completed:sum(results,'completed'),shortDays:sum(results,'shortDays')};
}

export function simulateEconomy({days=730,seed=1,cohorts=defaults.cohorts,designs=defaults.designs,maxPriceChangePct=25},report){
  count(days,1,3650,'days');
  bounded(maxPriceChangePct,0,1000000,'price change threshold');
  table(cohorts,32); table(designs,12);
  for(const g of cohorts){
    count(g.players,1,10000,'players'); count(g.actions,1,20,'actions'); bounded(g.activity,0,1,'activity');
  }
  const players=sum(cohorts,'players');
  if(players*days*designs.length>20000000)throw Error('Limit the simulation to 20 million player-days');
  const runs=designs.map(d=>runDesign(d,cohorts,days,seed));
  for(const run of runs) {
    const warn=(kind,title,detail)=>report.findings.push({id:'economy.'+run.id+'.'+kind,
      title:run.id+' · '+title,severity:'warning',detail});
    const peak=Math.max(...run.months.map(m=>m.priceIndex));
    if(peak>100+maxPriceChangePct)warn('inflation','Inflation pressure',
      'The adjusted coin-to-goods index reached '+peak+' against 100 in the first period.');
    if(run.shortDays)warn('shortage','Resource shortage',run.shortDays+' player-days had unmet upkeep.');
    if(run.completed<players)warn('progression','Unfinished progression',
      run.cohorts.filter(g=>g.completed<g.players).map(g=>g.id+' completed '+g.completed+'/'+g.players).join(', '));
    if(run.strategies.length>1 && run.strategies[0].meanWinRate-run.strategies.at(-1).meanWinRate>.5)
      warn('dominance','Large combat advantage',run.strategies[0].unit+' leads the weakest loadout by more than 50 percentage points. Review enemy mix and cost.');
    run.delta=Object.fromEntries(['coins','goods','completed','shortDays'].map(k=>[k,run[k]-runs[0][k]]));
  }
  Object.assign(report.summary,{days,players,designs:runs.length});
  report.limitations.push('Seeded economy simulation over activity calendars. Milestone timings count only players who reached each tier.');
  report.limitations.push('Price index uses adjusted currency per unit of goods. It models supply pressure only. Combat rankings weight all enemy types equally and omit human strategy.');
  return {seed,designs:runs};
}
