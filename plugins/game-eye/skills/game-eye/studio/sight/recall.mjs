import {redact} from '../context.mjs';
import {readKnowledge,validLabel} from './knowledge.mjs';
import {openRecent} from './recent.mjs';
import {listArchives} from './archive.mjs';

// The short-term ring accepts arbitrary JSON from its host. Project only bounded
// observations. A search for one object must not release everything in its frame.
async function addMovement(ctx,profile,add){
 const ring=await openRecent(ctx,{profile,readOnly:true});
 try{
   for(const row of (await ring.read()).reverse()){
     const {frame,t,objects,spatial,action}=row;
     if(!Number.isSafeInteger(frame)||frame<1||!Number.isFinite(t)||t<0||!Array.isArray(objects))continue;
     for(const o of objects.slice(0,64)){
       if(!validLabel(o?.label)||![o.x,o.y].every(Number.isFinite))continue;
       const item={kind:'recent',frame,t,label:o.label,x:o.x,y:o.y,historical:true};
       for(const k of ['vx','vy','score'])if(Number.isFinite(o[k]))item[k]=o[k];
       for(const k of ['screen','world','resolution'])if(Number.isSafeInteger(spatial?.[k]))item[k]=spatial[k];
       if(Number.isFinite(action?.dx)&&Number.isFinite(action?.dt))item.action={dx:action.dx,dt:action.dt};
       add(item,.5);
     }
   }
 }finally{await ring.close()}
}

export const recallKinds=Object.freeze(['all','experience','landmark','outcome','example','candidate','motion','recent','archive']);

export async function recall(ctx,{profile='default',query='',kind='all',limit=10}={}){
 if(typeof profile!=='string'||!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(profile)||
    typeof query!=='string'||query.length>200||!recallKinds.includes(kind)||
    !Number.isInteger(limit)||limit<1||limit>50)throw Error('Invalid memory request');
 const terms=query.toLowerCase().trim().split(/\s+/);
 const records=[];
 const wants=name=>kind==='all'||kind===name;
 function add(item,weight){
   const safe=redact(item);
   const text=Object.values(safe).join(' ').toLowerCase();
   if(terms.every(term=>text.includes(term)))records.push({item:safe,weight});
 }
 const data=['recent','archive'].includes(kind)?null:readKnowledge(ctx,profile);
 if(wants('experience')){
   for(const {kind:category,label,text,priority,lifetime,resolution,updated} of [...data.experiences].reverse()){
     add({kind:'experience',category,label,text,priority,lifetime,resolution,updated},
        resolution ? .2 : 1+priority+(category==='instruction'?1:0));
   }
 }
 if(wants('landmark'))for(const {worldId,label,world,worldSize} of [...data.landmarks].reverse()){
   add({kind:'landmark',label,worldId,world,...worldSize&&{worldSize},historical:true},.85);
 }
 if(wants('outcome'))for(const {label,affordance,yes,no} of data.outcomes){
   add({kind:'outcome',label,affordance,yes,no},.95);
 }
 if(wants('motion'))for(const {label,space,ay,width,height} of [...data.priors].reverse()){
   add({kind:'motion',label,space,ay,width,height,tentative:true},.65);
 }
 if(wants('example')){
   const counts=new Map();
   for(const {label} of data.examples)counts.set(label,(counts.get(label)??0)+1);
   for(const [label,count] of counts)add({kind:'example',label,count},.75);
 }
 if(wants('candidate'))for(const {label} of [...data.candidates].reverse()){
   add({kind:'candidate',label,tentative:true},.4);
 }
 if(wants('recent'))await addMovement(ctx,profile,add);
 if(wants('archive'))for(const {id,frames,bytes,created} of listArchives(ctx,{profile})){
   add({kind:'archive',id,frames,bytes,created},.3);
 }
 records.sort((a,b)=>b.weight-a.weight);
 return {profile,items:records.slice(0,limit).map(r=>r.item),more:records.length>limit};
}
