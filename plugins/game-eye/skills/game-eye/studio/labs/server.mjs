import {randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {once} from 'node:events';

export const host='127.0.0.1';
export const protocol='game-eye-lab/1';
export const maxBytes=16384;

export function fixtureRoom(players){
  let state={positions:Array(players).fill(0),grants:0,itemRevision:0,owner:null};
  return {
    async handle({player,op,seq}) {
      switch(op){
        case 'move':
          if(seq===state.positions[player]+1)state.positions[player]++;
          return {position:state.positions[player]};
        case 'claim':
          if(state.grants)return {accepted:false};
          state.grants++;return {accepted:true};
        case 'put':
          if(state.itemRevision!==0)return {accepted:false};
          state.owner=player;state.itemRevision++;return {accepted:true};
        case 'state':return structuredClone(state);
        default:throw Error('Unsupported operation');
      }
    },
    async interrupt(){
      state=JSON.parse(JSON.stringify(state));
    }
  };
}

const integer=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max;
function command(request,session){
  if(!request||request.session!==session||!integer(request.players,2,16)||
    !integer(request.player,0,request.players-1)||!['state','claim','put','move','interrupt'].includes(request.op)||
    !/^[a-f0-9-]{36}$/.test(request.room)||request.op==='move'&&!integer(request.seq,1,40))
    throw Error('Invalid lab message');
  const {players,player,op,room,seq}=request;
  return {players,player,op,room,seq:op==='move'?seq:undefined,lose:op==='move'&&request.lose===true};
}

// An explicit disposable adapter exposes just five synthetic operations. Game
// state remains inside the adapter. No executable code crosses the wire.
export async function startServer(createRoom=fixtureRoom){
  const session=randomUUID(),sockets=new Set(),rooms=new Map();
  const server=createServer(socket=>{
    if(sockets.size>=64){socket.destroy();return}
    sockets.add(socket);
    socket.setTimeout(10000,()=>socket.destroy());
    socket.on('error',()=>socket.destroy());
    socket.on('close',()=>sockets.delete(socket));
    socket.setEncoding('utf8');
    socket.write(JSON.stringify({protocol,session,disposable:true})+'\n');
    let buffer='',busy=false;
    socket.on('data',async data=>{
      if(busy||buffer.length+data.length>maxBytes)return socket.destroy();
      buffer+=data;
      if(!buffer.includes('\n'))return;
      busy=true;
      try{
        const request=command(JSON.parse(buffer),session);
        buffer='';
        const {room,players,player,op}=request;
        if(!rooms.has(room)) {
          if(rooms.size>=8||op!=='state')throw Error('Start a new lab server');
          rooms.set(room,{players,instance:Promise.resolve(createRoom(players))});
        }
        const item=rooms.get(room);
        if(item.players!==players || (socket.room && socket.room!==room))throw Error('Room mismatch');
        socket.room=room;
        const game=await item.instance;
        if(op==='interrupt'){
          if(player!==0||item.interrupted)throw Error('Invalid interruption');
          item.interrupted=true;
          await game.interrupt();
          for(const peer of sockets)if(peer.room===room)peer.end(JSON.stringify({interrupted:true})+'\n');
        }else{
          const {lose,...messageData}=request;
          const result=await game.handle(messageData);
          if(lose){socket.end();return}
          const message=JSON.stringify(result);
          if(message.length>=maxBytes)throw Error('Lab reply too large');
          socket.write(message+'\n');
        }
      }catch{socket.destroy()}
      finally{busy=false}
    });
  });
  server.listen(0,host);
  await once(server,'listening');
  return {port:server.address().port,session,
    async close(){
      const closed=once(server,'close');
      server.close();
      for(const peer of sockets)peer.destroy();
      await closed;
      for(const room of rooms.values()){
        const game=await room.instance.catch(()=>null);
        await game?.close?.();
      }
    }
  };
}
