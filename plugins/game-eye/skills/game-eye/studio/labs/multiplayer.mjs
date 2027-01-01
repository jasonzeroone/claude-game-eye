import {bounded,count} from '../balance.mjs';

export function inspectMultiplayer(capture,report,{minPlayers=2,maxP95Ms=250}={}){
  count(minPlayers,2,16,'minimum players');
  bounded(maxP95Ms,0,30000,'latency budget');
  const {kind,stages}=capture;
  if(capture.schema!=='game-eye.multiplayer.v1'||!['reference','development'].includes(kind)||
    !Array.isArray(stages)||!stages.length||stages.length>5)throw Error('Expected a local multiplayer capture');
  const evidence=[];
  let verifiedPlayers=0,healthy=true;
  for(const row of stages){
    const n=count(row.players,2,16,'stage size');
    count(row.rounds,2,40,'rounds');
    if(n<=(evidence.at(-1)?.players??0)||row.moves!==n*row.rounds||row.socketCount!==2*n+1||
      row.retries!==1||row.interruptedReplies!==1||row.messages!==(row.rounds+5)*n+2)
      throw Error('Incomplete or inconsistent multiplayer stage');
    const stage={};
    for(const field of ['players','rounds','moves','socketCount','retries','interruptedReplies','grants','itemRevision',
      'acceptedRewards','inventoryWrites','recoveredClients','syncedClients','messages','receivedPerSecond'])
      stage[field]=count(row[field],0,1e9,field);
    for(const field of ['durationMs','p95Ms','latencyMs'])stage[field]=bounded(row[field],0,60000,field);
    const fail=(id,title,detail)=>{
      healthy=false;
      report.findings.push({id:'multiplayer.'+id+'.'+n,severity:'error',title,
        detail:n+' local clients. '+detail});
    };
    if(row.grants!==1||row.acceptedRewards!==1)
      fail('rewards','Non-unique reward grant','Inspect repeated receipt delivery and deduplication.');
    if(row.inventoryWrites!==1||row.itemRevision!==1)
      fail('inventory','Inventory revision conflict','Exactly one concurrent update should win.');
    if(row.recoveredClients!==n)
      fail('recovery','Lost progress after interruption','Check room recovery and movement replay.');
    if(row.syncedClients!==n)
      fail('sync','Client state diverged','Compare positions, inventory ownership and grants.');
    if(row.p95Ms>maxP95Ms)fail('latency','Response budget exceeded',row.p95Ms+' ms over '+maxP95Ms+' ms budget.');
    if(healthy)verifiedPlayers=n;
    evidence.push(stage);
  }
  if(verifiedPlayers<minPlayers)report.findings.push({id:'multiplayer.capacity',severity:'error',
    title:'Concurrency goal not established',detail:'Verified through '+verifiedPlayers+' clients. Required '+minPlayers+'.'});
  Object.assign(report.summary,{server:kind,verifiedPlayers,largestStage:evidence.at(-1).players});
  report.limitations.push('Loopback transport on one machine. Highest consecutive passing stage is a tested lower bound only. A room interruption exercises reconnection, not a machine reboot.');
  return {kind,stages:evidence};
}
