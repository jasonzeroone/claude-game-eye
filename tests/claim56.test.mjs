import {test} from 'node:test';
import assert from 'node:assert/strict';
import {summarize} from '../plugins/game-eye/skills/game-eye/studio/engineering/starter/src/blockchain/MatchLog.ts';
import {verifyVoucher} from '../plugins/game-eye/skills/game-eye/studio/engineering/starter/src/blockchain/CheckpointVerifier.ts';
import {PracticeMatch} from '../plugins/game-eye/skills/game-eye/studio/engineering/starter/src/blockchain/../server/PracticeMatch.ts';

const keys=await crypto.subtle.generateKey('Ed25519',false,['sign','verify']);
const build='e'.repeat(64);
function scenario(id,equippedAssetIds=[]){
 const context={owner:'guest',chain:'mock',network:'local',matchId:id,seed:7,build,equippedAssetIds};
 const match=new PracticeMatch({...context,privateKey:keys.privateKey});
 return {match,context};
}
test('fixed-tick server replay authorizes the tower crossing and records one offline redemption',async()=>{
 const {match,context}=scenario('cross-1');
 const inputs=[{tick:0,action:'x',value:1}];
 const summary=await summarize({...context,durationSec:144/120},inputs);
 await match.observe(inputs,144);
 await assert.rejects(match.issue({summary:{...summary,seed:9},inputs}),/checkpoint/);
 const voucher=await match.issue({summary,inputs});
 assert.equal(await verifyVoucher(keys.publicKey,voucher,summary),true);
 await assert.rejects(match.issue({summary,inputs}),/claimed/);
 await assert.rejects(match.redeem({...voucher,reward:1000},keys.publicKey),/voucher/);
 const result=await Promise.allSettled([match.redeem(voucher,keys.publicKey),match.redeem(voucher,keys.publicKey)]);
 assert.equal(result.filter(r=>r.status==='fulfilled').length,1);
 const receipt=result.find(r=>r.status==='fulfilled').value;
 assert.deepEqual(receipt,{matchId:'cross-1',owner:'guest',reward:1,mode:'mock',status:'redeemed'});
});

test('the server rejects counterfeit input, locked gear, spoofed completion and movement stopped before the goal',async()=>{
 assert.throws(()=>scenario('bad-gear',['guardian']),/loadout/);
 const {match,context}=scenario('stopped');
 const inputs=[{tick:0,action:'x',value:1},{tick:38,action:'x',value:0}];
 await assert.rejects(match.observe([{tick:0,action:'reward',value:1}],144),/input/);
 await assert.rejects(match.observe([{tick:0,action:'jump',value:0.5}],144),/input/);
 await assert.rejects(match.observe([{tick:144,action:'attack',value:1}],144),/input/);
 await match.observe(inputs,144);
 const summary=await summarize({...context,durationSec:144/120},inputs);
 await assert.rejects(match.issue({summary:{...summary,won:true},inputs}),/Replay/);
 const altered=inputs.slice(0,1);
 await assert.rejects(match.issue({summary:await summarize({...context,durationSec:144/120},altered),inputs:altered}),/checkpoint/);
});

test('server-side scout traits change arrival time while a mismatched loadout cannot claim a crossing',async()=>{
 const inputs=[{tick:0,action:'x',value:1},{tick:12,action:'jump',value:1},{tick:12,action:'held',value:1},
  {tick:32,action:'held',value:0},{tick:90,action:'attack',value:1}];
 for(const ids of [[],['scout']]){
  const {match,context}=scenario('cross-'+ids.length,ids);
  const ticks=125;
  await match.observe(inputs,ticks);
  const summary=await summarize({...context,durationSec:ticks/120},inputs);
  if(ids.length)assert.equal((await match.issue({summary,inputs})).reward,1);
  else await assert.rejects(match.issue({summary,inputs}),/Replay/);
 }
});
