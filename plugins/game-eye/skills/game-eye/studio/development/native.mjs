import {command,readLive} from '../live/index.mjs';
import {identifier} from '../play/contract.mjs';

// The test harness owns checkpoint restoration. It never comes from project JSON.
export function nativeGame(root,{engine,session,actions,reset,allowControl=false}){
 if(!allowControl)throw Error('Use --allow-control only on a disposable editor');
 if(!['Unity','Unreal'].includes(engine)||typeof reset!=='function'||!actions||
    !Object.keys(actions).length||!Object.keys(actions).every(identifier))throw Error('Supply an engine, checkpoint restore and named movement bindings');
 const current=state=>{
   if(state.engine!==engine||state.session!==session||!state.disposable||!state.playing||state.paused||!state.player)
     throw Error('A fresh, playing disposable session with a player is required');
   return state;
 };
 const read=()=>current(readLive(root));
 const observe=state=>{
   const [x,y,z]=state.player;
   const variables=Object.fromEntries(state.objects.map(o=>[o.id,Object.fromEntries(o.variables.map(v=>[v.name,v.value]))]));
   return {player:{x,y,z},scene:state.scene,frame:state.frame,variables};
 };
 read();
 return {
  async reset(seed){
   const before=read();
   await reset(seed);
   const after=read();
   if(after.frame===before.frame&&after.updated===before.updated)throw Error('No fresh checkpoint after reset');
   return observe(after);
  },
  async input(step){
   if(step.kind==='wait')return observe(read());
   if(step.kind!=='action'||!Object.hasOwn(actions,step.id))throw Error('Unmapped native action');
   const {x,z,frames,jump}=actions[step.id];
   read();
   const result=await command(root,{op:'step',x,z,frames,jump},{allowControl:true,session});
   return observe(current(result));
  }
 };
}
