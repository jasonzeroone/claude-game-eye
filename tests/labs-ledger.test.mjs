import assert from 'node:assert/strict';
import {test} from 'node:test';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/labs/index.mjs';

test('offline ledger rejects, interrupts after acceptance, survives restart and reconciles the same reward exactly once',()=>{
 const r=analyze({web3:{}});
 const log=r.web3.journal;
 assert.ok(log.some(step=>step.outcome==='rejected'&&step.balance===0));
 assert.ok(log.some(step=>step.outcome==='interrupted'&&step.pending===1&&step.balance===0));
 assert.ok(log.some(step=>step.outcome==='unavailable'&&step.pending===1));
 assert.ok(log.some(step=>step.action==='restart'&&step.pending===1));
 assert.equal(r.web3.final.balance,10);
 assert.deepEqual(r.web3.final.nfts,['demo-badge']);
 assert.equal(r.web3.final.pending,0);
 assert.equal(r.summary.duplicatesBlocked,1);
 assert.equal(r.summary.recovered,1);
 assert.equal(r.findings.length,0);
});

test('an exported sandbox trace detects double credit, NFT drift, forgotten pending receipt, and missing checkpoints',()=>{
 const observed=[{step:2,balance:0,nfts:[],pending:0},{step:9,balance:20,nfts:['demo-badge','demo-badge'],pending:0}];
 const r=analyze({web3:{observed}});
 for(const id of ['web3.pending.2','web3.balance.9','web3.nfts.9','unverified.web3.checkpoints'])
   assert.ok(r.findings.some(x=>x.id===id),id);
 assert.equal(r.summary.observedSteps,2);
 const perfect=analyze({web3:{}}).web3.journal.map(({balance,nfts,pending},step)=>({balance,nfts,pending,step}));
 assert.equal(analyze({web3:{observed:perfect}}).findings.length,0);
});

test('offline ledger refuses provider URLs, keys, real accounts and unbounded steps; unresolved transactions stay open',()=>{
 const tx={action:'interrupt',id:'demo-test',coins:1,nft:'demo-item'};
 const web3={steps:[{action:'connect'},tx,{...tx,coins:5}]};
 const result=analyze({web3});
 assert.ok(result.findings.some(x=>x.id==='web3.unsynced'));
 assert.ok(result.findings.some(x=>x.id==='web3.conflict.2'));
 assert.equal(result.summary.receipts,1);
 for(const invalid of [{provider:'https://invalid.example'},{key:'never'},{account:'owner'},
   {steps:[{...tx,nft:'123'}]},{steps:Array(257).fill(tx)}])
   assert.throws(()=>analyze({web3:invalid}));
});
