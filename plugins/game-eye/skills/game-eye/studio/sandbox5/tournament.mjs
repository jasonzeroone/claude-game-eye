import {count,flag,strict,unique,rounded,random,percentile} from './common.mjs';

function strategy(input,units){
  strict(input,['id','policy','unit']);
  if(!['rush','fortify','flank','kite'].includes(input.policy)||!units.has(input.unit))
    throw Error('Expected a known unit and tactic');
  return {id:input.id,policy:input.policy,unit:units.get(input.unit),wins:0,losses:0,draws:0};
}

// Orders adapt to distance, losses, and the opposing formation.
function decide(side,enemy,gap){
  const {policy,unit}=side;
  if(policy==='fortify'&&enemy.policy!=='flank')return {step:0,armor:2,buff:1};
  if(policy==='kite'&&gap<unit.range&&side.count<enemy.count)return {step:-1,armor:0,buff:.85};
  if(policy==='flank')return {step:1,armor:0,buff:enemy.policy==='fortify'?1.25:.95};
  return {step:gap<=unit.range?0:2,armor:0,buff:1};
}
function attack(side,order,enemy,guard,gap,rng){
  const unit=side.unit;
  if(gap>unit.range)return 0;
  const damage=Math.max(0,unit.damage*order.buff-guard.armor-enemy.unit.armor);
  for(let i=0;i<side.count;i++){
    const target=Math.floor(rng()*enemy.count);
    enemy.hp[target]-=damage*(.8+.4*rng());
  }
  return side.count;
}
function survivors(side){
  let living=0;
  for(let i=0;i<side.count;i++)if(side.hp[i]>0)side.hp[living++]=side.hp[i];
  side.count=living;
}
function fight(left,right,size,seed,maxTicks){
  const create=s=>({...s,count:size,hp:new Float64Array(size).fill(s.unit.hp)});
  const a=create(left),b=create(right);
  const rng=random(seed);
  let gap=10,attempts=0,ticks=0;
  while(ticks<maxTicks&&a.count&&b.count){
    const x=decide(a,b,gap),y=decide(b,a,gap);
    gap=Math.max(0,Math.min(100,gap-x.step-y.step));
    ticks++;
    attempts+=attack(a,x,b,y,gap,rng);
    attempts+=attack(b,y,a,x,gap,rng);
    survivors(a);survivors(b);
    if(!x.step&&!y.step&&gap>a.unit.range&&gap>b.unit.range)break;
  }
  const winner=a.count&&!b.count?left.id:!a.count&&b.count?right.id:null;
  return {winner,ticks,attempts};
}

export function tournament(input,units,report,warn){
  strict(input,['rounds','armySize','maxTicks','seed','strategies','benchmark']);
  const rounds=count(input.rounds??10,1,1000,'tournament rounds');
  const size=count(input.armySize??500,1,20000,'army size');
  const maxTicks=count(input.maxTicks??60,1,500,'battle ticks');
  const seed=count(input.seed??1,0,4294967295,'seed');
  const ranking=unique(input.strategies,16,2).map(s=>strategy(s,units));
  const battles=ranking.length*(ranking.length-1)*rounds;
  if(battles>50000||battles*size*maxTicks*2>80000000)throw Error('Reduce tournament budget');
  const benchmark=flag(input.benchmark),matches=[],timings=[];
  let attackAttempts=0,totalTicks=0;
  const started=performance.now();
  for(const left of ranking)for(const right of ranking){
    if(left===right)continue;
    let won=0,lost=0;
    for(let i=0;i<rounds;i++){
      const start=benchmark?performance.now():0;
      const run=fight(left,right,size,(seed+Math.imul(1664525,i))>>>0,maxTicks);
      if(benchmark)timings.push(performance.now()-start);
      attackAttempts+=run.attempts;totalTicks+=run.ticks;
      if(run.winner===left.id){won++;left.wins++;right.losses++}
      else if(run.winner===right.id){lost++;left.losses++;right.wins++}
      else{left.draws++;right.draws++}
    }
    matches.push({left:left.id,right:right.id,won,lost,draws:rounds-won-lost});
  }
  const elapsedMs=performance.now()-started;
  const rows=ranking.map(({id,policy,unit,wins,losses,draws})=>{
    const rate=rounded(wins/(wins+losses+draws));
    if(rate>.8)warn('rts.dominant.'+id,'Dominant strategy',id+' won '+rounded(rate*100)+'% of its battles. Compare unit costs and terrain before changing balance.');
    if(draws/(wins+losses+draws)>.5)warn('rts.stalemate.'+id,'Stalled strategy',id+' drew over half of its matchups. Review engagement distances.');
    return {id,policy,unit:unit.id,wins,losses,draws,rate};
  }).sort((a,b)=>b.rate-a.rate);
  report.summary.battles=battles;
  report.limitations.push('The tournament measures a JavaScript formation model with synchronized attacks. Benchmark timing includes local CPU load and allocations. Capture actual game frames separately.');
  return {battles,matches,ranking:rows,seed,totalTicks,armySize:size,
    ...(benchmark&&{benchmark:{elapsedMs,combatantsPerBattle:size*2,attackAttempts,p95BattleMs:percentile(timings,.95)}})};
}
