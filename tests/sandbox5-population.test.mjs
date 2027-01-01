import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/sandbox5/index.mjs';

const population={
  seed:2,
  profiles:[
    {id:'stay',style:'completionist',players:40,wander:0,skipTutorial:0},
    {id:'bypass',style:'impatient',players:60,wander:0,skipTutorial:1,patience:2}
  ],
  designs:[
    {id:'old',stages:[{id:'learn',tutorial:true},{id:'gate',success:1,untrainedSuccess:0}]},
    {id:'new',stages:[{id:'learn',tutorial:true},{id:'gate',success:1,untrainedSuccess:1}]}
  ],
  feedback:[{design:'old',stage:'gate',consent:true,rating:5}]
};
test('matched cohorts expose a tutorial-skip dead end, repetition, anonymous disagreement and an improvement in a second design',()=>{
  const r=analyze({population});
  assert.deepEqual(r,analyze({population}));
  const [old,next]=r.population.designs;
  assert.equal(old.completed,40);
  assert.equal(old.skippedTutorial,60);
  assert.equal(old.stages[1].stuck,60);
  assert.equal(old.stages[1].failed,120);
  assert.equal(old.profiles[1].risk,1);
  assert.equal(next.deltaCompleted,60);
  assert.equal(next.completed,100);
  assert.ok(r.findings.some(f=>f.id==='population.feedback.old.gate'));
  assert.ok(r.findings.some(f=>f.id==='population.stuck.old.gate'));
  assert.equal(r.kind,'simulation and supplied observations');
  assert.throws(()=>analyze({population:{...population,feedback:[{design:'new',stage:'learn',rating:2}]}}),/consent/);
});
