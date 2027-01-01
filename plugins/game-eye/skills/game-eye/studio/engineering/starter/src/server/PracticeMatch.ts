/// <reference path="./core.d.ts" />
// Server-only demonstration. All rewards are local observations with no monetary value.
import {createGame} from '../core/game.mjs';
import {CheckpointVerifier,verifyVoucher} from '../blockchain/CheckpointVerifier.ts';
import type {Voucher} from '../blockchain/CheckpointVerifier.ts';
import {summarize} from '../blockchain/MatchLog.ts';
import type {Summary,Input} from '../blockchain/MatchLog.ts';
import {MockChainAdapter} from '../blockchain/MockChainAdapter.ts';
import {LoadoutHUD} from '../blockchain/LoadoutHUD.ts';

interface Setup {
  matchId:string;
  build:string;
  seed:number;
  equippedAssetIds?:string[];
  privateKey:CryptoKey;
  reserve?:(matchId:string)=>Promise<boolean>;
}
export interface Submission {summary:Summary;inputs:Input[]}

async function replay(match:Summary,inputs:Input[]){
  const game=createGame({seed:match.seed});
  if(match.equippedAssetIds.length){
    const hud=new LoadoutHUD(new MockChainAdapter());
    game.setTraits((await hud.equip('scout')).stats);
  }
  const ticks=Math.round(match.durationSec*120);
  let i=0,x=0,y=0,jumpHeld=false,crossed=false;
  for(let tick=0;tick<ticks;tick++){
    let jumpPressed=false,attackJustPressed=false;
    while(i<inputs.length&&inputs[i].tick===tick){
      const {action,value}=inputs[i++];
      switch(action){
        case 'x':x=value;break;
        case 'y':y=value;break;
        case 'jump':jumpPressed=value===1;break;
        case 'held':jumpHeld=value===1;break;
        case 'attack':attackJustPressed=value===1;break;
      }
    }
    const state=game.step(1/120,{moveVector:{x,y},jumpHeld,jumpPressed,attackJustPressed});
    if(state.tick!==tick+1||!Number.isFinite(state.player.x))return null;
    if(state.player.hp>0&&state.player.x>=2.5)crossed=true;
  }
  return crossed?{won:true,reward:1}:null;
}
export class PracticeMatch {
  private setup:Setup;
  private observed?:Summary;
  private verifier:CheckpointVerifier;
  private reserved=false;
  private issued?:Voucher;
  private redeemed=false;
  constructor(setup:Setup){
    const ids=setup.equippedAssetIds??[];
    if(!Array.isArray(ids)||ids.length>1||ids.length===1&&ids[0]!=='scout')throw Error('Unsupported practice loadout');
    this.setup={...setup,equippedAssetIds:ids.slice()};
    this.verifier=new CheckpointVerifier({
      privateKey:setup.privateKey,
      load:async()=>this.observed??null,
      replay,
      reserve:async id=>{
        if(this.reserved)return false;
        this.reserved=true;
        return this.setup.reserve?(await this.setup.reserve(id))===true:true;
      }
    });
  }
  // Supply a separately recorded authoritative input stream and elapsed tick count.
  async observe(inputs:Input[],ticks:number){
    const {matchId,build,seed,equippedAssetIds=[]}=this.setup;
    if(this.observed||!Number.isInteger(ticks)||ticks<1||ticks>7200||!Array.isArray(inputs)||inputs.length>5*ticks)
      throw Error('Invalid practice checkpoint');
    const seen=new Set<string>();
    for(const {tick,action,value} of inputs){
      const key=tick+'-'+action;
      if(tick>=ticks||seen.has(key)||!['x','y','jump','held','attack'].includes(action)||
        !['x','y'].includes(action)&&value!==1&&value!==0)throw Error('Invalid practice input');
      seen.add(key);
    }
    const observation=await summarize({owner:'guest',chain:'mock',network:'local',matchId,build,
      seed,equippedAssetIds,durationSec:ticks/120},inputs);
    if(this.observed)throw Error('Practice checkpoint already closed');
    this.observed=observation;
  }
  async issue({summary,inputs}:Submission){
    const voucher=await this.verifier.issue('guest',summary,inputs);
    this.issued=structuredClone(voucher);
    return voucher;
  }
  async redeem(voucher:Voucher,publicKey:CryptoKey){
    const copy=structuredClone(voucher);
    if(!this.observed||!this.issued||this.issued.signature!==copy.signature||
      !await verifyVoucher(publicKey,copy,this.observed)||this.redeemed)throw Error('Invalid or spent practice voucher');
    this.redeemed=true;
    return {matchId:this.observed.matchId,owner:'guest',reward:this.issued.reward,mode:'mock',status:'redeemed'};
  }
}
