import assert from 'node:assert/strict';
import {test} from 'node:test';
import {MediaResolver} from '../plugins/game-eye/skills/game-eye/studio/engineering/starter/src/blockchain/MediaResolver.ts';
test('gateway images stay encoded until the game checks its own dimension limits',async t=>{
 const old=globalThis.createImageBitmap;
 t.after(()=>{if(old)globalThis.createImageBitmap=old;else delete globalThis.createImageBitmap});
 let calls=0;
 globalThis.createImageBitmap=async()=>{calls++;return {close(){}}};
 const resolver=new MediaResolver({ipfs:['https://test.invalid/'],ar:[]},async()=>
    new Response(Uint8Array.of(137,80,78,71,13,10,26,10),{headers:{'content-type':'image/png'}}));
 assert.ok(await resolver.load('ipfs://Qm'+'a'.repeat(44)+'/scout.png') instanceof Blob);
 assert.equal(calls,0);
});
