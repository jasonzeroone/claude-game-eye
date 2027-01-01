import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/sandbox5/index.mjs';

const combat={
  seed:11,trials:1500,seconds:30,
  builds:[{id:'ranger',hp:60,damage:15,range:10,weapon:'bow',ability:{id:'flame',every:2,damage:10}},
    {id:'guard',hp:80,damage:1,range:1,armor:1,weapon:'mace'}],
  opponents:[{id:'giant',boss:true,hp:100,damage:10,range:2,armor:1,speed:1,phase:{at:.5,damageScale:2}}],
  distance:10
};

test('thousands of matched duels expose build counters, ability damage and a re-tested tuning proposal',()=>{
  const report=analyze({combat});
  assert.deepEqual(analyze({combat}),report);
  const [ranger,guard]=report.combat.matchups;
  assert.equal(report.summary.encounters,3000);
  assert.equal(ranger.wins,1500);
  assert.ok(ranger.abilityDamage>0);
  assert.equal(guard.wins,0);
  assert.equal(ranger.boss,true);
  assert.ok(report.combat.proposals.some(p=>p.build==='ranger'&&p.damageScale<1&&p.rematches===1500));
  assert.ok(report.findings.some(f=>f.id.startsWith('combat.dominant')));
});

test('trusted combat adapters use matched seeds and observed AI traces catch hidden targets, stuck pursuit and slow reactions',async()=>{
  const frames=Array.from({length:6},(_,i)=>({ms:1000*i,actor:'enemy',position:[5,0],range:2,aggro:5,
    target:'pawn',nearest:'scout',distance:6,visible:i!==5,mode:i===5?'attack':'chase',cueMs:0}));
  const {runCombat}=await import('../plugins/game-eye/skills/game-eye/studio/sandbox5/index.mjs');
  const seeds=[];
  const report=runCombat({...combat,trials:2,ai:{frames,maxReactionMs:999,nearestFirst:true}},({seed})=>{
    seeds.push(seed);return {outcome:'win',damage:37,elapsed:3};
  });
  assert.deepEqual(seeds,[11,12,11,12,11,12,11,12,11,12]);
  assert.equal(report.combat.matchups[1].damage,37);
  for(const key of ['stuck','sight','aggro','range','target','reaction'])
    assert.ok(report.findings.some(f=>f.id==='ai.'+key+'.enemy'),key);
  assert.equal(report.combat.ai[0].p95ReactionMs,5000);
  assert.throws(()=>runCombat(combat,()=>({outcome:'win'})),/Invalid/);
  assert.throws(()=>analyze({combat:{...combat,adapter:'file.js'}}));
});

test('matched ablations distinguish ability effect from total weapon damage',()=>{
 const r=analyze({combat:{seconds:1,distance:1,trials:3000,builds:[
   {id:'hero',hp:80,damage:1,ability:{id:'Burst',damage:99,every:1}}],opponents:[{id:'foe',hp:100,damage:80,accuracy:0}]}});
 const a=r.combat.abilityTests[0];
 assert.equal(a.ability,'Burst');
 assert.equal(a.without,0);
 assert.equal(a.with,1);
 assert.equal(a.delta,1);
 assert.equal(a.tests,3000);
 assert.ok(r.findings.some(f=>f.id==='combat.ability.hero.Burst'));
});
