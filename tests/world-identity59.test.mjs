import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createTracker} from '../plugins/game-eye/skills/game-eye/studio/sight/tracker.mjs';

const guard=(worldId,x)=>({worldId,label:'guard',x,y:40,w:12,h:12,area:144,
 source:'annotation',world:[x-40,0,4],worldSize:[1,2,1]});
const frame=(t,...detections)=>({t,width:400,height:100,detections});
const stationary={dx:0,dt:1};
const identity=(step,key)=>step.observed.find(o=>o.worldId===key).id;

test('two guards crossing keep their track IDs and opposite world velocities',()=>{
 const tracker=createTracker();
 const first=tracker.step(frame(0,guard('A',40),guard('B',60)),stationary);
 const next=tracker.step(frame(1,guard('B',40),guard('A',60)),stationary);
 for(const [key,speed] of [['A',20],['B',-20]]){
   const id=identity(first,key);
   assert.equal(identity(next,key),id);
   assert.deepEqual(next.physics.motions.find(m=>m.id===id).velocity,[speed,0,0]);
 }
});

test('duplicate and malformed world IDs reject the frame before advancing the tracker',()=>{
 const tracker=createTracker();
 const first=tracker.step(frame(0,guard('A',40)),stationary);
 for(const bad of [[guard('A',40),guard('A',80)],[guard('',40)],[{...guard('A',40),world:undefined}]]){
   assert.throws(()=>tracker.step(frame(1,...bad),stationary),/worldId/);
 }
 const next=tracker.step(frame(1,guard('A',300)),stationary);
 assert.equal(identity(next,'A'),identity(first,'A'));
 assert.deepEqual(next.physics.motions[0].velocity,[260,0,0]);
});

test('a lookalike cannot inherit confirmed interactions, and relabeling retires stale tracks',()=>{
 const tracker=createTracker();
 const first=tracker.step({...frame(0,guard('A',40)),interactions:[{label:'guard',affordance:'blocking',success:true}]},stationary);
 const missing=tracker.step(frame(1,guard(undefined,40),guard('B',45)),stationary);
 assert.ok(missing.observed.every(o=>o.id!==identity(first,'A')&&!o.tested.blocking));
 const back=tracker.step(frame(2,guard(undefined,40),guard('A',280)),stationary);
 assert.equal(identity(back,'A'),identity(first,'A'));
 assert.equal(back.observed.find(o=>o.worldId==='A').tested.blocking,true);
 assert.equal(identity(back,undefined),identity(missing,undefined));
 const revised=tracker.step(frame(3,{...guard('A',280),label:'statue'}),stationary);
 assert.ok(!revised.inferred.some(o=>o.id===identity(first,'A')));
 assert.deepEqual(revised.observed[0].tested,{});
});
