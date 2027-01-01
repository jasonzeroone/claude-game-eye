import {eligible,Rejected,requireItems} from './IChainAdapter.ts';
import type {GameNFT,IChainAdapter,Quote,Sink,Transaction} from './IChainAdapter.ts';
import {hydrate,difference} from './TraitHydrator.ts';

export class LoadoutHUD {
  private chain:IChainAdapter;
  private owner='';
  private equipped?:GameNFT;
  items:GameNFT[]=[];
  balance=0;
  private current?:Quote;
  private inFlight=false;
  private revision=0;
  private phase:'idle'|'preparing'|'preview'|'pending'|'confirmed'|'rejected'|'unknown'='idle';
  get status(){return this.phase}
  get quote(){return this.current&&structuredClone(this.current)}
  async prepare(action:Sink,assetIds:string[]){
    if(['pending','preparing','unknown'].includes(this.status))throw Error('Resolve current request first');
    this.phase='preparing';
    this.current=undefined;
    try{
      const ids=assetIds.slice();
      await this.refresh();
      requireItems({owner:this.owner,items:this.items,balance:this.balance},action,ids);
      const quote=await this.chain.quote(action,ids);
      if(quote.owner!==this.owner||quote.action!==action||JSON.stringify(quote.assetIds)!==JSON.stringify(ids)||
        !Number.isSafeInteger(quote.cost)||quote.cost<=0||quote.cost>this.balance||
        !Number.isSafeInteger(quote.expiresAt)||quote.expiresAt<=Date.now()||!quote.quoteId||!quote.symbol)
        throw new Rejected('Quote invalid, expired or exceeds balance');
      this.current=structuredClone(quote);
      this.phase='preview';
      return structuredClone(quote);
    }catch(error){this.phase='rejected';throw error}
  }
  cancel(){
    if(this.status!=='preview')throw Error('Only a preview can be cancelled');
    this.phase='idle';this.current=undefined;
  }
  async confirm(){
    if(this.phase!=='preview'||!this.current)throw Error('Review a preview first');
    this.phase='pending'; this.inFlight=true;
    try{
      if(this.current.expiresAt<=Date.now())throw new Rejected('Quote expired');
      return await this.finish(await this.chain.execute(structuredClone(this.current)));
    }catch(error){
      this.phase=error instanceof Rejected?'rejected':'unknown';
      throw error;
    }finally{this.inFlight=false}
  }
  async recover(){
    if(this.inFlight||!this.current||!['unknown','pending'].includes(this.phase))throw Error('No outstanding receipt');
    this.inFlight=true;
    try{return await this.finish(await this.chain.receipt(this.current.quoteId))}
    finally{this.inFlight=false}
  }
  private async finish(tx:Transaction){
    this.phase=tx.status;
    if(tx.status==='confirmed'){
      try{await this.refresh()}catch{/* The receipt stays confirmed if the inventory refresh fails. */}
    }
    return tx;
  }
  constructor(chain:IChainAdapter){this.chain=chain}
  async refresh(){
    const revision=++this.revision;
    try{
      const {items,balance,owner}=await this.chain.inventory();
      if(this.revision!==revision)throw Error('Inventory request superseded');
      this.items=items;
      this.equipped=owner===this.owner?structuredClone(items.find(i=>i.id===this.equipped?.id&&eligible(i,owner))):undefined;
      this.owner=owner;this.balance=balance;
    }catch(error){
      if(this.revision===revision){
        this.items=[];this.owner='';this.balance=0;this.equipped=undefined;
      }
      throw error;
    }
  }
  get loadout(){return hydrate(this.equipped)}
  preview(item:GameNFT){
    const {stats,visual}=hydrate(item);
    return {stats,visual,diff:difference(stats,this.loadout.stats),
      canEquip:eligible(item,this.owner),badge:item.isLocked?'Locked · '+item.locks.join(', '):
        item.owner!==this.owner?'Not owned':item.id===this.equipped?.id?'Equipped':'Available'};
  }
  async equip(id:string){
    await this.refresh();
    const item=this.items.find(i=>i.id===id);
    if(!item||!eligible(item,this.owner))throw Error('Item missing, not owned or locked');
    const preview=this.preview(item);
    this.equipped=structuredClone(item);
    return preview;
  }
  async canEnter(zone:string){
    await this.refresh();
    return this.items.some(i=>eligible(i,this.owner)&&i.passes.includes(zone));
  }
}
