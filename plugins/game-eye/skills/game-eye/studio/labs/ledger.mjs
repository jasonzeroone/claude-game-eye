import {count} from '../balance.mjs';

const reward={id:'demo-quest',coins:10,nft:'demo-badge'};
const standard=[
  {action:'connect'},
  {action:'reject',...reward},
  {action:'interrupt',...reward},
  {action:'outage'},
  {action:'restart'},
  {action:'connect'},
  {action:'sync'},
  {action:'restore'},
  {action:'sync'},
  {action:'submit',...reward}
];
function label(value) {
  if(typeof value!=='string'||!/^demo-[a-z][a-z0-9-]{0,38}$/.test(value))
    throw Error('Use demo-prefixed synthetic identifiers only');
  return value;
}
function fields(value,allowed) {
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!allowed.includes(k)))
    throw Error('Unexpected field in offline ledger plan');
}
const transaction=row=>({id:label(row.id),coins:count(row.coins,0,100000,'reward size'),
  ...(row.nft!==undefined&&{nft:label(row.nft)})});
const snapshot=state=>({balance:state.balance,nfts:[...state.nfts].sort(),pending:state.pending.length});

// Network, signer, persistence and clock dependencies are deliberately absent.
// A JSON round trip simulates a game process restart with durable client state.
export function exerciseLedger(input,report){
  fields(input,['steps','observed']);
  const {steps=standard,observed}=input;
  const issue=(id,title,detail,severity='error')=>report.findings.push({id,severity,title,detail});
  if(!Array.isArray(steps)||!steps.length||steps.length>256)throw Error('Expected 1–256 synthetic actions');
  const committed=new Map(),journal=[];
  let available=true,connected=false,duplicatesBlocked=0,recovered=0;
  let game={balance:0,nfts:[],pending:[],applied:[]};
  let durable=JSON.stringify(game);
  function sync(){
    for(const id of game.pending) {
      const receipt=committed.get(id);
      if(!receipt||game.applied.includes(id))continue;
      game.balance+=receipt.coins;
      if(receipt.nft)game.nfts.push(receipt.nft);
      game.applied.push(id);
    }
    game.pending=game.pending.filter(id=>!game.applied.includes(id));
    durable=JSON.stringify(game);
  }
  function act(row){
    const {action}=row;
    const claim=['submit','interrupt','reject'].includes(action);
    fields(row,claim?['action','id','coins','nft']:['action']);
    const tx=claim?transaction(row):null;
    switch(action){
      case 'connect': connected=true;return 'connected';
      case 'disconnect': connected=false;return 'disconnected';
      case 'outage': available=false;return 'offline';
      case 'restore': available=true;return 'online';
      case 'restart': game=JSON.parse(durable);connected=false;return 'restarted';
    }
    if(!claim && action!=='sync')throw Error('Unknown synthetic action');
    if(!connected)return 'disconnected';
    if(action==='reject')return 'rejected';
    if(!available)return 'unavailable';
    if(action==='sync') {
      const before=game.pending.length;
      sync(); recovered+=before-game.pending.length;
      return 'synced';
    }
    if(committed.has(tx.id)){
      if(JSON.stringify(committed.get(tx.id))!==JSON.stringify(tx))return 'conflict';
      duplicatesBlocked++;
      return 'duplicate';
    }
    if(tx.nft&&[...committed.values()].some(old=>old.nft===tx.nft))return 'conflict';
    game.pending.push(tx.id);
    durable=JSON.stringify(game);
    committed.set(tx.id,tx);
    if(action==='interrupt')return 'interrupted';
    sync();
    return 'confirmed';
  }
  for(const step of steps){
    const outcome=act(step);
    if(outcome==='conflict')issue('web3.conflict.'+journal.length,'Conflicting reward rejected',
      'Check reused receipt IDs or unique item IDs at step '+journal.length+'.');
    journal.push({action:step.action,outcome,connected,available,...snapshot(game)});
  }
  const final=snapshot(game);
  if(final.pending)issue('web3.unsynced','Unconfirmed game rewards',
    'The test ended with '+final.pending+' pending receipt(s). Reconnect and sync.');
  if(observed!==undefined) {
    if(!Array.isArray(observed)||observed.length>steps.length)throw Error('Invalid ledger trace length');
    const seen=new Set();
    for(const row of observed){
      fields(row,['step','balance','nfts','pending']);
      const i=count(row.step,0,steps.length-1,'trace step');
      if(seen.has(i))throw Error('Duplicate ledger trace checkpoint');
      seen.add(i);
      count(row.balance,0,Number.MAX_SAFE_INTEGER,'observed balance');
      count(row.pending,0,10000,'pending receipts');
      if(!Array.isArray(row.nfts)||row.nfts.length>512)throw Error('Expected a synthetic inventory');
      const target=journal[i];
      if(row.balance!==target.balance)issue('web3.balance.'+i,'Unexpected reward balance',
        'Step '+i+' expected '+target.balance+' coins and measured '+row.balance+'. Check double credit and missing grants.');
      if(row.pending!==target.pending)issue('web3.pending.'+i,'Pending receipt mismatch',
        'Inspect durable recovery at step '+i+'.');
      if(JSON.stringify(row.nfts.map(label).sort())!==JSON.stringify(target.nfts))
        issue('web3.nfts.'+i,'NFT inventory mismatch','Check duplicate, missing and stale assets at step '+i+'.');
    }
    if(seen.size!==steps.length)issue('unverified.web3.checkpoints','Incomplete test trace',
      'Observed '+seen.size+' of '+steps.length+' test checkpoints.','warning');
    report.summary.observedSteps=seen.size;
  }
  Object.assign(report.summary,{ledgerSteps:steps.length,receipts:committed.size,recovered,duplicatesBlocked});
  report.limitations.push('Synthetic ledger only. Restart reloads serialized state in memory. No live account, key, transaction or provider is used.');
  return {account:'demo-player',journal,final};
}
