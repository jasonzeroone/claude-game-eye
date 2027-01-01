export type Chain = 'mock'|'wax'|'evm'|'solana';
export type Lock = 'listed'|'staked'|'frozen'|'delegated'|'locked'|'unknown';
export interface GameNFT {
  id: string;
  owner: string;
  name: string;
  isLocked: boolean;
  locks: Lock[];
  traits: Record<string, unknown>;
  media?: string;
  passes: string[];
}
export interface Inventory { owner:string; items:GameNFT[]; balance:number }
export type Sink='repair'|'open'|'craft'|'burn'|'prestige';
export interface Quote {
  owner:string;
  action:Sink;
  assetIds:string[];
  cost:number;
  symbol:string;
  expiresAt:number;
  quoteId:string;
}
export interface Transaction {
  id:string;
  status:'confirmed'|'rejected'|'pending'|'unknown';
}
export class Rejected extends Error {}
export function requireItems(snapshot:Inventory,action:Sink,assetIds:string[]){
  if(!['repair','open','craft','burn','prestige'].includes(action)||
    !Array.isArray(assetIds)||assetIds.length<1||assetIds.length>(action==='craft'?8:1)||
    new Set(assetIds).size!==assetIds.length)throw new Rejected('Invalid utility action');
  return assetIds.map(id=>{
    const item=snapshot.items.find(i=>i.id===id);
    if(!item||!eligible(item,snapshot.owner))throw new Rejected('Item missing, not owned or locked');
    return item;
  });
}
export function sameQuote(a:Quote,b:Quote){
  return a.owner===b.owner&&a.action===b.action&&a.symbol===b.symbol&&a.cost===b.cost&&
    a.quoteId===b.quoteId&&a.expiresAt===b.expiresAt&&JSON.stringify(a.assetIds)===JSON.stringify(b.assetIds);
}
export interface IChainAdapter {
  readonly mode:Chain;
  connect():Promise<string>;
  inventory():Promise<Inventory>;
  quote(action:Sink,assetIds:string[]):Promise<Quote>;
  execute(quote:Quote):Promise<Transaction>;
  receipt(quoteId:string):Promise<Transaction>;
}

export function eligible(item:GameNFT,owner:string):boolean {
  return !!owner&&item.owner===owner&&item.isLocked===false&&item.locks?.length===0;
}
