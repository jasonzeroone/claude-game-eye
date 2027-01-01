import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/generation5/index.mjs';

import {runSeeds,runRoutes} from '../plugins/game-eye/skills/game-eye/studio/generation5/index.mjs';
const plan={grid:['...','...','...'],locations:[{id:'Start',kind:'spawn',cell:[0,0]},{id:'End',cell:[2,2]}]};
test('reference generator runs thousands of repeatable seeds and lists exact failures',()=>{
 const first=analyze({...plan,sweep:{first:19,count:5000,wallChance:.35}});
 assert.equal(first.sweep.total,5000);
 assert.ok(first.sweep.failed>100&&first.sweep.failed<5000);
 assert.deepEqual(first.sweep,analyze({...plan,sweep:{first:19,count:5000,wallChance:.35}}).sweep);
 const seed=first.sweep.failedSeeds[0];
 assert.equal(analyze({...plan,sweep:{first:seed,count:1,wallChance:.35}}).sweep.failed,1);
 assert.equal(analyze({...plan,sweep:{first:0,count:50,wallChance:0}}).sweep.failed,0);
 assert.throws(()=>analyze({...plan,sweep:{count:50001,wallChance:.1}}));
});
test('trusted generators and exported layouts use identical tests for each seed',()=>{
 const sweep={first:7,count:500};
 const generate=seed=>({grid:seed%2?['...','###','...']:plan.grid});
 const a=runSeeds({...plan,sweep},generate);
 assert.equal(a.sweep.failed,250);
 assert.equal(a.sweep.reasons.unreachable,250);
 const cases=Array.from({length:500},(_,i)=>({seed:i+7,...generate(i+7)}));
 const b=analyze({...plan,sweep:{cases}});
 assert.deepEqual(a.sweep.failedSeeds,b.sweep.failedSeeds);
 assert.throws(()=>analyze({...plan,sweep:{cases:[cases[0],cases[0]]}}));
});
test('trusted movement replays must finish each route without skipping solid cells',async()=>{
 const result=await runRoutes(plan,async check=>check.to==='End'?[check.origin,check.target]:check.path);
 assert.equal(result.summary.replayFailures,1);
 assert.ok(result.findings.some(f=>f.id==='replay.Start.End'));
});
