import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareFindings } from '../plugins/game-eye/skills/game-eye/qa/compare.mjs';

const palace = { id:'palace', name:'Palace', rect:[0,0,60,50] };
const clear = { controls:[palace], findings:[] };
const blocked = { controls:[{...palace, blockedBy:'Campaign'}],
  findings:[{ id:'blocked:palace', controlId:'palace', title:'Blocked', severity:'error' }] };

test('a covered button stays open until the same button is checked successfully', () => {
  const states = (a,b) => compareFindings(a,b).map(f=>f.status);
  assert.deepEqual(states(null,blocked), ['observed']);
  assert.deepEqual(states(clear,blocked), ['new']);
  assert.deepEqual(states(blocked,blocked), ['open']);
  assert.deepEqual(states(blocked,clear), ['resolved']);
  assert.deepEqual(states(blocked,null), ['unverified']);
});

test('removed and disabled controls cannot make an obstruction appear fixed', () => {
  for (const controls of [[], [{...palace, disabled:true}]]) {
    const changes = compareFindings(blocked,{ controls, findings:[] });
    assert.deepEqual(changes.map(f=>f.status).sort(),['new','unverified']);
    assert.match(changes.find(f=>f.status==='new').title,/Palace/);
  }
});

import { deflateSync, crc32 } from 'node:zlib';

function screenshot(values) {
  const chunk = (name, body) => {
    const raw = Buffer.concat([Buffer.from(name),Buffer.from(body)]);
    const n = Buffer.alloc(4), sum = Buffer.alloc(4);
    n.writeUInt32BE(body.length);
    sum.writeUInt32BE(crc32(raw));
    return Buffer.concat([n,raw,sum]);
  };
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',[0,0,0,2,0,0,0,1,8,2,0,0,0]),
    chunk('IDAT',deflateSync(Buffer.from([0,...values]))),chunk('IEND',[])]);
}

test('pixel highlights cover only the changed area above tolerance', async () => {
  const { compareImages } = await import('../plugins/game-eye/skills/game-eye/qa/images.mjs');
  const before = screenshot([0,0,0,255,255,255]);
  const after = screenshot([0,15,0,255,255,0]);
  const result = compareImages(before,after,15);
  assert.equal(result.changed,50);
  assert.equal(result.maxDelta,255);
  assert.equal(compareImages(before,screenshot([1,2,3,255,255,255])).maxDelta,3);
  assert.deepEqual(result.bounds,[1,0,1,1]);
  assert.equal(compareImages(before,after,0).changed,100);
  assert.equal(compareImages(result.png,result.png).changed,0);
  assert.throws(()=>compareImages(before,after.subarray(0,35)),/PNG/);
});

test('Editor fixes require the same subject, active check and sufficient profile evidence',()=>{
  const before = {findings:['animation-stalled/Guard','dark-light/Sun','terrain-gap/Cart'].map(id=>({id}))};
  const skipped = {summary:{scene:'Delta',profiledFrames:0},objects:[],lights:[],animations:[],findings:[]};
  assert.deepEqual(compareFindings(before,skipped).map(i=>i.status),Array(3).fill('unverified'));
  const next = {...skipped,summary:{scene:'Delta',profiledFrames:120},
    objects:[{path:'Cart',hasTerrainSample:true}],lights:[{path:'Sun',enabled:true}],
    animations:[{path:'Guard',enabled:true,speed:1,samples:120,advances:2}]};
  assert.deepEqual(compareFindings(before,next).map(i=>i.status),Array(3).fill('resolved'));
});

test('a missing partial-hit diagnostic cannot resolve when the center is now blocked',()=>{
  const prior = {findings:[{id:'partial/palace',controlId:'palace'}]};
  assert.equal(compareFindings(prior,blocked).find(x=>x.id==='partial/palace').status,'unverified');
});

test('a Sands reference must represent one WebGL build and browser revision across all sizes',async()=>{
  const { checkBuild } = await import('../plugins/game-eye/skills/game-eye/qa/compare.mjs');
  const initial = {fingerprint:'a',bridgeFingerprint:'b'};
  assert.throws(()=>checkBuild(initial,{...initial,bridgeFingerprint:'c'}),/inputs/);
  assert.throws(()=>checkBuild(initial,{...initial,fingerprint:'d'}),/inputs/);
  checkBuild(initial,{...initial});
});
