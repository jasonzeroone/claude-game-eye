import {num,count,prob,id,flag,unique,random,rounded,strict,list,percentile} from './common.mjs';

function fighter(f){
  strict(f,['id','hp','armor','damage','speed','range','accuracy','reaction','cooldown','ability','phase','boss','weapon','counter','counterScale']);
  const ability=f.ability&&strict(f.ability,['id','damage','every']);
  const phase=f.phase&&strict(f.phase,['at','damageScale']);
  return {id:id(f.id),hp:num(f.hp,1),damage:num(f.damage,0),armor:num(f.armor??0),
    speed:num(f.speed??1),range:num(f.range??1),accuracy:prob(f.accuracy??1),
    reaction:num(f.reaction??0),cooldown:num(f.cooldown??1,.25),boss:flag(f.boss),
    weapon:id(f.weapon??f.id),counter:f.counter===undefined?null:id(f.counter),
    counterScale:num(f.counterScale??1.5,0,100),
    ability:ability?{id:id(ability.id),damage:num(ability.damage),every:count(ability.every,1,1000,'ability interval')}:null,
    phase:phase?{at:prob(phase.at),damageScale:num(phase.damageScale,0,100)}:null};
}

// Resolve both sides from the same quarter-second snapshot so input order
// cannot award a win when both combatants land a lethal strike.
function duel({build,opponent,distance,seconds,seed}){
  // Scatter neighboring trial seeds before the first accuracy roll.
  const rng=random(Math.imul(seed,0x9e3779b1)>>>0);
  let a=build.hp,b=opponent.hp,range=distance,damage=0,abilityDamage=0;
  let nextA=build.reaction,nextB=opponent.reaction,swingsA=0,swingsB=0,elapsed=0;
  for(let tick=0;tick<seconds*4&&a>0&&b>0;tick++){
    const time=tick/4;
    const ha=rng(),hb=rng();
    let advance=0,hitA=0,hitB=0;
    if(time>=build.reaction&&range>build.range)advance+=build.speed/4;
    else if(time>=nextA){
      nextA=time+build.cooldown;
      const hit=strike(build,opponent,a,++swingsA,ha);
      hitA=hit.total;damage+=hitA;abilityDamage+=hit.extra;
    }
    if(time>=opponent.reaction&&range>opponent.range)advance+=opponent.speed/4;
    else if(time>=nextB){
      nextB=time+opponent.cooldown;
      hitB=strike(opponent,build,b,++swingsB,hb).total;
    }
    a-=hitB;b-=hitA;
    range=Math.max(0,range-advance);
    elapsed=time+.25;
  }
  return {outcome:a>0&&b<=0?'win':a<=0&&b>0?'loss':'draw',elapsed,damage,abilityDamage};
}

function strike(f,target,hp,swing,roll){
  if(roll>=f.accuracy)return {total:0,extra:0};
  const scale=(f.counter===target.id?f.counterScale:1)*(f.phase&&hp<=f.hp*f.phase.at?f.phase.damageScale:1);
  const extra=f.ability&&swing%f.ability.every===0?f.ability.damage:0;
  return {total:Math.max(0,f.damage*scale-target.armor)+extra,extra};
}

function trials(build,opponent,options,simulate){
  const {seed,distance,seconds,trials}=options;
  let wins=0,losses=0,elapsed=0,damage=0,extra=0;
  for(let i=0;i<trials;i++){
    const match={build,opponent,distance,seconds,seed:(seed+i)>>>0};
    const result=simulate(simulate===duel?match:structuredClone(match));
    if(!['win','draw','loss'].includes(result?.outcome))throw Error('Invalid combat outcome');
    if(result.outcome==='win')wins++;
    if(result.outcome==='loss')losses++;
    elapsed+=num(result.elapsed,.0001,seconds);
    damage+=num(result.damage,0,1e14);
    extra+=num(result.abilityDamage??0,0,result.damage);
  }
  return {build:build.id,weapon:build.weapon,ability:build.ability?.id,opponent:opponent.id,boss:opponent.boss,
    wins,losses,draws:trials-wins-losses,winRate:rounded(wins/trials),meanSeconds:rounded(elapsed/trials),
    damage:rounded(damage/trials),abilityDamage:rounded(extra/trials),dps:rounded(damage/elapsed)};
}

