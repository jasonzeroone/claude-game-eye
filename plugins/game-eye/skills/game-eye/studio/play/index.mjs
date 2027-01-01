import { inspectGame } from './browser.mjs';
import { validate } from './contract.mjs';
import { explore } from './explore.mjs';
import { readCase, replay, minimize, verifyPrevious } from './replay.mjs';

export async function analyze(input,context) {
  const options=validate(input);
  const spec=input.replay===undefined ? null : readCase(context.resolveFile(input.replay),input.until);
  if (spec) options.seed=spec.seed;
  return inspectGame(options,context,async game=>{
    if (spec) return replay(game,spec,options.seconds);
    const deadline=Date.now()+options.seconds*1000;
    const result=await explore(game,options);
    for (const [i,scenario] of result.cases.entries())
      result.cases[i]=await minimize(game,{...scenario,seed:options.seed},deadline);
    result.summary.reproduced=result.cases.filter(c=>c.confirmed).length;
    result.verified=[];
    if (result.summary.exhaustive) {
      const checks=await verifyPrevious(game,context.baseline?.verificationCases,options,deadline);
      const observed=[...result.goals.filter(g=>g.inputs).map(g=>g.path),...result.areas];
      for (const name of observed) checks.push('unreached.'+name,'unverified.'+name);
      result.verified=checks.filter(id=>!result.findings.some(f=>f.id===id));
    }
    result.verificationCases=result.cases.filter(c=>c.confirmed).slice(0,100);
    return result;
  });
}
