import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/generation5/index.mjs';

const base={grid:['...#...','...#...','.......','...#...','...#...'],cellSize:2,
  locations:[{id:'West',kind:'spawn',cell:[0,2]},{id:'East',kind:'spawn',cell:[6,2]},
    {id:'Cache',kind:'resource',resource:'ore',amount:3,cell:[1,2]},
    {id:'Sanctum',kind:'interior',cell:[5,2]}],
  events:[{kind:'visit',cell:[2,2]},{kind:'death',cell:[3,2]},{kind:'visit',cell:[3,2]}],
  resourceRadius:3,maxTravel:8,maxEmpty:2};
test('automatic routes, exact cut vertices, regional resources, spawn fairness and independent telemetry layers',()=>{
 const r=analyze(base);
 const route=r.checks.find(c=>c.from==='West'&&c.to==='Sanctum');
 assert.equal(route.distance,10);
 assert.deepEqual(route.path,[[0,2],[1,2],[2,2],[3,2],[4,2],[5,2]]);
 assert.ok(r.checks.some(c=>c.kind==='explore'));
 assert.equal(r.map.layers.bottlenecks[17],1);
 assert.equal(r.map.layers.deaths[17],1);
 assert.equal(r.map.layers.traffic[17],2);
 assert.equal(r.map.layers.unexplored[0],1);
 assert.equal(r.map.layers.unexplored[3],0);
 assert.equal(r.summary.unexplored,29);
 assert.equal(r.summary.disconnected,0);
 assert.equal(r.resources[0].total,3);
 assert.equal(r.resources[0].starts[1].nearest,10);
 assert.ok(r.summary.emptyWidth>=2);
 for(const key of ['access.ore','distance.West.Sanctum'])
    assert.ok(r.findings.some(f=>f.id==='world.'+key),key);
});
test('terrain steps force detours and blocked interiors get no successful path',()=>{
  const r=analyze({...base,heights:base.grid.map(()=>[0,0,0,2,0,0,0]),events:undefined});
  assert.equal(r.checks.find(c=>c.from==='West'&&c.to==='Sanctum').distance,null);
  assert.ok(r.findings.some(f=>f.id==='world.interior.West.Sanctum'));
  assert.equal(r.summary.unexplored,undefined);
  assert.equal(r.map.layers.traffic,undefined);
  const one=analyze({...base,locations:base.locations.slice(0,1),grid:base.grid.map(row=>row.slice(0,3)+'#'+row.slice(4))});
  assert.equal(one.summary.disconnected,15);
});
