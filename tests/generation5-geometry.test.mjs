import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/generation5/index.mjs';

const grid=Array(5).fill('.......');
const base={grid,locations:[{id:'Gate',kind:'spawn',cell:[0,2]}],agentHeight:2};
const objects=[
  {id:'House',center:[1.5,2.8,1.5],size:[1,1,1],solid:true},
  {id:'Barracks',center:[2.5,-.7,.5],size:[1,1,1]},
  {id:'Rocket',center:[3.5,.3,2.5],size:[1,1,1]},
  {id:'Door',center:[5.5,1,2.5],size:[1,2,1],visible:false,solid:true},
  {id:'Edge',center:[7,2,2.5],size:[1,4,1]},
  {id:'Gatepost',center:[5.5,1,2.5],size:[.5,2,.5],solid:true}
];
test('bounds rasterization distinguishes air gaps, terrain, blocking height, hidden walls and bad placements',()=>{
  const r=analyze({...base,ground:0,snapshot:{engine:'Custom',objects}});
  const keys=r.findings.map(f=>f.id);
  for(const key of ['floating.House','buried.Barracks','terrain.Rocket','invisible.Door','outside.Edge','overlap.Gatepost'])
    assert.ok(keys.includes('geometry.'+key),key);
  assert.equal(r.map.layers.blocked[2*7+5],1);
  assert.equal(r.map.layers.blocked[1*7+1],0);
  assert.equal(r.summary.bounds,6);
  assert.throws(()=>analyze({...base,grid:['...','....']}));
  assert.throws(()=>analyze({...base,heights:Array(5).fill([1])}));
});

test('Unity and Unreal bounds share meter coordinates and flag missing collider information',()=>{
  const editor={summary:{},objects:[{path:'Root/Crate',active:true,mesh:'Box',rendererEnabled:true,
    boundsCenter:{x:1.5,y:1,z:2.5},boundsSize:{x:1,y:2,z:1},hasTerrainSample:true,clearance:0}]};
  const unreal={units:'cm',engine:'Unreal',actors:[{id:'Crate',center:[150,250,100],size:[100,100,200],collision:true,
    components:[{collision:3,mesh:'Box',visible:true}]}]};
  const u=analyze({...base,editor}),v=analyze({...base,unreal,ground:0});
  assert.equal(u.summary.engine,'Unity');
  assert.ok(u.findings.some(f=>f.id==='unverified.geometry.colliders'));
  assert.equal(u.map.layers.blocked[15],0);
  assert.equal(v.summary.engine,'Unreal');
  assert.equal(v.map.layers.blocked[15],1);
  assert.deepEqual(u.map.layers.density,v.map.layers.density);
  assert.throws(()=>analyze({...base,editor,unreal}));
});

test('native selection operates on original export indices and reports excluded geometry',()=>{
  const unreal={engine:'Unreal',units:'cm',actors:[
    {id:'Camera',size:[0,0,0]},
    {id:'Debug',size:[2000000,2000000,2000000],center:[0,0,0],hidden:true,collision:true},
    {id:'Building',size:[100,100,100],center:[150,150,50],collision:true}]};
  const r=analyze({...base,unreal,selection:[2],ground:0});
  assert.equal(r.summary.bounds,1);
  assert.equal(r.summary.excluded,2);
  assert.deepEqual(r.map.layers.blocked.flatMap((n,i)=>n?[i]:[]),[8]);
  assert.throws(()=>analyze({...base,unreal,selection:[2,2]}));
  assert.throws(()=>analyze({...base,unreal,selection:[-1]}));
});
