import {createConnection} from 'node:net';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {startServer,host,protocol,maxBytes} from './server.mjs';
import {count} from '../balance.mjs';

function listen(socket,lose=false){
  let buffer='';
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(fail,2500);
    function cleanup(){
      clearTimeout(timer);
      socket.off('data',data);
      socket.off('close',fail);
      socket.off('end',end);
    }
    function end(){
      if(lose&&!buffer){cleanup();resolve({lost:true})}
      else fail();
    }
    function fail(){
      cleanup();
      socket.destroy();
      reject(Error('Local lab server closed or timed out'));
    }
    function data(chunk){
      buffer+=chunk;
      if(buffer.length>maxBytes)return fail();
      if(!buffer.includes('\n'))return;
      try{
        const result=JSON.parse(buffer);
        cleanup();
        resolve(result);
      }catch{fail()}
    }
    socket.on('data',data);
    socket.once('close',fail);
    socket.once('end',end);
  });
}

const round=n=>Math.round(n*1000)/1000;
async function exercise({players,rounds,port,session,latencyMs}){
  const start=performance.now(),room=randomUUID(),timings=[],sockets=new Set();
  let socketCount=0;
  async function connect(player) {
    const peer=createConnection({port,host});
    socketCount++;
    sockets.add(peer);
    peer.setEncoding('utf8');
    peer.on('error',()=>peer.destroy());
    const hello=await listen(peer);
    if(hello?.protocol!==protocol||hello.session!==session||hello.disposable!==true)
      throw Error('Missing disposable session handshake');
    async function ask(op,seq,lose=false) {
      if(peer.destroyed || performance.now()-start>30000)throw Error('Local lab session expired');
      const sent=performance.now();
      if(latencyMs)await delay(latencyMs);
      const answer=listen(peer,lose);
      peer.write(JSON.stringify({session,players,room,player,op,seq,lose})+'\n');
      const result=await answer;
      timings.push(performance.now()-sent);
      return result;
    }
    return {ask,drop:()=>peer.destroy()};
  }
  const everyone=fn=>Promise.all(Array.from({length:players},(_,i)=>fn(i)));
  try{
    const clients=await everyone(connect);
    const request=(op,seq)=>everyone(i=>clients[i].ask(op,seq));
    const initial=await request('state');
    if(!initial.every(s=>isDeepStrictEqual(s,{positions:Array(players).fill(0),owner:null,itemRevision:0,grants:0})))
      throw Error('The adapter must supply a new empty room');
    let recoveredClients=0;
    for(let seq=1;seq<=rounds;seq++){
      const replies=await everyone(i=>clients[i].ask('move',seq,i===0&&seq===1));
      if(seq===1){
        if(!replies[0]?.lost)throw Error('The lost reply was not exercised');
        // Replay a movement after losing the connection before acknowledging it.
        clients[0].drop();
        clients[0]=await connect(0);
        await clients[0].ask('move',seq);
      }
      if(seq===Math.ceil(rounds/2)){
        const ack=await clients[0].ask('interrupt');
        if(ack?.interrupted!==true)throw Error('Lab adapter did not interrupt the room');
        clients.forEach(c=>c.drop());
        const fresh=await everyone(connect);
        clients.splice(0,players,...fresh);
        const restored=await request('state');
        recoveredClients=restored.filter(x=>isDeepStrictEqual(x.positions,Array(players).fill(seq))).length;
      }
    }
    const claims=await request('claim'),edits=await request('put');
    const states=await request('state');
    if(![...claims,...edits].every(r=>typeof r?.accepted==='boolean'))throw Error('Expected accepted or rejected write');
    const expected={positions:Array(players).fill(rounds),grants:1,itemRevision:1,owner:edits.findIndex(e=>e.accepted)};
    const syncedClients=states.filter(s=>isDeepStrictEqual(s,expected)).length;
    const durationMs=round(performance.now()-start);
    timings.sort((a,b)=>a-b);
    return {players,rounds,socketCount,durationMs,latencyMs,retries:1,interruptedReplies:1,moves:players*rounds,
      p95Ms:round(timings[Math.ceil(timings.length*.95)-1]),messages:timings.length,
      receivedPerSecond:Math.round(timings.length*1000/durationMs),
      grants:count(states[0]?.grants,0,100000,'grants'),
      itemRevision:count(states[0]?.itemRevision,0,100000,'revision'),
      acceptedRewards:claims.filter(r=>r.accepted).length,inventoryWrites:edits.filter(r=>r.accepted).length,
      syncedClients,recoveredClients};
  }finally{for(const socket of sockets)socket.destroy()}
}

export async function collect(options){
  const {allowLocal,stages=[2,4,8],rounds=5,latencyMs=0,port,session}=options;
  if(allowLocal!==true)throw Error('Use --allow-local for a disposable local server');
  if(Object.keys(options).some(k=>!['allowLocal','stages','rounds','latencyMs','port','session'].includes(k)))
    throw Error('Unknown local lab option');
  count(rounds,2,40,'rounds');
  count(latencyMs,0,100,'latency');
  if(!Array.isArray(stages)||!stages.length||stages.length>5||
    stages.some((v,i)=>!Number.isInteger(v)||v<2||v>16||i>0&&v<=stages[i-1]))
    throw Error('Use 1–5 increasing stages of 2–16 clients');
  if(port!==undefined||session!==undefined){
    count(port,1024,65535,'loopback port');
    if(typeof session!=='string'||!/^[0-9a-f-]{36}$/.test(session))throw Error('Missing disposable session');
  }
  const fixture=port===undefined?await startServer():null;
  try{
    const result={schema:'game-eye.multiplayer.v1',kind:fixture?'reference':'development',stages:[]};
    for(const players of stages)
      result.stages.push(await exercise({players,rounds,latencyMs,...(fixture??{port,session})}));
    return result;
  }finally{await fixture?.close()}
}
