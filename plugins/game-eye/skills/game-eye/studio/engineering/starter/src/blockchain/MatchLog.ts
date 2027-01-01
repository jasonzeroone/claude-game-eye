import type {Chain} from './IChainAdapter.ts';

export interface Match {
  owner:string;
  matchId:string;
  chain:Chain;
  network:string;
  build:string;
  seed:number;
  equippedAssetIds:string[];
  durationSec:number;
}
export interface Input {tick:number;action:string;value:number}
export interface Summary extends Match {actionHash:string}

const valid=(s:unknown)=>typeof s==='string'&&/^[A-Za-z0-9_.:-]{1,300}$/.test(s);
export async function summarize(match:Match,inputs:Input[]):Promise<Summary>{
  const {owner,matchId,chain,network,build,seed,durationSec}=match;
  if(![owner,matchId,network].every(valid)||!['mock','wax','evm','solana'].includes(chain)||
    typeof build!=='string'||!/^[a-f0-9]{64}$/.test(build)||!Number.isSafeInteger(seed)||seed<0||seed>0xffffffff||
    !Number.isFinite(durationSec)||durationSec<=0||durationSec>86400||
    !Array.isArray(match.equippedAssetIds)||match.equippedAssetIds.length>128||
    !match.equippedAssetIds.every(valid)||new Set(match.equippedAssetIds).size!==match.equippedAssetIds.length||
    !Array.isArray(inputs)||inputs.length<1||inputs.length>100000)throw Error('Invalid match checkpoint');
  const equippedAssetIds=match.equippedAssetIds.slice();
  const canonical=inputs.map(({tick,action,value},i)=>{
    if(!Number.isSafeInteger(tick)||tick<0||i>0&&tick<inputs[i-1].tick||
       !valid(action)||!Number.isFinite(value)||Math.abs(value)>1)throw Error('Invalid match input');
    return [tick,action,value];
  });
  const bytes=new TextEncoder().encode(JSON.stringify(['game-eye.input.v1',canonical]));
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  const actionHash=Array.from(hash,x=>x.toString(16).padStart(2,'0')).join('');
  return {owner,matchId,chain,network,build,seed,equippedAssetIds,durationSec,actionHash};
}
