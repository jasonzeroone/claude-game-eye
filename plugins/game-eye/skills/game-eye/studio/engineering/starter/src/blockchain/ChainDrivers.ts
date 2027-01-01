import {Rejected,requireItems,sameQuote} from './IChainAdapter.ts';
import type {Chain,GameNFT,Inventory,IChainAdapter,Lock,Quote,Sink,Transaction} from './IChainAdapter.ts';

type Session={owner:string;network:string};
type Binding=Session&{mode:Exclude<Chain,'mock'>};
type Metadata={name?:string;attributes?:Array<{trait_type:string;value:unknown}>;image?:string};
type WaxAsset={asset_id:string;owner:string;data:Record<string,unknown>};
type EvmAsset={contract:string;tokenId:string;owner:string;metadata:Metadata};
type SolanaAsset={id:string;ownership:{owner:string;frozen:boolean;delegated:boolean};content:{metadata:Metadata}};
type AssetState<T>={asset:T;locks:Record<'listed'|'staked'|'delegated'|'frozen',boolean>;passes?:string[]};

// The host owns SDK configuration and authoritative game contract bindings.
export interface ChainTransport<T> {
  connect():Promise<Session>;
  session():Promise<Session>;
  assets(binding:Binding):Promise<AssetState<T>[]>;
  balance(binding:Binding):Promise<number>;
  quote(request:Binding&{action:Sink;assetIds:string[]}):Promise<Quote>;
  submit(request:Binding&{quote:Quote}):Promise<Transaction>;
  receipt(request:Binding&{quoteId:string}):Promise<Transaction>;
}