export function combat(plan,report,warn,simulate=duel){
  strict(plan,['builds','opponents','distance','seconds','seed','trials','ai']);
  const builds=unique(plan.builds,30).map(fighter),opponents=unique(plan.opponents,30).map(fighter);
  const options={seed:count(plan.seed??9,0,0xffffffff,'seed'),distance:num(plan.distance??5),
    trials:count(plan.trials??500,1,50000,'trials'),seconds:count(plan.seconds??60,1,600,'seconds')};
  const encounters=options.trials*builds.length*opponents.length;
  if(encounters*options.seconds*4>5e7)throw Error('Reduce encounter count or duration');
  const matchups=[],proposals=[],rankings=[],abilityTests=[];
  for(const build of builds){
    const rows=opponents.map(foe=>trials(build,foe,options,simulate));
    matchups.push(...rows);
    const rate=rows.reduce((sum,r)=>sum+r.wins,0)/(opponents.length*options.trials);
    const counters=rows.filter(row=>row.losses>row.wins).map(row=>row.opponent);
    rankings.push({build:build.id,winRate:rounded(rate),counters});
    if(build.ability){
      const plain={...build,ability:null},tests=opponents.length*options.trials;
      const without=opponents.reduce((n,foe)=>n+trials(plain,foe,options,simulate).wins,0)/tests;
      const delta=rounded(rate-without),ability=build.ability.id;
      abilityTests.push({build:build.id,ability,tests,without:rounded(without),with:rounded(rate),delta});
      if(delta>.3||delta<0||!rows.some(r=>r.abilityDamage)&&simulate===duel)
        warn('combat.ability.'+build.id+'.'+ability,'Review ability impact',
          ability+' changed the win rate of '+build.id+' by '+rounded(delta*100)+' percentage points against the same opponents.');
    }
    if(rate>.8||rate<.2){
      const strong=rate>.8;
      warn('combat.'+(strong?'dominant.':'weak.')+build.id,strong?'Dominant build':'Underperforming build',
        build.id+' won '+rounded(rate*100)+'% of its equally weighted matchups. Review its counters and cost.');
      const damageScale=strong ? .85 : 1.15;
      const next={...build,damage:build.damage*damageScale};
      const tuned=opponents.map(foe=>trials(next,foe,options,simulate));
      const newRate=tuned.reduce((sum,r)=>sum+r.wins,0)/(options.trials*opponents.length);
      proposals.push({build:build.id,damageScale,rematches:options.trials*opponents.length,
        original:rounded(rate),proposed:rounded(newRate),closerToParity:Math.abs(newRate-.5)<Math.abs(rate-.5)});
    }
    for(const row of rows){
      if(row.draws>options.trials*.4)
        warn('combat.draw.'+row.build+'.'+row.opponent,'Frequent stalemates',row.build+' vs '+row.opponent+'. Review movement and timeouts.');
      if(build.counter===row.opponent&&row.winRate<.5)
        warn('combat.counter.'+row.build,'Ineffective counter',row.build+' lost its intended advantage against '+row.opponent);
    }
  }
  report.summary.encounters=encounters;
  report.summary.abilityChecks=abilityTests.reduce((n,row)=>n+row.tests,0);
  report.summary.rematches=proposals.reduce((sum,p)=>sum+p.rematches,0);
  report.limitations.push('Builds face equally weighted opponents. Damage includes overkill. Parity is an experiment, especially for bosses. A suggested damage adjustment never edits a build.');
  const ai=plan.ai===undefined?[]:inspectAI(plan.ai,warn);
  if(ai.length)report.kind='simulation and supplied observations';
  const model=simulate===duel?'quarter-second duel':'trusted adapter';
  return {model,ai,seed:options.seed,trials:options.trials,matchups,abilityTests,rankings:rankings.sort((a,b)=>b.winRate-a.winRate),proposals};
}

function inspectAI(config,warn){
  strict(config,['frames','maxReactionMs','nearestFirst','stuckMs','minProgress']);
  const slow=num(config.maxReactionMs??1000),nearest=flag(config.nearestFirst);
  const stuck=num(config.stuckMs??3000,1),distance=num(config.minProgress??.1,.0001);
  const actors=new Map();
  for(const point of list(config.frames,50000)){
    const {actor,position,mode,ms,target}=point;
    const key=id(actor);
    num(ms,0,1e10);
    list(position,3,2).forEach(n=>num(n,-1e7,1e7));
    if(!['attack','idle','chase'].includes(mode))throw Error('Invalid AI mode');
    const stats=actors.get(key)??{actor,last:-1,frames:0,reactions:[],dimensions:position.length,cues:new Set()};
    if(stats.last>=ms||position.length!==stats.dimensions||actors.size>=500&&!actors.has(key))throw Error('Inconsistent AI trace');
    stats.last=ms;stats.frames++;actors.set(key,stats);
    const finding=(code,title)=>warn('ai.'+code+'.'+actor,title,actor+' at '+ms+' ms. Verify the target and intent in this frame.');
    if(mode==='idle'){stats.origin=null;continue}
    id(target);
    if(nearest&&target!==id(point.nearest))finding('target','Selected a different target from the nearest valid opponent');
    if(num(point.distance)>num(point.aggro))finding('aggro','Following a target beyond the pursuit radius');
    if(mode==='chase'){
      if(!stats.origin||stats.origin.target!==target||Math.hypot(...position.map((n,i)=>n-stats.origin.position[i]))>=distance)
        stats.origin={position,ms,target};
      else if(ms-stats.origin.ms>=stuck)finding('stuck','Pursuit without movement');
      continue;
    }
    stats.origin=null;
    if(typeof point.visible!=='boolean')throw Error('Missing line of sight');
    if(!point.visible)finding('sight','Attacked without line of sight');
    if(point.distance>num(point.range))finding('range','Attacked beyond range');
    if(point.cueMs!==undefined&&!stats.cues.has(point.cueMs)){
      const delay=ms-num(point.cueMs,0,ms);
      stats.reactions.push(delay);stats.cues.add(point.cueMs);
      if(delay>slow)finding('reaction','Slow response to a cue');
    }
  }
  return [...actors.values()].map(({actor,frames,reactions})=>{
    if(!reactions.length)warn('unverified.ai.reaction.'+actor,'No timed response',actor+' needs an attack paired with a cue.');
    return {actor,frames,responses:reactions.length,p95ReactionMs:percentile(reactions,.95)};
  });
}
