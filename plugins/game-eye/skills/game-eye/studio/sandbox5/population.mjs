import {count,flag,num,prob,unique,strict,list,rounded,percentile,random} from './common.mjs';

const habits={
  casual:{patience:5,wander:.08,skipTutorial:.1,bonus:0},
  competitive:{patience:12,wander:.025,skipTutorial:.3,bonus:.1},
  impatient:{patience:2,wander:.1,skipTutorial:.75,bonus:0},
  completionist:{patience:25,wander:.02,skipTutorial:.01,bonus:0},
  experimental:{patience:8,wander:.4,skipTutorial:.5,bonus:0}
};

function actor(p){
  strict(p,['id','style','players','patience','wander','skipTutorial','bonus']);
  if(!Object.hasOwn(habits,p.style))throw Error('Unknown player style');
  const defaults=habits[p.style];
  return {id:p.id,style:p.style,players:count(p.players,1,50000,'profile size'),
    patience:count(p.patience??defaults.patience,1,100,'attempts'),
    wander:prob(p.wander??defaults.wander),skipTutorial:prob(p.skipTutorial??defaults.skipTutorial),
    bonus:num(p.bonus??defaults.bonus,-1,1)};
}

function stage(s){
  strict(s,['id','tutorial','success','untrainedSuccess','minutes','reps','detourMinutes']);
  const success=prob(s.success??1);
  return {id:s.id,tutorial:flag(s.tutorial),success,untrainedSuccess:prob(s.untrainedSuccess??success),
    minutes:num(s.minutes??1,0,10000),reps:count(s.reps??1,1,100,'repetitions'),
    detourMinutes:num(s.detourMinutes??1,0,10000)};
}

// Each player/stage pair gets its own repeatable stream in every design.
// Completing an earlier stage faster cannot change the next stage's rolls.
function stream(seed,profile,player,stage){
  let x=seed;
  for(const c of [profile,player,stage].join('/'))x=Math.imul(x^c.charCodeAt(0),16777619)>>>0;
  return random(x);
}

function runProfile(profile,levels,stats,seed){
  let skippedTutorial=0,unexpected=0,friction=0;
  const durations=[];
  for(let p=0;p<profile.players;p++){
    let trained=true,done=true,minutes=0,skipped=false,struggled=false;
    for(const [i,s] of levels.entries()){
      const rand=stream(seed,profile.id,p,s.id);
      const result=stats[i];
      result.entered++;
      if(s.tutorial&&rand()<profile.skipTutorial){
        result.skips++;trained=false;skipped=true;continue;
      }
      const chance=Math.min(1,Math.max(0,(trained?s.success:s.untrainedSuccess)+profile.bonus));
      let reps=0,failures=0,attempts=0;
      while(reps<s.reps&&failures<profile.patience){
        const detour=rand()<profile.wander,pass=rand()<chance;
        attempts++;result.attempts++;
        minutes+=detour?s.detourMinutes:s.minutes;
        if(detour){result.detours++;unexpected++}
        if(!detour&&pass)reps++;
        else{result.failed++;failures++}
      }
      if(attempts>=5){result.repeating++;struggled=true}
      if(reps<s.reps){result.stuck++;done=false;break}
      result.cleared++;
      if(s.tutorial)trained=true;
    }
    if(skipped)skippedTutorial++;
    if(done)durations.push(minutes);
    if(!done||struggled)friction++;
  }
  const median=percentile(durations);
  return {id:profile.id,style:profile.style,players:profile.players,completed:durations.length,skippedTutorial,unexpected,
    medianMinutes:median===null?null:rounded(median),risk:rounded(friction/profile.players)};
}

export function population(plan,report,warn){
  strict(plan,['profiles','designs','seed','feedback']);
  const seed=count(plan.seed??33,0,4294967295,'seed');
  const roster=unique(plan.profiles,20).map(actor);
  const feedback=list(plan.feedback??[],10000,0);
  const levels=unique(plan.designs,12).map(d=>{
    strict(d,['id','stages']);
    return {id:d.id,stages:unique(d.stages,100).map(stage)};
  });
  const ratings=new Map();
  for(const f of feedback){
    strict(f,['design','stage','consent','rating']);
    if(f.consent!==true)throw Error('Anonymous ratings require explicit consent');
    if(!levels.find(d=>d.id===f.design)?.stages.some(s=>s.id===f.stage))throw Error('Unknown feedback target');
    const key=f.design+'/'+f.stage;
    if(!ratings.has(key))ratings.set(key,[]);
    ratings.get(key).push(count(f.rating,1,5,'anonymous rating'));
  }
  const sum=(items,fn)=>items.reduce((total,row)=>total+fn(row),0);
  const total=sum(roster,p=>p.players);
  const work=sum(levels,d=>sum(d.stages,s=>sum(roster,p=>p.players*(s.reps+p.patience))));
  if(total>100000||work>2e7)throw Error('Reduce profiles, amount of work or design count');
  const designs=[];
  for(const d of levels){
    const stages=d.stages.map(s=>({id:s.id,entered:0,skips:0,attempts:0,failed:0,stuck:0,cleared:0,detours:0,repeating:0}));
    const profiles=roster.map(p=>runProfile(p,d.stages,stages,seed));
    for(const row of stages){
      const key=d.id+'.'+row.id;
      const attempted=row.entered-row.skips;
      const scores=ratings.get(d.id+'/'+row.id)??[];
      row.ratings=scores.length;
      row.medianRating=percentile(scores);
      if(!attempted){warn('unverified.population.'+key,'Untested challenge',d.id+' · '+row.id);continue}
      const stuck=row.stuck/attempted>=.2,grind=row.repeating/attempted>=.4;
      if(stuck)warn('population.stuck.'+key,'Players run out of attempts',key+' stops '+row.stuck+' of '+attempted+' simulated participants.');
      if(grind)warn('population.grind.'+key,'Repetitive objective',key+' needed at least five attempts for '+row.repeating+' players.');
      if(scores.length&&((stuck||grind)&&row.medianRating>=4||!stuck&&!grind&&row.medianRating<=2))
        warn('population.feedback.'+key,'Compare tester feedback with the model',key+' median rating '+row.medianRating+' from '+scores.length+' ratings.');
    }
    const completed=sum(profiles,p=>p.completed);
    designs.push({id:d.id,stages,profiles,completed,skippedTutorial:sum(profiles,p=>p.skippedTutorial),
      deltaCompleted:completed-(designs[0]?.completed??completed)});
  }
  report.summary.virtualPlayers=total;
  report.summary.tutorialDesigns=designs.length;
  if(ratings.size)report.kind='simulation and supplied observations';
  report.limitations.push('Risk is the modeled share who stop or attempt a stage at least five times. It cannot measure real retention. Matched designs pair rolls by profile, player and stage ID.');
  return {designs,seed};
}
