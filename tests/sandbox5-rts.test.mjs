import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/sandbox5/index.mjs';

const city={
  ticks:5,map:{width:10,height:6,blocked:[[2,2]]},
  cities:[{id:'Port',home:[0,0],stock:{gold:50,food:10}},{id:'Dune',home:[9,5]}],
  buildings:[{id:'camp',size:[2,1],ticks:2,cost:{gold:5},output:{food:2}}],
  tech:[{id:'tools',cost:{gold:2}},{id:'steel',requires:['tools'],cost:{gold:3},power:1}],
  units:[{id:'spear',building:'camp',tech:'steel',cost:{gold:2},upkeep:{food:1},hp:10,damage:3}],
  orders:[
    {tick:0,city:'Port',action:'build',id:'camp',cell:[1,2],expect:'reject'},
    {tick:0,city:'Port',action:'build',id:'camp',cell:[1,0]},
    {tick:0,city:'Port',action:'build',id:'camp',cell:[2,0],expect:'reject'},
    {tick:0,city:'Port',action:'research',id:'steel',expect:'reject'},
    {tick:0,city:'Port',action:'research',id:'tools'},
    {tick:1,city:'Port',action:'research',id:'steel'},
    {tick:1,city:'Port',action:'recruit',id:'spear',count:3,expect:'reject'},
    {tick:2,city:'Port',action:'recruit',id:'spear',count:3}
  ]
};
test('city orders reserve footprints, gate research and recruitment, and reconcile daily resources after construction',()=>{
 const result=analyze({rts:city});
 const port=result.rts.cities[0];
 assert.equal(port.stock.gold,34);
 assert.equal(port.stock.food,7);
 assert.deepEqual(port.tech,['tools','steel']);
 assert.equal(port.reserve.spear,3);
 assert.deepEqual(result.rts.orders.map(x=>x.accepted),[false,true,false,false,true,true,false,true]);
 assert.equal(result.rts.construction[0].ready,2);
 assert.equal(result.findings.length,0);
});

const front={
 ticks:17,map:{width:9,height:5,blocked:[[3,0],[3,1],[3,3],[3,4]]},
 cities:[{id:'Port',home:[0,2],vision:1},{id:'Dune',home:[8,2],vision:1,hp:15,defense:4}],
 units:[{id:'guard',hp:12,damage:10}],
 orders:[
  {tick:0,city:'Port',action:'recruit',id:'guard',count:3},
  {tick:0,city:'Port',action:'deploy',id:'guard',army:'line',count:3,formation:'column',from:[1,1],to:[7,2]},
  {tick:1,city:'Port',action:'ally',target:'Dune'},
  {tick:2,city:'Dune',action:'ally',target:'Port'},
  {tick:12,city:'Port',action:'claim',army:'line'},
  {tick:13,city:'Port',action:'siege',target:'Dune',army:'line',expect:'reject'},
  {tick:14,city:'Dune',action:'break',target:'Port'},
  {tick:15,city:'Port',action:'siege',target:'Dune',army:'line'}
 ],
 visibility:[{tick:0,city:'Dune',cell:[1,1],visible:true},{tick:5,city:'Port',cell:[8,2],visible:true}]
};

test('formation flow through a bottleneck, allied visibility, negotiated peace, territory claim and siege outcomes',()=>{
 const r=analyze({rts:front});
 const a=r.rts.armies[0];
 assert.equal(a.arrived,3);
 assert.ok(a.waits>=1);
 assert.ok(r.rts.traffic.some(tile=>tile.cell.join(',')==='3,2'&&tile.visits===3));
 assert.equal(r.rts.territory[0].owner,'Port');
 assert.equal(r.rts.cities[1].capturedBy,'Port');
 assert.equal(r.rts.orders[5].reason,'Allied city');
 assert.equal(r.rts.sieges[0].retaliation,4);
 assert.deepEqual(r.rts.visibility.map(v=>v.expected),[false,true]);
 assert.ok(r.findings.some(f=>f.id==='rts.visibility.0'));
});

test('side-swapped strategy tournaments measure real local simulation work and expose dominant armies',()=>{
 const input={...city,orders:[],units:[...city.units,{id:'juggernaut',hp:120,damage:100,armor:4}],
   tournament:{rounds:4,armySize:2000,seed:88,maxTicks:50,benchmark:true,strategies:[
     {id:'charge',unit:'juggernaut',policy:'rush'},{id:'hold',unit:'spear',policy:'fortify'},
     {id:'scout',unit:'spear',policy:'flank'}
   ]}};
 const r=analyze({rts:input});
 const game=r.rts.tournament;
 assert.equal(game.battles,24);
 assert.equal(game.ranking[0].id,'charge');
 assert.equal(game.ranking[0].wins,16);
 assert.equal(game.benchmark.combatantsPerBattle,4000);
 assert.ok(game.benchmark.elapsedMs>0&&game.benchmark.attackAttempts>10000);
 assert.ok(r.findings.some(f=>f.id==='rts.dominant.charge'));
 const again=analyze({rts:{...input,tournament:{...input.tournament,benchmark:false}}});
 assert.deepEqual(again.rts.tournament.ranking,game.ranking);
 assert.throws(()=>analyze({rts:{...input,tournament:{...input.tournament,armySize:1e8}}}));
});
