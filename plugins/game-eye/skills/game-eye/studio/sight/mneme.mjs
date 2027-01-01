import {databaseBudget} from './database.mjs';
import {digest,redact} from '../context.mjs';

const mib=1024**2;
export const budget=Object.freeze({
 sensory:16*mib,spatial:64*mib,history:64*mib,recognition:128*mib,ram:272*mib,
 shortTerm:1024*mib,database:databaseBudget
});

// Count bytes actually held by the encoded payloads. Entries outside the budget
// can still be inspected once without becoming part of working memory.
function pool(max,capacity){
 const items=new Map();
 let bytes=0,hits=0;
 function get(key){
   const value=items.get(key);
   if(!value)return;
   items.delete(key);
   items.set(key,value);
   hits++;
   return JSON.parse(value);
 }
 function put(key,value){
   const encoded=Buffer.from(JSON.stringify(value));
   if(encoded.length>max)return;
   if(items.has(key)){
     bytes-=items.get(key).byteLength;
     items.delete(key);
   }
   while(bytes+encoded.length>max||items.size>=capacity){
     const oldest=items.keys().next().value;
     bytes-=items.get(oldest).byteLength;
     items.delete(oldest);
   }
   bytes+=encoded.length;
   items.set(key,encoded);
 }
 return {get,put,stats:()=>({bytes,hits}),rows:()=>Array.from(items.values(),b=>JSON.parse(b))};
}

function compact(step,run){
 const {frame,t,action:{dx,dt},spatial:{screen,world,resolution}}=step;
 const objects=[...step.observed].sort((a,b)=>b.retention.score-a.retention.score)
   .slice(0,16).map(({id,label,x,y,vx,vy,retention:{score,lifetime}})=>({id,label,x,y,vx,vy,score,lifetime}));
 return redact({run,frame,t,action:{dx,dt},objects,spatial:{screen,world,resolution},corrections:step.calibration.length});
}

export function createMneme(run){
 const recognition=pool(budget.recognition,1024),history=pool(budget.history,4096);
 let sensor,spatial=0;
 async function capture(png,detector){
   // Retain only the most recent bounded camera input.
   sensor=png.length<=budget.sensory?Buffer.from(png):undefined;
   const sha256=digest(png);
   if(!detector)return {sha256};
   let proposals=recognition.get(sha256);
   if(!proposals){
     proposals=await detector.detect(sensor??png);
     if(!Array.isArray(proposals)||proposals.length>48)throw Error('Invalid detector response');
     recognition.put(sha256,proposals);
   }
   return {sha256,proposals};
 }
 function track(step,grid){
   spatial=step.spatial.totalBytes;
   if(spatial>budget.spatial)throw Error('Spatial budget exceeded');
   step.spatial.screenPreview=grid.preview('screen');
   step.spatial.worldPreview=grid.preview('world');
   const visible=new Set(step.observed.map(o=>o.id));
   step.spatial.symbols=Object.entries(grid.legend()).filter(([,o])=>visible.has(o.id)).map(([symbol,{id}])=>({symbol,id}));
   history.put(step.frame,compact(step,run));
 }
 function stats(){
   const used={sensory:sensor?.byteLength??0,spatial,history:history.stats().bytes,recognition:recognition.stats().bytes};
   return {budget,used,activeBytes:Object.values(used).reduce((a,b)=>a+b,0),hits:recognition.stats().hits};
 }
 return {capture,track,stats,history:history.rows};
}
