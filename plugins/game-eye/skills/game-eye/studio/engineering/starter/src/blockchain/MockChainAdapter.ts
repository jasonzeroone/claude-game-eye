import type {GameNFT,IChainAdapter,Inventory,Lock} from './IChainAdapter.ts';

import {Rejected,requireItems,sameQuote} from './IChainAdapter.ts';
import type {Quote,Sink,Transaction} from './IChainAdapter.ts';

export class MockChainAdapter implements IChainAdapter {
  private quotes=new Map<string,Quote>();
  private receipts=new Map<string,Transaction>();
  private serial=0;
  private loseReply=false;
  loseNextReply(){this.loseReply=true}
  readonly mode='mock';
  private owner='guest';
  private credits=100;
  private items:GameNFT[]=[
    {id:'scout',name:'Dune scout',owner:this.owner,isLocked:false,locks:[],passes:['dunes'],
      traits:{color:'#53bbaa',speedMultiplier:1.15,attackPower:14,critChance:0.1,
        trailParticles:4,element:'wind',weapon:'spear',durability:55}},
    {id:'guardian',name:'Sun guardian',owner:this.owner,isLocked:true,locks:['listed'],passes:['docks'],
      traits:{color:'#d6885d',speedMultiplier:0.95,attackPower:22,hitboxScale:1.08,element:'fire',weapon:'sword'}},
    {id:'ore',name:'Amber shard',owner:this.owner,isLocked:false,locks:[],passes:[],traits:{element:'earth'}}
  ];
  setLocks(id:string,locks:Lock[]){
    const item=this.items.find(i=>i.id===id);
    if(!item)throw Error('Missing test item');
    item.locks=locks.slice(); item.isLocked=locks.length>0;
  }
  async quote(action:Sink,assetIds:string[]){
    requireItems(this.snapshot(),action,assetIds);
    const rates={repair:4,craft:8,burn:1,open:3,prestige:20};
    const now=Date.now();
    for(const [key,q] of this.quotes)if(q.expiresAt<=now)this.quotes.delete(key);
    const quote={owner:this.owner,quoteId:'mock-'+(++this.serial),action,assetIds:assetIds.slice(),
      cost:rates[action],symbol:'SHARD',expiresAt:now+30000};
    this.quotes.set(quote.quoteId,quote);
    return structuredClone(quote);
  }
  async receipt(quoteId:string):Promise<Transaction>{
    return structuredClone(this.receipts.get(quoteId)??{id:quoteId,status:'unknown'});
  }
  async execute(quote:Quote):Promise<Transaction>{
    const q=this.quotes.get(quote.quoteId);
    if(!q||!sameQuote(q,quote))throw new Rejected('Unknown or altered quote');
    if(this.receipts.has(q.quoteId))return this.receipt(q.quoteId);
    if(q.expiresAt<=Date.now()||q.cost>this.credits)throw new Rejected('Quote expired or insufficient funds');
    const [item,...materials]=requireItems(this.snapshot(),q.action,q.assetIds);
    this.credits-=q.cost;
    switch(q.action){
      case 'repair':item.traits.durability=100;break;
      case 'craft':
        item.traits.attackPower=Math.min(25,Number(item.traits.attackPower??10)+1);
        this.items=this.items.filter(i=>!materials.includes(i));
        break;
      case 'burn':this.items=this.items.filter(i=>i!==item);break;
      case 'prestige':item.traits.prestige=Number(item.traits.prestige??0)+1;break;
      case 'open':this.items.push({id:'reward-'+q.quoteId,owner:this.owner,name:'Supply pack reward',
        isLocked:false,locks:[],passes:[],traits:{element:'water',color:'#6db4d8'}});break;
    }
    this.receipts.set(q.quoteId,{id:q.quoteId,status:'confirmed'});
    if(this.loseReply){this.loseReply=false;throw Error('Synthetic lost reply')}
    return this.receipt(q.quoteId);
  }
  private snapshot(){return {owner:this.owner,balance:this.credits,items:this.items}}
  async connect(){return this.owner}
  async inventory():Promise<Inventory>{
    return structuredClone(this.snapshot());
  }
}
