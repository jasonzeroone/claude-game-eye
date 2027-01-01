import {test} from 'node:test';
import assert from 'node:assert/strict';
const dir='../plugins/game-eye/skills/game-eye/studio/engineering/starter/src/blockchain/';
test('offline game starts immediately and equips owned unlocked items with clamped stats and rig fallbacks',async()=>{
 const {createChain}=await import(dir+'ChainFactory.ts');
 const {LoadoutHUD}=await import(dir+'LoadoutHUD.ts');
 const chain=createChain();
 const hud=new LoadoutHUD(chain);
 assert.equal(chain.mode,'mock');
 assert.equal(hud.status,'idle');
 assert.deepEqual(hud.items,[]);
 await hud.refresh();
 assert.ok(hud.balance>0);
 const scout=hud.items.find(i=>i.id==='scout');
 const locked=hud.items.find(i=>i.id==='guardian');
 assert.equal(hud.preview(locked).canEquip,false);
 assert.match(hud.preview(locked).badge,/listed/i);
 assert.equal(hud.preview({...scout,owner:'other'}).canEquip,false);
 await assert.rejects(hud.equip('guardian'),/locked/i);
 const preview=await hud.equip('scout');
 assert.equal(preview.stats.speedMultiplier,1.15);
 assert.equal(preview.diff.attackPower,4);
 assert.equal(preview.visual.layers.at(-1),'Weapon');
 assert.ok(preview.visual.sockets.socket_hand_R);
 assert.equal(await hud.canEnter('dunes'),true);
 assert.equal(await hud.canEnter('docks'),false);
});
test('live inventory changes remove locked equipment, and malformed traits cannot stretch collision volumes or emitters',async()=>{
 const {createChain}=await import(dir+'ChainFactory.ts');
 const {LoadoutHUD}=await import(dir+'LoadoutHUD.ts');
 const chain=createChain();
 const hud=new LoadoutHUD(chain);
 await hud.equip('scout');
 for(const lock of ['listed','staked','delegated','frozen']){
  chain.setLocks('scout',[lock]);
  assert.equal(await hud.canEnter('dunes'),false);
  assert.equal(hud.loadout.stats.attackPower,10);
  await assert.rejects(hud.equip('scout'),/locked/);
 }
 const {hydrate}=await import(dir+'TraitHydrator.ts');
 const {stats,visual}=hydrate({traits:{speedMultiplier:'38',attackPower:Infinity,critChance:-7,hitboxScale:16,element:'url()',trailParticles:900,color:'#ff0000'}},true);
 assert.deepEqual(stats,{speedMultiplier:1.25,attackPower:10,critChance:0,hitboxScale:1.1,trailParticles:12,element:'neutral'});
 assert.notEqual(visual.color,'#ff0000');
 assert.ok(visual.layers.indexOf('Back/Cape')>visual.layers.indexOf('Body'));
});
test('only a confirmed, current, unmodified preview can debit once; repair, crafting and prestige change synthetic state',async()=>{
 const {createChain}=await import(dir+'ChainFactory.ts');
 const {LoadoutHUD}=await import(dir+'LoadoutHUD.ts');
 const chain=createChain();
 const hud=new LoadoutHUD(chain);
 const quote=await hud.prepare('repair',['scout']);
 assert.equal(quote.cost,4);
 assert.equal(quote.symbol,'SHARD');
 assert.equal(hud.status,'preview');
 await assert.rejects(chain.execute({...quote,cost:1}),/quote/i);
 const first=hud.confirm();
 assert.equal(hud.status,'pending');
 await assert.rejects(hud.confirm(),/preview/);
 const receipt=await first;
 assert.equal(receipt.status,'confirmed');
 assert.equal(hud.status,'confirmed');
 assert.equal(hud.balance,96);
 assert.equal(hud.items.find(i=>i.id==='scout').traits.durability,100);
 assert.deepEqual(await chain.execute(quote),receipt);
 assert.equal((await chain.inventory()).balance,96);
 await assert.rejects(hud.prepare('burn',['guardian']),/locked/);
 await hud.prepare('craft',['scout','ore']);
 await hud.confirm();
 assert.equal(hud.items.some(i=>i.id==='ore'),false);
 assert.equal(hud.items.find(i=>i.id==='scout').traits.attackPower,15);
 for(const action of ['prestige','open']){
  await hud.prepare(action,['scout']);
  await hud.confirm();
 }
 assert.equal(hud.items.find(i=>i.id==='scout').traits.prestige,1);
 assert.ok(hud.items.some(i=>i.id.startsWith('reward-')));
 const burn=await hud.prepare('burn',['scout']);
 hud.cancel();
 await assert.rejects(hud.confirm(),/preview/);
 assert.equal(hud.status,'idle');
 assert.ok(burn.quoteId);
});
test('rejecting a changed lock spends nothing; losing a reply after payment permits lookup only',async()=>{
 const {createChain}=await import(dir+'ChainFactory.ts');
 const {LoadoutHUD}=await import(dir+'LoadoutHUD.ts');
 const chain=createChain(),hud=new LoadoutHUD(chain);
 await hud.prepare('burn',['scout']);
 chain.setLocks('scout',['frozen']);
 await assert.rejects(hud.confirm(),/locked/);
 assert.equal(hud.status,'rejected');
 assert.equal((await chain.inventory()).balance,100);
 chain.setLocks('scout',[]);
 chain.loseNextReply();
 await hud.prepare('burn',['scout']);
 await assert.rejects(hud.confirm(),/reply/);
 assert.equal(hud.status,'unknown');
 await assert.rejects(hud.prepare('burn',['ore']),/Resolve/);
 await assert.rejects(hud.confirm(),/preview/);
 assert.equal((await hud.recover()).status,'confirmed');
 assert.equal(hud.balance,99);
 assert.equal(await hud.canEnter('dunes'),false);
});
test('WAX, EVM and Solana drivers normalize identities, require locks and recheck the selected network before submit',async()=>{
 const {createChain}=await import(dir+'ChainFactory.ts');
 const {LoadoutHUD}=await import(dir+'LoadoutHUD.ts');
 assert.throws(()=>createChain({mode:'other'}),/chain/i);
 assert.throws(()=>createChain({mode:'wax'}),/transport/i);
 for(const mode of ['wax','evm','solana']){
  const owner='test-owner',network='local-'+mode;
  const locks={listed:false,staked:false,delegated:false,frozen:false};
  const asset=mode==='wax'?{asset_id:'100',owner,data:{name:'Wood',attackPower:'12'}}:
   mode==='evm'?{contract:'0xgear',tokenId:'42',owner,metadata:{name:'Wood',attributes:[{trait_type:'attackPower',value:'12'}]}}:
   {id:'dash',ownership:{owner,frozen:false,delegated:false},content:{metadata:{name:'Wood',attributes:[{trait_type:'attackPower',value:12}]}}};
  const id={wax:'100',evm:'0xgear:42',solana:'dash'}[mode];
  let live=network,locked=false,writes=0,count=0;
  const transport={
   connect:async()=>({owner,network}),session:async()=>({owner,network:live}),
   assets:async()=>[{asset,locks:locked?{...locks,listed:true}:locks,passes:['forge']}],
   balance:async()=>30,quote:async({action,assetIds})=>({action,assetIds,owner,quoteId:'q'+(++count),symbol:'TST',cost:7,expiresAt:Date.now()+3000}),
   submit:async({quote})=>{writes++;assert.equal(quote.owner,owner);return {id:quote.quoteId,status:'confirmed'}},
   receipt:async({quoteId})=>({id:quoteId,status:'confirmed'})
  };
  const adapter=createChain({mode,network,transport});
  await assert.rejects(adapter.inventory(),/connect/i);
  await adapter.connect();
  const hud=new LoadoutHUD(adapter);
  assert.equal((await hud.equip(id)).stats.attackPower,12);
  const quote=await hud.prepare('repair',[id]);
  assert.equal(quote.cost,7);
  locked=true;
  await assert.rejects(hud.confirm(),/locked/);
  locked=false;
  await hud.prepare('repair',[id]);
  live='unexpected';
  await assert.rejects(hud.confirm(),/session/i);
  live=network;
  assert.equal(writes,0);
  const final=await hud.prepare('repair',[id]);
  assert.equal((await hud.confirm()).status,'confirmed');
  assert.equal((await adapter.execute(final)).status,'confirmed');
  assert.equal(writes,1);
  transport.assets=async()=>[{asset,locks:{listed:false}}];
  assert.equal((await adapter.inventory()).items[0].isLocked,true);
 }
});
for(const mode of ['wax','evm','solana'])test(mode+' allows retry after inventory failure but requires recovery after a lost submit reply',async()=>{
 const {createChain}=await import(dir+'ChainFactory.ts');
 const {LoadoutHUD}=await import(dir+'LoadoutHUD.ts');
 const {Rejected}=await import(dir+'IChainAdapter.ts');
 const owner='alice',network='offline';
 const asset=mode==='wax'?{asset_id:'12',owner,data:{}}:
  mode==='evm'?{contract:'gear',tokenId:'12',owner,metadata:{}}:
  {id:'12',ownership:{owner,frozen:false,delegated:false},content:{metadata:{}}};
 const id=mode==='evm'?'gear:12':'12';
 let offline=false,submits=0,quotes=0;
 const transport={
  connect:async()=>({owner,network}),session:async()=>({owner,network}),
  assets:async()=>{
   if(offline)throw Error('Inventory unavailable');
   return [{asset,locks:{listed:false,staked:false,delegated:false,frozen:false}}];
  },
  balance:async()=>12,
  quote:async()=>({quoteId:'q'+(++quotes),owner,action:'repair',assetIds:[id],cost:1,symbol:'T',expiresAt:Date.now()+10000}),
  submit:async()=>{submits++;throw Error('Submit reply lost')},
  receipt:async({quoteId})=>({id:quoteId,status:quoteId==='q2'?'confirmed':'unknown'})
 };
 const chain=createChain({mode,transport,network});
 await chain.connect();
 const hud=new LoadoutHUD(chain);
 await hud.prepare('repair',[id]);
 offline=true;
 await assert.rejects(hud.confirm(),Rejected);
 offline=false;
 assert.equal(submits,0);
 assert.equal(hud.status,'rejected');
 const pending=await hud.prepare('repair',[id]);
 await assert.rejects(hud.confirm(),/reply lost/);
 assert.equal(hud.status,'unknown');
 await assert.rejects(hud.prepare('repair',[id]),/Resolve/);
 offline=true;
 await assert.rejects(chain.execute(pending),error=>!(error instanceof Rejected)&&error.message==='Inventory unavailable');
 offline=false;
 assert.equal((await hud.recover()).status,'confirmed');
 assert.equal(submits,1);
});
test('server replays a match before signing once and binds vouchers to the owner, build and chain',async()=>{
 const {summarize}=await import(dir+'MatchLog.ts');
 const {CheckpointVerifier,verifyVoucher}=await import(dir+'CheckpointVerifier.ts');
 const {publicKey,privateKey}=await crypto.subtle.generateKey('Ed25519',false,['sign','verify']);
 const session={matchId:'match-1',owner:'guest',chain:'mock',network:'test',build:'a'.repeat(64),
  seed:34,equippedAssetIds:['scout'],durationSec:8};
 const actions=[{tick:60,action:'jump',value:1},{tick:128,action:'attack',value:1}];
 const summary=await summarize(session,actions);
 assert.equal(summary.actionHash.length,64);
 const used=new Set();
 const server=new CheckpointVerifier({
  privateKey,load:async()=>({...session,actionHash:summary.actionHash}),
  replay:async(_game,log)=>log.length===2?{won:true,reward:5}:null,
  reserve:async id=>{if(used.has(id))return false;used.add(id);return true}
 });
 await assert.rejects(server.issue('guest',summary,actions.slice(0,1)),/checkpoint/);
 await assert.rejects(server.issue('other',summary,actions),/checkpoint/);
 await assert.rejects(server.issue('guest',{...summary,equippedAssetIds:['guardian']},actions),/checkpoint/);
 await assert.rejects(server.issue('guest',{...summary,seed:9},actions),/checkpoint/);
 const [a,b]=await Promise.allSettled([server.issue('guest',summary,actions),server.issue('guest',summary,actions)]);
 const vouchers=[a,b].filter(x=>x.status==='fulfilled').map(x=>x.value);
 assert.equal(vouchers.length,1);
 const v=vouchers[0];
 assert.equal(v.reward,5);
 assert.ok(await verifyVoucher(publicKey,v,summary));
 assert.equal(await verifyVoucher(publicKey,{...v,reward:8},summary),false);
 assert.equal(await verifyVoucher(publicKey,v,{...summary,network:'other'}),false);
 assert.equal(await verifyVoucher(publicKey,v,summary,v.expiresAt),false);
});
test('IPFS and Arweave media fall back after timeout, reject traversal, and cache approved bitmaps without blocking play',async()=>{
 const {MediaResolver}=await import(dir+'MediaResolver.ts');
 const calls=[],png=Uint8Array.of(137,80,78,71,13,10,26,10);
 const options={ipfs:['https://slow.invalid/ipfs/','https://second.invalid/ipfs/'],ar:['https://ar.invalid/'],timeoutMs:40};
 const resolver=new MediaResolver(options,(url,init)=>{
   calls.push(url);
   assert.equal(init.credentials,'omit');
   assert.equal(init.redirect,'error');
   if(url.includes('slow.'))return new Promise(()=>{});
   return Promise.resolve(new Response(png,{headers:{'content-type':'image/png'}}));
 });
 const asset='ipfs://Qm'+'a'.repeat(44)+'/spear.png';
 const [one,two]=await Promise.all([resolver.load(asset),resolver.load(asset)]);
 assert.equal(one,two);
 assert.equal(one.type,'image/png');
 assert.equal(await resolver.load(asset),one);
 assert.equal(calls.length,2);
 assert.ok(await resolver.load('ar://'+'t'.repeat(43)));
 assert.equal(calls.at(-1),'https://ar.invalid/'+'t'.repeat(43));
 for(const url of ['file:///tmp/gear',asset+'/../secret',asset+'?a',asset+'/%2e%2e/x'])assert.equal(await resolver.load(url),null);
 assert.equal(calls.length,3);
 const unavailable=new MediaResolver(options,async()=>new Response('unavailable',{status:503}));
 assert.equal(await unavailable.load(asset),null);
});
test('a mismatched wallet receipt remains unresolved until the original owner presents the approved quote ID',async()=>{
 const {createChain}=await import(dir+'ChainFactory.ts');
 const {LoadoutHUD}=await import(dir+'LoadoutHUD.ts');
 let owner='alice',calls=0;
 const transport={
  connect:async()=>({owner,network:'offline'}),session:async()=>({owner,network:'offline'}),
  assets:async()=>[{asset:{asset_id:'12',owner,data:{}},locks:{listed:false,staked:false,delegated:false,frozen:false}}],
  balance:async()=>12,
  quote:async()=>({quoteId:'repair-1',owner,action:'repair',assetIds:['12'],cost:1,symbol:'T',expiresAt:Date.now()+10000}),
  submit:async()=>{calls++;return {id:'another-quote',status:'confirmed'}},
  receipt:async()=>({id:'repair-1',status:'confirmed'})
 };
 const chain=createChain({mode:'wax',transport,network:'offline'});
 await chain.connect();
 const hud=new LoadoutHUD(chain);
 await hud.prepare('repair',['12']);
 await assert.rejects(hud.confirm(),/receipt/);
 assert.equal(hud.status,'unknown');
 owner='other';await chain.connect();
 await assert.rejects(hud.recover(),/owner/i);
 owner='alice';await chain.connect();
 assert.equal((await hud.recover()).status,'confirmed');
 assert.equal(calls,1);
});
test('an older inventory response cannot undo a fresh lock, and offline errors clear restricted loadouts',async()=>{
 const {createChain}=await import(dir+'ChainFactory.ts');
 const {LoadoutHUD}=await import(dir+'LoadoutHUD.ts');
 const chain=createChain();
 const hud=new LoadoutHUD(chain);
 await hud.equip('scout');
 const old=await chain.inventory(),live=chain.inventory.bind(chain);
 let complete;
 chain.inventory=()=>new Promise(resolve=>{complete=resolve});
 const stale=hud.refresh();
 chain.inventory=live;
 chain.setLocks('scout',['listed']);
 await hud.refresh();
 complete(old);
 await assert.rejects(stale,/superseded/);
 assert.equal(hud.items.find(i=>i.id==='scout').isLocked,true);
 chain.setLocks('scout',[]);
 await hud.equip('scout');
 chain.inventory=async()=>{throw Error('Offline')};
 await assert.rejects(hud.canEnter('dunes'),/Offline/);
 assert.equal(hud.loadout.stats.attackPower,10);
 assert.equal(hud.balance,0);
});