function label(value:unknown){
  if(typeof value!=='string'||!value||value.length>300||/[\x00-\x1f\x7f]/.test(value))
    throw new Rejected('Invalid provider identifier');
  return value;
}
function normalized(m:Metadata){
  const attrs=m.attributes??[];
  if(!Array.isArray(attrs)||attrs.length>128)throw new Rejected('Invalid NFT metadata');
  return {...Object.fromEntries(attrs.map(a=>[label(a.trait_type),a.value])),name:m.name,image:m.image};
}
function transaction(tx:Transaction,quoteId:string){
  if(tx?.id!==quoteId)throw Error('Unexpected receipt ID');
  if(!['confirmed','pending','unknown','rejected'].includes(tx.status))throw Error('Unknown receipt status');
  return {id:label(tx.id),status:tx.status};
}
type Fields={id:string;owner:string;traits:Record<string,unknown>;extra?:Lock[]};
abstract class Driver<T> implements IChainAdapter {
  abstract readonly mode:Binding['mode'];
  private transport:ChainTransport<T>;
  private network:string;
  private owner='';
  private quotes=new Map<string,Quote>();
  private submitted=new Map<string,string>();
  constructor(network:string,transport:ChainTransport<T>){
    if(!transport)throw Error('Explicit provider transport required');
    this.transport=transport; this.network=label(network);
  }
  protected abstract fields(asset:T):Fields;
  async connect(){
    const auth=await this.transport.connect();
    if(auth.network!==this.network)throw new Rejected('Unexpected network');
    this.owner=label(auth.owner);
    return this.owner;
  }
  private async binding():Promise<Binding>{
    if(!this.owner)throw new Rejected('Connect explicitly first');
    const {owner,network}=await this.transport.session();
    if(owner!==this.owner||network!==this.network)throw new Rejected('Wallet session changed');
    return {owner,network,mode:this.mode};
  }
  async inventory():Promise<Inventory>{
    const binding=await this.binding();
    const [rows,balance]=await Promise.all([this.transport.assets({...binding}),this.transport.balance({...binding})]);
    if(!Array.isArray(rows)||rows.length>10000||!Number.isSafeInteger(balance)||balance<0)
      throw new Rejected('Invalid inventory or balance');
    const ids=new Set<string>();
    const items=rows.map((row):GameNFT=>{
      const {id,owner,traits,extra=[]}=this.fields(row.asset);
      if(ids.has(id))throw new Rejected('Duplicate inventory ID');
      ids.add(label(id));
      const locks=new Set<Lock>(extra);
      for(const key of ['listed','staked','frozen','delegated'] as const){
        if(row.locks?.[key]===true)locks.add(key);
        else if(row.locks?.[key]!==false)locks.add('unknown');
      }
      return {id,owner:label(owner),isLocked:locks.size>0,locks:[...locks],traits:structuredClone(traits),
        name:typeof traits.name==='string'?traits.name.slice(0,120):id,
        media:typeof traits.image==='string'?traits.image:undefined,
        passes:Array.isArray(row.passes)?row.passes.map(label):[]};
    });
    if((await this.binding()).owner!==binding.owner)throw new Rejected('Inventory session changed');
    return {owner:binding.owner,items,balance};
  }
  async quote(action:Sink,assetIds:string[]){
    const ids=assetIds.slice();
    const inventory=await this.inventory();
    requireItems(inventory,action,ids);
    const binding=await this.binding();
    if(binding.owner!==inventory.owner)throw new Rejected('Owner changed');
    const q=await this.transport.quote({...binding,action,assetIds:ids.slice()});
    const now=Date.now();
    for(const [key,old] of this.quotes)if(old.expiresAt<=now)this.quotes.delete(key);
    if(this.quotes.has(label(q.quoteId))||this.submitted.has(q.quoteId)||!label(q.symbol)||
      !Number.isSafeInteger(q.expiresAt)||q.expiresAt<=now||q.expiresAt>now+300000||
      !Number.isSafeInteger(q.cost)||q.cost<=0||q.cost>inventory.balance||
      !sameQuote(q,{...q,owner:binding.owner,assetIds:ids,action}))throw new Rejected('Invalid DEX quote');
    const copy={owner:binding.owner,assetIds:ids,action,cost:q.cost,symbol:q.symbol,expiresAt:q.expiresAt,quoteId:q.quoteId};
    this.quotes.set(copy.quoteId,copy);
    return structuredClone(copy);
  }
  async execute(candidate:Quote){
    const quote=this.quotes.get(candidate.quoteId);
    if(!quote||!sameQuote(candidate,quote))throw new Rejected('Review a current quote first');
    let state:Inventory,binding:Binding;
    try{
      state=await this.inventory();
      binding=await this.binding();
    }catch(error){
      // A concurrent execution may have submitted this quote while the reads were pending.
      if(this.submitted.has(quote.quoteId)||error instanceof Rejected)throw error;
      throw new Rejected('Could not verify inventory or wallet session before submission',{cause:error});
    }
    if(state.owner!==quote.owner||binding.owner!==quote.owner)throw new Rejected('Owner changed');
    if(this.submitted.has(quote.quoteId))return this.receipt(quote.quoteId);
    requireItems(state,quote.action,quote.assetIds);
    if(quote.expiresAt<=Date.now()||quote.cost>state.balance)throw new Rejected('Expired quote or insufficient funds');
    this.submitted.set(quote.quoteId,quote.owner);
    return transaction(await this.transport.submit({...binding,quote:structuredClone(quote)}),quote.quoteId);
  }
  async receipt(quoteId:string){
    const binding=await this.binding();
    const owner=this.submitted.get(quoteId);
    if(owner!==undefined&&owner!==binding.owner)throw new Rejected('Wrong receipt owner');
    return transaction(await this.transport.receipt({...binding,quoteId:label(quoteId)}),quoteId);
  }
}
export class WaxChainAdapter extends Driver<WaxAsset> {
  readonly mode='wax';
  protected fields(a:WaxAsset){return {id:a.asset_id,owner:a.owner,traits:a.data}}
}
export class EvmChainAdapter extends Driver<EvmAsset> {
  readonly mode='evm';
  protected fields(a:EvmAsset){
    return {id:label(a.contract).toLowerCase()+':'+label(a.tokenId),owner:a.owner,traits:normalized(a.metadata)};
  }
}
export class SolanaChainAdapter extends Driver<SolanaAsset> {
  readonly mode='solana';
  protected fields(a:SolanaAsset){
    const extra:Lock[]=[];
    for(const key of ['frozen','delegated'] as const)if(a.ownership[key]!==false)extra.push(key);
    return {id:a.id,owner:a.ownership.owner,traits:normalized(a.content.metadata),extra};
  }
}
