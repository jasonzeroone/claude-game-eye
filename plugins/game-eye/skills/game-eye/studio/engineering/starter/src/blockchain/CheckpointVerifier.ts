// Server only. Provide authenticated identity, independent game state and an atomic claim store.
import {summarize} from './MatchLog.ts';
import type {Summary,Input} from './MatchLog.ts';

interface Authority {
  privateKey:CryptoKey;
  load(matchId:string):Promise<Summary|null>;
  replay(match:Summary,actions:Input[]):Promise<{won:boolean;reward:number}|null>;
  reserve(matchId:string):Promise<boolean>;
}
export interface Voucher extends Summary {reward:number;expiresAt:number;signature:string}
function identity(s:Summary){
  return JSON.stringify([s.owner,s.matchId,s.chain,s.network,s.build,s.seed,s.equippedAssetIds,s.durationSec,s.actionHash]);
}
function message(s:Summary,reward:number,expiresAt:number){
  return new TextEncoder().encode(JSON.stringify(['game-eye.claim.v1',identity(s),reward,expiresAt]));
}
export class CheckpointVerifier {
  private authority:Authority;
  constructor(authority:Authority){
    if(authority.privateKey.type!=='private'||authority.privateKey.algorithm.name!=='Ed25519')
      throw Error('Expected server signing key');
    this.authority=authority;
  }
  async issue(authenticatedOwner:string,request:Summary,inputs:Input[]):Promise<Voucher>{
    if(!Array.isArray(inputs)||inputs.length>100000)throw Error('Invalid match size');
    const actions=inputs.map(({tick,action,value})=>({tick,action,value}));
    const submitted=identity(request);
    const summary=await summarize(request,actions);
    if(summary.owner!==authenticatedOwner||identity(summary)!==submitted)throw Error('Mismatched checkpoint');
    const stored=await this.authority.load(summary.matchId);
    if(!stored||identity(stored)!==submitted)throw Error('Missing or mismatched server checkpoint');
    const result=await this.authority.replay(structuredClone(summary),actions);
    if(!result||result.won!==true||!Number.isSafeInteger(result.reward)||result.reward<1)
      throw Error('Replay did not authorize a reward');
    const reward=result.reward,expiresAt=Date.now()+60000;
    const signature=await crypto.subtle.sign('Ed25519',this.authority.privateKey,message(summary,reward,expiresAt));
    if(!await this.authority.reserve(summary.matchId))throw Error('Match already claimed');
    return {...summary,reward,expiresAt,signature:btoa(String.fromCharCode(...new Uint8Array(signature)))};
  }
}
export async function verifyVoucher(key:CryptoKey,voucher:Voucher,expected:Summary,now=Date.now()){
  try{
    if(!Number.isSafeInteger(now)||!Number.isSafeInteger(voucher.expiresAt)||voucher.expiresAt<=now||
      !Number.isSafeInteger(voucher.reward)||voucher.reward<=0||identity(voucher)!==identity(expected)||
      typeof voucher.signature!=='string'||voucher.signature.length!==88)return false;
    const signature=Uint8Array.from(atob(voucher.signature),c=>c.charCodeAt(0));
    return await crypto.subtle.verify('Ed25519',key,signature,message(voucher,voucher.reward,voucher.expiresAt));
  }catch{return false}
}
