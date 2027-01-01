import assert from 'node:assert/strict';
import {test} from 'node:test';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/labs/index.mjs';

test('cohort trials compare years of daily sources, spending, stock and milestones on identical seeded calendars',()=>{
 const economy={days:730,seed:22,
   cohorts:[{id:'regular',players:3,activity:1,actions:1},{id:'casual',players:5,activity:.2,actions:2}],
   designs:[
     {id:'current',income:3,upkeep:1,harvest:2,consume:1,upgrades:[{price:4,goods:2}]},
     {id:'proposal',income:2,upkeep:1,harvest:2,consume:1,upgrades:[{price:4,goods:2}]}
   ]};
 const r=analyze({economy});
 assert.deepEqual(r,analyze({economy}));
 const [base,next]=r.economy.designs;
 assert.equal(base.cohorts[0].players,3);
 assert.equal(base.cohorts[0].milestones[0].medianDay,2);
 assert.equal(next.cohorts[0].milestones[0].medianDay,4);
 assert.equal(base.cohorts[0].coins,4368);
 assert.equal(base.cohorts[0].goods,2184);
 assert.equal(base.cohorts[1].actions,next.cohorts[1].actions);
 assert.equal(base.months.at(-1).day,730);
 assert.equal(next.delta.coins,-base.actions);
 assert.equal(r.summary.players,8);
 assert.ok(r.limitations.some(x=>/simulat/i.test(x)));
});

test('stock imbalance, missed upgrades and combat dominance are called out with comparable supply ratios',()=>{
 const economy={days:90,seed:2,cohorts:[{id:'tester',players:10,activity:1,actions:1}],
   maxPriceChangePct:25,
   designs:[{id:'test',income:12,upkeep:1,harvest:1,consume:2,upgrades:[{price:2,goods:1}],
     combat:{trials:50,units:[{name:'Shield',hp:60,attack:18,weapon:{name:'Axe',damage:9}},
       {name:'Rogue',hp:1,attack:1}],enemies:[{name:'Guard',hp:20,attack:8}]}}]};
 const r=analyze({economy});
 const run=r.economy.designs[0];
 assert.equal(run.shortDays,900);
 assert.ok(run.months[2].priceIndex>run.months[0].priceIndex);
 for(const flag of ['inflation','shortage','progression','dominance'])
   assert.ok(r.findings.some(x=>x.id==='economy.test.'+flag),flag);
 assert.equal(run.strategies[0].unit,'Shield');
 assert.equal(run.strategies[0].weapon,'Axe');
 assert.equal(run.strategies[0].meanWinRate,1);
 assert.throws(()=>analyze({economy:{...economy,days:3650,cohorts:[{id:'over',players:10000,activity:1,actions:1}]}}));
});
