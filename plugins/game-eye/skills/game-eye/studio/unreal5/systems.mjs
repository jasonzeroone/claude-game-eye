import {digest} from '../context.mjs';
import {issue} from '../evidence.mjs';

const missing=s=>!s||s==='None';
export function systemReport(c,r,b={}){
  const limits={streamingFrames:30,emitters:32,lossPercent:0,...b};
  if(Object.values(limits).some(v=>!Number.isFinite(v)||v<0))throw Error('Expected nonnegative Unreal limits');
  const warn=(group,key,title,detail)=>{
    if(r.findings.length<1000)r.findings.push(issue(group+'.'+digest(key).slice(0,14),title,key+' · '+detail));
    else if(r.findings.length===1000)r.findings.push(issue('unverified.limit','Unreal finding limit','Split the level into smaller captures.'));
  };
  if(c.truncated||c.aiTruncated)warn('unverified','capture','Incomplete scene','Actor or Behavior Tree export reached a limit.');
  let peakPending=0,tailFrames=0,blockedFrames=0,transitions=0,previous;
  for(const frame of c.frames??[]){
    const pending=frame.pendingLevels>0||frame.partitionReady===false;
    if(pending){blockedFrames++;tailFrames++;}else tailFrames=0;
    peakPending=Math.max(peakPending,frame.pendingLevels??0);
    if(previous!==undefined&&previous!==frame.visibleLevels)transitions++;
    previous=frame.visibleLevels;
  }
  const waiting=(c.streaming??[]).filter(s=>s.requested&&!s.loaded).map(s=>s.asset);
  r.streaming={partitioned:c.partitioned,ready:c.partitionStreamingComplete,peakPending,blockedFrames,tailFrames,transitions,waiting};
  if(waiting.length||c.partitionStreamingComplete===false||tailFrames>limits.streamingFrames)
    warn('streaming',c.map,'Streaming still pending',tailFrames+' trailing samples, '+waiting.length+' requested levels missing. Check a longer run before diagnosing a stall.');
  if(c.partitioned&&c.partitionStreamingComplete==null)r.limitations.push('World Partition completion requires a running game world.');
  const network=r.network=c.network??{};
  if(network.standalone!==false)r.limitations.push('No networked session observed. Actor replication settings are configuration only.');
  else if(network.inLost==null||network.outLost==null)r.limitations.push('No NetDriver loss counters observed.');
  else if(Math.max(network.inLost,network.outLost)>limits.lossPercent)
    warn('packet',c.map,'Packet loss above budget',network.inLost+'% incoming, '+network.outLost+'% outgoing.');
  const trees=c.behaviorTrees??[];
  r.ai={trees,running:[]};
  for(const tree of trees){
    const keys=new Set((tree.keys??[]).map(k=>k.name.toLowerCase()));
    if(!tree.root)warn('tree',tree.asset,'Behavior Tree has no root','Assign a composite root.');
    for(const k of tree.keys??[])if(missing(k.type))
      warn('blackboard',tree.asset+' / '+k.name,'Missing Blackboard type','Inspect the key definition.');
    for(const n of tree.nodes??[]){
      if(n.children===0)warn('tree',tree.asset+' / '+n.name,'Empty composite','No children found.');
      for(const key of n.reads??[])if(!c.aiTruncated&&!keys.has(key.toLowerCase()))
        warn('blackboard',tree.asset+' / '+n.name+' / '+key,'Unknown Blackboard key','Check '+tree.blackboard+' and its parent.');
    }
  }
  r.abilities=[];r.niagara=[];r.replicated=[];
  let activeEmitters=0,naniteMeshes=0;
  for(const a of c.actors){
    const actor=a.id,net=a.net;
    if(net?.replicates){
      r.replicated.push({actor,...net});
      if(net.updateHz<=0)warn('replication',actor,'Nonpositive update rate','Review update frequency and dormancy.');
    }
    for(const item of a.components??[]){
      const key=actor+' / '+item.name;
      if(item.replicates&&net?.replicates===false)
        warn('replication',key,'Replication mismatch','Component replicates but its owner does not.');
      if(item.behaviorTree||item.blackboard)r.ai.running.push({actor,tree:item.behaviorTree,activeTask:item.activeTask,blackboard:item.blackboard});
      if(item.abilitySystem){
        r.abilities.push({actor,component:item.name,specs:item.abilities});
        if(!item.abilities||item.abilityTruncated)warn('unverified.abilities',key,'Incomplete Gameplay Ability System inventory','Check the plugin version and grant count.');
        for(const [i,spec] of (item.abilities??[]).entries()){
          if(missing(spec.ability)||!Number.isInteger(spec.level)||spec.level<0)
            warn('ability',key+' / '+i,'Invalid ability grant','Check the ability class and grant level.');
        }
      }
      if(item.nanite===true)naniteMeshes++;
      if(item.effect!=null||item.class==='NiagaraComponent'){
        const {name,effect,active,enabledEmitters,emitters}=item;
        r.niagara.push({actor,name,effect,active,enabledEmitters,emitters});
        if(!active)continue;
        if(missing(effect)||enabledEmitters===0)warn('niagara',key,'Silent Niagara system','Inspect asset and enabled emitters.');
        else if(Number.isInteger(enabledEmitters)&&enabledEmitters>0)activeEmitters+=enabledEmitters;
        else warn('unverified.niagara',key,'Unknown emitter count','No reflected emitter inventory.');
      }
    }
  }
  if(activeEmitters>limits.emitters)warn('emitters',c.map,'Niagara emitter budget exceeded',activeEmitters+' enabled on active components, budget '+limits.emitters+'.');
  Object.assign(r.summary,{trees:trees.length,abilitySystems:r.abilities.length,replicated:r.replicated.length,naniteMeshes,activeEmitters});
  if(!trees.length)r.limitations.push('No loaded project Behavior Trees.');
  if(!r.abilities.length)r.limitations.push('No reflected ability grants container.');
  if(r.abilities.length)r.limitations.push('Grant structure only. Activation, costs and cooldowns require gameplay evidence.');
  if(r.niagara.length)r.limitations.push('Emitter configuration does not measure live particles.');
}
