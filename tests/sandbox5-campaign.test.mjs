import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/sandbox5/index.mjs';

const campaign={
  entry:'Intro',
  profiles:[{id:'empty'},{id:'wealthy',stock:{gold:5}}],
  nodes:[
    {id:'Intro',minutes:2,unlock:['gate'],reward:{gold:1},next:['Choice']},
    {id:'Choice',kind:'dialogue',next:['Pay','Fight','Missing']},
    {id:'Pay',cost:{gold:4},flags:['gate'],next:['Crown']},
    {id:'Fight',minutes:5,next:['Escape']},
    {id:'Crown',kind:'ending'},{id:'Escape',kind:'ending'},
    {id:'Locked',requires:['Sealed']},{id:'Sealed',requires:['Locked']}
  ]
};
test('campaign branches use disposable resources, unlocks, dependencies and time under multiple starting profiles',()=>{
  const result=analyze({campaign});
  const [poor,rich]=result.campaign.profiles;
  assert.deepEqual(poor.endings.map(e=>e.id),['Escape']);
  assert.equal(poor.endings[0].minutes,9);
  assert.equal(rich.endings.length,2);
  assert.deepEqual(rich.endings.find(e=>e.id==='Crown').route,['Intro','Choice','Pay','Crown']);
  assert.deepEqual(result.campaign.unreachable,['Locked','Sealed']);
  assert.ok(result.findings.some(f=>f.id.startsWith('campaign.cycle')));
  assert.ok(result.findings.some(f=>f.id.startsWith('campaign.dialogue')));
  assert.ok(result.campaign.edges.some(e=>e.from==='Sealed'&&e.to==='Locked'&&e.kind==='requires'));
  assert.equal(result.summary.endings,2);
});

test('observed rewards, unlocks and endings are checked, impossible choices and cutoffs cannot claim success',async()=>{
 const plan={...campaign,nodes:[...campaign.nodes.slice(0,3),...campaign.nodes.slice(4,5)]};
 const observed=[{profile:'wealthy',steps:[
   {id:'Intro',stock:{gold:6},flags:[]},
   {id:'Choice',stock:{gold:6},flags:['gate']},
   {id:'Pay',stock:{gold:2},flags:['gate']},
   {id:'Crown',stock:{gold:100},flags:['gate']}
 ]}];
 const r=analyze({campaign:{...plan,observed}});
 assert.ok(r.findings.some(f=>f.id==='campaign.unlock.wealthy.Intro'));
 assert.ok(r.findings.some(f=>f.id==='campaign.reward.wealthy.Crown'));
 assert.ok(r.findings.some(f=>f.id==='campaign.deadlock.empty.Choice'));
 assert.equal(r.campaign.observations[0].matched,2);
 const small=analyze({campaign:{...campaign,maxStates:1}});
 assert.equal(small.summary.exhaustive,false);
 assert.deepEqual(small.campaign.unreachable,[]);
 assert.ok(small.campaign.unknown.includes('Escape'));
 const {runCampaign}=await import('../plugins/game-eye/skills/game-eye/studio/sandbox5/index.mjs');
 const external=await runCampaign(campaign,async({profile,route})=>{
   let gold=profile.stock?.gold??0;
   return route.map(key=>{
     if(key==='Intro')gold++;
     if(key==='Pay')gold-=4;
     return {id:key,flags:['gate'],stock:{gold}};
   });
 });
 assert.equal(external.campaign.observations.length,3);
 assert.ok(external.campaign.observations.every(x=>x.finished&&x.matched===4));
});
